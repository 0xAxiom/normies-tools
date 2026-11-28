#!/usr/bin/env node
/**
 * Offline portfolio digest for Normie service lanes.
 *
 * Combines saved portfolio reviews with the latest alert board into one
 * first-use operator packet: current status, changes, top next verbs, and
 * evidence sources. It never authorizes live actions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_REVIEWS = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_ALERTS = path.join(ROOT, 'data', 'service-portfolio-alerts');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-digests');
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, MISSING: 2, READY: 1 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const integer = (v, flag, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${flag} must be an integer from ${min} to ${max}`); return n; };

export function parseArgs(argv) {
  const opts = { reviews: DEFAULT_REVIEWS, alerts: DEFAULT_ALERTS, recent: 2, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--reviews') opts.reviews = path.resolve(value(argv, ++i, a));
    else if (a === '--alerts') opts.alerts = path.resolve(value(argv, ++i, a));
    else if (a === '--recent') opts.recent = integer(value(argv, ++i, a), a, 2, 100);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function findNamed(root, filename) {
  const found = [];
  const walk = dir => { for (const entry of list(dir)) { const p = path.join(dir, entry.name); if (entry.isDirectory()) walk(p); else if (entry.isFile() && entry.name === filename) found.push(p); } };
  walk(root);
  return found;
}

export function loadPackets(root, filename, schema) {
  return findNamed(root, filename).map(file => {
    let packet;
    try { packet = json(file); } catch (error) { throw new Error(`invalid ${filename} ${file}: ${error.message}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema} packet: ${file}`);
    return { file: rel(file), packet };
  }).sort((a, b) => Date.parse(a.packet.generatedAt) - Date.parse(b.packet.generatedAt));
}

function laneStatus(lane) { return String(lane?.status || 'MISSING').toUpperCase(); }
function lanePriority(lane) { return String(lane?.priority || laneStatus(lane)); }
function laneMap(packet) { return new Map((packet?.lanes || []).map(lane => [String(lane.tokenId), lane])); }
function alertRank(alert) { return alert?.severity === 'BLOCK' ? 4 : alert?.severity === 'HIGH' ? 3 : alert?.severity === 'REVIEW' ? 2 : 1; }

export function buildDigest({ reviews, alerts = [], now = new Date() }) {
  if (!Array.isArray(reviews) || reviews.length < 2) throw new Error('At least two portfolio reviews are required');
  const before = reviews.at(-2);
  const current = reviews.at(-1);
  const previousLanes = laneMap(before.packet);
  const currentLanes = laneMap(current.packet);
  const ids = [...new Set([...previousLanes.keys(), ...currentLanes.keys()])].filter(Boolean).sort((a, b) => Number(a) - Number(b));
  const changes = ids.map(tokenId => {
    const beforeLane = previousLanes.get(tokenId);
    const afterLane = currentLanes.get(tokenId);
    const beforeStatus = laneStatus(beforeLane);
    const afterStatus = laneStatus(afterLane);
    return {
      tokenId,
      before: beforeStatus,
      after: afterStatus,
      priority: lanePriority(afterLane || beforeLane),
      changed: beforeStatus !== afterStatus || Boolean(beforeLane?.sha256 && afterLane?.sha256 && beforeLane.sha256 !== afterLane.sha256),
      evidenceDrift: Boolean(beforeLane?.sha256 && afterLane?.sha256 && beforeLane.sha256 !== afterLane.sha256),
      source: afterLane?.source || beforeLane?.source || null,
    };
  });
  const currentAlerts = alerts.at(-1)?.packet?.alerts || [];
  const topAlerts = [...currentAlerts].sort((a, b) => alertRank(b) - alertRank(a) || Number(a.tokenId) - Number(b.tokenId)).slice(0, 10);
  const topLanes = [...(current.packet.lanes || [])].sort((a, b) => (STATUS_RANK[laneStatus(b)] || 0) - (STATUS_RANK[laneStatus(a)] || 0) || Number(a.tokenId) - Number(b.tokenId)).slice(0, 10);
  const nextVerbs = topLanes.map(lane => {
    const id = String(lane.tokenId);
    if (laneStatus(lane) === 'BLOCK') return `inspect blocked evidence for token ${id}`;
    if (laneStatus(lane) === 'REVIEW' || lane.stale) return `rerun the smallest local verifier for token ${id}`;
    return `verify the current service packet for token ${id}`;
  });
  const counts = Object.fromEntries(['BLOCK', 'REVIEW', 'READY', 'MISSING'].map(status => [status, (current.packet.lanes || []).filter(lane => laneStatus(lane) === status).length]));
  const packet = {
    schema: 'normies.servicePortfolioDigest.v1',
    generatedAt: now.toISOString(),
    status: counts.BLOCK || counts.REVIEW ? 'REVIEW' : counts.READY ? 'READY' : 'MISSING',
    sourceReviews: { before: before.file, current: current.file },
    sourceAlerts: alerts.at(-1)?.file || null,
    summary: { lanes: ids.length, changed: changes.filter(change => change.changed).length, evidenceDrift: changes.filter(change => change.evidenceDrift).length, alerts: currentAlerts.length, counts },
    changes,
    topAlerts,
    nextVerbs,
    topLanes: topLanes.map(lane => ({ tokenId: String(lane.tokenId), status: laneStatus(lane), priority: lanePriority(lane), packets: lane.packets ?? 0, stale: Boolean(lane.stale), source: lane.source || null })),
    boundary: 'Offline local service portfolio digest only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
    localOnly: true,
  };
  const errors = validateDigest(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateDigest(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioDigest.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!packet?.sourceReviews?.before || !packet?.sourceReviews?.current) errors.push('review sources required');
  if (!Array.isArray(packet?.changes) || !Array.isArray(packet?.nextVerbs)) errors.push('digest arrays required');
  for (const change of packet?.changes || []) if (!/^\d+$/.test(change.tokenId) || !change.source) errors.push(`invalid change ${change.tokenId}`);
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  for (const alert of packet?.topAlerts || []) if (!alert.title || !alert.nextVerb || UNSAFE.test(`${alert.title} ${alert.detail} ${alert.nextVerb}`)) errors.push(`unsafe or incomplete alert ${alert.tokenId}`);
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service portfolio digest', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `Lanes: ${p.summary.lanes} | Changed: ${p.summary.changed} | Evidence drift: ${p.summary.evidenceDrift} | Alerts: ${p.summary.alerts}`, '', '## Current lane queue', '', '| Token | Status | Priority | Packets | Stale | Source |', '|---:|---|---|---:|---|---|', ...p.topLanes.map(l => `| #${l.tokenId} | ${l.status} | ${l.priority} | ${l.packets} | ${l.stale ? 'yes' : 'no'} | ${l.source || 'none'} |`), '', '## Changes', '', '| Token | Before | After | Changed | Evidence drift |', '|---:|---|---|---|---|', ...p.changes.map(c => `| #${c.tokenId} | ${c.before} | ${c.after} | ${c.changed ? 'yes' : 'no'} | ${c.evidenceDrift ? 'yes' : 'no'} | ${c.source} |`), '', '## Top alerts', '', ...p.topAlerts.map(a => `- **${a.severity}** #${a.tokenId}: ${a.title} ${a.detail}`), '', '## Next verbs', '', ...p.nextVerbs.map(v => `- ${v}`), ''];
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio digest</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio digest</h1><p>Status: <b>${esc(p.status)}</b> | Lanes: ${p.summary.lanes} | Changed: ${p.summary.changed} | Evidence drift: ${p.summary.evidenceDrift} | Alerts: ${p.summary.alerts}</p><p>${esc(p.boundary)}</p><h2>Current lane queue</h2><table><tr><th>Token</th><th>Status</th><th>Priority</th><th>Packets</th><th>Stale</th><th>Source</th></tr>${p.topLanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${esc(l.status)}">${esc(l.status)}</td><td>${esc(l.priority)}</td><td>${l.packets}</td><td>${l.stale ? 'yes' : 'no'}</td><td>${esc(l.source || 'none')}</td></tr>`).join('')}</table><h2>Next verbs</h2><ul>${p.nextVerbs.map(v => `<li>${esc(v)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['tokenId','before','after','priority','changed','evidenceDrift','source'], ...p.changes.map(c => [c.tokenId,c.before,c.after,c.priority,c.changed,c.evidenceDrift,c.source])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }

export function writeDigest(packet, out) {
  const dir = path.join(out, `digest-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-digest.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'portfolio-digest.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'portfolio-digest.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-digest.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-digest.json","utf8")); if(p.schema!=="normies.servicePortfolioDigest.v1"||!p.localOnly||!p.sourceReviews.before||!p.sourceReviews.current||p.nextVerbs.some(v=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live/.test(v))) process.exit(1); console.log("PASS service portfolio digest",p.summary.lanes,"lanes",p.summary.changed,"changes");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-digest.mjs [--reviews DIR] [--alerts DIR] [--recent N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const reviews = loadPackets(opts.reviews, 'portfolio-review.json', 'normies.servicePortfolioReview.v1').slice(-opts.recent);
      const alerts = loadPackets(opts.alerts, 'alerts.json', 'normies.servicePortfolioAlerts.v1');
      const packet = buildDigest({ reviews, alerts });
      packet.outputDir = rel(writeDigest(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_DIGEST ${packet.status} lanes=${packet.summary.lanes} changed=${packet.summary.changed} alerts=${packet.summary.alerts} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

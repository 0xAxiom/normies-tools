#!/usr/bin/env node
/** Freeze a reviewable checkpoint from the latest local portfolio evidence. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-checkpoints');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findLatest(root, fileName, schema) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === fileName) files.push(file); } };
  walk(root);
  return files.map(file => {
    const body = read(file);
    let packet;
    try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid ${fileName} ${file}: ${error.message}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema} packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(body) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function routeLane(lane) {
  const status = String(lane.status || 'UNKNOWN').toUpperCase();
  const alerts = Array.isArray(lane.alerts) ? lane.alerts : [];
  const critical = alerts.some(a => ['CRITICAL', 'HIGH'].includes(String(a.severity || '').toUpperCase()));
  if (status === 'BLOCK' || critical) return { state: 'HOLD', route: 'owner-review', reason: status === 'BLOCK' ? 'lane is blocked' : 'high-severity alert requires owner review' };
  if (status === 'REVIEW' || alerts.length) return { state: 'OPEN', route: 'operator-review', reason: alerts.length ? 'review alert evidence' : 'review lane evidence' };
  if (status === 'READY') return { state: 'CLOSED', route: 'ready-handoff', reason: 'evidence is ready for handoff' };
  return { state: 'OPEN', route: 'operator-review', reason: 'lane status is unknown' };
}

export function buildPortfolioCheckpoint({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const dashboard = findLatest(root, 'portfolio-dashboard.json', 'normies.servicePortfolioDashboard.v1');
  if (!dashboard) throw new Error('one portfolio dashboard packet is required');
  const lanes = (dashboard.packet.lanes || []).filter(l => /^\d+$/.test(String(l.tokenId))).map(lane => {
    const route = routeLane(lane);
    return { tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), state: route.state, route: route.route, reason: route.reason, nextVerb: String(lane.nextVerb || 'inspect local evidence'), alerts: Array.isArray(lane.alerts) ? lane.alerts.length : 0, evidenceCount: Number(lane.evidenceCount || 0) };
  });
  const summary = {
    lanes: lanes.length,
    hold: lanes.filter(l => l.state === 'HOLD').length,
    open: lanes.filter(l => l.state === 'OPEN').length,
    closed: lanes.filter(l => l.state === 'CLOSED').length,
    ownerReview: lanes.filter(l => l.route === 'owner-review').length
  };
  const nextVerbs = lanes.filter(l => l.state !== 'CLOSED').slice(0, 8).map(l => `${l.route}: ${l.nextVerb} for token ${l.tokenId}`);
  const packet = {
    schema: 'normies.servicePortfolioCheckpoint.v1',
    generatedAt: now.toISOString(),
    status: summary.hold ? 'HOLD' : summary.open ? 'OPEN' : 'CLOSED',
    source: { dashboard: { file: rel(dashboard.file), generatedAt: dashboard.generatedAt, sha256: dashboard.sha256 } },
    summary,
    lanes,
    nextVerbs,
    newVerb: 'Owners can freeze one portfolio checkpoint and route each lane to hold, review, or ready handoff.',
    boundary: 'Offline portfolio checkpoint only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true
  };
  const errors = validatePortfolioCheckpoint(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioCheckpoint(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioCheckpoint.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.source?.dashboard?.sha256 || !Array.isArray(packet?.lanes) || !Array.isArray(packet?.nextVerbs)) errors.push('checkpoint fields required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId) || !['HOLD', 'OPEN', 'CLOSED'].includes(lane.state) || !['owner-review', 'operator-review', 'ready-handoff'].includes(lane.route)) errors.push(`invalid lane ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio checkpoint', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Hold: ${p.summary.hold} | Open: ${p.summary.open} | Closed: ${p.summary.closed} | Owner review: ${p.summary.ownerReview}`, '', '| Token | Status | State | Route | Alerts | Evidence | Reason |', '|---:|---|---|---|---:|---:|---|', ...p.lanes.map(l => `| #${l.tokenId} | ${l.status} | ${l.state} | ${l.route} | ${l.alerts} | ${l.evidenceCount} | ${l.reason} |`), '', '## Next verbs', ...p.nextVerbs.map(v => `- ${v}`), '', '## Source', `- Dashboard: ${p.source.dashboard.file} ${p.source.dashboard.sha256}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio checkpoint</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.HOLD{color:#f88}.OPEN{color:#fc6}.CLOSED{color:#8f8}</style><h1>Normies service portfolio checkpoint</h1><p>Status: <b>${esc(p.status)}</b> | Hold: ${p.summary.hold} | Open: ${p.summary.open} | Closed: ${p.summary.closed}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>Status</th><th>State</th><th>Route</th><th>Alerts</th><th>Evidence</th><th>Reason</th></tr>${p.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td>${esc(l.status)}</td><td class="${l.state}">${l.state}</td><td>${esc(l.route)}</td><td>${l.alerts}</td><td>${l.evidenceCount}</td><td>${esc(l.reason)}</td></tr>`).join('')}</table><h2>Next verbs</h2><ul>${p.nextVerbs.map(v => `<li>${esc(v)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['tokenId','status','state','route','alerts','evidenceCount','reason','nextVerb'], ...p.lanes.map(l => [l.tokenId,l.status,l.state,l.route,l.alerts,l.evidenceCount,l.reason,l.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-checkpoint.json","utf8")); if(p.schema!=="normies.servicePortfolioCheckpoint.v1"||!p.localOnly||!p.source?.dashboard?.sha256||p.lanes.some(l=>!/^(HOLD|OPEN|CLOSED)$/.test(l.state)||/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(l)))) process.exit(1); console.log("PASS portfolio checkpoint",p.summary.lanes,"lanes",p.summary.hold,"hold",p.summary.open,"open");\'\n'; }
export function writePortfolioCheckpoint(packet, out = DEFAULT_OUT) { const dir = path.join(out, `checkpoint-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-checkpoint.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-checkpoint.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-checkpoint.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-checkpoint.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-checkpoint.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioCheckpoint(opts); const dir = writePortfolioCheckpoint(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_CHECKPOINT ${packet.status} lanes=${packet.summary.lanes} hold=${packet.summary.hold} open=${packet.summary.open} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

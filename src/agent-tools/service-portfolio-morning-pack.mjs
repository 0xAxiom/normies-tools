#!/usr/bin/env node
/**
 * Offline portfolio morning pack for Normie service lanes.
 *
 * Turns the latest saved reviews, alerts, and commitments into one bounded
 * start-of-day route: what needs attention, what is overdue, and what can be
 * verified next. It never authorizes live actions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_REVIEWS = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_ALERTS = path.join(ROOT, 'data', 'service-portfolio-alerts');
const DEFAULT_COMMITMENTS = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-morning-packs');
const RANK = { BLOCK: 5, REVIEW: 4, MISSING: 3, READY: 1 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };
const integer = (raw, flag, min, max) => { const number = Number(raw); if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${flag} must be an integer from ${min} to ${max}`); return number; };

export function parseArgs(argv) {
  const opts = { reviews: DEFAULT_REVIEWS, alerts: DEFAULT_ALERTS, commitments: DEFAULT_COMMITMENTS, horizon: 7, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reviews') opts.reviews = path.resolve(value(argv, ++i, arg));
    else if (arg === '--alerts') opts.alerts = path.resolve(value(argv, ++i, arg));
    else if (arg === '--commitments') opts.commitments = path.resolve(value(argv, ++i, arg));
    else if (arg === '--horizon') opts.horizon = integer(value(argv, ++i, arg), arg, 1, 30);
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findNamed(root, filenames) {
  const wanted = new Set(filenames);
  const found = [];
  const walk = dir => { for (const entry of list(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && wanted.has(entry.name)) found.push(file); } };
  walk(root);
  return found;
}

export function loadPackets(root, filenames, schemas) {
  return findNamed(root, filenames).map(file => {
    let packet;
    try { packet = json(file); } catch (error) { throw new Error(`invalid packet ${file}: ${error.message}`); }
    if (!schemas.includes(packet?.schema) || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid schema or generatedAt: ${file}`);
    return { file: rel(file), packet };
  }).sort((a, b) => Date.parse(a.packet.generatedAt) - Date.parse(b.packet.generatedAt));
}

const status = lane => String(lane?.status || 'MISSING').toUpperCase();
const priority = lane => String(lane?.priority || status(lane));
const alertRank = alert => ({ BLOCK: 5, HIGH: 4, REVIEW: 3, LOW: 1 }[String(alert?.severity || '').toUpperCase()] || 0);

export function buildMorningPack({ reviews, alerts = [], commitments = [], now = new Date(), horizon = 7 }) {
  if (!Array.isArray(reviews) || reviews.length < 2) throw new Error('At least two portfolio reviews are required');
  const current = reviews.at(-1).packet;
  const currentFile = reviews.at(-1).file;
  const lanes = (current.lanes || []).map(lane => ({ tokenId: String(lane.tokenId), status: status(lane), priority: priority(lane), stale: Boolean(lane.stale), packets: lane.packets ?? 0, source: lane.source || null }));
  const sortedLanes = [...lanes].sort((a, b) => (RANK[b.status] || 0) - (RANK[a.status] || 0) || Number(a.tokenId) - Number(b.tokenId));
  const latestAlerts = alerts.at(-1)?.packet?.alerts || [];
  const attention = [...sortedLanes].filter(lane => lane.status !== 'READY' || lane.stale).map(lane => ({ ...lane, reason: lane.status === 'BLOCK' ? 'inspect blocked evidence' : lane.stale ? 'rerun the smallest local verifier' : 'review the current service packet' }));
  for (const alert of [...latestAlerts].sort((a, b) => alertRank(b) - alertRank(a)).slice(0, 10)) {
    const found = attention.find(item => item.tokenId === String(alert.tokenId));
    if (found) found.alert = { severity: alert.severity, title: alert.title, detail: alert.detail, nextVerb: alert.nextVerb };
  }
  const commitmentLanes = commitments.at(-1)?.packet?.lanes || [];
  const latestCommitments = commitments.at(-1)?.packet?.commitments || commitmentLanes.flatMap(lane => (lane.commitments || []).map(item => ({ ...item, tokenId: lane.tokenId })));
  const cutoff = new Date(Date.parse(now.toISOString()) + horizon * 86400000);
  const commitmentRows = latestCommitments.map(item => {
    const dueAt = item.dueAt && !Number.isNaN(Date.parse(item.dueAt)) ? new Date(item.dueAt).toISOString() : null;
    return { id: String(item.id || `${item.tokenId}-${item.dueAt || 'undated'}`), tokenId: item.tokenId == null ? null : String(item.tokenId), status: String(item.status || 'OPEN').toUpperCase(), dueAt, owner: item.owner || 'unassigned', nextVerb: item.nextVerb || 'review local evidence', overdue: Boolean(dueAt && Date.parse(dueAt) < now.getTime()), withinHorizon: Boolean(dueAt && new Date(dueAt) <= cutoff) };
  }).filter(item => item.status !== 'DONE').sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueAt || '9999').localeCompare(b.dueAt || '9999'));
  const counts = { lanes: lanes.length, blocked: lanes.filter(l => l.status === 'BLOCK').length, review: lanes.filter(l => l.status === 'REVIEW').length, ready: lanes.filter(l => l.status === 'READY').length, openCommitments: commitmentRows.length, alerts: latestAlerts.length };
  const pack = {
    schema: 'normies.servicePortfolioMorningPack.v1', generatedAt: now.toISOString(), status: counts.blocked ? 'BLOCK' : counts.review || counts.openCommitments ? 'REVIEW' : 'READY',
    horizonDays: horizon, sourceReview: currentFile, sourceAlerts: alerts.at(-1)?.file || null, sourceCommitments: commitments.at(-1)?.file || null,
    summary: counts, attention: attention.slice(0, 12), commitments: commitmentRows.slice(0, 20), nextVerbs: attention.slice(0, 8).map(item => `${item.reason} for token ${item.tokenId}`),
    boundary: 'Offline local portfolio morning pack only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', localOnly: true,
  };
  const errors = validateMorningPack(pack);
  if (errors.length) throw new Error(errors.join('; '));
  return pack;
}

export function validateMorningPack(pack) {
  const errors = [];
  if (pack?.schema !== 'normies.servicePortfolioMorningPack.v1') errors.push('schema mismatch');
  if (!pack?.localOnly || !pack?.boundary) errors.push('local-only boundary required');
  if (!pack?.sourceReview || !pack?.summary || !Array.isArray(pack?.attention) || !Array.isArray(pack?.commitments) || !Array.isArray(pack?.nextVerbs)) errors.push('required sections missing');
  for (const route of pack?.nextVerbs || []) if (UNSAFE.test(route)) errors.push(`unsafe route ${route}`);
  for (const item of pack?.commitments || []) if (UNSAFE.test(`${item.nextVerb} ${item.owner}`)) errors.push(`unsafe commitment ${item.id}`);
  for (const item of pack?.attention || []) if (!/^\d+$/.test(item.tokenId)) errors.push(`invalid attention token ${item.tokenId}`);
  return errors;
}

function markdown(pack) {
  return ['# Normies portfolio morning pack', '', `Generated: ${pack.generatedAt}`, `Status: **${pack.status}**`, `Horizon: ${pack.horizonDays} days`, '', pack.boundary, '', `Lanes: ${pack.summary.lanes} | Blocked: ${pack.summary.blocked} | Review: ${pack.summary.review} | Ready: ${pack.summary.ready} | Open commitments: ${pack.summary.openCommitments} | Alerts: ${pack.summary.alerts}`, '', '## Attention queue', '', '| Token | Status | Priority | Reason | Alert |', '|---:|---|---|---|---|', ...pack.attention.map(item => `| #${item.tokenId} | ${item.status} | ${item.priority} | ${item.reason} | ${item.alert?.title || 'none'} |`), '', '## Open commitments', '', '| ID | Token | Due | Owner | Overdue | Next verb |', '|---|---:|---|---|---|---|', ...pack.commitments.map(item => `| ${item.id} | ${item.tokenId || 'fleet'} | ${item.dueAt || 'undated'} | ${item.owner} | ${item.overdue ? 'yes' : 'no'} | ${item.nextVerb} |`), '', '## Next verbs', '', ...pack.nextVerbs.map(item => `- ${item}`), ''].join('\n');
}
function html(pack) { return `<!doctype html><meta charset="utf-8"><title>Normies portfolio morning pack</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies portfolio morning pack</h1><p>Status: <b>${esc(pack.status)}</b> | Lanes: ${pack.summary.lanes} | Blocked: ${pack.summary.blocked} | Review: ${pack.summary.review} | Open commitments: ${pack.summary.openCommitments}</p><p>${esc(pack.boundary)}</p><h2>Attention queue</h2><table><tr><th>Token</th><th>Status</th><th>Priority</th><th>Reason</th><th>Alert</th></tr>${pack.attention.map(item => `<tr><td>#${esc(item.tokenId)}</td><td class="${esc(item.status)}">${esc(item.status)}</td><td>${esc(item.priority)}</td><td>${esc(item.reason)}</td><td>${esc(item.alert?.title || 'none')}</td></tr>`).join('')}</table><h2>Next verbs</h2><ul>${pack.nextVerbs.map(item => `<li>${esc(item)}</li>`).join('')}</ul>`; }
function csvText(pack) { return [['tokenId','status','priority','reason','alert'], ...pack.attention.map(item => [item.tokenId,item.status,item.priority,item.reason,item.alert?.title || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }

export function writeMorningPack(pack, out) {
  const dir = path.join(out, `pack-${pack.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'morning-pack.json'), JSON.stringify({ ...pack, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'morning-pack.md'), markdown(pack));
  fs.writeFileSync(path.join(dir, 'morning-pack.csv'), csvText(pack));
  fs.writeFileSync(path.join(dir, 'index.html'), html(pack));
  fs.writeFileSync(path.join(dir, 'verify-morning-pack.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("morning-pack.json","utf8")); if(p.schema!=="normies.servicePortfolioMorningPack.v1"||!p.localOnly||p.nextVerbs.some(v=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live/.test(v))) process.exit(1); console.log("PASS service portfolio morning pack",p.summary.lanes,"lanes",p.summary.openCommitments,"open commitments");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-morning-pack.mjs [--reviews DIR] [--alerts DIR] [--commitments DIR] [--horizon N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const reviews = loadPackets(opts.reviews, ['portfolio-review.json'], ['normies.servicePortfolioReview.v1']);
      const alerts = loadPackets(opts.alerts, ['alerts.json'], ['normies.servicePortfolioAlerts.v1']);
      const commitments = loadPackets(opts.commitments, ['commitment-ledger.json', 'commitments.json'], ['normies.serviceCommitmentLedger.v1', 'normies.serviceCommitmentFleet.v1']);
      const pack = buildMorningPack({ reviews, alerts, commitments, horizon: opts.horizon });
      pack.outputDir = rel(writeMorningPack(pack, opts.out));
      console.log(opts.json ? JSON.stringify(pack, null, 2) : `SERVICE_PORTFOLIO_MORNING_PACK ${pack.status} lanes=${pack.summary.lanes} blocked=${pack.summary.blocked} open=${pack.summary.openCommitments} output=${pack.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

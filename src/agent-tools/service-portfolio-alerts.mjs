#!/usr/bin/env node
/**
 * Offline alert board for saved service portfolio reviews.
 *
 * Compares the two newest portfolio-review packets, turns regressions and
 * evidence drift into actionable alerts, and writes a portable review bundle.
 * It never authorizes live actions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-alerts');
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, UNKNOWN: 2, READY: 1, MISSING: 0 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, token: null, limit: 50, all: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--token') { const v = value(argv, ++i, a); if (!/^\d+$/.test(v) || Number(v) > 9999) throw new Error('--token must be an integer from 0 to 9999'); opts.token = String(Number(v)); }
    else if (a === '--limit') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 2 || n > 500) throw new Error('--limit must be an integer from 2 to 500'); opts.limit = n; }
    else if (a === '--all') opts.all = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && !opts.all && !opts.token) throw new Error('Choose --token <id> or --all');
  return opts;
}

function collectFiles(root) {
  const found = [];
  const walk = dir => { for (const entry of list(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') found.push(file); } };
  walk(root);
  return found;
}

export function loadReviews(root, limit = 50) {
  return collectFiles(root).map(file => {
    let packet;
    try { packet = json(file); } catch (error) { throw new Error(`invalid portfolio review ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review schema: ${file}`);
    if (!packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid generatedAt: ${file}`);
    return { file: rel(file), packet };
  }).sort((a, b) => Date.parse(a.packet.generatedAt) - Date.parse(b.packet.generatedAt)).slice(-limit);
}

const rank = lane => STATUS_RANK[lane?.status] ?? STATUS_RANK.UNKNOWN;
const status = lane => lane?.status || 'MISSING';
const key = lane => String(lane?.tokenId ?? '');
const laneMap = packet => new Map((packet?.lanes || []).map(lane => [key(lane), lane]));

function alertFor(before, after, sourceBefore, sourceAfter) {
  const alerts = [];
  const tokenId = key(after || before);
  const beforeStatus = status(before);
  const afterStatus = status(after);
  if (!after) return [{ severity: 'REVIEW', kind: 'lane-removed', tokenId, title: `Lane #${tokenId} disappeared`, detail: `The lane existed in ${sourceBefore} but is absent from ${sourceAfter}.`, nextVerb: `rebuild or verify the portfolio review for token ${tokenId}` }];
  if (!before) return [{ severity: 'REVIEW', kind: 'lane-added', tokenId, title: `Lane #${tokenId} appeared`, detail: `The latest review added ${after.name || `Normie #${tokenId}`} with status ${afterStatus}.`, nextVerb: `inspect the new lane evidence before downstream work` }];
  if (rank(after) > rank(before)) alerts.push({ severity: afterStatus === 'BLOCK' ? 'BLOCK' : 'HIGH', kind: 'status-regression', tokenId, title: `Lane #${tokenId} regressed ${beforeStatus} to ${afterStatus}`, detail: `Priority ${before.priority ?? 'n/a'} became ${after.priority ?? 'n/a'}.`, nextVerb: `inspect the ${afterStatus.toLowerCase()} evidence and rerun the smallest local verifier` });
  if (rank(after) < rank(before)) alerts.push({ severity: 'INFO', kind: 'status-recovery', tokenId, title: `Lane #${tokenId} recovered ${beforeStatus} to ${afterStatus}`, detail: 'The latest portfolio review has a lower-risk status.', nextVerb: 'verify the recovery receipt before handoff' });
  if (before.sha256 && after.sha256 && before.sha256 !== after.sha256) alerts.push({ severity: 'HIGH', kind: 'evidence-drift', tokenId, title: `Lane #${tokenId} evidence changed`, detail: `Source hash changed from ${before.sha256} to ${after.sha256}.`, nextVerb: 'review the changed evidence before trusting the new status' });
  if (!alerts.length && afterStatus === 'BLOCK') alerts.push({ severity: 'BLOCK', kind: 'persistent-block', tokenId, title: `Lane #${tokenId} remains blocked`, detail: 'No status transition occurred, but the current lane still blocks downstream work.', nextVerb: `inspect the blocker for token ${tokenId}` });
  return alerts;
}

export function buildAlerts({ reviews, token = null, now = new Date() }) {
  if (reviews.length < 2) throw new Error('At least two portfolio reviews are required');
  const before = reviews.at(-2);
  const after = reviews.at(-1);
  const previous = laneMap(before.packet);
  const current = laneMap(after.packet);
  const ids = [...new Set([...previous.keys(), ...current.keys()])].filter(Boolean).filter(id => !token || id === token).sort((a, b) => Number(a) - Number(b));
  if (!ids.length) throw new Error(token ? `No portfolio review lane found for token ${token}` : 'No portfolio review lanes found');
  const alerts = ids.flatMap(id => alertFor(previous.get(id), current.get(id), before.file, after.file));
  const counts = Object.fromEntries(['BLOCK', 'HIGH', 'REVIEW', 'INFO'].map(level => [level, alerts.filter(a => a.severity === level).length]));
  const packet = { schema: 'normies.servicePortfolioAlerts.v1', generatedAt: now.toISOString(), selector: token ? `token-${token}` : 'all', compared: { before: { generatedAt: before.packet.generatedAt, source: before.file }, after: { generatedAt: after.packet.generatedAt, source: after.file } }, summary: { lanes: ids.length, alerts: alerts.length, counts }, alerts, localOnly: true, boundary: 'Offline local service portfolio alerting only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateAlerts(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateAlerts(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioAlerts.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true) errors.push('localOnly boundary required');
  if (!packet?.compared?.before?.source || !packet?.compared?.after?.source) errors.push('comparison sources required');
  if (!Array.isArray(packet?.alerts)) errors.push('alerts required');
  for (const alert of packet?.alerts || []) {
    if (!/^(BLOCK|HIGH|REVIEW|INFO)$/.test(alert.severity)) errors.push(`bad severity ${alert.tokenId}`);
    if (!alert.kind || !alert.title || !alert.detail || !alert.nextVerb) errors.push(`incomplete alert ${alert.tokenId}`);
    if (UNSAFE.test(`${alert.title}\n${alert.detail}\n${alert.nextVerb}`)) errors.push(`unsafe alert ${alert.tokenId}`);
  }
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service portfolio alerts', '', `Generated: ${p.generatedAt}`, `Compared: ${p.compared.before.source} -> ${p.compared.after.source}`, '', p.boundary, '', `Lanes: ${p.summary.lanes} | Alerts: ${p.summary.alerts} | BLOCK: ${p.summary.counts.BLOCK} | HIGH: ${p.summary.counts.HIGH} | REVIEW: ${p.summary.counts.REVIEW} | INFO: ${p.summary.counts.INFO}`, '', '| Severity | Token | Kind | Alert | Next verb |', '|---|---:|---|---|---|'];
  for (const a of p.alerts) lines.push(`| ${a.severity} | #${a.tokenId} | ${a.kind} | ${a.title} ${a.detail} | ${a.nextVerb} |`);
  return `${lines.join('\n')}\n`;
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio alerts</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.HIGH{color:#f96}.REVIEW{color:#fc6}.INFO{color:#9cf}</style><h1>Normies service portfolio alerts</h1><p>Alerts: ${p.summary.alerts} | BLOCK: ${p.summary.counts.BLOCK} | HIGH: ${p.summary.counts.HIGH} | REVIEW: ${p.summary.counts.REVIEW} | INFO: ${p.summary.counts.INFO}</p><p>${esc(p.boundary)}</p><table><tr><th>Severity</th><th>Token</th><th>Kind</th><th>Alert</th><th>Next verb</th></tr>${p.alerts.map(a => `<tr><td class="${esc(a.severity)}">${esc(a.severity)}</td><td>#${esc(a.tokenId)}</td><td>${esc(a.kind)}</td><td>${esc(a.title)} ${esc(a.detail)}</td><td>${esc(a.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['severity','tokenId','kind','title','detail','nextVerb'], ...p.alerts.map(a => [a.severity,a.tokenId,a.kind,a.title,a.detail,a.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }

export function writeAlerts(packet, out) {
  const dir = path.join(out, `${packet.selector}-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'alerts.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'alerts.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'alerts.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-alerts.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("alerts.json","utf8")); if(p.schema!=="normies.servicePortfolioAlerts.v1"||!p.localOnly||!p.compared.before.source||!p.compared.after.source||p.alerts.some(a=>!a.severity||!a.nextVerb)) process.exit(1); console.log("PASS service portfolio alerts",p.summary.alerts,"alerts");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-alerts.mjs (--token <id>|--all) [--root DIR] [--limit N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const reviews = loadReviews(opts.root, opts.limit); const packet = buildAlerts({ reviews, token: opts.token }); packet.outputDir = rel(writeAlerts(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_ALERTS alerts=${packet.summary.alerts} block=${packet.summary.counts.BLOCK} high=${packet.summary.counts.HIGH} review=${packet.summary.counts.REVIEW} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

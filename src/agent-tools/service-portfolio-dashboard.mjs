#!/usr/bin/env node
/** Build a first-use dashboard from saved Normies service portfolio evidence. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-dashboards');
const STATUS_ORDER = { BLOCK: 0, REVIEW: 1, READY: 2, UNKNOWN: 3 };
const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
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

function findPackets(root, fileName, schema) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === fileName) files.push(file); } };
  walk(root);
  return files.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid ${fileName} ${file}: ${error.message}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema} packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(read(file)) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
}

export function buildPortfolioDashboard({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const reviews = findPackets(root, 'portfolio-review.json', 'normies.servicePortfolioReview.v1');
  if (!reviews.length) throw new Error('one portfolio review packet is required');
  const alerts = findPackets(root, 'portfolio-alerts.json', 'normies.servicePortfolioAlerts.v1');
  const review = reviews[0];
  const alertPacket = alerts[0] || null;
  const alertMap = new Map();
  for (const alert of alertPacket?.packet?.alerts || []) {
    const id = String(alert.tokenId ?? '');
    if (!/^\d+$/.test(id)) continue;
    const list = alertMap.get(id) || [];
    list.push({ classification: String(alert.classification || 'UNKNOWN').toUpperCase(), severity: String(alert.severity || 'INFO').toUpperCase(), title: alert.title || 'portfolio alert', nextVerb: alert.nextVerb || 'inspect local evidence' });
    alertMap.set(id, list);
  }
  const lanes = (review.packet.lanes || []).map(lane => {
    const tokenId = String(lane.tokenId ?? '');
    const status = ['BLOCK', 'REVIEW', 'READY'].includes(String(lane.status).toUpperCase()) ? String(lane.status).toUpperCase() : 'UNKNOWN';
    const laneAlerts = alertMap.get(tokenId) || [];
    const priority = Math.min(STATUS_ORDER[status], ...laneAlerts.map(a => SEVERITY_ORDER[a.severity] ?? 4));
    return { tokenId, status, nextVerb: lane.nextVerb || 'inspect local evidence', evidenceCount: Array.isArray(lane.sources) ? lane.sources.length : 0, alerts: laneAlerts, priority };
  }).filter(lane => /^\d+$/.test(lane.tokenId)).sort((a, b) => a.priority - b.priority || Number(a.tokenId) - Number(b.tokenId));
  const summary = { lanes: lanes.length, blocked: lanes.filter(l => l.status === 'BLOCK').length, review: lanes.filter(l => l.status === 'REVIEW').length, ready: lanes.filter(l => l.status === 'READY').length, highPriority: lanes.filter(l => l.priority <= 1).length, alerts: lanes.reduce((n, l) => n + l.alerts.length, 0) };
  const nextVerbs = lanes.slice(0, 8).map(lane => lane.status === 'BLOCK' ? `repair evidence for token ${lane.tokenId}` : lane.alerts.length ? `inspect alerts for token ${lane.tokenId}` : lane.status === 'REVIEW' ? `review evidence for token ${lane.tokenId}` : `handoff ready evidence for token ${lane.tokenId}`);
  const packet = { schema: 'normies.servicePortfolioDashboard.v1', generatedAt: now.toISOString(), status: summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY', source: { review: { file: rel(review.file), generatedAt: review.generatedAt, sha256: review.sha256 }, alerts: alertPacket ? { file: rel(alertPacket.file), generatedAt: alertPacket.generatedAt, sha256: alertPacket.sha256 } : null }, summary, lanes, nextVerbs, newVerb: 'Owners can open one ranked portfolio dashboard and choose the next safe service verb.', boundary: 'Offline portfolio dashboard only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioDashboard(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioDashboard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioDashboard.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.source?.review?.sha256 || !Array.isArray(packet?.lanes) || !Array.isArray(packet?.nextVerbs)) errors.push('dashboard fields required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId) || !['BLOCK','REVIEW','READY','UNKNOWN'].includes(lane.status)) errors.push(`invalid lane ${lane.tokenId}`);
    if ((lane.alerts || []).some(a => UNSAFE.test(JSON.stringify(a)))) errors.push(`unsafe alert ${lane.tokenId}`);
  }
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio dashboard', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Blocked: ${p.summary.blocked} | Review: ${p.summary.review} | Ready: ${p.summary.ready} | Alerts: ${p.summary.alerts}`, '', '| Token | Status | Priority | Evidence | Alerts | Next verb |', '|---:|---|---:|---:|---:|---|', ...p.lanes.map(l => `| #${l.tokenId} | ${l.status} | ${l.priority} | ${l.evidenceCount} | ${l.alerts.length} | ${l.nextVerb} |`), '', '## Next verbs', ...p.nextVerbs.map(v => `- ${v}`), '', '## Sources', `- Review: ${p.source.review.file} ${p.source.review.sha256}`, `- Alerts: ${p.source.alerts ? `${p.source.alerts.file} ${p.source.alerts.sha256}` : 'none'}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio dashboard</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio dashboard</h1><p>Status: <b>${esc(p.status)}</b> | Blocked: ${p.summary.blocked} | Review: ${p.summary.review} | Ready: ${p.summary.ready}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>Status</th><th>Priority</th><th>Evidence</th><th>Alerts</th><th>Next verb</th></tr>${p.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${l.status}">${l.status}</td><td>${l.priority}</td><td>${l.evidenceCount}</td><td>${l.alerts.length}</td><td>${esc(l.nextVerb)}</td></tr>`).join('')}</table><h2>Next verbs</h2><ul>${p.nextVerbs.map(v => `<li>${esc(v)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['tokenId','status','priority','evidenceCount','alerts','nextVerb'], ...p.lanes.map(l => [l.tokenId,l.status,l.priority,l.evidenceCount,l.alerts.length,l.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-dashboard.json","utf8")); if(p.schema!=="normies.servicePortfolioDashboard.v1"||!p.localOnly||p.lanes.some(l=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(l)))) process.exit(1); console.log("PASS portfolio dashboard",p.summary.lanes,"lanes",p.summary.highPriority,"high-priority");\'\n'; }
export function writePortfolioDashboard(packet, out = DEFAULT_OUT) { const dir = path.join(out, `dashboard-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-dashboard.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-dashboard.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-dashboard.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-dashboard.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-dashboard.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioDashboard(opts); const dir = writePortfolioDashboard(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_DASHBOARD ${packet.status} lanes=${packet.summary.lanes} highPriority=${packet.summary.highPriority} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

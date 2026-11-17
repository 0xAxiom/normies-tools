#!/usr/bin/env node
/**
 * Offline regression gate for Normies service evidence histories.
 * Converts a service-history packet into an explicit APPROVE/REVIEW/BLOCK
 * decision before a local change is accepted. No RPC, signing, payments,
 * deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-regression-gates');
const RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const STATUSES = Object.keys(RANK);
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => fs.readFileSync(p, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const o = { history: null, maxStatus: 'REVIEW', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--history') o.history = path.resolve(value(argv, ++i, a));
    else if (a === '--max-status') { o.maxStatus = value(argv, ++i, a).toUpperCase(); if (!STATUSES.includes(o.maxStatus)) throw new Error('--max-status must be READY, REVIEW, BLOCK, or MISSING'); }
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && !o.history) throw new Error('--history is required');
  return o;
}

function laneReasons(lane, maxStatus) {
  const reasons = [];
  const status = String(lane.latestStatus || 'MISSING').toUpperCase();
  if (!STATUSES.includes(status)) reasons.push(`invalid status ${status}`);
  else if (RANK[status] > RANK[maxStatus]) reasons.push(`status ${status} exceeds ceiling ${maxStatus}`);
  if (lane.direction === 'degrading') reasons.push('direction is degrading');
  for (const finding of lane.recurringFindings || []) if (Number(finding.count) > 1) reasons.push(`recurring finding: ${finding.finding} (${finding.count})`);
  if (!lane.latestAt) reasons.push('latest evidence timestamp missing');
  return reasons;
}

export function assessRegression({ history, maxStatus = 'REVIEW', now = new Date() }) {
  if (!history || history.schema !== 'normies.serviceHistory.v1') throw new Error('history must use normies.serviceHistory.v1');
  if (!Array.isArray(history.lanes) || !history.lanes.length) throw new Error('history.lanes must contain at least one lane');
  const lanes = history.lanes.map(lane => ({ tokenId: String(lane.tokenId), name: String(lane.name || `Normie #${lane.tokenId}`), latestStatus: String(lane.latestStatus || 'MISSING').toUpperCase(), direction: String(lane.direction || 'stable'), reasons: laneReasons(lane, maxStatus) }));
  const reasons = lanes.flatMap(lane => lane.reasons.map(reason => `#${lane.tokenId}: ${reason}`));
  const status = reasons.length ? (lanes.some(lane => lane.reasons.some(r => /exceeds ceiling|invalid status|degrading/.test(r))) ? 'BLOCK' : 'REVIEW') : 'READY';
  return { schema: 'normies.serviceRegressionGate.v1', generatedAt: now.toISOString(), sourceSchema: history.schema, sourceGeneratedAt: history.generatedAt || null, maxStatus, status, decision: status === 'READY' ? 'APPROVE' : status, lanes, reasons, summary: { lanes: lanes.length, ready: lanes.filter(x => !x.reasons.length).length, flagged: lanes.filter(x => x.reasons.length).length }, localOnly: true, boundary: 'Offline regression decision only. It does not authorize deployment, posting, signing, payment, or live service action.' };
}

export function validateGate(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceRegressionGate.v1') errors.push('bad schema');
  if (!['APPROVE', 'REVIEW', 'BLOCK'].includes(packet?.decision)) errors.push('bad decision');
  if (!STATUSES.includes(packet?.maxStatus)) errors.push('bad maxStatus');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(lane.latestStatus)) errors.push(`bad lane status ${lane.tokenId}`);
    if (!['stable', 'improving', 'degrading'].includes(lane.direction)) errors.push(`bad direction ${lane.tokenId}`);
    if (!Array.isArray(lane.reasons)) errors.push(`reasons required ${lane.tokenId}`);
  }
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service regression gate', '', `Decision: **${packet.decision}**`, `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, `Status ceiling: **${packet.maxStatus}**`, '', packet.boundary, '', '| Token | Latest | Direction | Reasons |', '|---:|---|---|---|'];
  for (const lane of packet.lanes) lines.push(`| ${lane.tokenId} | ${lane.latestStatus} | ${lane.direction} | ${lane.reasons.join('; ') || 'none'} |`);
  lines.push('', '## Reasons', ...(packet.reasons.length ? packet.reasons.map(x => `- ${x}`) : ['- none']), '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service regression gate</title><style>body{font:15px system-ui;max-width:1000px;margin:2rem auto;background:#111;color:#ddd}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.APPROVE{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service regression gate</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | Ceiling: ${esc(packet.maxStatus)}</p><table><tr><th>Token</th><th>Status</th><th>Direction</th><th>Reasons</th></tr>${packet.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.latestStatus)}</td><td>${esc(l.direction)}</td><td>${esc(l.reasons.join('; ') || 'none')}</td></tr>`).join('')}</table><p>Offline only. No live action authority.</p>`; }
function writePacket(packet, out) { const dir = path.join(out, packet.maxStatus.toLowerCase()); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'regression-gate.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'regression-gate.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'regression-gate.html'), html(packet)); const rows = [['tokenId','latestStatus','direction','reasons'], ...packet.lanes.map(l => [l.tokenId,l.latestStatus,l.direction,l.reasons.join(';')])]; fs.writeFileSync(path.join(dir, 'regression-gate.csv'), rows.map(r => r.map(csv).join(',')).join('\n') + '\n'); fs.writeFileSync(path.join(dir, 'verify-regression-gate.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("regression-gate.json","utf8")); if(p.schema!=="normies.serviceRegressionGate.v1"||!p.lanes.length||!["APPROVE","REVIEW","BLOCK"].includes(p.decision)) process.exit(1); console.log("PASS",p.decision,p.summary.lanes,"lanes")\'\n', { mode: 0o755 }); return rel(dir); }

export function buildGate({ history, maxStatus = 'REVIEW', out = DEFAULT_OUT, now = new Date() }) { const packet = assessRegression({ history, maxStatus, now }); const errors = validateGate(packet); if (errors.length) throw new Error(errors.join('; ')); packet.outputDir = writePacket(packet, out); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-regression-gate.mjs --history <history.json> [--max-status READY|REVIEW|BLOCK|MISSING] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { if (!exists(opts.history)) throw new Error(`history file not found: ${opts.history}`); const history = JSON.parse(read(opts.history)); const packet = buildGate({ history, maxStatus: opts.maxStatus, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_REGRESSION_GATE ${packet.decision} lanes=${packet.summary.lanes} flagged=${packet.summary.flagged} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

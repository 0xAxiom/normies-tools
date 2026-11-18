#!/usr/bin/env node
/**
 * Offline service watch for Normies service packets.
 *
 * Compares two saved service-control-tower packets and turns drift into a
 * reviewable watch report. It highlights status regressions, priority shifts,
 * evidence additions/removals, and newly unsafe lanes without RPC, signing,
 * payments, deployment, posting, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-watch.mjs --before before/control-tower.json --after after/control-tower.json
 *   node src/agent-tools/service-watch.mjs --before before.json --after after.json --out data/service-watches
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-watches');
const RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const read = p => fs.readFileSync(p, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const status = v => { const s = String(v || '').toUpperCase(); if (!Object.hasOwn(RANK, s)) throw new Error(`invalid status: ${v}`); return s; };

export function parseArgs(argv) {
  const opts = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') opts.before = path.resolve(value(argv, ++i, a));
    else if (a === '--after') opts.after = path.resolve(value(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && (!opts.before || !opts.after)) throw new Error('Both --before and --after are required');
  return opts;
}

function loadPacket(file) {
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`cannot read JSON packet ${file}: ${error.message}`); }
  if (packet?.schema !== 'normies.serviceControlTower.v1' || !Array.isArray(packet.lanes)) throw new Error(`${file} is not a service control tower packet`);
  return packet;
}
function laneMap(packet) { return new Map(packet.lanes.map(l => [String(l.tokenId), l])); }
function evidenceMap(lane) { return new Map((lane.evidence || []).map(e => [e.kind, e])); }
function changeKind(before, after) {
  if (!before) return 'ADDED';
  if (!after) return 'REMOVED';
  const beforeRank = RANK[status(before.status)]; const afterRank = RANK[status(after.status)];
  if (afterRank > beforeRank) return 'REGRESSED';
  if (afterRank < beforeRank) return 'IMPROVED';
  if (Number(after.priority) !== Number(before.priority)) return 'PRIORITY_SHIFT';
  return 'UNCHANGED';
}
function evidenceChanges(before, after) {
  const a = evidenceMap(before || {}); const b = evidenceMap(after || {}); const kinds = new Set([...a.keys(), ...b.keys()]);
  const changes = [];
  for (const kind of [...kinds].sort()) {
    const left = a.get(kind); const right = b.get(kind);
    if (!left && right) changes.push({ kind, change: 'ADDED', before: null, after: right.status });
    else if (left && !right) changes.push({ kind, change: 'REMOVED', before: left.status, after: null });
    else if (left.sha256 !== right.sha256 || left.status !== right.status || Boolean(left.stale) !== Boolean(right.stale) || Boolean(left.unsafe) !== Boolean(right.unsafe)) changes.push({ kind, change: 'CHANGED', before: { status: left.status, stale: Boolean(left.stale), unsafe: Boolean(left.unsafe), sha256: left.sha256 }, after: { status: right.status, stale: Boolean(right.stale), unsafe: Boolean(right.unsafe), sha256: right.sha256 } });
  }
  return changes;
}
export function compareTowers(before, after, now = new Date()) {
  const left = laneMap(before); const right = laneMap(after); const ids = new Set([...left.keys(), ...right.keys()]);
  const lanes = [...ids].sort((a, b) => Number(a) - Number(b)).map(tokenId => {
    const prior = left.get(tokenId); const current = right.get(tokenId); const kind = changeKind(prior, current);
    const evidence = evidenceChanges(prior, current);
    const unsafe = Boolean(current?.evidence?.some(e => e.unsafe));
    const action = kind === 'REGRESSED' || unsafe ? 'review regression and unsafe evidence before any live action' : kind === 'ADDED' ? 'review the new lane baseline and keep its local receipt' : kind === 'IMPROVED' ? 're-run the verifier and record the improvement' : kind === 'REMOVED' ? 'confirm the lane removal was intentional' : evidence.length ? 'inspect changed evidence and refresh the local baseline' : 'no action; retain the verified baseline';
    return { tokenId, name: current?.name || prior?.name || `Normie #${tokenId}`, change: kind, beforeStatus: prior?.status || null, afterStatus: current?.status || null, beforePriority: prior?.priority ?? null, afterPriority: current?.priority ?? null, evidenceChanges: evidence, unsafe, action };
  });
  const summary = { lanes: lanes.length, added: lanes.filter(x => x.change === 'ADDED').length, removed: lanes.filter(x => x.change === 'REMOVED').length, regressed: lanes.filter(x => x.change === 'REGRESSED').length, improved: lanes.filter(x => x.change === 'IMPROVED').length, changedEvidence: lanes.reduce((n, x) => n + x.evidenceChanges.length, 0), unsafe: lanes.filter(x => x.unsafe).length };
  const decision = summary.regressed || summary.unsafe ? 'BLOCK' : summary.added || summary.removed || summary.changedEvidence ? 'REVIEW' : 'READY';
  const report = { schema: 'normies.serviceWatch.v1', generatedAt: now.toISOString(), before: { selector: before.selector, generatedAt: before.generatedAt }, after: { selector: after.selector, generatedAt: after.generatedAt }, decision, summary, lanes, boundary: 'Offline local service comparison only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', newVerb: 'owners and builders can detect service regressions between local evidence snapshots before acting' };
  const errors = validateWatch(report); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  return report;
}
export function validateWatch(report) {
  const errors = [];
  if (report?.schema !== 'normies.serviceWatch.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(report?.decision)) errors.push('invalid decision');
  if (!Array.isArray(report?.lanes)) errors.push('lanes required');
  for (const lane of report?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token id ${lane.tokenId}`);
    if (!['ADDED', 'REMOVED', 'REGRESSED', 'IMPROVED', 'PRIORITY_SHIFT', 'UNCHANGED'].includes(lane.change)) errors.push(`bad change ${lane.tokenId}`);
    if (!lane.action || /--(send|live|broadcast)\b|cast\s+send|PRIVATE_KEY|NET_PRIVATE_KEY/i.test(lane.action)) errors.push(`unsafe action ${lane.tokenId}`);
  }
  return errors;
}
function markdown(r) { const lines = ['# Normies service watch', '', `Decision: **${r.decision}**`, `Generated: ${r.generatedAt}`, '', r.newVerb, '', r.boundary, '', '| Normie | Change | Before | After | Evidence changes | Unsafe | Action |', '|---|---|---|---|---:|---:|---|']; for (const l of r.lanes) lines.push(`| ${l.name} (#${l.tokenId}) | ${l.change} | ${l.beforeStatus || 'n/a'} | ${l.afterStatus || 'n/a'} | ${l.evidenceChanges.length} | ${l.unsafe ? 'yes' : 'no'} | ${l.action} |`); lines.push('', '## Evidence detail', ''); for (const l of r.lanes) { lines.push(`### ${l.name} (#${l.tokenId})`, `- ${l.action}`); for (const e of l.evidenceChanges) lines.push(`- ${e.kind}: ${e.change}`); lines.push(''); } return lines.join('\n'); }
function html(r) { return `<!doctype html><meta charset="utf-8"><title>Normies service watch</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK,.REGRESSED{color:#f88}</style><h1>Normies service watch</h1><p>Decision: <b>${esc(r.decision)}</b> | ${esc(r.newVerb)}</p><table><tr><th>Normie</th><th>Change</th><th>Before</th><th>After</th><th>Evidence changes</th><th>Unsafe</th><th>Action</th></tr>${r.lanes.map(l => `<tr><td>${esc(l.name)} (#${esc(l.tokenId)})</td><td>${esc(l.change)}</td><td>${esc(l.beforeStatus || 'n/a')}</td><td>${esc(l.afterStatus || 'n/a')}</td><td>${l.evidenceChanges.length}</td><td>${l.unsafe ? 'yes' : 'no'}</td><td>${esc(l.action)}</td></tr>`).join('')}</table><p>Local only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(r) { const rows = [['tokenId','name','change','beforeStatus','afterStatus','beforePriority','afterPriority','evidenceChanges','unsafe','action']]; for (const l of r.lanes) rows.push([l.tokenId,l.name,l.change,l.beforeStatus,l.afterStatus,l.beforePriority,l.afterPriority,l.evidenceChanges.length,l.unsafe,l.action]); return rows.map(row => row.map(csv).join(',')).join('\n') + '\n'; }
export function writeWatch(report, out) { const dir = path.join(out, `${report.before.selector || 'before'}-to-${report.after.selector || 'after'}`.replace(/[^a-zA-Z0-9_-]+/g, '_')); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'service-watch.json'), JSON.stringify(report, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'service-watch.md'), markdown(report)); fs.writeFileSync(path.join(dir, 'service-watch.csv'), csvText(report)); fs.writeFileSync(path.join(dir, 'index.html'), html(report)); fs.writeFileSync(path.join(dir, 'verify-service-watch.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("service-watch.json","utf8")); const ok=p.schema==="normies.serviceWatch.v1"&&["READY","REVIEW","BLOCK"].includes(p.decision)&&Array.isArray(p.lanes); if(!ok) process.exit(1); console.log("PASS",p.decision,p.summary.lanes,"lanes",p.summary.regressed,"regressed");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service watch\n\nRun `./verify-service-watch.sh` to validate this local snapshot comparison.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-watch.mjs --before <tower.json> --after <tower.json> [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const report = compareTowers(loadPacket(opts.before), loadPacket(opts.after)); const outputDir = writeWatch(report, opts.out); console.log(opts.json ? JSON.stringify({ ...report, outputDir }, null, 2) : `SERVICE_WATCH ${report.decision} lanes=${report.summary.lanes} regressed=${report.summary.regressed} improved=${report.summary.improved} output=${outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

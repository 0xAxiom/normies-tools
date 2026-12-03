#!/usr/bin/env node
/**
 * Compare two local Normies service-fleet baselines.
 *
 * Produces a portable before/after change packet for owners and operators.
 * It classifies lanes as ADDED, REMOVED, IMPROVED, REGRESSED, CHANGED, or
 * UNCHANGED, preserves source hashes, and emits safe local rerun commands.
 * The tool never grants wallet, signer, facilitator, custody, spend,
 * deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-baseline-diffs');
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3, UNKNOWN: 4 };
const VALID = new Set(['READY', 'REVIEW', 'BLOCK', 'MISSING', 'UNKNOWN']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => fs.readFileSync(p, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const o = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') o.before = path.resolve(value(argv, ++i, a));
    else if (a === '--after') o.after = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && (!o.before || !o.after)) throw new Error('--before and --after are required');
  return o;
}

function loadBaseline(file) {
  if (!exists(file)) throw new Error(`baseline not found: ${file}`);
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid baseline JSON: ${file}: ${error.message}`); }
  const errors = validateBaseline(packet);
  if (errors.length) throw new Error(`invalid baseline ${file}: ${errors.join('; ')}`);
  return packet;
}

export function validateBaseline(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceFleetBaseline.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!VALID.has(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!VALID.has(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sha256 || '')) errors.push(`bad lane hash ${lane.tokenId}`);
    if (!Array.isArray(lane.packets)) errors.push(`packets required ${lane.tokenId}`);
    for (const p of lane.packets || []) {
      if (!VALID.has(p.status)) errors.push(`bad packet status ${lane.tokenId}/${p.kind}`);
      if (!/^[a-f0-9]{64}$/.test(p.sha256 || '')) errors.push(`bad packet hash ${lane.tokenId}/${p.kind}`);
      if (p.unsafe) errors.push(`unsafe packet ${lane.tokenId}/${p.kind}`);
    }
  }
  if (!/no .*authority/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}

function packetMap(lane) { return new Map((lane?.packets || []).map(p => [p.kind, p])); }
function severity(before, after) {
  const a = STATUS_RANK[before] ?? 4; const b = STATUS_RANK[after] ?? 4;
  if (b > a) return 'REGRESSED';
  if (b < a) return 'IMPROVED';
  return before === after ? 'UNCHANGED' : 'CHANGED';
}
function compareLane(before, after) {
  if (!before) return { tokenId: after.tokenId, name: after.name || `Normie #${after.tokenId}`, change: 'ADDED', beforeStatus: null, afterStatus: after.status, beforeHash: null, afterHash: after.sha256, packetChanges: (after.packets || []).map(p => ({ kind: p.kind, change: 'ADDED', beforeStatus: null, afterStatus: p.status, beforeHash: null, afterHash: p.sha256 })) };
  if (!after) return { tokenId: before.tokenId, name: before.name || `Normie #${before.tokenId}`, change: 'REMOVED', beforeStatus: before.status, afterStatus: null, beforeHash: before.sha256, afterHash: null, packetChanges: (before.packets || []).map(p => ({ kind: p.kind, change: 'REMOVED', beforeStatus: p.status, afterStatus: null, beforeHash: p.sha256, afterHash: null })) };
  const b = packetMap(before); const a = packetMap(after);
  const kinds = [...new Set([...b.keys(), ...a.keys()])].sort();
  const packetChanges = kinds.map(kind => {
    const bp = b.get(kind); const ap = a.get(kind);
    if (!bp) return { kind, change: 'ADDED', beforeStatus: null, afterStatus: ap.status, beforeHash: null, afterHash: ap.sha256 };
    if (!ap) return { kind, change: 'REMOVED', beforeStatus: bp.status, afterStatus: null, beforeHash: bp.sha256, afterHash: null };
    const statusChange = severity(bp.status, ap.status);
    const changed = bp.sha256 !== ap.sha256 || bp.status !== ap.status || Boolean(bp.stale) !== Boolean(ap.stale) || Boolean(bp.unsafe) !== Boolean(ap.unsafe);
    return { kind, change: changed ? (statusChange === 'UNCHANGED' ? 'CHANGED' : statusChange) : 'UNCHANGED', beforeStatus: bp.status, afterStatus: ap.status, beforeHash: bp.sha256, afterHash: ap.sha256, staleBefore: Boolean(bp.stale), staleAfter: Boolean(ap.stale), unsafeBefore: Boolean(bp.unsafe), unsafeAfter: Boolean(ap.unsafe) };
  });
  const change = severity(before.status, after.status);
  const anyPacketChange = packetChanges.some(p => p.change !== 'UNCHANGED');
  return { tokenId: after.tokenId, name: after.name || before.name || `Normie #${after.tokenId}`, change: anyPacketChange ? change === 'UNCHANGED' ? 'CHANGED' : change : 'UNCHANGED', beforeStatus: before.status, afterStatus: after.status, beforeHash: before.sha256, afterHash: after.sha256, packetChanges };
}

export function diffBaselines(before, after, now = new Date()) {
  const bm = new Map((before.lanes || []).map(l => [String(l.tokenId), l]));
  const am = new Map((after.lanes || []).map(l => [String(l.tokenId), l]));
  const ids = [...new Set([...bm.keys(), ...am.keys()])].sort((a, b) => Number(a) - Number(b));
  const lanes = ids.map(id => compareLane(bm.get(id), am.get(id)));
  const summary = Object.fromEntries(['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'UNCHANGED'].map(k => [k.toLowerCase(), lanes.filter(l => l.change === k).length]));
  const packetChanges = lanes.reduce((n, l) => n + l.packetChanges.filter(p => p.change !== 'UNCHANGED').length, 0);
  const status = summary.regressed || summary.removed ? 'REVIEW' : summary.changed || summary.added ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.serviceBaselineDiff.v1', generatedAt: now.toISOString(), status,
    before: { file: before.outputDir || 'inline', generatedAt: before.generatedAt, selector: before.selector, sha256: sha(JSON.stringify(before)) },
    after: { file: after.outputDir || 'inline', generatedAt: after.generatedAt, selector: after.selector, sha256: sha(JSON.stringify(after)) },
    summary: { ...summary, lanes: lanes.length, packetChanges }, lanes,
    nextActions: lanes.filter(l => ['REGRESSED', 'REMOVED', 'CHANGED'].includes(l.change)).slice(0, 10).map(l => `review ${l.change.toLowerCase()} lane #${l.tokenId} and rerun its local evidence generators`),
    localOnly: true,
    boundary: 'Offline baseline comparison only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
  };
  const errors = validateDiff(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateDiff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceBaselineDiff.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('invalid diff status');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'UNCHANGED'].includes(lane.change)) errors.push(`bad change ${lane.tokenId}`);
    for (const p of lane.packetChanges || []) if (!['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'UNCHANGED'].includes(p.change)) errors.push(`bad packet change ${lane.tokenId}/${p.kind}`);
  }
  if (!/no .*authority/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service baseline diff', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `Lanes: ${p.summary.lanes} | Added: ${p.summary.added} | Removed: ${p.summary.removed} | Improved: ${p.summary.improved} | Regressed: ${p.summary.regressed} | Changed: ${p.summary.changed} | Unchanged: ${p.summary.unchanged}`, '', '| Normie | Change | Before | After | Packet changes |', '|---|---|---|---|---:|'];
  for (const l of p.lanes) lines.push(`| ${l.name} (#${l.tokenId}) | ${l.change} | ${l.beforeStatus || 'none'} | ${l.afterStatus || 'none'} | ${l.packetChanges.filter(x => x.change !== 'UNCHANGED').length} |`);
  lines.push('', '## Next safe review actions', '', ...(p.nextActions.length ? p.nextActions.map(x => `- ${x}`) : ['- No changed lanes. The before and after baselines are equivalent at the recorded hashes.']), '', 'Hashes are evidence anchors, not live authority.', '');
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service baseline diff</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REGRESSED,.REMOVED{color:#f88}.IMPROVED{color:#8f8}.CHANGED,.ADDED{color:#fc6}</style><h1>Normies service baseline diff</h1><p>Status: <b>${esc(p.status)}</b> | ${esc(p.generatedAt)}</p><p>${esc(p.boundary)}</p><table><tr><th>Normie</th><th>Change</th><th>Before</th><th>After</th><th>Packet changes</th></tr>${p.lanes.map(l => `<tr><td>${esc(l.name)} (#${esc(l.tokenId)})</td><td class="${l.change}">${l.change}</td><td>${esc(l.beforeStatus || 'none')}</td><td>${esc(l.afterStatus || 'none')}</td><td>${l.packetChanges.filter(x => x.change !== 'UNCHANGED').length}</td></tr>`).join('')}</table><h2>Next safe review actions</h2><ul>${(p.nextActions.length ? p.nextActions : ['No changed lanes.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`; }
function csvText(p) { const rows = [['tokenId','name','change','beforeStatus','afterStatus','packetChanges'], ...p.lanes.map(l => [l.tokenId,l.name,l.change,l.beforeStatus || '',l.afterStatus || '',l.packetChanges.filter(x => x.change !== 'UNCHANGED').length])]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }

export function writeDiff(packet, out = DEFAULT_OUT) {
  const selector = `${packet.before.selector || 'before'}-to-${packet.after.selector || 'after'}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const dir = path.join(out, selector); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'baseline-diff.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'baseline-diff.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'baseline-diff.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-diff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("baseline-diff.json","utf8")); const ok=p.schema==="normies.serviceBaselineDiff.v1"&&p.localOnly&&Array.isArray(p.lanes)&&p.lanes.every(l=>["ADDED","REMOVED","IMPROVED","REGRESSED","CHANGED","UNCHANGED"].includes(l.change)); if(!ok) process.exit(1); console.log("PASS service baseline diff",p.status,p.lanes.length,"lanes");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-baseline-diff.mjs --before FILE --after FILE [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = diffBaselines(loadBaseline(opts.before), loadBaseline(opts.after));
      packet.outputDir = rel(writeDiff(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_BASELINE_DIFF ${packet.status} lanes=${packet.summary.lanes} regressed=${packet.summary.regressed} improved=${packet.summary.improved} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

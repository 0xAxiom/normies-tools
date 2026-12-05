#!/usr/bin/env node
/**
 * Compare two offline service commitment ledgers and route the next safe review.
 * This is local evidence only. It never grants wallet, signer, spend,
 * deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-diffs');
const CHANGE_TYPES = new Set(['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'UNCHANGED']);
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now|claim now|swap now)/i;

const exists = p => fs.existsSync(p);
const read = p => fs.readFileSync(p, 'utf8');
const sha = text => createHash('sha256').update(text).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function value(argv, index, flag) {
  const v = argv[index];
  if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`);
  return v;
}

export function parseArgs(argv) {
  const opts = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--before') opts.before = path.resolve(value(argv, ++i, arg));
    else if (arg === '--after') opts.after = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && (!opts.before || !opts.after)) throw new Error('--before and --after are required');
  return opts;
}

function loadLedger(file) {
  if (!exists(file)) throw new Error(`commitment ledger not found: ${file}`);
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid ledger JSON: ${error.message}`); }
  const errors = validateLedger(packet);
  if (errors.length) throw new Error(`invalid ledger: ${errors.join('; ')}`);
  return packet;
}

export function validateLedger(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentLedger.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    if (!Array.isArray(lane.commitments)) errors.push(`commitments required ${lane.tokenId}`);
    for (const commitment of lane.commitments || []) {
      if (!commitment.id) errors.push(`commitment id missing ${lane.tokenId}`);
      if (!['READY', 'REVIEW', 'BLOCK'].includes(commitment.status)) errors.push(`bad commitment status ${lane.tokenId}/${commitment.id}`);
      if (UNSAFE.test(commitment.command || '')) errors.push(`unsafe command ${lane.tokenId}/${commitment.id}`);
    }
  }
  return errors;
}

function severity(before, after) {
  const a = STATUS_RANK[before] ?? 3;
  const b = STATUS_RANK[after] ?? 3;
  if (b > a) return 'REGRESSED';
  if (b < a) return 'IMPROVED';
  return before === after ? 'UNCHANGED' : 'CHANGED';
}

function compareCommitment(before, after) {
  if (!before) return { id: after.id, change: 'ADDED', beforeStatus: null, afterStatus: after.status, beforePriority: null, afterPriority: after.priority || null, beforeCommand: null, afterCommand: after.command || '' };
  if (!after) return { id: before.id, change: 'REMOVED', beforeStatus: before.status, afterStatus: null, beforePriority: before.priority || null, afterPriority: null, beforeCommand: before.command || '', afterCommand: null };
  const statusChange = severity(before.status, after.status);
  const changed = before.status !== after.status || before.priority !== after.priority || before.command !== after.command || before.proof !== after.proof || before.evidencePath !== after.evidencePath;
  return { id: after.id, change: changed ? (statusChange === 'UNCHANGED' ? 'CHANGED' : statusChange) : 'UNCHANGED', beforeStatus: before.status, afterStatus: after.status, beforePriority: before.priority || null, afterPriority: after.priority || null, beforeCommand: before.command || '', afterCommand: after.command || '' };
}

function compareLane(before, after) {
  if (!before) return { tokenId: after.tokenId, name: after.normieName || `Normie #${after.tokenId}`, change: 'ADDED', beforeStatus: null, afterStatus: after.status, commitmentChanges: (after.commitments || []).map(c => compareCommitment(null, c)) };
  if (!after) return { tokenId: before.tokenId, name: before.normieName || `Normie #${before.tokenId}`, change: 'REMOVED', beforeStatus: before.status, afterStatus: null, commitmentChanges: (before.commitments || []).map(c => compareCommitment(c, null)) };
  const bm = new Map((before.commitments || []).map(c => [c.id, c]));
  const am = new Map((after.commitments || []).map(c => [c.id, c]));
  const ids = [...new Set([...bm.keys(), ...am.keys()])].sort();
  const commitmentChanges = ids.map(id => compareCommitment(bm.get(id), am.get(id)));
  const statusChange = severity(before.status, after.status);
  const anyChange = commitmentChanges.some(c => c.change !== 'UNCHANGED');
  return { tokenId: after.tokenId, name: after.normieName || before.normieName || `Normie #${after.tokenId}`, change: anyChange ? (statusChange === 'UNCHANGED' ? 'CHANGED' : statusChange) : 'UNCHANGED', beforeStatus: before.status, afterStatus: after.status, commitmentChanges };
}

export function diffCommitmentLedgers(before, after, now = new Date()) {
  const bm = new Map((before.lanes || []).map(l => [String(l.tokenId), l]));
  const am = new Map((after.lanes || []).map(l => [String(l.tokenId), l]));
  const ids = [...new Set([...bm.keys(), ...am.keys()])].sort((a, b) => Number(a) - Number(b));
  const lanes = ids.map(id => compareLane(bm.get(id), am.get(id)));
  const summary = Object.fromEntries([...CHANGE_TYPES].map(kind => [kind.toLowerCase(), lanes.filter(l => l.change === kind).length]));
  const changedCommitments = lanes.flatMap(l => l.commitmentChanges.filter(c => c.change !== 'UNCHANGED'));
  const summaryCommitments = Object.fromEntries([...CHANGE_TYPES].map(kind => [kind.toLowerCase(), changedCommitments.filter(c => c.change === kind).length]));
  const nextActions = lanes.flatMap(l => l.commitmentChanges.filter(c => ['REGRESSED', 'REMOVED', 'CHANGED', 'ADDED'].includes(c.change)).map(c => `${c.change.toLowerCase()} commitment ${c.id} for #${l.tokenId}: compare evidence and rerun the local generator`)).slice(0, 12);
  const packet = {
    schema: 'normies.serviceCommitmentDiff.v1', generatedAt: now.toISOString(), status: summary.regressed || summary.removed || changedCommitments.length ? 'REVIEW' : 'READY',
    before: { selector: before.selector || 'before', generatedAt: before.generatedAt || null, sha256: sha(JSON.stringify(before)) },
    after: { selector: after.selector || 'after', generatedAt: after.generatedAt || null, sha256: sha(JSON.stringify(after)) },
    summary: { ...summary, lanes: lanes.length, commitmentsChanged: changedCommitments.length, commitmentChanges: summaryCommitments },
    lanes, nextActions, localOnly: true,
    boundary: 'Offline commitment comparison only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
  };
  const errors = validateDiff(packet);
  if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateDiff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentDiff.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('invalid diff status');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!CHANGE_TYPES.has(lane.change)) errors.push(`bad lane change ${lane.tokenId}`);
    for (const change of lane.commitmentChanges || []) {
      if (!CHANGE_TYPES.has(change.change)) errors.push(`bad commitment change ${lane.tokenId}/${change.id}`);
      if (UNSAFE.test(change.beforeCommand || '') || UNSAFE.test(change.afterCommand || '')) errors.push(`unsafe command ${lane.tokenId}/${change.id}`);
    }
  }
  if (!/no .*authority/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service commitment diff', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Added: ${packet.summary.added} | Removed: ${packet.summary.removed} | Improved: ${packet.summary.improved} | Regressed: ${packet.summary.regressed} | Changed: ${packet.summary.changed} | Unchanged: ${packet.summary.unchanged}`, `Commitments changed: ${packet.summary.commitmentsChanged}`, '', '| Normie | Lane change | Before | After | Commitment changes |', '|---|---|---|---|---:|'];
  for (const lane of packet.lanes) lines.push(`| ${lane.name} (#${lane.tokenId}) | ${lane.change} | ${lane.beforeStatus || 'none'} | ${lane.afterStatus || 'none'} | ${lane.commitmentChanges.filter(c => c.change !== 'UNCHANGED').length} |`);
  lines.push('', '## Next safe review actions', '', ...(packet.nextActions.length ? packet.nextActions.map(action => `- ${action}`) : ['- No commitment changes. The ledgers are equivalent at the recorded hashes.']), '', 'Hashes are evidence anchors, not live authority.', '');
  return lines.join('\n');
}

function csvText(packet) {
  const rows = [['tokenId', 'name', 'laneChange', 'commitmentId', 'commitmentChange', 'beforeStatus', 'afterStatus', 'beforeCommand', 'afterCommand']];
  for (const lane of packet.lanes) for (const change of lane.commitmentChanges) rows.push([lane.tokenId, lane.name, lane.change, change.id, change.change, change.beforeStatus || '', change.afterStatus || '', change.beforeCommand || '', change.afterCommand || '']);
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}

function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service commitment diff</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REGRESSED,.REMOVED{color:#f88}.IMPROVED{color:#8f8}.CHANGED,.ADDED{color:#fc6}</style><h1>Normies service commitment diff</h1><p>Status: <b>${esc(packet.status)}</b> | ${esc(packet.generatedAt)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Normie</th><th>Lane</th><th>Commitment</th><th>Change</th><th>Before</th><th>After</th></tr>${packet.lanes.flatMap(l => l.commitmentChanges.map(c => `<tr><td>${esc(l.name)} (#${esc(l.tokenId)})</td><td class="${l.change}">${l.change}</td><td>${esc(c.id)}</td><td class="${c.change}">${c.change}</td><td>${esc(c.beforeStatus || 'none')}</td><td>${esc(c.afterStatus || 'none')}</td></tr>`)).join('')}</table><h2>Next safe review actions</h2><ul>${(packet.nextActions.length ? packet.nextActions : ['No commitment changes.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
}

export function writeDiff(packet, out = DEFAULT_OUT) {
  const selector = `${packet.before.selector}-to-${packet.after.selector}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const dir = path.join(out, selector);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'commitment-diff.json'), `${JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'commitment-diff.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'commitment-diff.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-diff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-diff.json","utf8")); const ok=p.schema==="normies.serviceCommitmentDiff.v1"&&p.localOnly&&Array.isArray(p.lanes)&&p.lanes.every(l=>["ADDED","REMOVED","IMPROVED","REGRESSED","CHANGED","UNCHANGED"].includes(l.change)); if(!ok) process.exit(1); console.log("PASS commitment diff",p.status,p.lanes.length,"lanes",p.summary.commitmentsChanged,"commitments changed");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-commitment-diff.mjs --before FILE --after FILE [--out DIR] [--json]'); }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = diffCommitmentLedgers(loadLedger(opts.before), loadLedger(opts.after));
      packet.outputDir = rel(writeDiff(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_COMMITMENT_DIFF ${packet.status} lanes=${packet.summary.lanes} changed=${packet.summary.commitmentsChanged} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

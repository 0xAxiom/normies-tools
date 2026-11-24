#!/usr/bin/env node
/**
 * Compare two offline Normies service approval rooms.
 *
 * Produces an evidence-bound decision delta: added, removed, improved,
 * regressed, and unchanged service lanes. It never authorizes deployment,
 * posting, signing, payments, transfers, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-approval-diffs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const DECISION_RANK = { APPROVE: 0, REVIEW: 1, BLOCK: 2 };
const CLASSIFICATIONS = new Set(['added', 'removed', 'improved', 'regressed', 'unchanged']);

const read = file => fs.readFileSync(file, 'utf8');
const parseJson = file => JSON.parse(read(file));
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => {
  const relative = path.relative(ROOT, file).replaceAll(path.sep, '/');
  return relative.startsWith('../') ? file : relative;
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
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

function validateRoom(room, label) {
  if (room?.schema !== 'normies.serviceApprovalRoom.v1') throw new Error(`${label} schema must be normies.serviceApprovalRoom.v1`);
  if (!Array.isArray(room.lanes) || !room.lanes.length) throw new Error(`${label} lanes are required`);
  for (const lane of room.lanes) {
    if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`${label} lane tokenId is invalid`);
    if (!['APPROVE', 'REVIEW', 'BLOCK'].includes(lane.decision)) throw new Error(`${label} decision is invalid for ${lane.tokenId}`);
  }
}

function laneMap(room) {
  return new Map(room.lanes.map(lane => [String(lane.tokenId), lane]));
}

function classify(before, after) {
  if (!before) return 'added';
  if (!after) return 'removed';
  const beforeRank = DECISION_RANK[before.decision];
  const afterRank = DECISION_RANK[after.decision];
  if (afterRank < beforeRank) return 'improved';
  if (afterRank > beforeRank) return 'regressed';
  return 'unchanged';
}

function nextVerb(classification, lane) {
  if (classification === 'added') return `review added service lane ${lane.normieName || `#${lane.tokenId}`}`;
  if (classification === 'removed') return `confirm removed service lane #${lane.tokenId}`;
  if (classification === 'improved') return `verify improved approval evidence for #${lane.tokenId}`;
  if (classification === 'regressed') return `review regressed approval evidence for #${lane.tokenId}`;
  return `reverify unchanged approval evidence for #${lane.tokenId}`;
}

export function buildApprovalDiff({ before, after, now = new Date() }) {
  validateRoom(before, 'before');
  validateRoom(after, 'after');
  const beforeMap = laneMap(before);
  const afterMap = laneMap(after);
  const ids = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort((a, b) => Number(a) - Number(b));
  const rows = ids.map(tokenId => {
    const previous = beforeMap.get(tokenId) || null;
    const current = afterMap.get(tokenId) || null;
    const classification = classify(previous, current);
    const lane = current || previous;
    return {
      tokenId,
      normieName: current?.normieName || previous?.normieName || `Normie #${tokenId}`,
      classification,
      beforeDecision: previous?.decision || null,
      afterDecision: current?.decision || null,
      beforeStatus: previous?.status || null,
      afterStatus: current?.status || null,
      beforeEvidence: (previous?.inputs || []).map(x => ({ kind: x.kind, sha256: x.sha256 || null, path: x.path || null })),
      afterEvidence: (current?.inputs || []).map(x => ({ kind: x.kind, sha256: x.sha256 || null, path: x.path || null })),
      nextVerb: nextVerb(classification, lane),
      localOnly: true,
    };
  });
  const summary = Object.fromEntries([...CLASSIFICATIONS].map(kind => [kind, rows.filter(row => row.classification === kind).length]));
  const diff = {
    schema: 'normies.serviceApprovalDiff.v1',
    generatedAt: now.toISOString(),
    before: { generatedAt: before.generatedAt || null, selector: before.selector || null, decision: before.decision || null },
    after: { generatedAt: after.generatedAt || null, selector: after.selector || null, decision: after.decision || null },
    summary,
    byToken: Object.fromEntries(rows.map(row => [row.tokenId, row])),
    rows,
    status: summary.regressed ? 'REVIEW' : summary.added || summary.improved || summary.removed ? 'CHANGED' : 'UNCHANGED',
    boundary: 'Offline approval-delta analysis only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
    localOnly: true,
  };
  const errors = validateApprovalDiff(diff);
  if (errors.length) throw new Error(errors.join('; '));
  return diff;
}

export function validateApprovalDiff(diff) {
  const errors = [];
  if (diff?.schema !== 'normies.serviceApprovalDiff.v1') errors.push('schema mismatch');
  if (!['UNCHANGED', 'CHANGED', 'REVIEW'].includes(diff?.status)) errors.push('bad status');
  if (!Array.isArray(diff?.rows) || !diff.rows.length) errors.push('rows required');
  for (const row of diff?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId))) errors.push(`bad tokenId ${row.tokenId}`);
    if (!CLASSIFICATIONS.has(row.classification)) errors.push(`bad classification ${row.tokenId}`);
    if (UNSAFE.test(row.nextVerb || '')) errors.push(`unsafe next verb ${row.tokenId}`);
    for (const evidence of [...(row.beforeEvidence || []), ...(row.afterEvidence || [])]) {
      if (evidence.sha256 !== null && evidence.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(evidence.sha256)) errors.push(`bad evidence hash ${row.tokenId}`);
    }
  }
  return errors;
}

function markdown(diff) {
  const lines = ['# Normies service approval diff', '', `Status: **${diff.status}**`, `Generated: ${diff.generatedAt}`, `Before: ${diff.before.selector || 'unknown'} (${diff.before.decision || 'unknown'})`, `After: ${diff.after.selector || 'unknown'} (${diff.after.decision || 'unknown'})`, '', diff.boundary, '', '| Token | Classification | Before | After | Next verb |', '|---:|---|---|---|---|'];
  for (const row of diff.rows) lines.push(`| ${row.tokenId} | ${row.classification} | ${row.beforeDecision || 'absent'} | ${row.afterDecision || 'absent'} | ${row.nextVerb} |`);
  lines.push('', '## Summary', ...Object.entries(diff.summary).map(([key, count]) => `- ${key}: ${count}`), '');
  return lines.join('\n');
}
function html(diff) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service approval diff</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.improved{color:#8f8}.regressed{color:#f88}.added,.removed{color:#fc6}</style><h1>Normies service approval diff</h1><p>Status: <b>${esc(diff.status)}</b></p><p>${esc(diff.boundary)}</p><table><tr><th>Token</th><th>Classification</th><th>Before</th><th>After</th><th>Next verb</th></tr>${diff.rows.map(row => `<tr><td>${esc(row.tokenId)}</td><td class="${esc(row.classification)}">${esc(row.classification)}</td><td>${esc(row.beforeDecision || 'absent')}</td><td>${esc(row.afterDecision || 'absent')}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table>`;
}
function csvText(diff) {
  const rows = [['tokenId', 'normieName', 'classification', 'beforeDecision', 'afterDecision', 'beforeStatus', 'afterStatus', 'nextVerb'], ...diff.rows.map(row => [row.tokenId, row.normieName, row.classification, row.beforeDecision || '', row.afterDecision || '', row.beforeStatus || '', row.afterStatus || '', row.nextVerb])];
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
export function writeApprovalDiff(diff, outRoot) {
  const dir = path.join(outRoot, `${diff.generatedAt.slice(0, 10)}-${diff.before.selector || 'before'}-to-${diff.after.selector || 'after'}`.replaceAll(/[^a-zA-Z0-9._-]+/g, '-'));
  write(path.join(dir, 'approval-diff.json'), JSON.stringify(diff, null, 2) + '\n');
  write(path.join(dir, 'approval-diff.md'), markdown(diff));
  write(path.join(dir, 'approval-diff.csv'), csvText(diff));
  write(path.join(dir, 'index.html'), html(diff));
  write(path.join(dir, 'verify-approval-diff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("approval-diff.json","utf8")); const ok=p.schema==="normies.serviceApprovalDiff.v1"&&p.rows.length>0&&p.rows.every(r=>["added","removed","improved","regressed","unchanged"].includes(r.classification)&&!/(--live|--send|--broadcast|PRIVATE_KEY|wallet\\.env|cast send)/i.test(r.nextVerb)); if(!ok) process.exit(1); console.log("PASS approval diff",p.status,p.rows.length,"rows");\'\n', 0o755);
  write(path.join(dir, 'README.md'), '# Service approval diff\n\nCompare `approval-diff.md` or `index.html`, then run `./verify-approval-diff.sh`. This is a local evidence delta, not live-action authority.\n');
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-approval-diff.mjs --before FILE --after FILE [--out DIR] [--json]'); }
async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const beforeBody = read(opts.before); const afterBody = read(opts.after);
    const diff = buildApprovalDiff({ before: JSON.parse(beforeBody), after: JSON.parse(afterBody) });
    diff.before.sha256 = sha(beforeBody); diff.after.sha256 = sha(afterBody);
    diff.outputDir = rel(writeApprovalDiff(diff, opts.out));
    console.log(opts.json ? JSON.stringify(diff, null, 2) : `SERVICE_APPROVAL_DIFF ${diff.status} rows=${diff.rows.length} regressed=${diff.summary.regressed} output=${diff.outputDir}`);
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

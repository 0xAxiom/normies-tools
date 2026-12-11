#!/usr/bin/env node
/**
 * Compare two saved service portfolio operator packs.
 *
 * This makes attention movement visible between review cycles: new lanes,
 * escalations, de-escalations, closures, and unchanged work. It is local-only
 * and never grants wallet, signer, spend, deployment, posting, or broadcast
 * authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-attention-diffs');
const RANK = { BLOCK: 0, HOLD: 0, REVIEW: 1, OPEN: 1, READY: 2, PASS: 2, CLOSED: 3, INFO: 3 };
const sha = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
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
  if (!opts.help && !opts.before) throw new Error('--before DIR is required');
  if (!opts.help && !opts.after) throw new Error('--after DIR is required');
  return opts;
}

function loadPack(dir, label) {
  const file = path.join(dir, 'operator-pack.json');
  if (!fs.existsSync(file)) throw new Error(`${label} operator-pack.json not found: ${file}`);
  let pack;
  try { pack = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`${label} operator-pack.json is invalid JSON`); }
  if (pack.schema !== 'normies.servicePortfolioOperatorPack.v1' || pack.localOnly !== true || !Array.isArray(pack.actions)) throw new Error(`${label} is not a valid local operator pack`);
  return { dir, file, pack, hash: sha(fs.readFileSync(file)) };
}

function rowMap(pack) {
  return new Map(pack.actions.map(row => [String(row.tokenId), row]));
}

export function buildAttentionDiff(before, after, { now = new Date() } = {}) {
  const oldRows = rowMap(before.pack);
  const newRows = rowMap(after.pack);
  const ids = [...new Set([...oldRows.keys(), ...newRows.keys()])].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  const changes = ids.map(tokenId => {
    const oldRow = oldRows.get(tokenId) || null;
    const newRow = newRows.get(tokenId) || null;
    const oldStatus = oldRow?.status || 'ABSENT';
    const newStatus = newRow?.status || 'ABSENT';
    let kind = 'UNCHANGED';
    if (!oldRow) kind = 'ADDED';
    else if (!newRow) kind = 'REMOVED';
    else if ((RANK[newStatus] ?? 4) < (RANK[oldStatus] ?? 4)) kind = 'ESCALATED';
    else if ((RANK[newStatus] ?? 4) > (RANK[oldStatus] ?? 4)) kind = 'DEESCALATED';
    else if (oldRow.action !== newRow.action || oldRow.sha256 !== newRow.sha256) kind = 'CHANGED';
    return {
      tokenId,
      name: newRow?.name || oldRow?.name || `Normie #${tokenId}`,
      kind,
      beforeStatus: oldStatus,
      afterStatus: newStatus,
      beforePriority: oldRow?.priority || 'ABSENT',
      afterPriority: newRow?.priority || 'ABSENT',
      beforeAction: oldRow?.action || null,
      afterAction: newRow?.action || null,
      beforeEvidence: oldRow?.sha256 || null,
      afterEvidence: newRow?.sha256 || null,
    };
  });
  const counts = Object.fromEntries([...new Set(changes.map(row => row.kind))].sort().map(kind => [kind, changes.filter(row => row.kind === kind).length]));
  const status = changes.some(row => row.kind === 'ESCALATED' || row.kind === 'ADDED') ? 'REVIEW' : changes.some(row => row.kind === 'CHANGED') ? 'INFO' : 'STABLE';
  return {
    schema: 'normies.servicePortfolioAttentionDiff.v1',
    generatedAt: now.toISOString(),
    status,
    before: { directory: rel(before.dir), generatedAt: before.pack.generatedAt, sha256: before.hash },
    after: { directory: rel(after.dir), generatedAt: after.pack.generatedAt, sha256: after.hash },
    summary: { lanes: changes.length, changes: counts, attentionMoves: changes.filter(row => ['ADDED', 'REMOVED', 'ESCALATED', 'DEESCALATED'].includes(row.kind)).length },
    changes,
    boundary: 'Offline local attention diff only. It describes evidence movement, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
}

export function validateAttentionDiff(diff) {
  const errors = [];
  if (diff?.schema !== 'normies.servicePortfolioAttentionDiff.v1') errors.push('schema mismatch');
  if (diff?.localOnly !== true || !/not .*authority/i.test(diff?.boundary || '')) errors.push('negative local-only boundary required');
  if (!['STABLE', 'INFO', 'REVIEW'].includes(diff?.status)) errors.push('invalid status');
  if (!Array.isArray(diff?.changes)) errors.push('changes required');
  for (const row of diff?.changes || []) {
    if (!['ADDED', 'REMOVED', 'ESCALATED', 'DEESCALATED', 'CHANGED', 'UNCHANGED'].includes(row.kind)) errors.push(`invalid change kind ${row.tokenId}`);
    if (!row.tokenId || !row.beforeStatus || !row.afterStatus) errors.push(`incomplete change ${row.tokenId}`);
  }
  for (const side of ['before', 'after']) if (!/^[a-f0-9]{64}$/.test(diff?.[side]?.sha256 || '')) errors.push(`${side} source hash required`);
  return errors;
}

function markdown(diff) {
  const lines = ['# Normies service portfolio attention diff', '', `Status: **${diff.status}**`, `Generated: ${diff.generatedAt}`, '', diff.boundary, '', `Lanes: ${diff.summary.lanes} | Attention moves: ${diff.summary.attentionMoves}`, '', '| Kind | Normie | Before | After | Action |', '|---|---|---|---|---|'];
  for (const row of diff.changes) lines.push(`| ${row.kind} | ${row.name} (#${row.tokenId}) | ${row.beforeStatus} | ${row.afterStatus} | ${row.afterAction || row.beforeAction || 'No action recorded'} |`);
  lines.push('', '## Source packs', '', `- Before: ${diff.before.directory} (${diff.before.sha256})`, `- After: ${diff.after.directory} (${diff.after.sha256})`, '', 'Run `./verify-attention-diff.sh` before trusting this comparison.', '');
  return lines.join('\n');
}
function html(diff) { return `<!doctype html><meta charset="utf-8"><title>Normies portfolio attention diff</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.ESCALATED,.ADDED{color:#f88}.DEESCALATED{color:#9c9}.CHANGED{color:#fc6}code{color:#9cf}</style><h1>Normies service portfolio attention diff</h1><p>Status: <b>${esc(diff.status)}</b> | Lanes: ${diff.summary.lanes} | Attention moves: ${diff.summary.attentionMoves}</p><p>${esc(diff.boundary)}</p><table><tr><th>Kind</th><th>Normie</th><th>Before</th><th>After</th><th>Action</th></tr>${diff.changes.map(row => `<tr><td class="${esc(row.kind)}">${esc(row.kind)}</td><td>${esc(row.name)} (#${esc(row.tokenId)})</td><td>${esc(row.beforeStatus)}</td><td>${esc(row.afterStatus)}</td><td>${esc(row.afterAction || row.beforeAction || 'No action recorded')}</td></tr>`).join('')}</table>`; }
function csvText(diff) { return [['kind','tokenId','name','beforeStatus','afterStatus','beforePriority','afterPriority','beforeAction','afterAction','beforeEvidence','afterEvidence'], ...diff.changes.map(row => [row.kind,row.tokenId,row.name,row.beforeStatus,row.afterStatus,row.beforePriority,row.afterPriority,row.beforeAction,row.afterAction,row.beforeEvidence,row.afterEvidence])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const d=JSON.parse(fs.readFileSync("attention-diff.json","utf8")); if(d.schema!=="normies.servicePortfolioAttentionDiff.v1"||d.localOnly!==true||!Array.isArray(d.changes)||d.changes.some(r=>!r.tokenId||!r.beforeStatus||!r.afterStatus)) process.exit(1); console.log("PASS attention diff",d.status,d.changes.length,"lanes");\'\n'; }

export function writeAttentionDiff(diff, out) {
  const dir = path.join(out, `diff-${diff.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'attention-diff.json'), JSON.stringify({ ...diff, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'attention-diff.md'), markdown(diff));
  fs.writeFileSync(path.join(dir, 'attention-diff.csv'), csvText(diff));
  fs.writeFileSync(path.join(dir, 'index.html'), html(diff));
  fs.writeFileSync(path.join(dir, 'verify-attention-diff.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-attention-diff.mjs --before DIR --after DIR [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const before = loadPack(opts.before, 'before'); const after = loadPack(opts.after, 'after'); const diff = buildAttentionDiff(before, after); const errors = validateAttentionDiff(diff); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); diff.outputDir = rel(writeAttentionDiff(diff, opts.out)); console.log(opts.json ? JSON.stringify(diff, null, 2) : `SERVICE_PORTFOLIO_ATTENTION_DIFF ${diff.status} lanes=${diff.summary.lanes} moves=${diff.summary.attentionMoves} output=${diff.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

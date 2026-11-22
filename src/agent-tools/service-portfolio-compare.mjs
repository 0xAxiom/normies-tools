#!/usr/bin/env node
/**
 * Compare two saved Normie service portfolio reviews.
 *
 * Turns two local portfolio packets into a regression and recovery queue:
 * added, removed, improved, regressed, changed, and unchanged lanes. It
 * preserves source hashes, emits portable Markdown/HTML/JSON/CSV output,
 * and writes a verifier. Local-only: no RPC, API calls, signing, payments,
 * transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-compares');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|buy now|sell now)/i;
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, UNKNOWN: 2, READY: 1, MISSING: 0 };
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => fs.readFileSync(p, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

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
  if (!opts.help && (!opts.before || !opts.after)) throw new Error('--before and --after are required');
  return opts;
}

export function readPortfolio(file) {
  if (!exists(file)) throw new Error(`portfolio file not found: ${file}`);
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid portfolio JSON: ${file}: ${error.message}`); }
  const errors = validatePortfolio(packet);
  if (errors.length) throw new Error(`${file}: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolio(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReview.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!['BLOCKED', 'REVIEW', 'STALE', 'READY', 'UNCLASSIFIED'].includes(lane.priority)) errors.push(`bad priority ${lane.tokenId}`);
    if (typeof lane.stale !== 'boolean') errors.push(`bad stale flag ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sha256 || '')) errors.push(`bad hash ${lane.tokenId}`);
  }
  return errors;
}

function rank(lane) {
  if (!lane) return STATUS_RANK.MISSING;
  if (lane.status === 'BLOCK') return STATUS_RANK.BLOCK;
  if (lane.status === 'REVIEW') return STATUS_RANK.REVIEW;
  if (lane.stale || lane.priority === 'STALE') return STATUS_RANK.REVIEW;
  if (lane.status === 'READY') return STATUS_RANK.READY;
  return STATUS_RANK.UNKNOWN;
}
function transition(before, after) {
  if (!before) return 'ADDED';
  if (!after) return 'REMOVED';
  const oldRank = rank(before); const newRank = rank(after);
  if (newRank > oldRank) return 'REGRESSED';
  if (newRank < oldRank) return 'IMPROVED';
  if (before.sha256 !== after.sha256 || before.status !== after.status || before.stale !== after.stale) return 'CHANGED';
  return 'UNCHANGED';
}
function nextVerb(row) {
  if (row.transition === 'ADDED' || row.transition === 'REGRESSED') return `inspect service evidence for token ${row.tokenId}`;
  if (row.transition === 'IMPROVED') return `re-run service portfolio review for token ${row.tokenId}`;
  if (row.transition === 'REMOVED') return `confirm whether local evidence for token ${row.tokenId} was intentionally removed`;
  if (row.after?.stale) return `refresh stale service evidence for token ${row.tokenId}`;
  if (row.after?.status === 'REVIEW') return `review unresolved service evidence for token ${row.tokenId}`;
  return `verify unchanged service evidence for token ${row.tokenId}`;
}

export function comparePortfolios(before, after) {
  const oldMap = new Map((before.lanes || []).map(l => [String(l.tokenId), l]));
  const newMap = new Map((after.lanes || []).map(l => [String(l.tokenId), l]));
  const ids = [...new Set([...oldMap.keys(), ...newMap.keys()])].sort((a, b) => Number(a) - Number(b));
  const rows = ids.map(tokenId => {
    const oldLane = oldMap.get(tokenId) || null; const newLane = newMap.get(tokenId) || null;
    const row = { tokenId, transition: transition(oldLane, newLane), before: oldLane, after: newLane };
    row.nextVerb = nextVerb(row);
    return row;
  }).sort((a, b) => (a.transition === 'REGRESSED' ? -1 : 0) - (b.transition === 'REGRESSED' ? -1 : 0) || (a.transition === 'ADDED' ? -1 : 0) - (b.transition === 'ADDED' ? -1 : 0) || Number(a.tokenId) - Number(b.tokenId));
  const counts = Object.fromEntries(['ADDED','REMOVED','REGRESSED','IMPROVED','CHANGED','UNCHANGED'].map(k => [k, rows.filter(r => r.transition === k).length]));
  const status = counts.REGRESSED || counts.ADDED ? 'REVIEW' : counts.REMOVED || counts.CHANGED ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.servicePortfolioCompare.v1',
    generatedAt: new Date().toISOString(),
    status,
    before: { generatedAt: before.generatedAt || null, summary: before.summary || null },
    after: { generatedAt: after.generatedAt || null, summary: after.summary || null },
    summary: { ...counts, lanes: rows.length },
    rows,
    nextVerbs: rows.filter(r => r.transition !== 'UNCHANGED').slice(0, 8).map(r => r.nextVerb),
    boundary: 'Offline local service portfolio comparison only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validateCompare(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateCompare(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioCompare.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.rows)) errors.push('rows required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId))) errors.push(`bad token ${row.tokenId}`);
    if (!['ADDED','REMOVED','REGRESSED','IMPROVED','CHANGED','UNCHANGED'].includes(row.transition)) errors.push(`bad transition ${row.tokenId}`);
    if (UNSAFE.test(row.nextVerb || '')) errors.push(`unsafe next verb ${row.tokenId}`);
  }
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service portfolio comparison', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `Added: ${p.summary.ADDED} | Removed: ${p.summary.REMOVED} | Regressed: ${p.summary.REGRESSED} | Improved: ${p.summary.IMPROVED} | Changed: ${p.summary.CHANGED} | Unchanged: ${p.summary.UNCHANGED}`, '', '## Change queue', '', '| Token | Transition | Before | After | Next verb |', '|---:|---|---|---|---|'];
  for (const row of p.rows) lines.push(`| #${row.tokenId} | ${row.transition} | ${row.before?.priority || row.before?.status || 'none'} | ${row.after?.priority || row.after?.status || 'none'} | ${row.nextVerb} |`);
  lines.push('', '## Safe next verbs', '', ...p.nextVerbs.map(v => `- \`${v}\``), '');
  return lines.join('\n');
}
function html(p) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio comparison</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REGRESSED,.ADDED{color:#f88}.REMOVED,.CHANGED{color:#fc6}.IMPROVED{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio comparison</h1><p>Status: <b>${esc(p.status)}</b></p><p>${esc(p.boundary)}</p><p>Added ${p.summary.ADDED}, removed ${p.summary.REMOVED}, regressed ${p.summary.REGRESSED}, improved ${p.summary.IMPROVED}, changed ${p.summary.CHANGED}, unchanged ${p.summary.UNCHANGED}</p><table><tr><th>Token</th><th>Transition</th><th>Before</th><th>After</th><th>Next verb</th></tr>${p.rows.map(r => `<tr><td>#${esc(r.tokenId)}</td><td class="${esc(r.transition)}">${esc(r.transition)}</td><td>${esc(r.before?.priority || r.before?.status || 'none')}</td><td>${esc(r.after?.priority || r.after?.status || 'none')}</td><td>${esc(r.nextVerb)}</td></tr>`).join('')}</table>`;
}
function csvText(p) {
  const rows = [['tokenId','transition','beforeStatus','afterStatus','beforeHash','afterHash','nextVerb']];
  for (const r of p.rows) rows.push([r.tokenId, r.transition, r.before?.status || '', r.after?.status || '', r.before?.sha256 || '', r.after?.sha256 || '', r.nextVerb]);
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}
export function writeCompare(packet, out) {
  const dir = path.join(out, `compare-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-compare.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'portfolio-compare.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'portfolio-compare.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-portfolio-compare.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-compare.json","utf8")); const ok=p.schema==="normies.servicePortfolioCompare.v1"&&Array.isArray(p.rows)&&p.rows.every(r=>/^[0-9]+$/.test(r.tokenId)); if(!ok) process.exit(1); console.log("PASS portfolio compare",p.summary.lanes,"lanes",p.summary.REGRESSED,"regressed");\'\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Portfolio comparison\n\nRun `./verify-portfolio-compare.sh` to validate this local comparison packet.\n');
  return rel(dir);
}
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-compare.mjs --before FILE --after FILE [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = comparePortfolios(readPortfolio(opts.before), readPortfolio(opts.after));
      packet.outputDir = writeCompare(packet, opts.out);
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `PORTFOLIO_COMPARE ${packet.status} lanes=${packet.summary.lanes} regressed=${packet.summary.REGRESSED} improved=${packet.summary.IMPROVED} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

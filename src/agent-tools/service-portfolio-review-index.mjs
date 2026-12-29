#!/usr/bin/env node
/** Search saved portfolio reviews and expose the newest evidence per Normie lane. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-review-indexes');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, query: '', status: '', token: '', limit: 50, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--query') opts.query = argValue(argv, ++i, arg).toLowerCase();
    else if (arg === '--status') { opts.status = argValue(argv, ++i, arg).toUpperCase(); if (!['BLOCK', 'REVIEW', 'READY', 'MISSING'].includes(opts.status)) throw new Error('--status must be BLOCK, REVIEW, READY, or MISSING'); }
    else if (arg === '--token') opts.token = argValue(argv, ++i, arg);
    else if (arg === '--limit') { const n = Number(argValue(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--limit must be an integer from 1 to 1000'); opts.limit = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (opts.token && !/^\d+$/.test(opts.token)) throw new Error('--token must be numeric');
  return opts;
}

function walk(root, found = []) {
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) walk(file, found);
    else if (entry.isFile() && entry.name === 'portfolio-review.json') found.push(file);
  }
  return found;
}
function readPacket(file) {
  const raw = fs.readFileSync(file, 'utf8');
  let packet;
  try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${rel(file)}: ${error.message}`); }
  if (packet?.schema !== 'normies.servicePortfolioReview.v1') return null;
  return { file, raw, packet, sha256: sha256(raw) };
}
function priority(status, stale) { return status === 'BLOCK' ? 0 : status === 'REVIEW' ? 1 : stale ? 2 : 3; }
function searchable(row) { return [row.tokenId, row.status, row.priority, row.newestAt, row.source, ...(row.nextVerbs || [])].join(' ').toLowerCase(); }

export function buildReviewIndex({ root = DEFAULT_ROOT, query = '', status = '', token = '', limit = 50, now = new Date() } = {}) {
  const packets = walk(root).map(readPacket).filter(Boolean);
  const lanes = new Map();
  for (const source of packets) {
    for (const lane of source.packet.lanes || []) {
      const tokenId = String(lane.tokenId ?? '');
      if (!/^\d+$/.test(tokenId)) continue;
      const modifiedAt = lane.newestAt || lane.modifiedAt || source.packet.generatedAt;
      const row = { tokenId, status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: String(lane.priority || 'UNCLASSIFIED').toUpperCase(), stale: Boolean(lane.stale), newestAt: modifiedAt, packets: Number(lane.packets || 0), blockedPackets: Number(lane.blockedPackets || 0), unsafePackets: Number(lane.unsafePackets || 0), source: rel(source.file), sourceGeneratedAt: source.packet.generatedAt, sourceSha256: source.sha256, nextVerbs: Array.isArray(source.packet.nextVerbs) ? source.packet.nextVerbs.filter(v => String(v).includes(tokenId)).slice(0, 3) : [] };
      const previous = lanes.get(tokenId);
      if (!previous || Date.parse(row.sourceGeneratedAt || '') > Date.parse(previous.sourceGeneratedAt || '')) lanes.set(tokenId, row);
    }
  }
  const filtered = [...lanes.values()].filter(row => !status || row.status === status).filter(row => !token || row.tokenId === token).filter(row => !query || searchable(row).includes(query)).sort((a, b) => priority(a.status, a.stale) - priority(b.status, b.stale) || String(a.tokenId).localeCompare(String(b.tokenId), undefined, { numeric: true })).slice(0, limit);
  const counts = { total: lanes.size, matched: filtered.length, block: filtered.filter(r => r.status === 'BLOCK').length, review: filtered.filter(r => r.status === 'REVIEW').length, ready: filtered.filter(r => r.status === 'READY').length, stale: filtered.filter(r => r.stale).length };
  const packet = { schema: 'normies.servicePortfolioReviewIndex.v1', generatedAt: now.toISOString(), filters: { query, status, token, limit }, summary: counts, lanes: filtered, newVerb: 'Owners can search saved portfolio reviews and jump to the newest evidence packet for each Normie lane.', boundary: 'Offline review indexing only. This catalog routes local evidence, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateReviewIndex(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateReviewIndex(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReviewIndex.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  if (packet?.summary?.matched !== packet?.lanes?.length) errors.push('matched count mismatch');
  for (const row of packet?.lanes || []) {
    if (!/^\d+$/.test(row.tokenId)) errors.push(`invalid token ${row.tokenId}`);
    if (!['BLOCK', 'REVIEW', 'READY', 'MISSING', 'UNKNOWN'].includes(row.status)) errors.push(`invalid status ${row.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(row.sourceSha256 || '')) errors.push(`missing source hash ${row.tokenId}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe lane ${row.tokenId}`);
  }
  return errors;
}
function markdown(packet) {
  const f = packet.filters;
  const lines = ['# Normies service portfolio review index', '', `Generated: ${packet.generatedAt}`, packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Filters: query=${f.query || '(none)'} | status=${f.status || '(any)'} | token=${f.token || '(any)'}`, `Matches: ${packet.summary.matched} / ${packet.summary.total} | Block ${packet.summary.block} | Review ${packet.summary.review} | Ready ${packet.summary.ready} | Stale ${packet.summary.stale}`, '', '## Latest lane evidence', '', '| Rank | Token | Status | Priority | Stale | Packets | Blocked | Source |', '|---:|---:|---|---|---|---:|---:|---|', ...packet.lanes.map((row, i) => `| ${i + 1} | #${row.tokenId} | ${row.status} | ${row.priority} | ${row.stale ? 'yes' : 'no'} | ${row.packets} | ${row.blockedPackets} | ${row.source} |`), '', '## Safe next verbs', ...packet.lanes.flatMap(row => row.nextVerbs.map(verb => `- #${row.tokenId}: \`${verb}\``)), '', 'Run `./verify-review-index.sh` before trusting this packet.', ''];
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio review index</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio review index</h1><p>${esc(packet.boundary)}</p><p>Matches ${packet.summary.matched} of ${packet.summary.total}. Block ${packet.summary.block}, Review ${packet.summary.review}, Ready ${packet.summary.ready}, Stale ${packet.summary.stale}.</p><table><tr><th>Token</th><th>Status</th><th>Priority</th><th>Stale</th><th>Packets</th><th>Source</th></tr>${packet.lanes.map(row => `<tr><td>#${esc(row.tokenId)}</td><td class="${esc(row.status)}">${esc(row.status)}</td><td>${esc(row.priority)}</td><td>${row.stale ? 'yes' : 'no'}</td><td>${row.packets}</td><td>${esc(row.source)}</td></tr>`).join('')}</table><h2>Safe next verbs</h2><ul>${packet.lanes.flatMap(row => row.nextVerbs.map(verb => `<li>#${esc(row.tokenId)}: <code>${esc(verb)}</code></li>`)).join('')}</ul>`; }
function csvText(packet) { return [['tokenId','status','priority','stale','newestAt','packets','blockedPackets','unsafePackets','source','sourceSha256'], ...packet.lanes.map(r => [r.tokenId,r.status,r.priority,r.stale,r.newestAt,r.packets,r.blockedPackets,r.unsafePackets,r.source,r.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("review-index.json","utf8")); const ok=new Set(["BLOCK","REVIEW","READY","MISSING","UNKNOWN"]); if(p.schema!=="normies.servicePortfolioReviewIndex.v1"||p.localOnly!==true||p.summary.matched!==p.lanes.length||p.lanes.some(r=>!/^\\d+$/.test(r.tokenId)||!ok.has(r.status)||!/^[a-f0-9]{64}$/.test(r.sourceSha256)||/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i.test(JSON.stringify(r)))) process.exit(1); console.log("PASS portfolio review index",p.summary.matched,"lanes");\'\n'; }
export function writeReviewIndex(packet, out = DEFAULT_OUT) { const dir = path.join(out, `index-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'review-index.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'review-index.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'review-index.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-review-index.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-review-index.mjs [--root DIR] [--out DIR] [--query TEXT] [--status BLOCK|REVIEW|READY|MISSING] [--token ID] [--limit N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildReviewIndex(opts); const dir = writeReviewIndex(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_REVIEW_INDEX matches=${packet.summary.matched} block=${packet.summary.block} review=${packet.summary.review} ready=${packet.summary.ready} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

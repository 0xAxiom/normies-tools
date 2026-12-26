#!/usr/bin/env node
/**
 * Offline portfolio pipeline for Normie service evidence.
 *
 * Routes saved stage packets in order, stops reachability at the first BLOCK,
 * and emits a portable review bundle. It has no wallet, signer, spend, or
 * live-action authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-pipelines');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const STAGE_ORDER = ['identity', 'consumer', 'observability', 'risk', 'incident', 'recovery', 'release', 'handoff'];
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_DATA, tokenId: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') opts.tokenId = value(argv, ++i, arg);
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && (!opts.tokenId || !/^\d+$/.test(opts.tokenId))) throw new Error('--token requires a numeric token id');
  return opts;
}

function statusOf(packet) {
  const raw = String(packet?.status || packet?.decision || packet?.gate || packet?.route || '').toUpperCase();
  if (['READY', 'GO', 'OPEN', 'CLEAR', 'CLOSED', 'CLOSE', 'ACCEPT'].includes(raw)) return 'READY';
  if (['BLOCK', 'REFUSE', 'DENY', 'HOLD', 'CONTAIN'].includes(raw)) return 'BLOCK';
  return 'REVIEW';
}
function tokenIds(value, found = new Set()) {
  if (Array.isArray(value)) for (const item of value) tokenIds(item, found);
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
    if (/tokenid/i.test(key) && /^\d+$/.test(String(item))) found.add(String(item));
    else tokenIds(item, found);
  }
  return found;
}
function stageName(file, packet) {
  const name = `${path.basename(file)} ${packet?.schema || ''}`.toLowerCase();
  for (const stage of STAGE_ORDER) if (name.includes(stage)) return stage;
  return null;
}
function walk(root) {
  const files = [];
  const visit = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') visit(file);
      else if (entry.isFile() && entry.name.endsWith('.json')) files.push(file);
    }
  };
  visit(root);
  return files;
}
export function discoverStages(root, tokenId) {
  const candidates = [];
  for (const file of walk(root)) {
    let packet;
    try { packet = JSON.parse(read(file)); } catch { continue; }
    if (!tokenIds(packet).has(String(tokenId))) continue;
    const kind = stageName(file, packet);
    if (!kind) continue;
    candidates.push({ kind, file: rel(file), sha256: sha256(read(file)), packet, mtimeMs: fs.statSync(file).mtimeMs });
  }
  const chosen = new Map();
  for (const candidate of candidates.sort((a, b) => a.mtimeMs - b.mtimeMs)) chosen.set(candidate.kind, candidate);
  return STAGE_ORDER.flatMap(kind => chosen.has(kind) ? [chosen.get(kind)] : []);
}

export function buildPortfolioPipeline({ tokenId, stages = [], now = new Date() } = {}) {
  if (!/^\d+$/.test(String(tokenId))) throw new Error('tokenId must be numeric');
  if (!Array.isArray(stages) || !stages.length) throw new Error('at least one stage is required');
  const seen = new Set();
  let blocked = false;
  const rows = stages.map((stage, index) => {
    const kind = String(stage.kind || `stage-${index + 1}`);
    if (seen.has(kind)) throw new Error(`duplicate stage ${kind}`);
    seen.add(kind);
    const ids = tokenIds(stage.packet);
    if (ids.size && !ids.has(String(tokenId))) throw new Error(`token mismatch in ${kind}`);
    const status = statusOf(stage.packet);
    const reachable = !blocked;
    if (reachable && status === 'BLOCK') blocked = true;
    return { order: index + 1, kind, status, reachable, file: String(stage.file || ''), sha256: stage.sha256 || sha256(JSON.stringify(stage.packet || {})), schema: stage.packet?.schema || null, reason: stage.packet?.reason || stage.packet?.detail || stage.packet?.attention || null };
  });
  const blockedRow = rows.find(row => row.reachable && row.status === 'BLOCK');
  const status = blockedRow ? 'BLOCK' : rows.some(row => row.reachable && row.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const summary = { total: rows.length, ready: rows.filter(row => row.status === 'READY').length, review: rows.filter(row => row.status === 'REVIEW').length, block: rows.filter(row => row.status === 'BLOCK').length, reachable: rows.filter(row => row.reachable).length };
  const packet = { schema: 'normies.servicePortfolioPipeline.v1', generatedAt: now.toISOString(), tokenId: String(tokenId), status, blockedAt: blockedRow?.kind || null, summary, stages: rows, nextVerb: blockedRow ? `inspect ${blockedRow.kind} evidence for token ${tokenId}` : status === 'REVIEW' ? `review the first unresolved stage for token ${tokenId}` : `handoff token ${tokenId} using the verified local packet`, boundary: 'Offline portfolio pipeline only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioPipeline(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}
export function validatePortfolioPipeline(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioPipeline.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!/^\d+$/.test(String(packet?.tokenId || ''))) errors.push('numeric token required');
  if (!packet?.summary || !Array.isArray(packet?.stages) || !packet.stages.length) errors.push('pipeline fields required');
  for (const row of packet?.stages || []) {
    if (!row.kind || !['READY', 'REVIEW', 'BLOCK'].includes(row.status)) errors.push(`invalid stage ${row.kind}`);
    if (UNSAFE.test(`${row.file} ${row.reason || ''}`)) errors.push(`unsafe stage ${row.kind}`);
  }
  if (UNSAFE.test(packet?.nextVerb || '')) errors.push('unsafe next verb');
  return errors;
}
function markdown(p) { return ['# Normies service portfolio pipeline', '', `Token: **#${p.tokenId}**`, `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `**Next verb:** ${p.nextVerb}`, '', `Stages: ${p.summary.total} | Ready: ${p.summary.ready} | Review: ${p.summary.review} | Block: ${p.summary.block} | Reachable: ${p.summary.reachable}`, '', '| Order | Stage | Status | Reachable | Evidence | Reason |', '|---:|---|---|---|---|---|', ...p.stages.map(row => `| ${row.order} | ${row.kind} | ${row.status} | ${row.reachable ? 'yes' : 'no'} | ${row.file} | ${row.reason || 'none'} |`), '', '## Safety boundary', '- This packet is local evidence routing, not permission to sign, spend, deploy, post, or broadcast.', ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio pipeline</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio pipeline</h1><p>Token #${esc(p.tokenId)} | Status: <b class="${p.status}">${p.status}</b> | Next: ${esc(p.nextVerb)}</p><p>${esc(p.boundary)}</p><table><tr><th>Order</th><th>Stage</th><th>Status</th><th>Reachable</th><th>Evidence</th></tr>${p.stages.map(row => `<tr><td>${row.order}</td><td>${esc(row.kind)}</td><td class="${row.status}">${row.status}</td><td>${row.reachable ? 'yes' : 'no'}</td><td>${esc(row.file)}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['order','kind','status','reachable','file','sha256','reason'], ...p.stages.map(row => [row.order,row.kind,row.status,row.reachable,row.file,row.sha256,row.reason])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-pipeline.json","utf8")); const bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send)/i; if(p.schema!=="normies.servicePortfolioPipeline.v1"||!p.localOnly||!/^\\d+$/.test(p.tokenId)||!p.stages.length||bad.test(JSON.stringify(p))) process.exit(1); console.log("PASS portfolio pipeline",p.tokenId,p.status,p.summary.total,"stages");\'\n'; }
export function writePortfolioPipeline(packet, out = DEFAULT_OUT) { const dir = path.join(out, `pipeline-${packet.tokenId}-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-pipeline.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-pipeline.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-pipeline.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-pipeline.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-pipeline.mjs --token TOKEN [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const stages = discoverStages(opts.root, opts.tokenId); const packet = buildPortfolioPipeline({ tokenId: opts.tokenId, stages }); const dir = writePortfolioPipeline(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_PIPELINE ${packet.status} token=${packet.tokenId} stages=${packet.summary.total} reachable=${packet.summary.reachable} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

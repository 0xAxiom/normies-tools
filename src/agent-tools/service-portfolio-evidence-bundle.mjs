#!/usr/bin/env node
/**
 * Offline evidence bundle for a saved Normies service portfolio review.
 *
 * Copies the selected review and every referenced source packet into a
 * self-verifying directory, preserving hashes and an explicit local-only
 * boundary. It has no RPC, signer, payment, deployment, posting, or broadcast
 * authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-evidence-bundles');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

function newestReview(root) {
  if (!fs.existsSync(root)) throw new Error(`review root not found: ${root}`);
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  const candidates = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(packet.lanes) || !packet.generatedAt) return null;
    return { file, raw, packet, time: Date.parse(packet.generatedAt) };
  }).filter(item => item && Number.isFinite(item.time)).sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
  if (!candidates.length) throw new Error('no valid portfolio-review.json packets found');
  return candidates[0];
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: '', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') { opts.token = value(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function safeSourcePath(source) {
  if (!source || typeof source !== 'string' || path.isAbsolute(source) || source.includes('..')) throw new Error(`unsafe source path: ${source}`);
  const file = path.resolve(ROOT, source);
  if (file !== ROOT && !file.startsWith(`${ROOT}${path.sep}`)) throw new Error(`source escapes repo: ${source}`);
  return file;
}

export function buildEvidenceBundle({ root = DEFAULT_ROOT, token = '', now = new Date() } = {}) {
  const review = newestReview(root);
  const lanes = review.packet.lanes.filter(lane => !token || String(lane.tokenId) === token);
  if (!lanes.length) throw new Error(token ? `no portfolio lane found for token ${token}` : 'portfolio review contains no lanes');
  const sourceRows = [];
  const seen = new Set();
  for (const lane of lanes) {
    if (UNSAFE.test(JSON.stringify(lane))) throw new Error(`unsafe content in lane ${lane.tokenId}`);
    for (const source of Array.isArray(lane.sources) ? lane.sources : []) {
      const file = safeSourcePath(source.source);
      if (seen.has(file)) continue;
      seen.add(file);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`missing source packet: ${source.source}`);
      const raw = fs.readFileSync(file);
      const actualSha = sha256(raw);
      if (source.sha256 && source.sha256 !== actualSha) throw new Error(`hash drift: ${source.source}`);
      sourceRows.push({ tokenId: String(lane.tokenId), kind: source.kind || 'unknown', stage: source.stage || 'unknown', status: String(source.status || 'UNKNOWN').toUpperCase(), source: source.source, bytes: raw.length, sha256: actualSha, stale: Boolean(source.staleSource) });
    }
  }
  const reviewSha = sha256(review.raw);
  const decisions = { BLOCK: lanes.filter(lane => String(lane.status).toUpperCase() === 'BLOCK').length, REVIEW: lanes.filter(lane => String(lane.status).toUpperCase() === 'REVIEW').length, READY: lanes.filter(lane => String(lane.status).toUpperCase() === 'READY').length };
  const packet = {
    schema: 'normies.servicePortfolioEvidenceBundle.v1', generatedAt: now.toISOString(), sourceReview: { path: rel(review.file), generatedAt: review.packet.generatedAt, sha256: reviewSha }, filters: { token },
    summary: { lanes: lanes.length, sources: sourceRows.length, ...decisions, staleSources: sourceRows.filter(row => row.stale).length }, lanes: lanes.map(lane => ({ tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: lane.priority || null, packets: Number(lane.packets || 0) })), sources: sourceRows,
    nextVerbs: lanes.map(lane => `review evidence for token ${lane.tokenId} before handoff`),
    boundary: 'Offline evidence bundle only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true,
    newVerb: 'Owners can package a self-verifying Normies service evidence bundle for review or handoff.',
  };
  const errors = validateEvidenceBundle(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return { packet, review, sourceFiles: sourceRows.map(row => path.resolve(ROOT, row.source)) };
}

export function validateEvidenceBundle(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioEvidenceBundle.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize .*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length || !Array.isArray(packet?.sources)) errors.push('lanes and sources required');
  if (packet?.summary?.sources !== packet?.sources?.length) errors.push('source count mismatch');
  for (const lane of packet?.lanes || []) if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid lane token ${lane.tokenId}`);
  for (const source of packet?.sources || []) {
    if (!/^data\//.test(source.source) || !/^[a-f0-9]{64}$/.test(source.sha256) || UNSAFE.test(JSON.stringify(source))) errors.push(`invalid source ${source.source}`);
  }
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio evidence bundle', '', `Generated: ${p.generatedAt}`, `Lanes: ${p.summary.lanes} | Sources: ${p.summary.sources} | BLOCK: ${p.summary.BLOCK} | REVIEW: ${p.summary.REVIEW} | READY: ${p.summary.READY}`, '', p.newVerb, '', p.boundary, '', `Source review: ${p.sourceReview.path} (${p.sourceReview.generatedAt})`, '', '## Included sources', '', '| Token | Kind | Stage | Status | Stale | Bytes | SHA-256 | Path |', '|---:|---|---|---|---|---:|---|---|', ...p.sources.map(s => `| #${s.tokenId} | ${s.kind} | ${s.stage} | ${s.status} | ${s.stale ? 'yes' : 'no'} | ${s.bytes} | ${s.sha256} | ${s.source} |`), '', '## Safe next verbs', ...p.nextVerbs.map(v => `- ${v}`), '', 'Run `./verify-evidence-bundle.sh` before trusting this bundle.', ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies evidence bundle</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio evidence bundle</h1><p>${esc(p.newVerb)}</p><p>${esc(p.boundary)}</p><p>Lanes: ${p.summary.lanes} | Sources: ${p.summary.sources} | BLOCK ${p.summary.BLOCK} | REVIEW ${p.summary.REVIEW} | READY ${p.summary.READY}</p><table><tr><th>Token</th><th>Kind</th><th>Stage</th><th>Status</th><th>Stale</th><th>Bytes</th><th>Source</th></tr>${p.sources.map(s => `<tr><td>#${esc(s.tokenId)}</td><td>${esc(s.kind)}</td><td>${esc(s.stage)}</td><td class="${esc(s.status)}">${esc(s.status)}</td><td>${s.stale ? 'yes' : 'no'}</td><td>${s.bytes}</td><td><code>${esc(s.source)}</code></td></tr>`).join('')}</table>`; }
function csvText(p) { return [['tokenId','kind','stage','status','stale','bytes','sha256','source'], ...p.sources.map(s => [s.tokenId,s.kind,s.stage,s.status,s.stale,s.bytes,s.sha256,s.source])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return String.raw`#!/bin/sh
set -eu
cd "$(dirname "$0")"
node --input-type=module -e 'import fs from "node:fs"; import crypto from "node:crypto"; const p=JSON.parse(fs.readFileSync("evidence-bundle.json","utf8")); const ok=p.schema==="normies.servicePortfolioEvidenceBundle.v1"&&p.localOnly===true&&p.summary.sources===p.sources.length; if(!ok) process.exit(1); for(const s of p.sources){const b=fs.readFileSync(s.bundlePath); if(crypto.createHash("sha256").update(b).digest("hex")!==s.sha256) process.exit(1);} console.log("PASS evidence bundle",p.summary.lanes,"lanes",p.summary.sources,"sources");'
`; }

export function writeEvidenceBundle({ packet, review, sourceFiles }, out = DEFAULT_OUT) {
  const dir = path.join(out, `bundle-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  const evidenceDir = path.join(dir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.copyFileSync(review.file, path.join(dir, 'portfolio-review.json'));
  const copied = new Map();
  for (const file of sourceFiles) {
    const relative = rel(file);
    const destination = path.join(evidenceDir, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file, destination);
    copied.set(relative, path.relative(dir, destination).replaceAll(path.sep, '/'));
  }
  const withBundlePaths = { ...packet, sources: packet.sources.map(source => ({ ...source, bundlePath: copied.get(source.source) })) };
  fs.writeFileSync(path.join(dir, 'evidence-bundle.json'), JSON.stringify({ ...withBundlePaths, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'evidence-bundle.md'), markdown(withBundlePaths));
  fs.writeFileSync(path.join(dir, 'evidence-bundle.csv'), csvText(withBundlePaths));
  fs.writeFileSync(path.join(dir, 'index.html'), html(withBundlePaths));
  fs.writeFileSync(path.join(dir, 'verify-evidence-bundle.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-evidence-bundle.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const result = buildEvidenceBundle(opts); const dir = writeEvidenceBundle(result, opts.out); console.log(opts.json ? JSON.stringify({ ...result.packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_EVIDENCE_BUNDLE lanes=${result.packet.summary.lanes} sources=${result.packet.summary.sources} output=${rel(dir)}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

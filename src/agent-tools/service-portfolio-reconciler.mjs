#!/usr/bin/env node
/** Reconcile saved Normie service portfolio evidence before trusting it. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-reconciliations');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findReviews(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  return files.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid portfolio review JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review packet: ${file}`);
    return { file, packet };
  }).sort((a, b) => Date.parse(a.packet.generatedAt) - Date.parse(b.packet.generatedAt));
}

function resolveSource(source, reviewFile, root) {
  if (!source) return null;
  if (path.isAbsolute(source)) return source;
  const fromRoot = path.resolve(ROOT, source);
  if (fs.existsSync(fromRoot)) return fromRoot;
  return path.resolve(path.dirname(reviewFile), source);
}

export function buildPortfolioReconciliation({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const reviews = findReviews(root);
  if (!reviews.length) throw new Error('one portfolio review snapshot is required');
  const latest = reviews.at(-1);
  if (!latest.packet.lanes.length) throw new Error('at least one portfolio lane is required');
  const findings = [];
  for (const lane of latest.packet.lanes) {
    for (const source of lane.sources || []) {
      const file = resolveSource(source.source, latest.file, root);
      const exists = Boolean(file && fs.existsSync(file));
      const actualHash = exists ? sha256(read(file)) : null;
      let classification = 'VERIFIED';
      if (!exists) classification = 'MISSING';
      else if (source.sha256 && source.sha256 !== actualHash) classification = 'HASH_DRIFT';
      else if (source.staleSource) classification = 'STALE_SOURCE';
      findings.push({ tokenId: String(lane.tokenId), kind: source.kind || 'unknown', stage: source.stage || 'unknown', source: source.source || null, resolved: file ? rel(file) : null, expectedSha256: source.sha256 || null, actualSha256: actualHash, classification, unsafe: Boolean(source.unsafe) });
    }
  }
  const counts = Object.fromEntries(['VERIFIED', 'MISSING', 'HASH_DRIFT', 'STALE_SOURCE', 'UNSAFE'].map(k => [k, 0]));
  for (const row of findings) { counts[row.classification]++; if (row.unsafe) counts.UNSAFE++; }
  const repairQueue = findings.filter(row => row.classification !== 'VERIFIED' || row.unsafe).sort((a, b) => ({ MISSING: 0, HASH_DRIFT: 1, UNSAFE: 2, STALE_SOURCE: 3 }[a.classification] ?? 9) - ({ MISSING: 0, HASH_DRIFT: 1, UNSAFE: 2, STALE_SOURCE: 3 }[b.classification] ?? 9)).map(row => row.classification === 'MISSING' ? `restore missing ${row.kind} evidence for token ${row.tokenId}` : row.classification === 'HASH_DRIFT' ? `re-hash ${row.kind} evidence for token ${row.tokenId} before trust` : row.classification === 'UNSAFE' ? `remove unsafe command shape from ${row.kind} evidence for token ${row.tokenId}` : `refresh stale ${row.kind} evidence for token ${row.tokenId}`);
  const summary = { reviews: reviews.length, latestGeneratedAt: latest.packet.generatedAt, sources: findings.length, verified: counts.VERIFIED, missing: counts.MISSING, drifted: counts.HASH_DRIFT, stale: counts.STALE_SOURCE, unsafe: counts.UNSAFE };
  const packet = { schema: 'normies.servicePortfolioReconciliation.v1', generatedAt: now.toISOString(), status: repairQueue.length ? 'REVIEW' : 'READY', sourceReview: { file: rel(latest.file), generatedAt: latest.packet.generatedAt }, summary, findings, repairQueue, newVerb: 'Owners can reconcile portfolio evidence and route repair work before trusting a service handoff.', boundary: 'Offline evidence reconciliation only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioReconciliation(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioReconciliation(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReconciliation.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.sourceReview?.file || !Array.isArray(packet?.findings) || !Array.isArray(packet?.repairQueue)) errors.push('reconciliation fields required');
  for (const row of packet?.findings || []) if (!/^\d+$/.test(row.tokenId) || !['VERIFIED','MISSING','HASH_DRIFT','STALE_SOURCE'].includes(row.classification)) errors.push(`invalid finding ${row.tokenId}`);
  for (const verb of packet?.repairQueue || []) if (UNSAFE.test(verb)) errors.push(`unsafe repair verb ${verb}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio reconciliation', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Latest review: ${p.sourceReview.file}`, `Sources: ${p.summary.sources} | Verified: ${p.summary.verified} | Missing: ${p.summary.missing} | Hash drift: ${p.summary.drifted} | Stale: ${p.summary.stale}`, '', '| Token | Kind | Classification | Expected hash | Actual hash |', '|---:|---|---|---|---|', ...p.findings.map(row => `| #${row.tokenId} | ${row.kind} | ${row.classification} | ${row.expectedSha256 || 'none'} | ${row.actualSha256 || 'none'} |`), '', '## Repair queue', ...p.repairQueue.map(verb => `- ${verb}`), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio reconciliation</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.MISSING,.HASH_DRIFT{color:#f88}.STALE_SOURCE{color:#fc6}.VERIFIED{color:#8f8}</style><h1>Normies service portfolio reconciliation</h1><p>Status: <b>${esc(p.status)}</b> | Sources: ${p.summary.sources} | Drift: ${p.summary.drifted}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>Kind</th><th>Classification</th><th>Actual hash</th></tr>${p.findings.map(row => `<tr><td>#${esc(row.tokenId)}</td><td>${esc(row.kind)}</td><td class="${row.classification}">${row.classification}</td><td>${esc(row.actualSha256 || 'missing')}</td></tr>`).join('')}</table><h2>Repair queue</h2><ul>${p.repairQueue.map(verb => `<li>${esc(verb)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['tokenId','kind','stage','classification','source','resolved','expectedSha256','actualSha256'], ...p.findings.map(row => [row.tokenId,row.kind,row.stage,row.classification,row.source,row.resolved,row.expectedSha256,row.actualSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-reconciliation.json","utf8")); if(p.schema!=="normies.servicePortfolioReconciliation.v1"||!p.localOnly||p.findings.some(f=>/PRIVATE_KEY|NET_PRIVATE_KEY/.test(JSON.stringify(f)))) process.exit(1); console.log("PASS portfolio reconciliation",p.summary.sources,"sources",p.summary.drifted,"drifted");\'\n'; }
export function writePortfolioReconciliation(packet, out = DEFAULT_OUT) { const dir = path.join(out, `reconciliation-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-reconciliation.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-reconciliation.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-reconciliation.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-reconciliation.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-reconciler.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioReconciliation(opts); const dir = writePortfolioReconciliation(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_RECONCILIATION ${packet.status} sources=${packet.summary.sources} drifted=${packet.summary.drifted} missing=${packet.summary.missing} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

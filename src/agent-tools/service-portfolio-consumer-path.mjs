#!/usr/bin/env node
/**
 * Offline portfolio consumer-path report for Normie services.
 *
 * Discovers saved consumer-path packets, ranks READY/REVIEW/BLOCK lanes, keeps
 * source hashes, and emits portable Markdown, HTML, JSON, CSV, and a verifier.
 * Local-only: no RPC, API calls, signing, payments, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-consumer-paths');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-consumer-paths');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|sign\s+transaction|fund\s+wallet|bond\s+now|post\s+now|deploy\s+now|buy\s+now|sell\s+now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') opts.token = value(argv, ++i, arg);
    else if (arg === '--recent') {
      const n = Number(value(argv, ++i, arg));
      if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('--recent must be an integer from 1 to 100');
      opts.recent = n;
    } else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.token && opts.recent === null) throw new Error('choose a selector with --token or --recent');
  if (!opts.help && opts.token && !/^\d+$/.test(opts.token)) throw new Error('--token must be numeric');
  if (!opts.help && opts.token && opts.recent !== null) throw new Error('choose only one selector');
  return opts;
}

function walk(root) {
  const files = [];
  const visit = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name === 'consumer-path.json') files.push(file);
    }
  };
  visit(root);
  return files;
}
function tokenFrom(packet, file) {
  const raw = packet?.tokenId ?? path.basename(path.dirname(file)).match(/token-(\d+)/)?.[1];
  return String(raw ?? '');
}
function statusOf(packet) {
  const raw = String(packet?.status || packet?.decision || packet?.gate || '').toUpperCase();
  if (['READY', 'GO', 'CLEAR', 'ACCEPT', 'CLOSED', 'CLOSE'].includes(raw)) return 'READY';
  if (['BLOCK', 'DENY', 'REFUSE', 'HOLD'].includes(raw)) return 'BLOCK';
  return 'REVIEW';
}
function safeBoundary(packet) { return String(packet?.safeBoundary || packet?.boundary || ''); }
function nextVerb(packet, tokenId) { return String(packet?.nextVerb || packet?.newVerb || `inspect consumer evidence for token ${tokenId}`); }

export function discoverSources(root = DEFAULT_ROOT, { token = null, recent = null } = {}) {
  const candidates = walk(root).map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch { return null; }
    const tokenId = tokenFrom(packet, file);
    if (!/^\d+$/.test(tokenId)) return null;
    if (token && tokenId !== token) return null;
    return { file: rel(file), absoluteFile: file, sha256: sha256(read(file)), packet, tokenId, mtimeMs: fs.statSync(file).mtimeMs };
  }).filter(Boolean).sort((a, b) => a.mtimeMs - b.mtimeMs || Number(a.tokenId) - Number(b.tokenId));
  const latest = new Map();
  for (const source of candidates) latest.set(source.tokenId, source);
  const rows = [...latest.values()].sort((a, b) => Number(a.tokenId) - Number(b.tokenId));
  return recent === null ? rows : rows.slice(-recent);
}

export function buildPortfolioConsumerPath({ sources = [], selector = 'portfolio', now = new Date(), out = null } = {}) {
  if (!Array.isArray(sources) || !sources.length) throw new Error('at least one consumer-path source is required');
  const lanes = sources.map(source => {
    const tokenId = String(source.tokenId ?? source.packet?.tokenId ?? '');
    const status = statusOf(source.packet);
    return {
      tokenId,
      status,
      serviceId: source.packet?.serviceId || `local-normie-service-${tokenId}`,
      nextVerb: nextVerb(source.packet, tokenId),
      safeBoundary: safeBoundary(source.packet),
      source: source.file,
      sha256: source.sha256,
      evidence: Array.isArray(source.packet?.evidence) ? source.packet.evidence.length : 0,
    };
  }).sort((a, b) => ({ BLOCK: 0, REVIEW: 1, READY: 2 }[a.status] - ({ BLOCK: 0, REVIEW: 1, READY: 2 }[b.status]) || Number(a.tokenId) - Number(b.tokenId)));
  const summary = { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, block: lanes.filter(l => l.status === 'BLOCK').length };
  const packet = {
    schema: 'normies.servicePortfolioConsumerPath.v1',
    generatedAt: now.toISOString(),
    selector,
    status: summary.block ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY',
    summary,
    lanes,
    newVerb: 'Operators can inspect consumer reachability across saved Normie service paths in one local report.',
    boundary: 'Offline portfolio consumer-path report only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  if (out) packet.outputDir = writePortfolioConsumerPath(packet, out);
  return packet;
}

export function validatePortfolioConsumerPath(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioConsumerPath.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status)) errors.push('invalid portfolio status');
  if (!packet?.summary || !Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('portfolio fields required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sha256 || '')) errors.push(`missing source hash ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet?.boundary || ''))) errors.push('unsafe boundary');
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio consumer path', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | Ready: ${packet.summary.ready} | Review: ${packet.summary.review} | Block: ${packet.summary.block}`, '', '| Token | Status | Service | Evidence | Next verb |', '|---:|---|---|---:|---|', ...packet.lanes.map(l => `| #${l.tokenId} | ${l.status} | ${l.serviceId} | ${l.evidence} | ${l.nextVerb} |`), '', '## Source packets', ...packet.lanes.map(l => `- #${l.tokenId}: ${l.source} (${l.sha256})`), '', '## Safe reruns', ...packet.lanes.map(l => `- \`node src/agent-tools/service-consumer-path.mjs --token ${l.tokenId}\``), ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio consumer path</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio consumer path</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | Ready: ${packet.summary.ready} | Review: ${packet.summary.review} | Block: ${packet.summary.block}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Status</th><th>Service</th><th>Evidence</th><th>Next verb</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${l.status}">${l.status}</td><td>${esc(l.serviceId)}</td><td>${l.evidence}</td><td>${esc(l.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['tokenId','status','serviceId','evidence','nextVerb','source','sha256'], ...packet.lanes.map(l => [l.tokenId,l.status,l.serviceId,l.evidence,l.nextVerb,l.source,l.sha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-consumer-path.json","utf8")); const bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send|sign transaction)/i; const ok=p.schema==="normies.servicePortfolioConsumerPath.v1"&&p.localOnly&&["READY","REVIEW","BLOCK"].includes(p.status)&&p.lanes.length>0&&!bad.test(JSON.stringify(p)); if(!ok) process.exit(1); console.log("PASS portfolio consumer path",p.status,p.summary.lanes,"lanes");\'\n'; }
export function writePortfolioConsumerPath(packet, out = DEFAULT_OUT) { const dir = path.join(out, `portfolio-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-consumer-path.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-consumer-path.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-consumer-path.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-consumer-path.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-consumer-path.mjs --token ID | --recent N [--root DIR] [--out DIR] [--json]'); }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const sources = discoverSources(opts.root, { token: opts.token, recent: opts.recent });
      if (!sources.length) throw new Error('no consumer-path.json packets found for the selected scope');
      const selector = opts.token ? `token-${opts.token}` : `recent-${opts.recent}`;
      const packet = buildPortfolioConsumerPath({ sources, selector, out: opts.out });
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_CONSUMER_PATH ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} block=${packet.summary.block} output=${rel(packet.outputDir)}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

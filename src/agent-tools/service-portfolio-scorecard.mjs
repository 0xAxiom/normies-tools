#!/usr/bin/env node
/**
 * Offline fleet scorecard for Normie service lanes.
 *
 * Turns a saved portfolio review into a ranked health scorecard with repair,
 * inspect, verify, and handoff routes. It is a local review aid only: no RPC,
 * API calls, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-scorecards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const STATUS_BASE = { BLOCK: 25, REVIEW: 60, READY: 92, UNKNOWN: 35 };
const ROUTE_ORDER = { REPAIR: 0, INSPECT: 1, VERIFY: 2, HANDOFF: 3 };
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { review: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--review') opts.review = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function latestReview(root = DATA) {
  const dir = path.join(root, 'service-portfolio-reviews');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  const dirs = names.filter(name => fs.existsSync(path.join(dir, name, 'portfolio-review.json'))).sort();
  return dirs.length ? path.join(dir, dirs.at(-1), 'portfolio-review.json') : null;
}

export function scoreLane(lane) {
  const status = String(lane.status || 'UNKNOWN').toUpperCase();
  const base = STATUS_BASE[status] ?? STATUS_BASE.UNKNOWN;
  const packets = Math.max(0, Number(lane.packets || 0));
  const stages = Math.max(0, Number(lane.stages || 0));
  const blockedPackets = Math.max(0, Number(lane.blockedPackets || 0));
  const unsafePackets = Math.max(0, Number(lane.unsafePackets || 0));
  const stale = Boolean(lane.stale);
  const completeness = Math.min(12, stages * 2 + Math.min(4, packets));
  const penalties = (stale ? 12 : 0) + blockedPackets * 8 + unsafePackets * 20;
  const quality = Math.max(0, Math.min(100, base + completeness - penalties));
  let route = 'HANDOFF';
  if (status === 'BLOCK' || unsafePackets > 0 || blockedPackets > 0) route = 'REPAIR';
  else if (stale) route = 'INSPECT';
  else if (status === 'REVIEW') route = 'VERIFY';
  return {
    tokenId: String(lane.tokenId),
    status: ['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(status) ? status : 'UNKNOWN',
    quality,
    packets,
    stages,
    stale,
    blockedPackets,
    unsafePackets,
    priority: route === 'REPAIR' ? 'P0' : route === 'INSPECT' ? 'P1' : route === 'VERIFY' ? 'P2' : 'P3',
    route,
    nextVerb: route === 'REPAIR' ? `repair evidence for token ${lane.tokenId}` : route === 'INSPECT' ? `inspect stale evidence for token ${lane.tokenId}` : route === 'VERIFY' ? `verify review gates for token ${lane.tokenId}` : `handoff ready evidence for token ${lane.tokenId}`,
    source: lane.source || null,
    sourceHash: lane.sha256 || null,
  };
}

export function buildPortfolioScorecard({ lanes, root = DATA, now = new Date(), source = null } = {}) {
  if (!Array.isArray(lanes) || !lanes.length) throw new Error('at least one portfolio lane is required');
  const scored = lanes.map(scoreLane).sort((a, b) => ROUTE_ORDER[a.route] - ROUTE_ORDER[b.route] || a.quality - b.quality || Number(a.tokenId) - Number(b.tokenId));
  const averageQuality = Math.round(scored.reduce((sum, lane) => sum + lane.quality, 0) / scored.length);
  const summary = {
    lanes: scored.length,
    averageQuality,
    blocked: scored.filter(lane => lane.status === 'BLOCK').length,
    review: scored.filter(lane => lane.status === 'REVIEW').length,
    ready: scored.filter(lane => lane.status === 'READY').length,
    repair: scored.filter(lane => lane.route === 'REPAIR').length,
    inspect: scored.filter(lane => lane.route === 'INSPECT').length,
    verify: scored.filter(lane => lane.route === 'VERIFY').length,
    handoff: scored.filter(lane => lane.route === 'HANDOFF').length,
    stale: scored.filter(lane => lane.stale).length,
  };
  const packet = {
    schema: 'normies.servicePortfolioScorecard.v1',
    generatedAt: now.toISOString(),
    status: summary.repair ? 'REPAIR' : summary.inspect || summary.verify ? 'REVIEW' : 'READY',
    source: source ? { file: source.file, sha256: source.sha256 } : { file: null, sha256: null },
    summary,
    lanes: scored,
    nextVerbs: scored.slice(0, 8).map(lane => lane.nextVerb),
    nextCommands: scored.slice(0, 8).map(lane => `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`),
    newVerb: 'Owners can rank an entire service fleet by evidence health and choose the next bounded route.',
    boundary: 'Offline portfolio scorecard only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validatePortfolioScorecard(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioScorecard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioScorecard.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.summary || !Number.isInteger(packet.summary.averageQuality) || !Array.isArray(packet?.lanes)) errors.push('summary and lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`);
    if (!['BLOCK','REVIEW','READY','UNKNOWN'].includes(lane.status)) errors.push(`invalid status ${lane.tokenId}`);
    if (!['REPAIR','INSPECT','VERIFY','HANDOFF'].includes(lane.route)) errors.push(`invalid route ${lane.tokenId}`);
    if (!Number.isInteger(lane.quality) || lane.quality < 0 || lane.quality > 100) errors.push(`invalid quality ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  for (const command of packet?.nextCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio scorecard', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | Average quality: ${packet.summary.averageQuality}/100 | Repair: ${packet.summary.repair} | Inspect: ${packet.summary.inspect} | Verify: ${packet.summary.verify} | Handoff: ${packet.summary.handoff}`, '', '| Token | Route | Status | Quality | Packets | Stale | Next verb |', '|---:|---|---|---:|---:|---:|---|', ...packet.lanes.map(lane => `| #${lane.tokenId} | ${lane.route} | ${lane.status} | ${lane.quality} | ${lane.packets} | ${lane.stale ? 'yes' : 'no'} | ${lane.nextVerb} |`), '', '## Safe next commands', ...packet.nextCommands.map(command => `- \`${command}\``), '', `Source: ${packet.source.file || 'fixture or direct input'}${packet.source.sha256 ? ` (${packet.source.sha256})` : ''}`, ''].join('\n');
}
function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio scorecard</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REPAIR{color:#f88}.INSPECT,.VERIFY{color:#fc6}.HANDOFF{color:#8f8}</style><h1>Normies service portfolio scorecard</h1><p>Status: <b>${esc(packet.status)}</b> | Average quality: <b>${packet.summary.averageQuality}/100</b></p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Route</th><th>Status</th><th>Quality</th><th>Packets</th><th>Stale</th><th>Next verb</th></tr>${packet.lanes.map(lane => `<tr><td>#${esc(lane.tokenId)}</td><td class="${lane.route}">${lane.route}</td><td>${lane.status}</td><td>${lane.quality}</td><td>${lane.packets}</td><td>${lane.stale ? 'yes' : 'no'}</td><td>${esc(lane.nextVerb)}</td></tr>`).join('')}</table><h2>Safe next commands</h2><ul>${packet.nextCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`;
}
function csvText(packet) { return [['tokenId','route','status','quality','packets','stages','stale','blockedPackets','unsafePackets','nextVerb'], ...packet.lanes.map(lane => [lane.tokenId,lane.route,lane.status,lane.quality,lane.packets,lane.stages,lane.stale,lane.blockedPackets,lane.unsafePackets,lane.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-scorecard.json","utf8")); const unsafe=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send)/i; const ok=p.schema==="normies.servicePortfolioScorecard.v1"&&p.localOnly&&p.lanes.length>0&&p.lanes.every(l=>l.quality>=0&&l.quality<=100&&!unsafe.test(JSON.stringify(l))); if(!ok) process.exit(1); console.log("PASS portfolio scorecard",p.status,p.summary.lanes,"lanes",p.summary.averageQuality+"/100");\'\n'; }
export function writePortfolioScorecard(packet, out = DEFAULT_OUT) { const dir = path.join(out, `scorecard-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-scorecard.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-scorecard.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-scorecard.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-scorecard.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-scorecard.mjs [--review FILE] [--out DIR] [--json]'); }
function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return usage();
  const reviewFile = opts.review || latestReview();
  if (!reviewFile) throw new Error('no saved portfolio review found; run service-portfolio-review.mjs first');
  const body = read(reviewFile);
  const review = JSON.parse(body);
  if (review.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(review.lanes)) throw new Error('review file is not a normies.servicePortfolioReview.v1 packet');
  const packet = buildPortfolioScorecard({ lanes: review.lanes, now: new Date(), source: { file: rel(reviewFile), sha256: sha256(body) } });
  const outputDir = writePortfolioScorecard(packet, opts.out);
  console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(outputDir) }, null, 2) : `SERVICE_PORTFOLIO_SCORECARD ${packet.status} lanes=${packet.summary.lanes} average=${packet.summary.averageQuality}/100 output=${rel(outputDir)}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { main(); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

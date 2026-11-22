#!/usr/bin/env node
/**
 * Replay saved Normies service portfolio reviews as a chronological timeline.
 *
 * Turns many local portfolio-review packets into per-token state trajectories,
 * regression/recovery counts, and a portable review queue. Local-only: no RPC,
 * API calls, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-timelines');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|buy now|sell now)/i;
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, UNKNOWN: 2, READY: 1, MISSING: 0 };
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: null, limit: 50, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--token') { const v = value(argv, ++i, a); if (!/^\d+$/.test(v) || Number(v) > 9999) throw new Error('--token must be an integer from 0 to 9999'); opts.token = String(Number(v)); }
    else if (a === '--limit') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error('--limit must be an integer from 1 to 500'); opts.limit = n; }
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function collectFiles(root) {
  const found = [];
  const walk = dir => {
    for (const entry of list(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === 'portfolio-review.json') found.push(file);
    }
  };
  walk(root);
  return found;
}

export function loadReviews(root, limit = 50) {
  return collectFiles(root).map(file => {
    let packet;
    try { packet = json(file); } catch (error) { throw new Error(`invalid portfolio review ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review schema: ${file}`);
    if (!packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid generatedAt: ${file}`);
    return { file: rel(file), packet };
  }).sort((a, b) => Date.parse(a.packet.generatedAt) - Date.parse(b.packet.generatedAt)).slice(-limit);
}

function rankLane(lane) {
  if (!lane) return STATUS_RANK.MISSING;
  if (lane.status === 'BLOCK') return STATUS_RANK.BLOCK;
  if (lane.status === 'REVIEW' || lane.priority === 'STALE') return STATUS_RANK.REVIEW;
  if (lane.status === 'READY') return STATUS_RANK.READY;
  return STATUS_RANK.UNKNOWN;
}
function state(lane) { return lane?.status || 'MISSING'; }
function nextVerb(row) {
  if (row.regressions > 0 && row.currentState === 'BLOCK') return `inspect service evidence for token ${row.tokenId}`;
  if (row.regressions > 0) return `review service regression for token ${row.tokenId}`;
  if (row.recoveries > 0) return `verify recovered service evidence for token ${row.tokenId}`;
  if (row.currentState === 'BLOCK') return `inspect blocked service evidence for token ${row.tokenId}`;
  if (row.currentState === 'REVIEW') return `review unresolved service evidence for token ${row.tokenId}`;
  return `verify service evidence trend for token ${row.tokenId}`;
}

export function buildTimeline({ reviews, token = null }) {
  const snapshots = reviews.map(r => ({ generatedAt: r.packet.generatedAt, source: r.file }));
  const ids = [...new Set(reviews.flatMap(r => r.packet.lanes.map(l => String(l.tokenId))).filter(id => !token || id === token))].sort((a, b) => Number(a) - Number(b));
  const trajectories = ids.map(tokenId => {
    const points = reviews.map(r => ({ generatedAt: r.packet.generatedAt, source: r.file, lane: r.packet.lanes.find(l => String(l.tokenId) === tokenId) || null })).filter(p => p.lane);
    const states = points.map(p => state(p.lane));
    let regressions = 0; let recoveries = 0;
    for (let i = 1; i < points.length; i++) {
      const before = rankLane(points[i - 1].lane); const after = rankLane(points[i].lane);
      if (after > before) regressions++;
      if (after < before) recoveries++;
    }
    const current = points.at(-1)?.lane || null;
    const row = { tokenId, snapshots: points.length, states, currentState: state(current), currentPriority: current?.priority || 'MISSING', regressions, recoveries, firstSeen: points[0]?.generatedAt || null, lastSeen: points.at(-1)?.generatedAt || null, sources: points.map(p => p.source), hashes: points.map(p => p.lane.sha256 || null) };
    row.nextVerb = nextVerb(row);
    return row;
  }).sort((a, b) => b.regressions - a.regressions || b.recoveries - a.recoveries || Number(a.tokenId) - Number(b.tokenId));
  const summary = {
    snapshots: snapshots.length,
    trajectories: trajectories.length,
    regressions: trajectories.reduce((n, t) => n + t.regressions, 0),
    recoveries: trajectories.reduce((n, t) => n + t.recoveries, 0),
    blocked: trajectories.filter(t => t.currentState === 'BLOCK').length,
    review: trajectories.filter(t => t.currentState === 'REVIEW').length,
    ready: trajectories.filter(t => t.currentState === 'READY').length,
  };
  const status = summary.blocked || summary.review ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.servicePortfolioTimeline.v1', generatedAt: new Date().toISOString(), status, selector: token ? `token-${token}` : 'all', snapshots, summary, trajectories, nextVerbs: trajectories.filter(t => t.regressions || t.currentState !== 'READY').slice(0, 8).map(t => t.nextVerb), boundary: 'Offline local service portfolio timeline only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateTimeline(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateTimeline(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioTimeline.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.snapshots) || !Array.isArray(packet?.trajectories)) errors.push('snapshots and trajectories required');
  for (let i = 1; i < (packet?.snapshots || []).length; i++) if (Date.parse(packet.snapshots[i - 1].generatedAt) > Date.parse(packet.snapshots[i].generatedAt)) errors.push('snapshots are not chronological');
  for (const t of packet?.trajectories || []) {
    if (!/^\d+$/.test(String(t.tokenId))) errors.push(`bad token ${t.tokenId}`);
    if (!Array.isArray(t.states) || t.states.length !== t.snapshots) errors.push(`bad states ${t.tokenId}`);
    if (t.regressions < 0 || t.recoveries < 0) errors.push(`bad counts ${t.tokenId}`);
  }
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  return errors;
}

function markdown(p) {
  const lines = ['# Normies service portfolio timeline', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Selector: ${p.selector}`, '', p.boundary, '', `Snapshots: ${p.summary.snapshots} | Trajectories: ${p.summary.trajectories} | Regressions: ${p.summary.regressions} | Recoveries: ${p.summary.recoveries} | Current blocked: ${p.summary.blocked} | Current review: ${p.summary.review}`, '', '## Trajectories', '', '| Token | States | Regressions | Recoveries | Current | Next verb |', '|---:|---|---:|---:|---|---|'];
  for (const t of p.trajectories) lines.push(`| #${t.tokenId} | ${t.states.join(' → ')} | ${t.regressions} | ${t.recoveries} | ${t.currentState} | ${t.nextVerb} |`);
  lines.push('', '## Safe next verbs', '', ...p.nextVerbs.map(v => `- \`${v}\``), '');
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio timeline</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio timeline</h1><p>Status: <b>${esc(p.status)}</b> | Snapshots: ${p.summary.snapshots} | Regressions: ${p.summary.regressions} | Recoveries: ${p.summary.recoveries}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>States</th><th>Regressions</th><th>Recoveries</th><th>Current</th><th>Next verb</th></tr>${p.trajectories.map(t => `<tr><td>#${esc(t.tokenId)}</td><td>${esc(t.states.join(' → '))}</td><td>${t.regressions}</td><td>${t.recoveries}</td><td class="${esc(t.currentState)}">${esc(t.currentState)}</td><td>${esc(t.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['tokenId','states','regressions','recoveries','currentState','currentPriority','firstSeen','lastSeen','nextVerb'], ...p.trajectories.map(t => [t.tokenId, t.states.join(' > '), t.regressions, t.recoveries, t.currentState, t.currentPriority, t.firstSeen, t.lastSeen, t.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
export function writeTimeline(packet, out) { const dir = path.join(out, `timeline-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-timeline.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-timeline.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-timeline.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-timeline.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-timeline.json","utf8")); if(p.schema!=="normies.servicePortfolioTimeline.v1"||!Array.isArray(p.snapshots)||!Array.isArray(p.trajectories)) process.exit(1); console.log("PASS portfolio timeline",p.summary.trajectories,"trajectories",p.summary.regressions,"regressions");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Portfolio timeline\n\nRun `./verify-portfolio-timeline.sh` to validate this local timeline packet.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-timeline.mjs [--root DIR] [--token ID] [--limit N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const reviews = loadReviews(opts.root, opts.limit); if (!reviews.length) throw new Error(`No portfolio reviews found under ${opts.root}`); const packet = buildTimeline({ reviews, token: opts.token }); packet.outputDir = rel(writeTimeline(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `PORTFOLIO_TIMELINE ${packet.status} snapshots=${packet.summary.snapshots} trajectories=${packet.summary.trajectories} regressions=${packet.summary.regressions} recoveries=${packet.summary.recoveries} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

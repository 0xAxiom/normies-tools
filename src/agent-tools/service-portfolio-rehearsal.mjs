#!/usr/bin/env node
/**
 * Offline service portfolio rehearsal room.
 *
 * Replays saved portfolio-review history into an ordered, bounded rehearsal:
 * inspect the evidence, verify the current state, stage the next local rerun,
 * and define a rollback checkpoint. It never authorizes live actions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-rehearsals');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const STATUS_RANK = { BLOCK: 4, REVIEW: 3, UNKNOWN: 2, READY: 1, MISSING: 0 };
const list = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: null, limit: 50, steps: 4, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--token') { const v = value(argv, ++i, a); if (!/^\d+$/.test(v) || Number(v) > 9999) throw new Error('--token must be an integer from 0 to 9999'); opts.token = String(Number(v)); }
    else if (a === '--limit') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error('--limit must be an integer from 1 to 500'); opts.limit = n; }
    else if (a === '--steps') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 3 || n > 8) throw new Error('--steps must be an integer from 3 to 8'); opts.steps = n; }
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && !opts.token) throw new Error('Choose exactly one selector: --token <id>');
  return opts;
}

function collectFiles(root) {
  const found = [];
  const walk = dir => { for (const entry of list(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') found.push(file); } };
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

function rank(lane) { return STATUS_RANK[lane?.status] ?? STATUS_RANK.UNKNOWN; }
function state(lane) { return lane?.status || 'MISSING'; }
function laneHistory(reviews, token) {
  return reviews.map(review => ({ generatedAt: review.packet.generatedAt, source: review.file, lane: review.packet.lanes.find(l => String(l.tokenId) === token) || null })).filter(x => x.lane);
}
function nextVerb(history) {
  const current = history.at(-1)?.lane;
  const previous = history.at(-2)?.lane;
  if (!current) return 'generate a portfolio review before rehearsing';
  if (state(current) === 'BLOCK') return 'inspect blocked evidence and record the repair boundary';
  if (previous && rank(current) > rank(previous)) return 'review the regression before rerunning downstream packets';
  if (state(current) === 'REVIEW') return 'verify the stale or unresolved evidence before handoff';
  return 'verify the latest local evidence before advancing';
}
function checkpoints(history, token, steps) {
  const current = history.at(-1)?.lane;
  const prior = history.at(-2)?.lane;
  const currentState = state(current);
  const regression = prior && rank(current) > rank(prior);
  const base = [
    { id: 'inspect', verb: currentState === 'BLOCK' ? 'inspect blocked service evidence' : 'inspect current service evidence', command: `node src/agent-tools/service-portfolio-review.mjs --token ${token}`, expect: 'source packet paths and status are visible' },
    { id: 'verify', verb: regression ? 'verify the portfolio regression boundary' : 'verify current service status', command: `node src/agent-tools/service-verification-pack.mjs --token ${token}`, expect: 'local evidence and hashes are valid' },
    { id: 'stage', verb: currentState === 'READY' ? 'stage a bounded local rerun' : 'stage the missing or stale evidence rerun', command: `node src/agent-tools/service-action-plan.mjs --token ${token} --owner operator`, expect: 'next command is local-only and owner-assigned' },
    { id: 'rollback', verb: 'record the rollback checkpoint before changing evidence', command: `node src/agent-tools/service-baseline-lock.mjs --token ${token}`, expect: 'baseline hash exists before the next local change' },
    { id: 'handoff', verb: 'prepare the operator handoff after verification', command: `node src/agent-tools/service-operator-handoff.mjs --token ${token}`, expect: 'handoff packet names evidence and unresolved boundaries' },
    { id: 'recheck', verb: 'recheck the portfolio after the rehearsal', command: `node src/agent-tools/service-portfolio-review.mjs --token ${token}`, expect: 'new review can be compared with this rehearsal' },
    { id: 'close', verb: 'close the rehearsal with a receipt', command: `node src/agent-tools/service-portfolio-rehearsal.mjs --token ${token}`, expect: 'rehearsal packet remains reproducible' },
    { id: 'report', verb: 'report unresolved evidence to the owner', command: `node src/agent-tools/service-operator-console.mjs --token ${token}`, expect: 'owner sees the next safe verb and no live authority' },
  ];
  return base.slice(0, steps);
}

export function validateRehearsal(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioRehearsal.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status)) errors.push('bad status');
  if (packet?.localOnly !== true) errors.push('localOnly boundary required');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    if (!Array.isArray(lane.checkpoints) || lane.checkpoints.length < 3) errors.push(`checkpoints required ${lane.tokenId}`);
    for (const checkpoint of lane.checkpoints || []) {
      if (!checkpoint.id || !checkpoint.verb || !checkpoint.command) errors.push(`malformed checkpoint ${lane.tokenId}`);
      if (UNSAFE.test(`${checkpoint.verb}\n${checkpoint.command}`)) errors.push(`unsafe checkpoint ${lane.tokenId}/${checkpoint.id}`);
    }
  }
  return errors;
}

export function buildRehearsal({ reviews, selector, token, steps = 4, now = new Date() }) {
  const history = laneHistory(reviews, token);
  if (!history.length) throw new Error(`No portfolio review lane found for token ${token}`);
  const current = history.at(-1).lane;
  const status = state(current) === 'BLOCK' ? 'BLOCK' : state(current) === 'READY' && !history.slice(1).some((x, i) => rank(x.lane) > rank(history[i].lane)) ? 'READY' : 'REVIEW';
  const lane = { tokenId: token, name: current.name || `Normie #${token}`, status, currentState: state(current), history: history.map(x => ({ generatedAt: x.generatedAt, source: x.source, status: state(x.lane), priority: x.lane.priority || null, sha256: x.lane.sha256 || null })), nextVerb: nextVerb(history), checkpoints: checkpoints(history, token, steps), localOnly: true };
  const packet = { schema: 'normies.servicePortfolioRehearsal.v1', generatedAt: now.toISOString(), selector, status, summary: { checkpoints: lane.checkpoints.length, snapshots: history.length, regressions: history.slice(1).filter((x, i) => rank(x.lane) > rank(history[i].lane)).length, recoveries: history.slice(1).filter((x, i) => rank(x.lane) < rank(history[i].lane)).length }, lanes: [lane], localOnly: true, boundary: 'Offline local service portfolio rehearsal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateRehearsal(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

function markdown(p) {
  const l = ['# Normies service portfolio rehearsal', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `Snapshots: ${p.summary.snapshots} | Regressions: ${p.summary.regressions} | Recoveries: ${p.summary.recoveries}`, ''];
  for (const lane of p.lanes) { l.push(`## ${lane.name} (#${lane.tokenId})`, '', `Current: **${lane.currentState}**`, `Next verb: ${lane.nextVerb}`, '', '| Step | Verb | Command | Expected receipt |', '|---|---|---|---|'); for (const c of lane.checkpoints) l.push(`| ${c.id} | ${c.verb} | \`${c.command}\` | ${c.expect} |`); l.push('', 'History:', ...lane.history.map(h => `- ${h.generatedAt}: ${h.status} (${h.source})`), ''); }
  return `${l.join('\n')}\n`;
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio rehearsal</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio rehearsal</h1><p>Status: <b class="${esc(p.status)}">${esc(p.status)}</b> | Snapshots: ${p.summary.snapshots} | Regressions: ${p.summary.regressions}</p><p>${esc(p.boundary)}</p>${p.lanes.map(l => `<h2>${esc(l.name)} (#${esc(l.tokenId)}) <span class="${esc(l.status)}">${esc(l.status)}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Step</th><th>Verb</th><th>Command</th><th>Expected receipt</th></tr>${l.checkpoints.map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c.verb)}</td><td><code>${esc(c.command)}</code></td><td>${esc(c.expect)}</td></tr>`).join('')}</table>`).join('')}`; }
function csvText(p) { return [['tokenId','status','step','verb','command','expect'], ...p.lanes.flatMap(l => l.checkpoints.map(c => [l.tokenId,l.status,c.id,c.verb,c.command,c.expect]))].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
export function writeRehearsal(packet, out) { const dir = path.join(out, `${packet.selector}-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'rehearsal.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'rehearsal.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'rehearsal.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-rehearsal.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("rehearsal.json","utf8")); if(p.schema!=="normies.servicePortfolioRehearsal.v1"||!p.localOnly||!p.lanes.length||p.lanes.some(l=>l.checkpoints.length<3)) process.exit(1); console.log("PASS service portfolio rehearsal",p.summary.checkpoints,"checkpoints");\'\n', { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-rehearsal.mjs --token <id> [--root DIR] [--limit N] [--steps N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const reviews = loadReviews(opts.root, opts.limit); const selector = `token-${opts.token}`; const packet = buildRehearsal({ reviews, selector, token: opts.token, steps: opts.steps }); packet.outputDir = rel(writeRehearsal(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_REHEARSAL ${packet.status} snapshots=${packet.summary.snapshots} checkpoints=${packet.summary.checkpoints} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

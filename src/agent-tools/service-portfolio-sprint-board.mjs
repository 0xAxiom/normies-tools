#!/usr/bin/env node
/** Turn a saved service portfolio review into a bounded local sprint board. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-sprint-boards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { review: null, out: DEFAULT_OUT, owner: 'operator', days: 5, capacity: 3, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--review') opts.review = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = argValue(argv, ++i, arg);
    else if (arg === '--days') opts.days = positiveInt(argValue(argv, ++i, arg), arg, 30);
    else if (arg === '--capacity') opts.capacity = positiveInt(argValue(argv, ++i, arg), arg, 100);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.review) throw new Error('--review FILE is required');
  return opts;
}
function positiveInt(value, flag, max) { const n = Number(value); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }
function readReview(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`review file not found: ${file}`);
  const body = fs.readFileSync(file, 'utf8');
  let review; try { review = JSON.parse(body); } catch (error) { throw new Error(`invalid review JSON: ${error.message}`); }
  if (review?.schema !== 'normies.servicePortfolioReview.v1' || !review.generatedAt || Number.isNaN(Date.parse(review.generatedAt)) || !Array.isArray(review.lanes) || !review.lanes.length) throw new Error('review must be a non-empty normies.servicePortfolioReview.v1 packet');
  for (const lane of review.lanes) if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`invalid tokenId ${lane.tokenId}`);
  return { review, body, sha256: sha256(body) };
}
function lanePlan(lane) {
  const status = String(lane.status || '').toUpperCase();
  const unsafe = Number(lane.unsafePackets || 0);
  const blocked = Number(lane.blockedPackets || 0);
  if (unsafe > 0) return { priority: 'P0', verb: 'contain', reason: `Quarantine ${unsafe} unsafe packet${unsafe === 1 ? '' : 's'} before handoff or public copy.` };
  if (status === 'BLOCK' || blocked > 0) return { priority: 'P0', verb: 'resolve', reason: `Resolve ${blocked || 1} blocking evidence packet${blocked === 1 ? '' : 's'} before progression.` };
  if (status === 'REVIEW' || lane.stale === true) return { priority: 'P1', verb: 'repair', reason: 'Refresh review evidence and rerun the affected local verifier.' };
  return { priority: 'P2', verb: 'verify', reason: 'Preserve a fresh local verifier receipt before the next handoff.' };
}
function commandFor(lane) { return `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`; }

export function buildSprintBoard({ review, now = new Date(), days = 5, capacity = 3, owner = 'operator' }) {
  const loaded = typeof review === 'string' ? readReview(review) : review;
  if (!loaded?.review?.lanes?.length) throw new Error('review lanes are required');
  const ranked = loaded.review.lanes.map(lane => {
    const plan = lanePlan(lane);
    return { tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: plan.priority, verb: plan.verb, reason: plan.reason, packets: Number(lane.packets || 0), blockedPackets: Number(lane.blockedPackets || 0), unsafePackets: Number(lane.unsafePackets || 0), source: String(lane.source || ''), safeCommand: commandFor(lane) };
  }).sort((a, b) => ({ P0: 0, P1: 1, P2: 2 }[a.priority] - ({ P0: 0, P1: 1, P2: 2 }[b.priority]) || b.blockedPackets - a.blockedPackets || b.unsafePackets - a.unsafePackets || Number(a.tokenId) - Number(b.tokenId)));
  const tasks = ranked.map((task, index) => ({ ...task, day: Math.min(days, Math.floor(index / capacity) + 1), owner, overloaded: Math.floor(index / capacity) + 1 > days }));
  const summary = { lanes: tasks.length, tasks: tasks.length, days, capacity, blocked: tasks.filter(t => t.verb === 'resolve').length, unsafe: tasks.filter(t => t.verb === 'contain').length, repair: tasks.filter(t => t.verb === 'repair').length, verify: tasks.filter(t => t.verb === 'verify').length, overloaded: tasks.filter(t => t.overloaded).length };
  const packet = { schema: 'normies.servicePortfolioSprintBoard.v1', generatedAt: now.toISOString(), owner, summary, tasks, source: { file: typeof review === 'string' ? rel(review) : String(loaded.source || 'inline-review'), generatedAt: loaded.review.generatedAt, sha256: loaded.sha256 || sha256(JSON.stringify(loaded.review)) }, newVerb: 'Owners can schedule a saved service portfolio into a bounded, safety-first local sprint.', boundary: 'Offline sprint planning only. It creates context and rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateSprintBoard(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateSprintBoard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioSprintBoard.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.source?.file || !/^[a-f0-9]{64}$/.test(packet?.source?.sha256 || '')) errors.push('source receipt required');
  if (!packet?.summary || !Number.isInteger(packet.summary.days) || !Number.isInteger(packet.summary.capacity)) errors.push('summary scheduling fields required');
  if (!Array.isArray(packet?.tasks) || !packet.tasks.length) errors.push('tasks required');
  for (const task of packet?.tasks || []) {
    if (!/^\d+$/.test(String(task.tokenId))) errors.push(`invalid token ${task.tokenId}`);
    if (!['P0','P1','P2'].includes(task.priority)) errors.push(`invalid priority ${task.tokenId}`);
    if (!['contain','resolve','repair','verify'].includes(task.verb)) errors.push(`invalid verb ${task.tokenId}`);
    if (!Number.isInteger(task.day) || task.day < 1 || task.day > packet.summary.days) errors.push(`invalid day ${task.tokenId}`);
    if (UNSAFE.test(`${task.reason} ${task.safeCommand}`)) errors.push(`unsafe task ${task.tokenId}`);
  }
  return errors;
}
function markdown(packet) {
  return ['# Normies service portfolio sprint board', '', `Decision: **${packet.summary.blocked || packet.summary.unsafe ? 'HOLD' : 'OPEN'}**`, `Generated: ${packet.generatedAt}`, `Owner: ${packet.owner}`, '', packet.newVerb, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Days: ${packet.summary.days} | Capacity/day: ${packet.summary.capacity} | P0 blocked/unsafe: ${packet.summary.blocked + packet.summary.unsafe} | Overloaded: ${packet.summary.overloaded}`, '', '| Day | Priority | Token | Verb | Status | Reason |', '|---:|---|---:|---|---|---|', ...packet.tasks.map(task => `| ${task.day} | ${task.priority} | #${task.tokenId} | ${task.verb} | ${task.status} | ${task.reason} |`), '', '## Safe local reruns', ...packet.tasks.map(task => `- Day ${task.day}, #${task.tokenId}: \`${task.safeCommand}\``), '', `Review source: ${packet.source.file}`, ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio sprint board</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#9cf}code{color:#9cf}</style><h1>Normies service portfolio sprint board</h1><p>Owner: <b>${esc(packet.owner)}</b> | Days: ${packet.summary.days} | Capacity/day: ${packet.summary.capacity}</p><p>${esc(packet.newVerb)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Day</th><th>Priority</th><th>Token</th><th>Verb</th><th>Status</th><th>Reason</th></tr>${packet.tasks.map(t => `<tr><td>${t.day}</td><td class="${t.priority}">${t.priority}</td><td>#${esc(t.tokenId)}</td><td>${esc(t.verb)}</td><td>${esc(t.status)}</td><td>${esc(t.reason)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['day','priority','tokenId','verb','status','owner','overloaded','packets','blockedPackets','unsafePackets','source','reason','safeCommand'], ...packet.tasks.map(t => [t.day,t.priority,t.tokenId,t.verb,t.status,t.owner,t.overloaded,t.packets,t.blockedPackets,t.unsafePackets,t.source,t.reason,t.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module <<\'NODE\'\nimport fs from "node:fs";\nconst p=JSON.parse(fs.readFileSync("portfolio-sprint-board.json","utf8"));\nconst bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.(env|key)|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i;\nif(p.schema!=="normies.servicePortfolioSprintBoard.v1"||p.localOnly!==true||!Array.isArray(p.tasks)||!p.tasks.length||p.tasks.some(t=>bad.test(t.safeCommand)||t.day<1||t.day>p.summary.days)) process.exit(1);\nconsole.log("PASS portfolio sprint board",p.tasks.length,"tasks",p.summary.days,"days");\nNODE\n'; }
export function writeSprintBoard(packet, outRoot = DEFAULT_OUT) { const dir = path.join(outRoot, `${packet.generatedAt.slice(0, 10)}-${packet.owner}-sprint-board`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-sprint-board.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-sprint-board.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-sprint-board.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-sprint-board.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-sprint-board.mjs --review REVIEW.json [--owner NAME] [--days N] [--capacity N] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildSprintBoard(opts); const dir = writeSprintBoard(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_SPRINT_BOARD tasks=${packet.summary.tasks} blocked=${packet.summary.blocked} unsafe=${packet.summary.unsafe} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

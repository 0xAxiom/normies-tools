#!/usr/bin/env node
/** Build an evidence-ranked local action plan from the newest service portfolio review. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-action-plans');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'operator', maxActions: 12, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = value(argv, ++i, arg);
    else if (arg === '--max-actions') { const n = Number(value(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--max-actions must be an integer from 1 to 1000'); opts.maxActions = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function newestReview(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  return files.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid review JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(read(file)) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function statusOf(lane) { return ['BLOCK', 'REVIEW', 'READY'].includes(String(lane?.status).toUpperCase()) ? String(lane.status).toUpperCase() : 'UNKNOWN'; }
function ageDays(lane, now) { return Math.max(0, Math.round(((now.getTime() - Date.parse(lane.newestAt || now.toISOString())) / 86400000) * 10) / 10); }
function actionFor(lane, now, owner) {
  const status = statusOf(lane);
  const age = ageDays(lane, now);
  const stale = Boolean(lane.stale) || age > 30;
  const blocked = Number(lane.blockedPackets || 0);
  const unsafe = Number(lane.unsafePackets || 0);
  let verb = 'recheck';
  let priority = 'P2';
  let reason = 'Re-run local evidence checks before the next review.';
  if (unsafe > 0) { verb = 'contain'; priority = 'P0'; reason = 'Quarantine unsafe packet shapes before any handoff or public copy.'; }
  else if (status === 'BLOCK' || blocked > 0) { verb = 'resolve'; priority = 'P0'; reason = `Resolve ${blocked || 1} blocking evidence packet${blocked === 1 ? '' : 's'} before progression.`; }
  else if (status === 'REVIEW' || stale) { verb = 'repair'; priority = 'P1'; reason = stale ? 'Refresh stale evidence and rerun the affected local verifier.' : 'Repair review findings and rerun the local verifier.'; }
  return { tokenId: String(lane.tokenId), owner, priority, verb, status, stale, ageDays: age, blockedPackets: blocked, unsafePackets: unsafe, packets: Number(lane.packets || 0), source: String(lane.source || lane.sources?.[0]?.source || ''), reason, safeCommand: `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}` };
}

export function buildPortfolioActionPlan({ root = DEFAULT_ROOT, out = DEFAULT_OUT, now = new Date(), owner = 'operator', maxActions = 12 } = {}) {
  const review = newestReview(root);
  if (!review) throw new Error('one portfolio review packet is required');
  const actions = review.packet.lanes.map(lane => actionFor(lane, now, owner)).sort((a, b) => ({ P0: 0, P1: 1, P2: 2 }[a.priority] - ({ P0: 0, P1: 1, P2: 2 }[b.priority]) || b.blockedPackets - a.blockedPackets || b.ageDays - a.ageDays || Number(a.tokenId) - Number(b.tokenId))).slice(0, maxActions);
  const summary = { lanes: review.packet.lanes.length, actions: actions.length, p0: actions.filter(a => a.priority === 'P0').length, p1: actions.filter(a => a.priority === 'P1').length, p2: actions.filter(a => a.priority === 'P2').length, blocked: actions.filter(a => a.verb === 'resolve').length, stale: actions.filter(a => a.stale).length };
  const packet = { schema: 'normies.servicePortfolioActionPlan.v1', generatedAt: now.toISOString(), status: summary.p0 ? 'REVIEW' : 'READY', owner, maxActions, summary, source: { file: rel(review.file), generatedAt: review.generatedAt, sha256: review.sha256 }, actions, safeCommands: ['node src/agent-tools/service-portfolio-review.mjs --help', 'node src/agent-tools/service-portfolio-verifier.mjs --help'], newVerb: 'Owners can turn a saved portfolio review into an ordered, owner-assigned action queue before live work.', boundary: 'Offline portfolio action planning only. Context and local rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioActionPlan(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validatePortfolioActionPlan(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioActionPlan.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.source?.sha256 || !/^[a-f0-9]{64}$/.test(packet.source.sha256)) errors.push('source hash required');
  if (!Array.isArray(packet?.actions) || !Array.isArray(packet?.safeCommands)) errors.push('action arrays required');
  for (const action of packet?.actions || []) { if (!/^\d+$/.test(String(action.tokenId))) errors.push(`invalid token ${action.tokenId}`); if (!['P0','P1','P2'].includes(action.priority)) errors.push(`invalid priority ${action.priority}`); if (!['contain','resolve','repair','recheck'].includes(action.verb)) errors.push(`invalid verb ${action.verb}`); if (UNSAFE.test(JSON.stringify(action))) errors.push(`unsafe action ${action.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio action plan', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Owner: ${p.owner}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Actions: ${p.summary.actions} | P0: ${p.summary.p0} | P1: ${p.summary.p1} | P2: ${p.summary.p2} | Blocked: ${p.summary.blocked} | Stale: ${p.summary.stale}`, '', '| Rank | Priority | Token | Verb | Status | Age days | Reason |', '|---:|---|---:|---|---|---:|---|', ...p.actions.map((a, i) => `| ${i + 1} | ${a.priority} | #${a.tokenId} | ${a.verb} | ${a.status} | ${a.ageDays} | ${a.reason} |`), '', '## Safe local commands', ...p.safeCommands.map(c => `- \`${c}\``), '', `Review source: ${p.source.file}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio action plan</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#9cf}code{color:#9cf}</style><h1>Normies service portfolio action plan</h1><p>Status: <b>${esc(p.status)}</b> | Owner: ${esc(p.owner)} | Actions: ${p.summary.actions}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Priority</th><th>Token</th><th>Verb</th><th>Status</th><th>Age days</th><th>Reason</th></tr>${p.actions.map((a, i) => `<tr><td>${i + 1}</td><td class="${a.priority}">${a.priority}</td><td>#${esc(a.tokenId)}</td><td>${esc(a.verb)}</td><td>${esc(a.status)}</td><td>${a.ageDays}</td><td>${esc(a.reason)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','priority','tokenId','verb','status','stale','ageDays','packets','blockedPackets','unsafePackets','source','reason','safeCommand'], ...p.actions.map((a, i) => [i + 1,a.priority,a.tokenId,a.verb,a.status,a.stale,a.ageDays,a.packets,a.blockedPackets,a.unsafePackets,a.source,a.reason,a.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-action-plan.json","utf8")); if(p.schema!=="normies.servicePortfolioActionPlan.v1"||!p.localOnly||p.actions.some(a=>!/^\\d+$/.test(a.tokenId)||!["P0","P1","P2"].includes(a.priority))) process.exit(1); console.log("PASS portfolio action plan",p.summary.actions,"actions",p.status);\'\n'; }

export function writePortfolioActionPlan(packet, out = DEFAULT_OUT) { const dir = path.join(out, `plan-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-action-plan.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-action-plan.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-action-plan.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-action-plan.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-action-plan.mjs [--root DIR] [--out DIR] [--owner NAME] [--max-actions N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioActionPlan(opts); const dir = writePortfolioActionPlan(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_ACTION_PLAN ${packet.status} actions=${packet.summary.actions} p0=${packet.summary.p0} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

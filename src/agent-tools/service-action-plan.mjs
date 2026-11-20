#!/usr/bin/env node
/**
 * Offline service action plan for Normies.
 *
 * Turns local service evidence into a bounded work queue with explicit owners,
 * acceptance checks, evidence paths, and safe rerun commands. It does not grant
 * authority for signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-action-plans');
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const RANK = { BLOCK: 0, MISSING: 1, REVIEW: 2, REPAIR: 3, READY: 4 };
const SPECS = [
  ['consumer', 'service-consumer-contracts', 'consumer-contract.json', 'service-consumer-contract'],
  ['testbench', 'service-testbenches', 'service-testbench.json', 'service-testbench'],
  ['receipt', 'service-receipt-studios', 'receipt-studio.json', 'service-receipt-studio'],
  ['observability', 'service-observability-rooms', 'observability-room.json', 'service-observability-room'],
  ['risk', 'service-risk-registers', 'risk-register.json', 'service-risk-register'],
  ['release', 'service-release-rooms', 'release-room.json', 'service-release-room'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json', 'service-continuity-brief'],
  ['approval', 'service-approval-rooms', 'approval-room.json', 'service-approval-room'],
];

const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const json = file => { try { return JSON.parse(read(file)); } catch { return null; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null;
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { token: null, recent: null, owner: 'operator', limit: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(value(argv, ++i, a));
    else if (a === '--recent') opts.recent = parseIntArg(value(argv, ++i, a), '--recent', 100);
    else if (a === '--owner') { opts.owner = value(argv, ++i, a).toLowerCase(); if (!OWNERS.has(opts.owner)) throw new Error('--owner must be owner, builder, operator, recipient, or agent'); }
    else if (a === '--limit') opts.limit = parseIntArg(value(argv, ++i, a), '--limit', 100);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && Boolean(opts.token) === (opts.recent !== null)) throw new Error('Choose exactly one selector: --token or --recent');
  return opts;
}
function parseToken(raw) { if (!/^\d+$/.test(raw) || Number(raw) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(raw)); }
function parseIntArg(raw, flag, max) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }
function newestDir(root, tokenId) {
  if (!fs.existsSync(root)) return null;
  const dirs = fs.readdirSync(root).filter(name => name.includes(`token-${tokenId}`) || name.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  return dirs[0] ? path.join(root, dirs[0]) : null;
}
function packetFor(tokenId, [kind, dirName, fileName, commandName]) {
  const dir = newestDir(path.join(DATA, dirName), tokenId);
  const file = dir ? path.join(dir, fileName) : null;
  if (!file || !fs.existsSync(file)) return { kind, status: 'MISSING', source: null, sha256: null, bytes: 0, safeCommand: `node src/agent-tools/${commandName}.mjs --token ${tokenId}`, signals: ['missing_evidence'] };
  const body = read(file); const data = json(file);
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  const status = /BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body) ? 'BLOCK' : /REPAIR/.test(raw) ? 'REPAIR' : /REVIEW|ESCALATE/.test(raw) ? 'REVIEW' : 'READY';
  const signals = [/missing evidence|missing proof/i.test(body) && 'missing_evidence', /stale|repair/i.test(body) && 'repair_needed', /unsafe|forbidden|hard stop/i.test(body) && 'safety_review'].filter(Boolean);
  return { kind, status, source: rel(file), sha256: sha(body), bytes: Buffer.byteLength(body), safeCommand: `node src/agent-tools/${commandName}.mjs --token ${tokenId}`, signals };
}
function actionFor(packet, owner) {
  const action = packet.status === 'MISSING' ? 'generate' : packet.status === 'BLOCK' || packet.status === 'REPAIR' ? 'repair' : packet.status === 'REVIEW' ? 'review' : 'verify';
  const acceptance = packet.status === 'MISSING' ? `A ${packet.kind} receipt exists with a valid SHA-256 evidence hash` : packet.status === 'READY' ? `Re-run ${packet.kind} and preserve the same local-only boundary` : `The ${packet.kind} evidence finding is resolved and the next verifier passes`;
  return { kind: packet.kind, status: packet.status, action, owner, priority: RANK[packet.status], command: packet.safeCommand, source: packet.source, evidenceHash: packet.sha256, acceptance, liveAction: false, boundary: 'local-only; no signing, payments, transfers, deployment, posting, or broadcasts' };
}

export function buildActionPlan({ selector, agent, packets, owner = 'operator', limit = 10, now = new Date() }) {
  const actions = packets.map(p => actionFor(p, owner)).sort((a, b) => a.priority - b.priority || a.kind.localeCompare(b.kind)).slice(0, limit);
  const status = actions.some(a => a.status === 'BLOCK') ? 'BLOCK' : actions.some(a => ['MISSING', 'REVIEW', 'REPAIR'].includes(a.status)) ? 'REVIEW' : 'READY';
  const plan = { schema: 'normies.serviceActionPlan.v1', generatedAt: now.toISOString(), selector, owner, status, agent, summary: { actions: actions.length, blocked: actions.filter(a => a.status === 'BLOCK').length, missing: actions.filter(a => a.status === 'MISSING').length, review: actions.filter(a => a.status === 'REVIEW').length, repair: actions.filter(a => a.status === 'REPAIR').length, ready: actions.filter(a => a.status === 'READY').length }, actions, boundary: 'Offline local action planning only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateActionPlan(plan); if (errors.length) throw new Error(errors.join('; '));
  return plan;
}

export function validateActionPlan(plan) {
  const errors = [];
  if (plan?.schema !== 'normies.serviceActionPlan.v1') errors.push('schema mismatch');
  if (!Array.isArray(plan?.actions) || !plan.actions.length) errors.push('actions required');
  for (const action of plan?.actions || []) {
    if (!['BLOCK', 'MISSING', 'REVIEW', 'REPAIR', 'READY'].includes(action.status)) errors.push(`bad status ${action.kind}`);
    if (UNSAFE.test(action.command || '')) errors.push(`unsafe command ${action.kind}`);
    if (action.liveAction !== false) errors.push(`live action authority ${action.kind}`);
    if (action.source && !/^[a-zA-Z0-9_./-]+$/.test(action.source)) errors.push(`bad source ${action.kind}`);
    if (action.evidenceHash !== null && action.evidenceHash !== undefined && !/^[a-f0-9]{64}$/.test(action.evidenceHash)) errors.push(`bad evidence hash ${action.kind}`);
  }
  return errors;
}
function renderMarkdown(plan) { return ['# Normies service action plan', '', `Status: **${plan.status}**`, `Generated: ${plan.generatedAt}`, `Owner: ${plan.owner}`, '', plan.boundary, '', '| Priority | Status | Action | Kind | Owner | Command |', '|---:|---|---|---|---|---|', ...plan.actions.map(a => `| ${a.priority} | ${a.status} | ${a.action} | ${a.kind} | ${a.owner} | \`${a.command}\` |`), '', '## Acceptance checks', ...plan.actions.map(a => `- **${a.kind}:** ${a.acceptance}`), ''].join('\n'); }
function renderCsv(plan) { const rows = [['priority','status','action','kind','owner','command','source','evidenceHash','acceptance'], ...plan.actions.map(a => [a.priority,a.status,a.action,a.kind,a.owner,a.command,a.source || '',a.evidenceHash || '',a.acceptance])]; return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`; }
function renderHtml(plan) { return `<!doctype html><meta charset="utf-8"><title>Normies service action plan</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW,.REPAIR,.MISSING{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service action plan</h1><p>Status: <b class="${plan.status}">${plan.status}</b> | Owner: ${esc(plan.owner)}</p><p>${esc(plan.boundary)}</p><table><tr><th>Priority</th><th>Status</th><th>Kind</th><th>Action</th><th>Command</th><th>Acceptance</th></tr>${plan.actions.map(a => `<tr><td>${a.priority}</td><td class="${a.status}">${a.status}</td><td>${esc(a.kind)}</td><td>${esc(a.action)}</td><td><code>${esc(a.command)}</code></td><td>${esc(a.acceptance)}</td></tr>`).join('')}</table>`; }
export function writeActionPlan(plan, outRoot) { const dir = path.join(outRoot, `${plan.generatedAt.slice(0, 10)}-${plan.selector}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'action-plan.json'), JSON.stringify(plan, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'action-plan.md'), renderMarkdown(plan)); fs.writeFileSync(path.join(dir, 'action-plan.csv'), renderCsv(plan)); fs.writeFileSync(path.join(dir, 'index.html'), renderHtml(plan)); fs.writeFileSync(path.join(dir, 'verify-action-plan.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("action-plan.json","utf8")); if(p.schema!=="normies.serviceActionPlan.v1"||!p.actions.length||p.actions.some(a=>a.liveAction!==false||/--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env/i.test(a.command))) process.exit(1); console.log("PASS service action plan",p.summary.actions,"actions",p.status);\'\n', { mode: 0o755 }); return dir; }
function censusRows() { const dir = path.join(DATA, 'census'); if (!fs.existsSync(dir)) return []; const files = fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort(); const data = files.length ? json(path.join(dir, files.at(-1))) : null; return data?.agents || data?.tokens || data?.results || []; }
function selected(opts) { const rows = censusRows(); if (opts.token) return [{ tokenId: opts.token, name: rows.find(r => String(r.tokenId) === opts.token)?.name || `Normie #${opts.token}` }]; return rows.slice(0, opts.recent).map(r => ({ tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`) })); }
function usage() { console.log('Usage: node src/agent-tools/service-action-plan.mjs --token <id> | --recent <N> [--owner owner|builder|operator|recipient|agent] [--limit N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const now = new Date(); const plans = selected(opts).map(agent => buildActionPlan({ selector: `token-${agent.tokenId}`, agent, packets: SPECS.map(spec => packetFor(agent.tokenId, spec)), owner: opts.owner, limit: opts.limit, now })); const root = opts.out; const dirs = plans.map(p => writeActionPlan(p, root)); const output = { status: plans.some(p => p.status === 'BLOCK') ? 'BLOCK' : plans.some(p => p.status !== 'READY') ? 'REVIEW' : 'READY', plans: plans.length, outputDirs: dirs.map(rel), actions: plans.reduce((n, p) => n + p.summary.actions, 0) }; console.log(opts.json ? JSON.stringify(output, null, 2) : `SERVICE_ACTION_PLAN ${output.status} plans=${output.plans} actions=${output.actions} output=${output.outputDirs.join(',')}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

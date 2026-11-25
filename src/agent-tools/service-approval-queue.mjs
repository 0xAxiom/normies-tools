#!/usr/bin/env node
/**
 * Turn two offline service approval rooms into an owner-assigned work queue.
 *
 * This is a local evidence router. It never authorizes signing, payments,
 * transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-approval-queues');
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const DECISION_RANK = { APPROVE: 0, REVIEW: 1, BLOCK: 2 };
const TASK_STATUS = new Set(['BLOCK', 'REVIEW', 'READY']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;

const read = file => fs.readFileSync(file, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { before: null, after: null, owner: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--before') opts.before = path.resolve(value(argv, ++i, arg));
    else if (arg === '--after') opts.after = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') { opts.owner = value(argv, ++i, arg).toLowerCase(); if (!OWNERS.has(opts.owner)) throw new Error('--owner must be owner, builder, operator, recipient, or agent'); }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && (!opts.before || !opts.after)) throw new Error('--before and --after are required');
  return opts;
}

function validateRoom(room, label) {
  if (room?.schema !== 'normies.serviceApprovalRoom.v1') throw new Error(`${label} schema must be normies.serviceApprovalRoom.v1`);
  if (!Array.isArray(room.lanes) || !room.lanes.length) throw new Error(`${label} lanes are required`);
  for (const lane of room.lanes) {
    if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`${label} lane tokenId is invalid`);
    if (!Object.hasOwn(DECISION_RANK, lane.decision)) throw new Error(`${label} decision is invalid for ${lane.tokenId}`);
  }
}
function mapLanes(room) { return new Map(room.lanes.map(lane => [String(lane.tokenId), lane])); }
function classify(before, after) {
  if (!before) return 'added';
  if (!after) return 'removed';
  if (DECISION_RANK[after.decision] > DECISION_RANK[before.decision]) return 'regressed';
  if (DECISION_RANK[after.decision] < DECISION_RANK[before.decision]) return 'improved';
  return 'unchanged';
}
function taskStatus(classification, lane) {
  if (lane?.decision === 'BLOCK') return 'BLOCK';
  if (classification === 'regressed' || classification === 'added' || classification === 'improved' || classification === 'removed' || lane?.decision === 'REVIEW') return 'REVIEW';
  return 'READY';
}
function nextVerb(classification, lane) {
  const id = String(lane.tokenId);
  if (classification === 'regressed') return `inspect regressed approval evidence for token ${id}`;
  if (classification === 'added') return `review added approval lane for token ${id}`;
  if (classification === 'removed') return `confirm removed approval lane for token ${id}`;
  if (classification === 'improved') return `verify improved approval evidence for token ${id}`;
  if (lane.decision === 'BLOCK') return `inspect blocked approval evidence for token ${id}`;
  if (lane.decision === 'REVIEW') return `review unresolved approval evidence for token ${id}`;
  return `reverify approval evidence for token ${id}`;
}
function command(lane) { return `node src/agent-tools/service-approval-room.mjs --token ${String(lane.tokenId)}`; }

export function buildApprovalQueue({ before, after, owner = 'operator', now = new Date() }) {
  validateRoom(before, 'before');
  validateRoom(after, 'after');
  if (!OWNERS.has(owner)) throw new Error(`invalid owner ${owner}`);
  const previous = mapLanes(before); const current = mapLanes(after);
  const ids = [...new Set([...previous.keys(), ...current.keys()])].sort((a, b) => Number(a) - Number(b));
  const tasks = ids.map(tokenId => {
    const beforeLane = previous.get(tokenId) || null; const afterLane = current.get(tokenId) || null; const lane = afterLane || beforeLane;
    const classification = classify(beforeLane, afterLane);
    return {
      tokenId, normieName: afterLane?.normieName || beforeLane?.normieName || `Normie #${tokenId}`,
      classification, status: taskStatus(classification, lane), owner,
      beforeDecision: beforeLane?.decision || null, afterDecision: afterLane?.decision || null,
      beforeEvidence: (beforeLane?.inputs || []).map(x => ({ kind: x.kind, sha256: x.sha256 || null, path: x.path || null })),
      afterEvidence: (afterLane?.inputs || []).map(x => ({ kind: x.kind, sha256: x.sha256 || null, path: x.path || null })),
      nextVerb: nextVerb(classification, lane), command: command(lane), liveAction: false,
      acceptance: classification === 'removed' ? 'Confirm the lane removal is intentional in the next local approval room' : 'Re-run the local approval room and preserve the evidence hash for the next review',
    };
  }).filter(task => task.classification !== 'unchanged').sort((a, b) => ({ BLOCK: 0, REVIEW: 1, READY: 2 }[a.status] - ({ BLOCK: 0, REVIEW: 1, READY: 2 }[b.status]) || Number(a.tokenId) - Number(b.tokenId)));
  const summary = { tasks: tasks.length, regressed: tasks.filter(x => x.classification === 'regressed').length, added: tasks.filter(x => x.classification === 'added').length, removed: tasks.filter(x => x.classification === 'removed').length, improved: tasks.filter(x => x.classification === 'improved').length, blocked: tasks.filter(x => x.status === 'BLOCK').length, review: tasks.filter(x => x.status === 'REVIEW').length, ready: tasks.filter(x => x.status === 'READY').length };
  const queue = { schema: 'normies.serviceApprovalQueue.v1', generatedAt: now.toISOString(), owner, before: { generatedAt: before.generatedAt || null, selector: before.selector || null }, after: { generatedAt: after.generatedAt || null, selector: after.selector || null }, status: summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY', summary, tasks, boundary: 'Offline approval-change routing only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', localOnly: true };
  const errors = validateApprovalQueue(queue); if (errors.length) throw new Error(errors.join('; '));
  return queue;
}

export function validateApprovalQueue(queue) {
  const errors = [];
  if (queue?.schema !== 'normies.serviceApprovalQueue.v1') errors.push('schema mismatch');
  if (!['BLOCK', 'REVIEW', 'READY'].includes(queue?.status)) errors.push('bad status');
  if (!Array.isArray(queue?.tasks)) errors.push('tasks required');
  for (const task of queue?.tasks || []) {
    if (!/^\d+$/.test(String(task.tokenId))) errors.push(`bad tokenId ${task.tokenId}`);
    if (!['added', 'removed', 'improved', 'regressed'].includes(task.classification)) errors.push(`bad classification ${task.tokenId}`);
    if (!TASK_STATUS.has(task.status)) errors.push(`bad task status ${task.tokenId}`);
    if (!OWNERS.has(task.owner)) errors.push(`bad owner ${task.tokenId}`);
    if (UNSAFE.test(task.command || '') || UNSAFE.test(task.nextVerb || '')) errors.push(`unsafe command ${task.tokenId}`);
    if (task.liveAction !== false) errors.push(`live action authority ${task.tokenId}`);
    for (const evidence of [...(task.beforeEvidence || []), ...(task.afterEvidence || [])]) if (evidence.sha256 && !/^[a-f0-9]{64}$/.test(evidence.sha256)) errors.push(`bad evidence hash ${task.tokenId}`);
  }
  return errors;
}

function markdown(queue) { return ['# Normies service approval queue', '', `Status: **${queue.status}**`, `Generated: ${queue.generatedAt}`, `Owner: ${queue.owner}`, `Before: ${queue.before.selector || 'unknown'} | After: ${queue.after.selector || 'unknown'}`, '', queue.boundary, '', `Tasks: ${queue.summary.tasks} | Regressed: ${queue.summary.regressed} | Added: ${queue.summary.added} | Removed: ${queue.summary.removed} | Improved: ${queue.summary.improved}`, '', '| Status | Token | Change | Before | After | Next verb |', '|---|---:|---|---|---|---|', ...queue.tasks.map(t => `| ${t.status} | ${t.tokenId} | ${t.classification} | ${t.beforeDecision || 'absent'} | ${t.afterDecision || 'absent'} | ${t.nextVerb} |`), '', '## Acceptance checks', ...queue.tasks.map(t => `- **#${t.tokenId}:** ${t.acceptance} (${t.command})`), ''].join('\n'); }
function html(queue) { return `<!doctype html><meta charset="utf-8"><title>Normies service approval queue</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service approval queue</h1><p>Status: <b>${esc(queue.status)}</b> | Owner: ${esc(queue.owner)} | Tasks: ${queue.summary.tasks}</p><p>${esc(queue.boundary)}</p><table><tr><th>Status</th><th>Token</th><th>Change</th><th>Before</th><th>After</th><th>Next verb</th></tr>${queue.tasks.map(t => `<tr><td class="${esc(t.status)}">${esc(t.status)}</td><td>#${esc(t.tokenId)}</td><td>${esc(t.classification)}</td><td>${esc(t.beforeDecision || 'absent')}</td><td>${esc(t.afterDecision || 'absent')}</td><td>${esc(t.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(queue) { const rows = [['status','tokenId','normieName','classification','beforeDecision','afterDecision','owner','command','nextVerb','acceptance'], ...queue.tasks.map(t => [t.status,t.tokenId,t.normieName,t.classification,t.beforeDecision || '',t.afterDecision || '',t.owner,t.command,t.nextVerb,t.acceptance])]; return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`; }
export function writeApprovalQueue(queue, outRoot) { const dir = path.join(outRoot, `${queue.generatedAt.slice(0, 10)}-${queue.owner}-approval-queue`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'approval-queue.json'), JSON.stringify(queue, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'approval-queue.md'), markdown(queue)); fs.writeFileSync(path.join(dir, 'approval-queue.csv'), csvText(queue)); fs.writeFileSync(path.join(dir, 'index.html'), html(queue)); fs.writeFileSync(path.join(dir, 'verify-approval-queue.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("approval-queue.json","utf8")); const bad=/(--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env|cast send)/i; if(p.schema!=="normies.serviceApprovalQueue.v1"||!Array.isArray(p.tasks)||p.tasks.some(t=>t.liveAction!==false||bad.test(t.command)||bad.test(t.nextVerb))) process.exit(1); console.log("PASS approval queue",p.status,p.summary.tasks,"tasks");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service approval queue\n\nReview `approval-queue.md` or `index.html`, then run `./verify-approval-queue.sh`. This queue routes local evidence changes; it is not live-action authority.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-approval-queue.mjs --before FILE --after FILE [--owner owner|builder|operator|recipient|agent] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const beforeBody = read(opts.before); const afterBody = read(opts.after); const queue = buildApprovalQueue({ before: JSON.parse(beforeBody), after: JSON.parse(afterBody), owner: opts.owner }); queue.before.sha256 = sha(beforeBody); queue.after.sha256 = sha(afterBody); queue.outputDir = rel(writeApprovalQueue(queue, opts.out)); console.log(opts.json ? JSON.stringify(queue, null, 2) : `SERVICE_APPROVAL_QUEUE ${queue.status} tasks=${queue.summary.tasks} regressed=${queue.summary.regressed} output=${queue.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

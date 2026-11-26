#!/usr/bin/env node
/**
 * Turn a saved service portfolio review into an owner-facing decision brief.
 *
 * The review answers what exists. This brief answers who should look next,
 * why the lane needs attention, and which local reruns preserve the receipt.
 * Local-only: no RPC, API calls, signing, payments, transfers, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-briefs');
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;

const read = file => fs.readFileSync(file, 'utf8');
const parse = file => { try { return JSON.parse(read(file)); } catch (error) { throw new Error(`invalid JSON ${file}: ${error.message}`); } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { review: null, approval: null, owner: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--review') opts.review = path.resolve(value(argv, ++i, arg));
    else if (arg === '--approval') opts.approval = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') { opts.owner = value(argv, ++i, arg).toLowerCase(); if (!OWNERS.has(opts.owner)) throw new Error('--owner must be owner, builder, operator, recipient, or agent'); }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.review) throw new Error('--review is required');
  return opts;
}

function validateReview(review) {
  if (review?.schema !== 'normies.servicePortfolioReview.v1') throw new Error('review schema must be normies.servicePortfolioReview.v1');
  if (!Array.isArray(review.lanes) || !review.lanes.length) throw new Error('review lanes are required');
  for (const lane of review.lanes) {
    if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`invalid review token ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(String(lane.sha256 || ''))) throw new Error(`invalid review hash ${lane.tokenId}`);
  }
}
function validateApproval(approval) {
  if (!approval) return;
  if (approval.schema !== 'normies.serviceApprovalQueue.v1' || !Array.isArray(approval.tasks)) throw new Error('approval schema must be normies.serviceApprovalQueue.v1');
  for (const task of approval.tasks) if (!/^\d+$/.test(String(task.tokenId)) || task.liveAction !== false) throw new Error(`invalid approval task ${task.tokenId}`);
}
function approvalFor(approval, tokenId) { return approval?.tasks?.filter(task => String(task.tokenId) === String(tokenId)) || []; }
function statusFor(lane, tasks) {
  if (lane.status === 'BLOCK' || lane.priority === 'BLOCKED' || tasks.some(task => task.status === 'BLOCK')) return 'BLOCK';
  if (lane.status === 'REVIEW' || lane.priority === 'REVIEW' || lane.priority === 'STALE' || lane.stale || tasks.length) return 'REVIEW';
  return 'READY';
}
function attentionFor(lane, tasks, status) {
  if (tasks.some(task => task.classification === 'regressed')) return `approval evidence regressed for token ${lane.tokenId}`;
  if (status === 'BLOCK') return `blocked evidence requires inspection for token ${lane.tokenId}`;
  if (lane.stale || lane.priority === 'STALE') return `service evidence is stale for token ${lane.tokenId}`;
  if (status === 'REVIEW') return `review service evidence before accepting token ${lane.tokenId}`;
  return `reverify the local service evidence for token ${lane.tokenId}`;
}
function questionsFor(lane, tasks, status) {
  const questions = [];
  if (status === 'BLOCK') questions.push('Which blocked evidence is the owner willing to repair or explicitly keep blocked?');
  if (lane.stale || lane.priority === 'STALE') questions.push('What changed since the newest receipt, and which packet should be refreshed first?');
  if (tasks.length) questions.push(`Should the ${tasks[0].classification} approval change be accepted, repaired, or held?`);
  if (!questions.length) questions.push('Which local verifier output should be preserved as the next receipt?');
  return questions;
}
function commandsFor(lane, tasks) {
  const candidates = [
    ...(tasks.map(task => task.command)),
    ...(lane.source ? [lane.priority === 'BLOCKED' ? `node src/agent-tools/service-compliance-room.mjs --token ${lane.tokenId}` : `node src/agent-tools/service-lifecycle-replay.mjs --token ${lane.tokenId}`] : []),
  ];
  return [...new Set(candidates.filter(Boolean).map(String))].filter(command => !UNSAFE.test(command));
}

export function buildPortfolioBrief({ review, approval = null, owner = 'operator', now = new Date() }) {
  if (!OWNERS.has(owner)) throw new Error('invalid owner');
  validateReview(review); validateApproval(approval);
  const items = review.lanes.map(lane => {
    const tasks = approvalFor(approval, lane.tokenId);
    const decision = statusFor(lane, tasks);
    return {
      tokenId: String(lane.tokenId),
      status: decision,
      priority: decision === 'BLOCK' ? 0 : decision === 'REVIEW' ? 1 : 2,
      attention: attentionFor(lane, tasks, decision),
      questions: questionsFor(lane, tasks, decision),
      safeCommands: commandsFor(lane, tasks),
      evidence: { reviewSource: lane.source, reviewSha256: lane.sha256, approvalTasks: tasks.length },
      localOnly: true,
    };
  }).sort((a, b) => a.priority - b.priority || Number(a.tokenId) - Number(b.tokenId));
  const summary = { items: items.length, blocked: items.filter(x => x.status === 'BLOCK').length, review: items.filter(x => x.status === 'REVIEW').length, ready: items.filter(x => x.status === 'READY').length, questions: items.reduce((n, x) => n + x.questions.length, 0) };
  const decision = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.servicePortfolioBrief.v1', generatedAt: now.toISOString(), owner, decision, summary, items,
    sources: { review: review.source || null, reviewSha256: review.sourceSha256 || sha(JSON.stringify(review)), approval: approval?.source || null, approvalSha256: approval ? approval.sourceSha256 || sha(JSON.stringify(approval)) : null },
    nextVerb: decision === 'BLOCK' ? 'route blocked evidence to the owner before any live service action' : decision === 'REVIEW' ? 'answer the ranked owner questions and refresh the highest-risk local packet' : 'preserve the verifier receipt and hand the portfolio to the next reviewer',
    boundary: 'Offline portfolio briefing only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', localOnly: true,
  };
  const errors = validatePortfolioBrief(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validatePortfolioBrief(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioBrief.v1') errors.push('schema mismatch');
  if (!DECISIONS.has(packet?.decision)) errors.push('bad decision');
  if (!OWNERS.has(packet?.owner)) errors.push('bad owner');
  if (!Array.isArray(packet?.items) || !packet.items.length) errors.push('items required');
  for (const item of packet?.items || []) {
    if (!/^\d+$/.test(String(item.tokenId))) errors.push(`bad token ${item.tokenId}`);
    if (!DECISIONS.has(item.status)) errors.push(`bad status ${item.tokenId}`);
    if (!Array.isArray(item.questions) || !item.questions.length) errors.push(`questions required ${item.tokenId}`);
    if (!Array.isArray(item.safeCommands) || item.safeCommands.some(command => UNSAFE.test(command))) errors.push(`unsafe command ${item.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(String(item.evidence?.reviewSha256 || ''))) errors.push(`missing review hash ${item.tokenId}`);
  }
  if (packet.decision === 'BLOCK' && !packet.summary.blocked) errors.push('BLOCK without blocked items');
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service portfolio brief', '', `Decision: **${packet.decision}**`, `Generated: ${packet.generatedAt}`, `Owner: ${packet.owner}`, '', packet.nextVerb, '', packet.boundary, '', `Items: ${packet.summary.items} | Blocked: ${packet.summary.blocked} | Review: ${packet.summary.review} | Ready: ${packet.summary.ready}`, '', '| Priority | Token | Status | Attention | Questions |', '|---:|---:|---|---|---:|'];
  for (const item of packet.items) lines.push(`| ${item.priority} | #${item.tokenId} | ${item.status} | ${item.attention} | ${item.questions.length} |`);
  lines.push('', '## Owner queue', '');
  for (const item of packet.items) lines.push(`### Token #${item.tokenId} [${item.status}]`, `- Attention: ${item.attention}`, '- Questions:', ...item.questions.map(q => `  - ${q}`), '- Safe local commands:', ...(item.safeCommands.length ? item.safeCommands.map(c => `  - \`${c}\``) : ['  - none']), `- Review evidence: ${item.evidence.reviewSource || 'inline fixture'} sha256 ${item.evidence.reviewSha256}`, '');
  return `${lines.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio brief</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio brief</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | Owner: ${esc(packet.owner)}</p><p>${esc(packet.nextVerb)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Priority</th><th>Token</th><th>Status</th><th>Attention</th><th>Questions</th></tr>${packet.items.map(i => `<tr><td>${i.priority}</td><td>#${esc(i.tokenId)}</td><td class="${i.status}">${i.status}</td><td>${esc(i.attention)}</td><td>${i.questions.length}</td></tr>`).join('')}</table>${packet.items.map(i => `<h2>Token #${esc(i.tokenId)}</h2><p>${esc(i.attention)}</p><ul>${i.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul><ul>${i.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`).join('')}`; }
function csvText(packet) { const rows = [['priority','tokenId','status','attention','questionCount','commands','reviewSource','reviewSha256'], ...packet.items.map(i => [i.priority,i.tokenId,i.status,i.attention,i.questions.length,i.safeCommands.join(';'),i.evidence.reviewSource || '',i.evidence.reviewSha256])]; return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`; }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
export function writePortfolioBrief(packet, outRoot) { const dir = path.join(outRoot, `${packet.generatedAt.slice(0, 10)}-${packet.owner}-portfolio-brief`); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'portfolio-brief.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'portfolio-brief.md'), markdown(packet)); write(path.join(dir, 'portfolio-brief.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'verify-portfolio-brief.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("portfolio-brief.json","utf8")); const bad=/(--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env|cast send)/i; if(p.schema!=="normies.servicePortfolioBrief.v1"||!Array.isArray(p.items)||!p.items.length||p.items.some(i=>bad.test(i.safeCommands.join(" "))||!/^[a-f0-9]{64}$/.test(i.evidence.reviewSha256))) process.exit(1); console.log("PASS portfolio brief",p.decision,p.summary.items,"items");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Service portfolio brief\n\nRead `portfolio-brief.md`, then run `./verify-portfolio-brief.sh`. This is a local evidence brief, not live-action authority.\n'); return rel(dir); }
function load(file) { const body = read(file); const packet = JSON.parse(body); packet.source = rel(file); packet.sourceSha256 = sha(body); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-brief.mjs --review FILE [--approval FILE] [--owner owner|builder|operator|recipient|agent] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioBrief({ review: load(opts.review), approval: opts.approval ? load(opts.approval) : null, owner: opts.owner }); packet.outputDir = writePortfolioBrief(packet, opts.out); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_BRIEF ${packet.decision} items=${packet.summary.items} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

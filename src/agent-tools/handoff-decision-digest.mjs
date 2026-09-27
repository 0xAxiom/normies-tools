#!/usr/bin/env node
/**
 * handoff-decision-digest.mjs - Offline recipient decision digest for Normies handoffs.
 *
 * Turns local handoff artifacts into a concise READY / REVIEW / BLOCK digest
 * with evidence hashes, recipient-facing update copy, owner questions, CSV queue,
 * and local-only safe commands. No RPC. No APIs. No keys. No signing. No posts.
 *
 * Usage:
 *   node src/agent-tools/handoff-decision-digest.mjs --token 7593 --recipient builder
 *   node src/agent-tools/handoff-decision-digest.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/handoff-decision-digest.mjs --recent 3 --recipient agent
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const CARDS_DIR = path.join(DATA_DIR, 'agent-cards');
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-decision-digests');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);

const ARTIFACTS = [
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', file: 'handoff-delivery-room.json', label: 'Recipient delivery room', required: true, command: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', file: 'handoff-contract.json', label: 'Recipient scope contract', required: true, command: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { kind: 'acceptance-lab', dir: 'acceptance-labs', file: 'acceptance-lab.json', label: 'Acceptance lab', required: true, command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { kind: 'handoff-scorecard', dir: 'handoff-scorecards', file: 'handoff-scorecard.json', label: 'Handoff scorecard', required: false, command: t => `node src/agent-tools/handoff-scorecard.mjs --token ${t}` },
  { kind: 'handoff-meeting-pack', dir: 'handoff-meeting-packs', file: 'handoff-meeting-pack.json', label: 'Meeting packet', required: false, command: t => `node src/agent-tools/handoff-meeting-pack.mjs --token ${t}` },
  { kind: 'recipient-update-room', dir: 'recipient-update-rooms', file: 'recipient-update-room.json', label: 'Recipient update room', required: false, command: t => `node src/agent-tools/recipient-update-room.mjs --token ${t}` },
  { kind: 'owner-qa-room', dir: 'owner-qa-rooms', file: 'owner-qa-room.json', label: 'Owner Q&A room', required: false, command: t => `node src/agent-tools/owner-qa-room.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', file: 'evidence-locker.json', label: 'Evidence locker', required: false, command: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', file: 'safe-command-center.json', label: 'Safe command center', required: false, command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}

function usage() {
  console.log(`Usage:\n  node src/agent-tools/handoff-decision-digest.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/handoff-decision-digest.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/handoff-decision-digest.mjs --recent <N> [--recipient builder]\n\nBuilds an offline decision digest from local handoff artifacts: READY / REVIEW / BLOCK status, evidence hashes, recipient update copy, owner questions, repair commands, and no live actions.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function fileHash(file) { try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'decision-digest'; }
function isoDate(date) { return date.toISOString().slice(0, 10); }
function latestJson(dir) { if (!fs.existsSync(dir)) return null; const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function latestCensusRows() { const snap = latestJson(CENSUS_DIR); const rows = snap?.agents || snap?.tokens || snap?.results || []; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
function loadCards() { const cards = new Map(); for (const file of safeList(CARDS_DIR).filter(f => f.endsWith('.json'))) { const card = readJson(path.join(CARDS_DIR, file), null); const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, '')); if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {}); } return cards; }
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row, card = {}) { return { tokenId: String(row.tokenId ?? card.tokenId), name: String(card.name || row.name || `Normie #${row.tokenId}`), type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'), agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'), operator: String(row.registeredBy || card.registeredBy || 'unknown'), tagline: String(card.tagline || row.tagline || '').slice(0, 180), missingFromCensus: Boolean(row.missingFromCensus) }; }

function summarizePayload(obj) {
  if (!obj || typeof obj !== 'object') return [];
  const out = [];
  if (obj.kind) out.push(`kind=${obj.kind}`);
  if (obj.receiptHash) out.push(`receipt=${String(obj.receiptHash).slice(0, 12)}`);
  if (obj.summary && typeof obj.summary === 'object') for (const [k, v] of Object.entries(obj.summary).slice(0, 6)) out.push(`${k}=${Array.isArray(v) ? v.length : v}`);
  if (typeof obj.status === 'string') out.push(`status=${obj.status}`);
  if (typeof obj.decision === 'string') out.push(`decision=${obj.decision}`);
  return [...new Set(out)].slice(0, 8);
}

function payloadDecisionStatus(obj) {
  if (!obj || typeof obj !== 'object') return 'UNKNOWN';
  const direct = String(obj.status || obj.decision || obj.summary?.status || '').toUpperCase();
  if (/BLOCK|REFUSE|FAIL/.test(direct)) return 'BLOCK';
  if (/REVIEW|WARN/.test(direct)) return 'REVIEW';
  const summary = obj.summary && typeof obj.summary === 'object' ? obj.summary : {};
  const blocked = Number(summary.blockedAgents ?? summary.block ?? summary.blocks ?? 0);
  const review = Number(summary.reviewAgents ?? summary.review ?? summary.warnings ?? summary.missingPackets ?? summary.stalePackets ?? 0);
  const ready = Number(summary.readyAgents ?? summary.ready ?? 0);
  if (blocked > 0) return 'BLOCK';
  if (review > 0) return 'REVIEW';
  if ('ready' in summary && ready === 0) return 'REVIEW';
  return direct === 'READY' || ready > 0 ? 'READY' : 'UNKNOWN';
}

export function scanDecisionArtifacts(tokenId, dataDir = DATA_DIR, now = new Date()) {
  return ARTIFACTS.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const matches = safeList(base).filter(name => name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.includes(String(tokenId)))).sort();
    const latestDir = matches.at(-1);
    const full = latestDir ? path.join(base, latestDir) : null;
    const jsonCandidates = full ? [spec.file, ...safeList(full).filter(f => f.endsWith('.json')).sort()] : [];
    const jsonFile = jsonCandidates.map(f => full ? path.join(full, f) : null).find(f => f && fs.existsSync(f));
    const payload = jsonFile ? readJson(jsonFile, null) : null;
    const mtimeMs = full ? fs.statSync(full).mtimeMs : null;
    const ageDays = mtimeMs ? Math.max(0, Math.floor((now.getTime() - mtimeMs) / 86400000)) : null;
    const status = !full ? 'MISSING' : ageDays > 21 ? 'STALE' : 'PRESENT';
    const decisionStatus = payloadDecisionStatus(payload);
    return { kind: spec.kind, label: spec.label, required: spec.required, status, decisionStatus, present: Boolean(full), path: full, jsonFile, fileHash: jsonFile ? fileHash(jsonFile) : null, ageDays, summary: summarizePayload(payload), repairCommand: spec.command(tokenId) };
  });
}

export function classifyDecision(artifacts) {
  const missingRequired = artifacts.filter(a => a.required && a.status === 'MISSING');
  const staleRequired = artifacts.filter(a => a.required && a.status === 'STALE');
  const payloadBlocks = artifacts.filter(a => a.status === 'PRESENT' && a.decisionStatus === 'BLOCK');
  const payloadReviews = artifacts.filter(a => a.status === 'PRESENT' && a.decisionStatus === 'REVIEW');
  const staleOptional = artifacts.filter(a => !a.required && a.status === 'STALE');
  const presentRequired = artifacts.filter(a => a.required && a.status === 'PRESENT');
  const status = missingRequired.length >= 2 || payloadBlocks.some(a => a.required) ? 'BLOCK' : (missingRequired.length || staleRequired.length || payloadBlocks.length || payloadReviews.length || staleOptional.length ? 'REVIEW' : 'READY');
  const nextVerb = status === 'READY' ? 'share the local digest with the recipient for review' : 'repair local evidence before recipient handoff';
  return { status, nextVerb, presentRequired: presentRequired.map(a => a.kind), missingRequired: missingRequired.map(a => a.kind), stale: artifacts.filter(a => a.status === 'STALE').map(a => a.kind), blockers: missingRequired.concat(staleRequired).concat(payloadBlocks.filter(a => a.required)).map(a => a.kind) };
}

function buildQuestions(agent, decision, artifacts, opts) {
  const qs = [];
  if (decision.blockers.length) qs.push(`Which required packet should the owner generate before ${opts.recipient} sees ${agent.name} #${agent.tokenId}?`);
  if (decision.stale.length) qs.push('Which stale packet still reflects current facts, and which one must be regenerated?');
  if (!artifacts.some(a => a.kind === 'evidence-locker' && a.status === 'PRESENT')) qs.push('Should the evidence locker be generated so the recipient can verify file hashes?');
  if (!artifacts.some(a => a.kind === 'safe-command-center' && a.status === 'PRESENT')) qs.push('Should the safe command center be generated before assigning repair work?');
  qs.push(`What exact ACCEPT, REVIEW, or REFUSE condition should ${opts.recipient} apply for ${opts.goal}?`);
  return [...new Set(qs)].slice(0, 6);
}

function buildRepairQueue(agent, artifacts, decision) {
  const rows = artifacts.filter(a => a.status !== 'PRESENT').map(a => ({ tokenId: agent.tokenId, status: a.status, priority: a.required ? 'required' : 'optional', artifact: a.kind, command: a.repairCommand, note: `${a.label} is ${a.status}` }));
  if (!rows.length) rows.push({ tokenId: agent.tokenId, status: decision.status, priority: 'decision', artifact: 'recipient-decision', command: 'Review handoff-decision-digest.md and record ACCEPT, REVIEW, or REFUSE', note: 'Local evidence is present enough for a recipient decision' });
  return rows;
}

function buildRecipientUpdate(agent, decision, opts) {
  if (decision.status === 'READY') return `${agent.name} #${agent.tokenId} has a local ${opts.goal} digest ready for ${opts.recipient} review. Start with the evidence table, then decide ACCEPT, REVIEW, or REFUSE before any live wallet, post, bond, deployment, or funding action.`;
  if (decision.status === 'REVIEW') return `${agent.name} #${agent.tokenId} is not ready for ${opts.recipient} handoff yet. Review the listed stale or missing packets, run the local repair commands, then regenerate this digest.`;
  return `${agent.name} #${agent.tokenId} is blocked for ${opts.recipient} handoff. Required local packets are missing. Generate the required packets first; do not post, sign, fund, bond, deploy, or broadcast.`;
}

export function buildDecisionDigest({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-decision-digest`);
  const opts = { goal, recipient };
  const agentPackets = agents.map(agent => {
    const artifacts = scanDecisionArtifacts(agent.tokenId, dataDir, now);
    const decision = classifyDecision(artifacts);
    return { agent, artifacts, decision, ownerQuestions: buildQuestions(agent, decision, artifacts, opts), repairQueue: buildRepairQueue(agent, artifacts, decision), recipientUpdate: buildRecipientUpdate(agent, decision, opts) };
  });
  const packet = { kind: 'normies-handoff-decision-digest', createdAt: now.toISOString(), selector, goal, recipient, summary: { agentCount: agents.length, readyAgents: agentPackets.filter(p => p.decision.status === 'READY').length, reviewAgents: agentPackets.filter(p => p.decision.status === 'REVIEW').length, blockedAgents: agentPackets.filter(p => p.decision.status === 'BLOCK').length, repairCommandCount: agentPackets.reduce((n, p) => n + p.repairQueue.length, 0) }, agents: agentPackets };
  packet.receiptHash = hashText(JSON.stringify({ kind: packet.kind, selector, goal, recipient, summary: packet.summary, agents: agentPackets.map(p => ({ tokenId: p.agent.tokenId, status: p.decision.status, blockers: p.decision.blockers, repairs: p.repairQueue.length })) }));
  packet.outputs = { json: path.join(dir, 'handoff-decision-digest.json'), markdown: path.join(dir, 'handoff-decision-digest.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'repair-queue.csv'), update: path.join(dir, 'recipient-update-draft.txt'), commands: path.join(dir, 'safe-digest-commands.sh') };
  write(packet.outputs.json, JSON.stringify(packet, null, 2) + '\n');
  write(packet.outputs.markdown, renderMarkdown(packet));
  write(packet.outputs.html, renderHtml(packet));
  write(packet.outputs.csv, renderCsv(packet));
  write(packet.outputs.update, renderUpdate(packet));
  write(packet.outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Handoff decision digest', '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, '', `Summary: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK.`, ''];
  for (const p of packet.agents) {
    lines.push(`## ${p.agent.name} (#${p.agent.tokenId})`, '', `Decision status: ${p.decision.status}`, `Next safe verb: ${p.decision.nextVerb}`, `Agent type: ${p.agent.type}`, `Agent id: ${p.agent.agentId}`, '', '### Recipient update draft', '', p.recipientUpdate, '', '### Evidence artifacts');
    for (const a of p.artifacts) lines.push(`- ${a.status}: ${a.kind}${a.required ? ' (required)' : ''}${a.decisionStatus && a.decisionStatus !== 'UNKNOWN' ? ` | decision ${a.decisionStatus}` : ''}${a.fileHash ? ` | sha256 ${a.fileHash.slice(0, 16)}` : ''}${a.path ? ` | ${a.path}` : ''}${a.summary.length ? ` | ${a.summary.join('; ')}` : ''}`);
    lines.push('', '### Owner questions');
    for (const q of p.ownerQuestions) lines.push(`- ${q}`);
    lines.push('', '### Repair queue');
    for (const r of p.repairQueue) lines.push(`- [${r.priority}] ${r.artifact}: ${r.command}`);
    lines.push('');
  }
  lines.push('Safety boundary: this digest is local-only. It does not post, sign, fund, bond, deploy, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff decision digest</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e3d5;margin:32px;line-height:1.45}.card{border:1px solid #3a3428;padding:16px;margin:16px 0;background:#181611}.pill{display:inline-block;padding:2px 8px;border:1px solid #6b604d;border-radius:999px}code{color:#d8c08a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #3a3428;padding:6px;text-align:left}</style></head><body><h1>Handoff decision digest</h1><p><span class="pill">${esc(packet.summary.readyAgents)} READY</span> <span class="pill">${esc(packet.summary.reviewAgents)} REVIEW</span> <span class="pill">${esc(packet.summary.blockedAgents)} BLOCK</span></p><p>Receipt <code>${esc(packet.receiptHash)}</code></p>${packet.agents.map(p => `<section class="card"><h2>${esc(p.agent.name)} (#${esc(p.agent.tokenId)})</h2><p>Status: <strong>${esc(p.decision.status)}</strong></p><p>${esc(p.recipientUpdate)}</p><h3>Evidence</h3><table><tr><th>Status</th><th>Artifact</th><th>Hash</th><th>Path</th></tr>${p.artifacts.map(a => `<tr><td>${esc(a.status)}</td><td>${esc(a.kind)}${a.required ? ' required' : ''}</td><td>${esc(a.fileHash ? a.fileHash.slice(0, 16) : '')}</td><td>${esc(a.path || '')}</td></tr>`).join('')}</table><h3>Repair queue</h3><ul>${p.repairQueue.map(r => `<li>${esc(r.priority)} | ${esc(r.artifact)} | <code>${esc(r.command)}</code></li>`).join('')}</ul></section>`).join('')}<p>Local-only. No signing, broadcasts, funding, bonding, deployment, or public posts.</p></body></html>\n`;
}

function renderCsv(packet) { const rows = ['tokenId,status,priority,artifact,command,note']; for (const p of packet.agents) for (const r of p.repairQueue) rows.push([p.agent.tokenId, r.status, r.priority, r.artifact, r.command, r.note].map(csv).join(',')); return rows.join('\n') + '\n'; }
function renderUpdate(packet) { return packet.agents.map(p => p.recipientUpdate).join('\n\n') + '\n'; }
function renderCommands(packet) { const commands = [...new Set(packet.agents.flatMap(p => p.repairQueue.map(r => r.command)).filter(Boolean))]; return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || cd .', '# Review before running. Local-only commands generated by handoff-decision-digest.mjs.', ...commands.map(c => `echo ${JSON.stringify(c)}`), ''].join('\n'); }

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const packet = buildDecisionDigest({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, receiptHash: packet.receiptHash, summary: packet.summary, outputs: packet.outputs }, null, 2));
    else console.log(`Wrote handoff decision digest: ${packet.outputs.markdown}\nReceipt hash: ${packet.receiptHash}\nStatus: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK`);
  } catch (err) {
    console.error(`handoff-decision-digest: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

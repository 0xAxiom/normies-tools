#!/usr/bin/env node
/**
 * handoff-meeting-pack.mjs - Offline meeting packet builder for Normies handoffs.
 *
 * Builds a time-boxed recipient meeting packet from local Normies artifacts:
 * agenda, speaker cues, evidence table, decision log, owner questions, CSV
 * follow-ups, JSON receipt, and a local-only safe command script.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-meeting-pack.mjs --token 7593 --recipient builder
 *   node src/agent-tools/handoff-meeting-pack.mjs --tokens 7593,294 --goal service --minutes 20 --json
 *   node src/agent-tools/handoff-meeting-pack.mjs --recent 3 --recipient agent --format async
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-meeting-packs');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);
const FORMATS = new Set(['live', 'async', 'review']);

const EVIDENCE_SOURCES = [
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', label: 'Delivery room', run: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', label: 'Recipient contract', run: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { kind: 'acceptance-lab', dir: 'acceptance-labs', label: 'Acceptance lab', run: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { kind: 'handoff-scorecard', dir: 'handoff-scorecards', label: 'Handoff scorecard', run: t => `node src/agent-tools/handoff-scorecard.mjs --token ${t}` },
  { kind: 'recipient-update-room', dir: 'recipient-update-rooms', label: 'Recipient update room', run: t => `node src/agent-tools/recipient-update-room.mjs --token ${t}` },
  { kind: 'owner-qa-room', dir: 'owner-qa-rooms', label: 'Owner Q&A room', run: t => `node src/agent-tools/owner-qa-room.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', label: 'Evidence locker', run: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', label: 'Safe command center', run: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', format: 'live', minutes: 15, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--format') opts.format = normalizeChoice(requireValue(argv, ++i, a), FORMATS, '--format');
    else if (a === '--minutes') opts.minutes = parsePositiveInt(requireValue(argv, ++i, a), '--minutes', 90);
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
  console.log(`Usage:\n  node src/agent-tools/handoff-meeting-pack.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--format live|async|review] [--minutes 15] [--out <dir>] [--json]\n  node src/agent-tools/handoff-meeting-pack.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/handoff-meeting-pack.mjs --recent <N> [--recipient builder]\n\nBuilds an offline meeting packet: agenda, speaker cues, evidence table, decision log, owner questions, CSV follow-ups, safe local commands, and no live actions.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'meeting-pack'; }
function isoDate(date) { return date.toISOString().slice(0, 10); }
function latestJson(dir) { if (!fs.existsSync(dir)) return null; const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function latestCensusRows() { const snap = latestJson(CENSUS_DIR); const rows = snap?.agents || snap?.tokens || snap?.results || []; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
function loadCards() { const cards = new Map(); for (const file of safeList(CARDS_DIR).filter(f => f.endsWith('.json'))) { const card = readJson(path.join(CARDS_DIR, file), null); const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, '')); if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {}); } return cards; }
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row, card = {}) { return { tokenId: String(row.tokenId ?? card.tokenId), name: String(card.name || row.name || `Normie #${row.tokenId}`), type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'), agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'), operator: String(row.registeredBy || card.registeredBy || 'unknown'), tagline: String(card.tagline || row.tagline || '').slice(0, 180), missingFromCensus: Boolean(row.missingFromCensus) }; }

function summarizeJson(obj) {
  if (!obj || typeof obj !== 'object') return [];
  const out = [];
  if (obj.kind) out.push(`kind: ${obj.kind}`);
  if (obj.receiptHash) out.push(`receiptHash: ${String(obj.receiptHash).slice(0, 12)}`);
  const summary = obj.summary || obj.status || null;
  if (typeof summary === 'string') out.push(summary);
  if (summary && typeof summary === 'object') for (const [k, v] of Object.entries(summary).slice(0, 5)) out.push(`${k}: ${Array.isArray(v) ? v.length : v}`);
  return [...new Set(out)].slice(0, 6);
}

export function scanMeetingEvidence(tokenId, dataDir = DATA_DIR, now = new Date()) {
  return EVIDENCE_SOURCES.map(src => {
    const dir = path.join(dataDir, src.dir);
    const matches = safeList(dir).filter(file => file.includes(`token-${tokenId}`) || (file.includes('tokens-') && file.includes(String(tokenId)))).sort();
    const latestDir = matches.at(-1);
    const full = latestDir ? path.join(dir, latestDir) : null;
    const jsonFile = full ? safeList(full).filter(f => f.endsWith('.json')).sort().at(-1) : null;
    const jsonPath = jsonFile ? path.join(full, jsonFile) : null;
    const json = jsonPath ? readJson(jsonPath, null) : null;
    const mtimeMs = full ? fs.statSync(full).mtimeMs : null;
    const ageDays = mtimeMs ? Math.max(0, Math.floor((now.getTime() - mtimeMs) / 86400000)) : null;
    const status = !full ? 'MISSING' : ageDays > 21 ? 'STALE' : 'PRESENT';
    return { kind: src.kind, label: src.label, status, present: Boolean(full), path: full, jsonFile: jsonPath, ageDays, summary: summarizeJson(json), repairCommand: src.run(tokenId) };
  });
}

export function classifyMeeting(evidence) {
  const present = evidence.filter(e => e.status === 'PRESENT');
  const stale = evidence.filter(e => e.status === 'STALE');
  const missing = evidence.filter(e => e.status === 'MISSING');
  const requiredMissing = missing.filter(e => ['handoff-delivery-room', 'handoff-contract', 'acceptance-lab'].includes(e.kind));
  const status = requiredMissing.length >= 2 ? 'BLOCK' : (requiredMissing.length || stale.length ? 'REVIEW' : 'READY');
  return { status, present: present.map(e => e.kind), stale: stale.map(e => e.kind), missing: missing.map(e => e.kind), blockers: requiredMissing.map(e => e.kind) };
}

export function buildAgenda(agent, meeting, opts) {
  const minutes = opts.minutes;
  const intro = Math.max(2, Math.min(5, Math.floor(minutes * 0.2)));
  const evidence = Math.max(4, Math.floor(minutes * 0.35));
  const questions = Math.max(3, Math.floor(minutes * 0.25));
  const decision = Math.max(2, minutes - intro - evidence - questions);
  const safety = meeting.status === 'READY' ? 'Confirm the recipient accepts only local review verbs today.' : `Do not proceed to live action. Resolve ${meeting.blockers.concat(meeting.stale).slice(0, 3).join(', ') || 'open evidence gaps'} first.`;
  return [
    { minute: `0-${intro}`, segment: 'Context', owner: 'owner', prompt: `Explain ${agent.name} (#${agent.tokenId}), goal ${opts.goal}, and recipient ${opts.recipient}.` },
    { minute: `${intro}-${intro + evidence}`, segment: 'Evidence review', owner: 'builder', prompt: `Open present packets: ${meeting.present.slice(0, 4).join(', ') || 'none yet'}.` },
    { minute: `${intro + evidence}-${intro + evidence + questions}`, segment: 'Questions', owner: 'recipient', prompt: 'Capture accept, review, or refuse criteria before any live action.' },
    { minute: `${intro + evidence + questions}-${minutes}`, segment: 'Decision boundary', owner: 'operator', prompt: safety },
  ];
}

function buildQuestions(agent, evidence, meeting, opts) {
  const qs = [];
  if (meeting.blockers.length) qs.push(`Which required packet should be generated before ${opts.recipient} reviews ${agent.name} (#${agent.tokenId})?`);
  if (meeting.stale.length) qs.push(`Which stale packet still represents current facts, and which one must be regenerated?`);
  if (!meeting.present.includes('safe-command-center')) qs.push('Should the owner generate a safe command center before handing over repair work?');
  if (!meeting.present.includes('acceptance-lab')) qs.push('What acceptance tests would make the recipient comfortable accepting the handoff?');
  qs.push('What is the exact next local command the owner can run after this meeting?');
  return [...new Set(qs)].slice(0, 6);
}

function buildFollowups(agent, evidence, meeting) {
  const rows = [];
  for (const ev of evidence.filter(e => e.status !== 'PRESENT').slice(0, 8)) {
    rows.push({ tokenId: agent.tokenId, status: ev.status, item: ev.kind, owner: ev.status === 'STALE' ? 'reviewer' : 'owner', command: ev.repairCommand, note: `${ev.label} is ${ev.status}` });
  }
  if (!rows.length) rows.push({ tokenId: agent.tokenId, status: 'READY', item: 'decision-log', owner: 'recipient', command: 'Record ACCEPT, REVIEW, or REFUSE in meeting-decisions.md', note: 'All required packet evidence is present enough for local review' });
  return rows;
}

export function buildMeetingPack({ agents, selector, goal, recipient, format = 'live', minutes = 15, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-meeting-pack`);
  const opts = { goal, recipient, format, minutes };
  const agentPackets = agents.map(agent => {
    const evidence = scanMeetingEvidence(agent.tokenId, dataDir, now);
    const meeting = classifyMeeting(evidence);
    return { agent, evidence, meeting, agenda: buildAgenda(agent, meeting, opts), ownerQuestions: buildQuestions(agent, evidence, meeting, opts), followups: buildFollowups(agent, evidence, meeting) };
  });
  const packet = { kind: 'normies-handoff-meeting-pack', createdAt: now.toISOString(), selector, goal, recipient, format, minutes, summary: { agentCount: agents.length, readyAgents: agentPackets.filter(p => p.meeting.status === 'READY').length, reviewAgents: agentPackets.filter(p => p.meeting.status === 'REVIEW').length, blockedAgents: agentPackets.filter(p => p.meeting.status === 'BLOCK').length, followupCount: agentPackets.reduce((n, p) => n + p.followups.length, 0) }, agents: agentPackets };
  const outputs = { json: path.join(dir, 'handoff-meeting-pack.json'), markdown: path.join(dir, 'handoff-meeting-pack.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'meeting-followups.csv'), decisions: path.join(dir, 'meeting-decisions.md'), commands: path.join(dir, 'safe-meeting-commands.sh') };
  packet.receiptHash = hashText(JSON.stringify({ kind: packet.kind, selector, goal, recipient, format, minutes, summary: packet.summary, agents: packet.agents.map(p => ({ tokenId: p.agent.tokenId, status: p.meeting.status, followups: p.followups.length })) }));
  packet.outputs = outputs;
  write(outputs.json, JSON.stringify(packet, null, 2) + '\n');
  write(outputs.markdown, renderMarkdown(packet));
  write(outputs.html, renderHtml(packet));
  write(outputs.csv, renderCsv(packet));
  write(outputs.decisions, renderDecisions(packet));
  write(outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = [`# Handoff meeting pack`, '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Format: ${packet.format}`, `Minutes: ${packet.minutes}`, '', `Summary: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK.`, ''];
  for (const p of packet.agents) {
    lines.push(`## ${p.agent.name} (#${p.agent.tokenId})`, '', `Meeting status: ${p.meeting.status}`, `Agent type: ${p.agent.type}`, `Agent id: ${p.agent.agentId}`, '', '### Agenda');
    for (const item of p.agenda) lines.push(`- ${item.minute} min | ${item.segment} | ${item.owner}: ${item.prompt}`);
    lines.push('', '### Evidence table');
    for (const ev of p.evidence) lines.push(`- ${ev.status}: ${ev.kind}${ev.path ? ` (${ev.path})` : ''}${ev.summary.length ? ` | ${ev.summary.join('; ')}` : ''}`);
    lines.push('', '### Owner questions');
    for (const q of p.ownerQuestions) lines.push(`- ${q}`);
    lines.push('', '### Follow-ups');
    for (const f of p.followups) lines.push(`- [${f.status}] ${f.item}: ${f.command}`);
    lines.push('');
  }
  lines.push('Safety boundary: this packet is local-only. It does not post, sign, fund, bond, deploy, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff meeting pack</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e3d5;margin:32px;line-height:1.45}.card{border:1px solid #3a3428;padding:16px;margin:16px 0;background:#181611}.pill{display:inline-block;padding:2px 8px;border:1px solid #6b604d;border-radius:999px}code{color:#d8c08a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #3a3428;padding:6px;text-align:left}</style></head><body><h1>Handoff meeting pack</h1><p><span class="pill">${esc(packet.summary.readyAgents)} READY</span> <span class="pill">${esc(packet.summary.reviewAgents)} REVIEW</span> <span class="pill">${esc(packet.summary.blockedAgents)} BLOCK</span></p><p>Receipt <code>${esc(packet.receiptHash)}</code></p>${packet.agents.map(p => `<section class="card"><h2>${esc(p.agent.name)} (#${esc(p.agent.tokenId)})</h2><p>Status: <strong>${esc(p.meeting.status)}</strong></p><h3>Agenda</h3><ul>${p.agenda.map(a => `<li>${esc(a.minute)} min | ${esc(a.segment)} | ${esc(a.prompt)}</li>`).join('')}</ul><h3>Evidence</h3><table><tr><th>Status</th><th>Packet</th><th>Path</th></tr>${p.evidence.map(e => `<tr><td>${esc(e.status)}</td><td>${esc(e.kind)}</td><td>${esc(e.path || '')}</td></tr>`).join('')}</table><h3>Questions</h3><ul>${p.ownerQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></section>`).join('')}<p>Local-only. No signing, broadcasts, funding, bonding, deployment, or public posts.</p></body></html>\n`;
}
function renderCsv(packet) { const rows = ['tokenId,status,item,owner,command,note']; for (const p of packet.agents) for (const f of p.followups) rows.push([p.agent.tokenId, f.status, f.item, f.owner, f.command, f.note].map(csv).join(',')); return rows.join('\n') + '\n'; }
function renderDecisions(packet) { const lines = ['# Meeting decisions', '', 'Record exactly one decision per Normie after review: ACCEPT, REVIEW, or REFUSE.', 'No live action is authorized by this file.', '']; for (const p of packet.agents) lines.push(`## ${p.agent.name} (#${p.agent.tokenId})`, '', '- Decision: REVIEW', '- Reason:', '- Next local command:', '- Owner evidence needed:', ''); return lines.join('\n'); }
function renderCommands(packet) { const commands = [...new Set(packet.agents.flatMap(p => p.followups.map(f => f.command)).filter(Boolean))]; return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || cd .', '# Review before running. Local-only commands generated by handoff-meeting-pack.mjs.', ...commands.map(c => `echo ${JSON.stringify(c)}`), ''].join('\n'); }

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const packet = buildMeetingPack({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, format: opts.format, minutes: opts.minutes, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, receiptHash: packet.receiptHash, summary: packet.summary, outputs: packet.outputs }, null, 2));
    else console.log(`Wrote handoff meeting pack: ${packet.outputs.markdown}\nReceipt hash: ${packet.receiptHash}\nStatus: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK`);
  } catch (err) {
    console.error(`handoff-meeting-pack: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

#!/usr/bin/env node
/**
 * recipient-update-room.mjs - Offline recipient update packet builder for Normies handoffs.
 *
 * Turns local handoff/follow-up/progress artifacts into a safe update room with
 * recipient-facing release notes, evidence gates, open owner questions, local-only
 * commands, Markdown/HTML/JSON/CSV outputs, and no live sends.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/recipient-update-room.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-update-room.mjs --tokens 7593,294 --goal service --tone concise --json
 *   node src/agent-tools/recipient-update-room.mjs --recent 3 --goal handoff --recipient agent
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
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-update-rooms');
const MAX_TOKEN = 9999;

const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);
const TONES = new Set(['concise', 'warm', 'technical']);

const ARTIFACT_KINDS = [
  { kind: 'handoff-followup', dir: 'handoff-followups', label: 'Follow-up scheduler', command: token => `node src/agent-tools/handoff-followup.mjs --token ${token}` },
  { kind: 'handoff-response-router', dir: 'handoff-response-routers', label: 'Response router', command: token => `node src/agent-tools/handoff-response-router.mjs --token ${token}` },
  { kind: 'owner-qa-room', dir: 'owner-qa-rooms', label: 'Owner Q&A room', command: token => `node src/agent-tools/owner-qa-room.mjs --token ${token}` },
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', label: 'Delivery room', command: token => `node src/agent-tools/handoff-delivery-room.mjs --token ${token}` },
  { kind: 'progress-ledger', dir: 'progress-ledgers', label: 'Progress ledger', command: token => `node src/agent-tools/progress-ledger.mjs --token ${token}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', label: 'Evidence locker', command: token => `node src/agent-tools/evidence-locker.mjs --token ${token}` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', label: 'Public surface review', command: token => `node src/agent-tools/public-surface-review.mjs --token ${token}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', label: 'Safe command center', command: token => `node src/agent-tools/safe-command-center.mjs --token ${token}` },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', tone: 'concise', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--tone') opts.tone = normalizeChoice(requireValue(argv, ++i, a), TONES, '--tone');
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
  console.log(`Usage:\n  node src/agent-tools/recipient-update-room.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--tone concise|warm|technical] [--out <dir>] [--json]\n  node src/agent-tools/recipient-update-room.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/recipient-update-room.mjs --recent <N> [--recipient builder]\n\nBuilds an offline recipient update room with evidence gates, safe update drafts, owner questions, CSV queue, local-only commands, and no live actions.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'recipient-update'; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function isoDate(date) { return date.toISOString().slice(0, 10); }
function latestJson(dir) { if (!fs.existsSync(dir)) return null; const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}
function loadCards() {
  const cards = new Map();
  try {
    for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith('.json'))) {
      const card = readJson(path.join(CARDS_DIR, file), null);
      const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
      if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
    }
  } catch {}
  return cards;
}
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` };
}
function normalizeAgent(row, card = {}) {
  return {
    tokenId: String(row.tokenId ?? card.tokenId),
    name: String(card.name || row.name || `Normie #${row.tokenId}`),
    type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'),
    agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'),
    operator: String(row.registeredBy || card.registeredBy || 'unknown'),
    tagline: String(card.tagline || row.tagline || '').slice(0, 180),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function summarizeJson(obj) {
  if (!obj || typeof obj !== 'object') return [];
  const out = [];
  const summary = obj.summary || obj.status || obj.kind || null;
  if (typeof summary === 'string') out.push(summary);
  if (summary && typeof summary === 'object') {
    for (const [k, v] of Object.entries(summary).slice(0, 5)) out.push(`${k}: ${Array.isArray(v) ? v.length : v}`);
  }
  if (obj.receiptHash) out.push(`receiptHash: ${String(obj.receiptHash).slice(0, 12)}`);
  if (obj.kind) out.push(`kind: ${obj.kind}`);
  return [...new Set(out)].slice(0, 6);
}

export function scanUpdateInputs(tokenId, dataDir = DATA_DIR, now = new Date()) {
  return ARTIFACT_KINDS.map(item => {
    const dir = path.join(dataDir, item.dir);
    const matches = safeList(dir)
      .filter(file => file.includes(`token-${tokenId}`) || (file.includes('tokens-') && file.includes(String(tokenId))))
      .sort();
    const latestDir = matches.at(-1);
    const full = latestDir ? path.join(dir, latestDir) : null;
    const jsonFile = full ? safeList(full).filter(f => f.endsWith('.json')).sort().at(-1) : null;
    const json = jsonFile ? readJson(path.join(full, jsonFile), null) : null;
    const mtimeMs = full ? fs.statSync(full).mtimeMs : null;
    const ageDays = mtimeMs ? Math.max(0, Math.floor((now.getTime() - mtimeMs) / 86400000)) : null;
    const status = !full ? 'MISSING' : ageDays > 21 ? 'STALE' : 'PRESENT';
    return {
      kind: item.kind,
      label: item.label,
      present: Boolean(full),
      path: full,
      jsonFile: jsonFile ? path.join(full, jsonFile) : null,
      summary: summarizeJson(json),
      ageDays,
      status,
      repairCommand: item.command(tokenId),
    };
  });
}

function classifyInputs(inputs) {
  const present = inputs.filter(i => i.status === 'PRESENT');
  const stale = inputs.filter(i => i.status === 'STALE');
  const missing = inputs.filter(i => i.status === 'MISSING');
  const blockers = missing.filter(i => ['handoff-followup', 'owner-qa-room', 'evidence-locker'].includes(i.kind));
  const readiness = blockers.length >= 2 ? 'BLOCK' : (stale.length || missing.length ? 'REVIEW' : 'READY');
  return {
    readiness,
    present: present.map(i => i.kind),
    stale: stale.map(i => i.kind),
    missing: missing.map(i => i.kind),
    blockers: blockers.map(i => i.kind),
  };
}

export function buildUpdateDraft(agent, inputs, opts) {
  const summary = classifyInputs(inputs);
  const evidenceLine = summary.present.length
    ? `Evidence present: ${summary.present.slice(0, 5).join(', ')}.`
    : 'No local evidence packets were found yet.';
  const gapLine = [...summary.blockers, ...summary.stale].length
    ? `Before live action, resolve: ${[...summary.blockers, ...summary.stale].slice(0, 5).join(', ')}.`
    : 'No live action is included; this is a local review update only.';
  const intro = opts.tone === 'warm'
    ? `Update for ${opts.recipient}: ${agent.name} (#${agent.tokenId}) has a ${summary.readiness} ${opts.goal} packet.`
    : opts.tone === 'technical'
      ? `${agent.name} (#${agent.tokenId}) ${opts.goal} handoff status: ${summary.readiness}.`
      : `${agent.name} (#${agent.tokenId}) is ${summary.readiness} for ${opts.goal}.`;
  return `${intro} ${evidenceLine} ${gapLine}`;
}

export function buildRecipientUpdateRoom({ agents, selector, goal, recipient, tone = 'concise', outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-recipient-update`);
  const opts = { goal, recipient, tone };
  const agentPackets = agents.map(agent => {
    const inputs = scanUpdateInputs(agent.tokenId, dataDir, now);
    const evidenceSummary = classifyInputs(inputs);
    const updateDraft = buildUpdateDraft(agent, inputs, opts);
    const ownerQuestions = buildOwnerQuestions(agent, inputs, evidenceSummary, opts);
    const actionQueue = buildActionQueue(agent, inputs, evidenceSummary);
    return { agent, inputs, evidenceSummary, updateDraft, ownerQuestions, actionQueue };
  });
  const packet = {
    kind: 'normies-recipient-update-room',
    createdAt: now.toISOString(),
    selector,
    goal,
    recipient,
    tone,
    summary: {
      agentCount: agents.length,
      readyAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'READY').length,
      reviewAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'REVIEW').length,
      blockedAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'BLOCK').length,
      updateDrafts: agentPackets.length,
      queuedLocalCommands: agentPackets.reduce((n, p) => n + p.actionQueue.length, 0),
    },
    agents: agentPackets,
  };
  const outputs = {
    json: path.join(dir, 'recipient-update-room.json'),
    markdown: path.join(dir, 'recipient-update-room.md'),
    html: path.join(dir, 'index.html'),
    csv: path.join(dir, 'recipient-update-queue.csv'),
    commands: path.join(dir, 'safe-update-commands.sh'),
  };
  packet.outputs = outputs;
  packet.receiptHash = hashText(JSON.stringify({ ...packet, receiptHash: undefined }, null, 2));
  write(outputs.json, JSON.stringify(packet, null, 2));
  write(outputs.markdown, renderMarkdown(packet));
  write(outputs.html, renderHtml(packet));
  write(outputs.csv, renderCsv(packet));
  write(outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function buildOwnerQuestions(agent, inputs, summary, opts) {
  const questions = [];
  if (summary.blockers.length) questions.push(`Can the owner provide or regenerate ${summary.blockers.join(', ')} before this ${opts.goal} update is shared?`);
  if (summary.stale.length) questions.push(`Should stale packets be rerun for ${agent.name} (#${agent.tokenId}): ${summary.stale.join(', ')}?`);
  if (!summary.present.includes('public-surface-review')) questions.push(`Should public copy be reviewed locally before any recipient reuses this update outside the repo?`);
  if (!questions.length) questions.push(`Does the owner approve this local-only update draft for ${opts.recipient} review, with no wallet, post, funding, bond, deployment, or signing action?`);
  return questions;
}

function buildActionQueue(agent, inputs, summary) {
  const queue = inputs
    .filter(i => i.status !== 'PRESENT')
    .slice(0, 6)
    .map(i => ({ status: i.status, artifact: i.kind, command: i.repairCommand }));
  if (!queue.length) {
    queue.push({ status: 'VERIFY', artifact: 'progress-ledger', command: `node src/agent-tools/progress-ledger.mjs --token ${agent.tokenId}` });
    queue.push({ status: 'REVIEW', artifact: 'public-surface-review', command: `node src/agent-tools/public-surface-review.mjs --token ${agent.tokenId}` });
  }
  if (summary.readiness !== 'READY' && !queue.some(q => q.artifact === 'safe-command-center')) {
    queue.push({ status: 'REPAIR', artifact: 'safe-command-center', command: `node src/agent-tools/safe-command-center.mjs --token ${agent.tokenId}` });
  }
  return queue;
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Recipient update room`);
  lines.push('');
  lines.push(`Created: ${packet.createdAt}`);
  lines.push(`Selector: ${packet.selector}`);
  lines.push(`Goal: ${packet.goal}`);
  lines.push(`Recipient: ${packet.recipient}`);
  lines.push(`Tone: ${packet.tone}`);
  lines.push(`Receipt hash: ${packet.receiptHash}`);
  lines.push('');
  lines.push(`Summary: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK across ${packet.summary.agentCount} agent(s).`);
  lines.push('');
  for (const p of packet.agents) {
    lines.push(`## ${p.agent.name} (#${p.agent.tokenId})`);
    lines.push('');
    lines.push(`Status: ${p.evidenceSummary.readiness}`);
    lines.push(`Update draft: ${p.updateDraft}`);
    lines.push('');
    lines.push('### Evidence gates');
    for (const input of p.inputs) {
      lines.push(`- ${input.status}: ${input.label}${input.path ? ` (${input.path})` : ''}`);
      for (const s of input.summary.slice(0, 3)) lines.push(`  - ${s}`);
    }
    lines.push('');
    lines.push('### Owner questions');
    for (const q of p.ownerQuestions) lines.push(`- ${q}`);
    lines.push('');
    lines.push('### Local-only action queue');
    for (const a of p.actionQueue) lines.push(`- [${a.status}] ${a.artifact}: ${a.command}`);
    lines.push('');
  }
  lines.push('Safety boundary: this packet never sends messages, posts, signs, funds, bonds, deploys, or broadcasts.');
  lines.push('');
  return lines.join('\n');
}

function renderHtml(packet) {
  const cards = packet.agents.map(p => `
    <section class="card">
      <h2>${esc(p.agent.name)} (#${esc(p.agent.tokenId)})</h2>
      <p class="status ${esc(p.evidenceSummary.readiness.toLowerCase())}">${esc(p.evidenceSummary.readiness)}</p>
      <h3>Safe update draft</h3><p>${esc(p.updateDraft)}</p>
      <h3>Evidence gates</h3><ul>${p.inputs.map(i => `<li><strong>${esc(i.status)}</strong> ${esc(i.label)}${i.path ? ` <code>${esc(i.path)}</code>` : ''}</li>`).join('')}</ul>
      <h3>Owner questions</h3><ul>${p.ownerQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>
      <h3>Local-only action queue</h3><ol>${p.actionQueue.map(a => `<li><code>${esc(a.command)}</code></li>`).join('')}</ol>
    </section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Recipient update room</title><style>body{font-family:Inter,system-ui,sans-serif;background:#111;color:#eee;max-width:1100px;margin:40px auto;padding:0 20px}a{color:#9ad}.card{background:#1b1b1b;border:1px solid #333;border-radius:14px;padding:18px;margin:18px 0}.status{display:inline-block;padding:4px 10px;border-radius:999px;background:#333}.ready{background:#21462d}.review{background:#5a431f}.block{background:#5a2424}code{background:#080808;padding:2px 5px;border-radius:5px}li{margin:6px 0}</style></head><body><h1>Recipient update room</h1><p>Created ${esc(packet.createdAt)} for ${esc(packet.selector)}. Receipt ${esc(packet.receiptHash)}.</p><p>${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK.</p>${cards}<p>Safety boundary: no live sends, posts, signing, funding, bonds, deployments, or broadcasts.</p></body></html>`;
}

function renderCsv(packet) {
  const rows = [['tokenId', 'agent', 'status', 'goal', 'recipient', 'updateDraft', 'ownerQuestions', 'queuedCommands']];
  for (const p of packet.agents) {
    rows.push([
      p.agent.tokenId,
      p.agent.name,
      p.evidenceSummary.readiness,
      packet.goal,
      packet.recipient,
      p.updateDraft,
      p.ownerQuestions.join(' | '),
      p.actionQueue.map(a => a.command).join(' | '),
    ]);
  }
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderCommands(packet) {
  const commands = [];
  commands.push('#!/usr/bin/env bash');
  commands.push('set -euo pipefail');
  commands.push('# Local-only commands suggested by recipient-update-room. Review before running.');
  for (const p of packet.agents) {
    commands.push('');
    commands.push(`# ${p.agent.name} (#${p.agent.tokenId})`);
    for (const item of p.actionQueue) commands.push(item.command);
  }
  commands.push('');
  return commands.join('\n');
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const snapshot = latestJson(CENSUS_DIR);
    const rows = censusRows(snapshot);
    const cards = loadCards();
    const selection = selectRows(opts, rows);
    const agents = selection.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId)) || {}));
    const packet = buildRecipientUpdateRoom({ agents, selector: selection.selector, goal: opts.goal, recipient: opts.recipient, tone: opts.tone, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ output: packet.outputs.json, summary: packet.summary, receiptHash: packet.receiptHash }, null, 2));
    else {
      console.log(`Recipient update room written: ${packet.outputs.markdown}`);
      console.log(`Status: ${packet.summary.readyAgents} READY, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.blockedAgents} BLOCK`);
      console.log(`Receipt hash: ${packet.receiptHash}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

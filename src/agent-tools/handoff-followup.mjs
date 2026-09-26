#!/usr/bin/env node
/**
 * handoff-followup.mjs - Offline follow-up scheduler for Normies handoffs.
 *
 * Turns local handoff, delivery, response, and owner-QA artifacts into a dated
 * follow-up room: evidence checks, recipient-safe update drafts, owner questions,
 * local-only repair commands, Markdown/HTML/JSON/CSV outputs, and no live sends.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-followup.mjs --token 7593 --recipient builder
 *   node src/agent-tools/handoff-followup.mjs --tokens 7593,294 --goal service --days 3,7,14 --json
 *   node src/agent-tools/handoff-followup.mjs --recent 3 --cadence weekly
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-followups');
const MAX_TOKEN = 9999;

const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);
const CADENCES = {
  quick: [1, 3, 7],
  weekly: [7, 14, 30],
  launch: [1, 2, 5, 10],
};

const ARTIFACT_KINDS = [
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', label: 'Delivery room', command: token => `node src/agent-tools/handoff-delivery-room.mjs --token ${token}` },
  { kind: 'handoff-response-router', dir: 'handoff-response-routers', label: 'Response router', command: token => `node src/agent-tools/handoff-response-router.mjs --token ${token}` },
  { kind: 'owner-qa-room', dir: 'owner-qa-rooms', label: 'Owner Q&A room', command: token => `node src/agent-tools/owner-qa-room.mjs --token ${token}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', label: 'Handoff contract', command: token => `node src/agent-tools/handoff-contract.mjs --token ${token}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', label: 'Evidence locker', command: token => `node src/agent-tools/evidence-locker.mjs --token ${token}` },
  { kind: 'progress-ledger', dir: 'progress-ledgers', label: 'Progress ledger', command: token => `node src/agent-tools/progress-ledger.mjs --token ${token}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', label: 'Safe command center', command: token => `node src/agent-tools/safe-command-center.mjs --token ${token}` },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', cadence: 'weekly', days: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--cadence') opts.cadence = normalizeChoice(requireValue(argv, ++i, a), new Set(Object.keys(CADENCES)), '--cadence');
    else if (a === '--days') opts.days = parseDays(requireValue(argv, ++i, a));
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
  console.log(`Usage:\n  node src/agent-tools/handoff-followup.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--cadence quick|weekly|launch] [--days 1,3,7] [--out <dir>] [--json]\n  node src/agent-tools/handoff-followup.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/handoff-followup.mjs --recent <N> [--recipient builder]\n\nBuilds an offline follow-up scheduler with dated check-ins, recipient update drafts, evidence gates, CSV calendar, safe commands, and no live actions.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function parseDays(v) { const days = String(v).split(',').map(x => parsePositiveInt(x.trim(), '--days', 365)); if (!days.length) throw new Error('--days requires at least one day offset'); return [...new Set(days)].sort((a, b) => a - b); }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'handoff-followup'; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function addDays(date, days) { const d = new Date(date); d.setUTCDate(d.getUTCDate() + days); return d; }
function isoDate(date) { return date.toISOString().slice(0, 10); }

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? readJson(path.join(dir, file), null) : null;
}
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

export function scanFollowupInputs(tokenId, dataDir = DATA_DIR, now = new Date()) {
  return ARTIFACT_KINDS.map(item => {
    const dir = path.join(dataDir, item.dir);
    const matches = safeList(dir).filter(file => file.includes(`token-${tokenId}`) || file.includes('tokens-') && file.includes(String(tokenId))).sort();
    const latestDir = matches.at(-1);
    const full = latestDir ? path.join(dir, latestDir) : null;
    const mtimeMs = full ? fs.statSync(full).mtimeMs : null;
    const ageDays = mtimeMs ? Math.max(0, Math.floor((now.getTime() - mtimeMs) / 86400000)) : null;
    return {
      kind: item.kind,
      label: item.label,
      present: Boolean(full),
      path: full,
      ageDays,
      status: !full ? 'MISSING' : ageDays > 14 ? 'STALE' : 'PRESENT',
      repairCommand: item.command(tokenId),
    };
  });
}

function evidenceSummary(inputs) {
  const present = inputs.filter(i => i.status === 'PRESENT');
  const stale = inputs.filter(i => i.status === 'STALE');
  const missing = inputs.filter(i => i.status === 'MISSING');
  const readiness = missing.length >= 4 ? 'BLOCK' : (stale.length || missing.length ? 'REVIEW' : 'READY');
  return { readiness, present: present.map(i => i.kind), stale: stale.map(i => i.kind), missing: missing.map(i => i.kind) };
}

export function buildFollowupPlan(agent, inputs, opts, now = new Date()) {
  const days = opts.days || CADENCES[opts.cadence || 'weekly'];
  const summary = evidenceSummary(inputs);
  return days.map((offset, idx) => {
    const due = isoDate(addDays(now, offset));
    const phase = idx === 0 ? 'acknowledge' : idx === days.length - 1 ? 'decision' : 'evidence-refresh';
    const criticalMissing = summary.missing.slice(0, 3);
    const repairCommands = inputs
      .filter(i => i.status !== 'PRESENT')
      .slice(0, 4)
      .map(i => i.repairCommand);
    if (!repairCommands.length) repairCommands.push(`node src/agent-tools/progress-ledger.mjs --token ${agent.tokenId} --goal ${opts.goal}`);
    return {
      id: `${agent.tokenId}-d${offset}-${phase}`,
      tokenId: agent.tokenId,
      agent: agent.name,
      dueDate: due,
      offsetDays: offset,
      phase,
      status: summary.readiness,
      evidenceGate: summary.readiness === 'READY'
        ? 'All core local follow-up inputs are present.'
        : `Resolve or disclose missing/stale inputs: ${[...summary.missing, ...summary.stale].join(', ') || 'none'}.`,
      recipientUpdateDraft: draftUpdate(agent, opts.recipient, opts.goal, phase, summary, criticalMissing),
      ownerQuestion: ownerQuestion(agent, phase, criticalMissing),
      safeCommands: repairCommands,
    };
  });
}

function draftUpdate(agent, recipient, goal, phase, summary, missing) {
  const base = `${recipient} follow-up for ${agent.name} (#${agent.tokenId}) on ${goal}`;
  if (summary.readiness === 'READY') return `${base}: local handoff evidence is ready for ${phase}. Review the packet, rerun the safe commands, and keep wallets, posts, funding, bonding, signing, and deployment outside this local review.`;
  return `${base}: ${phase} is in REVIEW because ${missing.length ? missing.join(', ') : 'some inputs'} still need local receipts. Run the listed repair commands before sharing claims or taking live action.`;
}

function ownerQuestion(agent, phase, missing) {
  if (missing.length) return `Before ${phase} follow-up, can the owner provide or rerun ${missing.join(', ')} for ${agent.name} (#${agent.tokenId})?`;
  return `Before ${phase} follow-up, does the owner accept the current evidence packet for ${agent.name} (#${agent.tokenId}) without adding live actions?`;
}

export function buildHandoffFollowup({ agents, selector, goal, recipient, cadence = 'weekly', days = null, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-followup`);
  const opts = { goal, recipient, cadence, days };
  const agentPackets = agents.map(agent => {
    const inputs = scanFollowupInputs(agent.tokenId, dataDir, now);
    const plan = buildFollowupPlan(agent, inputs, opts, now);
    return { agent, inputs, evidenceSummary: evidenceSummary(inputs), plan };
  });
  const packet = {
    kind: 'normies-handoff-followup',
    createdAt: now.toISOString(),
    selector,
    goal,
    recipient,
    cadence: days ? 'custom' : cadence,
    dayOffsets: days || CADENCES[cadence],
    summary: {
      agentCount: agents.length,
      followupCount: agentPackets.reduce((n, p) => n + p.plan.length, 0),
      readyAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'READY').length,
      reviewAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'REVIEW').length,
      blockedAgents: agentPackets.filter(p => p.evidenceSummary.readiness === 'BLOCK').length,
    },
    agents: agentPackets,
  };
  const json = JSON.stringify(packet, null, 2);
  const outputs = {
    json: path.join(dir, 'handoff-followup.json'),
    markdown: path.join(dir, 'handoff-followup.md'),
    html: path.join(dir, 'index.html'),
    csv: path.join(dir, 'followup-calendar.csv'),
    commands: path.join(dir, 'safe-followup-commands.sh'),
  };
  write(outputs.json, json);
  write(outputs.markdown, renderMarkdown(packet));
  write(outputs.html, renderHtml(packet));
  write(outputs.csv, renderCsv(packet));
  write(outputs.commands, renderCommands(packet), 0o755);
  packet.outputs = outputs;
  packet.receiptHash = hashText(json);
  write(outputs.json, JSON.stringify(packet, null, 2));
  return packet;
}

function renderMarkdown(packet) {
  const lines = [`# Normies handoff follow-up`, '', `Created: ${packet.createdAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Cadence: ${packet.cadence} (${packet.dayOffsets.join(', ')} days)`, `Receipt hash: ${packet.receiptHash || 'pending'}`, '', `Summary: ${packet.summary.agentCount} agent(s), ${packet.summary.followupCount} follow-up item(s), ready=${packet.summary.readyAgents}, review=${packet.summary.reviewAgents}, block=${packet.summary.blockedAgents}.`, '', '## Follow-up calendar'];
  for (const p of packet.agents) {
    lines.push('', `### ${p.agent.name} (#${p.agent.tokenId})`, `Status: ${p.evidenceSummary.readiness}`, `Present: ${p.evidenceSummary.present.join(', ') || 'none'}`, `Missing: ${p.evidenceSummary.missing.join(', ') || 'none'}`, '');
    for (const item of p.plan) {
      lines.push(`- ${item.dueDate} [${item.status}] ${item.phase}: ${item.recipientUpdateDraft}`);
      lines.push(`  - Owner question: ${item.ownerQuestion}`);
      lines.push(`  - Safe commands: ${item.safeCommands.join(' ; ')}`);
    }
  }
  lines.push('', '## Boundaries', '', '- Local-only packet. No RPC, APIs, private keys, signing, token movement, live posts, funding, bonding, deployment, or broadcasts.', '- Recipient update drafts are review text, not sent messages.', '- Rerun the listed commands before making public claims from stale evidence.');
  return lines.join('\n') + '\n';
}

function renderCsv(packet) {
  const rows = [['dueDate', 'tokenId', 'agent', 'phase', 'status', 'evidenceGate', 'recipientUpdateDraft', 'ownerQuestion', 'safeCommands']];
  for (const p of packet.agents) for (const item of p.plan) rows.push([item.dueDate, item.tokenId, item.agent, item.phase, item.status, item.evidenceGate, item.recipientUpdateDraft, item.ownerQuestion, item.safeCommands.join(' ; ')]);
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderCommands(packet) {
  const cmds = new Set();
  for (const p of packet.agents) for (const item of p.plan) for (const cmd of item.safeCommands) cmds.add(cmd);
  return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.."', '# Local-only repair commands for the follow-up packet. Review before running.', ...[...cmds].map(c => `printf '%s\\n' ${JSON.stringify(c)}`), ''].join('\n');
}

function renderHtml(packet) {
  const cards = packet.agents.map(p => `<section><h2>${esc(p.agent.name)} (#${esc(p.agent.tokenId)})</h2><p>Status: <strong>${esc(p.evidenceSummary.readiness)}</strong></p><p>Present: ${esc(p.evidenceSummary.present.join(', ') || 'none')}</p><p>Missing: ${esc(p.evidenceSummary.missing.join(', ') || 'none')}</p><table><thead><tr><th>Due</th><th>Phase</th><th>Status</th><th>Draft</th><th>Question</th></tr></thead><tbody>${p.plan.map(item => `<tr><td>${esc(item.dueDate)}</td><td>${esc(item.phase)}</td><td>${esc(item.status)}</td><td>${esc(item.recipientUpdateDraft)}</td><td>${esc(item.ownerQuestion)}</td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff follow-up</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#111;color:#eee;max-width:1100px;margin:2rem auto;padding:0 1rem}section{border:1px solid #444;padding:1rem;margin:1rem 0;background:#181818}table{border-collapse:collapse;width:100%}th,td{border:1px solid #333;padding:.5rem;vertical-align:top}th{background:#222}code{color:#ddd}</style></head><body><h1>Normies handoff follow-up</h1><p>Created ${esc(packet.createdAt)} for ${esc(packet.selector)}. Local-only: no live actions.</p><p>Summary: ${packet.summary.agentCount} agent(s), ${packet.summary.followupCount} follow-up item(s), ready=${packet.summary.readyAgents}, review=${packet.summary.reviewAgents}, block=${packet.summary.blockedAgents}.</p>${cards}</body></html>\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const snapshot = latestJson(CENSUS_DIR);
    const rows = censusRows(snapshot);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const packet = buildHandoffFollowup({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, cadence: opts.cadence, days: opts.days, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, outputs: packet.outputs, summary: packet.summary, receiptHash: packet.receiptHash }, null, 2));
    else {
      console.log(`Wrote Normies handoff follow-up: ${packet.outputs.markdown}`);
      console.log(`Agents: ${packet.summary.agentCount}; follow-ups: ${packet.summary.followupCount}; ready=${packet.summary.readyAgents}; review=${packet.summary.reviewAgents}; block=${packet.summary.blockedAgents}`);
      console.log(`HTML: ${packet.outputs.html}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

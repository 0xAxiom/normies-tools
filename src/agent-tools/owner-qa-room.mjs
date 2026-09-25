#!/usr/bin/env node
/**
 * owner-qa-room.mjs - Offline owner Q&A room for Normies handoffs.
 *
 * Builds a local question-and-answer packet from existing generated artifacts so an
 * owner can answer recipient/operator questions before posts, signing, funding,
 * Tool Pass bonds, deployment, or handoff.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/owner-qa-room.mjs --token 7593 --goal handoff
 *   node src/agent-tools/owner-qa-room.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/owner-qa-room.mjs --recent 3 --recipient builder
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
const DEFAULT_OUT = path.join(DATA_DIR, 'owner-qa-rooms');
const MAX_TOKEN = 9999;

const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);

const ARTIFACT_KINDS = [
  { kind: 'owner-intake', dir: 'owner-intakes', label: 'Owner intake', command: token => `node src/agent-tools/owner-intake.mjs --token ${token}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', label: 'Evidence locker', command: token => `node src/agent-tools/evidence-locker.mjs --token ${token}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', label: 'Handoff contract', command: token => `node src/agent-tools/handoff-contract.mjs --token ${token}` },
  { kind: 'handoff-scorecard', dir: 'handoff-scorecards', label: 'Handoff scorecard', command: token => `node src/agent-tools/handoff-scorecard.mjs --token ${token}` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', label: 'Public surface review', command: token => `node src/agent-tools/public-surface-review.mjs --token ${token}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', label: 'Safe command center', command: token => `node src/agent-tools/safe-command-center.mjs --token ${token}` },
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', label: 'Handoff delivery room', command: token => `node src/agent-tools/handoff-delivery-room.mjs --token ${token}` },
  { kind: 'handoff-response-router', dir: 'handoff-response-routers', label: 'Handoff response router', command: token => `node src/agent-tools/handoff-response-router.mjs --token ${token}` },
];

const QUESTION_TEMPLATES = [
  {
    id: 'identity-proof',
    priority: 1,
    prompt: agent => `What proves ${agent.name} (#${agent.tokenId}) is the Normie identity being handed off?`,
    why: 'A recipient needs a stable identity anchor before trusting prompts or public copy.',
    needs: ['agent card', 'census row', 'identity facts'],
    repair: token => `node src/agent-tools/owner-binder.mjs --token ${token} --goal handoff`,
  },
  {
    id: 'evidence-freshness',
    priority: 2,
    prompt: () => 'Which local receipts are fresh enough to cite, and which ones need reruns?',
    why: 'Stale local packets can make a clean handoff look current when the evidence is old.',
    needs: ['evidence-locker', 'progress-ledger', 'artifact hashes'],
    repair: token => `node src/agent-tools/progress-ledger.mjs --token ${token} --goal handoff`,
  },
  {
    id: 'unsafe-action-boundary',
    priority: 3,
    prompt: () => 'What actions are explicitly outside this handoff because they require wallets, signing, funding, bonding, deployment, or posts?',
    why: 'The owner must separate safe local review from irreversible or public actions.',
    needs: ['handoff contract', 'safe commands', 'risk ledger'],
    repair: token => `node src/agent-tools/handoff-contract.mjs --token ${token} --goal handoff`,
  },
  {
    id: 'recipient-acceptance',
    priority: 4,
    prompt: () => 'What would make the recipient accept, review, or refuse this packet?',
    why: 'Acceptance criteria turn subjective handoff confidence into a rerunnable local gate.',
    needs: ['acceptance lab', 'scorecard', 'delivery room'],
    repair: token => `node src/agent-tools/acceptance-lab.mjs --token ${token} --goal handoff`,
  },
  {
    id: 'public-copy-safe',
    priority: 5,
    prompt: () => 'What can be safely said in public without hype, financial advice, placeholders, or unverified claims?',
    why: 'Public copy should only cite evidence the owner can show and rerun.',
    needs: ['public surface review', 'share card', 'proof pack'],
    repair: token => `node src/agent-tools/public-surface-review.mjs --token ${token} --goal public-profile`,
  },
  {
    id: 'next-local-command',
    priority: 6,
    prompt: () => 'What is the next local-only command the owner should run before any live action?',
    why: 'A handoff should end in a safe verb, not a vague request for trust.',
    needs: ['safe command center', 'repair plan', 'runbook'],
    repair: token => `node src/agent-tools/safe-command-center.mjs --token ${token} --goal handoff`,
  },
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
  console.log(`Usage:\n  node src/agent-tools/owner-qa-room.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/owner-qa-room.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/owner-qa-room.mjs --recent <N> [--recipient builder]\n\nBuilds an offline Q&A room with owner prompts, evidence gaps, repair commands, Markdown/HTML/JSON/CSV outputs, and no live actions.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, fallback = '') { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'owner-qa-room'; }
function todayStamp(now) { return now.toISOString().slice(0, 10); }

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

export function scanArtifactCoverage(tokenId, dataDir = DATA_DIR, now = new Date()) {
  return ARTIFACT_KINDS.map(item => {
    const dir = path.join(dataDir, item.dir);
    const matches = safeList(dir).filter(file => file.includes(`token-${tokenId}`) || file.includes(`tokens-`) && file.includes(String(tokenId))).sort();
    const latestDir = matches.at(-1);
    const full = latestDir ? path.join(dir, latestDir) : null;
    const manifest = full ? findFirstJson(full) : null;
    const mtimeMs = full ? fs.statSync(full).mtimeMs : null;
    const ageDays = mtimeMs ? Math.max(0, Math.floor((now.getTime() - mtimeMs) / 86400000)) : null;
    return {
      kind: item.kind,
      label: item.label,
      present: Boolean(full),
      path: full,
      manifest,
      ageDays,
      status: !full ? 'MISSING' : ageDays > 14 ? 'STALE' : 'PRESENT',
      repairCommand: item.command(tokenId),
    };
  });
}
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function findFirstJson(dir) {
  try {
    const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()[0];
    return file ? path.join(dir, file) : null;
  } catch { return null; }
}

export function buildQuestionSet(agent, coverage, goal, recipient) {
  const missing = coverage.filter(c => c.status === 'MISSING').map(c => c.kind);
  const stale = coverage.filter(c => c.status === 'STALE').map(c => c.kind);
  return QUESTION_TEMPLATES.map(template => {
    const neededKinds = template.needs.map(n => n.toLowerCase());
    const evidence = coverage.filter(c => neededKinds.some(n => c.kind.includes(n.replaceAll(' ', '-')) || c.label.toLowerCase().includes(n)));
    const readyEvidence = evidence.filter(e => e.present && e.status !== 'STALE');
    const status = readyEvidence.length ? 'ANSWERABLE' : (evidence.length ? 'REVIEW' : 'MISSING');
    return {
      id: template.id,
      priority: template.priority,
      status,
      prompt: template.prompt(agent, goal, recipient),
      ownerAnswerStub: answerStub(template.id, agent, goal, recipient),
      why: template.why,
      evidence: readyEvidence.map(e => ({ kind: e.kind, path: e.path, ageDays: e.ageDays })),
      missingArtifacts: missing.filter(k => template.needs.some(n => k.includes(n.split(' ')[0]))),
      staleArtifacts: stale.filter(k => template.needs.some(n => k.includes(n.split(' ')[0]))),
      repairCommand: template.repair(agent.tokenId),
    };
  });
}
function answerStub(id, agent, goal, recipient) {
  const name = `${agent.name} (#${agent.tokenId})`;
  const stubs = {
    'identity-proof': `${name} should be answered with token id, agent id ${agent.agentId}, operator ${agent.operator}, and the freshest local identity packet path.`,
    'evidence-freshness': `List packet hashes and rerun any stale local packets before ${goal} handoff to ${recipient}.`,
    'unsafe-action-boundary': 'State that this room is local-only and excludes signing, wallet funding, Tool Pass bonding, deployment, broadcasts, and public posts.',
    'recipient-acceptance': 'Name the exact ACCEPT, REVIEW, or REFUSE criteria and which command proves each one locally.',
    'public-copy-safe': 'Use only verified local facts. Remove hype, price language, placeholders, and any claim without a local receipt path.',
    'next-local-command': 'Choose one repair or verification command from the safe command list and run it before any live action.',
  };
  return stubs[id] || 'Write a short answer and cite a local receipt path.';
}

export function buildOwnerQaRoom({ agents, selector, goal, recipient, outDir, dataDir = DATA_DIR, now = new Date() }) {
  const rooms = agents.map(agent => {
    const coverage = scanArtifactCoverage(agent.tokenId, dataDir, now);
    const questions = buildQuestionSet(agent, coverage, goal, recipient);
    const missingCount = coverage.filter(c => c.status === 'MISSING').length;
    const staleCount = coverage.filter(c => c.status === 'STALE').length;
    const answerable = questions.filter(q => q.status === 'ANSWERABLE').length;
    const status = missingCount >= 4 || questions.some(q => q.id === 'unsafe-action-boundary' && q.status === 'MISSING') ? 'REVIEW' : 'READY';
    const commands = [...new Set(questions.filter(q => q.status !== 'ANSWERABLE').map(q => q.repairCommand).concat(`node src/agent-tools/owner-qa-room.mjs --token ${agent.tokenId} --goal ${goal} --recipient ${recipient}`))];
    return { agent, status, answerable, missingCount, staleCount, coverage, questions, commands };
  });
  const summary = {
    createdAt: now.toISOString(), selector, goal, recipient, agentCount: rooms.length,
    ready: rooms.filter(r => r.status === 'READY').length,
    review: rooms.filter(r => r.status === 'REVIEW').length,
    questionCount: rooms.reduce((n, r) => n + r.questions.length, 0),
    artifactKinds: ARTIFACT_KINDS.length,
  };
  const dir = path.join(outDir, `${todayStamp(now)}-${slug(selector)}-${slug(goal)}-${slug(recipient)}-owner-qa-room`);
  const packet = { summary, rooms };
  packet.outputs = writeOutputs(dir, packet);
  return packet;
}

function writeOutputs(dir, packet) {
  const outputs = {
    markdown: path.join(dir, 'owner-qa-room.md'),
    html: path.join(dir, 'index.html'),
    json: path.join(dir, 'owner-qa-room.json'),
    csv: path.join(dir, 'owner-qa-questions.csv'),
    commands: path.join(dir, 'safe-owner-qa-commands.sh'),
  };
  write(outputs.markdown, renderMarkdown(packet));
  write(outputs.html, renderHtml(packet));
  write(outputs.json, JSON.stringify(packet, null, 2));
  write(outputs.csv, renderCsv(packet));
  write(outputs.commands, renderCommands(packet), 0o755);
  return outputs;
}

function renderMarkdown(packet) {
  const lines = ['# Normies owner Q&A room', '', `Created: ${packet.summary.createdAt}`, `Selector: ${packet.summary.selector}`, `Goal: ${packet.summary.goal}`, `Recipient: ${packet.summary.recipient}`, '', 'Local-only. This packet does not post, sign, fund, bond, deploy, broadcast, or read private keys.', ''];
  for (const room of packet.rooms) {
    lines.push(`## ${room.agent.name} (#${room.agent.tokenId})`, '', `Status: ${room.status}`, `Agent ID: ${room.agent.agentId}`, `Operator: ${room.agent.operator}`, `Answerable questions: ${room.answerable}/${room.questions.length}`, `Missing artifact kinds: ${room.missingCount}`, `Stale artifact kinds: ${room.staleCount}`, '', '### Owner questions', '');
    for (const q of room.questions) {
      lines.push(`#### ${q.priority}. ${q.prompt}`, '', `Status: ${q.status}`, `Why it matters: ${q.why}`, `Owner answer stub: ${q.ownerAnswerStub}`, `Repair command: ${q.repairCommand}`, 'Evidence:');
      if (q.evidence.length) for (const e of q.evidence) lines.push(`- ${e.kind}: ${e.path} (${e.ageDays}d old)`);
      else lines.push('- none found yet');
      lines.push('');
    }
    lines.push('### Artifact coverage', '', '| Kind | Status | Path | Repair command |', '|---|---:|---|---|');
    for (const c of room.coverage) lines.push(`| ${c.kind} | ${c.status} | ${c.path || ''} | ${c.repairCommand} |`);
    lines.push('', '### Safe commands', '', '```bash', ...room.commands, '```', '');
  }
  return `${lines.join('\n')}\n`;
}
function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies owner Q&A room</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#eee;max-width:1120px;margin:32px auto;padding:0 20px}section,article{border:1px solid #333;border-radius:12px;padding:18px;margin:18px 0;background:#181818}.READY,.ANSWERABLE,.PRESENT{color:#9dffbf}.REVIEW,.STALE{color:#ffd27d}.MISSING{color:#ff9d9d}code{background:#222;padding:2px 5px;border-radius:5px}li{margin:8px 0}</style></head><body><h1>Normies owner Q&A room</h1><p>Created ${esc(packet.summary.createdAt)}. Local-only, no live actions.</p>${packet.rooms.map(room => `<section><h2>${esc(room.agent.name)} (#${esc(room.agent.tokenId)})</h2><p>Status: <strong class="${esc(room.status)}">${esc(room.status)}</strong>. Agent ${esc(room.agent.agentId)}. Operator <code>${esc(room.agent.operator)}</code>.</p>${room.questions.map(q => `<article><h3>${esc(q.priority)}. ${esc(q.prompt)}</h3><p>Status: <strong class="${esc(q.status)}">${esc(q.status)}</strong></p><p>${esc(q.why)}</p><p><strong>Owner answer stub:</strong> ${esc(q.ownerAnswerStub)}</p><p><code>${esc(q.repairCommand)}</code></p></article>`).join('')}</section>`).join('')}</body></html>`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'roomStatus', 'questionId', 'questionStatus', 'prompt', 'repairCommand', 'evidenceCount']];
  for (const room of packet.rooms) for (const q of room.questions) rows.push([room.agent.tokenId, room.agent.name, room.status, q.id, q.status, q.prompt, q.repairCommand, q.evidence.length]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '# Local-only owner Q&A repair commands. Review before running.'];
  for (const room of packet.rooms) { lines.push('', `# ${room.agent.name} (#${room.agent.tokenId})`); for (const cmd of room.commands) lines.push(cmd); }
  return `${lines.join('\n')}\n`;
}

function runCli() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    const rows = censusRows(latest);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const packet = buildOwnerQaRoom({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ summary: packet.summary, outputs: packet.outputs }, null, 2));
    else {
      console.log(`Owner Q&A room: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW across ${packet.summary.agentCount} agent(s).`);
      console.log(`Markdown: ${packet.outputs.markdown}`);
      console.log(`HTML: ${packet.outputs.html}`);
      console.log(`JSON: ${packet.outputs.json}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) runCli();

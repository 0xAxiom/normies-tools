#!/usr/bin/env node
/**
 * handoff-response-router.mjs - Offline recipient-response router for Normies handoffs.
 *
 * Turns a recipient's review notes into a local repair and acceptance queue.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-response-router.mjs --token 7593 --response notes.txt
 *   node src/agent-tools/handoff-response-router.mjs --tokens 7593,294 --goal service --response notes.txt --json
 *   node src/agent-tools/handoff-response-router.mjs --recent 3 --recipient agent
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-response-routers');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['agent', 'owner', 'builder', 'operator', 'collector']);

const RESPONSE_SEED = `Recipient review notes\n\n- ACCEPT: identity packet is readable.\n- QUESTION: who owns the final public copy approval?\n- NEED EVIDENCE: include current proof-pack hash before sharing.\n- REFUSE: do not ask me to sign or fund anything from this packet.\n`;

const CATEGORY_RULES = [
  { id: 'refusal', label: 'REFUSE', priority: 1, re: /\b(refuse|reject|blocked|blocker|cannot accept|do not accept|not acceptable|unsafe|stop)\b/i },
  { id: 'live-action-boundary', label: 'LIVE ACTION BOUNDARY', priority: 2, re: /\b(sign|signature|private key|seed phrase|wallet\.env|wallet\.key|send funds|transfer funds|fund|bond|claim|swap|deploy|broadcast|--live|--send|cast send|bankr submit)\b/i },
  { id: 'evidence-request', label: 'EVIDENCE REQUEST', priority: 3, re: /\b(evidence|proof|receipt|hash|verify|verification|source|link|manifest|show me|missing proof)\b/i },
  { id: 'owner-question', label: 'OWNER QUESTION', priority: 4, re: /\b(question|who|what|when|where|why|how|which|owner|operator|approval|decision)\b/i },
  { id: 'copy-risk', label: 'PUBLIC COPY RISK', priority: 5, re: /\b(tweet|post|publish|public copy|claim|announcement|hype|guarantee|buy|sell|moon|100x|yield)\b/i },
  { id: 'acceptance', label: 'ACCEPT', priority: 6, re: /\b(accept|accepted|ready|looks good|approved|ship|usable|clear)\b/i },
];

const COMMAND_BY_CATEGORY = {
  refusal: token => `node src/agent-tools/handoff-red-team.mjs --token ${token} --goal handoff`,
  'live-action-boundary': token => `node src/agent-tools/handoff-contract.mjs --token ${token} --goal handoff`,
  'evidence-request': token => `node src/agent-tools/evidence-locker.mjs --token ${token} --goal handoff`,
  'owner-question': token => `node src/agent-tools/owner-intake.mjs --token ${token} --goal handoff`,
  'copy-risk': token => `node src/agent-tools/public-surface-review.mjs --token ${token} --goal handoff`,
  acceptance: token => `node src/agent-tools/handoff-delivery-room.mjs --token ${token} --goal handoff`,
  general: token => `node src/agent-tools/repair-plan.mjs --token ${token} --goal handoff`,
};

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'agent', response: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--response') opts.response = path.resolve(requireValue(argv, ++i, a));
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
  console.log(`Usage:\n  node src/agent-tools/handoff-response-router.mjs --token <tokenId> [--response notes.txt] [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient agent|owner|builder|operator|collector] [--out <dir>] [--json]\n  node src/agent-tools/handoff-response-router.mjs --tokens <id,id,...> [--response notes.txt]\n  node src/agent-tools/handoff-response-router.mjs --recent <N> [--response notes.txt]\n\nRoutes recipient feedback into acceptance, evidence, owner-question, public-copy, refusal, and live-action-boundary queues.\nNo RPC. No APIs. No signing. No broadcasts.`);
}
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, fallback = '') { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'response-router'; }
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

export function splitResponseLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter(line => line && !/^recipient review notes$/i.test(line));
}

export function classifyLine(line) {
  const matches = CATEGORY_RULES.filter(rule => rule.re.test(line)).sort((a, b) => a.priority - b.priority);
  const first = matches[0] || { id: 'general', label: 'GENERAL', priority: 99 };
  return { id: first.id, label: first.label, line, severity: severityFor(first.id), matches: matches.map(m => m.id) };
}
function severityFor(id) {
  if (id === 'refusal' || id === 'live-action-boundary') return 'block';
  if (id === 'evidence-request' || id === 'owner-question' || id === 'copy-risk') return 'review';
  if (id === 'acceptance') return 'accept';
  return 'triage';
}
function statusFor(items) {
  if (items.some(i => i.severity === 'block')) return 'BLOCK';
  if (items.some(i => i.severity === 'review' || i.severity === 'triage')) return 'REVIEW';
  return 'READY';
}
function commandFor(item, token, goal) {
  const make = COMMAND_BY_CATEGORY[item.id] || COMMAND_BY_CATEGORY.general;
  return make(token).replace('--goal handoff', `--goal ${goal}`);
}
function groupCounts(items) {
  return items.reduce((acc, item) => { acc[item.id] = (acc[item.id] || 0) + 1; return acc; }, {});
}

export function buildResponseRouter({ agents, selector, recipient, goal, responseText = RESPONSE_SEED, outDir, now = new Date() }) {
  const responseLines = splitResponseLines(responseText);
  const classified = responseLines.map(classifyLine);
  const rooms = agents.map(agent => {
    const queue = classified.map((item, idx) => ({ ...item, id: item.id, queueId: `${agent.tokenId}-${String(idx + 1).padStart(2, '0')}`, command: commandFor(item, agent.tokenId, goal) }));
    const commands = [...new Set(queue.map(q => q.command).concat(`node src/agent-tools/handoff-response-router.mjs --token ${agent.tokenId} --goal ${goal} --recipient ${recipient}`))];
    return { agent, status: statusFor(queue), counts: groupCounts(queue), queue, commands };
  });
  const summary = {
    createdAt: now.toISOString(), selector, recipient, goal, responseHash: hash(responseText), responseLineCount: responseLines.length, agentCount: rooms.length,
    ready: rooms.filter(r => r.status === 'READY').length,
    review: rooms.filter(r => r.status === 'REVIEW').length,
    blocked: rooms.filter(r => r.status === 'BLOCK').length,
  };
  const dir = path.join(outDir, `${todayStamp(now)}-${slug(selector)}-${slug(goal)}-${slug(recipient)}-response-router`);
  const packet = { summary, responseLines, rooms };
  packet.outputs = writeOutputs(dir, packet);
  return packet;
}

function writeOutputs(dir, packet) {
  const md = renderMarkdown(packet);
  const html = renderHtml(packet);
  const rows = renderCsv(packet);
  const commands = renderCommands(packet);
  const json = JSON.stringify(packet, null, 2);
  const outputs = {
    markdown: path.join(dir, 'handoff-response-router.md'),
    html: path.join(dir, 'index.html'),
    json: path.join(dir, 'handoff-response-router.json'),
    csv: path.join(dir, 'response-queue.csv'),
    commands: path.join(dir, 'safe-response-commands.sh'),
  };
  write(outputs.markdown, md);
  write(outputs.html, html);
  write(outputs.json, json);
  write(outputs.csv, rows);
  write(outputs.commands, commands, 0o755);
  return outputs;
}

function renderMarkdown(packet) {
  const { summary, rooms } = packet;
  const lines = [`# Normies handoff response router`, '', `Created: ${summary.createdAt}`, `Selector: ${summary.selector}`, `Goal: ${summary.goal}`, `Recipient: ${summary.recipient}`, `Status: ${summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY'}`, `Response hash: ${summary.responseHash}`, '', `This packet routes recipient notes into local-only repair commands. It does not post, sign, fund, bond, deploy, or broadcast.`, ''];
  for (const room of rooms) {
    lines.push(`## ${room.agent.name} (#${room.agent.tokenId})`, '', `Status: ${room.status}`, `Agent ID: ${room.agent.agentId}`, `Operator: ${room.agent.operator}`, '', `### Response queue`, '');
    for (const item of room.queue) {
      lines.push(`- ${item.queueId} | ${item.label} | ${item.severity}: ${item.line}`);
      lines.push(`  - Safe next command: ${item.command}`);
    }
    lines.push('', '### Commands', '', '```bash', ...room.commands, '```', '');
  }
  return `${lines.join('\n')}\n`;
}
function renderHtml(packet) {
  const status = packet.summary.blocked ? 'BLOCK' : packet.summary.review ? 'REVIEW' : 'READY';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff response router</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#eee;max-width:1100px;margin:32px auto;padding:0 20px}section{border:1px solid #333;border-radius:12px;padding:18px;margin:18px 0;background:#181818}.block{color:#ff9d9d}.review{color:#ffd27d}.accept{color:#9dffbf}.triage{color:#ccc}code{background:#222;padding:2px 5px;border-radius:5px}li{margin:10px 0}</style></head><body><h1>Normies handoff response router</h1><p>Status: <strong>${esc(status)}</strong></p><p>Created ${esc(packet.summary.createdAt)}. Response hash <code>${esc(packet.summary.responseHash)}</code>.</p><p>Local-only. No posting, signing, funding, bonding, deployment, or broadcasts.</p>${packet.rooms.map(room => `<section><h2>${esc(room.agent.name)} (#${esc(room.agent.tokenId)})</h2><p>Status: <strong>${esc(room.status)}</strong>. Operator: <code>${esc(room.agent.operator)}</code></p><ol>${room.queue.map(item => `<li><span class="${esc(item.severity)}">${esc(item.label)}</span>: ${esc(item.line)}<br><code>${esc(item.command)}</code></li>`).join('')}</ol></section>`).join('')}</body></html>`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'queueId', 'category', 'severity', 'line', 'safeCommand']];
  for (const room of packet.rooms) for (const item of room.queue) rows.push([room.agent.tokenId, room.agent.name, room.status, item.queueId, item.label, item.severity, item.line, item.command]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const commands = [...new Set(packet.rooms.flatMap(room => room.commands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\n# Local-only safe response queue generated by handoff-response-router.mjs.\n# Review each command before running. No live flags, no signing, no broadcasts.\n\n${commands.map(c => `printf '%s\\n' ${JSON.stringify(c)}\n# ${c}`).join('\n\n')}\n`;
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
    const responseText = opts.response ? readText(opts.response) : RESPONSE_SEED;
    if (!responseText.trim()) throw new Error('--response file is empty');
    const packet = buildResponseRouter({ agents, selector: selected.selector, recipient: opts.recipient, goal: opts.goal, responseText, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else {
      console.log(`Handoff response router: ${packet.summary.blocked ? 'BLOCK' : packet.summary.review ? 'REVIEW' : 'READY'}`);
      console.log(`Agents: ${packet.summary.agentCount} | response lines: ${packet.summary.responseLineCount}`);
      console.log(`Markdown: ${packet.outputs.markdown}`);
      console.log(`HTML: ${packet.outputs.html}`);
      console.log(`JSON: ${packet.outputs.json}`);
      console.log(`CSV: ${packet.outputs.csv}`);
      console.log(`Commands: ${packet.outputs.commands}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

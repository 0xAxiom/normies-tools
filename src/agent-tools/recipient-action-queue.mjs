#!/usr/bin/env node
/**
 * recipient-action-queue.mjs - Offline next-action queue for recipient handoffs.
 *
 * Scans recipient response packs and related local evidence to produce a dated,
 * safe owner/operator task queue. No network, no signing, no broadcasts, no posts.
 *
 * Usage:
 *   node src/agent-tools/recipient-action-queue.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-action-queue.mjs --tokens 7593,294 --goal handoff --json
 *   node src/agent-tools/recipient-action-queue.mjs --recent 3 --status review
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const RESPONSE_DIR = path.join(DATA_DIR, 'recipient-response-packs');
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-action-queues');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const STATUSES = new Set(['all', 'accept', 'review', 'refuse']);

const FOLLOWUP_BY_DECISION = {
  ACCEPT: {
    priority: 'P1',
    verb: 'freeze accepted evidence',
    action: 'Archive the accepted packet and send only the safe local acceptance draft after owner review.',
  },
  REVIEW: {
    priority: 'P0',
    verb: 'repair evidence gaps',
    action: 'Run the listed safe local repair commands, regenerate missing packets, then rerun recipient-response-pack.',
  },
  REFUSE: {
    priority: 'P0',
    verb: 'remove hard-stop hazards',
    action: 'Repair the hard-stop findings before any handoff, public copy, signing, funding, bonding, or posting work continues.',
  },
};

const HARD_COMMAND_RE = /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bPRIVATE_KEY\b|\bNET_PRIVATE_KEY\b|\bwallet\.env\b|\bclaim now\b|\bswap now\b|\bbond .* now\b|\bpost now\b|\btweet now\b)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'any', recipient: 'any', status: 'all', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--status') opts.status = choice(requireValue(argv, ++i, a), STATUSES, '--status');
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
  console.log(`Usage:\n  node src/agent-tools/recipient-action-queue.mjs --token <tokenId> [--goal any|handoff|activation|service|public-profile|conversation|portfolio] [--recipient any|builder|operator|owner|agent|collector|recipient] [--status all|accept|review|refuse] [--out <dir>] [--json]\n  node src/agent-tools/recipient-action-queue.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/recipient-action-queue.mjs --recent <N> [--status review]\n\nWrites an offline recipient action queue: action-queue.md, action-queue.json, action-queue.csv, safe-action-commands.sh, and index.html. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha(text) { return createHash('sha256').update(text).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'recipient-action-queue'; }
function isoDate(d) { return d.toISOString().slice(0, 10); }

function latestJson(dir) {
  const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? readJson(path.join(dir, file), null) : null;
}

function latestCensusRows() {
  const snap = latestJson(CENSUS_DIR);
  const rows = snap?.agents || snap?.tokens || snap?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown') }; }

function walkJsonFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of safeList(cur)) {
      const full = path.join(cur, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) stack.push(full);
      else if (st.isFile() && name.endsWith('.json')) out.push(full);
    }
  }
  return out.sort();
}

function responseMatches(packet, { tokenId, goal, recipient, status }) {
  if (!packet || packet.kind !== 'recipient-response-pack') return false;
  if (goal !== 'any' && packet.goal !== goal) return false;
  if (recipient !== 'any' && packet.recipient !== recipient) return false;
  const wanted = status === 'all' ? null : status.toUpperCase();
  return (packet.rows || []).some(row => String(row?.agent?.tokenId) === String(tokenId) && (!wanted || row.decision === wanted));
}

export function findResponseRows({ tokenId, goal = 'any', recipient = 'any', status = 'all', responseDir = RESPONSE_DIR }) {
  const rows = [];
  for (const file of walkJsonFiles(responseDir)) {
    const packet = readJson(file, null);
    if (!responseMatches(packet, { tokenId, goal, recipient, status })) continue;
    for (const row of packet.rows || []) {
      if (String(row?.agent?.tokenId) !== String(tokenId)) continue;
      if (status !== 'all' && row.decision !== status.toUpperCase()) continue;
      rows.push({ packet, row, sourcePath: file, generatedAt: packet.generatedAt || '' });
    }
  }
  return rows.sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)) || b.sourcePath.localeCompare(a.sourcePath));
}

function safeCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return null;
  if (HARD_COMMAND_RE.test(cmd)) return null;
  if (!/^node src\/agent-tools\/[a-z0-9-]+\.mjs\b/.test(cmd)) return null;
  return cmd;
}

function defaultResponseCommand(tokenId, goal, recipient) {
  const parts = [`node src/agent-tools/recipient-response-pack.mjs --token ${tokenId}`];
  if (goal && goal !== 'any') parts.push(`--goal ${goal}`);
  if (recipient && recipient !== 'any') parts.push(`--recipient ${recipient}`);
  return parts.join(' ');
}

export function buildTasksForAgent({ agent, responseRows, goal = 'any', recipient = 'any' }) {
  if (!responseRows.length) {
    return [{ tokenId: agent.tokenId, name: agent.name, decision: 'NO_RESPONSE', priority: 'P0', verb: 'generate recipient response pack', action: 'Create the missing response packet before trying to close or share the handoff.', evidence: 'no recipient-response-pack found', sourcePath: null, safeCommand: defaultResponseCommand(agent.tokenId, goal, recipient), findings: [] }];
  }
  const latest = responseRows[0];
  const decision = latest.row.decision || 'REVIEW';
  const base = FOLLOWUP_BY_DECISION[decision] || FOLLOWUP_BY_DECISION.REVIEW;
  const questions = latest.row.ownerQuestions || [];
  const findings = (latest.row.artifacts || []).flatMap(a => (a.findings || []).map(f => `${a.kind}:${f.severity}:${f.id}`));
  const commands = [...new Set(questions.map(q => safeCommand(q.safeCommand)).filter(Boolean))];
  const tasks = [];
  if (decision === 'ACCEPT') {
    tasks.push({ tokenId: agent.tokenId, name: agent.name, decision, priority: base.priority, verb: base.verb, action: base.action, evidence: `latest response ${latest.generatedAt || 'unknown time'} accepted`, sourcePath: latest.sourcePath, safeCommand: commands[0] || defaultResponseCommand(agent.tokenId, latest.packet.goal, latest.packet.recipient), findings });
  } else {
    const repairCommands = commands.length ? commands : [defaultResponseCommand(agent.tokenId, latest.packet.goal, latest.packet.recipient)];
    repairCommands.slice(0, 8).forEach((cmd, idx) => tasks.push({ tokenId: agent.tokenId, name: agent.name, decision, priority: base.priority, verb: idx === 0 ? base.verb : 'run follow-up repair', action: idx === 0 ? base.action : 'Run this additional safe local repair command and rerun the response pack afterward.', evidence: findings.slice(0, 6).join('; ') || `latest response ${decision}`, sourcePath: latest.sourcePath, safeCommand: cmd, findings }));
  }
  tasks.push({ tokenId: agent.tokenId, name: agent.name, decision, priority: 'P2', verb: 'rerun response check', action: 'After repairs, regenerate the response pack and compare the next decision.', evidence: latest.sourcePath, sourcePath: latest.sourcePath, safeCommand: defaultResponseCommand(agent.tokenId, latest.packet.goal, latest.packet.recipient), findings });
  return tasks;
}

export function buildActionQueue({ agents, selector, goal = 'any', recipient = 'any', status = 'all', outDir = DEFAULT_OUT, responseDir = RESPONSE_DIR, now = new Date(), writeFile = write }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-actions`);
  const agentRows = agents.map(agent => {
    const responseRows = findResponseRows({ tokenId: agent.tokenId, goal, recipient, status, responseDir });
    const tasks = buildTasksForAgent({ agent, responseRows, goal, recipient });
    return { agent, responseCount: responseRows.length, latestResponse: responseRows[0]?.sourcePath || null, tasks };
  });
  const tasks = agentRows.flatMap(a => a.tasks).sort((a, b) => a.priority.localeCompare(b.priority) || a.tokenId.localeCompare(b.tokenId));
  const summary = { agents: agents.length, tasks: tasks.length, p0: tasks.filter(t => t.priority === 'P0').length, p1: tasks.filter(t => t.priority === 'P1').length, p2: tasks.filter(t => t.priority === 'P2').length, noResponse: tasks.filter(t => t.decision === 'NO_RESPONSE').length };
  const packet = { kind: 'recipient-action-queue', generatedAt: now.toISOString(), selector, goal, recipient, status, summary, agentRows, tasks };
  const json = JSON.stringify(packet, null, 2) + '\n';
  const outputs = { markdown: path.join(dir, 'action-queue.md'), json: path.join(dir, 'action-queue.json'), csv: path.join(dir, 'action-queue.csv'), commands: path.join(dir, 'safe-action-commands.sh'), html: path.join(dir, 'index.html') };
  writeFile(outputs.markdown, renderMarkdown(packet));
  writeFile(outputs.json, json);
  writeFile(outputs.csv, renderCsv(packet));
  writeFile(outputs.commands, renderCommands(packet), 0o755);
  writeFile(outputs.html, renderHtml(packet));
  packet.outputs = outputs;
  packet.sha256 = { json: sha(json), markdown: sha(renderMarkdown(packet)), commands: sha(renderCommands(packet)) };
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Normies recipient action queue', '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Status filter: ${packet.status}`, `Summary: ${packet.summary.tasks} tasks across ${packet.summary.agents} agents, P0 ${packet.summary.p0}, P1 ${packet.summary.p1}, P2 ${packet.summary.p2}`, '', '## Safe boundary', '', 'This queue is local-only. It does not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast. Commands are restricted to local Normies tools and should be reviewed before execution.', '', '## Tasks', ''];
  for (const task of packet.tasks) {
    lines.push(`### ${task.priority} ${task.verb}: ${task.name} #${task.tokenId}`, '', `Decision: ${task.decision}`, `Action: ${task.action}`, `Evidence: ${task.evidence || 'none'}`, `Source: ${task.sourcePath || 'none'}`, '', 'Safe command:', '', `    ${task.safeCommand}`, '');
  }
  return lines.join('\n');
}

function renderCsv(packet) {
  const rows = [['priority', 'tokenId', 'name', 'decision', 'verb', 'safeCommand', 'sourcePath']];
  for (const t of packet.tasks) rows.push([t.priority, t.tokenId, t.name, t.decision, t.verb, t.safeCommand, t.sourcePath || '']);
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderCommands(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Local-only safe recipient action queue. Review before running.', '# No network, signing, funding, bonding, posting, deployment, transfer, claim, swap, or broadcast is performed by this script.', ''];
  for (const t of packet.tasks) lines.push(`printf '%s\\n' ${JSON.stringify(`${t.priority} ${t.verb} for Normie #${t.tokenId}`)}`, t.safeCommand, '');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient action queue</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e4dc;margin:2rem;line-height:1.45}.task{border:1px solid #3a3731;padding:1rem;margin:1rem 0;background:#181612}.P0{border-left:4px solid #b45d5d}.P1{border-left:4px solid #c7a85a}.P2{border-left:4px solid #6e849f}code{color:#d9c28f;white-space:pre-wrap}</style></head><body><h1>Normies recipient action queue</h1><p>${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)} | ${esc(packet.recipient)}</p><p>${packet.summary.tasks} tasks, P0 ${packet.summary.p0}, P1 ${packet.summary.p1}, P2 ${packet.summary.p2}</p>${packet.tasks.map(t => `<section class="task ${esc(t.priority)}"><h2>${esc(t.priority)} ${esc(t.verb)}: ${esc(t.name)} #${esc(t.tokenId)}</h2><p><strong>${esc(t.decision)}</strong> ${esc(t.action)}</p><p>Evidence: ${esc(t.evidence)}</p><p><code>${esc(t.safeCommand)}</code></p></section>`).join('')}</body></html>\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { usage(); return 0; }
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const agents = selected.rows.map(normalizeAgent);
  const packet = buildActionQueue({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, status: opts.status, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify({ output: packet.outputs.json, summary: packet.summary, sha256: packet.sha256 }, null, 2));
  else console.log(`Wrote recipient action queue: ${packet.outputs.markdown}\nSummary: ${packet.summary.tasks} tasks across ${packet.summary.agents} agents, P0 ${packet.summary.p0}, P1 ${packet.summary.p1}, P2 ${packet.summary.p2}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(`ERROR: ${err.message}`); process.exit(1); });
}

#!/usr/bin/env node
/**
 * handoff-delta-brief.mjs - Offline recipient change brief for Normies handoffs.
 *
 * Builds a rerunnable change packet that compares the current local handoff artifact
 * set against the previous delta brief for the same selector. Owners can show a
 * recipient what changed since the last review without posting, signing, funding,
 * bonding, deploying, or broadcasting.
 *
 * Usage:
 *   node src/agent-tools/handoff-delta-brief.mjs --token 7593 --recipient builder
 *   node src/agent-tools/handoff-delta-brief.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/handoff-delta-brief.mjs --recent 5 --goal handoff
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-delta-briefs');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);

const TRACKED_ARTIFACTS = [
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', command: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', command: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { kind: 'acceptance-lab', dir: 'acceptance-labs', command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { kind: 'handoff-scorecard', dir: 'handoff-scorecards', command: t => `node src/agent-tools/handoff-scorecard.mjs --token ${t}` },
  { kind: 'handoff-audit', dir: 'handoff-audits', command: t => `node src/agent-tools/handoff-audit.mjs --token ${t}` },
  { kind: 'handoff-red-team', dir: 'handoff-red-teams', command: t => `node src/agent-tools/handoff-red-team.mjs --token ${t}` },
  { kind: 'handoff-decision-digest', dir: 'handoff-decision-digests', command: t => `node src/agent-tools/handoff-decision-digest.mjs --token ${t}` },
  { kind: 'recipient-update-room', dir: 'recipient-update-rooms', command: t => `node src/agent-tools/recipient-update-room.mjs --token ${t}` },
  { kind: 'owner-qa-room', dir: 'owner-qa-rooms', command: t => `node src/agent-tools/owner-qa-room.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
  { kind: 'progress-ledger', dir: 'progress-ledgers', command: t => `node src/agent-tools/progress-ledger.mjs --token ${t}` },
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
  console.log(`Usage:\n  node src/agent-tools/handoff-delta-brief.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/handoff-delta-brief.mjs --tokens <id,id,...> [--goal service]\n  node src/agent-tools/handoff-delta-brief.mjs --recent <N> [--recipient builder]\n\nWrites a local recipient change brief: added, changed, removed, and stable handoff artifacts since the prior delta brief. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 110) || 'handoff-delta'; }
function isoDate(date) { return date.toISOString().slice(0, 10); }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function latestCensusRows() { const snap = latestJson(CENSUS_DIR); const rows = snap?.agents || snap?.tokens || snap?.results || []; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
function loadCards() { const cards = new Map(); for (const file of safeList(CARDS_DIR).filter(f => f.endsWith('.json'))) { const card = readJson(path.join(CARDS_DIR, file), null); const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, '')); if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {}); } return cards; }
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row, card = {}) { return { tokenId: String(row.tokenId ?? card.tokenId), name: String(card.name || row.name || `Normie #${row.tokenId}`), type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'), agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'), operator: String(row.registeredBy || card.registeredBy || 'unknown'), tagline: String(card.tagline || row.tagline || '').slice(0, 180) }; }

function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of safeList(cur)) {
      const full = path.join(cur, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) stack.push(full);
      else if (st.isFile()) out.push(full);
    }
  }
  return out.sort();
}

function directoryDigest(dir) {
  const files = walkFiles(dir);
  const parts = files.map(file => `${path.relative(dir, file)}:${hashFile(file)}`);
  return { fileCount: files.length, digest: hashText(parts.join('\n')), files: parts.slice(0, 24) };
}

export function scanCurrentArtifacts(tokenId, dataDir = DATA_DIR) {
  return TRACKED_ARTIFACTS.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const matches = safeList(base).filter(name => name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.includes(String(tokenId)))).sort();
    const latest = matches.at(-1);
    if (!latest) return { kind: spec.kind, status: 'MISSING', path: null, digest: null, fileCount: 0, command: spec.command(tokenId) };
    const full = path.join(base, latest);
    const st = fs.statSync(full);
    const dig = directoryDigest(full);
    return { kind: spec.kind, status: 'PRESENT', path: full, digest: dig.digest, fileCount: dig.fileCount, mtime: st.mtime.toISOString(), files: dig.files, command: spec.command(tokenId) };
  });
}

function previousBrief(selector, goal, recipient, outDir = DEFAULT_OUT) {
  const needle = `${slug(selector)}-${goal}-${recipient}-delta-brief`;
  const dirs = safeList(outDir).filter(name => name.includes(needle)).sort();
  for (const name of dirs.reverse()) {
    const file = path.join(outDir, name, 'handoff-delta-brief.json');
    const payload = readJson(file, null);
    if (payload?.current) return payload;
  }
  return null;
}

export function diffArtifacts(current, previousTokenState = []) {
  const prev = new Map(previousTokenState.map(a => [a.kind, a]));
  const cur = new Map(current.map(a => [a.kind, a]));
  const allKinds = [...new Set([...prev.keys(), ...cur.keys()])].sort();
  return allKinds.map(kind => {
    const a = cur.get(kind) || { kind, status: 'MISSING', digest: null, fileCount: 0 };
    const b = prev.get(kind) || { status: 'MISSING', digest: null, fileCount: 0 };
    const delta = !prev.has(kind) && a.status === 'PRESENT' ? 'ADDED'
      : b.status === 'PRESENT' && a.status !== 'PRESENT' ? 'REMOVED'
      : a.status === 'PRESENT' && b.status === 'PRESENT' && a.digest !== b.digest ? 'CHANGED'
      : a.status === 'PRESENT' && b.status === 'PRESENT' ? 'STABLE'
      : 'MISSING';
    return { ...a, previousStatus: b.status, previousDigest: b.digest, delta };
  });
}

function statusFromDeltas(deltas) {
  const changed = deltas.filter(d => ['ADDED', 'CHANGED', 'REMOVED'].includes(d.delta));
  if (!changed.length) return 'NO_CHANGE';
  if (deltas.some(d => d.delta === 'REMOVED')) return 'REVIEW';
  return 'UPDATED';
}

function updateCopy(agent, status, changed, opts) {
  if (status === 'NO_CHANGE') return `${agent.name} #${agent.tokenId} has no local ${opts.goal} handoff packet changes since the previous delta brief. Recipient can review the stable evidence set before any live action.`;
  const kinds = changed.map(d => d.kind).slice(0, 4).join(', ');
  if (status === 'REVIEW') return `${agent.name} #${agent.tokenId} has ${opts.goal} changes for ${opts.recipient}, including removed or missing local evidence: ${kinds}. Review the repair queue before any handoff, post, wallet action, funding, bond, deployment, or broadcast.`;
  return `${agent.name} #${agent.tokenId} has new or changed ${opts.goal} evidence for ${opts.recipient}: ${kinds}. Send this delta brief with the current packet hashes, then require explicit recipient ACCEPT, REVIEW, or REFUSE.`;
}

export function buildDeltaBrief({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-delta-brief`);
  const prev = previousBrief(selector, goal, recipient, outDir);
  const opts = { goal, recipient };
  const previousByToken = new Map((prev?.current || []).map(p => [String(p.tokenId), p.artifacts]));
  const current = agents.map(agent => {
    const artifacts = scanCurrentArtifacts(agent.tokenId, dataDir);
    const deltas = diffArtifacts(artifacts, previousByToken.get(String(agent.tokenId)) || []);
    const changed = deltas.filter(d => ['ADDED', 'CHANGED', 'REMOVED'].includes(d.delta));
    const status = statusFromDeltas(deltas);
    const repairQueue = deltas.filter(d => d.delta === 'REMOVED' || d.status === 'MISSING').map(d => ({ tokenId: agent.tokenId, delta: d.delta, artifact: d.kind, command: d.command, note: `${d.kind} is ${d.delta === 'REMOVED' ? 'removed since previous brief' : 'missing from current local packets'}` }));
    return { tokenId: agent.tokenId, agent, status, changedCount: changed.length, artifacts: deltas, recipientUpdate: updateCopy(agent, status, changed, opts), repairQueue };
  });
  const summary = { agentCount: agents.length, updatedAgents: current.filter(p => p.status === 'UPDATED').length, reviewAgents: current.filter(p => p.status === 'REVIEW').length, unchangedAgents: current.filter(p => p.status === 'NO_CHANGE').length, changedArtifacts: current.reduce((n, p) => n + p.changedCount, 0), previousBrief: prev?.outputs?.json || null };
  const packet = { kind: 'normies-handoff-delta-brief', createdAt: now.toISOString(), selector, goal, recipient, summary, current };
  packet.receiptHash = hashText(JSON.stringify({ kind: packet.kind, selector, goal, recipient, summary, current: current.map(p => ({ tokenId: p.tokenId, status: p.status, changed: p.changedCount, digests: p.artifacts.map(a => [a.kind, a.status, a.digest, a.delta]) })) }));
  packet.outputs = { json: path.join(dir, 'handoff-delta-brief.json'), markdown: path.join(dir, 'handoff-delta-brief.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'delta-artifacts.csv'), update: path.join(dir, 'recipient-delta-update.txt'), commands: path.join(dir, 'safe-delta-commands.sh') };
  write(packet.outputs.json, JSON.stringify(packet, null, 2) + '\n');
  write(packet.outputs.markdown, renderMarkdown(packet));
  write(packet.outputs.html, renderHtml(packet));
  write(packet.outputs.csv, renderCsv(packet));
  write(packet.outputs.update, renderUpdate(packet));
  write(packet.outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Handoff delta brief', '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Previous brief: ${packet.summary.previousBrief || 'none, baseline created'}`, '', `Summary: ${packet.summary.updatedAgents} UPDATED, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.unchangedAgents} NO_CHANGE. Changed artifacts: ${packet.summary.changedArtifacts}.`, ''];
  for (const p of packet.current) {
    lines.push(`## ${p.agent.name} (#${p.tokenId})`, '', `Delta status: ${p.status}`, `Changed artifacts: ${p.changedCount}`, '', '### Recipient update draft', '', p.recipientUpdate, '', '### Artifact deltas');
    for (const a of p.artifacts) lines.push(`- ${a.delta}: ${a.kind} | current ${a.status}${a.digest ? ` | sha256 ${a.digest.slice(0, 16)}` : ''}${a.fileCount ? ` | files ${a.fileCount}` : ''}${a.path ? ` | ${a.path}` : ''}`);
    lines.push('', '### Repair queue');
    if (!p.repairQueue.length) lines.push('- No missing current artifacts in the tracked set.');
    for (const r of p.repairQueue) lines.push(`- ${r.artifact}: ${r.command}`);
    lines.push('');
  }
  lines.push('Safety boundary: this delta brief is local-only. It does not post, sign, fund, bond, deploy, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff delta brief</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e3d5;margin:32px;line-height:1.45}.card{border:1px solid #3a3428;padding:16px;margin:16px 0;background:#181611}.pill{display:inline-block;padding:2px 8px;border:1px solid #6b604d;border-radius:999px}code{color:#d8c08a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #3a3428;padding:6px;text-align:left}</style></head><body><h1>Handoff delta brief</h1><p><span class="pill">${esc(packet.summary.updatedAgents)} UPDATED</span> <span class="pill">${esc(packet.summary.reviewAgents)} REVIEW</span> <span class="pill">${esc(packet.summary.unchangedAgents)} NO_CHANGE</span></p><p>Receipt <code>${esc(packet.receiptHash)}</code></p>${packet.current.map(p => `<section class="card"><h2>${esc(p.agent.name)} (#${esc(p.tokenId)})</h2><p>Status: <strong>${esc(p.status)}</strong></p><p>${esc(p.recipientUpdate)}</p><table><tr><th>Delta</th><th>Artifact</th><th>Digest</th><th>Path</th></tr>${p.artifacts.map(a => `<tr><td>${esc(a.delta)}</td><td>${esc(a.kind)}</td><td>${esc(a.digest ? a.digest.slice(0, 16) : '')}</td><td>${esc(a.path || '')}</td></tr>`).join('')}</table></section>`).join('')}<p>Local-only. No signing, broadcasts, funding, bonding, deployment, or public posts.</p></body></html>\n`;
}

function renderCsv(packet) { const rows = ['tokenId,status,delta,artifact,currentDigest,previousDigest,fileCount,path']; for (const p of packet.current) for (const a of p.artifacts) rows.push([p.tokenId, p.status, a.delta, a.kind, a.digest || '', a.previousDigest || '', a.fileCount || 0, a.path || ''].map(csv).join(',')); return rows.join('\n') + '\n'; }
function renderUpdate(packet) { return packet.current.map(p => p.recipientUpdate).join('\n\n') + '\n'; }
function renderCommands(packet) { const commands = [...new Set(packet.current.flatMap(p => p.repairQueue.map(r => r.command)).filter(Boolean))]; return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || cd .', '# Review before running. Local-only commands generated by handoff-delta-brief.mjs.', ...(commands.length ? commands.map(c => `echo ${JSON.stringify(c)}`) : ['echo "No missing tracked artifacts. Review handoff-delta-brief.md."']), ''].join('\n'); }

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const packet = buildDeltaBrief({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, receiptHash: packet.receiptHash, summary: packet.summary, outputs: packet.outputs }, null, 2));
    else console.log(`Wrote handoff delta brief: ${packet.outputs.markdown}\nReceipt hash: ${packet.receiptHash}\nStatus: ${packet.summary.updatedAgents} UPDATED, ${packet.summary.reviewAgents} REVIEW, ${packet.summary.unchangedAgents} NO_CHANGE`);
  } catch (err) {
    console.error(`handoff-delta-brief: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

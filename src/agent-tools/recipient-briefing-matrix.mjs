#!/usr/bin/env node
/**
 * recipient-briefing-matrix.mjs - Offline recipient briefing matrix for Normies handoffs.
 *
 * Compares local handoff, acceptance, meeting, update, and evidence packets across
 * one or more Normies and produces a recipient-ready matrix: what can be briefed,
 * what needs repair, which local packet proves it, and the exact safe command to
 * run next. It never uses RPC, signing, wallet files, live posting, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/recipient-briefing-matrix.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-briefing-matrix.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/recipient-briefing-matrix.mjs --recent 5 --recipient owner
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
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-briefing-matrices');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);

const BRIEFING_LANES = [
  { lane: 'scope-contract', kind: 'handoff-contract', dir: 'handoff-contracts', file: 'handoff-contract.json', command: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { lane: 'delivery-room', kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', file: 'handoff-delivery-room.json', command: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { lane: 'acceptance-lab', kind: 'acceptance-lab', dir: 'acceptance-labs', file: 'acceptance-lab.json', command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { lane: 'decision-digest', kind: 'handoff-decision-digest', dir: 'handoff-decision-digests', file: 'handoff-decision-digest.json', command: t => `node src/agent-tools/handoff-decision-digest.mjs --token ${t}` },
  { lane: 'meeting-pack', kind: 'handoff-meeting-pack', dir: 'handoff-meeting-packs', file: 'handoff-meeting-pack.json', command: t => `node src/agent-tools/handoff-meeting-pack.mjs --token ${t}` },
  { lane: 'recipient-update', kind: 'recipient-update-room', dir: 'recipient-update-rooms', file: 'recipient-update-room.json', command: t => `node src/agent-tools/recipient-update-room.mjs --token ${t}` },
  { lane: 'evidence-locker', kind: 'evidence-locker', dir: 'evidence-lockers', file: 'evidence-locker.json', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { lane: 'delta-brief', kind: 'handoff-delta-brief', dir: 'handoff-delta-briefs', file: 'handoff-delta-brief.json', command: t => `node src/agent-tools/handoff-delta-brief.mjs --token ${t}` },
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
  console.log(`Usage:\n  node src/agent-tools/recipient-briefing-matrix.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/recipient-briefing-matrix.mjs --tokens <id,id,...> [--goal service]\n  node src/agent-tools/recipient-briefing-matrix.mjs --recent <N> [--recipient builder]\n\nWrites a local recipient briefing matrix: packet coverage, evidence hashes, repair commands, meeting agenda, and safe briefing copy. No network, no signing, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 110) || 'recipient-briefing-matrix'; }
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
  return { fileCount: files.length, digest: hashText(parts.join('\n')), files: parts.slice(0, 16) };
}

function candidateMatchesToken(name, tokenId) {
  return name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(String(tokenId)));
}

export function scanBriefingLanes(tokenId, dataDir = DATA_DIR) {
  return BRIEFING_LANES.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const matches = safeList(base).filter(name => candidateMatchesToken(name, tokenId)).sort();
    const latest = matches.at(-1);
    if (!latest) return { ...spec, status: 'MISSING', path: null, digest: null, fileCount: 0, decision: 'REPAIR', nextCommand: spec.command(tokenId) };
    const full = path.join(base, latest);
    const payload = readJson(path.join(full, spec.file), null);
    const dig = directoryDigest(full);
    const text = JSON.stringify(payload || {}).toLowerCase();
    const hasBlock = /\b(block|refuse|unsafe|missing|stale|review)\b/.test(text);
    const decision = hasBlock ? 'REVIEW' : 'READY';
    return { ...spec, status: 'PRESENT', path: full, digest: dig.digest, fileCount: dig.fileCount, decision, nextCommand: decision === 'READY' ? `open ${JSON.stringify(path.join(full, 'index.html'))}` : spec.command(tokenId), sampleFiles: dig.files };
  });
}

function overallDecision(lanes) {
  const present = lanes.filter(l => l.status === 'PRESENT').length;
  if (present === 0) return 'BLOCK';
  if (present < Math.ceil(BRIEFING_LANES.length / 2)) return 'REVIEW';
  if (lanes.some(l => l.decision === 'REVIEW')) return 'REVIEW';
  return 'READY';
}

function briefingCopy(agent, goal, recipient, decision, lanes) {
  const present = lanes.filter(l => l.status === 'PRESENT').length;
  if (decision === 'READY') return `${agent.name} #${agent.tokenId} has ${present} local ${goal} briefing packets ready for ${recipient}. Review the matrix, then share only the local packet paths and require explicit recipient ACCEPT before any live action.`;
  if (decision === 'BLOCK') return `${agent.name} #${agent.tokenId} has no local ${goal} briefing packets for ${recipient}. Build the missing packets before any handoff, post, wallet action, funding, bond, deployment, or broadcast.`;
  const missing = lanes.filter(l => l.status !== 'PRESENT').map(l => l.kind).slice(0, 3).join(', ');
  return `${agent.name} #${agent.tokenId} needs ${goal} briefing review for ${recipient}. Present packets exist, but repair or refresh ${missing || 'review-marked packets'} before any live action.`;
}

export function buildRecipientBriefingMatrix({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-briefing-matrix`);
  const rows = agents.map(agent => {
    const lanes = scanBriefingLanes(agent.tokenId, dataDir);
    const decision = overallDecision(lanes);
    const missing = lanes.filter(l => l.status !== 'PRESENT');
    const review = lanes.filter(l => l.decision === 'REVIEW');
    return { tokenId: agent.tokenId, agent, decision, presentPackets: lanes.length - missing.length, totalPackets: lanes.length, missingCount: missing.length, reviewCount: review.length, briefingCopy: briefingCopy(agent, goal, recipient, decision, lanes), lanes };
  });
  const summary = { agentCount: agents.length, ready: rows.filter(r => r.decision === 'READY').length, review: rows.filter(r => r.decision === 'REVIEW').length, block: rows.filter(r => r.decision === 'BLOCK').length, missingPackets: rows.reduce((n, r) => n + r.missingCount, 0), reviewPackets: rows.reduce((n, r) => n + r.reviewCount, 0) };
  const packet = { kind: 'normies-recipient-briefing-matrix', createdAt: now.toISOString(), selector, goal, recipient, summary, rows };
  packet.receiptHash = hashText(JSON.stringify({ kind: packet.kind, selector, goal, recipient, summary, rows: rows.map(r => ({ tokenId: r.tokenId, decision: r.decision, lanes: r.lanes.map(l => [l.kind, l.status, l.decision, l.digest]) })) }));
  packet.outputs = { json: path.join(dir, 'recipient-briefing-matrix.json'), markdown: path.join(dir, 'recipient-briefing-matrix.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'briefing-matrix.csv'), agenda: path.join(dir, 'recipient-agenda.md'), commands: path.join(dir, 'safe-briefing-commands.sh') };
  write(packet.outputs.json, JSON.stringify(packet, null, 2) + '\n');
  write(packet.outputs.markdown, renderMarkdown(packet));
  write(packet.outputs.html, renderHtml(packet));
  write(packet.outputs.csv, renderCsv(packet));
  write(packet.outputs.agenda, renderAgenda(packet));
  write(packet.outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Recipient briefing matrix', '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, '', `Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK. Missing packets: ${packet.summary.missingPackets}. Review packets: ${packet.summary.reviewPackets}.`, ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.agent.name} (#${row.tokenId})`, '', `Decision: ${row.decision}`, `Coverage: ${row.presentPackets}/${row.totalPackets}`, '', row.briefingCopy, '', '| Lane | Packet | Status | Decision | Receipt | Next safe command |', '|---|---|---|---|---|---|');
    for (const lane of row.lanes) lines.push(`| ${lane.lane} | ${lane.kind} | ${lane.status} | ${lane.decision} | ${lane.digest ? lane.digest.slice(0, 16) : ''} | ${lane.nextCommand.replace(/\|/g, '/')} |`);
    lines.push('');
  }
  lines.push('Safety boundary: this matrix is local-only. It does not post, sign, fund, bond, deploy, use private keys, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient briefing matrix</title><style>body{font-family:ui-sans-serif,system-ui;background:#10100e;color:#eee7d8;margin:32px;line-height:1.45}.card{border:1px solid #3b3326;background:#17140f;padding:16px;margin:16px 0}.pill{display:inline-block;border:1px solid #75674d;border-radius:999px;padding:2px 8px;margin-right:6px}.READY{color:#9bd18b}.REVIEW{color:#e3c26f}.BLOCK{color:#e28b7d}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #3b3326;padding:6px;text-align:left}code{color:#d5bc80}</style></head><body><h1>Recipient briefing matrix</h1><p><span class="pill READY">${esc(packet.summary.ready)} READY</span><span class="pill REVIEW">${esc(packet.summary.review)} REVIEW</span><span class="pill BLOCK">${esc(packet.summary.block)} BLOCK</span></p><p>Receipt <code>${esc(packet.receiptHash)}</code></p>${packet.rows.map(row => `<section class="card"><h2>${esc(row.agent.name)} (#${esc(row.tokenId)})</h2><p class="${esc(row.decision)}">Decision: <strong>${esc(row.decision)}</strong> | Coverage ${esc(row.presentPackets)}/${esc(row.totalPackets)}</p><p>${esc(row.briefingCopy)}</p><table><tr><th>Lane</th><th>Packet</th><th>Status</th><th>Decision</th><th>Digest</th><th>Path</th></tr>${row.lanes.map(l => `<tr><td>${esc(l.lane)}</td><td>${esc(l.kind)}</td><td>${esc(l.status)}</td><td>${esc(l.decision)}</td><td>${esc(l.digest ? l.digest.slice(0, 16) : '')}</td><td>${esc(l.path || '')}</td></tr>`).join('')}</table></section>`).join('')}<p>Local-only. No signing, broadcasts, funding, bonding, deployment, or public posts.</p></body></html>\n`;
}

function renderCsv(packet) {
  const rows = ['tokenId,agent,decision,lane,packet,status,laneDecision,digest,fileCount,path,nextCommand'];
  for (const row of packet.rows) for (const lane of row.lanes) rows.push([row.tokenId, row.agent.name, row.decision, lane.lane, lane.kind, lane.status, lane.decision, lane.digest || '', lane.fileCount || 0, lane.path || '', lane.nextCommand].map(csv).join(','));
  return rows.join('\n') + '\n';
}

function renderAgenda(packet) {
  const lines = ['# Recipient agenda', '', `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Receipt: ${packet.receiptHash}`, ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.agent.name} #${row.tokenId}`, '', `Decision: ${row.decision}`, '', '1. Open the strongest present packet in the matrix.', '2. Read the evidence hash and safety boundary aloud.', '3. Ask recipient to choose ACCEPT, REVIEW, or REFUSE.', '4. If REVIEW or BLOCK, run only the generated local safe commands.', '', 'Briefing copy:', '', row.briefingCopy, '');
  }
  return lines.join('\n') + '\n';
}

function renderCommands(packet) {
  const commands = [...new Set(packet.rows.flatMap(row => row.lanes.filter(l => l.status !== 'PRESENT' || l.decision === 'REVIEW').map(l => l.nextCommand)).filter(Boolean))];
  return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || cd .', '# Review before running. Local-only commands generated by recipient-briefing-matrix.mjs.', ...(commands.length ? commands.map(c => `echo ${JSON.stringify(c)}`) : ['echo "All tracked briefing packets are present. Review recipient-briefing-matrix.md."']), ''].join('\n');
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const packet = buildRecipientBriefingMatrix({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, receiptHash: packet.receiptHash, summary: packet.summary, outputs: packet.outputs }, null, 2));
    else console.log(`Wrote recipient briefing matrix: ${packet.outputs.markdown}\nReceipt hash: ${packet.receiptHash}\nStatus: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK`);
  } catch (err) {
    console.error(`recipient-briefing-matrix: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

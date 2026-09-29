#!/usr/bin/env node
/**
 * recipient-war-room.mjs - Offline recipient war room for Normies handoffs.
 *
 * Builds a single review room from the latest local recipient-facing packets:
 * delivery rooms, decision digests, briefing matrices, delta briefs, update rooms,
 * scorecards, acceptance labs, and evidence lockers. The output gives a recipient
 * or operator a run-of-show, evidence index, objections, next local commands, and
 * safe public/update copy before any post, wallet action, funding, bond, deploy,
 * signing, or broadcast.
 *
 * Usage:
 *   node src/agent-tools/recipient-war-room.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-war-room.mjs --tokens 7593,294 --goal handoff --json
 *   node src/agent-tools/recipient-war-room.mjs --recent 3 --mode acceptance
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
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-war-rooms');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);
const MODES = new Set(['handoff', 'acceptance', 'briefing', 'repair']);

const SOURCE_PACKETS = [
  { key: 'delivery-room', dir: 'handoff-delivery-rooms', json: 'handoff-delivery-room.json', command: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { key: 'decision-digest', dir: 'handoff-decision-digests', json: 'handoff-decision-digest.json', command: t => `node src/agent-tools/handoff-decision-digest.mjs --token ${t}` },
  { key: 'briefing-matrix', dir: 'recipient-briefing-matrices', json: 'recipient-briefing-matrix.json', command: t => `node src/agent-tools/recipient-briefing-matrix.mjs --token ${t}` },
  { key: 'delta-brief', dir: 'handoff-delta-briefs', json: 'handoff-delta-brief.json', command: t => `node src/agent-tools/handoff-delta-brief.mjs --token ${t}` },
  { key: 'recipient-update', dir: 'recipient-update-rooms', json: 'recipient-update-room.json', command: t => `node src/agent-tools/recipient-update-room.mjs --token ${t}` },
  { key: 'scorecard', dir: 'handoff-scorecards', json: 'handoff-scorecard.json', command: t => `node src/agent-tools/handoff-scorecard.mjs --token ${t}` },
  { key: 'acceptance-lab', dir: 'acceptance-labs', json: 'acceptance-lab.json', command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { key: 'evidence-locker', dir: 'evidence-lockers', json: 'evidence-locker.json', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { key: 'meeting-pack', dir: 'handoff-meeting-packs', json: 'handoff-meeting-pack.json', command: t => `node src/agent-tools/handoff-meeting-pack.mjs --token ${t}` },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', mode: 'handoff', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--mode') opts.mode = normalizeChoice(requireValue(argv, ++i, a), MODES, '--mode');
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
  console.log(`Usage:\n  node src/agent-tools/recipient-war-room.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--mode handoff|acceptance|briefing|repair] [--out <dir>] [--json]\n  node src/agent-tools/recipient-war-room.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/recipient-war-room.mjs --recent <N> [--mode briefing]\n\nWrites a local recipient war room: run-of-show, evidence index, objection queue, safe commands, update draft, JSON receipt, CSV, and HTML review room. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'recipient-war-room'; }
function isoDate(date) { return date.toISOString().slice(0, 10); }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }

function latestCensusRows() {
  const snap = latestJson(CENSUS_DIR);
  const rows = snap?.agents || snap?.tokens || snap?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}

function loadCards() {
  const cards = new Map();
  for (const file of safeList(CARDS_DIR).filter(f => f.endsWith('.json'))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
  }
  return cards;
}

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
  return { fileCount: files.length, digest: hashText(parts.join('\n')), files: parts.slice(0, 20) };
}

function candidateMatchesToken(name, tokenId) {
  return name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(String(tokenId)));
}

function packetDecision(payload, digest) {
  if (!payload) return 'MISSING';
  const text = JSON.stringify(payload).toLowerCase();
  const explicitDecisionBlock = /"(?:decision|status|finding|verdict)"\s*:\s*"[^"]*\b(block|refuse)\b/.test(text);
  const hardSecretHazard = /\b(private key|seed phrase|wallet\.env|net_private_key|local signer)\b/.test(text);
  if (explicitDecisionBlock || hardSecretHazard) return 'BLOCK';
  if (/\b(review|missing|stale|repair|question|gap)\b/.test(text)) return 'REVIEW';
  return digest.fileCount > 0 ? 'READY' : 'REVIEW';
}

export function scanRecipientPackets(tokenId, dataDir = DATA_DIR) {
  return SOURCE_PACKETS.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const matches = safeList(base).filter(name => candidateMatchesToken(name, tokenId)).sort();
    const latest = matches.at(-1);
    if (!latest) return { ...spec, status: 'MISSING', decision: 'REPAIR', path: null, digest: null, fileCount: 0, nextCommand: spec.command(tokenId), evidence: [] };
    const full = path.join(base, latest);
    const digest = directoryDigest(full);
    const payload = readJson(path.join(full, spec.json), null);
    const decision = packetDecision(payload, digest);
    return { ...spec, status: 'PRESENT', decision, path: full, digest: digest.digest, fileCount: digest.fileCount, nextCommand: decision === 'READY' ? `open ${JSON.stringify(path.join(full, 'index.html'))}` : spec.command(tokenId), evidence: digest.files };
  });
}

function overallDecision(packets) {
  const present = packets.filter(p => p.status === 'PRESENT').length;
  if (packets.some(p => p.decision === 'BLOCK')) return 'BLOCK';
  if (present < Math.ceil(SOURCE_PACKETS.length / 2)) return 'REVIEW';
  if (packets.some(p => p.decision === 'REVIEW' || p.decision === 'REPAIR')) return 'REVIEW';
  return 'READY';
}

function modeVerb(mode) {
  return ({ handoff: 'handoff', acceptance: 'acceptance decision', briefing: 'recipient briefing', repair: 'repair pass' })[mode] || 'handoff';
}

function buildObjections(row) {
  const objections = [];
  if (row.missingCount) objections.push(`Missing ${row.missingCount} source packet(s). Run the safe commands before recipient approval.`);
  if (row.reviewCount) objections.push(`${row.reviewCount} packet(s) contain review-shaped language. Read them before sharing any public copy.`);
  if (row.blockCount) objections.push(`${row.blockCount} packet(s) contain block-shaped language. Stop before live action.`);
  if (!objections.length) objections.push('No local packet blocker found. Recipient still must explicitly accept scope before any live action.');
  return objections;
}

function runOfShow(agent, row, mode) {
  return [
    `Open with ${agent.name} #${agent.tokenId} and the ${modeVerb(mode)} goal.`,
    `State the decision: ${row.decision}.`,
    `Show packet coverage: ${row.presentPackets}/${row.totalPackets}.`,
    'Read one evidence digest and one safety boundary aloud.',
    row.decision === 'READY' ? 'Ask the recipient for explicit ACCEPT, REVIEW, or REFUSE.' : 'Run only the local repair commands before asking for acceptance.',
    'Do not post, sign, fund, bond, deploy, or broadcast from this war room.',
  ];
}

export function buildRecipientWarRoom({ agents, selector, goal, recipient, mode, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-${mode}-war-room`);
  const rows = agents.map(agent => {
    const packets = scanRecipientPackets(agent.tokenId, dataDir);
    const decision = overallDecision(packets);
    const missingCount = packets.filter(p => p.status !== 'PRESENT').length;
    const reviewCount = packets.filter(p => p.decision === 'REVIEW' || p.decision === 'REPAIR').length;
    const blockCount = packets.filter(p => p.decision === 'BLOCK').length;
    const presentPackets = packets.length - missingCount;
    const row = { tokenId: agent.tokenId, agent, decision, presentPackets, totalPackets: packets.length, missingCount, reviewCount, blockCount, packets };
    row.objections = buildObjections(row);
    row.runOfShow = runOfShow(agent, row, mode);
    row.safeUpdateDraft = `${agent.name} #${agent.tokenId} has a ${decision} local ${goal} war-room packet for ${recipient}. Coverage is ${presentPackets}/${packets.length}. Review the evidence paths and require explicit recipient acceptance before any live action.`;
    return row;
  });
  const summary = { agentCount: agents.length, ready: rows.filter(r => r.decision === 'READY').length, review: rows.filter(r => r.decision === 'REVIEW').length, block: rows.filter(r => r.decision === 'BLOCK').length, missingPackets: rows.reduce((n, r) => n + r.missingCount, 0), reviewPackets: rows.reduce((n, r) => n + r.reviewCount, 0), blockPackets: rows.reduce((n, r) => n + r.blockCount, 0) };
  const packet = { kind: 'normies-recipient-war-room', createdAt: now.toISOString(), selector, goal, recipient, mode, summary, rows };
  packet.receiptHash = hashText(JSON.stringify({ kind: packet.kind, selector, goal, recipient, mode, summary, rows: rows.map(r => ({ tokenId: r.tokenId, decision: r.decision, packets: r.packets.map(p => [p.key, p.status, p.decision, p.digest]) })) }));
  packet.outputs = { json: path.join(dir, 'recipient-war-room.json'), markdown: path.join(dir, 'recipient-war-room.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'war-room-evidence.csv'), update: path.join(dir, 'recipient-update-draft.txt'), commands: path.join(dir, 'safe-war-room-commands.sh') };
  write(packet.outputs.json, JSON.stringify(packet, null, 2) + '\n');
  write(packet.outputs.markdown, renderMarkdown(packet));
  write(packet.outputs.html, renderHtml(packet));
  write(packet.outputs.csv, renderCsv(packet));
  write(packet.outputs.update, renderUpdate(packet));
  write(packet.outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Recipient war room', '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Mode: ${packet.mode}`, '', `Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK. Missing packets: ${packet.summary.missingPackets}. Review packets: ${packet.summary.reviewPackets}. Block packets: ${packet.summary.blockPackets}.`, ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.agent.name} (#${row.tokenId})`, '', `Decision: ${row.decision}`, `Coverage: ${row.presentPackets}/${row.totalPackets}`, '', '### Run of show', '');
    row.runOfShow.forEach((item, idx) => lines.push(`${idx + 1}. ${item}`));
    lines.push('', '### Objections to resolve', '');
    row.objections.forEach(item => lines.push(`- ${item}`));
    lines.push('', '### Evidence packets', '', '| Packet | Status | Decision | Receipt | Files | Next safe command |', '|---|---|---|---|---:|---|');
    for (const p of row.packets) lines.push(`| ${p.key} | ${p.status} | ${p.decision} | ${p.digest ? p.digest.slice(0, 16) : ''} | ${p.fileCount || 0} | ${p.nextCommand.replace(/\|/g, '/')} |`);
    lines.push('', 'Safe update draft:', '', row.safeUpdateDraft, '');
  }
  lines.push('Safety boundary: this war room is local-only. It does not post, sign, fund, bond, deploy, use private keys, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient war room</title><style>body{font-family:ui-sans-serif,system-ui;background:#0f0f0d;color:#eee7d8;margin:32px;line-height:1.45}.card{border:1px solid #3b3326;background:#17140f;padding:16px;margin:16px 0}.pill{display:inline-block;border:1px solid #75674d;border-radius:999px;padding:2px 8px;margin-right:6px}.READY{color:#9bd18b}.REVIEW{color:#e3c26f}.BLOCK{color:#e28b7d}.REPAIR{color:#d0a766}.MISSING{color:#9e9282}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #3b3326;padding:6px;text-align:left}code{color:#d5bc80}li{margin:4px 0}</style></head><body><h1>Recipient war room</h1><p><span class="pill READY">${esc(packet.summary.ready)} READY</span><span class="pill REVIEW">${esc(packet.summary.review)} REVIEW</span><span class="pill BLOCK">${esc(packet.summary.block)} BLOCK</span></p><p>Receipt <code>${esc(packet.receiptHash)}</code></p>${packet.rows.map(row => `<section class="card"><h2>${esc(row.agent.name)} (#${esc(row.tokenId)})</h2><p class="${esc(row.decision)}">Decision: <strong>${esc(row.decision)}</strong> | Coverage ${esc(row.presentPackets)}/${esc(row.totalPackets)}</p><h3>Run of show</h3><ol>${row.runOfShow.map(x => `<li>${esc(x)}</li>`).join('')}</ol><h3>Objections</h3><ul>${row.objections.map(x => `<li>${esc(x)}</li>`).join('')}</ul><table><tr><th>Packet</th><th>Status</th><th>Decision</th><th>Digest</th><th>Path</th></tr>${row.packets.map(p => `<tr><td>${esc(p.key)}</td><td class="${esc(p.status)}">${esc(p.status)}</td><td class="${esc(p.decision)}">${esc(p.decision)}</td><td>${esc(p.digest ? p.digest.slice(0, 16) : '')}</td><td>${esc(p.path || '')}</td></tr>`).join('')}</table><p>${esc(row.safeUpdateDraft)}</p></section>`).join('')}<p>Local-only. No signing, broadcasts, funding, bonding, deployment, or public posts.</p></body></html>\n`;
}

function renderCsv(packet) {
  const rows = ['tokenId,agent,decision,packet,status,packetDecision,digest,fileCount,path,nextCommand'];
  for (const row of packet.rows) for (const p of row.packets) rows.push([row.tokenId, row.agent.name, row.decision, p.key, p.status, p.decision, p.digest || '', p.fileCount || 0, p.path || '', p.nextCommand].map(csv).join(','));
  return rows.join('\n') + '\n';
}

function renderUpdate(packet) {
  const lines = ['Recipient update draft', '', `Receipt: ${packet.receiptHash}`, ''];
  for (const row of packet.rows) lines.push(row.safeUpdateDraft, '');
  lines.push('Do not treat this draft as permission to post, sign, fund, bond, deploy, or broadcast.');
  return lines.join('\n') + '\n';
}

function renderCommands(packet) {
  const commands = [...new Set(packet.rows.flatMap(row => row.packets.filter(p => p.status !== 'PRESENT' || p.decision !== 'READY').map(p => p.nextCommand)).filter(Boolean))];
  return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || cd .', '# Review before running. Local-only commands generated by recipient-war-room.mjs.', ...(commands.length ? commands.map(c => `echo ${JSON.stringify(c)}`) : ['echo "All tracked recipient packets are ready. Review recipient-war-room.md."']), ''].join('\n');
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const packet = buildRecipientWarRoom({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, mode: opts.mode, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, receiptHash: packet.receiptHash, summary: packet.summary, outputs: packet.outputs }, null, 2));
    else console.log(`Wrote recipient war room: ${packet.outputs.markdown}\nReceipt hash: ${packet.receiptHash}\nStatus: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK`);
  } catch (err) {
    console.error(`recipient-war-room: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

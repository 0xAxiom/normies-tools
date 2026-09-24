#!/usr/bin/env node
/**
 * handoff-delivery-room.mjs - Offline delivery room for Normies handoff bundles.
 *
 * Packages local Normies artifacts into a recipient-facing delivery room with a
 * cover memo, acceptance checklist, refusal protocol, file manifest, evidence
 * hashes, safe local commands, JSON receipt, CSV index, and HTML review page.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-delivery-room.mjs --token 7593 --recipient agent
 *   node src/agent-tools/handoff-delivery-room.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/handoff-delivery-room.mjs --recent 3 --recipient builder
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-delivery-rooms');
const MAX_TOKEN = 9999;
const MAX_FILES_PER_TOKEN = 60;
const RECIPIENTS = new Set(['agent', 'owner', 'builder', 'operator', 'collector']);
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);

const PACKET_DIRS = [
  { dir: 'agent-briefs', kind: 'agent brief', must: true },
  { dir: 'proof-packs', kind: 'proof pack', must: true },
  { dir: 'handoff-contracts', kind: 'handoff contract', must: true },
  { dir: 'acceptance-labs', kind: 'acceptance lab', must: false },
  { dir: 'evidence-lockers', kind: 'evidence locker', must: true },
  { dir: 'handoff-audits', kind: 'handoff audit', must: false },
  { dir: 'handoff-red-teams', kind: 'recipient red team', must: false },
  { dir: 'handoff-scorecards', kind: 'handoff scorecard', must: false },
  { dir: 'safe-command-centers', kind: 'safe command center', must: false },
  { dir: 'progress-ledgers', kind: 'progress ledger', must: false },
  { dir: 'share-cards', kind: 'share card', must: false },
  { dir: 'service-playbooks', kind: 'service playbook', must: false },
  { dir: 'launch-gates', kind: 'launch gate', must: false },
  { dir: 'owner-binders', kind: 'owner binder', must: false },
  { dir: 'operator-briefing-rooms', kind: 'operator briefing room', must: false },
  { dir: 'repair-plans', kind: 'repair plan', must: false },
];

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, note: 'Remove secret material before sharing.' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bbankr submit\b|\bexecute now\b)/i, note: 'Live execution must stay outside the delivery room.' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, note: 'Fund movement requires owner approval outside this packet.' },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, note: 'Public writes must stay drafts until separately approved.' },
];
const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, note: 'Replace sample values before sharing.' },
  { id: 'dash-gate', re: /[—–]/, note: 'Replace em/en dashes in public-facing text.' },
  { id: 'uncertain-claim', re: /\b(probably|assume|unverified|not sure|unknown owner|unknown operator)\b/i, note: 'Turn uncertainty into a recipient question.' },
];
const BOUNDARY_RE = /\b(no|never|do not|don't|without|blocked|forbidden|avoid|must not|outside|dry-run only|local-only|refuse|refused|requires approval)\b/i;

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-delivery-room.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient agent|owner|builder|operator|collector] [--out <dir>] [--json]
  node src/agent-tools/handoff-delivery-room.mjs --tokens <id,id,...> [--goal <goal>]
  node src/agent-tools/handoff-delivery-room.mjs --recent <N> [--limit N]

Creates a local recipient delivery room from existing Normies packets.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, recipient: 'agent', goal: 'handoff', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 400000) { try { const st = fs.statSync(file); if (st.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'delivery-room'; }
function todayStamp(now) { return now.toISOString().slice(0, 10); }
function isBoundaryLine(line) { return BOUNDARY_RE.test(line); }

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

function defaultListFiles() {
  const out = [];
  const stack = [DATA_DIR];
  while (stack.length) {
    const dir = stack.pop();
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') stack.push(full);
      } else if (entry.isFile()) {
        const rel = path.relative(ROOT, full);
        if (/\.(md|html|json|csv|txt|sh)$/i.test(rel)) out.push(rel);
      }
    }
  }
  return out.sort();
}
function tokenRegex(tokenId) { return new RegExp(`(?:token[-_ ]?|normie[-_ #]?|#)${String(tokenId)}(?:\\D|$)|(?:^|/)${String(tokenId)}(?:\\D|$)`, 'i'); }
function kindFor(rel) { const def = PACKET_DIRS.find(x => rel.startsWith(`data/${x.dir}/`)); return def ? def.kind : 'supporting file'; }
function scanSafety(text) {
  const findings = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const [idx, line] of lines.entries()) {
    for (const p of HARD_PATTERNS) if (p.re.test(line) && !isBoundaryLine(line)) findings.push({ severity: 'block', id: p.id, line: idx + 1, excerpt: line.trim().slice(0, 180), note: p.note });
    for (const p of WARN_PATTERNS) if (p.re.test(line) && !(p.id === 'placeholder' && isBoundaryLine(line))) findings.push({ severity: 'warn', id: p.id, line: idx + 1, excerpt: line.trim().slice(0, 180), note: p.note });
  }
  return findings;
}
function scoreFile(rel, tokenId, readFile, statFile) {
  const text = readFile(rel);
  const st = statFile(rel);
  return {
    tokenId,
    path: rel,
    kind: kindFor(rel),
    bytes: Buffer.byteLength(text),
    sha256: hash(text),
    mtime: st?.mtimeMs ? new Date(st.mtimeMs).toISOString() : null,
    findings: scanSafety(text),
  };
}
function selectManifestFiles(agent, files, readFile, statFile) {
  const re = tokenRegex(agent.tokenId);
  const matching = files.filter(f => f.startsWith('data/') && re.test(f));
  const scored = matching.map(rel => scoreFile(rel, agent.tokenId, readFile, statFile));
  scored.sort((a, b) => (b.mtime || '').localeCompare(a.mtime || '') || a.path.localeCompare(b.path));
  return scored.slice(0, MAX_FILES_PER_TOKEN);
}
function missingRequired(manifest) {
  const present = new Set(manifest.map(x => x.kind));
  return PACKET_DIRS.filter(x => x.must && !present.has(x.kind)).map(x => x.kind);
}
function statusFor(files, missing) {
  const blocks = files.flatMap(f => f.findings.filter(x => x.severity === 'block').map(x => ({ ...x, path: f.path })));
  if (blocks.length) return 'BLOCK';
  if (missing.length) return 'REVIEW';
  const warnings = files.flatMap(f => f.findings.filter(x => x.severity === 'warn'));
  return warnings.length ? 'REVIEW' : 'READY';
}
function recipientFrame(recipient) {
  const frames = {
    agent: 'A receiving agent can accept or refuse the bundle from receipts instead of chat memory.',
    owner: 'A Normie owner can see what is proven, missing, and still approval-gated.',
    builder: 'An agent builder can wire the packet into local workflows without touching wallets.',
    operator: 'An operator can route repair work and preserve the handoff boundary.',
    collector: 'A collector can preview safe public and private next steps before any market or wallet action.',
  };
  return frames[recipient];
}
function safeCommands(agent, missing, goal) {
  const t = agent.tokenId;
  const commands = [
    `node src/agent-tools/handoff-delivery-room.mjs --token ${t} --goal ${goal}`,
    `node src/agent-tools/artifact-index.mjs --token ${t}`,
  ];
  const repairMap = {
    'agent brief': `node src/agent-tools/agent-brief.mjs ${t}`,
    'proof pack': `node src/agent-tools/proof-pack.mjs --token ${t} --goal ${goal}`,
    'handoff contract': `node src/agent-tools/handoff-contract.mjs --token ${t} --goal ${goal}`,
    'evidence locker': `node src/agent-tools/evidence-locker.mjs --token ${t} --goal ${goal}`,
  };
  for (const m of missing) if (repairMap[m]) commands.push(repairMap[m]);
  commands.push(`node src/agent-tools/public-surface-review.mjs --token ${t} --goal ${goal}`);
  return [...new Set(commands)];
}
function buildRoom({ agents, selector, recipient, goal, outDir, now = new Date(), listFiles = defaultListFiles, readFile = rel => readText(path.join(ROOT, rel)), statFile = rel => { try { return fs.statSync(path.join(ROOT, rel)); } catch { return null; } } }) {
  const files = listFiles();
  const rooms = [];
  for (const agent of agents) {
    const manifest = selectManifestFiles(agent, files, readFile, statFile);
    const missing = missingRequired(manifest);
    const status = statusFor(manifest, missing);
    const blocks = manifest.flatMap(f => f.findings.filter(x => x.severity === 'block').map(x => ({ ...x, path: f.path })));
    const warnings = manifest.flatMap(f => f.findings.filter(x => x.severity === 'warn').map(x => ({ ...x, path: f.path })));
    rooms.push({ agent, status, manifest, missing, blocks, warnings, commands: safeCommands(agent, missing, goal) });
  }
  const summary = {
    createdAt: now.toISOString(), selector, recipient, goal, agentCount: rooms.length,
    ready: rooms.filter(r => r.status === 'READY').length,
    review: rooms.filter(r => r.status === 'REVIEW').length,
    blocked: rooms.filter(r => r.status === 'BLOCK').length,
  };
  const dir = path.join(outDir, `${todayStamp(now)}-${slug(selector)}-${slug(goal)}-${slug(recipient)}`);
  const packet = { summary, recipientFrame: recipientFrame(recipient), rooms };
  packet.outputs = writeOutputs(dir, packet);
  return packet;
}
function writeOutputs(dir, packet) {
  const md = renderMarkdown(packet);
  const html = renderHtml(packet);
  const csvRows = renderCsv(packet);
  const commands = renderCommands(packet);
  const json = JSON.stringify(packet, null, 2);
  const outputs = {
    markdown: path.join(dir, 'handoff-delivery-room.md'),
    html: path.join(dir, 'index.html'),
    json: path.join(dir, 'handoff-delivery-room.json'),
    csv: path.join(dir, 'manifest.csv'),
    commands: path.join(dir, 'safe-delivery-commands.sh'),
  };
  write(outputs.markdown, md);
  write(outputs.html, html);
  write(outputs.json, json);
  write(outputs.csv, csvRows);
  write(outputs.commands, commands, 0o755);
  return outputs;
}
function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Normies handoff delivery room`);
  lines.push('');
  lines.push(`Created: ${packet.summary.createdAt}`);
  lines.push(`Selector: ${packet.summary.selector}`);
  lines.push(`Goal: ${packet.summary.goal}`);
  lines.push(`Recipient: ${packet.summary.recipient}`);
  lines.push(`Status: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.blocked} BLOCK`);
  lines.push('');
  lines.push(packet.recipientFrame);
  lines.push('');
  lines.push('## Acceptance protocol');
  lines.push('- Accept only READY agents for unsupervised local handoff.');
  lines.push('- REVIEW means run the listed safe commands or answer owner questions first.');
  lines.push('- BLOCK means do not share or act until the cited file is repaired.');
  lines.push('- No wallet, signer, live post, funding, bonding, or on-chain action is authorized by this room.');
  for (const r of packet.rooms) {
    lines.push('');
    lines.push(`## ${r.agent.name} (#${r.agent.tokenId}) - ${r.status}`);
    lines.push(`Type: ${r.agent.type} | Agent ID: ${r.agent.agentId} | Operator: ${r.agent.operator}`);
    if (r.agent.tagline) lines.push(`Tagline: ${r.agent.tagline}`);
    if (r.missing.length) lines.push(`Missing required packets: ${r.missing.join(', ')}`);
    if (r.blocks.length) lines.push(`Blocks: ${r.blocks.map(b => `${b.id} in ${b.path}`).join('; ')}`);
    if (r.warnings.length) lines.push(`Warnings: ${r.warnings.map(w => `${w.id} in ${w.path}`).slice(0, 6).join('; ')}`);
    lines.push('');
    lines.push('### Files');
    if (!r.manifest.length) lines.push('- No local packet files found for this token.');
    for (const f of r.manifest) lines.push(`- ${f.kind}: ${f.path} (${f.bytes} bytes, sha256 ${f.sha256.slice(0, 16)}...)`);
    lines.push('');
    lines.push('### Safe next commands');
    for (const c of r.commands) lines.push(`- ${c}`);
  }
  lines.push('');
  return lines.join('\n');
}
function renderHtml(packet) {
  const rows = packet.rooms.map(r => `<section><h2>${esc(r.agent.name)} (#${esc(r.agent.tokenId)}) <span>${esc(r.status)}</span></h2><p>${esc(r.agent.type)} | agent ${esc(r.agent.agentId)} | operator ${esc(r.agent.operator)}</p><p>${esc(r.agent.tagline)}</p><h3>Files</h3><ul>${r.manifest.map(f => `<li><code>${esc(f.path)}</code> ${esc(f.kind)} ${f.bytes} bytes ${f.sha256.slice(0,16)}</li>`).join('') || '<li>No files found.</li>'}</ul><h3>Safe commands</h3><pre>${esc(r.commands.join('\n'))}</pre></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff delivery room</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e2d8;margin:40px;line-height:1.5}a{color:#cdbb91}section{border:1px solid #3a3328;border-radius:12px;padding:18px;margin:18px 0;background:#171512}code,pre{background:#0c0b0a;color:#d8ccb6;padding:2px 4px;border-radius:6px}pre{padding:12px;overflow:auto}span{color:#cdbb91}</style></head><body><h1>Normies handoff delivery room</h1><p>${esc(packet.summary.createdAt)} | ${esc(packet.summary.selector)} | ${esc(packet.summary.goal)} | ${esc(packet.summary.recipient)}</p><p>${esc(packet.recipientFrame)}</p><p>Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.blocked} BLOCK.</p>${rows}</body></html>`;
}
function renderCsv(packet) {
  const rows = [['tokenId','name','status','kind','path','bytes','sha256','findings']];
  for (const r of packet.rooms) for (const f of r.manifest) rows.push([r.agent.tokenId, r.agent.name, r.status, f.kind, f.path, f.bytes, f.sha256, f.findings.map(x => `${x.severity}:${x.id}`).join('|')]);
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}
function renderCommands(packet) {
  const commands = [...new Set(packet.rooms.flatMap(r => r.commands))];
  return ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.."', '# Review these local-only commands before running.', ...commands.map(c => `echo ${JSON.stringify(c)}`), ''].join('\n');
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestJson(CENSUS_DIR);
    const rows = censusRows(census);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const packet = buildRoom({ agents, selector: selected.selector, recipient: opts.recipient, goal: opts.goal, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else {
      console.log(`HANDOFF_DELIVERY_ROOM ${packet.summary.ready} ready ${packet.summary.review} review ${packet.summary.blocked} block`);
      console.log(`markdown: ${packet.outputs.markdown}`);
      console.log(`html: ${packet.outputs.html}`);
      console.log(`json: ${packet.outputs.json}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export { buildRoom, scanSafety, parseArgs, missingRequired, statusFor };

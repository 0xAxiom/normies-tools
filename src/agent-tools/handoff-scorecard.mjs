#!/usr/bin/env node
/**
 * handoff-scorecard.mjs - Offline Normies handoff readiness scorecard.
 *
 * Turns local Normies packets into a recipient-facing scorecard with evidence
 * hashes, acceptance criteria, missing-proof gaps, owner questions, and safe
 * repair commands. No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-scorecard.mjs --token 7593
 *   node src/agent-tools/handoff-scorecard.mjs --tokens 7593,294 --json
 *   node src/agent-tools/handoff-scorecard.mjs --recent 5 --recipient agent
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
const WATCHLIST_FILE = path.join(DATA_DIR, 'watchlist', 'watchlist.json');
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-scorecards');
const MAX_TOKEN = 9999;
const STALE_DAYS = 21;
const RECIPIENTS = new Set(['agent', 'owner', 'builder', 'operator']);

const REQUIRED_PACKET_KINDS = [
  { kind: 'agent-brief', dir: 'agent-briefs', label: 'Agent brief', weight: 15, command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: 'proof-pack', dir: 'proof-packs', label: 'Proof pack', weight: 14, command: t => `node src/agent-tools/proof-pack.mjs --token ${t} --goal handoff` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', label: 'Handoff contract', weight: 16, command: t => `node src/agent-tools/handoff-contract.mjs --token ${t} --goal handoff` },
  { kind: 'acceptance-lab', dir: 'acceptance-labs', label: 'Acceptance lab', weight: 12, command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t} --goal handoff` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', label: 'Evidence locker', weight: 12, command: t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff` },
  { kind: 'handoff-audit', dir: 'handoff-audits', label: 'Handoff audit', weight: 10, command: t => `node src/agent-tools/handoff-audit.mjs --token ${t}` },
  { kind: 'handoff-red-team', dir: 'handoff-red-teams', label: 'Recipient red team', weight: 9, command: t => `node src/agent-tools/handoff-red-team.mjs --token ${t} --goal handoff` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', label: 'Safe command center', weight: 8, command: t => `node src/agent-tools/safe-command-center.mjs --token ${t} --goal handoff` },
  { kind: 'progress-ledger', dir: 'progress-ledgers', label: 'Progress ledger', weight: 8, command: t => `node src/agent-tools/progress-ledger.mjs --token ${t}` },
];

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, note: 'Remove secret material before handoff.' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bbankr submit\b|\bsubmit bankr\b|\bexecute now\b)/i, note: 'Convert live execution into dry-run or owner-approved steps.' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, note: 'Keep fund movement outside the recipient handoff.' },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, note: 'Keep public writes as drafts until separately approved.' },
];
const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, note: 'Replace sample values before sharing.' },
  { id: 'dash-gate', re: /[—–]/, note: 'Replace em/en dashes in public-facing text.' },
  { id: 'uncertain-claim', re: /\b(probably|assume|unverified|not sure|unknown owner|unknown operator)\b/i, note: 'Turn uncertainty into an owner question or verified evidence.' },
];
const BOUNDARY_RE = /\b(no|never|do not|don't|without|blocked|forbidden|avoid|must not|outside|dry-run only|local-only|refuse|refused)\b/i;

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-scorecard.mjs --token <tokenId> [--recipient agent|owner|builder|operator] [--out <dir>] [--json]
  node src/agent-tools/handoff-scorecard.mjs --tokens <id,id,...> [--recipient <recipient>]
  node src/agent-tools/handoff-scorecard.mjs --recent <N> [--limit N]
  node src/agent-tools/handoff-scorecard.mjs --operator <0xWallet> [--limit N]
  node src/agent-tools/handoff-scorecard.mjs --watchlist

Scores whether local Normies packets are ready to hand to another agent or human.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, recipient: 'agent', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--watchlist') opts.watchlist = true;
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--recipient') opts.recipient = normalizeRecipient(requireValue(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist');
  if (!RECIPIENTS.has(opts.recipient)) throw new Error('--recipient must be one of: agent, owner, builder, operator');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function normalizeRecipient(v) { const r = String(v || '').toLowerCase(); return r === 'human' ? 'owner' : r === 'dev' ? 'builder' : r; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 350000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'handoff-scorecard'; }
function isBoundaryLine(line) { return BOUNDARY_RE.test(line); }

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) } : null;
}
function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}
function loadCards({ fsReadDir = fs.readdirSync, readJsonFn = readJson } = {}) {
  const cards = new Map();
  try {
    for (const file of fsReadDir(CARDS_DIR).filter(f => f.endsWith('.json'))) {
      const card = readJsonFn(path.join(CARDS_DIR, file), null);
      const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
      if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
    }
  } catch {}
  return cards;
}
function loadWatchlistTokens() {
  const wl = readJson(WATCHLIST_FILE, []);
  if (Array.isArray(wl)) return wl.map(x => String(x.tokenId ?? x)).filter(x => /^\d+$/.test(x));
  if (Array.isArray(wl.tokens)) return wl.tokens.map(x => String(x.tokenId ?? x)).filter(x => /^\d+$/.test(x));
  return [];
}
function selectRows(opts, rows, watchlistTokens = []) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.watchlist) return { rows: watchlistTokens.map(t => rows.find(r => String(r.tokenId) === String(t)) || fallbackRow(t)), selector: 'watchlist' };
  return { rows: rows.filter(r => String(r.registeredBy || '').toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
}
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function normalizeAgent(row, card = {}) {
  return {
    tokenId: String(row.tokenId ?? card.tokenId),
    name: String(card.name || row.name || `Normie #${row.tokenId}`),
    type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'),
    agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'),
    operator: String(row.registeredBy || card.registeredBy || 'unknown'),
    tagline: String(card.tagline || row.tagline || '').slice(0, 180),
    hasCard: Boolean(card && Object.keys(card).length),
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
function packetKind(rel) {
  for (const def of REQUIRED_PACKET_KINDS) if (rel.startsWith(`data/${def.dir}/`)) return def.kind;
  return null;
}
function scanSafety(text) {
  const findings = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const [idx, line] of lines.entries()) {
    for (const p of HARD_PATTERNS) {
      if (p.re.test(line) && !isBoundaryLine(line)) findings.push({ severity: 'block', id: p.id, line: idx + 1, excerpt: line.trim().slice(0, 180), note: p.note });
    }
    for (const p of WARN_PATTERNS) {
      if (p.re.test(line) && !(p.id === 'placeholder' && isBoundaryLine(line))) findings.push({ severity: 'warn', id: p.id, line: idx + 1, excerpt: line.trim().slice(0, 180), note: p.note });
    }
  }
  return findings;
}
function scoreEvidence(rel, tokenId, now, readFile, statFile) {
  const text = readFile(rel);
  const st = statFile(rel);
  const mtime = st?.mtimeMs ? new Date(st.mtimeMs) : now;
  const ageDays = Math.max(0, Math.floor((now.getTime() - mtime.getTime()) / 86400000));
  const kind = packetKind(rel) || 'other';
  const def = REQUIRED_PACKET_KINDS.find(x => x.kind === kind) || { label: kind, weight: 1 };
  const findings = scanSafety(text);
  return { tokenId, kind, label: def.label, path: rel, bytes: Buffer.byteLength(text), sha256: hash(text), mtime: mtime.toISOString(), ageDays, stale: ageDays > STALE_DAYS, findings };
}
function evidenceFor(agent, files, now, readFile, statFile) {
  const re = tokenRegex(agent.tokenId);
  const byKind = new Map();
  for (const rel of files.filter(f => f.startsWith('data/') && re.test(f))) {
    const kind = packetKind(rel);
    if (!kind) continue;
    const scored = scoreEvidence(rel, agent.tokenId, now, readFile, statFile);
    const prev = byKind.get(kind);
    if (!prev || scored.mtime > prev.mtime) byKind.set(kind, scored);
  }
  return [...byKind.values()].sort((a, b) => a.kind.localeCompare(b.kind));
}
function recipientFrame(recipient) {
  const frames = {
    agent: { noun: 'receiving agent', acceptance: 'can act only from packet receipts, safe commands, and explicit forbidden actions', verb: 'accept or refuse the bundle without trusting chat memory' },
    owner: { noun: 'Normie owner', acceptance: 'can see what is proven, what is missing, and what stays owner-approved', verb: 'decide what to share next' },
    builder: { noun: 'agent builder', acceptance: 'can reuse interfaces, prompts, tests, and evidence hashes before integrating anything live', verb: 'wire the handoff into a local agent workflow' },
    operator: { noun: 'operator', acceptance: 'can route repair work, avoid live actions, and preserve receipts', verb: 'schedule the next safe repair run' },
  };
  return frames[recipient];
}
function buildAgentScorecard(agent, evidence, recipient) {
  const frame = recipientFrame(recipient);
  const present = new Set(evidence.map(e => e.kind));
  const missing = REQUIRED_PACKET_KINDS.filter(def => !present.has(def.kind));
  const blocks = evidence.flatMap(e => e.findings.filter(f => f.severity === 'block').map(f => ({ ...f, path: e.path, kind: e.kind })));
  const warnings = evidence.flatMap(e => e.findings.filter(f => f.severity === 'warn').map(f => ({ ...f, path: e.path, kind: e.kind })));
  const stale = evidence.filter(e => e.stale);
  const raw = REQUIRED_PACKET_KINDS.reduce((sum, def) => sum + (present.has(def.kind) ? def.weight : 0), 0);
  const score = Math.max(0, Math.min(100, raw - blocks.length * 25 - warnings.length * 5 - stale.length * 4));
  const status = blocks.length ? 'REFUSE' : score >= 80 && missing.length === 0 && stale.length === 0 ? 'ACCEPT' : score >= 55 ? 'REVIEW' : 'REPAIR';
  const criteria = [
    { id: 'identity', text: `${frame.noun} can identify Normie #${agent.tokenId}, name, type, operator, and agent id.`, pass: Boolean(agent.name && agent.type && agent.agentId !== 'unknown') },
    { id: 'evidence', text: 'Every major claim has a local packet path and SHA-256 hash.', pass: evidence.length >= 4 && !missing.some(m => ['proof-pack', 'evidence-locker'].includes(m.kind)) },
    { id: 'scope', text: 'Allowed verbs and forbidden live actions are explicit.', pass: present.has('handoff-contract') && !blocks.length },
    { id: 'recipient', text: `${frame.noun} has acceptance tests or objections before acting.`, pass: present.has('acceptance-lab') || present.has('handoff-red-team') },
    { id: 'repair', text: 'Missing proof can be regenerated with local-only commands.', pass: missing.length < REQUIRED_PACKET_KINDS.length },
  ];
  const questions = makeQuestions(agent, missing, warnings, stale, recipient);
  const commands = makeRepairCommands(agent.tokenId, missing, blocks, warnings, stale);
  return { agent, status, score, recipient, acceptance: frame.acceptance, recipientVerb: frame.verb, evidence, missing, blocks, warnings, stale, criteria, questions, commands };
}
function makeQuestions(agent, missing, warnings, stale, recipient) {
  const q = [];
  if (missing.length) q.push(`Which missing packet should be generated first for Normie #${agent.tokenId}: ${missing.slice(0, 4).map(m => m.label).join(', ')}?`);
  if (warnings.length) q.push(`Which warning is acceptable to disclose to the ${recipient}, and which must be repaired first?`);
  if (stale.length) q.push(`Should packets older than ${STALE_DAYS} days be regenerated before this handoff?`);
  if (agent.operator === 'unknown') q.push('Who is the current operator or owner context for this handoff?');
  if (!q.length) q.push(`Does the recipient accept the listed allowed verbs and forbidden live actions for Normie #${agent.tokenId}?`);
  q.push('What single next local command should the recipient run after accepting the bundle?');
  return q;
}
function makeRepairCommands(tokenId, missing, blocks, warnings, stale) {
  const commands = missing.slice(0, 6).map(def => def.command(tokenId));
  if (blocks.length || warnings.length) commands.push(`node src/agent-tools/public-surface-review.mjs --token ${tokenId}`);
  if (stale.length) commands.push(`node src/agent-tools/progress-ledger.mjs --token ${tokenId}`);
  commands.push(`node src/agent-tools/handoff-scorecard.mjs --token ${tokenId}`);
  return [...new Set(commands)];
}
function buildPacket({ agents, selector, recipient = 'agent', outDir = DEFAULT_OUT, now = new Date(), listFiles = defaultListFiles, readFile = readText, statFile = rel => fs.statSync(path.join(ROOT, rel)) }) {
  const files = listFiles();
  const scorecards = agents.map(agent => buildAgentScorecard(agent, evidenceFor(agent, files, now, readFile, statFile), recipient));
  const summary = {
    generatedAt: now.toISOString(),
    selector,
    recipient,
    agentCount: scorecards.length,
    accept: scorecards.filter(s => s.status === 'ACCEPT').length,
    review: scorecards.filter(s => s.status === 'REVIEW').length,
    repair: scorecards.filter(s => s.status === 'REPAIR').length,
    refuse: scorecards.filter(s => s.status === 'REFUSE').length,
    avgScore: scorecards.length ? Math.round(scorecards.reduce((n, s) => n + s.score, 0) / scorecards.length) : 0,
  };
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(selector)}-${recipient}`);
  const packet = { summary, scorecards, outputs: {} };
  const md = renderMarkdown(packet);
  const html = renderHtml(packet);
  const json = JSON.stringify(packet, null, 2);
  const csvBody = renderCsv(packet);
  const commands = renderCommandScript(packet);
  write(path.join(dir, 'handoff-scorecard.md'), md);
  write(path.join(dir, 'index.html'), html);
  write(path.join(dir, 'handoff-scorecard.json'), json);
  write(path.join(dir, 'scorecard.csv'), csvBody);
  write(path.join(dir, 'safe-repair-commands.sh'), commands, 0o755);
  packet.outputs = {
    dir,
    markdown: path.join(dir, 'handoff-scorecard.md'),
    html: path.join(dir, 'index.html'),
    json: path.join(dir, 'handoff-scorecard.json'),
    csv: path.join(dir, 'scorecard.csv'),
    commands: path.join(dir, 'safe-repair-commands.sh'),
    sha256: hash(md + html + json + csvBody + commands),
  };
  write(path.join(dir, 'handoff-scorecard.json'), JSON.stringify(packet, null, 2));
  return packet;
}
function renderMarkdown(packet) {
  const lines = [`# Normies handoff scorecard`, '', `Generated: ${packet.summary.generatedAt}`, `Selector: ${packet.summary.selector}`, `Recipient: ${packet.summary.recipient}`, `Summary: ${packet.summary.agentCount} agents, avg score ${packet.summary.avgScore}, ACCEPT ${packet.summary.accept}, REVIEW ${packet.summary.review}, REPAIR ${packet.summary.repair}, REFUSE ${packet.summary.refuse}`, '', 'Safety boundary: local files only. No RPC, APIs, signing, token movement, Tool Pass bonds, broadcasts, or public posts.', ''];
  for (const s of packet.scorecards) {
    lines.push(`## Normie #${s.agent.tokenId}: ${s.agent.name}`);
    lines.push(`Status: ${s.status} | Score: ${s.score}/100 | Type: ${s.agent.type} | Agent ID: ${s.agent.agentId}`);
    lines.push(`Recipient rule: ${s.acceptance}. Recipient can ${s.recipientVerb}.`, '');
    lines.push('### Acceptance criteria');
    for (const c of s.criteria) lines.push(`- ${c.pass ? 'PASS' : 'GAP'} ${c.id}: ${c.text}`);
    lines.push('', '### Evidence receipts');
    if (!s.evidence.length) lines.push('- No local handoff packets found yet.');
    for (const e of s.evidence) lines.push(`- ${e.label}: ${e.path} | sha256 ${e.sha256.slice(0, 16)} | ${e.ageDays}d old | findings ${e.findings.length}`);
    lines.push('', '### Missing packets');
    if (!s.missing.length) lines.push('- None.');
    for (const m of s.missing) lines.push(`- ${m.label}: ${m.command(s.agent.tokenId)}`);
    lines.push('', '### Findings');
    const findings = [...s.blocks, ...s.warnings];
    if (!findings.length && !s.stale.length) lines.push('- None.');
    for (const f of findings) lines.push(`- ${f.severity.toUpperCase()} ${f.id} in ${f.path}:${f.line}: ${f.note}`);
    for (const e of s.stale) lines.push(`- WARN stale-packet in ${e.path}: ${e.ageDays} days old`);
    lines.push('', '### Owner questions');
    for (const q of s.questions) lines.push(`- ${q}`);
    lines.push('', '### Next safe commands');
    for (const c of s.commands) lines.push(`- ${c}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff scorecard</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e1d4;margin:2rem;line-height:1.45}section{border:1px solid #3a332b;padding:1rem;margin:1rem 0;background:#181512}code{color:#f1d18a}.ACCEPT{color:#9ad18b}.REVIEW{color:#f1d18a}.REPAIR{color:#f0a35e}.REFUSE{color:#f08080}a{color:#d6b56d}</style></head><body><h1>Normies handoff scorecard</h1><p>${esc(packet.summary.generatedAt)} | ${esc(packet.summary.selector)} | recipient ${esc(packet.summary.recipient)} | avg ${packet.summary.avgScore}</p>${packet.scorecards.map(s => `<section><h2>Normie #${esc(s.agent.tokenId)} ${esc(s.agent.name)}</h2><p class="${s.status}">${s.status} ${s.score}/100</p><p>${esc(s.acceptance)}. Recipient can ${esc(s.recipientVerb)}.</p><h3>Evidence</h3><ul>${s.evidence.map(e => `<li>${esc(e.label)}: <code>${esc(e.path)}</code> sha ${e.sha256.slice(0,16)}</li>`).join('') || '<li>No evidence packets found.</li>'}</ul><h3>Missing</h3><ul>${s.missing.map(m => `<li>${esc(m.label)}: <code>${esc(m.command(s.agent.tokenId))}</code></li>`).join('') || '<li>None</li>'}</ul><h3>Questions</h3><ul>${s.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></section>`).join('')}</body></html>`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'score', 'recipient', 'evidenceCount', 'missingCount', 'blocks', 'warnings', 'staleCount', 'nextCommand']];
  for (const s of packet.scorecards) rows.push([s.agent.tokenId, s.agent.name, s.status, s.score, s.recipient, s.evidence.length, s.missing.length, s.blocks.length, s.warnings.length, s.stale.length, s.commands[0] || '']);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommandScript(packet) {
  const cmds = [...new Set(packet.scorecards.flatMap(s => s.commands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n# Local-only repair commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}\n${c}`).join('\n')}\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestJson(CENSUS_DIR);
    const rows = censusRows(census?.data);
    const cards = loadCards();
    const selected = selectRows(opts, rows, loadWatchlistTokens());
    const agents = selected.rows.slice(0, opts.limit).map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    if (!agents.length) throw new Error('No agents matched the selector');
    const packet = buildPacket({ agents, selector: selected.selector, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else {
      console.log(`Handoff scorecard: ${packet.outputs.markdown}`);
      console.log(`Agents: ${packet.summary.agentCount} | avg score ${packet.summary.avgScore} | ACCEPT ${packet.summary.accept} REVIEW ${packet.summary.review} REPAIR ${packet.summary.repair} REFUSE ${packet.summary.refuse}`);
      console.log(`Next command script: ${packet.outputs.commands}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

export { buildPacket, scanSafety, parseArgs };

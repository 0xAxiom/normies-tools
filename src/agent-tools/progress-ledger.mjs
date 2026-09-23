#!/usr/bin/env node
/**
 * progress-ledger.mjs - Offline Normies progress ledger and evidence timeline.
 *
 * Scans local generated packets for a token, token set, operator, recent agents,
 * or watchlist and turns them into a dated owner-readable progress ledger with
 * hashes, stale packet warnings, unsafe text findings, and next safe commands.
 * No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/progress-ledger.mjs --token 7593
 *   node src/agent-tools/progress-ledger.mjs --tokens 7593,294 --json
 *   node src/agent-tools/progress-ledger.mjs --recent 5 --max-items 8
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const WATCHLIST_FILE = path.join(DATA_DIR, 'watchlist', 'watchlist.json');
const DEFAULT_OUT = path.join(DATA_DIR, 'progress-ledgers');
const MAX_TOKEN = 9999;
const STALE_DAYS = 14;

const PACKET_KINDS = {
  'owner-kits': { label: 'owner kit', goal: 'activation', weight: 8 },
  'activation-rehearsals': { label: 'activation rehearsal', goal: 'activation', weight: 7 },
  'health-monitors': { label: 'health monitor', goal: 'activation', weight: 7 },
  'safe-command-centers': { label: 'safe command center', goal: 'activation', weight: 7 },
  'launch-gates': { label: 'launch gate', goal: 'launch', weight: 9 },
  'service-playbooks': { label: 'service playbook', goal: 'service', weight: 7 },
  'eval-packs': { label: 'eval pack', goal: 'service', weight: 7 },
  'proof-packs': { label: 'proof pack', goal: 'evidence', weight: 8 },
  'share-cards': { label: 'share card', goal: 'public-profile', weight: 6 },
  'public-surface-reviews': { label: 'public surface review', goal: 'public-profile', weight: 8 },
  'agent-briefs': { label: 'agent brief', goal: 'handoff', weight: 6 },
  'handoff-sites': { label: 'handoff site', goal: 'handoff', weight: 7 },
  'owner-binders': { label: 'owner binder', goal: 'handoff', weight: 7 },
  'owner-intakes': { label: 'owner intake', goal: 'handoff', weight: 6 },
  'handoff-audits': { label: 'handoff audit', goal: 'handoff', weight: 8 },
  'handoff-simulations': { label: 'handoff simulation', goal: 'handoff', weight: 7 },
  'evidence-lockers': { label: 'evidence locker', goal: 'evidence', weight: 9 },
  'handoff-red-teams': { label: 'handoff red team', goal: 'handoff', weight: 8 },
  'handoff-contracts': { label: 'handoff contract', goal: 'handoff', weight: 9 },
  'acceptance-labs': { label: 'acceptance lab', goal: 'handoff', weight: 8 },
  'repair-plans': { label: 'repair plan', goal: 'repair', weight: 8 },
  'portfolio-triage': { label: 'portfolio triage', goal: 'portfolio', weight: 7 },
};

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bexecute now\b)/i },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i },
];
const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i },
  { id: 'dash-gate', re: /[—–]/ },
  { id: 'stale-wording', re: /\b(stale|old snapshot|outdated|expired)\b/i },
];
const BOUNDARY_RE = /\b(no|never|do not|don't|without|blocked|forbidden|avoid|must not|outside)\b/i;

function usage() {
  console.log(`Usage:
  node src/agent-tools/progress-ledger.mjs --token <tokenId> [--out <dir>] [--json]
  node src/agent-tools/progress-ledger.mjs --tokens <id,id,...> [--max-items N]
  node src/agent-tools/progress-ledger.mjs --recent <N> [--max-items N]
  node src/agent-tools/progress-ledger.mjs --operator <0xWallet> [--limit N]
  node src/agent-tools/progress-ledger.mjs --watchlist

Builds a local progress timeline from generated Normies packets, including hashes,
stale packet warnings, hard safety findings, and next safe local commands.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 25, maxItems: 12, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--watchlist') opts.watchlist = true;
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--max-items') opts.maxItems = parsePositiveInt(requireValue(argv, ++i, a), '--max-items', 100);
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 250000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function dateSlug(d) { return d.toISOString().slice(0, 10); }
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
function selectRows(opts, rows, watchlistTokens = []) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.watchlist) return { rows: watchlistTokens.map(t => rows.find(r => String(r.tokenId) === String(t)) || fallbackRow(t)), selector: 'watchlist' };
  return { rows: rows.filter(r => String(r.registeredBy || '').toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
}
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function normalizeAgent(row) {
  return {
    tokenId: String(row.tokenId),
    name: String(row.name || `Normie #${row.tokenId}`),
    type: String(row.type || 'Unknown'),
    agentId: row.agentId ? String(row.agentId) : 'unknown',
    operator: String(row.registeredBy || 'unknown'),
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

export function scanProgressFindings(text) {
  const findings = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const [idx, line] of lines.entries()) {
    for (const p of HARD_PATTERNS) {
      if (p.re.test(line) && !isBoundaryLine(line)) findings.push({ id: p.id, severity: 'block', line: idx + 1, excerpt: line.trim().slice(0, 180) });
    }
    for (const p of WARN_PATTERNS) {
      if (p.re.test(line) && !(p.id === 'placeholder' && isBoundaryLine(line))) findings.push({ id: p.id, severity: 'warn', line: idx + 1, excerpt: line.trim().slice(0, 180) });
    }
  }
  return findings;
}

function tokenRegex(tokenId) { return new RegExp(`(?:token[-_ ]?|normie[-_ #]?|#)${String(tokenId)}(?:\\D|$)|(?:^|/)${String(tokenId)}(?:\\D|$)`, 'i'); }
function inferKind(rel) { return Object.keys(PACKET_KINDS).find(k => rel.startsWith(`data/${k}/`)) || 'other'; }
function fileEntry(rel, tokenId, now, readFile, statFile) {
  const body = readFile(rel);
  const st = statFile(rel);
  const mtime = st?.mtimeMs ? new Date(st.mtimeMs) : now;
  const ageDays = Math.max(0, Math.floor((now.getTime() - mtime.getTime()) / 86400000));
  const findings = scanProgressFindings(body);
  const kind = inferKind(rel);
  const meta = PACKET_KINDS[kind] || { label: kind, goal: 'other', weight: 1 };
  const hardBlocks = findings.filter(f => f.severity === 'block').length;
  const warnings = findings.filter(f => f.severity === 'warn').length + (ageDays > STALE_DAYS ? 1 : 0);
  const status = hardBlocks ? 'BLOCK' : warnings ? 'REVIEW' : 'READY';
  return { tokenId, path: rel, kind, label: meta.label, goal: meta.goal, weight: meta.weight, mtime: mtime.toISOString(), ageDays, status, hardBlocks, warnings, findings, sha256: hash(body), bytes: Buffer.byteLength(body) };
}

function scoreAgent(agent, entries) {
  const blocks = entries.reduce((n, e) => n + e.hardBlocks, 0);
  const warnings = entries.reduce((n, e) => n + e.warnings, 0);
  const goals = new Set(entries.map(e => e.goal));
  const weightedCoverage = entries.reduce((n, e) => n + e.weight, 0);
  const latest = entries.map(e => e.mtime).sort().at(-1) || null;
  const status = blocks ? 'BLOCK' : entries.length < 3 || warnings ? 'REVIEW' : 'READY';
  const score = Math.max(0, Math.min(100, weightedCoverage + goals.size * 6 - blocks * 25 - warnings * 4));
  return { tokenId: agent.tokenId, name: agent.name, status, score, packetCount: entries.length, goals: [...goals].sort(), blocks, warnings, latest };
}

function nextCommands(agent, entries) {
  const kinds = new Set(entries.map(e => e.kind));
  const commands = [];
  if (entries.some(e => e.hardBlocks)) commands.push(`node src/agent-tools/repair-plan.mjs --token ${agent.tokenId} --goal handoff`);
  if (!kinds.has('evidence-lockers')) commands.push(`node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal handoff`);
  if (!kinds.has('launch-gates')) commands.push(`node src/agent-tools/launch-gate.mjs --token ${agent.tokenId} --goal handoff`);
  if (!kinds.has('handoff-audits')) commands.push(`node src/agent-tools/handoff-audit.mjs --token ${agent.tokenId}`);
  if (!kinds.has('acceptance-labs')) commands.push(`node src/agent-tools/acceptance-lab.mjs --token ${agent.tokenId} --goal handoff`);
  if (!commands.length) commands.push(`node src/agent-tools/progress-ledger.mjs --token ${agent.tokenId}`);
  return [...new Set(commands)].slice(0, 5);
}

export function buildProgressLedger({ agents, selector = 'manual', outDir = DEFAULT_OUT, maxItems = 12, now = new Date(), listFiles = defaultListFiles, readFile = readText, statFile = rel => fs.statSync(path.join(ROOT, rel)), writeFile = write } = {}) {
  if (!Array.isArray(agents) || !agents.length) throw new Error('No agents selected');
  const normalized = agents.map(normalizeAgent);
  const files = listFiles();
  const sections = normalized.map(agent => {
    const re = tokenRegex(agent.tokenId);
    const entries = files.filter(rel => rel.startsWith('data/') && re.test(rel)).map(rel => fileEntry(rel, agent.tokenId, now, readFile, statFile)).sort((a, b) => a.mtime.localeCompare(b.mtime)).slice(-maxItems);
    return { agent, summary: scoreAgent(agent, entries), entries, commands: nextCommands(agent, entries) };
  });
  const aggregate = {
    selector,
    generatedAt: now.toISOString(),
    agentCount: normalized.length,
    packetCount: sections.reduce((n, s) => n + s.entries.length, 0),
    ready: sections.filter(s => s.summary.status === 'READY').length,
    review: sections.filter(s => s.summary.status === 'REVIEW').length,
    block: sections.filter(s => s.summary.status === 'BLOCK').length,
  };
  const slug = `${dateSlug(now)}-${selector}`.replace(/[^a-zA-Z0-9._-]+/g, '-');
  const dir = path.join(outDir, slug);
  const outputs = { dir, markdown: path.join(dir, 'progress-ledger.md'), json: path.join(dir, 'progress-ledger.json'), csv: path.join(dir, 'timeline.csv'), html: path.join(dir, 'index.html'), commands: path.join(dir, 'safe-next-commands.sh') };
  const packet = { summary: aggregate, sections, outputs };
  writeFile(outputs.markdown, renderMarkdown(packet));
  writeFile(outputs.json, `${JSON.stringify(packet, null, 2)}\n`);
  writeFile(outputs.csv, renderCsv(packet));
  writeFile(outputs.html, renderHtml(packet));
  writeFile(outputs.commands, renderCommands(packet), 0o755);
  return packet;
}

function renderMarkdown(packet) {
  const lines = [`# Normies progress ledger`, '', `Generated: ${packet.summary.generatedAt}`, `Selector: ${packet.summary.selector}`, `Agents: ${packet.summary.agentCount}`, `Packets indexed: ${packet.summary.packetCount}`, `Status: ${packet.summary.ready} READY / ${packet.summary.review} REVIEW / ${packet.summary.block} BLOCK`, '', 'Local-only. This ledger hashes existing packets and proposes safe local commands only. It does not read RPC, use keys, sign, broadcast, post, fund, bond, or deploy.', ''];
  for (const s of packet.sections) {
    lines.push(`## ${s.agent.name} (#${s.agent.tokenId})`, '', `Status: ${s.summary.status} | Score: ${s.summary.score} | Packets: ${s.summary.packetCount} | Warnings: ${s.summary.warnings} | Blocks: ${s.summary.blocks}`, '', '### Timeline');
    if (!s.entries.length) lines.push('', 'No local packets found for this token yet.');
    for (const e of s.entries) lines.push(`- ${e.mtime.slice(0, 10)} | ${e.status} | ${e.label} | ${e.path} | sha256 ${e.sha256.slice(0, 12)} | warnings ${e.warnings} | blocks ${e.hardBlocks}`);
    lines.push('', '### Next safe local commands');
    for (const c of s.commands) lines.push(`- ${c}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId','name','status','packetStatus','kind','goal','path','mtime','ageDays','bytes','sha256','warnings','blocks']];
  for (const s of packet.sections) for (const e of s.entries) rows.push([s.agent.tokenId, s.agent.name, s.summary.status, e.status, e.kind, e.goal, e.path, e.mtime, e.ageDays, e.bytes, e.sha256, e.warnings, e.hardBlocks]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '# Safe local-only commands generated by progress-ledger.mjs', ''];
  for (const s of packet.sections) {
    lines.push(`# ${s.agent.name} (#${s.agent.tokenId}) status=${s.summary.status}`);
    for (const c of s.commands) lines.push(c);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderHtml(packet) {
  const sections = packet.sections.map(s => `<section><h2>${esc(s.agent.name)} (#${esc(s.agent.tokenId)})</h2><p><strong>${s.summary.status}</strong> score ${s.summary.score}, packets ${s.summary.packetCount}, warnings ${s.summary.warnings}, blocks ${s.summary.blocks}</p><h3>Timeline</h3><table><thead><tr><th>Date</th><th>Status</th><th>Packet</th><th>Path</th><th>Hash</th></tr></thead><tbody>${s.entries.map(e => `<tr><td>${esc(e.mtime.slice(0,10))}</td><td>${esc(e.status)}</td><td>${esc(e.label)}</td><td><code>${esc(e.path)}</code></td><td><code>${esc(e.sha256.slice(0,12))}</code></td></tr>`).join('')}</tbody></table><h3>Next safe commands</h3><pre>${esc(s.commands.join('\n'))}</pre></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies progress ledger</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#ddd}section{border:1px solid #333;padding:18px;margin:18px 0;background:#181818}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #333;padding:6px;text-align:left}code,pre{background:#0b0b0b;color:#cfc;padding:2px 4px}a{color:#9cf}</style></head><body><h1>Normies progress ledger</h1><p>Generated ${esc(packet.summary.generatedAt)} for ${esc(packet.summary.selector)}. Local-only, no signing, no broadcasts.</p>${sections}</body></html>\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestJson(CENSUS_DIR);
    if (!census) throw new Error('No census snapshot found under data/census');
    const rows = censusRows(census.data);
    const watchlist = readJson(WATCHLIST_FILE, { tokens: [] });
    const watchlistTokens = Array.isArray(watchlist) ? watchlist : (watchlist.tokens || watchlist.tokenIds || []);
    const selected = selectRows(opts, rows, watchlistTokens);
    const packet = buildProgressLedger({ agents: selected.rows, selector: selected.selector, outDir: opts.out, maxItems: opts.maxItems });
    if (opts.json) console.log(JSON.stringify({ summary: packet.summary, outputs: packet.outputs }, null, 2));
    else {
      console.log(`Progress ledger: ${packet.outputs.markdown}`);
      console.log(`Indexed ${packet.summary.packetCount} packets for ${packet.summary.agentCount} agent(s).`);
      console.log(`Status: ${packet.summary.ready} READY / ${packet.summary.review} REVIEW / ${packet.summary.block} BLOCK`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

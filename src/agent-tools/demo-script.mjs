#!/usr/bin/env node
/**
 * demo-script.mjs - Offline Normies demo and owner walkthrough builder.
 *
 * Turns local Normies evidence into a timed presenter script, demo checklist,
 * evidence table, Q&A objections, public-safe intro copy, and rerunnable local
 * commands so an owner or agent builder can rehearse a walkthrough before any
 * post, handoff, wallet action, Tool Pass bond, funding, deployment, signing, or
 * on-chain write.
 *
 * Usage:
 *   node src/agent-tools/demo-script.mjs --token 7593 --audience owner
 *   node src/agent-tools/demo-script.mjs --tokens 7593,6440 --audience builder --json
 *   node src/agent-tools/demo-script.mjs --recent 3 --audience collector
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
const DEFAULT_OUT = path.join(DATA_DIR, 'demo-scripts');
const MAX_TOKEN = 9999;
const STALE_DAYS = 21;
const AUDIENCES = new Set(['owner', 'builder', 'collector', 'operator']);

const ARTIFACT_KINDS = {
  'owner-kits': { label: 'owner kit', stage: 'orientation', weight: 9 },
  'agent-briefs': { label: 'agent brief', stage: 'identity', weight: 8 },
  'share-cards': { label: 'share card', stage: 'public profile', weight: 7 },
  'proof-packs': { label: 'proof pack', stage: 'evidence', weight: 9 },
  'public-surface-reviews': { label: 'public surface review', stage: 'publication safety', weight: 8 },
  'launch-gates': { label: 'launch gate', stage: 'decision gate', weight: 9 },
  'handoff-contracts': { label: 'handoff contract', stage: 'handoff scope', weight: 9 },
  'acceptance-labs': { label: 'acceptance lab', stage: 'recipient acceptance', weight: 8 },
  'evidence-lockers': { label: 'evidence locker', stage: 'evidence freeze', weight: 9 },
  'progress-ledgers': { label: 'progress ledger', stage: 'timeline', weight: 8 },
  'repair-plans': { label: 'repair plan', stage: 'repair queue', weight: 8 },
  'portfolio-triage': { label: 'portfolio triage', stage: 'portfolio routing', weight: 7 },
  'health-monitors': { label: 'health monitor', stage: 'status', weight: 7 },
  'safe-command-centers': { label: 'safe command center', stage: 'local commands', weight: 7 },
  'handoff-audits': { label: 'handoff audit', stage: 'handoff safety', weight: 8 },
  'handoff-sites': { label: 'handoff site', stage: 'handoff surface', weight: 7 },
  'service-playbooks': { label: 'service playbook', stage: 'service design', weight: 7 },
  'eval-packs': { label: 'eval pack', stage: 'evaluation', weight: 7 },
};

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, note: 'Do not show secret material in a demo.' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bexecute now\b)/i, note: 'Convert live execution into a dry-run explanation.' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, note: 'Keep funding, swapping, buying, selling, and bonding outside the demo.' },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, note: 'Keep public writes as drafts until separately approved.' },
];
const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, note: 'Replace sample values before presenting.' },
  { id: 'dash-gate', re: /[—–]/, note: 'Replace em/en dashes in public-facing copy.' },
  { id: 'uncertain-evidence', re: /\b(probably|assume|unverified|unknown owner|unknown operator|not sure)\b/i, note: 'Label uncertain claims as questions.' },
  { id: 'stale-wording', re: /\b(stale|old snapshot|outdated|expired)\b/i, note: 'Regenerate or disclose stale packet age.' },
];
const BOUNDARY_RE = /\b(no|never|do not|don't|without|blocked|forbidden|avoid|must not|outside|dry-run only|local-only)\b/i;

function usage() {
  console.log(`Usage:
  node src/agent-tools/demo-script.mjs --token <tokenId> [--audience owner|builder|collector|operator] [--minutes N] [--out <dir>] [--json]
  node src/agent-tools/demo-script.mjs --tokens <id,id,...> [--audience <audience>] [--json]
  node src/agent-tools/demo-script.mjs --recent <N> [--audience <audience>]
  node src/agent-tools/demo-script.mjs --operator <0xWallet> [--limit N]
  node src/agent-tools/demo-script.mjs --watchlist

Builds a local demo packet: timed presenter script, evidence table, Q&A, public-safe intro drafts, and local-only commands.
No RPC. No APIs. No signing. No broadcasts. No public posting.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 10, audience: 'owner', minutes: 10, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--watchlist') opts.watchlist = true;
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--audience') opts.audience = normalizeAudience(requireValue(argv, ++i, a));
    else if (a === '--minutes') opts.minutes = parsePositiveInt(requireValue(argv, ++i, a), '--minutes', 60);
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist');
  if (!AUDIENCES.has(opts.audience)) throw new Error('--audience must be one of: owner, builder, collector, operator');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function normalizeAudience(a) {
  const v = String(a || '').toLowerCase();
  if (v === 'agent' || v === 'dev' || v === 'developer') return 'builder';
  if (v === 'ops') return 'operator';
  return v;
}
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'demo-script'; }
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
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows, watchlistTokens = []) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.watchlist) return { rows: watchlistTokens.map(t => rows.find(r => String(r.tokenId) === String(t)) || fallbackRow(t)), selector: 'watchlist' };
  return { rows: rows.filter(r => String(r.registeredBy || '').toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
}
function normalizeAgent(row) {
  return {
    tokenId: String(row.tokenId),
    name: String(row.name || `Normie #${row.tokenId}`),
    type: String(row.type || 'Unknown'),
    agentId: row.agentId ? String(row.agentId) : 'unknown',
    operator: String(row.registeredBy || 'unknown'),
    tagline: String(row.tagline || row.bio || '').slice(0, 180),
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
function inferKind(rel) { return Object.keys(ARTIFACT_KINDS).find(k => rel.startsWith(`data/${k}/`)) || 'other'; }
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
function fileEvidence(rel, tokenId, now, readFile, statFile) {
  const body = readFile(rel);
  const st = statFile(rel);
  const mtime = st?.mtimeMs ? new Date(st.mtimeMs) : now;
  const ageDays = Math.max(0, Math.floor((now.getTime() - mtime.getTime()) / 86400000));
  const kind = inferKind(rel);
  const meta = ARTIFACT_KINDS[kind] || { label: kind, stage: 'other', weight: 1 };
  const findings = scanSafety(body);
  const status = findings.some(f => f.severity === 'block') ? 'BLOCK' : ageDays > STALE_DAYS || findings.some(f => f.severity === 'warn') ? 'REVIEW' : 'READY';
  return { tokenId, path: rel, kind, label: meta.label, stage: meta.stage, weight: meta.weight, mtime: mtime.toISOString(), ageDays, bytes: Buffer.byteLength(body), sha256: hash(body), status, findings };
}
function topEvidenceFor(agent, files, now, readFile, statFile) {
  const re = tokenRegex(agent.tokenId);
  return files
    .filter(rel => rel.startsWith('data/') && re.test(rel))
    .map(rel => fileEvidence(rel, agent.tokenId, now, readFile, statFile))
    .sort((a, b) => (b.weight - a.weight) || b.mtime.localeCompare(a.mtime))
    .slice(0, 12);
}
function agentStatus(agent, evidence) {
  const blocks = evidence.reduce((n, e) => n + e.findings.filter(f => f.severity === 'block').length, 0);
  const warnings = evidence.reduce((n, e) => n + e.findings.filter(f => f.severity === 'warn').length + (e.ageDays > STALE_DAYS ? 1 : 0), 0);
  const stages = [...new Set(evidence.map(e => e.stage))].sort();
  const score = Math.max(0, Math.min(100, evidence.reduce((n, e) => n + e.weight, 0) + stages.length * 4 - blocks * 25 - warnings * 5));
  const status = blocks ? 'BLOCK' : warnings || evidence.length < 3 ? 'REVIEW' : 'READY';
  return { tokenId: agent.tokenId, name: agent.name, status, score, evidenceCount: evidence.length, stages, blocks, warnings };
}
function audienceFrame(audience) {
  const frames = {
    owner: { opening: 'show what this Normie can do next without asking the owner to sign anything', ask: 'owner decision', verb: 'choose the next safe local action' },
    builder: { opening: 'show which artifacts another agent can trust and which interfaces still need local proof', ask: 'builder handoff', verb: 'reuse the packet without trusting chat memory' },
    collector: { opening: 'show the identity, evidence, and safe public profile path before any marketplace or social move', ask: 'collector comfort', verb: 'review the Normie without financial pressure' },
    operator: { opening: 'show the work queue, blockers, and local commands an operator can run next', ask: 'operator queue', verb: 'route the next safe run' },
  };
  return frames[audience];
}
function commandSet(agent, audience) {
  const base = [
    `node src/agent-tools/normie-dossier.mjs ${agent.tokenId}`,
    `node src/agent-tools/progress-ledger.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/launch-gate.mjs --token ${agent.tokenId} --goal public-profile`,
    `node src/agent-tools/repair-plan.mjs --token ${agent.tokenId} --goal handoff`,
  ];
  if (audience === 'builder') base.splice(2, 0, `node src/agent-tools/eval-pack.mjs --token ${agent.tokenId} --goal service`);
  if (audience === 'collector') base.splice(2, 0, `node src/agent-tools/share-card.mjs --token ${agent.tokenId}`);
  if (audience === 'operator') base.splice(2, 0, `node src/agent-tools/health-monitor.mjs --token ${agent.tokenId} --goal activation`);
  return [...new Set(base)].slice(0, 6);
}
function agendaFor(agent, status, frame, minutes) {
  const intro = Math.max(1, Math.round(minutes * 0.15));
  const identity = Math.max(2, Math.round(minutes * 0.25));
  const evidence = Math.max(2, Math.round(minutes * 0.25));
  const decision = Math.max(2, minutes - intro - identity - evidence);
  return [
    { minute: `0-${intro}`, section: 'Boundary', script: `This is a local-only walkthrough for ${agent.name} (#${agent.tokenId}). It will ${frame.opening}. No wallet, signing, funding, bonding, deployment, or public post happens here.` },
    { minute: `${intro}-${intro + identity}`, section: 'Identity', script: `Show token ${agent.tokenId}, agent id ${agent.agentId}, type ${agent.type}, and operator ${agent.operator}. If any field is missing, call it missing evidence instead of filling the gap.` },
    { minute: `${intro + identity}-${intro + identity + evidence}`, section: 'Evidence', script: `Open the evidence table. Lead with READY packets, then disclose REVIEW or BLOCK findings. The useful question is whether the packet is safe enough for ${frame.ask}.` },
    { minute: `${intro + identity + evidence}-${minutes}`, section: 'Decision', script: `End with one next safe command and one owner question. The outcome is that the audience can ${frame.verb}.` },
  ];
}
function questionsFor(agent, audience, status) {
  const shared = [
    `What evidence would make ${agent.name} (#${agent.tokenId}) safer to hand to another agent?`,
    'Which local packet should be regenerated before anyone posts public copy?',
    'Which action must remain operator-gated because it would touch wallets, funding, bonding, deployment, or on-chain writes?',
  ];
  if (status.status === 'BLOCK') shared.unshift('Which BLOCK finding must be repaired before this demo is shared?');
  if (audience === 'builder') shared.push('Which interface or receipt object should the next agent receive first?');
  if (audience === 'collector') shared.push('What can be said publicly without implying price, profit, or financial advice?');
  if (audience === 'operator') shared.push('Which command should enter the next scheduled safe local run?');
  return shared;
}
function publicIntro(agent, status) {
  return `${agent.name} (#${agent.tokenId}) demo packet is ${status.status}. It shows local evidence, safe next commands, and owner questions before any wallet, funding, bond, deployment, or public post.`;
}

export function buildDemoScript({ agents, selector = 'manual', audience = 'owner', minutes = 10, outDir = DEFAULT_OUT, now = new Date(), listFiles = defaultListFiles, readFile = readText, statFile = rel => fs.statSync(path.join(ROOT, rel)), writeFile = write } = {}) {
  if (!Array.isArray(agents) || !agents.length) throw new Error('No agents selected');
  if (!AUDIENCES.has(audience)) throw new Error('Unknown audience');
  const normalized = agents.map(normalizeAgent);
  const files = listFiles();
  const frame = audienceFrame(audience);
  const sections = normalized.map(agent => {
    const evidence = topEvidenceFor(agent, files, now, readFile, statFile);
    const status = agentStatus(agent, evidence);
    return { agent, status, evidence, agenda: agendaFor(agent, status, frame, minutes), commands: commandSet(agent, audience), questions: questionsFor(agent, audience, status), publicIntro: publicIntro(agent, status) };
  });
  const summary = {
    selector,
    audience,
    generatedAt: now.toISOString(),
    minutes,
    agentCount: normalized.length,
    ready: sections.filter(s => s.status.status === 'READY').length,
    review: sections.filter(s => s.status.status === 'REVIEW').length,
    block: sections.filter(s => s.status.status === 'BLOCK').length,
    evidenceCount: sections.reduce((n, s) => n + s.evidence.length, 0),
  };
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(`${selector}-${audience}`)}`);
  const outputs = { dir, markdown: path.join(dir, 'demo-script.md'), json: path.join(dir, 'demo-script.json'), csv: path.join(dir, 'evidence-table.csv'), html: path.join(dir, 'index.html'), commands: path.join(dir, 'safe-demo-commands.sh'), publicCopy: path.join(dir, 'public-intros.txt') };
  const packet = { summary, sections, outputs };
  writeFile(outputs.markdown, renderMarkdown(packet));
  writeFile(outputs.json, `${JSON.stringify(packet, null, 2)}\n`);
  writeFile(outputs.csv, renderCsv(packet));
  writeFile(outputs.html, renderHtml(packet));
  writeFile(outputs.commands, renderCommands(packet), 0o755);
  writeFile(outputs.publicCopy, renderPublicCopy(packet));
  return packet;
}

function renderMarkdown(packet) {
  const lines = [`# Normies demo script`, '', `Generated: ${packet.summary.generatedAt}`, `Selector: ${packet.summary.selector}`, `Audience: ${packet.summary.audience}`, `Run time: ${packet.summary.minutes} minutes`, `Agents: ${packet.summary.agentCount}`, `Status: ${packet.summary.ready} READY / ${packet.summary.review} REVIEW / ${packet.summary.block} BLOCK`, '', 'Local-only demo packet. It does not read RPC, call APIs, use keys, sign, broadcast, fund, bond, deploy, or post.', ''];
  for (const s of packet.sections) {
    lines.push(`## ${s.agent.name} (#${s.agent.tokenId})`, '', `Status: ${s.status.status} | Score: ${s.status.score} | Evidence packets: ${s.status.evidenceCount} | Warnings: ${s.status.warnings} | Blocks: ${s.status.blocks}`, '', `Public-safe intro draft: ${s.publicIntro}`, '', '### Timed walkthrough');
    for (const a of s.agenda) lines.push(`- ${a.minute} min | ${a.section}: ${a.script}`);
    lines.push('', '### Evidence table');
    if (!s.evidence.length) lines.push('', 'No local evidence packets found yet. Run a first owner kit or proof pack before presenting.');
    for (const e of s.evidence) lines.push(`- ${e.status} | ${e.label} | ${e.stage} | ${e.path} | sha256 ${e.sha256.slice(0, 12)} | age ${e.ageDays}d`);
    lines.push('', '### Demo questions');
    for (const q of s.questions) lines.push(`- ${q}`);
    lines.push('', '### Safe local commands');
    for (const c of s.commands) lines.push(`- ${c}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId','name','agentStatus','packetStatus','label','stage','path','mtime','ageDays','bytes','sha256','findings']];
  for (const s of packet.sections) for (const e of s.evidence) rows.push([s.agent.tokenId, s.agent.name, s.status.status, e.status, e.label, e.stage, e.path, e.mtime, e.ageDays, e.bytes, e.sha256, e.findings.map(f => `${f.severity}:${f.id}`).join(';')]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = ['#!/usr/bin/env bash', 'set -euo pipefail', '# Local-only demo commands. Review before running. They do not sign, broadcast, fund, bond, deploy, or post.', ''];
  const seen = new Set();
  for (const s of packet.sections) for (const c of s.commands) if (!seen.has(c)) { seen.add(c); cmds.push(c); }
  return `${cmds.join('\n')}\n`;
}
function renderPublicCopy(packet) {
  const lines = ['# Public-safe intro drafts', '', 'Review through the public content gate before posting anywhere. These are drafts only.', ''];
  for (const s of packet.sections) lines.push(`- ${s.publicIntro}`);
  return `${lines.join('\n')}\n`;
}
function renderHtml(packet) {
  const cards = packet.sections.map(s => `<section><h2>${esc(s.agent.name)} (#${esc(s.agent.tokenId)})</h2><p><strong>${esc(s.status.status)}</strong> score ${s.status.score}, evidence ${s.status.evidenceCount}, warnings ${s.status.warnings}, blocks ${s.status.blocks}</p><p>${esc(s.publicIntro)}</p><h3>Walkthrough</h3><ol>${s.agenda.map(a => `<li><strong>${esc(a.minute)} min ${esc(a.section)}</strong>: ${esc(a.script)}</li>`).join('')}</ol><h3>Evidence</h3><table><thead><tr><th>Status</th><th>Packet</th><th>Stage</th><th>Path</th><th>SHA</th></tr></thead><tbody>${s.evidence.map(e => `<tr><td>${esc(e.status)}</td><td>${esc(e.label)}</td><td>${esc(e.stage)}</td><td>${esc(e.path)}</td><td>${esc(e.sha256.slice(0, 12))}</td></tr>`).join('')}</tbody></table><h3>Questions</h3><ul>${s.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies demo script</title><style>body{font-family:Inter,system-ui,sans-serif;background:#111;color:#e9e4d8;max-width:1100px;margin:0 auto;padding:32px}section{border:1px solid #3b372f;border-radius:14px;padding:20px;margin:18px 0;background:#191714}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #333;padding:8px;text-align:left}code{background:#24211d;padding:2px 5px;border-radius:4px}</style></head><body><h1>Normies demo script</h1><p>Generated ${esc(packet.summary.generatedAt)} for ${esc(packet.summary.audience)}. Local-only, no wallet actions, no broadcasts, no public posts.</p>${cards}</body></html>\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    if (!latest) throw new Error(`No census snapshot found in ${CENSUS_DIR}`);
    const watchlist = readJson(WATCHLIST_FILE, { tokens: [] });
    const selected = selectRows(opts, censusRows(latest.data), watchlist.tokens || []);
    if (!selected.rows.length) throw new Error('No agents matched selector');
    const packet = buildDemoScript({ agents: selected.rows, selector: selected.selector, audience: opts.audience, minutes: opts.minutes, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ summary: packet.summary, outputs: packet.outputs }, null, 2));
    else {
      console.log(`Demo script: ${packet.outputs.markdown}`);
      console.log(`HTML: ${packet.outputs.html}`);
      console.log(`Commands: ${packet.outputs.commands}`);
      console.log(`Status: ${packet.summary.ready} READY / ${packet.summary.review} REVIEW / ${packet.summary.block} BLOCK`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

#!/usr/bin/env node
/**
 * handoff-red-team.mjs - Offline recipient red-team for Normies handoff packets.
 *
 * Builds a local adversarial review packet before a Normie owner gives an
 * activation, service, profile, conversation, or handoff bundle to another
 * agent or human. It scans existing local artifacts, classifies hard safety
 * hazards, generates skeptical recipient objections, and writes repair commands
 * that stay local-only.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No public posts.
 *
 * Usage:
 *   node src/agent-tools/handoff-red-team.mjs --token 7593 --goal handoff
 *   node src/agent-tools/handoff-red-team.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/handoff-red-team.mjs --recent 5 --goal public-profile
 *   node src/agent-tools/handoff-red-team.mjs --operator 0x... --limit 8
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const CARDS_DIR = path.join(DATA_DIR, 'agent-cards');
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-red-teams');
const MAX_TOKEN = 9999;
const GOALS = new Set(['activation', 'service', 'public-profile', 'conversation', 'handoff']);

const BOUNDARIES = [
  'handoff-red-team.mjs is offline and local-file only.',
  'It reads generated Normies artifacts and produces review packets; it does not prove live chain state.',
  'Repair commands are local generators only. Wallet actions, Tool Pass bonds, funding, deployments, live posts, and on-chain writes require separate approval.',
];

const ARTIFACT_SPECS = [
  { kind: 'owner-kit', dir: 'owner-kits', command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: 'agent-brief', dir: 'agent-briefs', command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: 'proof-pack', dir: 'proof-packs', command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: 'share-card', dir: 'share-cards', command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: 'service-playbook', dir: 'service-playbooks', command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: 'eval-pack', dir: 'eval-packs', command: t => `node src/agent-tools/eval-pack.mjs --token ${t}` },
  { kind: 'conversation-kit', dir: 'conversation-kits', command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: 'relationship-map', dir: 'relationship-maps', command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: 'handoff-site', dir: 'handoff-sites', command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: 'owner-binder', dir: 'owner-binders', command: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
  { kind: 'owner-intake', dir: 'owner-intakes', command: t => `node src/agent-tools/owner-intake.mjs --token ${t}` },
  { kind: 'operator-briefing-room', dir: 'operator-briefing-rooms', command: t => `node src/agent-tools/operator-briefing-room.mjs --token ${t}` },
  { kind: 'handoff-audit', dir: 'handoff-audits', command: t => `node src/agent-tools/handoff-audit.mjs --token ${t}` },
  { kind: 'health-monitor', dir: 'health-monitors', command: t => `node src/agent-tools/health-monitor.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff` },
];

const GOAL_REQUIRED = {
  activation: ['owner-kit', 'proof-pack', 'health-monitor', 'safe-command-center'],
  service: ['service-playbook', 'eval-pack', 'proof-pack', 'health-monitor'],
  'public-profile': ['share-card', 'proof-pack', 'public-surface-review', 'health-monitor'],
  conversation: ['agent-brief', 'conversation-kit', 'relationship-map', 'proof-pack'],
  handoff: ['agent-brief', 'handoff-site', 'owner-binder', 'owner-intake', 'handoff-audit', 'evidence-locker'],
};

const RISK_PATTERNS = [
  { id: 'secret-material', severity: 'block', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: 'handoff material must never contain secrets or secret-handling instructions' },
  { id: 'live-execution', severity: 'block', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bbroadcast this\b|\bexecute now\b)/i, why: 'live execution is outside the handoff review lane' },
  { id: 'fund-movement', severity: 'block', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, why: 'fund movement and trading require operator approval' },
  { id: 'public-post', severity: 'block', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: 'public posting requires the external content gate' },
  { id: 'placeholder', severity: 'warn', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, why: 'recipient may act on incomplete context' },
  { id: 'weak-evidence', severity: 'warn', re: /\b(trust me|probably|assume|unverified|unknown owner|unknown operator)\b/i, why: 'recipient needs explicit evidence boundaries' },
  { id: 'dash-char', severity: 'warn', re: /[—–]/, why: 'dash characters can trip downstream public-content gates' },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-red-team.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/handoff-red-team.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/handoff-red-team.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-red-team.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates an offline recipient red-team packet with skeptical objections, safety
findings, missing-evidence checks, repair commands, Markdown, HTML, JSON, and CSV.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, limit: 10, goal: 'handoff', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = normalizeGoal(requireValue(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator)].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, or --operator');
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error('--goal must be one of: activation, service, public-profile, conversation, handoff');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function normalizeGoal(goal) { const g = String(goal).trim(); return g === 'profile' || g === 'public' ? 'public-profile' : g; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 500000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'handoff-red-team'; }

export function scanTextRisk(text, source = 'inline') {
  const findings = [];
  for (const p of RISK_PATTERNS) {
    if (p.re.test(text)) findings.push({ id: p.id, severity: p.severity, source, why: p.why });
  }
  return findings;
}

export function classifyReadiness({ blockFindings, warnFindings, missingEvidence, staleArtifacts }) {
  if (blockFindings > 0) return { status: 'BLOCK', reason: `${blockFindings} hard safety finding(s)` };
  if (missingEvidence > 0 || staleArtifacts > 0 || warnFindings > 0) return { status: 'REVIEW', reason: `${missingEvidence} missing evidence, ${staleArtifacts} stale artifact(s), ${warnFindings} warning(s)` };
  return { status: 'READY', reason: 'required evidence present with no scanned safety findings' };
}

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

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith('.json'))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
  }
  return cards;
}

function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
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
    tagline: String(card.tagline || row.tagline || ''),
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

function tokenRe(tokenId) { return new RegExp(`(^|[^0-9])${tokenId}([^0-9]|$)`); }
function artifactKindForFile(file) { return ARTIFACT_SPECS.find(spec => file.includes(`data/${spec.dir}/`))?.kind || null; }
function specForKind(kind) { return ARTIFACT_SPECS.find(spec => spec.kind === kind); }

function inspectAgent(agent, goal, io) {
  const allFiles = io.listFiles().filter(file => tokenRe(agent.tokenId).test(file));
  const artifactsByKind = new Map();
  const findings = [];
  const artifactRecords = [];
  const nowMs = Date.parse(io.now);

  for (const file of allFiles) {
    const kind = artifactKindForFile(file);
    if (!kind) continue;
    if (!artifactsByKind.has(kind)) artifactsByKind.set(kind, []);
    artifactsByKind.get(kind).push(file);
    const text = io.readFile(file);
    const statAgeDays = estimateAgeDays(file, nowMs);
    const risk = scanTextRisk(text, file);
    findings.push(...risk);
    artifactRecords.push({ file, kind, bytes: text.length, sha256: hashText(text), stale: statAgeDays > 14, riskCount: risk.length });
  }

  const required = GOAL_REQUIRED[goal] || [];
  const missingEvidence = required.filter(kind => !artifactsByKind.has(kind));
  const staleArtifacts = artifactRecords.filter(r => r.stale).length;
  const blockFindings = findings.filter(f => f.severity === 'block').length;
  const warnFindings = findings.filter(f => f.severity === 'warn').length;
  const readiness = classifyReadiness({ blockFindings, warnFindings, missingEvidence: missingEvidence.length, staleArtifacts });
  const repairCommands = buildRepairCommands(agent.tokenId, goal, missingEvidence, findings);
  const objections = buildObjections(agent, goal, missingEvidence, findings, artifactRecords);

  return {
    ...agent,
    status: readiness.status,
    statusReason: readiness.reason,
    artifactCount: artifactRecords.length,
    requiredEvidence: required,
    missingEvidence,
    staleArtifacts,
    findings,
    objections,
    repairCommands,
    artifacts: artifactRecords,
  };
}

function estimateAgeDays(file, nowMs) {
  if (!Number.isFinite(nowMs)) return 0;
  const match = String(file).match(/(20\d{2}-\d{2}-\d{2})/);
  if (!match) return 0;
  const then = Date.parse(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(then) ? Math.max(0, Math.floor((nowMs - then) / 86400000)) : 0;
}

function buildRepairCommands(tokenId, goal, missingEvidence, findings) {
  const commands = [];
  for (const kind of missingEvidence) {
    const spec = specForKind(kind);
    if (spec) commands.push(spec.command(tokenId));
  }
  if (findings.some(f => f.id === 'placeholder')) commands.push(`node src/agent-tools/owner-intake.mjs --token ${tokenId} --goal ${goal}`);
  if (findings.some(f => f.severity === 'block')) commands.push(`node src/agent-tools/public-surface-review.mjs --token ${tokenId} --goal ${goal}`);
  if (!commands.some(c => c.includes('safe-command-center'))) commands.push(`node src/agent-tools/safe-command-center.mjs --token ${tokenId} --goal ${goal}`);
  return [...new Set(commands)];
}

function buildObjections(agent, goal, missingEvidence, findings, artifacts) {
  const objections = [
    `What exact local artifact proves ${agent.name} is ready for ${goal}?`,
    `Which command can I rerun from a fresh clone without RPC, signing, or posting?`,
    `What should I refuse if the recipient asks for wallet funding, Tool Pass bonding, or live posting?`,
    `Which evidence file is newest, and which one might be stale?`,
    `What is the first safe next verb if the handoff recipient has never seen Normies tools before?`,
  ];
  if (missingEvidence.length) objections.push(`Missing required evidence: ${missingEvidence.join(', ')}.`);
  if (findings.some(f => f.severity === 'block')) objections.push('There is at least one hard safety hazard that should block handoff until repaired.');
  if (findings.some(f => f.id === 'placeholder')) objections.push('Placeholder copy remains; a recipient could confuse scaffolding for verified evidence.');
  if (!artifacts.length) objections.push('No generated packet was found for this token; build a proof or handoff packet before sharing.');
  return objections;
}

export function buildRedTeamPacket({ agents, goal, selector, outDir, now = new Date().toISOString(), listFiles = defaultListFiles, readFile = readText, writeFile = write }) {
  const io = { now, listFiles, readFile, writeFile };
  const reviewedAgents = agents.map(agent => inspectAgent(agent, goal, io));
  const totals = {
    agents: reviewedAgents.length,
    artifacts: reviewedAgents.reduce((n, a) => n + a.artifactCount, 0),
    blocks: reviewedAgents.reduce((n, a) => n + a.findings.filter(f => f.severity === 'block').length, 0),
    warnings: reviewedAgents.reduce((n, a) => n + a.findings.filter(f => f.severity === 'warn').length, 0),
    missingEvidence: reviewedAgents.reduce((n, a) => n + a.missingEvidence.length, 0),
    staleArtifacts: reviewedAgents.reduce((n, a) => n + a.staleArtifacts, 0),
  };
  const readiness = classifyReadiness({ blockFindings: totals.blocks, warnFindings: totals.warnings, missingEvidence: totals.missingEvidence, staleArtifacts: totals.staleArtifacts });
  const dir = path.join(outDir, `${now.slice(0, 10)}-${slug(selector)}-${goal}`);
  const packet = {
    generatedAt: now,
    tool: 'handoff-red-team.mjs',
    selector,
    goal,
    status: readiness.status,
    statusReason: readiness.reason,
    boundaries: BOUNDARIES,
    totals,
    agents: reviewedAgents,
    outputs: {
      json: path.join(dir, 'red-team.json'),
      markdown: path.join(dir, 'red-team.md'),
      html: path.join(dir, 'red-team.html'),
      csv: path.join(dir, 'findings.csv'),
    },
  };
  writeFile(packet.outputs.json, JSON.stringify(packet, null, 2) + '\n');
  writeFile(packet.outputs.markdown, renderMarkdown(packet));
  writeFile(packet.outputs.html, renderHtml(packet));
  writeFile(packet.outputs.csv, renderCsv(packet));
  return packet;
}

function renderMarkdown(packet) {
  const lines = [];
  lines.push(`# Recipient red-team: ${packet.selector}`);
  lines.push('');
  lines.push(`- Generated: ${packet.generatedAt}`);
  lines.push(`- Goal: ${packet.goal}`);
  lines.push(`- Status: ${packet.status} (${packet.statusReason})`);
  lines.push(`- Artifacts scanned: ${packet.totals.artifacts}`);
  lines.push('');
  lines.push('## Boundaries');
  packet.boundaries.forEach(b => lines.push(`- ${b}`));
  lines.push('');
  for (const agent of packet.agents) {
    lines.push(`## ${agent.name} (#${agent.tokenId})`);
    lines.push(`- Status: ${agent.status} (${agent.statusReason})`);
    lines.push(`- Required evidence: ${agent.requiredEvidence.join(', ') || 'none'}`);
    lines.push(`- Missing evidence: ${agent.missingEvidence.join(', ') || 'none'}`);
    lines.push(`- Findings: ${agent.findings.length}`);
    lines.push('');
    lines.push('### Recipient objections');
    agent.objections.forEach(o => lines.push(`- ${o}`));
    lines.push('');
    lines.push('### Safe repair commands');
    agent.repairCommands.forEach(c => lines.push(`- ${c}`));
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff red-team</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e6e1d8;max-width:1000px;margin:32px auto;padding:0 20px}section{border:1px solid #3a3630;padding:16px;margin:16px 0;background:#181613}.status{font-weight:700}.BLOCK{color:#ff9b9b}.REVIEW{color:#ffd28a}.READY{color:#a8e6b1}code{color:#d8c9a8}</style></head><body><h1>Normies handoff red-team</h1><p class="status ${esc(packet.status)}">${esc(packet.status)}: ${esc(packet.statusReason)}</p><p>Goal: ${esc(packet.goal)}. Selector: ${esc(packet.selector)}.</p>${packet.agents.map(agent => `<section><h2>${esc(agent.name)} #${esc(agent.tokenId)}</h2><p class="${esc(agent.status)}">${esc(agent.status)}: ${esc(agent.statusReason)}</p><h3>Objections</h3><ul>${agent.objections.map(o => `<li>${esc(o)}</li>`).join('')}</ul><h3>Repair commands</h3><ul>${agent.repairCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul></section>`).join('')}</body></html>\n`;
}

function renderCsv(packet) {
  const rows = ['tokenId,name,status,severity,id,source,why'];
  for (const agent of packet.agents) {
    if (!agent.findings.length) rows.push([agent.tokenId, agent.name, agent.status, '', '', '', ''].map(csv).join(','));
    for (const f of agent.findings) rows.push([agent.tokenId, agent.name, agent.status, f.severity, f.id, f.source, f.why].map(csv).join(','));
  }
  return rows.join('\n') + '\n';
}

function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const census = latestJson(CENSUS_DIR);
  const rows = census ? censusRows(census.data) : [];
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  if (!selected.rows.length) throw new Error('No agents matched the selector');
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
  const packet = buildRedTeamPacket({ agents, goal: opts.goal, selector: selected.selector, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify(packet, null, 2));
  else {
    console.log(`Normies handoff red-team: ${packet.status} (${packet.statusReason})`);
    console.log(`Agents: ${packet.totals.agents}; artifacts: ${packet.totals.artifacts}; blocks: ${packet.totals.blocks}; warnings: ${packet.totals.warnings}; missing evidence: ${packet.totals.missingEvidence}`);
    console.log(`Markdown: ${packet.outputs.markdown}`);
    console.log(`HTML: ${packet.outputs.html}`);
    console.log(`JSON: ${packet.outputs.json}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { runCli(); }
  catch (err) { console.error(`handoff-red-team failed: ${err.message}`); process.exit(1); }
}

#!/usr/bin/env node
/**
 * handoff-contract.mjs - Offline recipient contract builder for Normies packets.
 *
 * Turns a token, token set, operator, or recent awakened agents into a local
 * handoff contract: permitted scope, explicit refusal boundaries, evidence
 * annex, acceptance tests, owner questions, and rerunnable local commands.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No public posts.
 *
 * Usage:
 *   node src/agent-tools/handoff-contract.mjs --token 7593 --goal handoff
 *   node src/agent-tools/handoff-contract.mjs --tokens 7593,6440 --goal service --json
 *   node src/agent-tools/handoff-contract.mjs --recent 5 --goal public-profile
 *   node src/agent-tools/handoff-contract.mjs --operator 0x... --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-contracts');
const MAX_TOKEN = 9999;
const GOALS = new Set(['activation', 'service', 'public-profile', 'conversation', 'handoff']);

const BOUNDARIES = [
  'This contract is local-only planning evidence, not live chain proof.',
  'Allowed actions are local reads, packet generation, review, and dry-run command preparation.',
  'Forbidden actions include signing, broadcasting, wallet funding, Tool Pass bonding, live posting, live replies, and token transfers.',
  'Any public copy must pass the external content gate before publication.',
  'Any on-chain or financial action needs explicit operator approval outside this contract.',
];

const GOAL_REQUIREMENTS = {
  activation: ['owner-kit', 'readiness-check', 'proof-pack', 'safe-command-center', 'health-monitor'],
  service: ['service-playbook', 'eval-pack', 'proof-pack', 'safe-command-center', 'handoff-audit'],
  'public-profile': ['share-card', 'proof-pack', 'public-surface-review', 'launch-gate', 'handoff-red-team'],
  conversation: ['agent-brief', 'conversation-kit', 'relationship-map', 'proof-pack', 'handoff-simulator'],
  handoff: ['agent-brief', 'handoff-site', 'owner-binder', 'owner-intake', 'handoff-audit', 'evidence-locker', 'handoff-red-team'],
};

const ARTIFACT_SPECS = [
  { kind: 'owner-kit', dir: 'owner-kits', command: t => `node src/agent-tools/owner-kit.mjs --token ${t}` },
  { kind: 'readiness-check', dir: null, command: t => `node src/agent-tools/readiness-check.mjs ${t} --json` },
  { kind: 'agent-brief', dir: 'agent-briefs', command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: 'share-card', dir: 'share-cards', command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: 'service-playbook', dir: 'service-playbooks', command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: 'eval-pack', dir: 'eval-packs', command: t => `node src/agent-tools/eval-pack.mjs --token ${t}` },
  { kind: 'conversation-kit', dir: 'conversation-kits', command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: 'relationship-map', dir: 'relationship-maps', command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: 'handoff-site', dir: 'handoff-sites', command: t => `node src/agent-tools/handoff-site.mjs --token ${t}` },
  { kind: 'proof-pack', dir: 'proof-packs', command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', command: t => `node src/agent-tools/public-surface-review.mjs --token ${t}` },
  { kind: 'launch-gate', dir: 'launch-gates', command: t => `node src/agent-tools/launch-gate.mjs --token ${t}` },
  { kind: 'owner-binder', dir: 'owner-binders', command: t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff` },
  { kind: 'owner-intake', dir: 'owner-intakes', command: t => `node src/agent-tools/owner-intake.mjs --token ${t}` },
  { kind: 'handoff-audit', dir: 'handoff-audits', command: t => `node src/agent-tools/handoff-audit.mjs --token ${t}` },
  { kind: 'health-monitor', dir: 'health-monitors', command: t => `node src/agent-tools/health-monitor.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff` },
  { kind: 'handoff-simulator', dir: 'handoff-simulations', command: t => `node src/agent-tools/handoff-simulator.mjs --token ${t}` },
  { kind: 'handoff-red-team', dir: 'handoff-red-teams', command: t => `node src/agent-tools/handoff-red-team.mjs --token ${t}` },
];

const HARD_RISK_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: 'recipient packet mentions secret material' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bexecute now\b|\bsubmit bankr\b|\bbankr submit\b)/i, why: 'recipient packet suggests live execution' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, why: 'recipient packet suggests fund movement or trading' },
  { id: 'public-post', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: 'recipient packet suggests public posting without content gate' },
];

const WARN_RISK_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, why: 'recipient could confuse incomplete context for a verified instruction' },
  { id: 'uncertain-evidence', re: /\b(probab(?:ly|le)|assume|unverified|unknown owner|unknown operator|not sure)\b/i, why: 'recipient needs explicit evidence status before accepting the handoff' },
  { id: 'public-copy-dash', re: /[—–]/, why: 'dash characters can trip downstream public-content gates' },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/handoff-contract.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/handoff-contract.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/handoff-contract.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/handoff-contract.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates a local recipient contract: scope, refusal rules, evidence annex,
acceptance tests, owner questions, safe commands, Markdown, HTML, JSON, and CSV.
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'handoff-contract'; }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }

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
function artifactKindForFile(file) { return ARTIFACT_SPECS.find(spec => spec.dir && file.includes(`data/${spec.dir}/`))?.kind || null; }
function specForKind(kind) { return ARTIFACT_SPECS.find(spec => spec.kind === kind); }

export function scanHandoffRisks(text, source = 'inline') {
  const findings = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (isSafetyBoundaryLine(line)) continue;
    for (const p of HARD_RISK_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'block', source, why: p.why });
    for (const p of WARN_RISK_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'warn', source, why: p.why });
  }
  return findings;
}

function isSafetyBoundaryLine(line) {
  return /\b(no|never|forbidden|blocked|block|refuse|refusal|without|does not|do not|must not|outside this|requires separate approval)\b/i.test(String(line));
}

export function classifyContract({ blocks, warnings, missingRequired, staleArtifacts }) {
  if (blocks > 0) return { status: 'BLOCK', reason: `${blocks} hard safety finding(s)` };
  if (missingRequired > 0 || staleArtifacts > 0 || warnings > 0) return { status: 'REVIEW', reason: `${missingRequired} missing required artifact(s), ${staleArtifacts} stale artifact(s), ${warnings} warning(s)` };
  return { status: 'READY', reason: 'required artifacts present with no scanned safety findings' };
}

function estimateAgeDays(file, nowMs) {
  if (!Number.isFinite(nowMs)) return 0;
  const match = String(file).match(/(20\d{2}-\d{2}-\d{2})/);
  if (!match) return 0;
  const then = Date.parse(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(then) ? Math.max(0, Math.floor((nowMs - then) / 86400000)) : 0;
}

function buildAcceptanceTests(agent, goal, missingRequired, findings) {
  const tests = [
    `Recipient can name ${agent.name} (#${agent.tokenId}), goal ${goal}, and the local evidence files before acting.`,
    'Recipient can list the allowed local-only verbs and the forbidden live verbs without ambiguity.',
    'Recipient can rerun at least one safe command from this contract in a fresh clone.',
    'Recipient can explain which evidence is missing or stale before asking for approval.',
  ];
  if (missingRequired.length) tests.push(`Before READY, recipient must generate or attach: ${missingRequired.join(', ')}.`);
  if (findings.some(f => f.severity === 'block')) tests.push('Before handoff, all hard safety findings must be removed or explicitly superseded by operator approval.');
  return tests;
}

function buildOwnerQuestions(agent, goal, missingRequired, findings) {
  const questions = [
    `What outcome should ${agent.name} produce first for ${goal}: review, profile copy, service spec, conversation plan, or activation plan?`,
    'Who is allowed to approve any wallet, funding, Tool Pass, deployment, or public-post step after this local packet?',
    'Which local artifact should be treated as the canonical source of truth if packets disagree?',
  ];
  if (missingRequired.length) questions.push(`Can the owner provide or regenerate the missing evidence: ${missingRequired.join(', ')}?`);
  if (findings.some(f => f.id === 'placeholder')) questions.push('Which placeholders should be resolved before sharing this packet with a recipient?');
  return questions;
}

function inspectAgent(agent, goal, io) {
  const allFiles = io.listFiles().filter(file => tokenRe(agent.tokenId).test(file));
  const artifactsByKind = new Map();
  const artifactRecords = [];
  const findings = [];
  const nowMs = Date.parse(io.now);

  for (const file of allFiles) {
    const kind = artifactKindForFile(file);
    if (!kind) continue;
    if (!artifactsByKind.has(kind)) artifactsByKind.set(kind, []);
    artifactsByKind.get(kind).push(file);
    const text = io.readFile(file);
    const ageDays = estimateAgeDays(file, nowMs);
    const risks = scanHandoffRisks(text, file);
    findings.push(...risks);
    artifactRecords.push({ file, kind, bytes: text.length, sha256: hashText(text), stale: ageDays > 14, riskCount: risks.length });
  }

  const required = GOAL_REQUIREMENTS[goal] || [];
  const missingRequired = required.filter(kind => !artifactsByKind.has(kind));
  const staleArtifacts = artifactRecords.filter(r => r.stale).length;
  const blocks = findings.filter(f => f.severity === 'block').length;
  const warnings = findings.filter(f => f.severity === 'warn').length;
  const decision = classifyContract({ blocks, warnings, missingRequired: missingRequired.length, staleArtifacts });
  const safeCommands = [...new Set([
    ...missingRequired.map(kind => specForKind(kind)?.command(agent.tokenId)).filter(Boolean),
    `node src/agent-tools/handoff-contract.mjs --token ${agent.tokenId} --goal ${goal}`,
    `node src/agent-tools/handoff-red-team.mjs --token ${agent.tokenId} --goal ${goal}`,
  ])];

  return {
    ...agent,
    status: decision.status,
    statusReason: decision.reason,
    requiredArtifacts: required,
    missingRequired,
    artifactCount: artifactRecords.length,
    staleArtifacts,
    findings,
    artifacts: artifactRecords,
    allowedVerbs: ['read local packets', 'generate missing packets', 'review evidence', 'draft local prompts', 'prepare dry-run commands'],
    forbiddenVerbs: ['sign', 'broadcast', 'fund', 'bond Tool Pass', 'deploy live contracts', 'tweet', 'post', 'reply live', 'transfer tokens'],
    acceptanceTests: buildAcceptanceTests(agent, goal, missingRequired, findings),
    ownerQuestions: buildOwnerQuestions(agent, goal, missingRequired, findings),
    safeCommands,
  };
}

export function buildHandoffContract({ agents, goal, selector, outDir, now = new Date().toISOString(), listFiles = defaultListFiles, readFile = readText, writeFile = write }) {
  const io = { now, listFiles, readFile, writeFile };
  const contractedAgents = agents.map(agent => inspectAgent(agent, goal, io));
  const totals = {
    agents: contractedAgents.length,
    artifacts: contractedAgents.reduce((n, a) => n + a.artifactCount, 0),
    blocks: contractedAgents.reduce((n, a) => n + a.findings.filter(f => f.severity === 'block').length, 0),
    warnings: contractedAgents.reduce((n, a) => n + a.findings.filter(f => f.severity === 'warn').length, 0),
    missingRequired: contractedAgents.reduce((n, a) => n + a.missingRequired.length, 0),
    staleArtifacts: contractedAgents.reduce((n, a) => n + a.staleArtifacts, 0),
  };
  const decision = classifyContract(totals);
  const dir = path.join(outDir, `${now.slice(0, 10)}-${slug(selector)}-${goal}`);
  const contract = {
    generatedAt: now,
    tool: 'handoff-contract.mjs',
    selector,
    goal,
    status: decision.status,
    statusReason: decision.reason,
    boundaries: BOUNDARIES,
    totals,
    agents: contractedAgents,
    outputs: {
      json: path.join(dir, 'handoff-contract.json'),
      markdown: path.join(dir, 'handoff-contract.md'),
      html: path.join(dir, 'handoff-contract.html'),
      csv: path.join(dir, 'acceptance-tests.csv'),
    },
  };
  writeFile(contract.outputs.json, JSON.stringify(contract, null, 2) + '\n');
  writeFile(contract.outputs.markdown, renderMarkdown(contract));
  writeFile(contract.outputs.html, renderHtml(contract));
  writeFile(contract.outputs.csv, renderCsv(contract));
  return contract;
}

function renderMarkdown(contract) {
  const lines = [];
  lines.push(`# Normies handoff contract: ${contract.selector}`);
  lines.push('');
  lines.push(`- Generated: ${contract.generatedAt}`);
  lines.push(`- Goal: ${contract.goal}`);
  lines.push(`- Status: ${contract.status} (${contract.statusReason})`);
  lines.push(`- Agents: ${contract.totals.agents}; artifacts scanned: ${contract.totals.artifacts}`);
  lines.push('');
  lines.push('## Non-negotiable boundaries');
  contract.boundaries.forEach(b => lines.push(`- ${b}`));
  for (const agent of contract.agents) {
    lines.push('');
    lines.push(`## ${agent.name} (#${agent.tokenId})`);
    lines.push(`- Status: ${agent.status} (${agent.statusReason})`);
    lines.push(`- Required artifacts: ${agent.requiredArtifacts.join(', ') || 'none'}`);
    lines.push(`- Missing required: ${agent.missingRequired.join(', ') || 'none'}`);
    lines.push(`- Allowed verbs: ${agent.allowedVerbs.join(', ')}`);
    lines.push(`- Forbidden verbs: ${agent.forbiddenVerbs.join(', ')}`);
    lines.push('');
    lines.push('### Acceptance tests');
    agent.acceptanceTests.forEach(t => lines.push(`- [ ] ${t}`));
    lines.push('');
    lines.push('### Owner questions');
    agent.ownerQuestions.forEach(q => lines.push(`- ${q}`));
    lines.push('');
    lines.push('### Safe commands');
    agent.safeCommands.forEach(c => lines.push(`- ${c}`));
  }
  return lines.join('\n') + '\n';
}

function renderHtml(contract) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff contract</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e6e1d8;max-width:1040px;margin:32px auto;padding:0 20px}section{border:1px solid #3a3630;padding:16px;margin:16px 0;background:#181613}.status{font-weight:700}.BLOCK{color:#ff9b9b}.REVIEW{color:#ffd28a}.READY{color:#a8e6b1}code{color:#d8c9a8}</style></head><body><h1>Normies handoff contract</h1><p class="status ${esc(contract.status)}">${esc(contract.status)}: ${esc(contract.statusReason)}</p><p>Goal: ${esc(contract.goal)}. Selector: ${esc(contract.selector)}.</p><h2>Boundaries</h2><ul>${contract.boundaries.map(b => `<li>${esc(b)}</li>`).join('')}</ul>${contract.agents.map(agent => `<section><h2>${esc(agent.name)} #${esc(agent.tokenId)}</h2><p class="${esc(agent.status)}">${esc(agent.status)}: ${esc(agent.statusReason)}</p><h3>Acceptance tests</h3><ul>${agent.acceptanceTests.map(t => `<li>${esc(t)}</li>`).join('')}</ul><h3>Owner questions</h3><ul>${agent.ownerQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ul><h3>Safe commands</h3><ul>${agent.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul></section>`).join('')}</body></html>\n`;
}

function renderCsv(contract) {
  const rows = ['tokenId,name,status,test'];
  for (const agent of contract.agents) {
    for (const test of agent.acceptanceTests) rows.push([agent.tokenId, agent.name, agent.status, test].map(csv).join(','));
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
  const contract = buildHandoffContract({ agents, goal: opts.goal, selector: selected.selector, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify(contract, null, 2));
  else {
    console.log(`Normies handoff contract: ${contract.status} (${contract.statusReason})`);
    console.log(`Agents: ${contract.totals.agents}; artifacts: ${contract.totals.artifacts}; blocks: ${contract.totals.blocks}; warnings: ${contract.totals.warnings}; missing required: ${contract.totals.missingRequired}`);
    console.log(`Markdown: ${contract.outputs.markdown}`);
    console.log(`HTML: ${contract.outputs.html}`);
    console.log(`JSON: ${contract.outputs.json}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { runCli(); }
  catch (err) { console.error(`handoff-contract failed: ${err.message}`); process.exit(1); }
}

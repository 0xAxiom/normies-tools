#!/usr/bin/env node
/**
 * acceptance-lab.mjs - Offline recipient acceptance lab for Normies handoff packets.
 *
 * Builds a local review room that helps a recipient decide whether a Normie
 * packet is ACCEPT, REVIEW, or REFUSE before handoff, posting, signing, funding,
 * bonding, deployment, or any on-chain action.
 *
 * No RPC. No APIs. No private keys. No signing. No broadcasts. No public posts.
 *
 * Usage:
 *   node src/agent-tools/acceptance-lab.mjs --token 7593 --goal handoff
 *   node src/agent-tools/acceptance-lab.mjs --tokens 7593,8976 --goal service --json
 *   node src/agent-tools/acceptance-lab.mjs --recent 3 --goal public-profile
 *   node src/agent-tools/acceptance-lab.mjs --operator 0x... --limit 8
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
const DEFAULT_OUT = path.join(DATA_DIR, 'acceptance-labs');
const MAX_TOKEN = 9999;
const GOALS = new Set(['activation', 'service', 'public-profile', 'conversation', 'handoff']);

const GOAL_PACKETS = {
  activation: ['owner-kit', 'readiness-check', 'health-monitor', 'safe-command-center', 'handoff-contract'],
  service: ['service-playbook', 'eval-pack', 'proof-pack', 'handoff-audit', 'handoff-contract'],
  'public-profile': ['share-card', 'proof-pack', 'public-surface-review', 'launch-gate', 'handoff-red-team', 'handoff-contract'],
  conversation: ['agent-brief', 'conversation-kit', 'relationship-map', 'handoff-simulator', 'handoff-contract'],
  handoff: ['agent-brief', 'handoff-site', 'owner-binder', 'owner-intake', 'handoff-audit', 'evidence-locker', 'handoff-red-team', 'handoff-contract'],
};

const ARTIFACT_DIRS = {
  'owner-kit': 'owner-kits',
  'agent-brief': 'agent-briefs',
  'share-card': 'share-cards',
  'service-playbook': 'service-playbooks',
  'eval-pack': 'eval-packs',
  'conversation-kit': 'conversation-kits',
  'relationship-map': 'relationship-maps',
  'handoff-site': 'handoff-sites',
  'proof-pack': 'proof-packs',
  'public-surface-review': 'public-surface-reviews',
  'launch-gate': 'launch-gates',
  'owner-binder': 'owner-binders',
  'owner-intake': 'owner-intakes',
  'handoff-audit': 'handoff-audits',
  'health-monitor': 'health-monitors',
  'safe-command-center': 'safe-command-centers',
  'evidence-locker': 'evidence-lockers',
  'handoff-simulator': 'handoff-simulations',
  'handoff-red-team': 'handoff-red-teams',
  'handoff-contract': 'handoff-contracts',
};

const COMMANDS = {
  'owner-kit': t => `node src/agent-tools/owner-kit.mjs --token ${t}`,
  'readiness-check': t => `node src/agent-tools/readiness-check.mjs ${t} --json`,
  'agent-brief': t => `node src/agent-tools/agent-brief.mjs ${t}`,
  'share-card': t => `node src/agent-tools/share-card.mjs --token ${t}`,
  'service-playbook': t => `node src/agent-tools/service-playbook.mjs --token ${t}`,
  'eval-pack': t => `node src/agent-tools/eval-pack.mjs --token ${t}`,
  'conversation-kit': t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5`,
  'relationship-map': t => `node src/agent-tools/relationship-map.mjs --token ${t}`,
  'handoff-site': t => `node src/agent-tools/handoff-site.mjs --token ${t}`,
  'proof-pack': t => `node src/agent-tools/proof-pack.mjs --token ${t}`,
  'public-surface-review': t => `node src/agent-tools/public-surface-review.mjs --token ${t}`,
  'launch-gate': t => `node src/agent-tools/launch-gate.mjs --token ${t}`,
  'owner-binder': t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff`,
  'owner-intake': t => `node src/agent-tools/owner-intake.mjs --token ${t}`,
  'handoff-audit': t => `node src/agent-tools/handoff-audit.mjs --token ${t}`,
  'health-monitor': t => `node src/agent-tools/health-monitor.mjs --token ${t}`,
  'safe-command-center': t => `node src/agent-tools/safe-command-center.mjs --token ${t}`,
  'evidence-locker': t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff`,
  'handoff-simulator': t => `node src/agent-tools/handoff-simulator.mjs --token ${t}`,
  'handoff-red-team': t => `node src/agent-tools/handoff-red-team.mjs --token ${t}`,
  'handoff-contract': t => `node src/agent-tools/handoff-contract.mjs --token ${t} --goal handoff`,
};

const BLOCK_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: 'packet mentions secret material' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bexecute now\b)/i, why: 'packet suggests live execution' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, why: 'packet suggests fund movement or trading' },
  { id: 'public-post', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, why: 'packet suggests public posting without a gate' },
];

const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, why: 'packet contains incomplete sample context' },
  { id: 'uncertain-evidence', re: /\b(probab(?:ly|le)|assume|unverified|unknown owner|unknown operator|not sure)\b/i, why: 'recipient needs explicit evidence status' },
  { id: 'public-copy-dash', re: /[—–]/, why: 'dash characters can trip public-content gates' },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/acceptance-lab.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/acceptance-lab.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/acceptance-lab.mjs --recent <N> [--goal <goal>] [--limit N] [--out <dir>] [--json]
  node src/agent-tools/acceptance-lab.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates a local acceptance room: decision status, packet manifest, refusal
checks, recipient questions, repair commands, Markdown, HTML, JSON, and CSV.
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
function readText(file, maxBytes = 400000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'acceptance-lab'; }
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
function artifactKindForFile(file) {
  for (const [kind, dir] of Object.entries(ARTIFACT_DIRS)) if (file.includes(`data/${dir}/`)) return kind;
  return null;
}

function isSafetyBoundaryLine(line) {
  return /\b(no|never|forbidden|blocked|block|refuse|refusal|without|does not|do not|must not|requires separate approval|outside this)\b/i.test(String(line));
}

export function scanAcceptanceRisks(text, source = 'inline') {
  const findings = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (isSafetyBoundaryLine(line)) continue;
    for (const p of BLOCK_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'block', source, why: p.why });
    for (const p of WARN_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'warn', source, why: p.why });
  }
  return findings;
}

export function classifyAcceptance({ blocks, warnings, missingPackets, stalePackets, evidenceFiles }) {
  if (blocks > 0) return { status: 'REFUSE', reason: `${blocks} hard safety finding(s)` };
  if (missingPackets > 0 || stalePackets > 0 || warnings > 0 || evidenceFiles === 0) return { status: 'REVIEW', reason: `${missingPackets} missing packet(s), ${stalePackets} stale packet(s), ${warnings} warning(s), ${evidenceFiles} evidence file(s)` };
  return { status: 'ACCEPT', reason: 'required packets present with no scanned safety findings' };
}

function estimateAgeDays(file, nowMs) {
  if (!Number.isFinite(nowMs)) return 0;
  const match = String(file).match(/(20\d{2}-\d{2}-\d{2})/);
  if (!match) return 0;
  const then = Date.parse(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(then) ? Math.max(0, Math.floor((nowMs - then) / 86400000)) : 0;
}

function buildPacketManifest(agent, goal, files, readFile, nowMs) {
  const required = GOAL_PACKETS[goal] || GOAL_PACKETS.handoff;
  const tokenPattern = tokenRe(agent.tokenId);
  const related = files.filter(file => tokenPattern.test(file) || file.includes(`token-${agent.tokenId}`) || file.includes(`#${agent.tokenId}`));
  const manifest = [];

  for (const kind of required) {
    const matches = related.filter(file => artifactKindForFile(file) === kind || (kind === 'readiness-check' && file.includes('readiness'))).sort();
    const latest = matches.at(-1) || null;
    const ageDays = latest ? estimateAgeDays(latest, nowMs) : null;
    const text = latest ? readFile(latest) : '';
    manifest.push({
      kind,
      required: true,
      present: Boolean(latest),
      latest,
      sha256: latest ? hashText(text) : null,
      ageDays,
      stale: latest ? ageDays > 14 : false,
      repairCommand: COMMANDS[kind] ? COMMANDS[kind](agent.tokenId) : `node src/agent-tools/artifact-index.mjs --token ${agent.tokenId}`,
    });
  }

  const extraKinds = [...new Set(related.map(artifactKindForFile).filter(Boolean))].filter(kind => !required.includes(kind));
  for (const kind of extraKinds) {
    const matches = related.filter(file => artifactKindForFile(file) === kind).sort();
    const latest = matches.at(-1);
    const text = latest ? readFile(latest) : '';
    manifest.push({ kind, required: false, present: true, latest, sha256: hashText(text), ageDays: estimateAgeDays(latest, nowMs), stale: false, repairCommand: COMMANDS[kind] ? COMMANDS[kind](agent.tokenId) : null });
  }

  return manifest;
}

function acceptanceQuestions(agent, goal, missing, findings) {
  const questions = [
    `Can the recipient identify ${agent.name} (#${agent.tokenId}) and the goal ${goal} from local files only?`,
    'Which files are evidence, which are prompts, and which are merely safe command suggestions?',
    'What is the first action the recipient may take without signing, funding, bonding, posting, or broadcasting?',
    'Which missing or stale packet must be regenerated before accepting the handoff?',
  ];
  if (missing.length) questions.push(`Can the recipient generate the missing packet(s): ${missing.join(', ')}?`);
  if (findings.some(f => f.severity === 'block')) questions.push('Which packet must be refused because it contains a hard safety hazard?');
  return questions;
}

function acceptanceTests(agent, status) {
  return [
    `Open the JSON receipt and confirm tokenId ${agent.tokenId} and decision ${status}.`,
    'Run one repair command with no live flags and confirm it only writes local files.',
    'Confirm no acceptance output instructs signing, funding, bonding, transferring, broadcasting, or posting.',
    'Before sharing externally, pass any public copy through the separate content gate.',
  ];
}

function safeCommands(agent, manifest) {
  const commands = [`node src/agent-tools/acceptance-lab.mjs --token ${agent.tokenId}`];
  for (const item of manifest.filter(m => !m.present || m.stale).slice(0, 8)) commands.push(item.repairCommand);
  if (commands.length === 1) commands.push(`node src/agent-tools/artifact-index.mjs --token ${agent.tokenId}`);
  return [...new Set(commands)];
}

export function buildAcceptanceLab({ agents, goal = 'handoff', selector = 'manual', outDir = DEFAULT_OUT, now = new Date().toISOString(), listFiles = defaultListFiles, readFile = readText, writeFile = write }) {
  const nowMs = Date.parse(now);
  const files = listFiles();
  const date = now.slice(0, 10);
  const roomSlug = `${date}-${slug(selector)}-${slug(goal)}`;
  const roomDir = path.join(outDir, roomSlug);
  const builtAgents = [];
  let totalBlocks = 0;
  let totalWarnings = 0;
  let totalMissing = 0;
  let totalStale = 0;
  let totalEvidenceFiles = 0;

  for (const agent of agents) {
    const manifest = buildPacketManifest(agent, goal, files, readFile, nowMs);
    const evidenceFiles = manifest.filter(m => m.present).length;
    const findings = [];
    for (const item of manifest.filter(m => m.present && m.latest)) findings.push(...scanAcceptanceRisks(readFile(item.latest), item.latest));
    const missing = manifest.filter(m => m.required && !m.present).map(m => m.kind);
    const stale = manifest.filter(m => m.required && m.stale).map(m => m.kind);
    const blocks = findings.filter(f => f.severity === 'block').length;
    const warnings = findings.filter(f => f.severity === 'warn').length;
    const decision = classifyAcceptance({ blocks, warnings, missingPackets: missing.length, stalePackets: stale.length, evidenceFiles });

    totalBlocks += blocks;
    totalWarnings += warnings;
    totalMissing += missing.length;
    totalStale += stale.length;
    totalEvidenceFiles += evidenceFiles;

    builtAgents.push({
      ...agent,
      status: decision.status,
      reason: decision.reason,
      evidenceFiles,
      missingPackets: missing,
      stalePackets: stale,
      findings,
      manifest,
      recipientQuestions: acceptanceQuestions(agent, goal, missing, findings),
      acceptanceTests: acceptanceTests(agent, decision.status),
      safeCommands: safeCommands(agent, manifest),
    });
  }

  const overall = classifyAcceptance({ blocks: totalBlocks, warnings: totalWarnings, missingPackets: totalMissing, stalePackets: totalStale, evidenceFiles: totalEvidenceFiles });
  const lab = {
    tool: 'acceptance-lab.mjs',
    createdAt: now,
    selector,
    goal,
    status: overall.status,
    reason: overall.reason,
    summary: { agents: builtAgents.length, evidenceFiles: totalEvidenceFiles, blocks: totalBlocks, warnings: totalWarnings, missingPackets: totalMissing, stalePackets: totalStale },
    boundaries: [
      'Local-only recipient acceptance review.',
      'No wallet access, signer use, RPC calls, API calls, broadcasts, transfers, swaps, bonds, funding, claims, or public posts.',
      'ACCEPT means the local packet is reviewable, not that any live action is approved.',
    ],
    agents: builtAgents,
  };

  const outputs = {
    json: path.join(roomDir, 'acceptance-lab.json'),
    markdown: path.join(roomDir, 'acceptance-lab.md'),
    html: path.join(roomDir, 'acceptance-lab.html'),
    csv: path.join(roomDir, 'acceptance-tests.csv'),
  };
  lab.outputs = outputs;
  writeFile(outputs.json, JSON.stringify(lab, null, 2));
  writeFile(outputs.markdown, renderMarkdown(lab));
  writeFile(outputs.html, renderHtml(lab));
  writeFile(outputs.csv, renderCsv(lab));
  return lab;
}

function renderMarkdown(lab) {
  const lines = [`# Normies recipient acceptance lab`, '', `Status: **${lab.status}**`, `Reason: ${lab.reason}`, `Goal: ${lab.goal}`, `Created: ${lab.createdAt}`, '', '## Boundaries', ...lab.boundaries.map(b => `- ${b}`), ''];
  for (const agent of lab.agents) {
    lines.push(`## ${agent.name} (#${agent.tokenId})`, '', `Decision: **${agent.status}**`, `Reason: ${agent.reason}`, `Evidence files: ${agent.evidenceFiles}`, '', '### Packet manifest');
    for (const item of agent.manifest) lines.push(`- ${item.present ? 'present' : 'missing'} ${item.kind}${item.required ? ' required' : ''}${item.stale ? ' stale' : ''}${item.latest ? `: ${item.latest}` : ''}`);
    lines.push('', '### Recipient questions', ...agent.recipientQuestions.map(q => `- ${q}`), '', '### Acceptance tests', ...agent.acceptanceTests.map(t => `- ${t}`), '', '### Safe local commands', ...agent.safeCommands.map(c => `- ${c}`));
    if (agent.findings.length) lines.push('', '### Findings', ...agent.findings.map(f => `- ${f.severity.toUpperCase()} ${f.id}: ${f.why} (${f.source})`));
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function renderHtml(lab) {
  const agentCards = lab.agents.map(agent => `<section><h2>${esc(agent.name)} (#${esc(agent.tokenId)})</h2><p><strong>${esc(agent.status)}</strong>: ${esc(agent.reason)}</p><h3>Packet manifest</h3><ul>${agent.manifest.map(item => `<li>${item.present ? 'present' : 'missing'} ${esc(item.kind)}${item.required ? ' required' : ''}${item.stale ? ' stale' : ''}${item.latest ? `: <code>${esc(item.latest)}</code>` : ''}</li>`).join('')}</ul><h3>Recipient questions</h3><ol>${agent.recipientQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ol><h3>Safe commands</h3><pre>${esc(agent.safeCommands.join('\n'))}</pre></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient acceptance lab</title><style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;max-width:1100px;margin:40px auto;padding:0 20px}section{border:1px solid #333;padding:18px;margin:18px 0;background:#181818}code,pre{background:#080808;color:#ddd;padding:2px 4px}pre{padding:12px;overflow:auto}.status{font-size:1.2rem}</style></head><body><h1>Normies recipient acceptance lab</h1><p class="status"><strong>${esc(lab.status)}</strong>: ${esc(lab.reason)}</p><p>Goal: ${esc(lab.goal)}. Created: ${esc(lab.createdAt)}.</p><h2>Boundaries</h2><ul>${lab.boundaries.map(b => `<li>${esc(b)}</li>`).join('')}</ul>${agentCards}</body></html>\n`;
}

function renderCsv(lab) {
  const rows = [['tokenId', 'name', 'status', 'test']];
  for (const agent of lab.agents) for (const test of agent.acceptanceTests) rows.push([agent.tokenId, agent.name, agent.status, test]);
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    if (!latest) throw new Error('No census snapshot found in data/census. Run census-snapshot.py or use an existing clone with data/census.');
    const rows = censusRows(latest.data);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    if (!selected.rows.length) throw new Error('Selector matched no Normies');
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId)) || {}));
    const lab = buildAcceptanceLab({ agents, goal: opts.goal, selector: selected.selector, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(lab, null, 2));
    else {
      console.log(`Acceptance lab: ${lab.status} (${lab.reason})`);
      console.log(`Wrote: ${lab.outputs.markdown}`);
      console.log(`JSON: ${lab.outputs.json}`);
      console.log(`Agents: ${lab.summary.agents}, evidence files: ${lab.summary.evidenceFiles}, blocks: ${lab.summary.blocks}, warnings: ${lab.summary.warnings}`);
    }
  } catch (err) {
    console.error(`acceptance-lab: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();

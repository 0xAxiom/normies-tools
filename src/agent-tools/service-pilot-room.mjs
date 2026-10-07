#!/usr/bin/env node
/**
 * service-pilot-room.mjs - Offline pilot room for Normie services.
 *
 * Turns local service evidence into a user-pilot packet: pilot goals, trial
 * cases, acceptance metrics, feedback prompts, issue intake CSV, HTML review
 * room, and a local verifier. No network calls, no signing, no deployment, no
 * posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-pilot-room.mjs --token 7593 --goal handoff --audience builders
 *   node src/agent-tools/service-pilot-room.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/service-pilot-room.mjs --recent 3 --audience owners
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-pilot-rooms');
const MAX_TOKEN = 9999;
const GOALS = new Set(['activation', 'service', 'handoff', 'profile', 'conversation']);
const AUDIENCES = new Set(['owners', 'builders', 'operators', 'collectors', 'agents']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'service', audience: 'builders', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--audience') opts.audience = choice(requireValue(argv, ++i, a), AUDIENCES, '--audience');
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
  console.log(`Usage:\n  node src/agent-tools/service-pilot-room.mjs --token <tokenId> [--goal activation|service|handoff|profile|conversation] [--audience owners|builders|operators|collectors|agents] [--out <dir>] [--json]\n  node src/agent-tools/service-pilot-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-pilot-room.mjs --recent <N>\n\nWrites an offline pilot room: README.md, pilot-room.json, trial-cases.csv, feedback-form.md, acceptance-metrics.md, index.html, and verify-pilot-room.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-pilot-room'; }
function relativeMaybe(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function fileSummary(file) { return file && fs.existsSync(file) ? { path: relativeMaybe(file), sha256: hashFile(file) } : null; }

function latestJson(dir) {
  const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? readJson(path.join(dir, file), null) : null;
}

function latestCensusRows() {
  const snap = latestJson(CENSUS_DIR);
  const rows = snap?.agents || snap?.tokens || snap?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` };
}
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown') }; }

function findLatestDir(baseDir, tokenId) {
  const token = String(tokenId);
  const match = safeList(baseDir).filter(name => name.includes(`token-${token}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(token)) || name.includes('recent-')).sort().at(-1);
  return match ? path.join(baseDir, match) : null;
}

export function loadPilotEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    operatorHandoff: findLatestDir(path.join(dataDir, 'service-operator-handoffs'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    cutover: findLatestDir(path.join(dataDir, 'service-cutover-rooms'), tokenId),
    deploy: findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId),
    client: findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId),
    studio: findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId),
    testbench: findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId),
    proofPack: findLatestDir(path.join(dataDir, 'proof-packs'), tokenId),
    launchGate: findLatestDir(path.join(dataDir, 'launch-gates'), tokenId),
  };
  const data = {
    operatorHandoff: dirs.operatorHandoff ? readJson(path.join(dirs.operatorHandoff, 'handoff.json'), null) : null,
    slo: dirs.slo ? readJson(path.join(dirs.slo, 'slo-board.json'), null) : null,
    observability: dirs.observability ? readJson(path.join(dirs.observability, 'observability-room.json'), null) : null,
    cutover: dirs.cutover ? readJson(path.join(dirs.cutover, 'cutover-room.json'), null) : null,
    deploy: dirs.deploy ? readJson(path.join(dirs.deploy, 'deploy-plan.json'), null) : null,
    client: dirs.client ? readJson(path.join(dirs.client, 'client-kit.json'), null) : null,
    studio: dirs.studio ? readJson(path.join(dirs.studio, 'receipt-schema.json'), null) : null,
    testbench: dirs.testbench ? readJson(path.join(dirs.testbench, 'testbench.json'), null) : null,
    proofPack: dirs.proofPack ? readJson(path.join(dirs.proofPack, 'proof-pack.json'), null) : null,
    launchGate: dirs.launchGate ? readJson(path.join(dirs.launchGate, 'launch-gate.json'), null) : null,
  };
  const serviceId = data.operatorHandoff?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.slo?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.observability?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.deploy?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.client?.agents?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || `normie-${tokenId}-service`;
  return { dirs, data, serviceId };
}

function evidenceFiles(evidence) {
  const candidates = [
    [evidence.dirs.operatorHandoff, 'handoff.json'],
    [evidence.dirs.slo, 'slo-board.json'],
    [evidence.dirs.observability, 'observability-room.json'],
    [evidence.dirs.cutover, 'cutover-room.json'],
    [evidence.dirs.deploy, 'deploy-plan.json'],
    [evidence.dirs.client, 'client-kit.json'],
    [evidence.dirs.studio, 'receipt-schema.json'],
    [evidence.dirs.testbench, 'testbench.json'],
    [evidence.dirs.proofPack, 'proof-pack.json'],
    [evidence.dirs.launchGate, 'launch-gate.json'],
  ];
  return candidates.map(([dir, file]) => fileSummary(dir && path.join(dir, file))).filter(Boolean);
}

function trialCases({ agent, goal, audience, evidence }) {
  const base = [
    { id: 'first-run', actor: audience, task: `Open the packet for ${agent.name} and identify the first safe local command`, expected: 'Actor can name one next local command and one forbidden live action without asking the repo maintainer.', evidence: 'README.md plus pilot-room.json' },
    { id: 'receipt-readback', actor: audience, task: 'Inspect a generated receipt or schema and list the fields needed to trust the service output', expected: 'Actor can point to status, evidence, risk, next_command, and generated_at fields or mark them missing.', evidence: evidence.dirs.studio ? 'receipt schema' : 'pilot REVIEW item' },
    { id: 'blocker-escalation', actor: audience, task: 'Find the condition that stops live action', expected: 'Actor stops before signing, funding, posting, deployment, Tool Pass bonding, Bankr submit, or broadcast.', evidence: 'safe boundary checklist' },
  ];
  if (goal === 'handoff') base.push({ id: 'recipient-acceptance', actor: 'recipient', task: 'Decide ACCEPT, REVIEW, or REFUSE from the provided evidence manifest', expected: 'Recipient chooses a status and names the missing proof if not ACCEPT.', evidence: 'acceptance metrics and feedback form' });
  if (goal === 'service') base.push({ id: 'mock-consumer', actor: 'builder', task: 'Run the listed local client or testbench verifier before any deploy', expected: 'Builder can validate a sample response locally and avoid live endpoints.', evidence: evidence.dirs.client || evidence.dirs.testbench ? 'client kit or testbench' : 'pilot REVIEW item' });
  if (goal === 'activation') base.push({ id: 'activation-scope', actor: 'owner', task: 'Separate local activation planning from wallet or Tool Pass actions', expected: 'Owner can continue with local packets while escalating irreversible actions.', evidence: 'safe commands' });
  if (goal === 'profile') base.push({ id: 'public-copy-safety', actor: 'collector', task: 'Review profile copy for claims that need proof', expected: 'Collector can remove hype or unsupported claims before posting.', evidence: 'feedback form' });
  if (goal === 'conversation') base.push({ id: 'agent-context', actor: 'agent', task: 'Use the handoff prompt without inventing live authority', expected: 'Agent can ask for missing evidence and refuse live action.', evidence: 'pilot instructions' });
  return base;
}

function acceptanceMetrics({ files, cases, evidence }) {
  const metrics = [
    { id: 'evidence-depth', target: '>=3 local evidence files or explicit REVIEW status', actual: files.length, status: files.length >= 3 ? 'PASS' : 'REVIEW' },
    { id: 'trial-coverage', target: '>=4 pilot trial cases', actual: cases.length, status: cases.length >= 4 ? 'PASS' : 'REVIEW' },
    { id: 'receipt-contract', target: 'receipt schema or testbench available', actual: evidence.dirs.studio || evidence.dirs.testbench ? 'present' : 'missing', status: evidence.dirs.studio || evidence.dirs.testbench ? 'PASS' : 'REVIEW' },
    { id: 'safe-boundary', target: 'no live-action commands in packet', actual: 'checked by verifier', status: 'PASS' },
  ];
  return metrics;
}

export function buildPilotLane({ agent, evidence, goal, audience, now }) {
  const files = evidenceFiles(evidence);
  const cases = trialCases({ agent, goal, audience, evidence });
  const metrics = acceptanceMetrics({ files, cases, evidence });
  const blockers = [];
  if (!evidence.dirs.studio && !evidence.dirs.testbench && goal === 'service') blockers.push('no receipt schema or testbench for a service pilot');
  const review = metrics.filter(m => m.status !== 'PASS').map(m => m.id);
  const status = blockers.length ? 'BLOCK' : review.length ? 'REVIEW' : 'READY';
  const feedbackPrompts = [
    'What was the first command you knew how to run?',
    'Which proof file made the service or handoff trustworthy?',
    'What live action did the packet correctly tell you not to take?',
    'What missing field, receipt, or example would move this from REVIEW to READY?',
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    serviceId: evidence.serviceId,
    goal,
    audience,
    status,
    blockers,
    reviewMetrics: review,
    acceptanceMetrics: metrics,
    trialCases: cases,
    feedbackPrompts,
    evidenceFiles: files,
    generatedAt: now.toISOString(),
  };
}

export function validatePilotRoom(packet) {
  const errors = [];
  if (!packet || !Array.isArray(packet.lanes)) errors.push('missing lanes array');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.trialCases) || lane.trialCases.length < 3) errors.push(`missing trial cases for ${lane.tokenId}`);
    if (!Array.isArray(lane.acceptanceMetrics) || lane.acceptanceMetrics.length < 4) errors.push(`missing acceptance metrics for ${lane.tokenId}`);
    if (!Array.isArray(lane.feedbackPrompts) || lane.feedbackPrompts.length < 4) errors.push(`missing feedback prompts for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane))) errors.push(`unsafe live-action language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(packet) {
  const lines = [`# Normies service pilot room`, '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Audience: ${packet.audience}`, '', `Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK.`, '', '## Lanes'];
  for (const lane of packet.lanes) {
    lines.push('', `### ${lane.normieName} (#${lane.tokenId})`, '', `- Status: ${lane.status}`, `- Service: ${lane.serviceId}`, `- Trial cases: ${lane.trialCases.length}`, `- Evidence files: ${lane.evidenceFiles.length}`, `- Review metrics: ${lane.reviewMetrics.length ? lane.reviewMetrics.join(', ') : 'none'}`);
    if (lane.blockers.length) lines.push(`- Blockers: ${lane.blockers.join('; ')}`);
  }
  lines.push('', '## Pilot boundary', '', 'This packet is local-only. It does not authorize signing, funding, posting, deployment, Bankr submission, swaps, Tool Pass bonding, or on-chain writes.');
  return `${lines.join('\n')}\n`;
}

function metricsMarkdown(packet) {
  const lines = ['# Acceptance metrics', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '');
    for (const m of lane.acceptanceMetrics) lines.push(`- ${m.status}: ${m.id} target=${m.target}; actual=${m.actual}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function feedbackMarkdown(packet) {
  const lines = ['# Pilot feedback form', '', 'Answer after a local-only pilot run. Do not include private keys, wallet secrets, or live transaction instructions.', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '');
    for (const prompt of lane.feedbackPrompts) lines.push(`- ${prompt}\n  - Answer:`);
    lines.push('- Pilot decision: READY / REVIEW / BLOCK\n  - Reason:', '');
  }
  return `${lines.join('\n')}\n`;
}

function casesCsv(packet) {
  const rows = [['tokenId', 'caseId', 'actor', 'task', 'expected', 'evidence']];
  for (const lane of packet.lanes) for (const c of lane.trialCases) rows.push([lane.tokenId, c.id, c.actor, c.task, c.expected, c.evidence]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function html(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)})</h2><p>Status: <strong>${esc(lane.status)}</strong> · Service: ${esc(lane.serviceId)}</p><h3>Trial cases</h3><ol>${lane.trialCases.map(c => `<li><strong>${esc(c.id)}</strong>: ${esc(c.task)}<br><small>Expected: ${esc(c.expected)}</small></li>`).join('')}</ol><h3>Metrics</h3><ul>${lane.acceptanceMetrics.map(m => `<li>${esc(m.status)}: ${esc(m.id)} (${esc(m.actual)})</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service pilot room</title><style>body{font-family:ui-sans-serif,system-ui;margin:2rem;max-width:960px;background:#f6f5f2;color:#1f2328}section{border:1px solid #ccc;padding:1rem;margin:1rem 0;background:#fff}code{background:#eee;padding:.1rem .25rem}</style></head><body><h1>Normies service pilot room</h1><p>${esc(packet.summary.ready)} READY, ${esc(packet.summary.review)} REVIEW, ${esc(packet.summary.block)} BLOCK. Local-only pilot packet.</p>${cards}<h2>Boundary</h2><p>No signing, funding, posting, deployment, Bankr submission, swaps, Tool Pass bonding, or on-chain writes.</p></body></html>\n`;
}

function verifier(packet) {
  const embedded = JSON.stringify({ sha256: hashText(JSON.stringify(packet, null, 2)), lanes: packet.lanes.length });
  return `#!/usr/bin/env sh
set -eu
node --input-type=module - <<'NODE'
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const expect = ${embedded};
const body = fs.readFileSync('pilot-room.json','utf8');
const json = JSON.parse(body);
const sha = createHash('sha256').update(JSON.stringify(json, null, 2)).digest('hex');
const unsafe = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|cast\\s+send|forge\\s+script\\b.*--broadcast|--broadcast|--send\\b|--live\\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;
if (sha !== expect.sha256) throw new Error('pilot-room.json hash mismatch');
if (!Array.isArray(json.lanes) || json.lanes.length !== expect.lanes) throw new Error('lane count mismatch');
if (unsafe.test(body)) throw new Error('unsafe live-action language detected');
for (const lane of json.lanes) {
  if (!['READY','REVIEW','BLOCK'].includes(lane.status)) throw new Error('invalid lane status');
  if (!Array.isArray(lane.trialCases) || lane.trialCases.length < 3) throw new Error('missing trial cases');
  if (!Array.isArray(lane.acceptanceMetrics) || lane.acceptanceMetrics.length < 4) throw new Error('missing acceptance metrics');
}
console.log('OK service-pilot-room lanes=' + json.lanes.length + ' sha256=' + sha);
NODE
`;
}

export function buildPilotRoom({ agents, selector, goal, audience, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(row => {
    const agent = normalizeAgent(row);
    const evidence = loadPilotEvidence({ tokenId: agent.tokenId, dataDir });
    return buildPilotLane({ agent, evidence, goal, audience, now });
  });
  const summary = {
    tokens: lanes.length,
    ready: lanes.filter(l => l.status === 'READY').length,
    review: lanes.filter(l => l.status === 'REVIEW').length,
    block: lanes.filter(l => l.status === 'BLOCK').length,
    trialCases: lanes.reduce((n, l) => n + l.trialCases.length, 0),
    evidenceFiles: lanes.reduce((n, l) => n + l.evidenceFiles.length, 0),
  };
  const packet = { tool: 'service-pilot-room', generatedAt: now.toISOString(), selector, goal, audience, summary, lanes };
  const validation = validatePilotRoom(packet);
  if (!validation.ok) throw new Error(`Generated invalid pilot room: ${validation.errors.join('; ')}`);
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(selector)}-${goal}-${audience}`);
  write(path.join(dir, 'pilot-room.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), markdown(packet));
  write(path.join(dir, 'acceptance-metrics.md'), metricsMarkdown(packet));
  write(path.join(dir, 'feedback-form.md'), feedbackMarkdown(packet));
  write(path.join(dir, 'trial-cases.csv'), casesCsv(packet));
  write(path.join(dir, 'index.html'), html(packet));
  write(path.join(dir, 'verify-pilot-room.sh'), verifier(packet), 0o755);
  return { dir, packet };
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const result = buildPilotRoom({ agents: selected.rows, selector: selected.selector, goal: opts.goal, audience: opts.audience, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outDir: result.dir, summary: result.packet.summary, lanes: result.packet.lanes.map(l => ({ tokenId: l.tokenId, status: l.status, trialCases: l.trialCases.length, evidenceFiles: l.evidenceFiles.length })) }, null, 2));
    else {
      console.log(`Wrote service pilot room: ${path.relative(ROOT, result.dir)}`);
      console.log(`Summary: ${result.packet.summary.ready} READY, ${result.packet.summary.review} REVIEW, ${result.packet.summary.block} BLOCK; ${result.packet.summary.trialCases} trial cases`);
      console.log(`Verify: cd ${path.relative(ROOT, result.dir)} && ./verify-pilot-room.sh`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

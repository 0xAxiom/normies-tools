#!/usr/bin/env node
/**
 * service-slo-board.mjs - Offline SLO and alert ownership board for Normie services.
 *
 * Turns local Normie service packets into consumer-visible SLOs, error-budget
 * notes, alert owners, probe commands, JSON/CSV/HTML, and a local verifier.
 * No network calls, no signing, no deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-slo-board.mjs --token 7593 --window 30d --tier beta
 *   node src/agent-tools/service-slo-board.mjs --tokens 7593,294 --goal recovery --json
 *   node src/agent-tools/service-slo-board.mjs --recent 3 --tier production
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-slo-boards');
const MAX_TOKEN = 9999;
const WINDOWS = new Set(['7d', '14d', '30d', '90d']);
const TIERS = new Set(['prototype', 'beta', 'production', 'handoff']);
const GOALS = new Set(['service', 'receipt', 'client', 'deploy', 'incident', 'recovery', 'cutover', 'handoff']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, window: '30d', tier: 'beta', goal: 'service', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--window') opts.window = choice(requireValue(argv, ++i, a), WINDOWS, '--window');
    else if (a === '--tier') opts.tier = choice(requireValue(argv, ++i, a), TIERS, '--tier');
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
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
  console.log(`Usage:\n  node src/agent-tools/service-slo-board.mjs --token <tokenId> [--window 7d|14d|30d|90d] [--tier prototype|beta|production|handoff] [--goal service|receipt|client|deploy|incident|recovery|cutover|handoff] [--out <dir>] [--json]\n  node src/agent-tools/service-slo-board.mjs --tokens <id,id,...>\n  node src/agent-tools/service-slo-board.mjs --recent <N>\n\nWrites an offline SLO board: README.md, slo-board.json, objectives.csv, alert-playbook.md, error-budget.md, index.html, manifest.json, and verify-slo-board.sh. Local only: no network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-slo-board'; }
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

export function loadSloEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    cutover: findLatestDir(path.join(dataDir, 'service-cutover-rooms'), tokenId),
    recovery: findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId),
    incident: findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId),
    deploy: findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId),
    client: findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId),
    studio: findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId),
    testbench: findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId),
  };
  const data = {
    observability: dirs.observability ? readJson(path.join(dirs.observability, 'observability-room.json'), null) : null,
    cutover: dirs.cutover ? readJson(path.join(dirs.cutover, 'cutover-room.json'), null) : null,
    recovery: dirs.recovery ? readJson(path.join(dirs.recovery, 'recovery-room.json'), null) : null,
    incident: dirs.incident ? readJson(path.join(dirs.incident, 'drill.json'), null) : null,
    deploy: dirs.deploy ? readJson(path.join(dirs.deploy, 'deploy-plan.json'), null) : null,
    client: dirs.client ? readJson(path.join(dirs.client, 'client-kit.json'), null) : null,
    studio: dirs.studio ? readJson(path.join(dirs.studio, 'receipt-schema.json'), null) : null,
    testbench: dirs.testbench ? readJson(path.join(dirs.testbench, 'testbench.json'), null) : null,
  };
  const serviceId = data.observability?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.cutover?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.recovery?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.deploy?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.client?.agents?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || `normie-${tokenId}-service`;
  return { dirs, data, serviceId };
}

function tierTargets(tier) {
  return {
    prototype: { availability: '95.0%', freshness: '24h', response: 'manual review before use', errorBudget: '5.0%' },
    beta: { availability: '98.0%', freshness: '24h', response: 'same business day', errorBudget: '2.0%' },
    production: { availability: '99.0%', freshness: '1h', response: '2h owner acknowledgement', errorBudget: '1.0%' },
    handoff: { availability: 'documented handoff check', freshness: 'before transfer', response: 'recipient review before acceptance', errorBudget: '0 unchecked live-action defects' },
  }[tier];
}

function evidenceFiles(evidence) {
  return [
    fileSummary(evidence.dirs.observability && path.join(evidence.dirs.observability, 'observability-room.json')),
    fileSummary(evidence.dirs.cutover && path.join(evidence.dirs.cutover, 'cutover-room.json')),
    fileSummary(evidence.dirs.recovery && path.join(evidence.dirs.recovery, 'recovery-room.json')),
    fileSummary(evidence.dirs.incident && path.join(evidence.dirs.incident, 'drill.json')),
    fileSummary(evidence.dirs.deploy && path.join(evidence.dirs.deploy, 'deploy-plan.json')),
    fileSummary(evidence.dirs.client && path.join(evidence.dirs.client, 'client-kit.json')),
    fileSummary(evidence.dirs.studio && path.join(evidence.dirs.studio, 'receipt-schema.json')),
    fileSummary(evidence.dirs.testbench && path.join(evidence.dirs.testbench, 'testbench.json')),
  ].filter(Boolean);
}

export function buildSloLane({ agent, evidence, window, tier, goal, now }) {
  const targets = tierTargets(tier);
  const files = evidenceFiles(evidence);
  const warnings = [];
  if (!evidence.dirs.observability) warnings.push('missing observability room');
  if (!evidence.dirs.studio) warnings.push('missing receipt schema studio');
  if (!evidence.dirs.testbench) warnings.push('missing service testbench');
  if (goal === 'deploy' && !evidence.dirs.deploy) warnings.push('missing deployment readiness plan');
  if (goal === 'incident' && !evidence.dirs.incident) warnings.push('missing incident drill');
  if (goal === 'recovery' && !evidence.dirs.recovery) warnings.push('missing recovery room');
  if (goal === 'cutover' && !evidence.dirs.cutover) warnings.push('missing cutover rehearsal room');

  const objectives = [
    { id: 'receipt-availability', target: targets.availability, measurement: 'Every service response exposes a parseable READY, REVIEW, or BLOCK receipt before consumers trust it.', source: evidence.dirs.studio ? 'receipt-schema.json' : 'missing receipt schema' },
    { id: 'evidence-freshness', target: targets.freshness, measurement: `Evidence packet age stays inside the ${window} SLO review window.`, source: files.length ? `${files.length} hashed evidence files` : 'no local evidence files' },
    { id: 'safe-action-boundary', target: 'zero live-action commands in local packets', measurement: 'Verifier rejects signer, funding, posting, deployment, broadcast, and Bankr-submit wording.', source: 'verify-slo-board.sh' },
    { id: 'consumer-recovery', target: targets.response, measurement: 'Each BLOCK or REVIEW state names an owner route and repair command before escalation.', source: evidence.dirs.recovery || evidence.dirs.incident ? 'recovery or incident packet' : 'generated owner route' },
  ];
  const blockers = [];
  if (files.length < 2) blockers.push('fewer than two local service evidence packets');
  if (!evidence.dirs.studio && !evidence.dirs.testbench) blockers.push('no receipt schema or testbench to measure consumer-facing behavior');
  const status = blockers.length ? 'BLOCK' : warnings.length ? 'REVIEW' : 'READY';
  const errorBudget = {
    window,
    budget: targets.errorBudget,
    burnTriggers: [
      'receipt missing required status field',
      'sample BLOCK response lacks repair route',
      'safe command packet contains a live-action verb',
      'consumer evidence hash is stale or absent',
    ],
    freezeRule: 'If any burn trigger appears, freeze posting, deployment, funding, signing, and broadcast work until the local packet is repaired.',
  };
  const alertRoutes = [
    { severity: 'page-owner', trigger: 'SLO status is BLOCK or receipt parsing fails', owner: 'Normie owner', action: 'repair local evidence before handoff' },
    { severity: 'builder-review', trigger: 'SLO status is REVIEW or evidence file is stale', owner: 'service builder', action: 'rerun missing packet generator and commit only local receipts' },
    { severity: 'operator-hold', trigger: 'unsafe live-action wording is detected', owner: 'operator', action: 'remove the live action and keep the tool offline' },
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    serviceId: evidence.serviceId,
    goal,
    tier,
    window,
    status,
    blockers,
    warnings,
    objectives,
    errorBudget,
    alertRoutes,
    evidenceFiles: files,
    generatedAt: now.toISOString(),
  };
}

export function validateSloBoard(board) {
  const errors = [];
  if (!board || !Array.isArray(board.lanes)) errors.push('missing lanes array');
  for (const lane of board?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.objectives) || lane.objectives.length < 4) errors.push(`missing SLO objectives for ${lane.tokenId}`);
    if (!lane.errorBudget || !Array.isArray(lane.errorBudget.burnTriggers) || lane.errorBudget.burnTriggers.length < 4) errors.push(`missing error budget for ${lane.tokenId}`);
    if (!Array.isArray(lane.alertRoutes) || lane.alertRoutes.length < 3) errors.push(`missing alert routes for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane))) errors.push(`unsafe live-action language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(board) {
  const rows = board.lanes.map(l => `| ${l.tokenId} | ${l.normieName} | ${l.serviceId} | ${l.tier} | ${l.window} | ${l.status} | ${l.blockers.join('; ') || 'none'} | ${l.warnings.join('; ') || 'none'} |`).join('\n');
  const objectives = board.lanes.flatMap(l => l.objectives.map(o => `| ${l.tokenId} | ${o.id} | ${o.target} | ${o.measurement} | ${o.source} |`)).join('\n');
  const alerts = board.lanes.flatMap(l => l.alertRoutes.map(a => `- Normie #${l.tokenId} ${a.severity}: ${a.trigger}. Owner: ${a.owner}. Action: ${a.action}.`)).join('\n');
  return `# Normies Service SLO Board\n\nSelector: ${board.selector}\nGoal: ${board.goal}\nTier: ${board.tier}\nWindow: ${board.window}\nGenerated: ${board.generatedAt}\n\n## Status board\n\n| Token | Normie | Service | Tier | Window | Gate | Blockers | Warnings |\n|---|---|---|---|---|---|---|---|\n${rows}\n\n## SLO objectives\n\n| Token | Objective | Target | Measurement | Evidence source |\n|---|---|---|---|---|\n${objectives}\n\n## Alert playbook\n\n${alerts}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to decide what a consumer-visible Normie service must promise before supervised live work.\n`;
}

function objectivesCsv(board) {
  const header = ['tokenId', 'serviceId', 'objective', 'target', 'measurement', 'source'].map(csv).join(',');
  const rows = board.lanes.flatMap(l => l.objectives.map(o => [l.tokenId, l.serviceId, o.id, o.target, o.measurement, o.source].map(csv).join(',')));
  return `${header}\n${rows.join('\n')}\n`;
}

function alertPlaybook(board) {
  return board.lanes.map(l => `## Normie #${l.tokenId} ${l.normieName}\n\n${l.alertRoutes.map(a => `- ${a.severity}: ${a.trigger}. Owner: ${a.owner}. Action: ${a.action}.`).join('\n')}`).join('\n\n');
}

function errorBudget(board) {
  return board.lanes.map(l => `## Normie #${l.tokenId} ${l.serviceId}\n\nWindow: ${l.errorBudget.window}\nBudget: ${l.errorBudget.budget}\nFreeze rule: ${l.errorBudget.freezeRule}\n\nBurn triggers:\n${l.errorBudget.burnTriggers.map(t => `- ${t}`).join('\n')}`).join('\n\n');
}

function html(board) {
  const rows = board.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td>${esc(l.serviceId)}</td><td>${esc(l.tier)}</td><td>${esc(l.window)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const objectives = board.lanes.flatMap(l => l.objectives.map(o => `<section><h3>${esc(l.tokenId)} ${esc(o.id)}</h3><p><b>Target:</b> ${esc(o.target)}</p><p>${esc(o.measurement)}</p><p><b>Evidence:</b> ${esc(o.source)}</p></section>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service SLO Board</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}section{border:1px solid #444;margin:16px 0;padding:12px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.BLOCK{color:#ff7b7b}</style><h1>Normies Service SLO Board</h1><p><b>Selector:</b> ${esc(board.selector)} <b>Goal:</b> ${esc(board.goal)} <b>Tier:</b> ${esc(board.tier)} <b>Window:</b> ${esc(board.window)}</p><table><thead><tr><th>Token</th><th>Normie</th><th>Service</th><th>Tier</th><th>Window</th><th>Gate</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${rows}</tbody></table><h2>SLO objectives</h2>${objectives}<h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function verifier(board) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Local-only SLO board checks. No live service action is performed.'];
  lines.push(`test -s "${board.relativeDir}/slo-board.json"`);
  lines.push(`test -s "${board.relativeDir}/objectives.csv"`);
  lines.push(`test -s "${board.relativeDir}/error-budget.md"`);
  lines.push(`node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!r.summary || !Array.isArray(r.lanes) || !r.lanes.every(l=>Array.isArray(l.objectives)&&l.objectives.length>=4)) process.exit(1);' "${board.relativeDir}/slo-board.json"`);
  lines.push('echo "SLO board files are present and parseable. Stop before live service work unless a human approves it."');
  return `${lines.join('\n')}\n`;
}

export function buildSloBoard({ agents, selector, window, tier, goal, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(normalizeAgent).map(agent => buildSloLane({ agent, evidence: loadSloEvidence({ tokenId: agent.tokenId, dataDir }), window, tier, goal, now }));
  const board = {
    kind: 'normies-service-slo-board',
    selector,
    window,
    tier,
    goal,
    generatedAt: now.toISOString(),
    lanes,
    summary: {
      tokens: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      block: lanes.filter(l => l.status === 'BLOCK').length,
      objectives: lanes.reduce((sum, l) => sum + l.objectives.length, 0),
      alertRoutes: lanes.reduce((sum, l) => sum + l.alertRoutes.length, 0),
    },
  };
  const validation = validateSloBoard(board);
  if (!validation.ok) throw new Error(`Refusing to write unsafe SLO board:\n${validation.errors.join('\n')}`);
  const dir = path.join(outDir, `${board.generatedAt.slice(0, 10)}-${slug(selector)}-${goal}-${tier}-${window}-service-slo-board`);
  board.relativeDir = relativeMaybe(dir);
  const files = {
    'README.md': markdown(board),
    'slo-board.json': JSON.stringify(board, null, 2),
    'objectives.csv': objectivesCsv(board),
    'alert-playbook.md': alertPlaybook(board),
    'error-budget.md': errorBudget(board),
    'index.html': html(board),
    'verify-slo-board.sh': verifier(board),
  };
  for (const [name, body] of Object.entries(files)) write(path.join(dir, name), body, name.endsWith('.sh') ? 0o755 : undefined);
  const manifest = {
    kind: 'normies-service-slo-board-manifest',
    generatedAt: board.generatedAt,
    selector,
    window,
    tier,
    goal,
    files: Object.keys(files).map(name => ({ path: relativeMaybe(path.join(dir, name)), sha256: hashText(files[name]) })),
    status: board.summary.block ? 'BLOCK' : board.summary.review ? 'REVIEW' : 'READY',
  };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, board, manifest };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) { usage(); return 0; }
    const all = latestCensusRows();
    const selected = selectRows(opts, all);
    const packet = buildSloBoard({ agents: selected.rows, selector: selected.selector, window: opts.window, tier: opts.tier, goal: opts.goal, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outputDir: relativeMaybe(packet.dir), summary: packet.board.summary, manifest: packet.manifest }, null, 2));
    else console.log(`Wrote service SLO board: ${relativeMaybe(packet.dir)}\nGate: ${packet.manifest.status}\nTokens: ${packet.board.summary.tokens}\nObjectives: ${packet.board.summary.objectives}\nVerifier: ${relativeMaybe(path.join(packet.dir, 'verify-slo-board.sh'))}`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

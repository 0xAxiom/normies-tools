#!/usr/bin/env node
/**
 * service-observability-room.mjs - Offline observability room for Normie services.
 *
 * Turns local service packets into a monitoring plan: signals, SLOs, alert routes,
 * evidence probes, JSON/CSV/HTML, and a safe local command script. No network
 * calls, no signing, no deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-observability-room.mjs --token 7593 --cadence hourly --recipient operator
 *   node src/agent-tools/service-observability-room.mjs --tokens 7593,294 --goal recovery --json
 *   node src/agent-tools/service-observability-room.mjs --recent 3 --cadence daily
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-observability-rooms');
const MAX_TOKEN = 9999;
const CADENCES = new Set(['hourly', 'daily', 'weekly', 'handoff']);
const GOALS = new Set(['service', 'recovery', 'cutover', 'client', 'receipt', 'handoff']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, cadence: 'daily', goal: 'service', recipient: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--cadence') opts.cadence = choice(requireValue(argv, ++i, a), CADENCES, '--cadence');
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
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
  console.log(`Usage:\n  node src/agent-tools/service-observability-room.mjs --token <tokenId> [--cadence hourly|daily|weekly|handoff] [--goal service|recovery|cutover|client|receipt|handoff] [--recipient operator|builder|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-observability-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-observability-room.mjs --recent <N>\n\nWrites an offline observability room: README.md, observability-room.json, signal-matrix.csv, alert-routes.md, probe-plan.md, index.html, manifest.json, and safe-observability-commands.sh. No network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-observability-room'; }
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

export function loadObservabilityEvidence({ tokenId, dataDir = DATA_DIR }) {
  const cutoverDir = findLatestDir(path.join(dataDir, 'service-cutover-rooms'), tokenId);
  const recoveryDir = findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId);
  const incidentDir = findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId);
  const deployDir = findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId);
  const clientDir = findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId);
  const studioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const benchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  const cutover = cutoverDir ? readJson(path.join(cutoverDir, 'cutover-room.json'), null) : null;
  const recovery = recoveryDir ? readJson(path.join(recoveryDir, 'recovery-room.json'), null) : null;
  const incident = incidentDir ? readJson(path.join(incidentDir, 'drill.json'), null) : null;
  const deployPlan = deployDir ? readJson(path.join(deployDir, 'deploy-plan.json'), null) : null;
  const clientKit = clientDir ? readJson(path.join(clientDir, 'client-kit.json'), null) : null;
  const receiptSchema = studioDir ? readJson(path.join(studioDir, 'receipt-schema.json'), null) : null;
  const testbench = benchDir ? readJson(path.join(benchDir, 'testbench.json'), null) : null;
  const serviceId = cutover?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || recovery?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || deployPlan?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || clientKit?.agents?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || `normie-${tokenId}-service`;
  return { cutoverDir, recoveryDir, incidentDir, deployDir, clientDir, studioDir, benchDir, cutover, recovery, incident, deployPlan, clientKit, receiptSchema, testbench, serviceId };
}

function cadenceWindow(cadence) {
  return { hourly: '60 minutes', daily: '24 hours', weekly: '7 days', handoff: 'before recipient transfer' }[cadence];
}

export function buildObservabilityLane({ agent, evidence, cadence, goal, recipient, now }) {
  const warnings = [];
  if (!evidence.clientDir) warnings.push('missing service client kit');
  if (!evidence.studioDir) warnings.push('missing receipt schema studio');
  if (!evidence.benchDir) warnings.push('missing service testbench');
  if (goal === 'recovery' && !evidence.recoveryDir) warnings.push('missing recovery room packet');
  if (goal === 'cutover' && !evidence.cutoverDir) warnings.push('missing cutover rehearsal packet');
  const evidenceFiles = [
    fileSummary(evidence.cutoverDir && path.join(evidence.cutoverDir, 'cutover-room.json')),
    fileSummary(evidence.recoveryDir && path.join(evidence.recoveryDir, 'recovery-room.json')),
    fileSummary(evidence.incidentDir && path.join(evidence.incidentDir, 'drill.json')),
    fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'deploy-plan.json')),
    fileSummary(evidence.clientDir && path.join(evidence.clientDir, 'client-kit.json')),
    fileSummary(evidence.studioDir && path.join(evidence.studioDir, 'receipt-schema.json')),
    fileSummary(evidence.benchDir && path.join(evidence.benchDir, 'testbench.json')),
  ].filter(Boolean);
  const signals = [
    { signal: 'receipt-schema-coverage', status: evidence.studioDir ? 'READY' : 'REVIEW', threshold: 'required fields named and hashable', probe: 'Parse receipt-schema.json and compare required fields to sample receipts.' },
    { signal: 'mock-endpoint-coverage', status: evidence.benchDir ? 'READY' : 'REVIEW', threshold: 'READY, REVIEW, and BLOCK fixtures exist', probe: 'Parse testbench.json and list scenario coverage before a service consumer is wired.' },
    { signal: 'client-envelope-coverage', status: evidence.clientDir ? 'READY' : 'REVIEW', threshold: 'request envelope and endpoint map exist', probe: 'Parse client-kit.json and endpoint-map.csv for the selected Normie service.' },
    { signal: 'recovery-path-coverage', status: evidence.recoveryDir ? 'READY' : 'REVIEW', threshold: 'rollback and verification checklist exist', probe: 'Parse recovery-room.json before any status wording leaves local review.' },
    { signal: 'cutover-gate-coverage', status: evidence.cutoverDir ? 'READY' : 'REVIEW', threshold: 'human decision gate remains HOLD for live changes', probe: 'Parse cutover-room.json and verify live action is outside scope.' },
  ];
  const blockers = signals.filter(s => s.status !== 'READY').length >= 3 ? ['too few local service observability packets to call this READY'] : [];
  const status = blockers.length ? 'BLOCK' : warnings.length ? 'REVIEW' : 'READY';
  const alerts = [
    { route: 'owner-question', trigger: 'missing evidence hash, stale packet, or unresolved owner question', recipient },
    { route: 'builder-repair', trigger: 'sample receipt fails local schema or expected field check', recipient: 'builder' },
    { route: 'operator-hold', trigger: 'any command requests signing, funding, posting, deployment, or broadcast', recipient: 'operator' },
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    serviceId: evidence.serviceId,
    cadence,
    goal,
    cadenceWindow: cadenceWindow(cadence),
    recipient,
    status,
    blockers,
    warnings,
    evidenceFiles,
    signals,
    alerts,
    probePlan: signals.map((s, i) => ({ stepId: `${agent.tokenId}-${String(i + 1).padStart(2, '0')}-${s.signal}`, status: s.status, threshold: s.threshold, localProbe: s.probe })),
    generatedAt: now.toISOString(),
  };
}

export function validateObservabilityRoom(room) {
  const errors = [];
  if (!room || !Array.isArray(room.lanes)) errors.push('missing lanes array');
  for (const lane of room?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.signals) || lane.signals.length < 5) errors.push(`missing signal matrix for ${lane.tokenId}`);
    if (!Array.isArray(lane.probePlan) || lane.probePlan.length < 5) errors.push(`missing probe plan for ${lane.tokenId}`);
    if (!Array.isArray(lane.alerts) || lane.alerts.length < 3) errors.push(`missing alert routes for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane))) errors.push(`unsafe live-action language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(room) {
  const rows = room.lanes.map(lane => `| ${lane.tokenId} | ${lane.normieName} | ${lane.serviceId} | ${lane.goal} | ${lane.cadence} | ${lane.status} | ${lane.blockers.join('; ') || 'none'} | ${lane.warnings.join('; ') || 'none'} |`).join('\n');
  const signals = room.lanes.flatMap(lane => lane.signals.map(s => `| ${lane.tokenId} | ${s.signal} | ${s.status} | ${s.threshold} | ${s.probe} |`)).join('\n');
  const probes = room.lanes.flatMap(lane => lane.probePlan.map(p => `- ${p.stepId}: ${p.localProbe} Threshold: ${p.threshold}`)).join('\n');
  const alerts = room.lanes.flatMap(lane => lane.alerts.map(a => `- Normie #${lane.tokenId} ${a.route}: ${a.trigger}. Recipient: ${a.recipient}.`)).join('\n');
  return `# Normies Service Observability Room\n\nSelector: ${room.selector}\nGoal: ${room.goal}\nCadence: ${room.cadence}\nRecipient: ${room.recipient}\nGenerated: ${room.generatedAt}\n\n## Status board\n\n| Token | Normie | Service | Goal | Cadence | Gate | Blockers | Warnings |\n|---|---|---|---|---|---|---|---|\n${rows}\n\n## Signal matrix\n\n| Token | Signal | Gate | Threshold | Local probe |\n|---|---|---|---|---|\n${signals}\n\n## Probe plan\n\n${probes}\n\n## Alert routes\n\n${alerts}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to decide what a consumer-visible service should measure before supervised live work.\n`;
}

function signalCsv(room) {
  const header = ['tokenId', 'serviceId', 'signal', 'status', 'threshold', 'probe'].map(csv).join(',');
  const rows = room.lanes.flatMap(lane => lane.signals.map(s => [lane.tokenId, lane.serviceId, s.signal, s.status, s.threshold, s.probe].map(csv).join(',')));
  return `${header}\n${rows.join('\n')}\n`;
}

function probePlan(room) {
  return room.lanes.map(lane => `## Normie #${lane.tokenId} ${lane.normieName}\n\n${lane.probePlan.map(p => `- [ ] ${p.stepId}: ${p.localProbe} Threshold: ${p.threshold}.`).join('\n')}`).join('\n\n');
}

function alertRoutes(room) {
  return room.lanes.map(lane => `## Normie #${lane.tokenId} ${lane.normieName}\n\n${lane.alerts.map(a => `- ${a.route}: ${a.trigger}. Recipient: ${a.recipient}.`).join('\n')}`).join('\n\n');
}

function html(room) {
  const rows = room.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td>${esc(l.serviceId)}</td><td>${esc(l.goal)}</td><td>${esc(l.cadence)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const signals = room.lanes.flatMap(l => l.signals.map(s => `<section><h3>${esc(l.tokenId)} ${esc(s.signal)}</h3><p><b>${esc(s.status)}</b> threshold: ${esc(s.threshold)}</p><p>${esc(s.probe)}</p></section>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service Observability Room</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}section{border:1px solid #444;margin:16px 0;padding:12px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.BLOCK{color:#ff7b7b}</style><h1>Normies Service Observability Room</h1><p><b>Selector:</b> ${esc(room.selector)} <b>Goal:</b> ${esc(room.goal)} <b>Cadence:</b> ${esc(room.cadence)} <b>Recipient:</b> ${esc(room.recipient)}</p><table><thead><tr><th>Token</th><th>Normie</th><th>Service</th><th>Goal</th><th>Cadence</th><th>Gate</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${rows}</tbody></table><h2>Signals</h2>${signals}<h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function safeCommands(room) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Local-only observability packet checks. No live service action is performed.'];
  for (const lane of room.lanes) {
    lines.push(`echo "Reviewing observability room for Normie #${lane.tokenId}"`);
    lines.push(`test -s "${room.relativeDir}/observability-room.json"`);
    lines.push(`test -s "${room.relativeDir}/signal-matrix.csv"`);
    lines.push(`test -s "${room.relativeDir}/probe-plan.md"`);
    lines.push(`node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!r.summary || !Array.isArray(r.lanes)) process.exit(1);' "${room.relativeDir}/observability-room.json"`);
  }
  lines.push('echo "Observability room files are present and parseable. Stop before live service work unless a human approves it."');
  return `${lines.join('\n')}\n`;
}

export function buildObservabilityRoom({ agents, selector, cadence, goal, recipient, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(normalizeAgent).map(agent => buildObservabilityLane({ agent, evidence: loadObservabilityEvidence({ tokenId: agent.tokenId, dataDir }), cadence, goal, recipient, now }));
  const room = {
    kind: 'normies-service-observability-room',
    selector,
    cadence,
    goal,
    recipient,
    generatedAt: now.toISOString(),
    lanes,
    summary: {
      tokens: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      block: lanes.filter(l => l.status === 'BLOCK').length,
      signals: lanes.reduce((sum, l) => sum + l.signals.length, 0),
      probes: lanes.reduce((sum, l) => sum + l.probePlan.length, 0),
    },
  };
  const validation = validateObservabilityRoom(room);
  if (!validation.ok) throw new Error(`Refusing to write unsafe observability room:\n${validation.errors.join('\n')}`);
  const dir = path.join(outDir, `${room.generatedAt.slice(0, 10)}-${slug(selector)}-${goal}-${cadence}-service-observability-room`);
  room.relativeDir = relativeMaybe(dir);
  const files = {
    'README.md': markdown(room),
    'observability-room.json': JSON.stringify(room, null, 2),
    'signal-matrix.csv': signalCsv(room),
    'probe-plan.md': probePlan(room),
    'alert-routes.md': alertRoutes(room),
    'index.html': html(room),
    'safe-observability-commands.sh': safeCommands(room),
  };
  for (const [name, body] of Object.entries(files)) write(path.join(dir, name), body, name.endsWith('.sh') ? 0o755 : undefined);
  const manifest = {
    kind: 'normies-service-observability-room-manifest',
    generatedAt: room.generatedAt,
    selector,
    cadence,
    goal,
    recipient,
    files: Object.keys(files).map(name => ({ path: relativeMaybe(path.join(dir, name)), sha256: hashText(files[name]) })),
    status: room.summary.block ? 'BLOCK' : room.summary.review ? 'REVIEW' : 'READY',
  };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, room, manifest };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) { usage(); return 0; }
    const all = latestCensusRows();
    const selected = selectRows(opts, all);
    const packet = buildObservabilityRoom({ agents: selected.rows, selector: selected.selector, cadence: opts.cadence, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outputDir: relativeMaybe(packet.dir), summary: packet.room.summary, manifest: packet.manifest }, null, 2));
    else console.log(`Wrote service observability room: ${relativeMaybe(packet.dir)}\nGate: ${packet.manifest.status}\nTokens: ${packet.room.summary.tokens}\nSignals: ${packet.room.summary.signals}\nSafe command script: ${relativeMaybe(path.join(packet.dir, 'safe-observability-commands.sh'))}`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

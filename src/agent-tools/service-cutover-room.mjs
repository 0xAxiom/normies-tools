#!/usr/bin/env node
/**
 * service-cutover-room.mjs - Offline service cutover rehearsal room for Normie services.
 *
 * Turns deploy plans, client kits, receipt schemas, and recovery packets into a
 * local cutover packet: readiness lanes, GO / HOLD gates, rollback plan,
 * stakeholder message drafts, JSON/CSV/HTML, and a safe local command script.
 * No network calls, no signing, no deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-cutover-room.mjs --token 7593 --window 30 --recipient operator
 *   node src/agent-tools/service-cutover-room.mjs --tokens 7593,294 --mode canary --json
 *   node src/agent-tools/service-cutover-room.mjs --recent 3 --mode maintenance
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-cutover-rooms');
const MAX_TOKEN = 9999;
const MODES = new Set(['canary', 'maintenance', 'migration', 'recovery', 'dry-run']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, window: 30, mode: 'canary', recipient: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--window') opts.window = parsePositiveInt(requireValue(argv, ++i, a), '--window', 240);
    else if (a === '--mode') opts.mode = choice(requireValue(argv, ++i, a), MODES, '--mode');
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
  console.log(`Usage:\n  node src/agent-tools/service-cutover-room.mjs --token <tokenId> [--mode canary|maintenance|migration|recovery|dry-run] [--window minutes] [--recipient operator|builder|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-cutover-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-cutover-room.mjs --recent <N>\n\nWrites an offline service cutover room: README.md, cutover-room.json, cutover-runbook.csv, rollback-plan.md, stakeholder-messages.md, index.html, manifest.json, and safe-cutover-commands.sh. No network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-cutover-room'; }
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

export function loadCutoverEvidence({ tokenId, dataDir = DATA_DIR }) {
  const deployDir = findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId);
  const clientDir = findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId);
  const studioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const benchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  const recoveryDir = findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId);
  const incidentDir = findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId);
  const deployPlan = deployDir ? readJson(path.join(deployDir, 'deploy-plan.json'), null) : null;
  const clientKit = clientDir ? readJson(path.join(clientDir, 'client-kit.json'), null) : null;
  const receiptSchema = studioDir ? readJson(path.join(studioDir, 'receipt-schema.json'), null) : null;
  const testbench = benchDir ? readJson(path.join(benchDir, 'testbench.json'), null) : null;
  const recovery = recoveryDir ? readJson(path.join(recoveryDir, 'recovery-room.json'), null) : null;
  const incident = incidentDir ? readJson(path.join(incidentDir, 'drill.json'), null) : null;
  const lane = deployPlan?.lanes?.find(l => String(l.tokenId) === String(tokenId)) || clientKit?.agents?.find(l => String(l.tokenId) === String(tokenId)) || recovery?.lanes?.find(l => String(l.tokenId) === String(tokenId)) || null;
  return { deployDir, clientDir, studioDir, benchDir, recoveryDir, incidentDir, deployPlan, clientKit, receiptSchema, testbench, recovery, incident, lane };
}

function modeSteps(mode, windowMinutes) {
  const mid = Math.max(5, Math.floor(windowMinutes / 2));
  const common = [
    { minute: -15, gate: 'READY', phase: 'packet-freeze', owner: 'operator', action: 'Freeze the local packet set and record the manifest hashes that will be reviewed.' },
    { minute: -5, gate: 'READY', phase: 'preflight', owner: 'builder', action: 'Run the generated safe command script and verify every referenced artifact is parseable.' },
    { minute: 0, gate: 'HOLD', phase: 'human-decision', owner: 'owner', action: 'Human operator decides whether the cutover may proceed outside this local dry-run packet.' },
    { minute: mid, gate: 'REVIEW', phase: 'canary-review', owner: 'builder', action: 'Compare expected receipt fields, mock endpoint cases, and rollback criteria before any supervised service change.' },
    { minute: windowMinutes, gate: 'READY', phase: 'closeout', owner: 'operator', action: 'Close the rehearsal with verified evidence hashes, unresolved owner questions, and a rollback summary.' },
  ];
  if (mode === 'migration') common.splice(3, 0, { minute: 5, gate: 'REVIEW', phase: 'data-contract', owner: 'builder', action: 'Check schema version, sample receipts, and client request envelopes for compatibility.' });
  if (mode === 'recovery') common.splice(3, 0, { minute: 5, gate: 'REVIEW', phase: 'recovery-branch', owner: 'operator', action: 'Bind recovery room blockers to rollback criteria before any public status wording.' });
  if (mode === 'maintenance') common.splice(3, 0, { minute: 5, gate: 'REVIEW', phase: 'maintenance-window', owner: 'operator', action: 'Confirm recipient notifications remain drafts until human approval.' });
  if (mode === 'dry-run') common[2] = { minute: 0, gate: 'HOLD', phase: 'dry-run-only', owner: 'operator', action: 'Stop at local rehearsal. Do not turn any command into a live service action.' };
  return common;
}

export function buildCutoverLane({ agent, evidence, mode, recipient, windowMinutes, now }) {
  const warnings = [];
  const blockers = [];
  if (!evidence.deployDir) warnings.push('missing deployment readiness plan');
  if (!evidence.clientDir) warnings.push('missing service client kit');
  if (!evidence.studioDir) warnings.push('missing receipt schema studio');
  if (!evidence.benchDir) warnings.push('missing service testbench');
  if (mode === 'recovery' && !evidence.recoveryDir) warnings.push('missing recovery room packet');
  if (mode !== 'dry-run') blockers.push('live cutover requires explicit human approval outside this packet');
  const serviceId = evidence.lane?.serviceId || evidence.clientKit?.agents?.[0]?.serviceId || evidence.recovery?.lanes?.[0]?.serviceId || `normie-${agent.tokenId}-service`;
  const status = blockers.length ? 'HOLD' : warnings.length ? 'REVIEW' : 'READY';
  const runbook = modeSteps(mode, windowMinutes).map((step, index) => ({
    ...step,
    stepId: `${agent.tokenId}-${String(index + 1).padStart(2, '0')}-${step.phase}`,
    tokenId: agent.tokenId,
    normieName: agent.name,
    recipient,
    serviceId,
    evidenceToInspect: [
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'deploy-plan.json')),
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'canary-probes.json')),
      fileSummary(evidence.clientDir && path.join(evidence.clientDir, 'client-kit.json')),
      fileSummary(evidence.studioDir && path.join(evidence.studioDir, 'receipt-schema.json')),
      fileSummary(evidence.benchDir && path.join(evidence.benchDir, 'testbench.json')),
      fileSummary(evidence.recoveryDir && path.join(evidence.recoveryDir, 'recovery-room.json')),
    ].filter(Boolean),
  }));
  const rollback = [
    'Keep the current packet as local-only evidence until a human approves live service work.',
    'Rollback trigger: any missing receipt field, unsafe command, stale packet, unresolved owner question, or schema mismatch.',
    'Rollback action: return to the last READY local packet, rerun service-testbench, and open a recovery room before public status copy.',
    'Closeout proof: manifest hashes, cutover runbook status, rollback criteria, and owner decision recorded in this packet.',
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    serviceId,
    mode,
    recipient,
    windowMinutes,
    status,
    blockers,
    warnings,
    runbook,
    rollback,
    stakeholderMessages: buildStakeholderMessages(agent, serviceId, mode, status),
    generatedAt: now.toISOString(),
  };
}

function buildStakeholderMessages(agent, serviceId, mode, status) {
  return [
    `Cutover rehearsal prepared for ${serviceId}, Normie #${agent.tokenId}. Mode: ${mode}. Local gate: ${status}.`,
    `Builder note for Normie #${agent.tokenId}: verify client envelopes, receipt fields, canary expectations, and rollback criteria before any supervised service change.`,
    `Owner note for Normie #${agent.tokenId}: this packet is a local rehearsal. Live deployment, posting, signing, funding, bonding, or broadcasting is outside scope until approved.`,
  ];
}

export function validateCutoverRoom(room) {
  const errors = [];
  if (!room || !Array.isArray(room.lanes)) errors.push('missing lanes array');
  for (const lane of room?.lanes || []) {
    if (!['READY', 'REVIEW', 'HOLD'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.runbook) || lane.runbook.length < 5) errors.push(`missing cutover runbook for ${lane.tokenId}`);
    if (!Array.isArray(lane.rollback) || lane.rollback.length < 4) errors.push(`missing rollback plan for ${lane.tokenId}`);
    for (const step of lane.runbook || []) {
      if (!['READY', 'REVIEW', 'HOLD'].includes(step.gate)) errors.push(`invalid gate for ${step.stepId}`);
      if (!step.owner || !step.action) errors.push(`missing owner/action for ${step.stepId}`);
      if (UNSAFE_RE.test(JSON.stringify(step))) errors.push(`unsafe live-action language detected in ${step.stepId}`);
    }
    if (UNSAFE_RE.test(JSON.stringify(lane.rollback))) errors.push(`unsafe rollback language detected for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane.stakeholderMessages))) errors.push(`unsafe stakeholder message detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(room) {
  const rows = room.lanes.map(lane => `| ${lane.tokenId} | ${lane.normieName} | ${lane.serviceId} | ${lane.mode} | ${lane.status} | ${lane.blockers.join('; ') || 'none'} | ${lane.warnings.join('; ') || 'none'} |`).join('\n');
  const runbook = room.lanes.flatMap(lane => lane.runbook.map(s => `| ${lane.tokenId} | ${s.minute} | ${s.phase} | ${s.gate} | ${s.owner} | ${s.action} |`)).join('\n');
  const rollback = room.lanes.map(lane => `### Normie #${lane.tokenId}\n\n${lane.rollback.map(r => `- ${r}`).join('\n')}`).join('\n\n');
  const messages = room.lanes.flatMap(lane => lane.stakeholderMessages.map(m => `- ${m}`)).join('\n');
  return `# Normies Service Cutover Room\n\nSelector: ${room.selector}\nMode: ${room.mode}\nRecipient: ${room.recipient}\nWindow: ${room.windowMinutes} minutes\nGenerated: ${room.generatedAt}\n\n## Cutover board\n\n| Token | Normie | Service | Mode | Gate | Blockers | Warnings |\n|---|---|---|---|---|---|---|\n${rows}\n\n## Rehearsal runbook\n\n| Token | Minute | Phase | Gate | Owner | Action |\n|---|---:|---|---|---|---|\n${runbook}\n\n## Rollback plan\n\n${rollback}\n\n## Stakeholder message drafts\n\n${messages}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to rehearse a service cutover before supervised live work.\n`;
}

function html(room) {
  const rows = room.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td>${esc(l.serviceId)}</td><td>${esc(l.mode)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const steps = room.lanes.flatMap(l => l.runbook.map(s => `<section><h3>${esc(s.stepId)}</h3><p><b>${esc(s.minute)} min ${esc(s.phase)}</b> ${esc(s.gate)} owned by ${esc(s.owner)}</p><p>${esc(s.action)}</p></section>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service Cutover Room</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}section{border:1px solid #444;margin:16px 0;padding:12px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.HOLD{color:#ff7b7b}</style><h1>Normies Service Cutover Room</h1><p><b>Selector:</b> ${esc(room.selector)} <b>Mode:</b> ${esc(room.mode)} <b>Recipient:</b> ${esc(room.recipient)} <b>Window:</b> ${esc(room.windowMinutes)} minutes</p><table><thead><tr><th>Token</th><th>Normie</th><th>Service</th><th>Mode</th><th>Gate</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${rows}</tbody></table><h2>Rehearsal runbook</h2>${steps}<h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function runbookCsv(room) {
  const header = ['tokenId', 'stepId', 'minute', 'phase', 'gate', 'owner', 'action'].map(csv).join(',');
  const rows = room.lanes.flatMap(lane => lane.runbook.map(s => [lane.tokenId, s.stepId, s.minute, s.phase, s.gate, s.owner, s.action].map(csv).join(',')));
  return `${header}\n${rows.join('\n')}\n`;
}

function stakeholderMessages(room) {
  return room.lanes.map(lane => `## Normie #${lane.tokenId} ${lane.normieName}\n\n${lane.stakeholderMessages.map((d, i) => `${i + 1}. ${d}`).join('\n')}`).join('\n\n');
}

function rollbackPlan(room) {
  return room.lanes.map(lane => `## Normie #${lane.tokenId} ${lane.normieName}\n\n${lane.rollback.map(r => `- ${r}`).join('\n')}`).join('\n\n');
}

function safeCommands(room) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Local-only cutover rehearsal checks. No live service action is performed.'];
  for (const lane of room.lanes) {
    lines.push(`echo "Reviewing cutover room for Normie #${lane.tokenId}"`);
    lines.push(`test -s "${room.relativeDir}/cutover-room.json"`);
    lines.push(`test -s "${room.relativeDir}/rollback-plan.md"`);
    lines.push(`node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!r.summary || !Array.isArray(r.lanes)) process.exit(1);' "${room.relativeDir}/cutover-room.json"`);
  }
  lines.push('echo "Cutover room files are present and parseable. Stop before live service work unless a human approves it."');
  return `${lines.join('\n')}\n`;
}

export function buildCutoverRoom({ agents, selector, mode, recipient, windowMinutes, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildCutoverLane({ agent, evidence: loadCutoverEvidence({ tokenId: agent.tokenId, dataDir }), mode, recipient, windowMinutes, now }));
  const room = {
    kind: 'normies-service-cutover-room',
    selector,
    mode,
    recipient,
    windowMinutes,
    generatedAt: now.toISOString(),
    lanes,
    summary: {
      tokens: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      hold: lanes.filter(l => l.status === 'HOLD').length,
      runbookSteps: lanes.reduce((sum, l) => sum + l.runbook.length, 0),
      blockers: lanes.flatMap(l => l.blockers).length,
      warnings: lanes.flatMap(l => l.warnings).length,
    },
  };
  const validation = validateCutoverRoom(room);
  if (!validation.ok) throw new Error(`Refusing to write unsafe cutover room:\n${validation.errors.join('\n')}`);
  const dir = path.join(outDir, `${room.generatedAt.slice(0, 10)}-${slug(selector)}-${mode}-${recipient}-service-cutover-room`);
  room.relativeDir = relativeMaybe(dir);
  const files = {
    'README.md': markdown(room),
    'cutover-room.json': JSON.stringify(room, null, 2),
    'cutover-runbook.csv': runbookCsv(room),
    'rollback-plan.md': rollbackPlan(room),
    'stakeholder-messages.md': stakeholderMessages(room),
    'index.html': html(room),
    'safe-cutover-commands.sh': safeCommands(room),
  };
  for (const [name, body] of Object.entries(files)) write(path.join(dir, name), body, name.endsWith('.sh') ? 0o755 : undefined);
  const manifest = {
    kind: 'normies-service-cutover-room-manifest',
    generatedAt: room.generatedAt,
    selector,
    mode,
    recipient,
    windowMinutes,
    files: Object.keys(files).map(name => ({ path: relativeMaybe(path.join(dir, name)), sha256: hashText(files[name]) })),
    status: room.summary.hold ? 'HOLD' : room.summary.review ? 'REVIEW' : 'READY',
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
    const packet = buildCutoverRoom({ agents: selected.rows, selector: selected.selector, mode: opts.mode, recipient: opts.recipient, windowMinutes: opts.window, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outputDir: relativeMaybe(packet.dir), summary: packet.room.summary, manifest: packet.manifest }, null, 2));
    else console.log(`Wrote service cutover room: ${relativeMaybe(packet.dir)}\nGate: ${packet.manifest.status}\nTokens: ${packet.room.summary.tokens}\nRunbook steps: ${packet.room.summary.runbookSteps}\nSafe command script: ${relativeMaybe(path.join(packet.dir, 'safe-cutover-commands.sh'))}`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

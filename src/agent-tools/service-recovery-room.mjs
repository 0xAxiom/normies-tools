#!/usr/bin/env node
/**
 * service-recovery-room.mjs - Offline recovery cockpit for Normie services.
 *
 * Turns service incident drills and deployment evidence into a recovery packet:
 * triage timeline, decision checkpoints, owner assignments, verification checklist,
 * status drafts, JSON/CSV/HTML, and a rerunnable local-only command script.
 * No network calls, no signing, no deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-recovery-room.mjs --token 7593 --severity degraded
 *   node src/agent-tools/service-recovery-room.mjs --tokens 7593,294 --recipient operator --json
 *   node src/agent-tools/service-recovery-room.mjs --recent 3 --severity outage
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-recovery-rooms');
const MAX_TOKEN = 9999;
const SEVERITIES = new Set(['degraded', 'outage', 'security', 'data', 'unknown']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, severity: 'degraded', recipient: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--severity') opts.severity = choice(requireValue(argv, ++i, a), SEVERITIES, '--severity');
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
  console.log(`Usage:\n  node src/agent-tools/service-recovery-room.mjs --token <tokenId> [--severity degraded|outage|security|data|unknown] [--recipient operator|builder|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-recovery-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-recovery-room.mjs --recent <N>\n\nWrites an offline recovery cockpit: README.md, recovery-room.json, recovery-timeline.csv, verification-checklist.md, status-drafts.md, index.html, and safe-recovery-commands.sh. No network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'service-recovery-room'; }
function isoDate(d) { return d.toISOString().slice(0, 10); }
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

export function loadRecoveryEvidence({ tokenId, dataDir = DATA_DIR }) {
  const incidentDir = findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId);
  const deployDir = findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId);
  const clientDir = findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId);
  const studioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const benchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  const incident = incidentDir ? readJson(path.join(incidentDir, 'drill.json'), null) : null;
  const lane = incident?.lanes?.find(l => String(l.tokenId) === String(tokenId)) || incident?.lanes?.[0] || null;
  return {
    incidentDir,
    deployDir,
    clientDir,
    studioDir,
    benchDir,
    incident,
    incidentLane: lane,
    deployPlan: deployDir ? readJson(path.join(deployDir, 'deploy-plan.json'), null) : null,
    canaryProbes: deployDir ? readJson(path.join(deployDir, 'canary-probes.json'), []) : [],
    clientKit: clientDir ? readJson(path.join(clientDir, 'client-kit.json'), null) : null,
    receiptSchema: studioDir ? readJson(path.join(studioDir, 'receipt-schema.json'), null) : null,
    testbench: benchDir ? readJson(path.join(benchDir, 'testbench.json'), null) : null,
  };
}

function severityTimeline(severity) {
  const common = [
    { minute: 0, phase: 'intake', decision: 'OPEN', owner: 'operator', action: 'Capture the symptom, affected route, latest artifact hashes, and the exact local packet under review.' },
    { minute: 5, phase: 'classify', decision: 'REVIEW', owner: 'builder', action: 'Classify the failure against incident scenario cards and receipt schema expectations.' },
    { minute: 15, phase: 'contain', decision: 'REVIEW', owner: 'operator', action: 'Freeze public claims and route all work to local dry-run packets until verification is complete.' },
    { minute: 30, phase: 'verify', decision: 'REVIEW', owner: 'builder', action: 'Run local packet validators and compare generated receipts with expected fields.' },
    { minute: 60, phase: 'closeout', decision: 'READY', owner: 'owner', action: 'Publish only the verified evidence summary after a human approves any public update.' },
  ];
  if (severity === 'security') common.splice(2, 0, { minute: 10, phase: 'isolate', decision: 'BLOCK', owner: 'operator', action: 'Treat secret paths, signer hints, and wallet instructions as hard blockers and keep the packet local.' });
  if (severity === 'data') common.splice(2, 0, { minute: 10, phase: 'integrity', decision: 'REVIEW', owner: 'builder', action: 'Hash every referenced JSON, CSV, and Markdown evidence file before accepting the recovery path.' });
  if (severity === 'outage') common.splice(2, 0, { minute: 10, phase: 'service-boundary', decision: 'REVIEW', owner: 'operator', action: 'Separate unavailable local evidence from any future live service outage before claiming user impact.' });
  return common;
}

export function buildRecoveryLane({ agent, evidence, severity, recipient, now }) {
  const warnings = [];
  const blockers = [];
  if (!evidence.incidentDir) warnings.push('missing incident drill packet');
  if (!evidence.deployDir) warnings.push('missing deployment readiness plan');
  if (!evidence.studioDir) warnings.push('missing receipt schema studio');
  if (severity === 'security') blockers.push('security severity requires operator review before any public update');
  const incidentStatus = evidence.incidentLane?.status || 'UNKNOWN';
  const serviceId = evidence.incidentLane?.serviceId || evidence.deployPlan?.lanes?.[0]?.serviceId || evidence.clientKit?.agents?.[0]?.serviceId || `normie-${agent.tokenId}-service`;
  const status = blockers.length ? 'BLOCK' : warnings.length ? 'REVIEW' : 'READY';
  const timeline = severityTimeline(severity).map((step, index) => ({
    ...step,
    stepId: `${agent.tokenId}-${String(index + 1).padStart(2, '0')}-${step.phase}`,
    tokenId: agent.tokenId,
    normieName: agent.name,
    recipient,
    serviceId,
    evidenceToInspect: [
      fileSummary(evidence.incidentDir && path.join(evidence.incidentDir, 'drill.json')),
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'deploy-plan.json')),
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'canary-probes.json')),
      fileSummary(evidence.studioDir && path.join(evidence.studioDir, 'receipt-schema.json')),
      fileSummary(evidence.benchDir && path.join(evidence.benchDir, 'testbench.json')),
    ].filter(Boolean),
  }));
  const checklist = [
    'Confirm the packet names the affected token, service id, severity, and current status.',
    'Compare the incident lane status with this recovery lane status before any public wording is drafted.',
    'Verify receipt fields locally: tokenId, decision, artifact hashes, status, and safe next command.',
    'Reject any command or copy that asks for signing, funding, posting, deployment, Bankr submission, or broadcast.',
    'Record the closeout evidence hashes and owner questions before handoff.',
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    severity,
    recipient,
    serviceId,
    status,
    incidentStatus,
    blockers,
    warnings,
    timeline,
    checklist,
    statusDrafts: buildStatusDrafts(agent, serviceId, severity, status, incidentStatus),
    generatedAt: now.toISOString(),
  };
}

function buildStatusDrafts(agent, serviceId, severity, status, incidentStatus) {
  return [
    `Recovery room opened for ${serviceId}, Normie #${agent.tokenId}. Severity: ${severity}. Local status: ${status}. Incident packet status: ${incidentStatus}.`,
    `Evidence review for Normie #${agent.tokenId}: receipt fields, canary expectations, and safe-boundary checks are being compared locally before any public update.`,
    `Closeout draft for Normie #${agent.tokenId}: share only verified artifact hashes, remaining owner questions, and local repair commands after human approval.`,
  ];
}

export function validateRecoveryRoom(room) {
  const errors = [];
  if (!room || !Array.isArray(room.lanes)) errors.push('missing lanes array');
  for (const lane of room?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.timeline) || lane.timeline.length < 5) errors.push(`missing recovery timeline for ${lane.tokenId}`);
    for (const step of lane.timeline || []) {
      if (!['OPEN', 'READY', 'REVIEW', 'BLOCK'].includes(step.decision)) errors.push(`invalid decision for ${step.stepId}`);
      if (!step.owner || !step.action) errors.push(`missing owner/action for ${step.stepId}`);
      if (UNSAFE_RE.test(JSON.stringify(step))) errors.push(`unsafe live-action language detected in ${step.stepId}`);
    }
    if (!Array.isArray(lane.checklist) || lane.checklist.length < 5) errors.push(`missing verification checklist for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane.statusDrafts))) errors.push(`unsafe status draft language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(room) {
  const rows = room.lanes.map(lane => `| ${lane.tokenId} | ${lane.normieName} | ${lane.severity} | ${lane.status} | ${lane.incidentStatus} | ${lane.blockers.join('; ') || 'none'} | ${lane.warnings.join('; ') || 'none'} |`).join('\n');
  const timeline = room.lanes.flatMap(lane => lane.timeline.map(s => `| ${lane.tokenId} | ${s.minute} | ${s.phase} | ${s.decision} | ${s.owner} | ${s.action} |`)).join('\n');
  const checks = room.lanes.map(lane => `### Normie #${lane.tokenId}\n\n${lane.checklist.map(c => `- [ ] ${c}`).join('\n')}`).join('\n\n');
  const drafts = room.lanes.flatMap(lane => lane.statusDrafts.map(u => `- ${u}`)).join('\n');
  return `# Normies Service Recovery Room\n\nSelector: ${room.selector}\nSeverity: ${room.severity}\nRecipient: ${room.recipient}\nGenerated: ${room.generatedAt}\n\n## Recovery board\n\n| Token | Normie | Severity | Status | Incident status | Blockers | Warnings |\n|---|---|---|---|---|---|---|\n${rows}\n\n## Triage timeline\n\n| Token | Minute | Phase | Decision | Owner | Action |\n|---|---:|---|---|---|---|\n${timeline}\n\n## Verification checklist\n\n${checks}\n\n## Status drafts\n\n${drafts}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to coordinate recovery evidence before any supervised public service response.\n`;
}

function html(room) {
  const rows = room.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td>${esc(l.severity)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.incidentStatus)}</td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const steps = room.lanes.flatMap(l => l.timeline.map(s => `<section><h3>${esc(s.stepId)}</h3><p><b>${esc(s.minute)} min ${esc(s.phase)}</b> ${esc(s.decision)} owned by ${esc(s.owner)}</p><p>${esc(s.action)}</p></section>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service Recovery Room</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}section{border:1px solid #444;margin:16px 0;padding:12px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.BLOCK{color:#ff7b7b}</style><h1>Normies Service Recovery Room</h1><p><b>Selector:</b> ${esc(room.selector)} <b>Severity:</b> ${esc(room.severity)} <b>Recipient:</b> ${esc(room.recipient)}</p><table><thead><tr><th>Token</th><th>Normie</th><th>Severity</th><th>Status</th><th>Incident status</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${rows}</tbody></table><h2>Triage timeline</h2>${steps}<h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function timelineCsv(room) {
  const header = ['tokenId', 'stepId', 'minute', 'phase', 'decision', 'owner', 'action'].map(csv).join(',');
  const rows = room.lanes.flatMap(lane => lane.timeline.map(s => [lane.tokenId, s.stepId, s.minute, s.phase, s.decision, s.owner, s.action].map(csv).join(',')));
  return `${header}\n${rows.join('\n')}\n`;
}

function statusDrafts(room) {
  return room.lanes.map(lane => `## Normie #${lane.tokenId} ${lane.normieName}\n\n${lane.statusDrafts.map((d, i) => `${i + 1}. ${d}`).join('\n')}`).join('\n\n');
}

function safeCommands(room) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Local-only recovery review commands. Inspect generated packets before any human-approved live response.'];
  for (const lane of room.lanes) {
    lines.push(`echo "Reviewing recovery room for Normie #${lane.tokenId}"`);
    lines.push(`test -s "${room.relativeDir}/recovery-room.json"`);
    lines.push(`test -s "${room.relativeDir}/verification-checklist.md"`);
    lines.push(`node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!r.summary || !Array.isArray(r.lanes)) process.exit(1);' "${room.relativeDir}/recovery-room.json"`);
  }
  lines.push('echo "Recovery room files are present and parseable. Keep all live actions out of this script."');
  return `${lines.join('\n')}\n`;
}

export function buildRecoveryRoom({ agents, selector, severity, recipient, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildRecoveryLane({ agent, evidence: loadRecoveryEvidence({ tokenId: agent.tokenId, dataDir }), severity, recipient, now }));
  const room = {
    kind: 'normies-service-recovery-room',
    selector,
    severity,
    recipient,
    generatedAt: now.toISOString(),
    lanes,
    summary: {
      tokens: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      block: lanes.filter(l => l.status === 'BLOCK').length,
      timelineSteps: lanes.reduce((sum, l) => sum + l.timeline.length, 0),
    },
  };
  const validation = validateRecoveryRoom(room);
  if (!validation.ok) throw new Error(`Recovery room failed validation:\n${validation.errors.join('\n')}`);
  const dir = path.join(outDir, `${isoDate(now)}-${slug(selector)}-${severity}-${recipient}-service-recovery-room`);
  const relDir = path.relative(ROOT, dir).replaceAll(path.sep, '/');
  room.relativeDir = relDir;
  write(path.join(dir, 'README.md'), markdown(room));
  write(path.join(dir, 'recovery-room.json'), `${JSON.stringify(room, null, 2)}\n`);
  write(path.join(dir, 'recovery-timeline.csv'), timelineCsv(room));
  write(path.join(dir, 'verification-checklist.md'), lanes.map(l => `# Verification checklist: Normie #${l.tokenId}\n\n${l.checklist.map(c => `- [ ] ${c}`).join('\n')}\n`).join('\n'));
  write(path.join(dir, 'status-drafts.md'), `${statusDrafts(room)}\n`);
  write(path.join(dir, 'index.html'), html(room));
  write(path.join(dir, 'safe-recovery-commands.sh'), safeCommands(room), 0o755);
  const files = safeList(dir).sort().map(file => ({ path: `${relDir}/${file}`, sha256: hashFile(path.join(dir, file)) }));
  const manifest = { kind: 'normies-service-recovery-room-manifest', generatedAt: now.toISOString(), selector, severity, recipient, files, roomSha256: hashText(JSON.stringify(room)) };
  write(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir, room, manifest };
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { usage(); return; }
  const census = latestCensusRows();
  const { rows, selector } = selectRows(opts, census);
  const packet = buildRecoveryRoom({ agents: rows, selector, severity: opts.severity, recipient: opts.recipient, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify({ outDir: packet.dir, summary: packet.room.summary, manifest: packet.manifest }, null, 2));
  else {
    console.log(`Wrote service recovery room: ${path.relative(ROOT, packet.dir)}`);
    console.log(`Tokens: ${packet.room.summary.tokens} | READY ${packet.room.summary.ready} | REVIEW ${packet.room.summary.review} | BLOCK ${packet.room.summary.block}`);
    console.log(`Timeline steps: ${packet.room.summary.timelineSteps}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { main(); }
  catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
}

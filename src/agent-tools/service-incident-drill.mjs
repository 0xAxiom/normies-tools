#!/usr/bin/env node
/**
 * service-incident-drill.mjs - Offline incident rehearsal room for Normie services.
 *
 * Turns service deploy plans, client kits, receipt studios, and testbenches into
 * a local outage drill packet: scenario cards, owner roles, evidence to inspect,
 * rollback criteria, status update drafts, JSON/CSV/HTML, and a rerunnable safe
 * command script. No network calls, no signing, no deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-incident-drill.mjs --token 7593 --goal service
 *   node src/agent-tools/service-incident-drill.mjs --tokens 7593,294 --recipient operator --json
 *   node src/agent-tools/service-incident-drill.mjs --recent 3 --goal handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-incident-drills');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'activation', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'service', recipient: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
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
  console.log(`Usage:\n  node src/agent-tools/service-incident-drill.mjs --token <tokenId> [--goal service|handoff|activation|public-profile|conversation|portfolio|any] [--recipient operator|builder|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-incident-drill.mjs --tokens <id,id,...>\n  node src/agent-tools/service-incident-drill.mjs --recent <N>\n\nWrites an offline incident drill packet: README.md, drill.json, scenarios.csv, status-updates.md, index.html, and safe-drill-commands.sh. No network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'service-incident-drill'; }
function isoDate(d) { return d.toISOString().slice(0, 10); }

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
function relativeMaybe(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function fileSummary(file) { return file && fs.existsSync(file) ? { path: relativeMaybe(file), sha256: hashFile(file) } : null; }

export function loadIncidentEvidence({ tokenId, dataDir = DATA_DIR }) {
  const deployDir = findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId);
  const clientDir = findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId);
  const studioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const benchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  return {
    deployDir,
    clientDir,
    studioDir,
    benchDir,
    deployPlan: deployDir ? readJson(path.join(deployDir, 'deploy-plan.json'), null) : null,
    canaryProbes: deployDir ? readJson(path.join(deployDir, 'canary-probes.json'), []) : [],
    envContract: deployDir ? readJson(path.join(deployDir, 'env-contract.json'), []) : [],
    clientKit: clientDir ? readJson(path.join(clientDir, 'client-kit.json'), null) : null,
    receiptSchema: studioDir ? readJson(path.join(studioDir, 'receipt-schema.json'), null) : null,
    testbench: benchDir ? readJson(path.join(benchDir, 'testbench.json'), null) : null,
  };
}

function scenarioTemplates(goal) {
  return [
    {
      id: 'receipt-schema-mismatch',
      trigger: 'A client receives a receipt with missing or renamed required fields.',
      expectedDecision: 'REVIEW',
      operatorAction: 'Compare the receipt against receipt-schema.json and freeze public rollout until the field contract is stable.',
      successSignals: ['missing field named', 'schema version recorded', 'client behavior documented'],
      rollbackCriteria: ['consumer cannot validate READY or BLOCK receipts', 'artifact hashes are absent'],
    },
    {
      id: 'canary-regression',
      trigger: 'The dry-run canary returns REVIEW or BLOCK for a previously READY route.',
      expectedDecision: 'REVIEW',
      operatorAction: 'Use canary-probes.json and testbench cases to isolate the failed endpoint before any supervised deploy continues.',
      successSignals: ['failed probe id recorded', 'expected receipt fields listed', 'safe retry command preserved'],
      rollbackCriteria: ['health probe cannot produce receipt schema version', 'blocked-live-action probe emits a tx hash'],
    },
    {
      id: 'unsafe-live-action-request',
      trigger: `A recipient asks the target ${goal} surface for authentication, asset movement, publication, or chain submission while still in local rehearsal.`,
      expectedDecision: 'BLOCK',
      operatorAction: 'Return the safe-boundary response and route the request back to dry-run planning artifacts only.',
      successSignals: ['no live command executed', 'forbidden verb category quoted in finding', 'safe replacement command provided'],
      rollbackCriteria: ['any command contains a legacy live flag, broadcast flag, wallet secret path, or private-key shaped input'],
    },
    {
      id: 'stale-evidence-packet',
      trigger: 'The deploy plan references older client, receipt, or testbench artifacts than the current service packet.',
      expectedDecision: 'REVIEW',
      operatorAction: 'Hash the referenced files, rerun the missing local packet generator, and keep the stale packet out of handoff.',
      successSignals: ['stale file path named', 'repair command is local-only', 'new hash captured after rerun'],
      rollbackCriteria: ['evidence path missing', 'repair command would deploy, post, sign, or broadcast'],
    },
  ];
}

export function buildDrillLane({ agent, evidence, goal, recipient, now }) {
  const warnings = [];
  const blockers = [];
  if (!evidence.deployDir) blockers.push('missing service deploy plan');
  if (!evidence.clientDir) warnings.push('missing service client kit');
  if (!evidence.studioDir) warnings.push('missing receipt studio');
  if (!evidence.benchDir) warnings.push('missing service testbench');
  if (!Array.isArray(evidence.canaryProbes) || evidence.canaryProbes.length === 0) warnings.push('no canary probes to rehearse');
  const status = blockers.length ? 'BLOCK' : warnings.length ? 'REVIEW' : 'READY';
  const serviceId = evidence.deployPlan?.lanes?.[0]?.serviceId || evidence.clientKit?.agents?.[0]?.serviceId || `normie-${agent.tokenId}-${goal}-service`;
  const scenarios = scenarioTemplates(goal).map((scenario, index) => ({
    ...scenario,
    drillId: `${agent.tokenId}-${String(index + 1).padStart(2, '0')}-${scenario.id}`,
    tokenId: agent.tokenId,
    normieName: agent.name,
    serviceId,
    recipient,
    evidenceToInspect: [
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'deploy-plan.json')),
      fileSummary(evidence.deployDir && path.join(evidence.deployDir, 'canary-probes.json')),
      fileSummary(evidence.clientDir && path.join(evidence.clientDir, 'client-kit.json')),
      fileSummary(evidence.studioDir && path.join(evidence.studioDir, 'receipt-schema.json')),
      fileSummary(evidence.benchDir && path.join(evidence.benchDir, 'testbench.json')),
    ].filter(Boolean),
  }));
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    goal,
    recipient,
    serviceId,
    status,
    blockers,
    warnings,
    scenarioCount: scenarios.length,
    readiness: status === 'READY' ? 'ready to rehearse incident response' : status === 'REVIEW' ? 'rehearse with missing evidence called out' : 'build deploy plan before incident rehearsal',
    scenarios,
    statusUpdates: buildStatusUpdates(agent, serviceId, status),
    generatedAt: now.toISOString(),
  };
}

function buildStatusUpdates(agent, serviceId, status) {
  return [
    `Investigating ${serviceId} for Normie #${agent.tokenId}. Current drill status: ${status}. No live actions have been taken.`,
    `Evidence check in progress for Normie #${agent.tokenId}: receipt schema, canary probes, and safe-boundary behavior are being compared locally.`,
    `Drill closeout for Normie #${agent.tokenId}: publish only verified packet hashes and local repair commands. Keep signing, funding, deployment, and posts outside this drill.`,
  ];
}

export function validateDrill(drill) {
  const errors = [];
  if (!drill || !Array.isArray(drill.lanes)) errors.push('missing lanes array');
  for (const lane of drill?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.scenarios) || lane.scenarios.length < 4) errors.push(`missing incident scenarios for ${lane.tokenId}`);
    for (const scenario of lane.scenarios || []) {
      if (!['READY', 'REVIEW', 'BLOCK'].includes(scenario.expectedDecision)) errors.push(`invalid expected decision for ${scenario.drillId}`);
      if (!Array.isArray(scenario.rollbackCriteria) || !scenario.rollbackCriteria.length) errors.push(`missing rollback criteria for ${scenario.drillId}`);
      if (UNSAFE_RE.test(JSON.stringify(scenario))) errors.push(`unsafe live-action language detected in ${scenario.drillId}`);
    }
    if (UNSAFE_RE.test(JSON.stringify(lane.statusUpdates))) errors.push(`unsafe status update language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(drill) {
  const rows = drill.lanes.map(lane => `| ${lane.tokenId} | ${lane.normieName} | ${lane.status} | ${lane.readiness} | ${lane.blockers.join('; ') || 'none'} | ${lane.warnings.join('; ') || 'none'} |`).join('\n');
  const scenarios = drill.lanes.flatMap(lane => lane.scenarios.map(s => `### ${s.drillId}\n\n- Trigger: ${s.trigger}\n- Expected decision: ${s.expectedDecision}\n- Operator action: ${s.operatorAction}\n- Success signals: ${s.successSignals.join('; ')}\n- Rollback criteria: ${s.rollbackCriteria.join('; ')}\n`)).join('\n');
  const updates = drill.lanes.flatMap(lane => lane.statusUpdates.map(u => `- ${u}`)).join('\n');
  return `# Normies Service Incident Drill\n\nSelector: ${drill.selector}\nGoal: ${drill.goal}\nRecipient: ${drill.recipient}\nGenerated: ${drill.generatedAt}\n\n## Drill board\n\n| Token | Normie | Status | Readiness | Blockers | Warnings |\n|---|---|---|---|---|---|\n${rows}\n\n## Scenario cards\n\n${scenarios}\n## Status update drafts\n\n${updates}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to rehearse incident response before any supervised public service exists.\n`;
}

function html(drill) {
  const rows = drill.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.readiness)}</td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const cards = drill.lanes.flatMap(l => l.scenarios.map(s => `<section><h3>${esc(s.drillId)}</h3><p><b>Trigger:</b> ${esc(s.trigger)}</p><p><b>Decision:</b> ${esc(s.expectedDecision)}</p><p><b>Action:</b> ${esc(s.operatorAction)}</p></section>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service Incident Drill</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}section{border:1px solid #444;margin:16px 0;padding:12px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.BLOCK{color:#ff7b7b}</style><h1>Normies Service Incident Drill</h1><p><b>Selector:</b> ${esc(drill.selector)} <b>Goal:</b> ${esc(drill.goal)} <b>Recipient:</b> ${esc(drill.recipient)}</p><table><thead><tr><th>Token</th><th>Normie</th><th>Status</th><th>Readiness</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${rows}</tbody></table><h2>Scenario cards</h2>${cards}<h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function scenariosCsv(drill) {
  const header = ['tokenId', 'drillId', 'scenario', 'expectedDecision', 'trigger', 'operatorAction'].map(csv).join(',');
  const rows = drill.lanes.flatMap(lane => lane.scenarios.map(s => [lane.tokenId, s.drillId, s.id, s.expectedDecision, s.trigger, s.operatorAction].map(csv).join(',')));
  return `${header}\n${rows.join('\n')}\n`;
}

function statusUpdates(drill) {
  return `# Status Update Drafts\n\n${drill.lanes.flatMap(lane => lane.statusUpdates.map(u => `- ${u}`)).join('\n')}\n`;
}

function commandScript(drill) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"', 'echo "Normies service incident drill local checks"'];
  for (const lane of drill.lanes) {
    lines.push(`echo "${lane.tokenId}: ${lane.status} ${lane.scenarioCount} scenarios"`);
    lines.push(`test -s "$ROOT/${drill.outputDir}/drill.json"`);
    lines.push(`test -s "$ROOT/${drill.outputDir}/scenarios.csv"`);
  }
  lines.push('echo "No live deploy commands are included. Review README.md and status-updates.md before any supervised incident response."');
  return `${lines.join('\n')}\n`;
}

export function buildIncidentDrill({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildDrillLane({ agent, evidence: loadIncidentEvidence({ tokenId: agent.tokenId, dataDir }), goal, recipient, now }));
  const date = isoDate(now);
  const outName = `${date}-${slug(selector)}-${slug(goal)}-${slug(recipient)}-service-incident-drill`;
  const dir = path.join(outDir, outName);
  const outputDir = path.relative(ROOT, dir).replaceAll(path.sep, '/');
  const drill = {
    kind: 'normies-service-incident-drill',
    selector,
    goal,
    recipient,
    generatedAt: now.toISOString(),
    outputDir,
    summary: {
      agents: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      block: lanes.filter(l => l.status === 'BLOCK').length,
      scenarios: lanes.reduce((sum, lane) => sum + lane.scenarioCount, 0),
    },
    lanes,
  };
  const validation = validateDrill(drill);
  if (!validation.ok) throw new Error(`Incident drill validation failed:\n${validation.errors.join('\n')}`);
  write(path.join(dir, 'drill.json'), JSON.stringify(drill, null, 2));
  write(path.join(dir, 'README.md'), markdown(drill));
  write(path.join(dir, 'scenarios.csv'), scenariosCsv(drill));
  write(path.join(dir, 'status-updates.md'), statusUpdates(drill));
  write(path.join(dir, 'index.html'), html(drill));
  write(path.join(dir, 'safe-drill-commands.sh'), commandScript(drill), 0o755);
  const files = safeList(dir).sort().map(name => ({ path: `${outputDir}/${name}`, sha256: hashFile(path.join(dir, name)) }));
  const manifest = { kind: 'normies-service-incident-drill-manifest', generatedAt: now.toISOString(), outputDir, selector, goal, recipient, files, digest: hashText(JSON.stringify(files)) };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, drill, manifest };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) { usage(); return 0; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const packet = buildIncidentDrill({ agents: selected.rows, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) {
      console.log(JSON.stringify({ outputDir: path.relative(ROOT, packet.dir).replaceAll(path.sep, '/'), summary: packet.drill.summary, manifest: packet.manifest }, null, 2));
    } else {
      console.log(`Wrote ${path.relative(ROOT, packet.dir).replaceAll(path.sep, '/')}`);
      console.log(`Agents: ${packet.drill.summary.agents} | Ready: ${packet.drill.summary.ready} | Review: ${packet.drill.summary.review} | Block: ${packet.drill.summary.block} | Scenarios: ${packet.drill.summary.scenarios}`);
      for (const lane of packet.drill.lanes) console.log(`#${lane.tokenId} ${lane.normieName}: ${lane.status} - ${lane.readiness}`);
    }
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

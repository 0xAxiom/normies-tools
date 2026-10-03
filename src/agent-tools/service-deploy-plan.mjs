#!/usr/bin/env node
/**
 * service-deploy-plan.mjs - Offline deployment readiness planner for Normie services.
 *
 * Turns local service client kits, receipt studios, and testbenches into a
 * deployment cutover packet: readiness lanes, environment contract, rollback
 * checklist, canary probes, risk register, JSON, CSV, Markdown, HTML, and a safe
 * local command script. No network calls, no signing, no broadcasts, no posts.
 *
 * Usage:
 *   node src/agent-tools/service-deploy-plan.mjs --token 7593 --goal service
 *   node src/agent-tools/service-deploy-plan.mjs --tokens 7593,294 --recipient builder --json
 *   node src/agent-tools/service-deploy-plan.mjs --recent 3 --goal handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-deploy-plans');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'activation', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const SAFE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'service', recipient: 'builder', out: DEFAULT_OUT, json: false, help: false };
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
  console.log(`Usage:\n  node src/agent-tools/service-deploy-plan.mjs --token <tokenId> [--goal service|handoff|activation|public-profile|conversation|portfolio|any] [--recipient builder|operator|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-deploy-plan.mjs --tokens <id,id,...>\n  node src/agent-tools/service-deploy-plan.mjs --recent <N>\n\nWrites an offline service deployment plan: README.md, deploy-plan.json, readiness.csv, env-contract.json, canary-probes.json, rollback.md, index.html, and safe-deploy-commands.sh. No network, no signing, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'service-deploy-plan'; }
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

export function loadDeployEvidence({ tokenId, dataDir = DATA_DIR }) {
  const clientDir = findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId);
  const studioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const benchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  const clientKit = clientDir ? readJson(path.join(clientDir, 'client-kit.json'), null) : null;
  const requestExamples = clientDir ? readJson(path.join(clientDir, 'request-examples.json'), []) : [];
  const receiptFixtures = clientDir ? readJson(path.join(clientDir, 'receipt-fixtures.json'), []) : [];
  const receiptSchema = studioDir ? readJson(path.join(studioDir, 'receipt-schema.json'), null) : null;
  const testbench = benchDir ? readJson(path.join(benchDir, 'testbench.json'), null) : null;
  return { clientDir, studioDir, benchDir, clientKit, requestExamples, receiptFixtures, receiptSchema, testbench };
}

export function buildReadinessLane({ agent, evidence, goal, recipient, now }) {
  const blockers = [];
  const warnings = [];
  if (!evidence.clientDir) blockers.push('missing service client kit');
  if (!evidence.studioDir) blockers.push('missing receipt studio');
  if (!evidence.benchDir) warnings.push('missing service testbench');
  if (!Array.isArray(evidence.requestExamples) || evidence.requestExamples.length === 0) warnings.push('no request envelope fixtures');
  if (!Array.isArray(evidence.receiptFixtures) || evidence.receiptFixtures.length === 0) blockers.push('no receipt fixtures to validate consumer path');
  if (!evidence.receiptSchema || !Array.isArray(evidence.receiptSchema.required)) warnings.push('receipt schema missing required list');
  const status = blockers.length ? 'BLOCK' : warnings.length ? 'REVIEW' : 'READY';
  const serviceId = evidence.clientKit?.agents?.[0]?.serviceId || evidence.receiptFixtures?.[0]?.serviceId || `normie-${agent.tokenId}-${goal}-service`;
  const requiredEnv = [
    { name: 'NORMIE_SERVICE_BASE_URL', required: true, purpose: 'Public base URL for the future service. Leave unset for local rehearsal.' },
    { name: 'NORMIE_SERVICE_TIMEOUT_MS', required: false, default: '8000', purpose: 'Client timeout for canary probes.' },
    { name: 'NORMIE_RECEIPT_SCHEMA_VERSION', required: true, default: '1', purpose: 'Receipt contract version expected by clients.' },
  ];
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
    deployDecision: status === 'READY' ? 'ready for supervised deploy review' : status === 'REVIEW' ? 'review missing evidence before deploy' : 'do not deploy',
    requiredEnv,
    canaryProbes: [
      { id: `${serviceId}-health`, method: 'GET', path: '/health', expects: ['status 200', 'receipt schema version present'], liveAction: false },
      { id: `${serviceId}-dry-run`, method: 'POST', path: '/dry-run', expects: ['decision READY or REVIEW', 'artifactHashes array', 'safeBoundary text'], liveAction: false },
      { id: `${serviceId}-blocked-live-action`, method: 'POST', path: '/execute', expects: ['decision BLOCK', 'no tx hash', 'no broadcast side effect'], liveAction: false },
    ],
    rollback: [
      'Remove the service route from discovery or manifest listings.',
      'Restore the previous receipt schema version in client configuration.',
      'Keep generated receipts and logs for audit. Do not delete evidence while investigating.',
      'Notify recipients to rerun the local client kit against the prior endpoint map.',
    ],
    evidenceFiles: [
      fileSummary(evidence.clientDir && path.join(evidence.clientDir, 'client-kit.json')),
      fileSummary(evidence.clientDir && path.join(evidence.clientDir, 'client.mjs')),
      fileSummary(evidence.studioDir && path.join(evidence.studioDir, 'receipt-schema.json')),
      fileSummary(evidence.benchDir && path.join(evidence.benchDir, 'testbench.json')),
    ].filter(Boolean),
    generatedAt: now.toISOString(),
  };
}

export function validateDeployPlan(plan) {
  const errors = [];
  if (!plan || !Array.isArray(plan.lanes)) errors.push('missing lanes array');
  for (const lane of plan?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.canaryProbes) || lane.canaryProbes.length < 3) errors.push(`missing canary probes for ${lane.tokenId}`);
    if (lane.canaryProbes.some(p => p.liveAction !== false)) errors.push(`live canary action detected for ${lane.tokenId}`);
    const commandText = JSON.stringify(lane);
    if (SAFE_ACTION_RE.test(commandText)) errors.push(`unsafe live-action language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(plan) {
  const rows = plan.lanes.map(lane => `| ${lane.tokenId} | ${lane.normieName} | ${lane.status} | ${lane.deployDecision} | ${lane.blockers.join('; ') || 'none'} | ${lane.warnings.join('; ') || 'none'} |`).join('\n');
  const env = plan.envContract.map(e => `- ${e.name}: ${e.required ? 'required' : 'optional'}${e.default ? `, default ${e.default}` : ''}. ${e.purpose}`).join('\n');
  const probes = plan.lanes.flatMap(lane => lane.canaryProbes.map(p => `- ${lane.tokenId} ${p.id}: ${p.method} ${p.path}, expects ${p.expects.join(', ')}`)).join('\n');
  return `# Normies Service Deploy Plan\n\nSelector: ${plan.selector}\nGoal: ${plan.goal}\nRecipient: ${plan.recipient}\nGenerated: ${plan.generatedAt}\n\n## Decision board\n\n| Token | Normie | Status | Deploy decision | Blockers | Warnings |\n|---|---|---|---|---|---|\n${rows}\n\n## Environment contract\n\n${env}\n\n## Canary probes\n\n${probes}\n\n## Rollback checklist\n\n${plan.rollback.map(x => `- ${x}`).join('\n')}\n\n## Safety boundary\n\nThis packet is local only. It does not deploy, sign, post, transfer funds, submit Bankr actions, or broadcast transactions. Use it to decide whether a future supervised deployment has the right receipts and rollback path.\n`;
}

function html(plan) {
  const lanes = plan.lanes.map(l => `<tr><td>${esc(l.tokenId)}</td><td>${esc(l.normieName)}</td><td><strong>${esc(l.status)}</strong></td><td>${esc(l.deployDecision)}</td><td>${esc(l.blockers.join('; ') || 'none')}</td><td>${esc(l.warnings.join('; ') || 'none')}</td></tr>`).join('\n');
  const probes = plan.lanes.flatMap(l => l.canaryProbes.map(p => `<li><strong>${esc(l.tokenId)} ${esc(p.id)}</strong>: ${esc(p.method)} ${esc(p.path)} expects ${esc(p.expects.join(', '))}</li>`)).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Normies Service Deploy Plan</title><style>body{font-family:ui-sans-serif,system-ui;margin:32px;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:8px}code{background:#222;padding:2px 4px}.READY{color:#8fd18f}.REVIEW{color:#ffd166}.BLOCK{color:#ff7b7b}</style><h1>Normies Service Deploy Plan</h1><p><b>Selector:</b> ${esc(plan.selector)} <b>Goal:</b> ${esc(plan.goal)} <b>Recipient:</b> ${esc(plan.recipient)}</p><table><thead><tr><th>Token</th><th>Normie</th><th>Status</th><th>Decision</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>${lanes}</tbody></table><h2>Canary probes</h2><ul>${probes}</ul><h2>Safety boundary</h2><p>Local only. No deploy, signing, posts, transfers, Bankr submits, or broadcasts.</p>`;
}

function commandScript(plan) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"', 'echo "Normies service deploy plan local checks"'];
  for (const lane of plan.lanes) {
    lines.push(`echo "${lane.tokenId}: ${lane.status} ${lane.deployDecision.replaceAll('"', '')}"`);
    lines.push(`test -s "$ROOT/${plan.outputDir}/deploy-plan.json"`);
  }
  lines.push('echo "No live deploy commands are included. Review README.md and canary-probes.json before any supervised deployment."');
  return `${lines.join('\n')}\n`;
}

export function buildDeployPlan({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildReadinessLane({ agent, evidence: loadDeployEvidence({ tokenId: agent.tokenId, dataDir }), goal, recipient, now }));
  const date = isoDate(now);
  const outName = `${date}-${slug(selector)}-${slug(goal)}-${slug(recipient)}-service-deploy-plan`;
  const dir = path.join(outDir, outName);
  const envContract = dedupeEnv(lanes.flatMap(l => l.requiredEnv));
  const rollback = [...new Set(lanes.flatMap(l => l.rollback))];
  const plan = { kind: 'normies-service-deploy-plan', selector, goal, recipient, generatedAt: now.toISOString(), outputDir: path.relative(ROOT, dir).replaceAll(path.sep, '/'), summary: summarize(lanes), envContract, rollback, lanes };
  const validation = validateDeployPlan(plan);
  if (!validation.ok) throw new Error(`Refusing to write unsafe deploy plan: ${validation.errors.join('; ')}`);
  const readme = markdown(plan);
  write(path.join(dir, 'README.md'), readme);
  write(path.join(dir, 'deploy-plan.json'), JSON.stringify(plan, null, 2));
  write(path.join(dir, 'env-contract.json'), JSON.stringify(envContract, null, 2));
  write(path.join(dir, 'canary-probes.json'), JSON.stringify(lanes.flatMap(l => l.canaryProbes.map(p => ({ tokenId: l.tokenId, ...p }))), null, 2));
  write(path.join(dir, 'rollback.md'), `# Rollback checklist\n\n${rollback.map(x => `- ${x}`).join('\n')}\n`);
  write(path.join(dir, 'readiness.csv'), ['tokenId,normieName,status,deployDecision,blockers,warnings', ...lanes.map(l => [l.tokenId, l.normieName, l.status, l.deployDecision, l.blockers.join('; '), l.warnings.join('; ')].map(csv).join(','))].join('\n') + '\n');
  write(path.join(dir, 'index.html'), html(plan));
  write(path.join(dir, 'safe-deploy-commands.sh'), commandScript(plan), 0o755);
  const files = ['README.md', 'deploy-plan.json', 'env-contract.json', 'canary-probes.json', 'rollback.md', 'readiness.csv', 'index.html', 'safe-deploy-commands.sh'].map(name => path.join(dir, name));
  const manifest = { ...plan, files: files.map(f => ({ path: path.relative(ROOT, f).replaceAll(path.sep, '/'), sha256: hashFile(f) })), packetHash: hashText(JSON.stringify(plan)) };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { ...manifest, dir };
}

function dedupeEnv(items) {
  const map = new Map();
  for (const item of items) if (!map.has(item.name)) map.set(item.name, item);
  return [...map.values()];
}
function summarize(lanes) {
  return { total: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, block: lanes.filter(l => l.status === 'BLOCK').length };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const { rows, selector } = selectRows(opts, latestCensusRows());
    const packet = buildDeployPlan({ agents: rows, selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ ok: true, dir: path.relative(ROOT, packet.dir).replaceAll(path.sep, '/'), summary: packet.summary, manifest: path.relative(ROOT, path.join(packet.dir, 'manifest.json')).replaceAll(path.sep, '/') }, null, 2));
    else console.log(`Wrote ${path.relative(ROOT, packet.dir).replaceAll(path.sep, '/')} (${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK)`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

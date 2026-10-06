#!/usr/bin/env node
/**
 * service-operator-handoff.mjs - Offline operator handoff packet for Normie services.
 *
 * Turns local service readiness packets into a single operator-facing handoff:
 * acceptance gates, runbook, escalation matrix, evidence manifest, CSV tasks,
 * HTML review room, and a local verifier. No network calls, no signing, no
 * deploys, no posts, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-operator-handoff.mjs --token 7593 --recipient builder --mode cutover
 *   node src/agent-tools/service-operator-handoff.mjs --tokens 7593,294 --mode incident --json
 *   node src/agent-tools/service-operator-handoff.mjs --recent 3 --recipient owner
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-operator-handoffs');
const MAX_TOKEN = 9999;
const MODES = new Set(['launch', 'cutover', 'incident', 'recovery', 'handoff', 'service']);
const RECIPIENTS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, recipient: 'operator', mode: 'handoff', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--mode') opts.mode = choice(requireValue(argv, ++i, a), MODES, '--mode');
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
  console.log(`Usage:\n  node src/agent-tools/service-operator-handoff.mjs --token <tokenId> [--recipient owner|builder|operator|recipient|agent] [--mode launch|cutover|incident|recovery|handoff|service] [--out <dir>] [--json]\n  node src/agent-tools/service-operator-handoff.mjs --tokens <id,id,...>\n  node src/agent-tools/service-operator-handoff.mjs --recent <N>\n\nWrites an offline service operator handoff: README.md, handoff.json, acceptance-gates.md, runbook.md, escalation-matrix.csv, evidence-manifest.csv, index.html, and verify-handoff.sh. Local only: no network, no signing, no deploys, no posts, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-operator-handoff'; }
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

export function loadHandoffEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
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
    slo: dirs.slo ? readJson(path.join(dirs.slo, 'slo-board.json'), null) : null,
    observability: dirs.observability ? readJson(path.join(dirs.observability, 'observability-room.json'), null) : null,
    cutover: dirs.cutover ? readJson(path.join(dirs.cutover, 'cutover-room.json'), null) : null,
    recovery: dirs.recovery ? readJson(path.join(dirs.recovery, 'recovery-room.json'), null) : null,
    incident: dirs.incident ? readJson(path.join(dirs.incident, 'drill.json'), null) : null,
    deploy: dirs.deploy ? readJson(path.join(dirs.deploy, 'deploy-plan.json'), null) : null,
    client: dirs.client ? readJson(path.join(dirs.client, 'client-kit.json'), null) : null,
    studio: dirs.studio ? readJson(path.join(dirs.studio, 'receipt-schema.json'), null) : null,
    testbench: dirs.testbench ? readJson(path.join(dirs.testbench, 'testbench.json'), null) : null,
  };
  const serviceId = data.slo?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.observability?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.cutover?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.deploy?.lanes?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || data.client?.agents?.find(l => String(l.tokenId) === String(tokenId))?.serviceId
    || `normie-${tokenId}-service`;
  return { dirs, data, serviceId };
}

function evidenceFiles(evidence) {
  const candidates = [
    [evidence.dirs.slo, 'slo-board.json'],
    [evidence.dirs.observability, 'observability-room.json'],
    [evidence.dirs.cutover, 'cutover-room.json'],
    [evidence.dirs.recovery, 'recovery-room.json'],
    [evidence.dirs.incident, 'drill.json'],
    [evidence.dirs.deploy, 'deploy-plan.json'],
    [evidence.dirs.client, 'client-kit.json'],
    [evidence.dirs.studio, 'receipt-schema.json'],
    [evidence.dirs.testbench, 'testbench.json'],
  ];
  return candidates.map(([dir, file]) => fileSummary(dir && path.join(dir, file))).filter(Boolean);
}

function acceptanceGates(mode, evidence, files) {
  const gates = [
    { id: 'receipt-contract-present', status: evidence.dirs.studio ? 'PASS' : 'REVIEW', check: 'A receipt schema exists or must be created before consumers trust service responses.', command: 'node src/agent-tools/service-receipt-studio.mjs --token <token>' },
    { id: 'consumer-testbench-present', status: evidence.dirs.testbench ? 'PASS' : 'REVIEW', check: 'At least one local testbench defines READY, REVIEW, and BLOCK consumer cases.', command: 'node src/agent-tools/service-testbench.mjs --token <token>' },
    { id: 'observability-route-present', status: evidence.dirs.observability || evidence.dirs.slo ? 'PASS' : 'REVIEW', check: 'Operator can see signal thresholds, probe plan, SLOs, or alert owners before launch.', command: 'node src/agent-tools/service-observability-room.mjs --token <token>' },
    { id: 'safe-boundary-clean', status: 'PASS', check: 'Generated handoff contains no live submit, signing, deployment, posting, swap, or funding commands.', command: './verify-handoff.sh' },
  ];
  if (mode === 'cutover' || mode === 'launch') gates.push({ id: 'cutover-rehearsed', status: evidence.dirs.cutover ? 'PASS' : 'REVIEW', check: 'Cutover plan and rollback path are available before the operator changes live traffic.', command: 'node src/agent-tools/service-cutover-room.mjs --token <token>' });
  if (mode === 'incident') gates.push({ id: 'incident-drill-present', status: evidence.dirs.incident ? 'PASS' : 'REVIEW', check: 'Incident scenarios and public-safe status drafts exist before outage handling.', command: 'node src/agent-tools/service-incident-drill.mjs --token <token>' });
  if (mode === 'recovery') gates.push({ id: 'recovery-cockpit-present', status: evidence.dirs.recovery ? 'PASS' : 'REVIEW', check: 'Recovery checklist and owner checkpoints exist before repair work.', command: 'node src/agent-tools/service-recovery-room.mjs --token <token>' });
  if (files.length < 3) gates.push({ id: 'evidence-depth', status: 'REVIEW', check: 'Fewer than three local service evidence files are present; handoff is usable but should be expanded.', command: 'run the missing packet commands above' });
  return gates;
}

export function buildHandoffLane({ agent, evidence, recipient, mode, now }) {
  const files = evidenceFiles(evidence);
  const gates = acceptanceGates(mode, evidence, files);
  const blockers = [];
  if (!evidence.dirs.studio && !evidence.dirs.testbench) blockers.push('no receipt schema or service testbench for consumer-visible behavior');
  const review = gates.filter(g => g.status !== 'PASS').map(g => g.id);
  const status = blockers.length ? 'BLOCK' : review.length ? 'REVIEW' : 'READY';
  const runbook = [
    { step: 1, title: 'Open the handoff packet', action: 'Read README.md, handoff.json, and acceptance-gates.md before touching service code.' },
    { step: 2, title: 'Verify local evidence', action: 'Run verify-handoff.sh from the generated packet and inspect every REVIEW gate.' },
    { step: 3, title: 'Repair missing packets', action: 'Run only the listed local generators for missing evidence; do not sign, fund, post, deploy, or broadcast.' },
    { step: 4, title: 'Escalate live intent', action: 'If a step requires live deployment, posting, signing, funding, Tool Pass bonding, Bankr submit, or on-chain writes, stop and request operator approval.' },
  ];
  const escalation = [
    { severity: 'operator-hold', condition: 'Any generated command asks for live submit, wallet signing, funding, posting, deployment, or broadcast', owner: recipient, response: 'freeze and repair local packet wording' },
    { severity: 'builder-review', condition: 'Status is REVIEW or a required evidence packet is missing', owner: 'service builder', response: 'generate the missing local packet and rerun verifier' },
    { severity: 'owner-decision', condition: 'Status is BLOCK or no consumer receipt contract exists', owner: 'Normie owner', response: 'decide whether to narrow scope or request a new service evidence packet' },
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    serviceId: evidence.serviceId,
    recipient,
    mode,
    status,
    blockers,
    reviewGates: review,
    acceptanceGates: gates,
    runbook,
    escalation,
    evidenceFiles: files,
    generatedAt: now.toISOString(),
  };
}

export function validateHandoff(packet) {
  const errors = [];
  if (!packet || !Array.isArray(packet.lanes)) errors.push('missing lanes array');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.acceptanceGates) || lane.acceptanceGates.length < 4) errors.push(`missing acceptance gates for ${lane.tokenId}`);
    if (!Array.isArray(lane.runbook) || lane.runbook.length < 4) errors.push(`missing runbook for ${lane.tokenId}`);
    if (!Array.isArray(lane.escalation) || lane.escalation.length < 3) errors.push(`missing escalation matrix for ${lane.tokenId}`);
    if (UNSAFE_RE.test(JSON.stringify(lane))) errors.push(`unsafe live-action language detected for ${lane.tokenId}`);
  }
  return { ok: errors.length === 0, errors };
}

function markdown(packet) {
  const lines = [`# Normies service operator handoff`, '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Recipient: ${packet.recipient}`, `Mode: ${packet.mode}`, '', `Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK.`, '', '## Lanes'];
  for (const lane of packet.lanes) {
    lines.push('', `### ${lane.normieName} (#${lane.tokenId})`, '', `- Status: ${lane.status}`, `- Service: ${lane.serviceId}`, `- Evidence files: ${lane.evidenceFiles.length}`, `- Review gates: ${lane.reviewGates.length ? lane.reviewGates.join(', ') : 'none'}`);
    if (lane.blockers.length) lines.push(`- Blockers: ${lane.blockers.join('; ')}`);
    lines.push('', 'Acceptance gates:');
    for (const gate of lane.acceptanceGates) lines.push(`- ${gate.status}: ${gate.id} - ${gate.check}`);
  }
  lines.push('', '## Hard boundary', '', 'This packet is local-only. It does not authorize signing, funding, posting, deployment, Bankr submission, swaps, Tool Pass bonding, or on-chain writes.');
  return `${lines.join('\n')}\n`;
}

function acceptanceMarkdown(packet) {
  const lines = ['# Acceptance gates', ''];
  for (const lane of packet.lanes) {
    lines.push(`## Normie #${lane.tokenId} ${lane.status}`, '');
    for (const gate of lane.acceptanceGates) lines.push(`- [${gate.status === 'PASS' ? 'x' : ' '}] ${gate.id}: ${gate.check} Suggested local command: ${gate.command}`);
    lines.push('');
  }
  return lines.join('\n');
}

function runbookMarkdown(packet) {
  const lines = ['# Operator runbook', ''];
  for (const lane of packet.lanes) {
    lines.push(`## Normie #${lane.tokenId}`, '');
    for (const step of lane.runbook) lines.push(`${step.step}. ${step.title}: ${step.action}`);
    lines.push('');
  }
  return lines.join('\n');
}

function evidenceCsv(packet) {
  const rows = [['tokenId', 'serviceId', 'path', 'sha256']];
  for (const lane of packet.lanes) for (const file of lane.evidenceFiles) rows.push([lane.tokenId, lane.serviceId, file.path, file.sha256]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function escalationCsv(packet) {
  const rows = [['tokenId', 'severity', 'condition', 'owner', 'response']];
  for (const lane of packet.lanes) for (const row of lane.escalation) rows.push([lane.tokenId, row.severity, row.condition, row.owner, row.response]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function html(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} #${esc(lane.tokenId)}</h2><p><strong>${lane.status}</strong> for ${esc(lane.serviceId)}</p><ul>${lane.acceptanceGates.map(g => `<li>${esc(g.status)} ${esc(g.id)}: ${esc(g.check)}</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service operator handoff</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#eee;margin:2rem;line-height:1.45}section{border:1px solid #333;padding:1rem;margin:1rem 0;border-radius:12px}strong{color:#d8d0bd}</style></head><body><h1>Normies service operator handoff</h1><p>${esc(packet.selector)} · ${esc(packet.mode)} · ${esc(packet.recipient)}</p>${cards}</body></html>\n`;
}

function verifier(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")"', 'test -s handoff.json', 'test -s acceptance-gates.md', 'test -s runbook.md', 'test -s escalation-matrix.csv', 'test -s evidence-manifest.csv'];
  lines.push('node -e \'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("handoff.json","utf8")); if(!Array.isArray(p.lanes)||!p.summary) process.exit(1); for (const l of p.lanes){ if(!Array.isArray(l.acceptanceGates)||l.acceptanceGates.length<4) process.exit(2); if(!Array.isArray(l.runbook)||l.runbook.length<4) process.exit(3); }\'');
  lines.push('if grep -E "PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|cast send|--broadcast|--send\\b|--live\\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now" handoff.json acceptance-gates.md runbook.md escalation-matrix.csv evidence-manifest.csv >/dev/null; then echo "Unsafe live-action wording detected" >&2; exit 4; fi');
  lines.push('echo "Service operator handoff files are present, parseable, and local-only."');
  return `${lines.join('\n')}\n`;
}

export function buildOperatorHandoff({ agents, selector, recipient, mode, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(normalizeAgent).map(agent => buildHandoffLane({ agent, evidence: loadHandoffEvidence({ tokenId: agent.tokenId, dataDir }), recipient, mode, now }));
  const packet = {
    kind: 'normies-service-operator-handoff',
    selector,
    recipient,
    mode,
    generatedAt: now.toISOString(),
    lanes,
    summary: {
      tokens: lanes.length,
      ready: lanes.filter(l => l.status === 'READY').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      block: lanes.filter(l => l.status === 'BLOCK').length,
      evidenceFiles: lanes.reduce((sum, l) => sum + l.evidenceFiles.length, 0),
      gates: lanes.reduce((sum, l) => sum + l.acceptanceGates.length, 0),
    },
  };
  const validation = validateHandoff(packet);
  if (!validation.ok) throw new Error(`Refusing to write unsafe operator handoff:\n${validation.errors.join('\n')}`);
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(selector)}-${mode}-${recipient}-service-operator-handoff`);
  packet.relativeDir = relativeMaybe(dir);
  const files = {
    'README.md': markdown(packet),
    'handoff.json': JSON.stringify(packet, null, 2),
    'acceptance-gates.md': acceptanceMarkdown(packet),
    'runbook.md': runbookMarkdown(packet),
    'evidence-manifest.csv': evidenceCsv(packet),
    'escalation-matrix.csv': escalationCsv(packet),
    'index.html': html(packet),
    'verify-handoff.sh': verifier(packet),
  };
  for (const [name, body] of Object.entries(files)) write(path.join(dir, name), body, name.endsWith('.sh') ? 0o755 : undefined);
  const manifest = {
    kind: 'normies-service-operator-handoff-manifest',
    generatedAt: packet.generatedAt,
    selector,
    recipient,
    mode,
    files: Object.keys(files).map(name => ({ path: relativeMaybe(path.join(dir, name)), sha256: hashText(files[name]) })),
    status: packet.summary.block ? 'BLOCK' : packet.summary.review ? 'REVIEW' : 'READY',
  };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, packet, manifest };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) { usage(); return 0; }
    const all = latestCensusRows();
    const selected = selectRows(opts, all);
    const result = buildOperatorHandoff({ agents: selected.rows, selector: selected.selector, recipient: opts.recipient, mode: opts.mode, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outputDir: relativeMaybe(result.dir), summary: result.packet.summary, manifest: result.manifest }, null, 2));
    else console.log(`Wrote service operator handoff: ${relativeMaybe(result.dir)}\nGate: ${result.manifest.status}\nTokens: ${result.packet.summary.tokens}\nEvidence files: ${result.packet.summary.evidenceFiles}\nVerifier: ${relativeMaybe(path.join(result.dir, 'verify-handoff.sh'))}`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

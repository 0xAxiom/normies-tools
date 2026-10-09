#!/usr/bin/env node
/**
 * service-change-request-room.mjs - Offline change-request room for Normie services.
 *
 * Converts local service/support evidence into prioritized change requests, acceptance
 * criteria, rollback notes, safe local commands, JSON/CSV/Markdown/HTML, and a
 * verifier. No network calls, no signing, no deployment, no posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-change-request-room.mjs --token 7593 --mode support --owner operator
 *   node src/agent-tools/service-change-request-room.mjs --tokens 7593,294 --mode reliability --json
 *   node src/agent-tools/service-change-request-room.mjs --recent 3 --mode handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-change-requests');
const MAX_TOKEN = 9999;
const MODES = new Set(['support', 'reliability', 'handoff', 'pilot', 'launch']);
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, mode: 'support', owner: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--mode') opts.mode = choice(requireValue(argv, ++i, a), MODES, '--mode');
    else if (a === '--owner') opts.owner = choice(requireValue(argv, ++i, a), OWNERS, '--owner');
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
  console.log(`Usage:\n  node src/agent-tools/service-change-request-room.mjs --token <tokenId> [--mode support|reliability|handoff|pilot|launch] [--owner owner|builder|operator|recipient|agent] [--out <dir>] [--json]\n  node src/agent-tools/service-change-request-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-change-request-room.mjs --recent <N>\n\nWrites an offline change-request room: README.md, change-requests.json, change-requests.csv, implementation-plan.md, safe-next-commands.sh, index.html, and verify-change-requests.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-change-request-room'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }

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
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown'), missingFromCensus: Boolean(row.missingFromCensus) }; }
function findLatestDir(baseDir, tokenId) {
  const token = String(tokenId);
  const match = safeList(baseDir).filter(name => name.includes(`token-${token}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(token)) || name.includes('recent-')).sort().at(-1);
  return match ? path.join(baseDir, match) : null;
}
function evidenceFile(dir, name, kind) {
  if (!dir) return null;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  const body = readText(file);
  return { kind, path: rel(file), abs: file, sha256: hashText(body), bytes: Buffer.byteLength(body), body };
}

export function loadChangeEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    pilot: findLatestDir(path.join(dataDir, 'service-pilot-rooms'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
    deploy: findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId),
    client: findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId),
    receipt: findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId),
    testbench: findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId),
  };
  const files = [
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.pilot, 'pilot-room.json', 'pilot'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.slo, 'slo-board.json', 'slo'),
    evidenceFile(dirs.deploy, 'deploy-plan.json', 'deploy'),
    evidenceFile(dirs.client, 'client-kit.json', 'client'),
    evidenceFile(dirs.receipt, 'receipt-studio.json', 'receipt'),
    evidenceFile(dirs.testbench, 'testbench.json', 'testbench'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
function firstPath(evidence, kinds) { return evidence.files.find(f => kinds.includes(f.kind))?.path || null; }
function priority(mode, base = 'P2') { if (mode === 'launch') return 'P0'; if (mode === 'reliability') return 'P1'; return base; }
function req(id, title, priorityValue, owner, evidencePath, acceptance, rollback, safeCommand, status = 'OPEN') {
  return { id, title, priority: priorityValue, owner, evidencePath: evidencePath || null, acceptance, rollback, safeCommand, status };
}

export function buildChangeLane({ agent, evidence, mode, owner, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const requests = [];
  if (unsafeHits.length) requests.push(req('sanitize-live-action-language', 'Quarantine live-action-shaped wording before a change request leaves the repo', 'P0', 'operator', unsafeHits.join(', '), 'Unsafe wording is removed or rewritten into local-only dry-run language and the source packet hash changes.', 'Keep the prior packet copy under git history and regenerate the dependent room.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator`));
  if (agent.missingFromCensus) requests.push(req('refresh-identity-evidence', 'Token is absent from local census evidence', 'P1', 'owner', 'local census', 'A local identity packet exists before any owner or recipient-facing change is proposed.', 'Discard this change room and regenerate after identity evidence exists.', `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}`));
  if (!hasDir(evidence, 'support')) requests.push(req('create-support-source', 'No support desk found to anchor user pain and ticket priority', priority(mode), owner, null, 'Support desk exists and names at least one ticket, response template, and escalation boundary.', 'Close the change request as unscoped until support evidence exists.', `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel ${owner === 'recipient' ? 'recipient' : 'operator'} --severity degraded`));
  if (!hasDir(evidence, 'risk')) requests.push(req('add-risk-register', 'No risk register found for change safety triage', 'P1', 'builder', null, 'Risk register exists with mitigations and no hard-stop wording in generated safe commands.', 'Do not implement the service change until risk evidence is present.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`));
  if (['reliability', 'launch'].includes(mode) && !hasDir(evidence, 'observability')) requests.push(req('define-observability-signals', 'Reliability and launch changes need signal names before implementation', 'P1', 'operator', null, 'Observability room exists with at least one signal, threshold, and owner route.', 'Keep any code change behind local tests until signals exist.', `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`));
  if (['launch', 'pilot'].includes(mode) && !hasDir(evidence, 'pilot')) requests.push(req('add-pilot-feedback-loop', 'Pilot or launch mode needs recipient trial cases and feedback forms', mode === 'launch' ? 'P1' : 'P2', 'owner', null, 'Pilot room exists with trial cases, feedback prompts, and issue intake CSV.', 'Route launch work back to pilot scope.', `node src/agent-tools/service-pilot-room.mjs --token ${agent.tokenId} --goal service --audience builders`));
  if (['handoff', 'launch'].includes(mode) && !hasDir(evidence, 'acceptance')) requests.push(req('capture-acceptance-review', 'Handoff and launch changes need ACCEPT / REVIEW / REFUSE criteria', 'P2', 'recipient', null, 'Acceptance review exists and names reviewer questions plus safe next commands.', 'Keep recipient handoff in REVIEW until acceptance criteria exist.', `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`));
  if (!hasDir(evidence, 'client')) requests.push(req('prepare-client-fixture', 'No service client kit found for consumer-facing request and receipt fixtures', 'P2', 'builder', firstPath(evidence, ['receipt', 'testbench']), 'Client kit exists with request envelopes, receipt fixtures, endpoint map, and local validator.', 'Restrict implementation to schema design until a client fixture exists.', `node src/agent-tools/service-client-kit.mjs --token ${agent.tokenId} --profile operator --scenario baseline`));

  if (!requests.length) requests.push(req('ready-change-request', 'Evidence is complete enough to scope a local implementation change', 'P3', owner, firstPath(evidence, ['support', 'risk', 'acceptance', 'observability', 'client']), 'A small local implementation can be reviewed against support ticket, risk, acceptance, and client fixture receipts.', 'Revert only the proposed implementation files, keep this receipt for audit.', `node src/agent-tools/service-change-request-room.mjs --token ${agent.tokenId} --mode ${mode} --owner ${owner}`, 'READY'));

  const status = requests.some(r => r.priority === 'P0') ? 'BLOCK' : requests.some(r => r.status !== 'READY') ? 'REVIEW' : 'READY';
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    mode,
    owner,
    status,
    generatedAt: now.toISOString(),
    requests,
    implementationPlan: buildImplementationPlan({ agent, mode, status, requests }),
    safeCommands: [...new Set(requests.filter(r => r.status !== 'READY').map(r => r.safeCommand))],
    evidenceFiles: evidence.files.map(({ body, abs, ...rest }) => rest),
  };
}

function buildImplementationPlan({ agent, mode, status, requests }) {
  const open = requests.filter(r => r.status !== 'READY');
  const first = open[0] || requests[0];
  return {
    scope: `${mode} change room for ${agent.name}`,
    decision: status,
    firstChange: first?.title || 'No change requested',
    acceptanceCriteria: requests.map(r => `${r.id}: ${r.acceptance}`),
    rollbackPlan: requests.map(r => `${r.id}: ${r.rollback}`),
    liveBoundary: 'No signing, funding, Tool Pass bonding, Bankr submit, deploy, public post, or broadcast from this tool.',
  };
}

export function validateChangeRoom(packet) {
  const problems = [];
  if (!packet || !Array.isArray(packet.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!Array.isArray(lane.requests) || !lane.requests.length) problems.push(`no requests for ${lane.tokenId}`);
    if (!lane.implementationPlan?.liveBoundary) problems.push(`no live boundary for ${lane.tokenId}`);
    for (const r of lane.requests || []) {
      if (!r.id || !r.title || !r.priority || !r.owner || !r.acceptance || !r.rollback || !r.safeCommand) problems.push(`incomplete request for ${lane.tokenId}`);
      if (UNSAFE_RE.test(r.safeCommand)) problems.push(`unsafe command for ${lane.tokenId}: ${r.safeCommand}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

export function buildChangeRoom({ agents, selector, mode, owner, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildChangeLane({ agent, evidence: loadChangeEvidence({ tokenId: agent.tokenId, dataDir }), mode, owner, now }));
  const packet = {
    schema: 'normies.serviceChangeRequestRoom.v1',
    selector,
    mode,
    owner,
    generatedAt: now.toISOString(),
    summary: {
      tokens: lanes.length,
      status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY',
      requests: lanes.reduce((sum, l) => sum + l.requests.length, 0),
      liveBoundary: 'local-only change requests; no network, signing, deploy, post, or broadcast',
    },
    lanes,
  };
  const validation = validateChangeRoom(packet);
  if (!validation.ok) throw new Error(`Generated invalid change room: ${validation.problems.join('; ')}`);

  const stamp = now.toISOString().slice(0, 10);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${slug(mode)}-change-room`);
  write(path.join(dir, 'change-requests.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'change-requests.csv'), renderCsv(packet));
  write(path.join(dir, 'implementation-plan.md'), renderPlan(packet));
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'safe-next-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'verify-change-requests.sh'), renderVerifier(), 0o755);
  return { dir, packet };
}

function renderCsv(packet) {
  const rows = ['tokenId,status,requestId,priority,owner,title,evidencePath,safeCommand'];
  for (const lane of packet.lanes) for (const r of lane.requests) rows.push([lane.tokenId, lane.status, r.id, r.priority, r.owner, r.title, r.evidencePath || '', r.safeCommand].map(csv).join(','));
  return rows.join('\n') + '\n';
}
function renderPlan(packet) {
  const lines = [`# Service Change Request Room`, '', `Selector: ${packet.selector}`, `Mode: ${packet.mode}`, `Owner: ${packet.owner}`, `Status: ${packet.summary.status}`, '', '## Live boundary', '', packet.summary.liveBoundary, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', `First change: ${lane.implementationPlan.firstChange}`, '', '### Acceptance criteria');
    for (const item of lane.implementationPlan.acceptanceCriteria) lines.push(`- ${item}`);
    lines.push('', '### Rollback');
    for (const item of lane.implementationPlan.rollbackPlan) lines.push(`- ${item}`);
    lines.push('', '### Evidence');
    for (const ev of lane.evidenceFiles) lines.push(`- ${ev.kind}: ${ev.path} (${ev.sha256.slice(0, 12)})`);
    if (!lane.evidenceFiles.length) lines.push('- none found');
    lines.push('');
  }
  return lines.join('\n');
}
function renderReadme(packet) {
  return `# Service Change Request Room\n\nGenerated: ${packet.generatedAt}\n\nStatus: ${packet.summary.status}\n\nThis packet turns local Normies service evidence into scoped change requests before anyone codes, deploys, posts, signs, funds, bonds, or broadcasts.\n\nOpen \`implementation-plan.md\` for acceptance criteria and rollback notes. Use \`safe-next-commands.sh\` only for local packet generation.\n\nFiles:\n- change-requests.json\n- change-requests.csv\n- implementation-plan.md\n- safe-next-commands.sh\n- index.html\n- verify-change-requests.sh\n`;
}
function renderHtml(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)}) ${esc(lane.status)}</h2><p>${esc(lane.implementationPlan.firstChange)}</p><table><thead><tr><th>Priority</th><th>Request</th><th>Acceptance</th><th>Safe command</th></tr></thead><tbody>${lane.requests.map(r => `<tr><td>${esc(r.priority)}</td><td>${esc(r.title)}</td><td>${esc(r.acceptance)}</td><td><code>${esc(r.safeCommand)}</code></td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service change request room</title><style>body{font-family:ui-sans-serif,system-ui;margin:2rem;background:#111;color:#e8e0d4}section{border:1px solid #3b342b;padding:1rem;margin:1rem 0;background:#181512}table{width:100%;border-collapse:collapse}td,th{border-top:1px solid #3b342b;padding:.5rem;text-align:left;vertical-align:top}code{color:#d8c6a3}</style></head><body><h1>Service Change Request Room</h1><p>Status: ${esc(packet.summary.status)}. ${esc(packet.summary.liveBoundary)}.</p>${cards}</body></html>`;
}
function renderCommands(packet) {
  const commands = [...new Set(packet.lanes.flatMap(l => l.requests.filter(r => r.status !== 'READY').map(r => r.safeCommand)))];
  const body = commands.length ? commands.map(c => `printf '%s\\n' ${JSON.stringify(c)}`).join('\n') : `printf '%s\\n' 'No repair command required. Packet is READY.'`;
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../.."\n${body}\n`;
}
function renderVerifier() {
  return `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e "const fs=require('fs'); const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); if(p.schema!=='normies.serviceChangeRequestRoom.v1') throw new Error('bad schema'); if(!p.lanes?.length) throw new Error('no lanes'); for(const l of p.lanes){ if(!['READY','REVIEW','BLOCK'].includes(l.status)) throw new Error('bad lane status'); if(!l.requests?.length) throw new Error('no requests'); } console.log('OK service-change-request-room lanes='+p.lanes.length+' status='+p.summary.status);" "$DIR/change-requests.json"\ntest -s "$DIR/change-requests.csv"\ntest -s "$DIR/implementation-plan.md"\ntest -s "$DIR/index.html"\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestCensusRows();
    const { rows, selector } = selectRows(opts, census);
    const result = buildChangeRoom({ agents: rows, selector, mode: opts.mode, owner: opts.owner, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outDir: result.dir, summary: result.packet.summary }, null, 2));
    else console.log(`Wrote ${result.packet.summary.status} service change request room for ${result.packet.summary.tokens} token(s): ${path.relative(ROOT, result.dir)}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();

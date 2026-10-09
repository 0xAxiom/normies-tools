#!/usr/bin/env node
/**
 * service-release-room.mjs - Offline release room for Normie services.
 *
 * Converts local change requests, support tickets, risk registers, acceptance
 * reviews, and client/test evidence into a release packet with notes, go/no-go
 * gates, rollback plan, recipient-safe update copy, JSON/CSV/Markdown/HTML,
 * and a verifier. Local only: no network calls, no signing, no deploys, no
 * posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-release-room.mjs --token 7593 --train beta --audience builders
 *   node src/agent-tools/service-release-room.mjs --tokens 7593,294 --train stable --json
 *   node src/agent-tools/service-release-room.mjs --recent 3 --train patch
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-release-rooms');
const MAX_TOKEN = 9999;
const TRAINS = new Set(['patch', 'beta', 'stable', 'handoff']);
const AUDIENCES = new Set(['owners', 'builders', 'operators', 'recipients', 'agents']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, train: 'beta', audience: 'builders', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--train') opts.train = choice(requireValue(argv, ++i, a), TRAINS, '--train');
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
  console.log(`Usage:\n  node src/agent-tools/service-release-room.mjs --token <tokenId> [--train patch|beta|stable|handoff] [--audience owners|builders|operators|recipients|agents] [--out <dir>] [--json]\n  node src/agent-tools/service-release-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-release-room.mjs --recent <N>\n\nWrites an offline release room: README.md, service-release.json, release-gates.csv, release-notes.md, rollback-plan.md, recipient-update.md, safe-release-commands.sh, index.html, and verify-release-room.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-release-room'; }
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
  return { kind, path: rel(file), abs: file, sha256: hashText(body), bytes: Buffer.byteLength(body), body, json: readJson(file, null) };
}

export function loadReleaseEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    change: findLatestDir(path.join(dataDir, 'service-change-requests'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    pilot: findLatestDir(path.join(dataDir, 'service-pilot-rooms'), tokenId),
    client: findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId),
    receipt: findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId),
    testbench: findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId),
    deploy: findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
  };
  const files = [
    evidenceFile(dirs.change, 'change-requests.json', 'change'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.pilot, 'pilot-room.json', 'pilot'),
    evidenceFile(dirs.client, 'client-kit.json', 'client'),
    evidenceFile(dirs.receipt, 'receipt-studio.json', 'receipt'),
    evidenceFile(dirs.receipt, 'receipt-schema.json', 'receipt'),
    evidenceFile(dirs.testbench, 'testbench.json', 'testbench'),
    evidenceFile(dirs.deploy, 'deploy-plan.json', 'deploy'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.slo, 'slo-board.json', 'slo'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
function firstPath(evidence, kinds) { return evidence.files.find(f => kinds.includes(f.kind))?.path || null; }
function gate(id, title, status, owner, evidencePath, why, safeCommand) { return { id, title, status, owner, evidencePath: evidencePath || null, why, safeCommand }; }
function releasePriority(train, status) { if (status === 'BLOCK') return 'P0'; if (train === 'stable') return 'P1'; if (train === 'handoff') return 'P2'; return 'P3'; }

export function buildReleaseLane({ agent, evidence, train, audience, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const gates = [];
  if (agent.missingFromCensus) gates.push(gate('identity-evidence', 'Local census evidence exists', 'BLOCK', 'owner', 'local census', 'Release rooms need a local identity anchor before recipient-safe notes are written.', `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}`));
  if (unsafeHits.length) gates.push(gate('hard-stop-language', 'No live-action-shaped wording in evidence', 'BLOCK', 'operator', unsafeHits.join(', '), 'Generated release packets must not carry signer, Bankr, deploy, post, or transfer instructions as executable work.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator`));
  if (!hasDir(evidence, 'change')) gates.push(gate('change-request-room', 'Change request room exists', 'REVIEW', 'builder', null, 'A release needs scoped change requests before it can claim what changed.', `node src/agent-tools/service-change-request-room.mjs --token ${agent.tokenId} --mode support --owner builder`));
  if (!hasDir(evidence, 'support')) gates.push(gate('support-context', 'Support or user-pain source exists', 'REVIEW', 'operator', null, 'Release notes should point to a ticket or recipient need, not just a build artifact.', `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel operator --severity degraded`));
  if (!hasDir(evidence, 'risk')) gates.push(gate('risk-register', 'Risk register exists', train === 'patch' ? 'REVIEW' : 'BLOCK', 'builder', null, 'The release room must know which hard-stop and rollback hazards were checked.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`));
  if (!hasDir(evidence, 'acceptance')) gates.push(gate('acceptance-review', 'Acceptance review exists', train === 'handoff' || train === 'stable' ? 'BLOCK' : 'REVIEW', 'recipient', null, 'Recipient-facing releases need ACCEPT / REVIEW / REFUSE criteria before handoff.', `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient ${audience === 'recipients' ? 'recipient' : 'builder'} --mode operate`));
  if ((train === 'stable' || train === 'handoff') && !hasDir(evidence, 'client')) gates.push(gate('client-fixtures', 'Client fixtures exist', 'REVIEW', 'builder', null, 'Stable and handoff trains need request and receipt fixtures a consumer can rerun.', `node src/agent-tools/service-client-kit.mjs --token ${agent.tokenId} --profile operator --scenario baseline`));
  if ((train === 'stable' || train === 'patch') && !hasDir(evidence, 'observability')) gates.push(gate('observability-signals', 'Observability signals exist', 'REVIEW', 'operator', null, 'A release should name how the service will be watched after cutover.', `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`));

  if (!gates.length) gates.push(gate('release-ready', 'Release packet has enough local evidence to hand to the next builder', 'READY', audience.slice(0, -1) || 'builder', firstPath(evidence, ['change', 'support', 'acceptance', 'risk']), 'All required release evidence classes are present locally.', `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train ${train} --audience ${audience}`));

  const status = gates.some(g => g.status === 'BLOCK') ? 'BLOCK' : gates.some(g => g.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  const changeFile = evidence.files.find(f => f.kind === 'change');
  const requestCount = countNested(changeFile?.json, ['requests', 'changeRequests', 'tickets']);
  const releaseTitle = `${train} release room for ${agent.name}`;
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    train,
    audience,
    status,
    priority: releasePriority(train, status),
    generatedAt: now.toISOString(),
    releaseTitle,
    releaseNotes: buildReleaseNotes({ agent, train, audience, status, requestCount, evidenceFiles }),
    rollbackPlan: buildRollbackPlan({ agent, gates, train }),
    recipientUpdate: buildRecipientUpdate({ agent, train, audience, status }),
    gates,
    safeCommands: [...new Set(gates.filter(g => g.status !== 'READY').map(g => g.safeCommand))],
    evidenceFiles,
  };
}

function countNested(obj, keys) {
  if (!obj) return 0;
  let count = 0;
  const visit = (x) => {
    if (Array.isArray(x)) { count += x.length; x.forEach(visit); return; }
    if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) if (keys.includes(k)) visit(v); else if (typeof v === 'object') visit(v);
  };
  visit(obj);
  return count;
}
function buildReleaseNotes({ agent, train, audience, status, requestCount, evidenceFiles }) {
  const receipts = evidenceFiles.map(f => `${f.kind}:${f.path}`).slice(0, 8);
  return {
    headline: `${agent.name} service ${train} packet is ${status}`,
    newVerb: `${audience} can review change scope, release gates, rollback, and recipient update copy before any live service action`,
    evidenceSummary: receipts,
    requestCount,
    liveBoundary: 'No signing, funding, Tool Pass bonding, Bankr submit, deployment, public posting, or broadcast from this release room.',
  };
}
function buildRollbackPlan({ agent, gates, train }) {
  return {
    scope: `${train} release for ${agent.name}`,
    freezeRule: gates.some(g => g.status === 'BLOCK') ? 'Hold release until BLOCK gates are repaired.' : 'Freeze live action until a human accepts this local packet.',
    rollbackSteps: [
      'Revert only the proposed service implementation files in a normal git revert.',
      'Keep generated release-room receipts for audit instead of deleting evidence history.',
      'Regenerate support, risk, acceptance, and client packets before retrying the release.',
    ],
  };
}
function buildRecipientUpdate({ agent, train, audience, status }) {
  return `${agent.name} has a local ${train} release room for ${audience}. Status: ${status}. Review release gates, evidence hashes, rollback notes, and safe next commands before any deploy, post, signer flow, funding, Tool Pass bond, or broadcast.`;
}

export function validateReleaseRoom(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceReleaseRoom.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.releaseNotes?.newVerb) problems.push(`missing release notes for ${lane.tokenId}`);
    if (!lane.rollbackPlan?.freezeRule) problems.push(`missing rollback plan for ${lane.tokenId}`);
    if (!lane.recipientUpdate || UNSAFE_RE.test(lane.recipientUpdate)) problems.push(`bad recipient update for ${lane.tokenId}`);
    if (!Array.isArray(lane.gates) || !lane.gates.length) problems.push(`missing gates for ${lane.tokenId}`);
    for (const g of lane.gates || []) {
      if (!g.id || !g.title || !g.status || !g.owner || !g.why || !g.safeCommand) problems.push(`incomplete gate for ${lane.tokenId}`);
      if (UNSAFE_RE.test(g.safeCommand)) problems.push(`unsafe command for ${lane.tokenId}: ${g.safeCommand}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

export function buildReleaseRoom({ agents, selector, train, audience, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildReleaseLane({ agent, evidence: loadReleaseEvidence({ tokenId: agent.tokenId, dataDir }), train, audience, now }));
  const packet = {
    schema: 'normies.serviceReleaseRoom.v1',
    selector,
    train,
    audience,
    generatedAt: now.toISOString(),
    summary: {
      tokens: lanes.length,
      status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY',
      gates: lanes.reduce((sum, l) => sum + l.gates.length, 0),
      liveBoundary: 'local-only release room; no network, signing, deploy, post, or broadcast',
    },
    lanes,
  };
  const validation = validateReleaseRoom(packet);
  if (!validation.ok) throw new Error(`Generated invalid release room: ${validation.problems.join('; ')}`);

  const stamp = now.toISOString().slice(0, 10);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${slug(train)}-release-room`);
  write(path.join(dir, 'service-release.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'release-gates.csv'), renderCsv(packet));
  write(path.join(dir, 'release-notes.md'), renderReleaseNotes(packet));
  write(path.join(dir, 'rollback-plan.md'), renderRollback(packet));
  write(path.join(dir, 'recipient-update.md'), renderRecipientUpdate(packet));
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'safe-release-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'verify-release-room.sh'), renderVerifier(), 0o755);
  return { dir, packet };
}

function renderCsv(packet) {
  const rows = ['tokenId,normieName,status,gateId,gateStatus,owner,evidencePath,why,safeCommand'];
  for (const lane of packet.lanes) for (const g of lane.gates) rows.push([lane.tokenId, lane.normieName, lane.status, g.id, g.status, g.owner, g.evidencePath || '', g.why, g.safeCommand].map(csv).join(','));
  return rows.join('\n') + '\n';
}
function renderReleaseNotes(packet) {
  const lines = [`# Service Release Notes`, '', `Selector: ${packet.selector}`, `Train: ${packet.train}`, `Audience: ${packet.audience}`, `Status: ${packet.summary.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.releaseNotes.headline}`, '', `New user verb: ${lane.releaseNotes.newVerb}`, '', `Request count from change evidence: ${lane.releaseNotes.requestCount}`, '', `Live boundary: ${lane.releaseNotes.liveBoundary}`, '', 'Evidence receipts:');
    for (const e of lane.releaseNotes.evidenceSummary) lines.push(`- ${e}`);
    lines.push('');
  }
  return lines.join('\n');
}
function renderRollback(packet) {
  const lines = [`# Rollback Plan`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.rollbackPlan.scope}`, '', `Freeze rule: ${lane.rollbackPlan.freezeRule}`, '');
    for (const step of lane.rollbackPlan.rollbackSteps) lines.push(`- ${step}`);
    lines.push('');
  }
  return lines.join('\n');
}
function renderRecipientUpdate(packet) {
  return ['# Recipient Update Drafts', '', ...packet.lanes.map(l => `## ${l.normieName}\n\n${l.recipientUpdate}\n`)].join('\n');
}
function renderReadme(packet) {
  return [`# Normies Service Release Room`, '', `Selector: ${packet.selector}`, `Generated: ${packet.generatedAt}`, `Status: ${packet.summary.status}`, '', 'This is an offline release packet. It does not deploy, post, sign, fund, bond, or broadcast.', '', '## Files', '- service-release.json: machine-readable release gates and receipts', '- release-gates.csv: flat gate table', '- release-notes.md: recipient-safe release notes', '- rollback-plan.md: freeze and rollback plan', '- recipient-update.md: safe update draft', '- safe-release-commands.sh: local-only repair commands', '- verify-release-room.sh: validates this packet', '', '## Next safe step', 'Run `./verify-release-room.sh` from this directory, then resolve any REVIEW or BLOCK gates before live service work.'].join('\n') + '\n';
}
function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies Service Release Room</title><style>body{font-family:ui-sans-serif,system-ui;margin:2rem;max-width:1100px;background:#111;color:#e7e0d0}a{color:#d7b56d}.card{border:1px solid #3a352b;border-radius:12px;padding:1rem;margin:1rem 0;background:#171511}.BLOCK{color:#ff9b9b}.REVIEW{color:#ffd27a}.READY{color:#9ee6a8}code{background:#242018;padding:.15rem .35rem;border-radius:6px}</style></head><body><h1>Normies Service Release Room</h1><p>Selector <code>${esc(packet.selector)}</code> · Train <code>${esc(packet.train)}</code> · Status <strong class="${esc(packet.summary.status)}">${esc(packet.summary.status)}</strong></p>${packet.lanes.map(l => `<section class="card"><h2>${esc(l.normieName)} <span class="${esc(l.status)}">${esc(l.status)}</span></h2><p>${esc(l.releaseNotes.newVerb)}</p><h3>Gates</h3><ul>${l.gates.map(g => `<li><strong class="${esc(g.status)}">${esc(g.status)}</strong> ${esc(g.title)}<br><small>${esc(g.why)}</small></li>`).join('')}</ul><h3>Recipient update</h3><p>${esc(l.recipientUpdate)}</p></section>`).join('')}</body></html>\n`;
}
function renderCommands(packet) {
  const cmds = [];
  for (const lane of packet.lanes) for (const c of lane.safeCommands) cmds.push(c);
  return ['#!/usr/bin/env bash', 'set -euo pipefail', '# Local-only commands suggested by service-release-room.mjs.', '# Review before running. These commands do not sign, deploy, post, fund, bond, or broadcast.', ...[...new Set(cmds)].map(c => `printf '%s\\n' ${JSON.stringify(c)}`)].join('\n') + '\n';
}
function renderVerifier() {
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e "const fs=require('fs'); const p=JSON.parse(fs.readFileSync('service-release.json','utf8')); if(p.schema!=='normies.serviceReleaseRoom.v1') throw new Error('bad schema'); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error('no lanes'); for (const lane of p.lanes) { if(!['READY','REVIEW','BLOCK'].includes(lane.status)) throw new Error('bad lane status'); if(!lane.releaseNotes||!lane.rollbackPlan||!lane.recipientUpdate) throw new Error('missing release fields'); for (const g of lane.gates || []) { if(!g.id||!g.status||!g.safeCommand) throw new Error('bad gate'); if(/--live\\b|--send\\b|--broadcast|PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env/i.test(g.safeCommand)) throw new Error('unsafe command'); } } console.log('OK service-release-room verified', p.summary.status, p.summary.gates);"\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const result = buildReleaseRoom({ agents: selected.rows, selector: selected.selector, train: opts.train, audience: opts.audience, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outDir: result.dir, summary: result.packet.summary }, null, 2));
    else console.log(`Wrote service release room: ${path.relative(ROOT, result.dir)} (${result.packet.summary.status}, ${result.packet.summary.gates} gates)`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

#!/usr/bin/env node
/**
 * service-continuity-brief.mjs - Offline continuity checkpoint brief for Normie services.
 *
 * Turns local observability, release, support, risk, and experiment-roadmap
 * packets into a continuity brief with checkpoint owners, recipient update copy,
 * safe commands, CSV/HTML/JSON, and a verifier. Local only: no network calls,
 * no signing, no deploys, no posting, no transfers, and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-continuity-brief.mjs --token 7593 --window 21d --cadence weekly
 *   node src/agent-tools/service-continuity-brief.mjs --tokens 7593,294 --owner operator --json
 *   node src/agent-tools/service-continuity-brief.mjs --recent 3 --cadence daily
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-continuity-briefs');
const MAX_TOKEN = 9999;
const CADENCES = new Set(['daily', 'weekly', 'biweekly', 'monthly']);
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, window: '21d', cadence: 'weekly', owner: 'builder', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--window') opts.window = parseWindow(requireValue(argv, ++i, a), '--window');
    else if (a === '--cadence') opts.cadence = choice(requireValue(argv, ++i, a), CADENCES, '--cadence');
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
  console.log(`Usage:\n  node src/agent-tools/service-continuity-brief.mjs --token <tokenId> [--window 21d] [--cadence daily|weekly|biweekly|monthly] [--owner owner|builder|operator|recipient|agent] [--out <dir>] [--json]\n  node src/agent-tools/service-continuity-brief.mjs --tokens <id,id,...>\n  node src/agent-tools/service-continuity-brief.mjs --recent <N>\n\nWrites an offline continuity brief: continuity-brief.json, continuity-checkpoints.csv, operator-brief.md, recipient-update.md, safe-continuity-commands.sh, index.html, and verify-continuity-brief.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function parseWindow(v, label) { const s = String(v || '').toLowerCase(); if (!/^\d{1,3}d$/.test(s)) throw new Error(`${label} must be like 7d, 21d, or 90d`); const n = Number(s.slice(0, -1)); if (n < 1 || n > 180) throw new Error(`${label} must be from 1d to 180d`); return s; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-continuity-brief'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function countNested(obj, keys) { if (!obj) return 0; let count = 0; const visit = (x) => { if (Array.isArray(x)) { count += x.length; x.forEach(visit); return; } if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) if (keys.includes(k)) visit(v); else if (typeof v === 'object') visit(v); }; visit(obj); return count; }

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

export function loadContinuityEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    release: findLatestDir(path.join(dataDir, 'service-release-rooms'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    roadmap: findLatestDir(path.join(dataDir, 'service-experiment-roadmaps'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
  };
  const files = [
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.release, 'service-release.json', 'release'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.roadmap, 'experiment-roadmap.json', 'roadmap'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
function checkpoint(id, status, title, owner, evidencePath, nextCommand, proof) { return { id, status, title, owner, evidencePath: evidencePath || null, nextCommand, proof }; }

export function buildContinuityLane({ agent, evidence, window, cadence, owner, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const observabilityFile = evidence.files.find(f => f.kind === 'observability');
  const releaseFile = evidence.files.find(f => f.kind === 'release');
  const supportFile = evidence.files.find(f => f.kind === 'support');
  const riskFile = evidence.files.find(f => f.kind === 'risk');
  const roadmapFile = evidence.files.find(f => f.kind === 'roadmap');
  const acceptanceFile = evidence.files.find(f => f.kind === 'acceptance');
  const findings = [];
  const checkpoints = [];

  if (agent.missingFromCensus) findings.push({ id: 'identity-anchor-missing', status: 'BLOCK', evidencePath: 'local census', finding: 'Local identity evidence is missing', repair: `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}` });
  if (unsafeHits.length) findings.push({ id: 'hard-stop-language', status: 'BLOCK', evidencePath: unsafeHits.join(', '), finding: 'Evidence includes live-action-shaped language', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}` });
  if (!hasDir(evidence, 'observability')) findings.push({ id: 'observability-room-missing', status: 'BLOCK', evidencePath: null, finding: 'No observability room found for continuity checks', repair: `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service` });
  if (!hasDir(evidence, 'release')) findings.push({ id: 'release-room-missing', status: 'REVIEW', evidencePath: null, finding: 'No release room found for change context', repair: `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --mode support` });
  if (!hasDir(evidence, 'support')) findings.push({ id: 'support-desk-missing', status: 'REVIEW', evidencePath: null, finding: 'No support desk found for recipient pain context', repair: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff` });
  if (!hasDir(evidence, 'roadmap')) findings.push({ id: 'experiment-roadmap-missing', status: 'REVIEW', evidencePath: null, finding: 'No experiment roadmap found for next-cycle work', repair: `node src/agent-tools/service-experiment-roadmap.mjs --token ${agent.tokenId} --horizon ${window} --goal service` });

  const signalCount = countNested(observabilityFile?.json, ['signals', 'thresholds', 'probes']);
  const releaseCount = countNested(releaseFile?.json, ['releaseNotes', 'gates', 'rollback']);
  const ticketCount = countNested(supportFile?.json, ['tickets', 'supportTickets', 'items']);
  const riskCount = countNested(riskFile?.json, ['risks', 'findings']);
  const experimentCount = countNested(roadmapFile?.json, ['experiments', 'hypotheses']);
  const acceptanceCount = countNested(acceptanceFile?.json, ['criteria', 'acceptanceCriteria', 'reviews']);

  checkpoints.push(checkpoint('observability-check', signalCount ? 'READY' : 'REVIEW', 'Rerun the service signal matrix and compare drift', owner, observabilityFile?.path, `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`, 'A current signal, threshold, owner, and local probe command exists.'));
  checkpoints.push(checkpoint('release-drift-check', releaseCount ? 'READY' : 'REVIEW', 'Compare release promises against current support and risk packets', owner, releaseFile?.path, `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --mode support`, 'Release notes name rollback, recipient update, and go/no-go criteria.'));
  checkpoints.push(checkpoint('recipient-friction-check', ticketCount ? 'READY' : 'REVIEW', 'Promote the top unresolved support item into a safe next command', owner, supportFile?.path, `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff`, 'Support desk exposes at least one ticket or explicit no-ticket receipt.'));
  checkpoints.push(checkpoint('risk-retirement-check', riskCount ? 'READY' : 'REVIEW', 'Retire, downgrade, or owner-assign one service risk', owner, riskFile?.path, `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}`, 'Risk register has owners, mitigations, evidence hashes, and safe commands.'));
  checkpoints.push(checkpoint('next-experiment-check', experimentCount ? 'READY' : 'REVIEW', 'Select the next local-only service experiment', owner, roadmapFile?.path, `node src/agent-tools/service-experiment-roadmap.mjs --token ${agent.tokenId} --horizon ${window} --goal service`, 'Experiment roadmap has a P0/P1 hypothesis with acceptance evidence.'));
  if (acceptanceCount) checkpoints.push(checkpoint('acceptance-rerun-check', 'READY', 'Rerun recipient acceptance before handoff', owner, acceptanceFile?.path, `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`, 'Acceptance review can return ACCEPT, REVIEW, or REFUSE locally.'));

  const status = findings.some(f => f.status === 'BLOCK') ? 'BLOCK' : findings.some(f => f.status === 'REVIEW') || checkpoints.some(c => c.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  const safeCommands = [...new Set([...findings.filter(f => f.status !== 'READY').map(f => f.repair), ...checkpoints.map(c => c.nextCommand)])];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    window,
    cadence,
    owner,
    status,
    generatedAt: now.toISOString(),
    headline: `${agent.name} service continuity brief is ${status}`,
    newVerb: `${owner}s can run a continuity checkpoint for ${agent.name} on a ${cadence} cadence before deploys, posts, signing, funding, or broadcasts`,
    metrics: { signalCount, releaseCount, ticketCount, riskCount, experimentCount, acceptanceCount, evidenceFileCount: evidenceFiles.length },
    findings,
    checkpoints,
    recipientUpdate: `${agent.name} has a ${status} continuity brief for the next ${window}: ${checkpoints.filter(c => c.status === 'READY').length}/${checkpoints.length} checkpoints are ready, and all next actions stay local-only.`,
    ownerQuestions: [
      `Who owns the ${cadence} continuity checkpoint for ${agent.name}?`,
      'Which checkpoint must be rerun before the next service change?',
      'What evidence proves the recipient can accept the next update?',
      status === 'BLOCK' ? 'Which blocker must be repaired before continuity work starts?' : 'Which safe command should be run first this cycle?',
    ],
    safeCommands,
    evidenceFiles,
  };
}

export function validateContinuityBrief(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceContinuityBrief.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.checkpoints) || lane.checkpoints.length < 5) problems.push(`missing checkpoints for ${lane.tokenId}`);
    if (!lane.recipientUpdate) problems.push(`missing recipient update for ${lane.tokenId}`);
    for (const cmd of lane.safeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service continuity brief`, '', `Generated: ${packet.generatedAt}`, `Window: ${packet.window}`, `Cadence: ${packet.cadence}`, `Owner: ${packet.owner}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', lane.newVerb, '', '### Findings');
    for (const f of lane.findings) lines.push(`- **${f.status} ${f.id}**: ${f.finding}${f.evidencePath ? ` (${f.evidencePath})` : ''}`);
    lines.push('', '### Checkpoints');
    for (const c of lane.checkpoints) lines.push(`- **${c.status} ${c.id}**: ${c.title}\n  - Proof: ${c.proof}\n  - Evidence: ${c.evidencePath || 'missing'}`);
    lines.push('', '### Recipient update', '', lane.recipientUpdate, '', '### Safe commands');
    for (const cmd of lane.safeCommands) lines.push(`- ${cmd}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderRecipientUpdate(packet) {
  const lines = [`# Recipient update draft`, ''];
  for (const lane of packet.lanes) lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', lane.recipientUpdate, '', 'This is a local continuity receipt only. It does not deploy, post, sign, fund, bond, or broadcast.', '');
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'normieName', 'status', 'checkpointId', 'checkpointStatus', 'owner', 'evidencePath', 'nextCommand', 'proof']];
  for (const lane of packet.lanes) for (const c of lane.checkpoints) rows.push([lane.tokenId, lane.normieName, lane.status, c.id, c.status, c.owner, c.evidencePath || '', c.nextCommand, c.proof]);
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n\n# Local-only continuity repair commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}\n# ${c}`).join('\n\n')}\n`;
}
function renderHtml(packet) {
  const lanes = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)})</h2><p><strong>${esc(lane.status)}</strong> ${esc(lane.newVerb)}</p><h3>Checkpoints</h3><ul>${lane.checkpoints.map(c => `<li><strong>${esc(c.status)} ${esc(c.id)}</strong>: ${esc(c.title)}<br><small>${esc(c.proof)}</small></li>`).join('')}</ul><h3>Recipient update</h3><p>${esc(lane.recipientUpdate)}</p></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service continuity brief</title><style>body{font-family:system-ui;margin:2rem;max-width:960px;background:#f7f4ef;color:#191714}section{border:1px solid #d7d0c4;padding:1rem;margin:1rem 0;background:#fffaf2}code,small{color:#555}</style></head><body><h1>Service continuity brief</h1><p>Status: <strong>${esc(packet.status)}</strong>. Generated ${esc(packet.generatedAt)}.</p>${lanes}</body></html>\n`;
}

export function writeContinuityBrief(packet, outDir) {
  const problems = validateContinuityBrief(packet);
  if (problems.length) throw new Error(`Invalid continuity brief: ${problems.join('; ')}`);
  const dir = path.join(outDir, `${new Date(packet.generatedAt).toISOString().slice(0, 10)}-${slug(packet.selector)}-${packet.cadence}`);
  write(path.join(dir, 'continuity-brief.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'operator-brief.md'), renderMarkdown(packet));
  write(path.join(dir, 'recipient-update.md'), renderRecipientUpdate(packet));
  write(path.join(dir, 'continuity-checkpoints.csv'), renderCsv(packet));
  write(path.join(dir, 'safe-continuity-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-continuity-brief.sh'), `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("continuity-brief.json","utf8")); if(p.schema!=="normies.serviceContinuityBrief.v1") throw new Error("bad schema"); if(!p.lanes?.length) throw new Error("no lanes"); for (const l of p.lanes) { if(!l.checkpoints?.length) throw new Error("missing checkpoints"); if(!l.recipientUpdate) throw new Error("missing recipient update"); } console.log("continuity brief verified", p.lanes.length);'\n`, 0o755);
  return dir;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const now = new Date();
  const lanes = selected.rows.map(row => {
    const agent = normalizeAgent(row);
    const evidence = loadContinuityEvidence({ tokenId: agent.tokenId });
    return buildContinuityLane({ agent, evidence, window: opts.window, cadence: opts.cadence, owner: opts.owner, now });
  });
  const status = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceContinuityBrief.v1', generatedAt: now.toISOString(), selector: selected.selector, window: opts.window, cadence: opts.cadence, owner: opts.owner, status, lanes };
  const dir = writeContinuityBrief(packet, opts.out);
  if (opts.json) console.log(JSON.stringify({ outputDir: rel(dir), status, lanes: lanes.length, newVerb: lanes[0]?.newVerb }, null, 2));
  else {
    console.log(`Service continuity brief: ${status}`);
    console.log(`Output: ${rel(dir)}`);
    for (const lane of lanes) console.log(`- #${lane.tokenId}: ${lane.status} | ${lane.checkpoints.length} checkpoints | ${lane.newVerb}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(`service-continuity-brief failed: ${err.message}`); process.exit(1); });
}

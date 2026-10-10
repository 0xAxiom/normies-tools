#!/usr/bin/env node
/**
 * service-retrospective-room.mjs - Offline retrospective room for Normie services.
 *
 * Turns local release rooms, support desks, risk registers, acceptance reviews,
 * and observability packets into a post-release learning packet with wins,
 * regressions, owner questions, follow-up experiments, safe commands, and a
 * verifier. Local only: no network calls, no signing, no deploys, no posting,
 * no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-retrospective-room.mjs --token 7593 --window 14d --audience builders
 *   node src/agent-tools/service-retrospective-room.mjs --tokens 7593,294 --goal release --json
 *   node src/agent-tools/service-retrospective-room.mjs --recent 3 --window 30d
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-retrospective-rooms');
const MAX_TOKEN = 9999;
const AUDIENCES = new Set(['owners', 'builders', 'operators', 'recipients', 'agents']);
const GOALS = new Set(['release', 'support', 'handoff', 'service', 'activation']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, window: '14d', goal: 'release', audience: 'builders', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--window') opts.window = parseWindow(requireValue(argv, ++i, a));
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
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
  console.log(`Usage:\n  node src/agent-tools/service-retrospective-room.mjs --token <tokenId> [--window 14d] [--goal release|support|handoff|service|activation] [--audience owners|builders|operators|recipients|agents] [--out <dir>] [--json]\n  node src/agent-tools/service-retrospective-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-retrospective-room.mjs --recent <N>\n\nWrites an offline retrospective room: README.md, retrospective.json, learning-ledger.csv, followup-experiments.md, owner-questions.md, safe-retrospective-commands.sh, index.html, and verify-retrospective-room.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function parseWindow(v) { const s = String(v || '').toLowerCase(); if (!/^\d{1,3}d$/.test(s)) throw new Error('--window must be like 7d, 14d, or 30d'); const n = Number(s.slice(0, -1)); if (n < 1 || n > 180) throw new Error('--window must be from 1d to 180d'); return s; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-retrospective-room'; }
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

export function loadRetrospectiveEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    release: findLatestDir(path.join(dataDir, 'service-release-rooms'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    change: findLatestDir(path.join(dataDir, 'service-change-requests'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    incident: findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId),
    recovery: findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
  };
  const files = [
    evidenceFile(dirs.release, 'service-release.json', 'release'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.change, 'change-requests.json', 'change'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.incident, 'incident-drill.json', 'incident'),
    evidenceFile(dirs.recovery, 'recovery-room.json', 'recovery'),
    evidenceFile(dirs.slo, 'slo-board.json', 'slo'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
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
function item(id, type, status, title, evidencePath, lesson, nextCommand) { return { id, type, status, title, evidencePath: evidencePath || null, lesson, nextCommand }; }

export function buildRetrospectiveLane({ agent, evidence, window, goal, audience, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const releaseFile = evidence.files.find(f => f.kind === 'release');
  const supportFile = evidence.files.find(f => f.kind === 'support');
  const riskFile = evidence.files.find(f => f.kind === 'risk');
  const acceptanceFile = evidence.files.find(f => f.kind === 'acceptance');
  const observations = [];

  if (agent.missingFromCensus) observations.push(item('identity-anchor', 'blocker', 'BLOCK', 'Local identity evidence is missing', 'local census', 'A retrospective cannot teach from a service without a local Normie identity anchor.', `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}`));
  if (unsafeHits.length) observations.push(item('hard-stop-language', 'blocker', 'BLOCK', 'Evidence includes live-action-shaped language', unsafeHits.join(', '), 'Retrospectives must not transform prior packets into executable signer, deploy, post, transfer, or Bankr instructions.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator`));
  if (!hasDir(evidence, 'release')) observations.push(item('release-baseline', 'missing-evidence', 'REVIEW', 'No release room found', null, 'The learning loop needs a named release packet before it can compare promises to follow-up evidence.', `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train beta --audience ${audience}`));
  if (!hasDir(evidence, 'support')) observations.push(item('support-feedback', 'missing-evidence', 'REVIEW', 'No support desk found', null, 'Post-release learning should include user pain, operator tickets, or recipient questions.', `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel operator --severity degraded`));
  if (!hasDir(evidence, 'observability')) observations.push(item('observable-signals', 'missing-evidence', goal === 'release' ? 'REVIEW' : 'BLOCK', 'No observability packet found', null, 'A retrospective needs named signals to distinguish a quiet service from an unmeasured one.', `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`));
  if (!hasDir(evidence, 'risk')) observations.push(item('risk-followup', 'missing-evidence', 'REVIEW', 'No risk register found', null, 'Learning needs the risk list that should shrink or change after release.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`));

  const releaseLaneCount = countNested(releaseFile?.json, ['lanes']);
  const supportTicketCount = countNested(supportFile?.json, ['tickets', 'supportTickets']);
  const riskCount = countNested(riskFile?.json, ['risks', 'findings']);
  const acceptanceCount = countNested(acceptanceFile?.json, ['reviews', 'criteria', 'acceptanceCriteria']);

  if (releaseFile) observations.push(item('release-promise', 'learning', 'READY', 'Release promise captured', releaseFile.path, `${releaseLaneCount || 1} release lane can now be compared against support, risk, and observability evidence.`, `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train beta --audience ${audience}`));
  if (supportFile) observations.push(item('support-patterns', 'learning', supportTicketCount ? 'READY' : 'REVIEW', 'Support pattern reviewed', supportFile.path, `${supportTicketCount} local support item(s) inform the next experiment list.`, `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel operator --severity degraded`));
  if (riskFile) observations.push(item('risk-drift', 'learning', riskCount ? 'READY' : 'REVIEW', 'Risk drift reviewed', riskFile.path, `${riskCount} risk or finding item(s) remain visible before another service change.`, `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`));
  if (acceptanceFile) observations.push(item('recipient-acceptance', 'learning', acceptanceCount ? 'READY' : 'REVIEW', 'Recipient acceptance evidence reviewed', acceptanceFile.path, `${acceptanceCount} acceptance object(s) give recipients a reusable review surface.`, `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient builder --mode operate`));

  if (!observations.length) observations.push(item('retrospective-ready', 'learning', 'READY', 'Retrospective packet has enough evidence to hand to a builder', releaseFile?.path || supportFile?.path || riskFile?.path, 'Release, support, risk, and observability evidence exist locally.', `node src/agent-tools/service-retrospective-room.mjs --token ${agent.tokenId} --window ${window} --goal ${goal}`));

  const status = observations.some(o => o.status === 'BLOCK') ? 'BLOCK' : observations.some(o => o.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  const experiments = buildExperiments({ agent, status, goal, observations, audience });
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    window,
    goal,
    audience,
    status,
    generatedAt: now.toISOString(),
    headline: `${agent.name} service retrospective is ${status}`,
    newVerb: `${audience} can review what the last service packet taught, choose follow-up experiments, and keep live action gated`,
    metrics: { releaseLaneCount, supportTicketCount, riskCount, acceptanceCount, evidenceFileCount: evidenceFiles.length },
    observations,
    experiments,
    ownerQuestions: buildOwnerQuestions({ agent, status, goal, supportTicketCount, riskCount }),
    safeCommands: [...new Set([...observations.filter(o => o.status !== 'READY').map(o => o.nextCommand), ...experiments.map(e => e.safeCommand)])],
    evidenceFiles,
  };
}

function buildExperiments({ agent, status, goal, observations, audience }) {
  const missingIds = new Set(observations.filter(o => o.status !== 'READY').map(o => o.id));
  const xs = [];
  if (missingIds.has('observable-signals')) xs.push({ id: 'measure-before-change', priority: 'P0', title: 'Create observability signals before changing the service again', safeCommand: `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service` });
  if (missingIds.has('support-feedback')) xs.push({ id: 'collect-support-pain', priority: 'P1', title: 'Build a support desk from local recipient and operator evidence', safeCommand: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff` });
  if (missingIds.has('release-baseline')) xs.push({ id: 'name-release-baseline', priority: 'P1', title: 'Generate a release room so the next retrospective has a baseline', safeCommand: `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train beta --audience ${audience}` });
  xs.push({ id: 'next-safe-change', priority: status === 'BLOCK' ? 'P0' : 'P2', title: `Plan one ${goal} change that reduces a reviewed risk without live actions`, safeCommand: `node src/agent-tools/service-change-request-room.mjs --token ${agent.tokenId} --mode support --owner builder` });
  return xs;
}
function buildOwnerQuestions({ agent, status, goal, supportTicketCount, riskCount }) {
  return [
    `For ${agent.name}, which ${goal} promise should be considered proven locally, and which needs more evidence?`,
    `Which support item should a builder repair first before any deploy, post, signer flow, funding, bond, or broadcast?`,
    `Are ${supportTicketCount} support item(s) and ${riskCount} risk item(s) enough for a recipient to accept the next packet?`,
    status === 'BLOCK' ? 'What blocker must be repaired before a recipient sees this retrospective?' : 'What is the smallest safe experiment to run next from this packet?',
  ];
}

export function validateRetrospective(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceRetrospectiveRoom.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.observations) || !lane.observations.length) problems.push(`missing observations for ${lane.tokenId}`);
    if (!Array.isArray(lane.experiments) || !lane.experiments.length) problems.push(`missing experiments for ${lane.tokenId}`);
    if (!Array.isArray(lane.ownerQuestions) || lane.ownerQuestions.length < 2) problems.push(`missing owner questions for ${lane.tokenId}`);
    for (const cmd of lane.safeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service retrospective room`, '', `Generated: ${packet.generatedAt}`, `Window: ${packet.window}`, `Goal: ${packet.goal}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', lane.newVerb, '', '### Observations');
    for (const o of lane.observations) lines.push(`- **${o.status} ${o.id}**: ${o.lesson}${o.evidencePath ? ` (${o.evidencePath})` : ''}`);
    lines.push('', '### Follow-up experiments');
    for (const e of lane.experiments) lines.push(`- **${e.priority} ${e.id}**: ${e.title}`);
    lines.push('', '### Owner questions');
    for (const q of lane.ownerQuestions) lines.push(`- ${q}`);
    lines.push('', '### Safe commands');
    for (const cmd of lane.safeCommands) lines.push(`- ${cmd}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'itemId', 'type', 'itemStatus', 'evidencePath', 'lesson']];
  for (const lane of packet.lanes) for (const o of lane.observations) rows.push([lane.tokenId, lane.normieName, lane.status, o.id, o.type, o.status, o.evidencePath || '', o.lesson]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderExperiments(packet) {
  const lines = ['# Follow-up experiments', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`);
    for (const e of lane.experiments) lines.push(`- **${e.priority} ${e.id}**: ${e.title}\n  - Safe command: ${e.safeCommand}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderOwnerQuestions(packet) {
  const lines = ['# Owner questions', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`);
    lane.ownerQuestions.forEach((q, i) => lines.push(`${i + 1}. ${q}`));
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../.."\n# Local-only suggested commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}`).join('\n')}\n`;
}
function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service retrospective room</title><style>body{font-family:system-ui;margin:2rem;background:#111;color:#ddd}section{border:1px solid #444;padding:1rem;margin:1rem 0}code{color:#bbb}a{color:#9ab}</style></head><body><h1>Service retrospective room</h1><p>Status: ${esc(packet.status)}. Window: ${esc(packet.window)}.</p>${packet.lanes.map(l => `<section><h2>${esc(l.normieName)} #${esc(l.tokenId)}: ${esc(l.status)}</h2><p>${esc(l.newVerb)}</p><h3>Observations</h3><ul>${l.observations.map(o => `<li><b>${esc(o.status)} ${esc(o.id)}</b>: ${esc(o.lesson)}</li>`).join('')}</ul><h3>Experiments</h3><ul>${l.experiments.map(e => `<li>${esc(e.priority)} ${esc(e.title)}<br><code>${esc(e.safeCommand)}</code></li>`).join('')}</ul></section>`).join('')}</body></html>\n`;
}
function renderVerifier() {
  return `#!/usr/bin/env node\nimport fs from 'node:fs';\nconst packet = JSON.parse(fs.readFileSync('retrospective.json', 'utf8'));\nconst problems = [];\nif (packet.schema !== 'normies.serviceRetrospectiveRoom.v1') problems.push('bad schema');\nif (!Array.isArray(packet.lanes) || packet.lanes.length < 1) problems.push('no lanes');\nfor (const lane of packet.lanes || []) {\n  if (!lane.newVerb) problems.push('missing newVerb ' + lane.tokenId);\n  if (!Array.isArray(lane.observations) || lane.observations.length < 1) problems.push('missing observations ' + lane.tokenId);\n  if (!Array.isArray(lane.experiments) || lane.experiments.length < 1) problems.push('missing experiments ' + lane.tokenId);\n}\nif (problems.length) { console.error(problems.join('\\n')); process.exit(1); }\nconsole.log('OK service retrospective room verified: ' + packet.lanes.length + ' lane(s)');\n`;
}

export function writeRetrospectiveRoom(packet, outDir) {
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(packet.selector)}-${packet.goal}`);
  write(path.join(dir, 'retrospective.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderMarkdown(packet));
  write(path.join(dir, 'learning-ledger.csv'), renderCsv(packet));
  write(path.join(dir, 'followup-experiments.md'), renderExperiments(packet));
  write(path.join(dir, 'owner-questions.md'), renderOwnerQuestions(packet));
  write(path.join(dir, 'safe-retrospective-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-retrospective-room.sh'), `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode verify-retrospective-room.mjs\n`, 0o755);
  write(path.join(dir, 'verify-retrospective-room.mjs'), renderVerifier(), 0o755);
  return dir;
}

export function buildPacket(opts, now = new Date()) {
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const lanes = selected.rows.map(normalizeAgent).map(agent => buildRetrospectiveLane({ agent, evidence: loadRetrospectiveEvidence({ tokenId: agent.tokenId }), window: opts.window, goal: opts.goal, audience: opts.audience, now }));
  const packet = { schema: 'normies.serviceRetrospectiveRoom.v1', generatedAt: now.toISOString(), selector: selected.selector, window: opts.window, goal: opts.goal, audience: opts.audience, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', lanes };
  const problems = validateRetrospective(packet);
  if (problems.length) throw new Error(`retrospective validation failed:\n${problems.join('\n')}`);
  return packet;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const packet = buildPacket(opts);
    const dir = writeRetrospectiveRoom(packet, opts.out);
    const summary = { status: packet.status, selector: packet.selector, goal: packet.goal, window: packet.window, lanes: packet.lanes.length, outputDir: rel(dir), generated: ['README.md', 'retrospective.json', 'learning-ledger.csv', 'followup-experiments.md', 'owner-questions.md', 'safe-retrospective-commands.sh', 'index.html', 'verify-retrospective-room.sh'] };
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else console.log(`Wrote service retrospective room: ${summary.outputDir}\nStatus: ${summary.status}\nLanes: ${summary.lanes}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

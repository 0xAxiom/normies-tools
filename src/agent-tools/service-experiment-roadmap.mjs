#!/usr/bin/env node
/**
 * service-experiment-roadmap.mjs - Offline experiment roadmap for Normie services.
 *
 * Turns local retrospectives, release rooms, support desks, risk registers,
 * observability rooms, and acceptance reviews into a prioritized experiment
 * backlog with hypothesis cards, evidence links, safe commands, CSV/HTML/JSON,
 * and a verifier. Local only: no network calls, no signing, no deploys, no
 * posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-experiment-roadmap.mjs --token 7593 --horizon 30d --goal service
 *   node src/agent-tools/service-experiment-roadmap.mjs --tokens 7593,294 --goal handoff --json
 *   node src/agent-tools/service-experiment-roadmap.mjs --recent 3 --horizon 14d
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-experiment-roadmaps');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'release', 'support', 'handoff', 'activation']);
const AUDIENCES = new Set(['owners', 'builders', 'operators', 'recipients', 'agents']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, horizon: '30d', goal: 'service', audience: 'builders', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--horizon') opts.horizon = parseWindow(requireValue(argv, ++i, a), '--horizon');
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
  console.log(`Usage:\n  node src/agent-tools/service-experiment-roadmap.mjs --token <tokenId> [--horizon 30d] [--goal service|release|support|handoff|activation] [--audience owners|builders|operators|recipients|agents] [--out <dir>] [--json]\n  node src/agent-tools/service-experiment-roadmap.mjs --tokens <id,id,...>\n  node src/agent-tools/service-experiment-roadmap.mjs --recent <N>\n\nWrites an offline experiment roadmap: README.md, experiment-roadmap.json, experiments.csv, hypothesis-cards.md, owner-questions.md, safe-experiment-commands.sh, index.html, and verify-experiment-roadmap.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function parseWindow(v, label) { const s = String(v || '').toLowerCase(); if (!/^\d{1,3}d$/.test(s)) throw new Error(`${label} must be like 7d, 30d, or 90d`); const n = Number(s.slice(0, -1)); if (n < 1 || n > 180) throw new Error(`${label} must be from 1d to 180d`); return s; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-experiment-roadmap'; }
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

export function loadExperimentEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    retrospective: findLatestDir(path.join(dataDir, 'service-retrospective-rooms'), tokenId),
    release: findLatestDir(path.join(dataDir, 'service-release-rooms'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    change: findLatestDir(path.join(dataDir, 'service-change-requests'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    pilot: findLatestDir(path.join(dataDir, 'service-pilot-rooms'), tokenId),
  };
  const files = [
    evidenceFile(dirs.retrospective, 'retrospective.json', 'retrospective'),
    evidenceFile(dirs.release, 'service-release.json', 'release'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.change, 'change-requests.json', 'change'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.pilot, 'pilot-room.json', 'pilot'),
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
function experiment(id, priority, title, hypothesis, evidencePath, safeCommand, acceptance) { return { id, priority, title, hypothesis, evidencePath: evidencePath || null, safeCommand, acceptance }; }

export function buildExperimentLane({ agent, evidence, horizon, goal, audience, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const retrospectiveFile = evidence.files.find(f => f.kind === 'retrospective');
  const supportFile = evidence.files.find(f => f.kind === 'support');
  const riskFile = evidence.files.find(f => f.kind === 'risk');
  const observabilityFile = evidence.files.find(f => f.kind === 'observability');
  const acceptanceFile = evidence.files.find(f => f.kind === 'acceptance');
  const findings = [];
  const experiments = [];

  if (agent.missingFromCensus) findings.push({ id: 'identity-anchor', status: 'BLOCK', evidencePath: 'local census', finding: 'Local identity evidence is missing', repair: `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}` });
  if (unsafeHits.length) findings.push({ id: 'hard-stop-language', status: 'BLOCK', evidencePath: unsafeHits.join(', '), finding: 'Evidence includes live-action-shaped language', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator` });
  if (!hasDir(evidence, 'retrospective')) findings.push({ id: 'learning-loop', status: 'REVIEW', evidencePath: null, finding: 'No retrospective room found', repair: `node src/agent-tools/service-retrospective-room.mjs --token ${agent.tokenId} --window 14d --goal ${goal}` });
  if (!hasDir(evidence, 'support')) findings.push({ id: 'recipient-pain', status: 'REVIEW', evidencePath: null, finding: 'No support desk found', repair: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff` });
  if (!hasDir(evidence, 'observability')) findings.push({ id: 'measurement-baseline', status: goal === 'service' ? 'BLOCK' : 'REVIEW', evidencePath: null, finding: 'No observability room found', repair: `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service` });
  if (!hasDir(evidence, 'risk')) findings.push({ id: 'risk-baseline', status: 'REVIEW', evidencePath: null, finding: 'No risk register found', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder` });

  const supportCount = countNested(supportFile?.json, ['tickets', 'supportTickets', 'items']);
  const riskCount = countNested(riskFile?.json, ['risks', 'findings']);
  const signalCount = countNested(observabilityFile?.json, ['signals', 'thresholds', 'probes']);
  const acceptanceCount = countNested(acceptanceFile?.json, ['criteria', 'acceptanceCriteria', 'reviews']);
  const retrospectiveCount = countNested(retrospectiveFile?.json, ['experiments', 'observations']);

  experiments.push(experiment('measure-one-service-claim', signalCount ? 'P1' : 'P0', 'Measure one service claim before changing code', `If ${agent.name} has a named signal, ${audience} can tell whether the next service change helped instead of just shipped.`, observabilityFile?.path, `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`, 'At least one signal, threshold, owner, and safe probe command exists locally.'));
  experiments.push(experiment('repair-top-recipient-friction', supportCount ? 'P1' : 'P2', 'Repair the top recipient friction path', `If the highest-friction support item is turned into a change request, recipients can accept or refuse with a concrete receipt.`, supportFile?.path, `node src/agent-tools/service-change-request-room.mjs --token ${agent.tokenId} --mode support --owner builder`, 'One change request names evidence, rollback, acceptance, and hard-stop boundary.'));
  experiments.push(experiment('retire-one-risk', riskCount ? 'P1' : 'P2', 'Retire or downgrade one risk with evidence', `If one risk gets an evidence-backed mitigation, builders can reduce launch uncertainty before live service work.`, riskFile?.path, `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`, 'Risk packet shows changed status or an explicit owner question if it cannot be retired.'));
  if (acceptanceCount || goal === 'handoff') experiments.push(experiment('recipient-acceptance-dry-run', 'P2', 'Dry-run recipient acceptance against the next packet', `If acceptance criteria are rerun before handoff, a recipient can say ACCEPT, REVIEW, or REFUSE without a live deployment.`, acceptanceFile?.path, `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`, 'Acceptance review contains decision criteria and safe next commands.'));
  if (retrospectiveCount) findings.push({ id: 'retrospective-evidence', status: 'READY', evidencePath: retrospectiveFile.path, finding: `${retrospectiveCount} retrospective learning object(s) are available for prioritization.`, repair: `node src/agent-tools/service-retrospective-room.mjs --token ${agent.tokenId} --window 14d --goal ${goal}` });

  const status = findings.some(f => f.status === 'BLOCK') ? 'BLOCK' : findings.some(f => f.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    horizon,
    goal,
    audience,
    status,
    generatedAt: now.toISOString(),
    headline: `${agent.name} service experiment roadmap is ${status}`,
    newVerb: `${audience} can choose the next safe service experiment from local evidence before coding, deploys, posts, signing, funding, or broadcasts`,
    metrics: { supportCount, riskCount, signalCount, acceptanceCount, retrospectiveCount, evidenceFileCount: evidenceFiles.length },
    findings,
    experiments,
    ownerQuestions: [
      `Which ${goal} hypothesis should ${agent.name} test first during the ${horizon} horizon?`,
      `Which evidence file should be considered the source of truth for the top experiment?`,
      `What would make the top experiment safe to hand to a recipient or builder?`,
      status === 'BLOCK' ? 'Which blocker must be repaired before experiment work starts?' : 'Which experiment can be run completely locally this week?',
    ],
    safeCommands: [...new Set([...findings.filter(f => f.status !== 'READY').map(f => f.repair), ...experiments.map(e => e.safeCommand)])],
    evidenceFiles,
  };
}

export function validateExperimentRoadmap(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceExperimentRoadmap.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.experiments) || lane.experiments.length < 3) problems.push(`missing experiments for ${lane.tokenId}`);
    if (!Array.isArray(lane.ownerQuestions) || lane.ownerQuestions.length < 2) problems.push(`missing owner questions for ${lane.tokenId}`);
    for (const cmd of lane.safeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service experiment roadmap`, '', `Generated: ${packet.generatedAt}`, `Horizon: ${packet.horizon}`, `Goal: ${packet.goal}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', lane.newVerb, '', '### Findings');
    for (const f of lane.findings) lines.push(`- **${f.status} ${f.id}**: ${f.finding}${f.evidencePath ? ` (${f.evidencePath})` : ''}`);
    lines.push('', '### Experiments');
    for (const e of lane.experiments) lines.push(`- **${e.priority} ${e.id}**: ${e.title}\n  - Hypothesis: ${e.hypothesis}\n  - Acceptance: ${e.acceptance}`);
    lines.push('', '### Safe commands');
    for (const cmd of lane.safeCommands) lines.push(`- ${cmd}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'experimentId', 'priority', 'title', 'evidencePath', 'acceptance', 'safeCommand']];
  for (const lane of packet.lanes) for (const e of lane.experiments) rows.push([lane.tokenId, lane.normieName, lane.status, e.id, e.priority, e.title, e.evidencePath || '', e.acceptance, e.safeCommand]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderHypotheses(packet) {
  const lines = ['# Hypothesis cards', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`);
    for (const e of lane.experiments) lines.push(`### ${e.priority} ${e.title}\n\n- Hypothesis: ${e.hypothesis}\n- Evidence: ${e.evidencePath || 'missing local evidence'}\n- Acceptance: ${e.acceptance}\n- Safe command: ${e.safeCommand}\n`);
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
function renderSafeCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\nROOT="$(cd "$(dirname "$0")/../../.." && pwd)"\ncd "$ROOT"\n# Local-only experiment roadmap repair commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}`).join('\n')}\n`;
}
function renderHtml(packet) {
  const cards = packet.lanes.map(l => `<section><h2>${esc(l.normieName)} (#${esc(l.tokenId)})</h2><p><strong>Status:</strong> ${esc(l.status)}</p><p>${esc(l.newVerb)}</p><h3>Experiments</h3><ol>${l.experiments.map(e => `<li><strong>${esc(e.priority)} ${esc(e.title)}</strong><br>${esc(e.hypothesis)}<br><code>${esc(e.safeCommand)}</code></li>`).join('')}</ol></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service experiment roadmap</title><style>body{font-family:system-ui;max-width:980px;margin:40px auto;padding:0 20px;background:#101010;color:#e8e1d4}section{border:1px solid #3a342b;padding:18px;margin:18px 0;border-radius:12px}code{color:#d8c48f}</style></head><body><h1>Service experiment roadmap</h1><p>Status: ${esc(packet.status)}. Horizon: ${esc(packet.horizon)}. Goal: ${esc(packet.goal)}.</p>${cards}</body></html>\n`;
}

export function writeExperimentRoadmap(packet, outDir) {
  const problems = validateExperimentRoadmap(packet);
  if (problems.length) throw new Error(`Invalid experiment roadmap: ${problems.join('; ')}`);
  const dir = path.join(outDir, `${new Date(packet.generatedAt).toISOString().slice(0, 10)}-${slug(packet.selector)}-${packet.goal}`);
  write(path.join(dir, 'README.md'), renderMarkdown(packet));
  write(path.join(dir, 'experiment-roadmap.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'experiments.csv'), renderCsv(packet));
  write(path.join(dir, 'hypothesis-cards.md'), renderHypotheses(packet));
  write(path.join(dir, 'owner-questions.md'), renderOwnerQuestions(packet));
  write(path.join(dir, 'safe-experiment-commands.sh'), renderSafeCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  const verifier = `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode --input-type=module - <<'NODE'\nimport fs from 'node:fs';\nconst p = JSON.parse(fs.readFileSync('experiment-roadmap.json','utf8'));\nif (p.schema !== 'normies.serviceExperimentRoadmap.v1') throw new Error('bad schema');\nif (!Array.isArray(p.lanes) || !p.lanes.length) throw new Error('no lanes');\nfor (const lane of p.lanes) {\n  if (!['READY','REVIEW','BLOCK'].includes(lane.status)) throw new Error('bad status');\n  if (!Array.isArray(lane.experiments) || lane.experiments.length < 3) throw new Error('missing experiments');\n}\nconsole.log('OK service experiment roadmap', p.selector, p.status);\nNODE\n`;
  write(path.join(dir, 'verify-experiment-roadmap.sh'), verifier, 0o755);
  return dir;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const now = new Date();
    const lanes = selected.rows.map(row => {
      const agent = normalizeAgent(row);
      const evidence = loadExperimentEvidence({ tokenId: agent.tokenId });
      return buildExperimentLane({ agent, evidence, horizon: opts.horizon, goal: opts.goal, audience: opts.audience, now });
    });
    const status = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY';
    const packet = { schema: 'normies.serviceExperimentRoadmap.v1', generatedAt: now.toISOString(), selector: selected.selector, horizon: opts.horizon, goal: opts.goal, audience: opts.audience, status, lanes };
    const dir = writeExperimentRoadmap(packet, opts.out);
    if (opts.json) console.log(JSON.stringify({ status, outDir: rel(dir), lanes: lanes.length, experiments: lanes.reduce((n, l) => n + l.experiments.length, 0) }, null, 2));
    else console.log(`Wrote service experiment roadmap: ${rel(dir)} (${status}, ${lanes.length} lane(s))`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

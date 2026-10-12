#!/usr/bin/env node
/**
 * service-renewal-room.mjs - Offline service renewal decision room for Normies.
 *
 * Combines local maintenance calendars, continuity briefs, retrospectives, risk
 * registers, support desks, and acceptance reviews into a KEEP / REPAIR / RETIRE
 * renewal packet. Local only: no network calls, no signing, no deploys, no posts,
 * no transfers, no payments, and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-renewal-room.mjs --token 7593 --cycle 30 --owner operator
 *   node src/agent-tools/service-renewal-room.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/service-renewal-room.mjs --recent 3 --cycle 14
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-renewal-rooms');
const MAX_TOKEN = 9999;
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const GOALS = new Set(['service', 'handoff', 'support', 'pilot', 'release']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, cycle: 30, owner: 'operator', goal: 'service', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--cycle') opts.cycle = parsePositiveInt(requireValue(argv, ++i, a), '--cycle', 180);
    else if (a === '--owner') opts.owner = choice(requireValue(argv, ++i, a), OWNERS, '--owner');
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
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
  console.log(`Usage:\n  node src/agent-tools/service-renewal-room.mjs --token <tokenId> [--cycle 30] [--owner owner|builder|operator|recipient|agent] [--goal service|handoff|support|pilot|release] [--out <dir>] [--json]\n  node src/agent-tools/service-renewal-room.mjs --tokens <id,id,...>\n  node src/agent-tools/service-renewal-room.mjs --recent <N>\n\nWrites an offline renewal room: renewal-room.json, README.md, renewal-decisions.csv, renewal-memo.md, safe-renewal-commands.sh, index.html, and verify-renewal-room.sh. Local only: no network, no signing, no deployment, no posting, no transfers, no payments, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-renewal-room'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function latestCensusRows() { const snap = latestJson(CENSUS_DIR); const rows = snap?.agents || snap?.tokens || snap?.results || []; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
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

export function loadRenewalEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    maintenance: findLatestDir(path.join(dataDir, 'service-maintenance-calendars'), tokenId),
    continuity: findLatestDir(path.join(dataDir, 'service-continuity-briefs'), tokenId),
    retrospective: findLatestDir(path.join(dataDir, 'service-retrospective-rooms'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    roadmap: findLatestDir(path.join(dataDir, 'service-experiment-roadmaps'), tokenId),
  };
  const files = [
    evidenceFile(dirs.maintenance, 'maintenance-calendar.json', 'maintenance'),
    evidenceFile(dirs.continuity, 'continuity-brief.json', 'continuity'),
    evidenceFile(dirs.retrospective, 'retrospective-room.json', 'retrospective'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.roadmap, 'experiment-roadmap.json', 'roadmap'),
  ].filter(Boolean);
  return { dirs, files };
}

function statusRank(s) { return s === 'BLOCK' ? 3 : s === 'REVIEW' ? 2 : s === 'READY' ? 1 : 0; }
function worstStatus(values) { return values.sort((a, b) => statusRank(b) - statusRank(a))[0] || 'READY'; }
function evidenceStatus(file) { return file?.json?.status || file?.json?.lanes?.[0]?.status || null; }

export function buildRenewalLane({ agent, evidence, cycle, owner, goal, now }) {
  const files = Object.fromEntries(evidence.files.map(f => [f.kind, f]));
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const findings = [];
  if (agent.missingFromCensus) findings.push({ id: 'identity-anchor-missing', status: 'BLOCK', evidencePath: 'local census', finding: 'Local identity evidence is missing', repair: `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}` });
  if (unsafeHits.length) findings.push({ id: 'hard-stop-language', status: 'BLOCK', evidencePath: unsafeHits.join(', '), finding: 'Evidence includes live-action-shaped language', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}` });
  if (!files.maintenance) findings.push({ id: 'maintenance-calendar-missing', status: 'REVIEW', evidencePath: null, finding: 'No maintenance calendar found for renewal timing', repair: `node src/agent-tools/service-maintenance-calendar.mjs --token ${agent.tokenId} --days ${cycle} --owner ${owner}` });
  if (!files.risk) findings.push({ id: 'risk-register-missing', status: 'BLOCK', evidencePath: null, finding: 'No risk register found for renewal decision', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}` });
  if (!files.support) findings.push({ id: 'support-desk-missing', status: 'REVIEW', evidencePath: null, finding: 'No support desk found for recipient friction', repair: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff` });
  if (!files.acceptance) findings.push({ id: 'acceptance-review-missing', status: 'REVIEW', evidencePath: null, finding: 'No acceptance review found for recipient decision evidence', repair: `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate` });

  const metrics = {
    evidenceFileCount: evidence.files.length,
    maintenanceItems: countNested(files.maintenance?.json, ['calendar']),
    risks: countNested(files.risk?.json, ['risks', 'findings']),
    supportTickets: countNested(files.support?.json, ['tickets', 'supportTickets', 'items']),
    acceptanceCriteria: countNested(files.acceptance?.json, ['criteria', 'acceptanceCriteria', 'reviews']),
    experiments: countNested(files.roadmap?.json, ['experiments', 'hypotheses']),
    continuityCheckpoints: countNested(files.continuity?.json, ['checkpoints']),
    retrospectiveItems: countNested(files.retrospective?.json, ['wins', 'blockers', 'followUps', 'items']),
  };
  const evidenceStatuses = evidence.files.map(evidenceStatus).filter(Boolean);
  const evidenceWorst = worstStatus(evidenceStatuses);
  const findingWorst = worstStatus(findings.map(f => f.status));
  const status = worstStatus([evidenceWorst, findingWorst]);
  const renewalDecision = status === 'BLOCK' ? 'REPAIR' : status === 'REVIEW' ? 'REVIEW' : 'KEEP';
  const nextCycleStarts = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
  const nextCycleEnds = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + cycle)).toISOString().slice(0, 10);
  const renewalActions = [
    { id: 'freeze-evidence', status: 'READY', title: 'Freeze renewal evidence hashes', command: `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${goal}`, proof: 'Renewal decision points to immutable local evidence before sharing.' },
    { id: 'refresh-maintenance', status: files.maintenance ? 'READY' : 'NEEDS_EVIDENCE', title: 'Refresh next service maintenance cycle', command: `node src/agent-tools/service-maintenance-calendar.mjs --token ${agent.tokenId} --days ${cycle} --owner ${owner}`, proof: 'Next cycle has dated local-only tasks.' },
    { id: 'rerun-acceptance', status: files.acceptance ? 'READY' : 'NEEDS_EVIDENCE', title: 'Rerun recipient acceptance review', command: `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`, proof: 'Recipient can accept, review, or refuse with a local receipt.' },
    { id: 'plan-next-experiment', status: files.roadmap ? 'READY' : 'NEEDS_EVIDENCE', title: 'Pick the next safe service experiment', command: `node src/agent-tools/service-experiment-roadmap.mjs --token ${agent.tokenId} --horizon ${cycle}d --goal ${goal}`, proof: 'Next service work has a hypothesis and acceptance evidence before coding.' },
  ];
  const safeCommands = [...new Set([...findings.map(f => f.repair), ...renewalActions.map(a => a.command)])];
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    generatedAt: now.toISOString(),
    cycle,
    owner,
    goal,
    status,
    renewalDecision,
    nextCycle: { starts: nextCycleStarts, ends: nextCycleEnds },
    headline: `${agent.name} service renewal decision: ${renewalDecision}`,
    newVerb: `${owner}s can decide whether to keep, repair, or pause ${agent.name}'s ${goal} service before the next ${cycle}-day cycle`,
    metrics,
    findings,
    renewalActions,
    decisionMemo: [
      `Decision: ${renewalDecision}`,
      `Evidence files: ${metrics.evidenceFileCount}`,
      `Risk items: ${metrics.risks}`,
      `Support tickets: ${metrics.supportTickets}`,
      `Next cycle: ${nextCycleStarts} to ${nextCycleEnds}`,
    ],
    ownerQuestions: [
      `What condition would change ${agent.name}'s renewal decision from ${renewalDecision}?`,
      `Which local evidence file should the ${owner} inspect before the next cycle starts?`,
      'Which support or risk item must be retired before public service claims?',
      'Should the next experiment be kept local, shared with a recipient, or paused?',
    ],
    safeCommands,
    evidenceFiles,
  };
}

export function validateRenewalRoom(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceRenewalRoom.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!['KEEP', 'REVIEW', 'REPAIR'].includes(lane.renewalDecision)) problems.push(`bad decision for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.renewalActions) || !lane.renewalActions.length) problems.push(`missing renewal actions for ${lane.tokenId}`);
    for (const action of lane.renewalActions || []) {
      if (!action.command || UNSAFE_RE.test(action.command)) problems.push(`unsafe command for ${lane.tokenId}: ${action.command}`);
      if (!action.title || !action.proof) problems.push(`incomplete action for ${lane.tokenId}`);
    }
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service renewal room`, '', `Generated: ${packet.generatedAt}`, `Cycle: ${packet.cycle} days`, `Goal: ${packet.goal}`, `Owner: ${packet.owner}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Decision: **${lane.renewalDecision}**`, '', lane.newVerb, '', '### Decision memo');
    for (const line of lane.decisionMemo) lines.push(`- ${line}`);
    lines.push('', '### Findings');
    if (!lane.findings.length) lines.push('- No blockers from local evidence.');
    for (const f of lane.findings) lines.push(`- **${f.status} ${f.id}**: ${f.finding}${f.evidencePath ? ` (${f.evidencePath})` : ''}`);
    lines.push('', '### Renewal actions');
    for (const a of lane.renewalActions) lines.push(`- **${a.status} ${a.id}**: ${a.title}\n  - Proof: ${a.proof}\n  - Command: ${a.command}`);
    lines.push('', '### Owner questions');
    for (const q of lane.ownerQuestions) lines.push(`- ${q}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderMemo(packet) {
  const lines = ['# Renewal memo', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Decision: ${lane.renewalDecision}`, `Next cycle: ${lane.nextCycle.starts} to ${lane.nextCycle.ends}`, '', lane.newVerb, '', 'Evidence:', `- Files: ${lane.metrics.evidenceFileCount}`, `- Risks: ${lane.metrics.risks}`, `- Support tickets: ${lane.metrics.supportTickets}`, `- Acceptance criteria: ${lane.metrics.acceptanceCriteria}`, '');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'normieName', 'decision', 'status', 'cycleDays', 'owner', 'goal', 'evidenceFiles', 'risks', 'supportTickets', 'safeCommand']];
  for (const lane of packet.lanes) rows.push([lane.tokenId, lane.normieName, lane.renewalDecision, lane.status, lane.cycle, lane.owner, lane.goal, lane.metrics.evidenceFileCount, lane.metrics.risks, lane.metrics.supportTickets, lane.renewalActions[0]?.command || '']);
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n\n# Local-only service renewal commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}\n# ${c}`).join('\n\n')}\n`;
}
function renderHtml(packet) {
  const lanes = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)})</h2><p><strong>${esc(lane.renewalDecision)}</strong> ${esc(lane.newVerb)}</p><table><thead><tr><th>Action</th><th>Status</th><th>Proof</th><th>Command</th></tr></thead><tbody>${lane.renewalActions.map(a => `<tr><td>${esc(a.title)}</td><td>${esc(a.status)}</td><td>${esc(a.proof)}</td><td><code>${esc(a.command)}</code></td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service renewal room</title><style>body{font-family:system-ui;margin:2rem;max-width:1100px;background:#f7f4ef;color:#191714}section{border:1px solid #d7d0c4;padding:1rem;margin:1rem 0;background:#fffaf2}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d7d0c4;padding:.45rem;text-align:left}code{font-size:.9em}</style></head><body><h1>Service renewal room</h1><p>Status: <strong>${esc(packet.status)}</strong>. Generated ${esc(packet.generatedAt)}.</p>${lanes}</body></html>\n`;
}

export function writeRenewalRoom(packet, outDir) {
  const problems = validateRenewalRoom(packet);
  if (problems.length) throw new Error(`Invalid renewal room: ${problems.join('; ')}`);
  const dir = path.join(outDir, `${new Date(packet.generatedAt).toISOString().slice(0, 10)}-${slug(packet.selector)}-${packet.goal}`);
  write(path.join(dir, 'renewal-room.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderMarkdown(packet));
  write(path.join(dir, 'renewal-memo.md'), renderMemo(packet));
  write(path.join(dir, 'renewal-decisions.csv'), renderCsv(packet));
  write(path.join(dir, 'safe-renewal-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-renewal-room.sh'), `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("renewal-room.json","utf8")); if(p.schema!=="normies.serviceRenewalRoom.v1") throw new Error("bad schema"); if(!p.lanes?.length) throw new Error("no lanes"); for (const l of p.lanes) { if(!l.renewalDecision || !l.renewalActions?.length) throw new Error("bad renewal lane"); } console.log("renewal room verified", p.lanes.length);'\n`, 0o755);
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
    const evidence = loadRenewalEvidence({ tokenId: agent.tokenId });
    return buildRenewalLane({ agent, evidence, cycle: opts.cycle, owner: opts.owner, goal: opts.goal, now });
  });
  const status = worstStatus(lanes.map(l => l.status));
  const packet = { schema: 'normies.serviceRenewalRoom.v1', generatedAt: now.toISOString(), selector: selected.selector, cycle: opts.cycle, owner: opts.owner, goal: opts.goal, status, lanes };
  const dir = writeRenewalRoom(packet, opts.out);
  if (opts.json) console.log(JSON.stringify({ outputDir: rel(dir), status, lanes: lanes.length, decision: lanes[0]?.renewalDecision, newVerb: lanes[0]?.newVerb }, null, 2));
  else {
    console.log(`Service renewal room: ${status}`);
    console.log(`Output: ${rel(dir)}`);
    for (const lane of lanes) console.log(`- #${lane.tokenId}: ${lane.renewalDecision} | ${lane.metrics.evidenceFileCount} evidence files | ${lane.newVerb}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(`service-renewal-room failed: ${err.message}`); process.exit(1); });
}

#!/usr/bin/env node
/**
 * service-maintenance-calendar.mjs - Offline maintenance calendar for Normie services.
 *
 * Turns local service continuity, observability, support, risk, release, and
 * roadmap packets into a dated maintenance calendar with review windows,
 * owner prompts, safe local commands, CSV/ICS/HTML/JSON, and a verifier.
 * Local only: no network calls, no signing, no deploys, no posting, no
 * transfers, no payments, and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-maintenance-calendar.mjs --token 7593 --days 30 --cadence weekly
 *   node src/agent-tools/service-maintenance-calendar.mjs --tokens 7593,294 --owner operator --json
 *   node src/agent-tools/service-maintenance-calendar.mjs --recent 3 --days 14
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-maintenance-calendars');
const MAX_TOKEN = 9999;
const CADENCES = new Set(['daily', 'weekly', 'biweekly', 'monthly']);
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, days: 30, cadence: 'weekly', owner: 'builder', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--days') opts.days = parsePositiveInt(requireValue(argv, ++i, a), '--days', 180);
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
  console.log(`Usage:\n  node src/agent-tools/service-maintenance-calendar.mjs --token <tokenId> [--days 30] [--cadence daily|weekly|biweekly|monthly] [--owner owner|builder|operator|recipient|agent] [--out <dir>] [--json]\n  node src/agent-tools/service-maintenance-calendar.mjs --tokens <id,id,...>\n  node src/agent-tools/service-maintenance-calendar.mjs --recent <N>\n\nWrites an offline service maintenance calendar: maintenance-calendar.json, maintenance-calendar.csv, maintenance-calendar.ics, README.md, safe-maintenance-commands.sh, index.html, and verify-maintenance-calendar.sh. Local only: no network, no signing, no deployment, no posting, no transfers, no payments, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'service-maintenance-calendar'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function isoDate(d) { return d.toISOString().slice(0, 10); }
function ymd(d) { return isoDate(d).replaceAll('-', ''); }
function addDays(date, days) { const d = new Date(date); d.setUTCDate(d.getUTCDate() + days); return d; }
function intervalFor(cadence) { return cadence === 'daily' ? 1 : cadence === 'weekly' ? 7 : cadence === 'biweekly' ? 14 : 30; }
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

export function loadMaintenanceEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    continuity: findLatestDir(path.join(dataDir, 'service-continuity-briefs'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    support: findLatestDir(path.join(dataDir, 'service-support-desks'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    release: findLatestDir(path.join(dataDir, 'service-release-rooms'), tokenId),
    roadmap: findLatestDir(path.join(dataDir, 'service-experiment-roadmaps'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
  };
  const files = [
    evidenceFile(dirs.continuity, 'continuity-brief.json', 'continuity'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.support, 'support-desk.json', 'support'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.release, 'service-release.json', 'release'),
    evidenceFile(dirs.roadmap, 'experiment-roadmap.json', 'roadmap'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
function item(id, day, lane, title, evidencePath, safeCommand, owner, proof, status = 'SCHEDULED') {
  return { id, day, lane, title, evidencePath: evidencePath || null, safeCommand, owner, proof, status };
}

export function buildMaintenanceLane({ agent, evidence, days, cadence, owner, now }) {
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  const continuityFile = evidence.files.find(f => f.kind === 'continuity');
  const observabilityFile = evidence.files.find(f => f.kind === 'observability');
  const supportFile = evidence.files.find(f => f.kind === 'support');
  const riskFile = evidence.files.find(f => f.kind === 'risk');
  const releaseFile = evidence.files.find(f => f.kind === 'release');
  const roadmapFile = evidence.files.find(f => f.kind === 'roadmap');
  const acceptanceFile = evidence.files.find(f => f.kind === 'acceptance');
  const findings = [];
  const calendar = [];

  if (agent.missingFromCensus) findings.push({ id: 'identity-anchor-missing', status: 'BLOCK', evidencePath: 'local census', finding: 'Local identity evidence is missing', repair: `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}` });
  if (unsafeHits.length) findings.push({ id: 'hard-stop-language', status: 'BLOCK', evidencePath: unsafeHits.join(', '), finding: 'Evidence includes live-action-shaped language', repair: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}` });
  if (!hasDir(evidence, 'continuity')) findings.push({ id: 'continuity-brief-missing', status: 'REVIEW', evidencePath: null, finding: 'No continuity brief found to seed the calendar', repair: `node src/agent-tools/service-continuity-brief.mjs --token ${agent.tokenId} --window ${days}d --cadence ${cadence}` });
  if (!hasDir(evidence, 'observability')) findings.push({ id: 'observability-room-missing', status: 'BLOCK', evidencePath: null, finding: 'No observability room found for recurring checks', repair: `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service` });
  if (!hasDir(evidence, 'support')) findings.push({ id: 'support-desk-missing', status: 'REVIEW', evidencePath: null, finding: 'No support desk found for recipient check-ins', repair: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff` });

  const checkpointCount = countNested(continuityFile?.json, ['checkpoints']);
  const signalCount = countNested(observabilityFile?.json, ['signals', 'thresholds', 'probes']);
  const supportCount = countNested(supportFile?.json, ['tickets', 'supportTickets', 'items']);
  const riskCount = countNested(riskFile?.json, ['risks', 'findings']);
  const releaseCount = countNested(releaseFile?.json, ['releaseNotes', 'gates', 'rollback']);
  const experimentCount = countNested(roadmapFile?.json, ['experiments', 'hypotheses']);
  const acceptanceCount = countNested(acceptanceFile?.json, ['criteria', 'acceptanceCriteria', 'reviews']);

  const step = intervalFor(cadence);
  const start = addDays(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), 1);
  const baseItems = [
    ['observe', 'Rerun signal checks and compare drift', observabilityFile?.path, `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`, 'A signal, threshold, owner, and local probe exists before live service work.'],
    ['support', 'Review recipient support friction and owner questions', supportFile?.path, `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel recipient --severity handoff`, 'Recipient pain is captured as local tickets before any public reply or deploy.'],
    ['risk', 'Retire or reassign the highest service risk', riskFile?.path, `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}`, 'Risk status has an owner, mitigation, and evidence hash.'],
    ['release', 'Check release promises against current receipts', releaseFile?.path, `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train beta --audience builders`, 'Release notes, rollback, and recipient update stay aligned.'],
    ['experiment', 'Pick the next local-only service experiment', roadmapFile?.path, `node src/agent-tools/service-experiment-roadmap.mjs --token ${agent.tokenId} --horizon ${days}d --goal service`, 'Next experiment has acceptance evidence before coding.'],
    ['accept', 'Rerun recipient acceptance before handoff', acceptanceFile?.path, `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`, 'Recipient can ACCEPT, REVIEW, or REFUSE with a local receipt.'],
  ];
  let n = 0;
  for (let offset = 0; offset < days; offset += step) {
    const day = isoDate(addDays(start, offset));
    const tuple = baseItems[n % baseItems.length];
    calendar.push(item(`${tuple[0]}-${day}`, day, tuple[0], tuple[1], tuple[2], tuple[3], owner, tuple[4], tuple[2] ? 'SCHEDULED' : 'NEEDS_EVIDENCE'));
    n++;
  }
  if (!calendar.length) calendar.push(item(`observe-${isoDate(start)}`, isoDate(start), 'observe', 'Create first service observation checkpoint', observabilityFile?.path, `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`, owner, 'First local observation checkpoint exists.', observabilityFile ? 'SCHEDULED' : 'NEEDS_EVIDENCE'));

  const status = findings.some(f => f.status === 'BLOCK') ? 'BLOCK' : findings.some(f => f.status === 'REVIEW') || calendar.some(c => c.status === 'NEEDS_EVIDENCE') ? 'REVIEW' : 'READY';
  const evidenceFiles = evidence.files.map(({ body, abs, json, ...rest }) => rest);
  const safeCommands = [...new Set([...findings.filter(f => f.status !== 'READY').map(f => f.repair), ...calendar.map(c => c.safeCommand)])];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    days,
    cadence,
    owner,
    status,
    generatedAt: now.toISOString(),
    headline: `${agent.name} service maintenance calendar is ${status}`,
    newVerb: `${owner}s can schedule ${days} days of local service upkeep for ${agent.name} before deploys, posts, signing, funding, or broadcasts`,
    metrics: { checkpointCount, signalCount, supportCount, riskCount, releaseCount, experimentCount, acceptanceCount, evidenceFileCount: evidenceFiles.length, calendarItemCount: calendar.length },
    findings,
    calendar,
    ownerQuestions: [
      `Who owns the next ${cadence} service maintenance slot for ${agent.name}?`,
      'Which dated item must be completed before the next live service change?',
      'Which evidence file proves the maintenance slot was safe to run?',
      status === 'BLOCK' ? 'Which blocker must be repaired before the calendar can be trusted?' : 'Which safe command should be run first?',
    ],
    safeCommands,
    evidenceFiles,
  };
}

export function validateMaintenanceCalendar(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceMaintenanceCalendar.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.calendar) || !lane.calendar.length) problems.push(`missing calendar for ${lane.tokenId}`);
    for (const item of lane.calendar || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.day)) problems.push(`bad day for ${lane.tokenId}: ${item.day}`);
      if (!item.safeCommand || UNSAFE_RE.test(item.safeCommand)) problems.push(`unsafe command for ${lane.tokenId}: ${item.safeCommand}`);
      if (!item.title || !item.proof) problems.push(`incomplete calendar item for ${lane.tokenId}`);
    }
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service maintenance calendar`, '', `Generated: ${packet.generatedAt}`, `Days: ${packet.days}`, `Cadence: ${packet.cadence}`, `Owner: ${packet.owner}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', lane.newVerb, '', '### Findings');
    if (!lane.findings.length) lines.push('- No blockers from local evidence.');
    for (const f of lane.findings) lines.push(`- **${f.status} ${f.id}**: ${f.finding}${f.evidencePath ? ` (${f.evidencePath})` : ''}`);
    lines.push('', '### Calendar');
    for (const c of lane.calendar) lines.push(`- **${c.day} ${c.status} ${c.lane}**: ${c.title}\n  - Proof: ${c.proof}\n  - Evidence: ${c.evidencePath || 'missing'}\n  - Command: ${c.safeCommand}`);
    lines.push('', '### Owner questions');
    for (const q of lane.ownerQuestions) lines.push(`- ${q}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'normieName', 'calendarDay', 'status', 'lane', 'owner', 'title', 'evidencePath', 'safeCommand', 'proof']];
  for (const lane of packet.lanes) for (const c of lane.calendar) rows.push([lane.tokenId, lane.normieName, c.day, c.status, c.lane, c.owner, c.title, c.evidencePath || '', c.safeCommand, c.proof]);
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}
function renderIcs(packet) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//0xAxiom//Normies Service Maintenance Calendar//EN'];
  for (const lane of packet.lanes) for (const c of lane.calendar) {
    const start = ymd(new Date(`${c.day}T00:00:00Z`));
    const end = ymd(addDays(new Date(`${c.day}T00:00:00Z`), 1));
    const uid = `${lane.tokenId}-${c.id}@normies-tools.local`;
    const summary = `${lane.normieName}: ${c.title}`.replace(/[\n,;]/g, ' ');
    const description = `${c.proof} Command: ${c.safeCommand}`.replace(/[\n]/g, ' ');
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${summary}`, `DESCRIPTION:${description}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n\n# Local-only service maintenance commands. Review before running.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}\n# ${c}`).join('\n\n')}\n`;
}
function renderHtml(packet) {
  const lanes = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)})</h2><p><strong>${esc(lane.status)}</strong> ${esc(lane.newVerb)}</p><table><thead><tr><th>Day</th><th>Status</th><th>Lane</th><th>Task</th><th>Evidence</th></tr></thead><tbody>${lane.calendar.map(c => `<tr><td>${esc(c.day)}</td><td>${esc(c.status)}</td><td>${esc(c.lane)}</td><td>${esc(c.title)}</td><td>${esc(c.evidencePath || 'missing')}</td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service maintenance calendar</title><style>body{font-family:system-ui;margin:2rem;max-width:1100px;background:#f7f4ef;color:#191714}section{border:1px solid #d7d0c4;padding:1rem;margin:1rem 0;background:#fffaf2}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d7d0c4;padding:.45rem;text-align:left}small{color:#555}</style></head><body><h1>Service maintenance calendar</h1><p>Status: <strong>${esc(packet.status)}</strong>. Generated ${esc(packet.generatedAt)}.</p>${lanes}</body></html>\n`;
}

export function writeMaintenanceCalendar(packet, outDir) {
  const problems = validateMaintenanceCalendar(packet);
  if (problems.length) throw new Error(`Invalid maintenance calendar: ${problems.join('; ')}`);
  const dir = path.join(outDir, `${new Date(packet.generatedAt).toISOString().slice(0, 10)}-${slug(packet.selector)}-${packet.cadence}`);
  write(path.join(dir, 'maintenance-calendar.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderMarkdown(packet));
  write(path.join(dir, 'maintenance-calendar.csv'), renderCsv(packet));
  write(path.join(dir, 'maintenance-calendar.ics'), renderIcs(packet));
  write(path.join(dir, 'safe-maintenance-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-maintenance-calendar.sh'), `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("maintenance-calendar.json","utf8")); if(p.schema!=="normies.serviceMaintenanceCalendar.v1") throw new Error("bad schema"); if(!p.lanes?.length) throw new Error("no lanes"); for (const l of p.lanes) { if(!l.calendar?.length) throw new Error("missing calendar"); for (const c of l.calendar) if(!c.day || !c.safeCommand) throw new Error("bad calendar item"); } console.log("maintenance calendar verified", p.lanes.length);'\n`, 0o755);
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
    const evidence = loadMaintenanceEvidence({ tokenId: agent.tokenId });
    return buildMaintenanceLane({ agent, evidence, days: opts.days, cadence: opts.cadence, owner: opts.owner, now });
  });
  const status = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceMaintenanceCalendar.v1', generatedAt: now.toISOString(), selector: selected.selector, days: opts.days, cadence: opts.cadence, owner: opts.owner, status, lanes };
  const dir = writeMaintenanceCalendar(packet, opts.out);
  if (opts.json) console.log(JSON.stringify({ outputDir: rel(dir), status, lanes: lanes.length, newVerb: lanes[0]?.newVerb }, null, 2));
  else {
    console.log(`Service maintenance calendar: ${status}`);
    console.log(`Output: ${rel(dir)}`);
    for (const lane of lanes) console.log(`- #${lane.tokenId}: ${lane.status} | ${lane.calendar.length} scheduled items | ${lane.newVerb}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(`service-maintenance-calendar failed: ${err.message}`); process.exit(1); });
}

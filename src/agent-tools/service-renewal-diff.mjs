#!/usr/bin/env node
/**
 * service-renewal-diff.mjs - Offline renewal-cycle delta room for Normie services.
 *
 * Compares local service renewal rooms and service evidence packets across cycles,
 * then writes a recipient-safe delta packet: what changed, what regressed, what
 * stayed blocked, and which local-only command should run next. Local only: no
 * network calls, no signing, no deploys, no posts, no payments, no transfers, and
 * no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-renewal-diff.mjs --token 7593 --window 30
 *   node src/agent-tools/service-renewal-diff.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/service-renewal-diff.mjs --recent 3 --window 14
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const RENEWAL_DIR = path.join(DATA_DIR, 'service-renewal-rooms');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-renewal-diffs');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'support', 'pilot', 'release']);
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2 };
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, window: 30, goal: 'service', owner: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--window') opts.window = parsePositiveInt(requireValue(argv, ++i, a), '--window', 365);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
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
  console.log(`Usage:\n  node src/agent-tools/service-renewal-diff.mjs --token <tokenId> [--window 30] [--goal service|handoff|support|pilot|release] [--owner owner|builder|operator|recipient|agent] [--out <dir>] [--json]\n  node src/agent-tools/service-renewal-diff.mjs --tokens <id,id,...>\n  node src/agent-tools/service-renewal-diff.mjs --recent <N>\n\nWrites an offline renewal delta room: renewal-diff.json, README.md, renewal-delta.md, renewal-delta.csv, safe-delta-commands.sh, index.html, and verify-renewal-diff.sh. Local only: no network, no signing, no deployment, no posting, no transfers, no payments, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-renewal-diff'; }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function rankStatus(s) { return STATUS_RANK[s] ?? 1; }
function worstStatus(values) { return values.sort((a, b) => rankStatus(b) - rankStatus(a))[0] || 'READY'; }

function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }
function latestCensusRows() { const snap = latestJson(CENSUS_DIR); const rows = snap?.agents || snap?.tokens || snap?.results || []; if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array'); return rows; }
function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` };
}
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown'), missingFromCensus: Boolean(row.missingFromCensus) }; }

function findRenewalRooms(tokenId, baseDir = RENEWAL_DIR) {
  const token = String(tokenId);
  const rooms = [];
  for (const name of safeList(baseDir)) {
    if (!name.includes(`token-${token}`) && !(name.includes('tokens-') && name.split(/[^0-9]+/).includes(token)) && !name.includes('recent-')) continue;
    const file = path.join(baseDir, name, 'renewal-room.json');
    const json = readJson(file, null);
    if (!json) continue;
    const lane = (json.lanes || []).find(l => String(l.tokenId) === token) || json.lanes?.[0] || null;
    if (!lane) continue;
    rooms.push({ dir: path.join(baseDir, name), path: file, relPath: rel(file), json, lane, generatedAt: json.generatedAt || lane.generatedAt || name });
  }
  return rooms.sort((a, b) => String(a.generatedAt).localeCompare(String(b.generatedAt)) || a.relPath.localeCompare(b.relPath));
}

function evidenceSnapshot(tokenId, dataDir = DATA_DIR) {
  const dirs = {
    renewal: findRenewalRooms(tokenId, path.join(dataDir, 'service-renewal-rooms')).at(-1)?.dir || null,
    maintenance: latestMatching(path.join(dataDir, 'service-maintenance-calendars'), tokenId),
    continuity: latestMatching(path.join(dataDir, 'service-continuity-briefs'), tokenId),
    risk: latestMatching(path.join(dataDir, 'service-risk-registers'), tokenId),
    support: latestMatching(path.join(dataDir, 'service-support-desks'), tokenId),
    acceptance: latestMatching(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    roadmap: latestMatching(path.join(dataDir, 'service-experiment-roadmaps'), tokenId),
  };
  const specs = [
    ['renewal', dirs.renewal, 'renewal-room.json'],
    ['maintenance', dirs.maintenance, 'maintenance-calendar.json'],
    ['continuity', dirs.continuity, 'continuity-brief.json'],
    ['risk', dirs.risk, 'risk-register.json'],
    ['support', dirs.support, 'support-desk.json'],
    ['acceptance', dirs.acceptance, 'acceptance-review.json'],
    ['roadmap', dirs.roadmap, 'experiment-roadmap.json'],
  ];
  return specs.map(([kind, dir, fileName]) => {
    const file = dir ? path.join(dir, fileName) : null;
    if (!file || !fs.existsSync(file)) return { kind, present: false, path: null, sha256: null, status: 'MISSING' };
    const body = readText(file);
    const json = readJson(file, null);
    return { kind, present: true, path: rel(file), sha256: hashText(body), bytes: Buffer.byteLength(body), status: json?.status || json?.lanes?.[0]?.status || 'READY', unsafe: UNSAFE_RE.test(body) };
  });
}

function latestMatching(baseDir, tokenId) {
  const token = String(tokenId);
  const name = safeList(baseDir).filter(n => n.includes(`token-${token}`) || (n.includes('tokens-') && n.split(/[^0-9]+/).includes(token)) || n.includes('recent-')).sort().at(-1);
  return name ? path.join(baseDir, name) : null;
}

function laneFindings(lane) {
  const findings = [];
  for (const f of lane?.findings || []) findings.push({ id: f.id || f.finding, status: f.status || 'REVIEW', text: f.finding || f.id || 'finding', repair: f.repair || null });
  for (const a of lane?.renewalActions || []) if (a.status && a.status !== 'READY') findings.push({ id: a.id, status: 'REVIEW', text: a.title || a.id, repair: a.command || null });
  return findings;
}

export function buildRenewalDiffLane({ agent, rooms, evidence, window, goal, owner, now }) {
  const latest = rooms.at(-1) || null;
  const previous = rooms.length > 1 ? rooms.at(-2) : null;
  const latestFindings = laneFindings(latest?.lane);
  const previousFindings = laneFindings(previous?.lane);
  const previousIds = new Set(previousFindings.map(f => f.id));
  const latestIds = new Set(latestFindings.map(f => f.id));
  const newFindings = latestFindings.filter(f => !previousIds.has(f.id));
  const resolvedFindings = previousFindings.filter(f => !latestIds.has(f.id));
  const persistentFindings = latestFindings.filter(f => previousIds.has(f.id));
  const missingEvidence = evidence.filter(e => !e.present).map(e => e.kind);
  const unsafeEvidence = evidence.filter(e => e.unsafe).map(e => e.path);
  const previousStatus = previous?.lane?.status || 'NO_PRIOR';
  const currentStatus = latest?.lane?.status || (missingEvidence.length ? 'BLOCK' : 'REVIEW');
  const statuses = [currentStatus === 'NO_PRIOR' ? 'REVIEW' : currentStatus, unsafeEvidence.length ? 'BLOCK' : 'READY'];
  if (!latest) statuses.push('BLOCK');
  if (missingEvidence.includes('risk') || missingEvidence.includes('renewal')) statuses.push('BLOCK');
  const status = worstStatus(statuses.filter(s => s !== 'NO_PRIOR'));
  const direction = !previous ? 'BASELINE' : rankStatus(currentStatus) > rankStatus(previousStatus) ? 'REGRESSED' : rankStatus(currentStatus) < rankStatus(previousStatus) ? 'IMPROVED' : (newFindings.length || resolvedFindings.length ? 'CHANGED' : 'UNCHANGED');
  const safeCommands = [
    latest ? `node src/agent-tools/service-renewal-room.mjs --token ${agent.tokenId} --cycle ${window} --goal ${goal} --owner ${owner}` : `node src/agent-tools/service-renewal-room.mjs --token ${agent.tokenId} --cycle ${window} --goal ${goal} --owner ${owner}`,
    `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${goal}`,
    `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}`,
    ...latestFindings.map(f => f.repair).filter(Boolean),
  ];
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    generatedAt: now.toISOString(),
    window,
    goal,
    owner,
    status,
    direction,
    previousStatus,
    currentStatus,
    headline: `${agent.name} renewal delta: ${direction}`,
    newVerb: `${owner}s can compare ${agent.name}'s service renewal state across cycles and route regressions before acting`,
    roomCount: rooms.length,
    latestRenewalRoom: latest?.relPath || null,
    previousRenewalRoom: previous?.relPath || null,
    evidence,
    missingEvidence,
    unsafeEvidence,
    newFindings,
    persistentFindings,
    resolvedFindings,
    actionQueue: buildActionQueue({ agent, status, direction, missingEvidence, latestFindings, goal, owner, window }),
    safeCommands: [...new Set(safeCommands)],
  };
}

function buildActionQueue({ agent, status, direction, missingEvidence, latestFindings, goal, owner, window }) {
  const queue = [];
  if (missingEvidence.includes('renewal')) queue.push({ priority: 1, status: 'BLOCK', title: 'Create the first renewal room', command: `node src/agent-tools/service-renewal-room.mjs --token ${agent.tokenId} --cycle ${window} --goal ${goal} --owner ${owner}` });
  if (missingEvidence.includes('risk')) queue.push({ priority: 2, status: 'BLOCK', title: 'Create missing risk register', command: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${owner}` });
  for (const finding of latestFindings.slice(0, 5)) queue.push({ priority: 10 + queue.length, status: finding.status, title: finding.text, command: finding.repair || `node src/agent-tools/service-renewal-room.mjs --token ${agent.tokenId} --cycle ${window} --goal ${goal} --owner ${owner}` });
  if (!queue.length && status === 'READY') queue.push({ priority: 1, status: 'READY', title: direction === 'UNCHANGED' ? 'Freeze unchanged renewal evidence' : 'Freeze changed renewal evidence', command: `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${goal}` });
  if (!queue.length) queue.push({ priority: 1, status: 'REVIEW', title: 'Refresh renewal evidence before decision', command: `node src/agent-tools/service-renewal-room.mjs --token ${agent.tokenId} --cycle ${window} --goal ${goal} --owner ${owner}` });
  return queue;
}

export function validateRenewalDiff(packet) {
  const errors = [];
  if (packet.schema !== 'normies.serviceRenewalDiff.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet.lanes || []) {
    if (!lane.tokenId) errors.push('lane tokenId required');
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.actionQueue) || !lane.actionQueue.length) errors.push(`actionQueue required for ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(cmd => UNSAFE_RE.test(cmd))) errors.push(`unsafe command in ${lane.tokenId}`);
    if ((lane.evidence || []).some(e => e.unsafe)) errors.push(`unsafe evidence language in ${lane.tokenId}`);
  }
  return errors;
}

export function writeRenewalDiff(packet, outDir) {
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(packet.selector)}-${packet.goal}`);
  const errors = validateRenewalDiff(packet);
  if (errors.length) throw new Error(`Refusing to write invalid renewal diff: ${errors.join('; ')}`);
  write(path.join(dir, 'renewal-diff.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'renewal-delta.md'), renderMarkdown(packet));
  write(path.join(dir, 'renewal-delta.csv'), renderCsv(packet));
  write(path.join(dir, 'safe-delta-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-renewal-diff.sh'), renderVerifier(), 0o755);
  return dir;
}

function renderReadme(packet) {
  return `# Normies service renewal diff\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nStatus: ${packet.status}\n\nThis packet compares local renewal rooms and service evidence across cycles. It is local-only: no network calls, no signing, no deploys, no posts, no payments, no transfers, and no broadcasts.\n\nOpen \`index.html\` for the review room, read \`renewal-delta.md\`, inspect \`renewal-diff.json\`, or run:\n\n\`\`\`bash\n./verify-renewal-diff.sh\n\`\`\`\n`;
}

function renderMarkdown(packet) {
  const lines = [`# Renewal delta`, '', `Status: ${packet.status}`, `Generated: ${packet.generatedAt}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `- Direction: ${lane.direction}`, `- Current: ${lane.currentStatus}`, `- Previous: ${lane.previousStatus}`, `- Latest room: ${lane.latestRenewalRoom || 'missing'}`, `- New findings: ${lane.newFindings.length}`, `- Persistent findings: ${lane.persistentFindings.length}`, `- Resolved findings: ${lane.resolvedFindings.length}`, '');
    lines.push('### Action queue');
    for (const item of lane.actionQueue) lines.push(`- [${item.status}] ${item.title}: \`${item.command}\``);
    lines.push('', '### Evidence');
    for (const e of lane.evidence) lines.push(`- ${e.kind}: ${e.present ? `${e.status} ${e.path} ${e.sha256?.slice(0, 12)}` : 'missing'}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'direction', 'status', 'previousStatus', 'currentStatus', 'latestRenewalRoom', 'newFindings', 'persistentFindings', 'resolvedFindings', 'nextCommand']];
  for (const lane of packet.lanes) rows.push([lane.tokenId, lane.normieName, lane.direction, lane.status, lane.previousStatus, lane.currentStatus, lane.latestRenewalRoom || '', lane.newFindings.length, lane.persistentFindings.length, lane.resolvedFindings.length, lane.actionQueue[0]?.command || '']);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.actionQueue.map(a => a.command).concat(l.safeCommands || [])))];
  return `#!/usr/bin/env bash\nset -euo pipefail\n# Review before running. Local-only commands; no signing, deploys, posts, transfers, payments, or broadcasts.\n${cmds.map(c => `printf '%s\\n' ${JSON.stringify(c)}`).join('\n')}\n`;
}

function renderHtml(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} #${esc(lane.tokenId)}</h2><p><strong>${esc(lane.direction)}</strong> ${esc(lane.previousStatus)} to ${esc(lane.currentStatus)}</p><p>${esc(lane.newVerb)}</p><h3>Next actions</h3><ol>${lane.actionQueue.map(a => `<li><strong>${esc(a.status)}</strong> ${esc(a.title)}<br><code>${esc(a.command)}</code></li>`).join('')}</ol><h3>Evidence</h3><ul>${lane.evidence.map(e => `<li>${esc(e.kind)}: ${e.present ? `${esc(e.status)} ${esc(e.path)} ${esc((e.sha256 || '').slice(0, 12))}` : 'missing'}</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies renewal diff</title><style>body{font-family:ui-sans-serif,system-ui;background:#f5f2ec;color:#1f1f1f;max-width:980px;margin:40px auto;padding:0 20px}section{border:1px solid #c8c0b2;border-radius:14px;padding:20px;margin:18px 0;background:#fffaf1}code{background:#eee5d8;padding:2px 5px;border-radius:4px}strong{color:#111}</style></head><body><h1>Normies service renewal diff</h1><p>Status: <strong>${esc(packet.status)}</strong></p>${cards}</body></html>\n`;
}

function renderVerifier() {
  return `#!/usr/bin/env bash\nset -euo pipefail\nnode -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('renewal-diff.json','utf8')); if(p.schema!=='normies.serviceRenewalDiff.v1') throw new Error('schema'); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error('lanes'); for (const f of ['README.md','renewal-delta.md','renewal-delta.csv','safe-delta-commands.sh','index.html']) if(!fs.existsSync(f)) throw new Error('missing '+f); console.log('OK renewal diff', p.lanes.length, p.status);"\n`;
}

export function buildPacket(opts, now = new Date()) {
  const allRows = latestCensusRows();
  const { rows, selector } = selectRows(opts, allRows);
  const lanes = rows.map(row => {
    const agent = normalizeAgent(row);
    return buildRenewalDiffLane({ agent, rooms: findRenewalRooms(agent.tokenId), evidence: evidenceSnapshot(agent.tokenId), window: opts.window, goal: opts.goal, owner: opts.owner, now });
  });
  const packet = { schema: 'normies.serviceRenewalDiff.v1', generatedAt: now.toISOString(), selector, window: opts.window, goal: opts.goal, owner: opts.owner, status: worstStatus(lanes.map(l => l.status)), lanes };
  const errors = validateRenewalDiff(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const packet = buildPacket(opts);
    const dir = writeRenewalDiff(packet, opts.out);
    if (opts.json) console.log(JSON.stringify({ status: packet.status, outDir: path.relative(ROOT, dir), lanes: packet.lanes.length, directions: packet.lanes.map(l => l.direction) }, null, 2));
    else console.log(`Wrote ${path.relative(ROOT, dir)} (${packet.status}, ${packet.lanes.length} lane${packet.lanes.length === 1 ? '' : 's'})`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

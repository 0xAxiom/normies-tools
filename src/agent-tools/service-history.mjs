#!/usr/bin/env node
/**
 * Offline service history for Normies.
 * Builds a local timeline of service evidence states so owners can see whether
 * a lane is improving, stable, or degrading before trusting a handoff.
 * No RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-histories');
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2 };
const PACKET_DIRS = [
  'service-launch-readiness', 'service-approval-rooms', 'service-rollback-rooms',
  'service-support-desks', 'service-continuity-briefs', 'service-release-rooms',
  'service-observability-rooms', 'service-risk-registers', 'service-baseline-locks',
  'service-consumer-simulations', 'service-dependency-maps', 'service-change-impacts',
];
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, limit: 12, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1) throw new Error('--recent must be positive'); o.recent = n; }
    else if (a === '--limit') { const n = Number(value(argv, ++i, a)); if (!Number.isInteger(n) || n < 1) throw new Error('--limit must be positive'); o.limit = n; }
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && [o.token, o.tokens, o.recent].filter(Boolean).length !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestCensus() {
  const dir = path.join(DATA, 'census');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort();
  if (!files.length) return [];
  try { const parsed = JSON.parse(read(path.join(dir, files.at(-1)))); return parsed.agents || parsed.tokens || parsed.results || []; } catch { return []; }
}
function selectedAgents(opts) {
  const rows = latestCensus();
  const ids = opts.token ? [opts.token] : opts.tokens || rows.slice(-opts.recent).map(x => String(x.tokenId)).filter(Boolean);
  return [...new Set(ids)].map(id => { const row = rows.find(x => String(x.tokenId) === id); return { tokenId: id, name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') }; });
}
function walk(dir, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name); const stat = fs.statSync(file);
    if (stat.isDirectory()) walk(file, found); else if (name.endsWith('.json')) found.push(file);
  }
  return found;
}
function normalizeStatus(data) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(JSON.stringify(data))) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(JSON.stringify(data))) return 'REVIEW';
  return 'READY';
}
function findings(data, status) {
  const values = [...(data?.missingEvidence || []), ...(data?.blockedEvidence || []), ...(data?.reviewEvidence || []), ...(data?.missing || []), ...(data?.blocked || [])].map(String);
  if (!values.length && status !== 'READY') values.push(status.toLowerCase());
  return [...new Set(values)].sort();
}
function historyForToken(tokenId, limit = 12) {
  const rows = [];
  for (const dir of PACKET_DIRS) for (const file of walk(path.join(DATA, dir))) {
    const body = read(file); let data; try { data = JSON.parse(body); } catch { continue; }
    if (String(data.tokenId || data.token || '') !== tokenId) continue;
    const generatedAt = data.generatedAt || data.checkedAt || data.createdAt;
    if (!generatedAt || Number.isNaN(Date.parse(generatedAt))) continue;
    const status = normalizeStatus(data);
    rows.push({ generatedAt: new Date(generatedAt).toISOString(), status, source: rel(file), findings: findings(data, status) });
  }
  rows.sort((a, b) => a.generatedAt.localeCompare(b.generatedAt) || a.source.localeCompare(b.source));
  const dedup = new Map();
  for (const row of rows) dedup.set(`${row.generatedAt}|${row.source}`, row);
  return [...dedup.values()].slice(-limit);
}

export function compareStates(states) {
  const ordered = [...states].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt));
  const transitions = [];
  for (let i = 1; i < ordered.length; i++) if (ordered[i - 1].status !== ordered[i].status) transitions.push({ from: ordered[i - 1].status, to: ordered[i].status, at: ordered[i].generatedAt });
  const counts = new Map(); for (const state of ordered) for (const finding of state.missing || state.findings || []) counts.set(finding, (counts.get(finding) || 0) + 1);
  const recurringFindings = [...counts.entries()].filter(([, count]) => count > 1).map(([finding, count]) => ({ finding, count })).sort((a, b) => b.count - a.count || a.finding.localeCompare(b.finding));
  const first = ordered[0]?.status || 'READY'; const last = ordered.at(-1)?.status || first;
  const direction = STATUS_RANK[last] > STATUS_RANK[first] ? 'degrading' : STATUS_RANK[last] < STATUS_RANK[first] ? 'improving' : 'stable';
  return { transitions, recurringFindings, direction };
}
function lane(agent, states, now) {
  const normalized = states.map(state => ({ ...state, findings: [...new Set([...(state.findings || []), ...(state.missing || []), ...(state.blocked || [])])].sort() }));
  const comparison = compareStates(normalized);
  const latest = normalized.at(-1) || { status: 'MISSING', generatedAt: null, findings: [] };
  const nextVerb = latest.status === 'BLOCK' ? `repair blocked service evidence for ${agent.name}` : latest.status === 'REVIEW' ? `review recurring service findings for ${agent.name}` : comparison.direction === 'degrading' ? `inspect the latest service regression for ${agent.name}` : `rerun the local service verification for ${agent.name}`;
  return { ...agent, generatedAt: now.toISOString(), latestStatus: latest.status, latestAt: latest.generatedAt, direction: comparison.direction, transitions: comparison.transitions, recurringFindings: comparison.recurringFindings, states: normalized, nextVerb, localOnly: true };
}
export function validateHistory(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceHistory.v1') errors.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(lane.latestStatus)) errors.push(`bad status ${lane.tokenId}`);
    if (!['improving', 'stable', 'degrading'].includes(lane.direction)) errors.push(`bad direction ${lane.tokenId}`);
    for (const state of lane.states || []) if (!/^\d{4}-\d\d-\d\dT/.test(state.generatedAt)) errors.push(`bad timestamp ${lane.tokenId}`);
  }
  return errors;
}
export function buildHistory({ selected, histories, selector, out = DEFAULT_OUT, now = new Date() }) {
  const lanes = selected.map(agent => lane(agent, histories.get(agent.tokenId) || [], now));
  const packet = { schema: 'normies.serviceHistory.v1', generatedAt: now.toISOString(), selector, status: lanes.some(x => x.latestStatus === 'BLOCK') ? 'BLOCK' : lanes.some(x => x.latestStatus === 'MISSING' || x.direction === 'degrading' || x.latestStatus === 'REVIEW') ? 'REVIEW' : 'READY', summary: { lanes: lanes.length, improving: lanes.filter(x => x.direction === 'improving').length, stable: lanes.filter(x => x.direction === 'stable').length, degrading: lanes.filter(x => x.direction === 'degrading').length }, lanes, localOnly: true, boundary: 'Offline history analysis only. It reports evidence movement and does not authorize live service action.' };
  const errors = validateHistory(packet); if (errors.length) throw new Error(errors.join('; '));
  packet.outputDir = rel(writeHistory(packet, out));
  return packet;
}
function markdown(packet) { const out = ['# Normies service history', '', `Generated: ${packet.generatedAt}`, `Overall status: **${packet.status}**`, '', packet.boundary, '']; for (const l of packet.lanes) { out.push(`## ${l.name} (#${l.tokenId})`, '', `Latest: **${l.latestStatus}**`, `Direction: **${l.direction}**`, `Next verb: ${l.nextVerb}`, '', '| Time | Status | Findings | Source |', '|---|---|---|---|'); for (const s of l.states) out.push(`| ${s.generatedAt} | ${s.status} | ${s.findings.join('; ') || 'none'} | ${s.source} |`); out.push('', `Transitions: ${l.transitions.length}`, `Recurring findings: ${l.recurringFindings.map(x => `${x.finding} (${x.count})`).join(', ') || 'none'}`, ''); } return `${out.join('\n')}\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service history</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY,.improving{color:#8f8}.REVIEW,.stable{color:#fc6}.BLOCK,.degrading{color:#f88}</style><h1>Normies service history</h1><p>Overall: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.name)} (#${esc(l.tokenId)}) <span class="${l.direction}">${l.direction}</span></h2><p>Latest: <b class="${l.latestStatus}">${l.latestStatus}</b><br>${esc(l.nextVerb)}</p><table><tr><th>Time</th><th>Status</th><th>Findings</th><th>Source</th></tr>${l.states.map(s => `<tr><td>${esc(s.generatedAt)}</td><td class="${s.status}">${s.status}</td><td>${esc(s.findings.join(', ') || 'none')}</td><td>${esc(s.source)}</td></tr>`).join('')}</table>`).join('')}<p>Offline only. No live action authority.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','latestStatus','direction','generatedAt','status','findings','source'], ...packet.lanes.flatMap(l => l.states.map(s => [l.tokenId,l.name,l.latestStatus,l.direction,s.generatedAt,s.status,s.findings.join(';'),s.source]))]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function write(p, body, mode) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); }
function writeHistory(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'history.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'history.md'), markdown(packet)); write(path.join(dir, 'history.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'verify-history.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("history.json","utf8")); if(p.schema!=="normies.serviceHistory.v1"||!p.lanes.length||p.lanes.some(l=>!["improving","stable","degrading"].includes(l.direction))) process.exit(1); console.log("PASS",p.status,p.lanes.length,"lanes")\'\n', 0o755); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-history.mjs --token <id> | --tokens <id,id> | --recent <N> [--limit N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const selected = selectedAgents(opts); if (!selected.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const histories = new Map(selected.map(a => [a.tokenId, historyForToken(a.tokenId, opts.limit)])); const packet = buildHistory({ selected, histories, selector, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_HISTORY ${packet.status} lanes=${packet.summary.lanes} improving=${packet.summary.improving} stable=${packet.summary.stable} degrading=${packet.summary.degrading} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

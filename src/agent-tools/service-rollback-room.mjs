#!/usr/bin/env node
/**
 * Offline rollback rehearsal room for Normie services.
 *
 * Combines local release, incident, recovery, observability, continuity, and
 * ownership packets into a GO / HOLD rollback decision with checkpoints,
 * evidence, and local-only rerun commands. It never calls RPC/API, signs,
 * pays, transfers, deploys, posts, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-rollback-rooms');
const MAX_TOKEN = 9999;
const RANK = { GO: 0, HOLD: 1, BLOCK: 2, MISSING: 3 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|transfer funds|submit bankr|deploy now|tweet now|post now|buy now|sell now)/i;
const PACKETS = [
  ['service-release-rooms', 'release-room.json', 'release'],
  ['service-incident-drills', 'drill.json', 'incident'],
  ['service-recovery-rooms', 'recovery-room.json', 'recovery'],
  ['service-observability-rooms', 'observability-room.json', 'observability'],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuity'],
  ['service-operator-handoffs', 'operator-handoff.json', 'ownership'],
  ['service-change-requests', 'change-requests.json', 'change-control'],
  ['service-risk-registers', 'risk-register.json', 'risk'],
];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
function value(argv, i, flag) { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function token(v) { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); }
function positive(v, flag, max = 100) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, maxAgeDays: 14, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--max-age-days') o.maxAgeDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestJson(dir) { const f = list(dir).filter(x => x.endsWith('.json')).sort().at(-1); return f ? parseJson(path.join(dir, f)) : null; }
function census() { const snap = latestJson(path.join(DATA, 'census')); const rows = snap?.agents || snap?.tokens || snap?.results || []; return Array.isArray(rows) ? rows : []; }
function selectedAgents(opts) {
  const rows = census();
  const byId = id => { const row = rows.find(r => String(r.tokenId) === String(id)); return { tokenId: String(id), name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.registeredBy || row?.operator || 'unknown') }; };
  if (opts.token !== null) return [byId(opts.token)];
  if (opts.tokens) return opts.tokens.map(byId);
  return rows.slice(0, opts.recent).map(r => byId(r.tokenId));
}
function latestMatching(base, tokenId) {
  const dirs = list(base).filter(x => x.includes(`token-${tokenId}`) || x.includes('recent-') || x.split(/[^0-9]+/).includes(String(tokenId))).sort();
  return dirs.length ? path.join(base, dirs.at(-1)) : null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
export function collectPackets(tokenId, dataDir = DATA, now = new Date(), maxAgeDays = 14) {
  const cutoff = now.getTime() - maxAgeDays * 86400000;
  return PACKETS.map(([dirName, fileName, kind]) => {
    const dir = latestMatching(path.join(dataDir, dirName), tokenId); const file = dir ? path.join(dir, fileName) : null;
    if (!file || !exists(file)) return { kind, present: false, status: 'MISSING', unsafe: false, path: null, sha256: null, stale: true, bytes: 0 };
    const body = read(file); const data = parseJson(file); const stat = fs.statSync(file);
    return { kind, present: true, status: statusOf(data, body), unsafe: UNSAFE.test(body), path: rel(file), sha256: hash(body), bytes: Buffer.byteLength(body), modifiedAt: stat.mtime.toISOString(), stale: stat.mtimeMs < cutoff, summary: String(data?.headline || data?.summary || data?.title || kind).slice(0, 180) };
  });
}
function worst(values) { return values.reduce((a, s) => RANK[s] > RANK[a] ? s : a, 'GO'); }
const CONTROL_DEFS = [
  ['rollback-trigger', 'Rollback trigger', ['incident', 'risk']],
  ['restore-path', 'Restore path', ['recovery', 'release']],
  ['consumer-check', 'Consumer verification', ['observability', 'incident']],
  ['owner-route', 'Owner and escalation route', ['ownership', 'risk']],
  ['continuity', 'Continuity after rollback', ['continuity', 'release']],
  ['change-record', 'Change record', ['change-control', 'release']],
];
function controls(packets) {
  return CONTROL_DEFS.map(([id, label, kinds]) => {
    const evidence = packets.filter(p => kinds.includes(p.kind) && p.present);
    const status = !evidence.length ? 'MISSING' : evidence.some(p => p.unsafe || p.status === 'BLOCK') ? 'BLOCK' : evidence.some(p => p.stale || p.status === 'REVIEW') ? 'REVIEW' : 'READY';
    return { id, label, status, evidence: evidence.map(p => ({ kind: p.kind, path: p.path, sha256: p.sha256 })), reason: status === 'MISSING' ? 'No local packet covers this rollback control' : status === 'BLOCK' ? 'Evidence is blocked or contains unsafe action-shaped text' : status === 'REVIEW' ? 'Evidence is stale or requires review' : 'Local evidence is present and reviewable' };
  });
}
function safeCommands(id) { return [
  `node src/agent-tools/service-rollback-room.mjs --token ${id}`,
  `node src/agent-tools/service-launch-readiness.mjs --token ${id}`,
  `node src/agent-tools/service-consumer-simulator.mjs --token ${id} --scenario all`,
  `node src/agent-tools/service-observability-room.mjs --token ${id} --cadence daily --goal service`,
  `node src/agent-tools/evidence-locker.mjs --token ${id} --goal service`,
].filter(c => !UNSAFE.test(c)).map(command => ({ command, localOnly: true, requiresOperator: false })); }
export function planRollback({ agent, packets, now = new Date(), maxAgeDays = 14 }) {
  const gates = controls(packets); const blocked = gates.filter(g => g.status === 'BLOCK'); const missing = gates.filter(g => g.status === 'MISSING'); const review = gates.filter(g => g.status === 'REVIEW');
  const status = blocked.length ? 'BLOCK' : missing.length || review.length ? 'HOLD' : 'GO';
  const nextVerb = status === 'GO' ? `rehearse rollback checkpoints for ${agent.name} before operator approval` : blocked.length ? `remove blocked evidence before trusting rollback for ${agent.name}` : `fill or refresh ${[...missing, ...review][0].label.toLowerCase()} before rehearsing rollback`;
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, generatedAt: now.toISOString(), maxAgeDays, status, headline: `${agent.name} rollback rehearsal is ${status}`, nextVerb, gates, packets, blockedGates: blocked.map(g => g.id), missingGates: missing.map(g => g.id), reviewGates: review.map(g => g.id), checkpoints: [
    { id: 'freeze', label: 'Freeze', action: 'record the current release and stop new change work', evidence: gates.find(g => g.id === 'change-record')?.evidence || [] },
    { id: 'restore', label: 'Restore', action: 'select the last known-good local release evidence', evidence: gates.find(g => g.id === 'restore-path')?.evidence || [] },
    { id: 'verify', label: 'Verify', action: 'run consumer and observability checks against the restored plan', evidence: gates.filter(g => ['consumer-check', 'rollback-trigger'].includes(g.id)).flatMap(g => g.evidence) },
    { id: 'handoff', label: 'Handoff', action: 'record owner acknowledgement and continuity follow-up', evidence: gates.filter(g => ['owner-route', 'continuity'].includes(g.id)).flatMap(g => g.evidence) },
  ], safeCommands: safeCommands(agent.tokenId), boundary: 'Offline rehearsal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}
export function validatePacket(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceRollbackRoom.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['GO', 'HOLD', 'BLOCK'].includes(lane.status)) errors.push(`invalid status ${lane.tokenId}`);
    if (lane.gates?.some(g => !['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(g.status))) errors.push(`invalid gate ${lane.tokenId}`);
    if (lane.safeCommands?.some(c => UNSAFE.test(c.command))) errors.push(`unsafe command ${lane.tokenId}`);
    if (lane.packets?.some(p => p.present && !/^[a-f0-9]{64}$/.test(p.sha256))) errors.push(`bad evidence hash ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) { return `# Normies service rollback room\n\nGenerated: ${packet.generatedAt}\nOverall status: **${packet.status}**\n\nThis is an offline rollback rehearsal. It does not deploy, post, sign, pay, transfer, or broadcast.\n\n${packet.lanes.map(l => `## ${l.normieName} (#${l.tokenId})\n\nDecision: **${l.status}**\nNext verb: ${l.nextVerb}\n\n| Control | Status | Evidence |\n|---|---|---|\n${l.gates.map(g => `| ${g.label} | ${g.status} | ${g.evidence.map(e => e.path).join('<br>') || g.reason} |`).join('\n')}\n\n### Checkpoints\n\n${l.checkpoints.map(c => `- **${c.label}:** ${c.action} (${c.evidence.map(e => e.path).join(', ') || 'evidence required'})`).join('\n')}\n\n### Safe reruns\n\n${l.safeCommands.map(c => `- \`${c.command}\``).join('\n')}`).join('\n\n')}\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service rollback room</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.GO,.READY{color:#8f8}.HOLD,.REVIEW{color:#fc6}.BLOCK,.MISSING{color:#f88}</style><h1>Normies service rollback room</h1><p>Overall: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Control</th><th>Status</th><th>Evidence</th></tr>${l.gates.map(g => `<tr><td>${esc(g.label)}</td><td class="${g.status}">${g.status}</td><td>${esc(g.evidence.map(e => e.path).join(', ') || g.reason)}</td></tr>`).join('')}</table><h3>Checkpoints</h3><ol>${l.checkpoints.map(c => `<li><b>${esc(c.label)}</b>: ${esc(c.action)}</li>`).join('')}</ol>`).join('')}<p>Offline only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','status','control','controlStatus','evidence','reason'], ...packet.lanes.flatMap(l => l.gates.map(g => [l.tokenId,l.normieName,l.status,g.id,g.status,g.evidence.map(e => e.path).join(';'),g.reason]))]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeRoom(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'rollback-room.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'rollback-room.md'), markdown(packet)); write(path.join(dir, 'rollback-room.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-rollback-checklist.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only reruns. Review before execution.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands.map(c => c.command)))].join('\n')}\n`, 0o755); write(path.join(dir, 'verify-rollback-room.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e 'const p=JSON.parse(require("fs").readFileSync("rollback-room.json","utf8")); const ok=p.schema==="normies.serviceRollbackRoom.v1" && p.lanes.length>0 && p.lanes.every(l=>["GO","HOLD","BLOCK"].includes(l.status)&&l.checkpoints.length===4); if(!ok) process.exit(1); console.log("PASS",p.status,p.lanes.length,"lanes; rollback checkpoints explicit");'\n`, 0o755); write(path.join(dir, 'README.md'), '# Service rollback room\n\nRun `./verify-rollback-room.sh` to validate the packet. GO is a rehearsal result, not permission to deploy or restore a live service.\n'); return dir; }
export function buildRoom({ agents, selector, out = DEFAULT_OUT, maxAgeDays = 14, now = new Date() }) { const lanes = agents.map(agent => planRollback({ agent, packets: collectPackets(agent.tokenId, DATA, now, maxAgeDays), maxAgeDays, now })); const packet = { schema: 'normies.serviceRollbackRoom.v1', generatedAt: now.toISOString(), selector, status: worst(lanes.map(l => l.status)), summary: { lanes: lanes.length, go: lanes.filter(l => l.status === 'GO').length, hold: lanes.filter(l => l.status === 'HOLD').length, blocked: lanes.filter(l => l.status === 'BLOCK').length }, lanes, localOnly: true }; const errors = validatePacket(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); packet.outputDir = rel(writeRoom(packet, out)); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-rollback-room.mjs --token <id> | --tokens <id,id> | --recent <N> [--max-age-days N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const agents = selectedAgents(opts); if (!agents.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildRoom({ agents, selector, out: opts.out, maxAgeDays: opts.maxAgeDays }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_ROLLBACK_ROOM ${packet.status} lanes=${packet.summary.lanes} go=${packet.summary.go} hold=${packet.summary.hold} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

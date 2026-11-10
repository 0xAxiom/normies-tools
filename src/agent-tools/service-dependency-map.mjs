#!/usr/bin/env node
/**
 * Offline dependency and blast-radius map for Normie service packets.
 *
 * Scans generated local service evidence, derives packet dependencies and
 * control impact, and emits a reviewable graph before a service change.
 * It never calls RPC/API, signs, pays, transfers, deploys, posts, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-dependency-maps');
const MAX_TOKEN = 9999;
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|transfer funds|submit bankr|deploy now|tweet now|post now|buy now|sell now)/i;
const PACKET_DEFS = [
  ['service-playbooks', 'playbook.json', 'playbook', ['client', 'receipt', 'testbench']],
  ['service-receipt-studios', 'receipt-studio.json', 'receipt', ['client', 'observability', 'acceptance']],
  ['service-testbenches', 'testbench.json', 'testbench', ['client', 'risk', 'acceptance']],
  ['service-client-kits', 'client-kit.json', 'client', ['receipt', 'testbench', 'deploy']],
  ['service-deploy-plans', 'deploy-plan.json', 'deploy', ['client', 'observability', 'recovery']],
  ['service-incident-drills', 'drill.json', 'incident', ['deploy', 'recovery', 'risk']],
  ['service-recovery-rooms', 'recovery-room.json', 'recovery', ['incident', 'observability', 'continuity']],
  ['service-observability-rooms', 'observability-room.json', 'observability', ['deploy', 'client', 'incident']],
  ['service-slo-boards', 'slo-board.json', 'slo', ['observability', 'ownership']],
  ['service-operator-handoffs', 'operator-handoff.json', 'ownership', ['slo', 'acceptance', 'continuity']],
  ['service-pilot-rooms', 'pilot-room.json', 'pilot', ['testbench', 'acceptance', 'support']],
  ['service-risk-registers', 'risk-register.json', 'risk', ['incident', 'ownership', 'change-control']],
  ['service-acceptance-reviews', 'acceptance-review.json', 'acceptance', ['client', 'risk', 'ownership']],
  ['service-support-desks', 'support-desk.json', 'support', ['observability', 'recovery', 'risk']],
  ['service-change-requests', 'change-requests.json', 'change-control', ['support', 'risk', 'release']],
  ['service-release-rooms', 'release-room.json', 'release', ['change-control', 'acceptance', 'observability']],
  ['service-retrospective-rooms', 'retrospective.json', 'retrospective', ['release', 'support', 'risk']],
  ['service-experiment-roadmaps', 'experiment-roadmap.json', 'roadmap', ['retrospective', 'release', 'support']],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuity', ['roadmap', 'support', 'ownership']],
  ['service-maintenance-calendars', 'maintenance-calendar.json', 'maintenance', ['continuity', 'observability', 'risk']],
  ['service-renewal-rooms', 'renewal-room.json', 'renewal', ['maintenance', 'continuity', 'retrospective']],
  ['service-renewal-diffs', 'renewal-diff.json', 'renewal-diff', ['renewal', 'risk', 'change-control']],
  ['service-escalation-routers', 'escalation-router.json', 'escalation', ['support', 'risk', 'ownership']],
  ['service-command-palettes', 'command-palette.json', 'commands', ['support', 'change-control', 'acceptance']],
  ['service-audit-trails', 'audit-trail.json', 'audit', ['release', 'support', 'change-control']],
  ['service-consumer-simulations', 'consumer-simulation.json', 'consumer', ['client', 'receipt', 'risk']],
  ['service-rollback-rooms', 'rollback-room.json', 'rollback', ['release', 'incident', 'recovery', 'observability', 'continuity', 'ownership', 'change-control', 'risk']],
  ['service-launch-readiness', 'launch-readiness.json', 'launch', ['receipt', 'consumer', 'incident', 'observability', 'ownership', 'continuity', 'change-control']],
];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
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

function latestJson(dir) { const files = list(dir).filter(x => x.endsWith('.json')).sort(); const file = files.at(-1); return file ? parseJson(path.join(dir, file)) : null; }
function census() { const snap = latestJson(path.join(DATA, 'census')); const rows = snap?.agents || snap?.tokens || snap?.results || []; return Array.isArray(rows) ? rows : []; }
function selectedAgents(opts) {
  const rows = census();
  const byId = id => { const row = rows.find(r => String(r.tokenId) === String(id)); return { tokenId: String(id), name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.registeredBy || row?.operator || 'unknown') }; };
  if (opts.token !== null) return [byId(opts.token)];
  if (opts.tokens) return opts.tokens.map(byId);
  return rows.slice(0, opts.recent).map(r => byId(r.tokenId));
}
function packetDir(base, tokenId) {
  const dirs = list(base).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(String(tokenId))).sort();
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
  return PACKET_DEFS.map(([dirName, fileName, kind, dependsOn]) => {
    const dir = packetDir(path.join(dataDir, dirName), tokenId); const file = dir ? path.join(dir, fileName) : null;
    if (!file || !exists(file)) return { kind, present: false, status: 'MISSING', unsafe: false, stale: true, path: null, sha256: null, bytes: 0, dependsOn };
    const body = read(file); const data = parseJson(file); const stat = fs.statSync(file);
    return { kind, present: true, status: statusOf(data, body), unsafe: UNSAFE.test(body), stale: stat.mtimeMs < cutoff, path: rel(file), sha256: hash(body), bytes: Buffer.byteLength(body), modifiedAt: stat.mtime.toISOString(), summary: String(data?.headline || data?.summary || data?.title || kind).slice(0, 180), dependsOn };
  });
}
function worst(values) { return values.reduce((a, s) => STATUS_RANK[s] > STATUS_RANK[a] ? s : a, 'READY'); }
export function dependencyEdges(packets) {
  const present = new Set(packets.filter(p => p.present).map(p => p.kind));
  return packets.filter(p => p.present).flatMap(p => p.dependsOn.filter(dep => present.has(dep)).map(dep => ({ from: dep, to: p.kind, relation: 'supports' })));
}
export function impactControls(packets) {
  const map = [
    ['consumer-contract', ['playbook', 'receipt', 'client', 'consumer']],
    ['failure-path', ['incident', 'recovery', 'rollback', 'risk']],
    ['observability', ['observability', 'slo', 'audit']],
    ['ownership', ['ownership', 'support', 'escalation']],
    ['continuity', ['continuity', 'maintenance', 'renewal']],
    ['change-control', ['change-control', 'release', 'retrospective']],
  ];
  return map.map(([id, kinds]) => {
    const evidence = packets.filter(p => kinds.includes(p.kind) && p.present);
    const status = !evidence.length ? 'MISSING' : evidence.some(p => p.unsafe || p.status === 'BLOCK') ? 'BLOCK' : evidence.some(p => p.stale || p.status === 'REVIEW') ? 'REVIEW' : 'READY';
    return { id, status, evidence: evidence.map(p => ({ kind: p.kind, path: p.path, sha256: p.sha256 })), reason: status === 'MISSING' ? 'No local packet covers this control' : status === 'BLOCK' ? 'A dependency is blocked or contains unsafe action-shaped text' : status === 'REVIEW' ? 'A dependency is stale or requires review' : 'Local evidence is present and reviewable' };
  });
}
export function buildMap({ agent, packets, selector, now = new Date(), maxAgeDays = 14 }) {
  const controls = impactControls(packets); const edges = dependencyEdges(packets);
  const blocked = controls.filter(c => c.status === 'BLOCK'); const missing = controls.filter(c => c.status === 'MISSING'); const review = controls.filter(c => c.status === 'REVIEW');
  const status = blocked.length ? 'BLOCK' : missing.length || review.length ? 'REVIEW' : 'READY';
  const nextVerb = status === 'READY' ? `review the dependency graph before changing ${agent.name}` : blocked.length ? `remove blocked dependencies before changing ${agent.name}` : `fill or refresh ${[...missing, ...review][0].id} evidence before changing ${agent.name}`;
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, selector, generatedAt: now.toISOString(), maxAgeDays, status, headline: `${agent.name} service dependency map is ${status}`, nextVerb, nodes: packets.map(p => ({ id: p.kind, present: p.present, status: p.status, stale: p.stale, unsafe: p.unsafe, path: p.path, sha256: p.sha256 })), edges, controls, blastRadius: controls.filter(c => c.status !== 'READY').map(c => c.id), boundary: 'Offline analysis only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}
export function validateMap(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceDependencyMap.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status ${lane.tokenId}`);
    if (!Array.isArray(lane.nodes) || !Array.isArray(lane.edges) || !Array.isArray(lane.controls)) errors.push(`graph fields missing ${lane.tokenId}`);
    if (lane.nodes.some(n => n.present && !/^[a-f0-9]{64}$/.test(n.sha256))) errors.push(`bad node hash ${lane.tokenId}`);
    if (lane.edges.some(e => !lane.nodes.some(n => n.id === e.from) || !lane.nodes.some(n => n.id === e.to))) errors.push(`dangling edge ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) { return `# Normies service dependency map\n\nGenerated: ${packet.generatedAt}\nOverall status: **${packet.status}**\n\nThis is offline analysis. It does not deploy, post, sign, pay, transfer, or broadcast.\n\n${packet.lanes.map(l => `## ${l.normieName} (#${l.tokenId})\n\nDecision: **${l.status}**\nNext verb: ${l.nextVerb}\n\n### Dependency graph\n\n| Dependency | Consumer | Relation |\n|---|---|---|\n${l.edges.map(e => `| ${e.from} | ${e.to} | ${e.relation} |`).join('\n') || '| none | none | no local edge |'}\n\n### Blast radius\n\n${l.controls.map(c => `- **${c.id}: ${c.status}**: ${c.reason}`).join('\n')}\n\n### Evidence nodes\n\n${l.nodes.map(n => `- **${n.id}**: ${n.present ? n.status : 'MISSING'}${n.stale ? ' (stale)' : ''}${n.unsafe ? ' (unsafe)' : ''} ${n.path || ''}`).join('\n')}`).join('\n\n')}\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service dependency map</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK,.MISSING{color:#f88}</style><h1>Normies service dependency map</h1><p>Overall: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Dependency</th><th>Consumer</th><th>Relation</th></tr>${l.edges.map(e => `<tr><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td>${esc(e.relation)}</td></tr>`).join('') || '<tr><td colspan="3">No local dependency edges</td></tr>'}</table><h3>Blast radius</h3><ul>${l.controls.map(c => `<li><b class="${c.status}">${esc(c.id)}: ${esc(c.status)}</b> ${esc(c.reason)}</li>`).join('')}</ul>`).join('')}<p>Offline only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','status','control','controlStatus','dependency','consumer','evidence']]; for (const lane of packet.lanes) { for (const c of lane.controls) rows.push([lane.tokenId,lane.normieName,lane.status,c.id,c.status,'','',c.evidence.map(e => e.path).join(';')]); for (const e of lane.edges) rows.push([lane.tokenId,lane.normieName,lane.status,'','',''+e.from,e.to,e.relation]); } return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeMap(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'dependency-map.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'dependency-map.md'), markdown(packet)); write(path.join(dir, 'dependency-map.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'verify-dependency-map.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e 'const p=JSON.parse(require("fs").readFileSync("dependency-map.json","utf8")); const ok=p.schema==="normies.serviceDependencyMap.v1" && p.lanes.length>0 && p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status)&&Array.isArray(l.edges)); if(!ok) process.exit(1); console.log("PASS",p.status,p.lanes.length,"lanes; dependency graph explicit");'\n`, 0o755); write(path.join(dir, 'README.md'), '# Service dependency map\n\nRun `./verify-dependency-map.sh` to validate the packet. READY is an analysis result, not permission to change a live service.\n'); return dir; }
export function buildPacket({ agents, selector, out = DEFAULT_OUT, maxAgeDays = 14, now = new Date() }) { const lanes = agents.map(agent => buildMap({ agent, selector, packets: collectPackets(agent.tokenId, DATA, now, maxAgeDays), maxAgeDays, now })); const packet = { schema: 'normies.serviceDependencyMap.v1', generatedAt: now.toISOString(), selector, status: worst(lanes.map(l => l.status)), summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length }, lanes, localOnly: true }; const errors = validateMap(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); packet.outputDir = rel(writeMap(packet, out)); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-dependency-map.mjs --token <id> | --tokens <id,id> | --recent <N> [--max-age-days N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const agents = selectedAgents(opts); if (!agents.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildPacket({ agents, selector, out: opts.out, maxAgeDays: opts.maxAgeDays }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_DEPENDENCY_MAP ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

#!/usr/bin/env node
/**
 * service-change-impact.mjs
 *
 * Offline change-impact planner for Normie services. It reads the latest local
 * service packets, maps a proposed change to affected controls, and emits an
 * owner-readable impact matrix plus a safe pre-change checklist. It never calls
 * RPC/API, signs, pays, deploys, posts, transfers, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-change-impact.mjs --token 7593 --change receipt
 *   node src/agent-tools/service-change-impact.mjs --recent 3 --change all --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-change-impacts');
const MAX_TOKEN = 9999;
const CHANGES = new Set(['receipt', 'client', 'observability', 'release', 'handoff', 'all']);
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const PACKETS = [
  ['service-testbenches', 'service-testbench.json', 'testbench', 'consumer'],
  ['service-receipt-studios', 'receipt-studio.json', 'receiptStudio', 'receipt'],
  ['service-client-kits', 'client-kit.json', 'clientKit', 'client'],
  ['service-deploy-plans', 'deploy-plan.json', 'deployPlan', 'release'],
  ['service-incident-drills', 'drill.json', 'incidentDrill', 'release'],
  ['service-recovery-rooms', 'recovery-room.json', 'recoveryRoom', 'release'],
  ['service-observability-rooms', 'observability-room.json', 'observability', 'observability'],
  ['service-slo-boards', 'slo-board.json', 'sloBoard', 'observability'],
  ['service-operator-handoffs', 'operator-handoff.json', 'operatorHandoff', 'handoff'],
  ['service-risk-registers', 'risk-register.json', 'riskRegister', 'handoff'],
  ['service-support-desks', 'support-desk.json', 'supportDesk', 'handoff'],
  ['service-change-requests', 'change-requests.json', 'changeRequests', 'release'],
  ['service-release-rooms', 'release-room.json', 'releaseRoom', 'release'],
  ['service-retrospective-rooms', 'retrospective-room.json', 'retrospective', 'release'],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuityBrief', 'release'],
  ['service-maintenance-calendars', 'maintenance-calendar.json', 'maintenanceCalendar', 'release'],
  ['service-renewal-rooms', 'renewal-room.json', 'renewalRoom', 'release'],
  ['service-escalation-routers', 'service-escalation-router.json', 'escalationRouter', 'handoff'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|transfer funds|submit bankr|deploy now|tweet now|post now|buy now|sell now)/i;
const CHANGE_CONTROLS = {
  receipt: ['consumer-contract', 'failure-path', 'observability'],
  client: ['consumer-contract', 'failure-path', 'ownership'],
  observability: ['observability', 'continuity', 'failure-path'],
  release: ['change-control', 'failure-path', 'observability', 'continuity'],
  handoff: ['ownership', 'consumer-contract', 'continuity'],
};
const CONTROL_DEFS = [
  ['consumer-contract', 'Consumer contract', ['receiptStudio', 'clientKit', 'testbench']],
  ['failure-path', 'Failure path', ['incidentDrill', 'recoveryRoom', 'supportDesk']],
  ['observability', 'Observability', ['observability', 'sloBoard']],
  ['ownership', 'Ownership and escalation', ['operatorHandoff', 'riskRegister', 'escalationRouter']],
  ['continuity', 'Continuity', ['continuityBrief', 'maintenanceCalendar', 'renewalRoom']],
  ['change-control', 'Change control', ['changeRequests', 'releaseRoom', 'retrospective']],
];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
function value(argv, i, flag) { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function token(v) { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); }
function positive(v, flag, max = 100) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, change: 'all', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--change') { o.change = value(argv, ++i, a).toLowerCase(); if (!CHANGES.has(o.change)) throw new Error(`--change must be one of: ${[...CHANGES].join(', ')}`); }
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
  const dirs = list(base).filter(x => x.includes(`token-${tokenId}`) || (x.includes('tokens-') && x.split(/[^0-9]+/).includes(String(tokenId))) || x.includes('recent-')).sort();
  return dirs.length ? path.join(base, dirs.at(-1)) : null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.overallStatus || data?.decision || data?.route || data?.lanes?.[0]?.status || '').toUpperCase();
  if (raw.includes('BLOCK') || raw.includes('REFUSE') || raw.includes('HOLD') || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (raw.includes('REVIEW') || raw.includes('REPAIR') || raw.includes('ESCALATE') || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
export function collectServicePackets(tokenId, dataDir = DATA) {
  const packets = [];
  for (const [dirName, fileName, kind, domain] of PACKETS) {
    const dir = latestMatching(path.join(dataDir, dirName), tokenId);
    const file = dir ? path.join(dir, fileName) : null;
    if (!file || !exists(file)) { packets.push({ kind, domain, present: false, path: null, status: 'MISSING', unsafe: false, sha256: null, bytes: 0 }); continue; }
    const body = read(file); const data = parseJson(file); const stat = fs.statSync(file);
    packets.push({ kind, domain, present: true, path: rel(file), status: statusOf(data, body), unsafe: UNSAFE.test(body), sha256: hash(body), bytes: Buffer.byteLength(body), modifiedAt: stat.mtime.toISOString(), summary: String(data?.headline || data?.summary || data?.title || kind).slice(0, 180) });
  }
  return packets;
}
function worst(values) { return values.reduce((a, s) => (STATUS_RANK[s] > STATUS_RANK[a] ? s : a), 'READY'); }
function controlsFor(packets) {
  return CONTROL_DEFS.map(([id, label, kinds]) => {
    const evidence = packets.filter(p => kinds.includes(p.kind));
    const usable = evidence.filter(p => p.present);
    const status = !usable.length ? 'MISSING' : usable.some(p => p.unsafe || p.status === 'BLOCK') ? 'BLOCK' : usable.some(p => p.status === 'REVIEW') ? 'REVIEW' : 'READY';
    return { id, label, status, evidence: usable.map(p => ({ kind: p.kind, path: p.path, sha256: p.sha256 })), evidenceCount: usable.length, reason: status === 'MISSING' ? 'No local packet covers this control' : status === 'BLOCK' ? 'A packet is blocked or unsafe' : status === 'REVIEW' ? 'A packet needs review' : 'Local evidence is present' };
  });
}
function safeCommands(tokenId, change, affected, controls) {
  const commands = [
    `node src/agent-tools/service-change-impact.mjs --token ${tokenId} --change ${change}`,
    `node src/agent-tools/service-compliance-room.mjs --token ${tokenId}`,
  ];
  for (const c of affected) {
    if (c === 'consumer-contract') commands.push(`node src/agent-tools/service-consumer-simulator.mjs --token ${tokenId} --scenario all`);
    if (c === 'failure-path') commands.push(`node src/agent-tools/service-incident-drill.mjs --token ${tokenId} --mode rehearsal`);
    if (c === 'observability') commands.push(`node src/agent-tools/service-observability-room.mjs --token ${tokenId} --cadence daily --goal service`);
    if (c === 'ownership') commands.push(`node src/agent-tools/service-escalation-router.mjs --token ${tokenId} --severity degraded --audience operator --mode service`);
    if (c === 'continuity') commands.push(`node src/agent-tools/service-continuity-brief.mjs --token ${tokenId} --cadence daily`);
    if (c === 'change-control') commands.push(`node src/agent-tools/service-release-room.mjs --token ${tokenId} --train beta --audience builders`);
  }
  commands.push(`node src/agent-tools/evidence-locker.mjs --token ${tokenId} --goal service`);
  return [...new Set(commands)].filter(c => !UNSAFE.test(c)).map(command => ({ command, localOnly: true, beforeLiveAction: true, controls: controls.filter(c => affected.includes(c.id)).map(c => c.id) }));
}
export function planImpact({ agent, packets, change = 'all', now = new Date() }) {
  const controls = controlsFor(packets);
  const affected = change === 'all' ? controls.map(c => c.id) : CHANGE_CONTROLS[change];
  const impacted = controls.filter(c => affected.includes(c.id));
  const blockers = impacted.filter(c => c.status === 'BLOCK');
  const missing = impacted.filter(c => c.status === 'MISSING');
  const reviews = impacted.filter(c => c.status === 'REVIEW');
  const status = blockers.length ? 'BLOCK' : missing.length || reviews.length ? 'REVIEW' : 'READY';
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, generatedAt: now.toISOString(), change, status, headline: `${agent.name} change impact is ${status}`, newVerb: `owners and builders can assess ${change} changes before they alter a Normie service`, affectedControls: affected, controls, blockers: blockers.map(c => c.id), missingControls: missing.map(c => c.id), reviewControls: reviews.map(c => c.id), packets, safeCommands: safeCommands(agent.tokenId, change, affected, controls), boundary: 'Offline planning only. No network calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}
export function validateImpact(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceChangeImpact.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!lane.tokenId || !CHANGES.has(lane.change)) errors.push(`invalid lane selector for ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.affectedControls) || !lane.affectedControls.length) errors.push(`affected controls required for ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(c => UNSAFE.test(c.command || ''))) errors.push(`unsafe command for ${lane.tokenId}`);
    if ((lane.packets || []).some(p => p.unsafe)) errors.push(`unsafe packet for ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) { return `# Normies service change impact\n\nGenerated: ${packet.generatedAt}\nOverall status: **${packet.status}**\nChange: **${packet.change}**\n\n${packet.lanes.map(l => `## ${l.normieName} (#${l.tokenId})\n\n**New verb:** ${l.newVerb}\n\n| Control | Status | Evidence |\n|---|---|---|\n${l.controls.filter(c => l.affectedControls.includes(c.id)).map(c => `| ${c.label} | ${c.status} | ${c.evidence.map(e => e.path).join('<br>') || c.reason} |`).join('\n')}\n\n### Safe pre-change checklist\n\n${l.safeCommands.map(c => `- [ ] \`${c.command}\` (${c.controls.join(', ') || 'recheck'})`).join('\n')}`).join('\n\n')}\n\nOffline only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service change impact</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}code{color:#9cf}</style><h1>Normies service change impact</h1><p>Overall: <b class="${packet.status}">${esc(packet.status)}</b> | Change: ${esc(packet.change)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} <span class="${l.status}">${l.status}</span></h2><p>${esc(l.newVerb)}</p><table><tr><th>Control</th><th>Status</th><th>Evidence</th></tr>${l.controls.filter(c => l.affectedControls.includes(c.id)).map(c => `<tr><td>${esc(c.label)}</td><td class="${c.status}">${c.status}</td><td>${esc(c.evidence.map(e => e.path).join(', ') || c.reason)}</td></tr>`).join('')}</table><h3>Safe pre-change checklist</h3><ol>${l.safeCommands.map(c => `<li><code>${esc(c.command)}</code></li>`).join('')}</ol>`).join('')}`; }
function csvText(packet) { const rows = [['tokenId','name','change','control','status','evidence','reason']]; for (const l of packet.lanes) for (const c of l.controls.filter(c => l.affectedControls.includes(c.id))) rows.push([l.tokenId,l.normieName,l.change,c.id,c.status,c.evidence.map(e => e.path).join(';'),c.reason]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeImpact(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'change-impact.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'change-impact.md'), markdown(packet)); write(path.join(dir, 'change-impact.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); const commands = packet.lanes.flatMap(l => l.safeCommands.map(c => c.command)); write(path.join(dir, 'safe-change-checklist.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n${[...new Set(commands)].join('\n')}\n`, 0o755); write(path.join(dir, 'verify-change-impact.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e 'const p=JSON.parse(require("fs").readFileSync("change-impact.json","utf8")); const ok=p.schema==="normies.serviceChangeImpact.v1" && Array.isArray(p.lanes) && p.lanes.every(l=>l.affectedControls.length && l.safeCommands.every(c=>c.localOnly===true)); if(!ok) process.exit(1); console.log("PASS", p.selector, p.status, p.lanes.length, "lanes; impact controls remain explicit");'\n`, 0o755); write(path.join(dir, 'README.md'), '# Service change impact\n\nRun `./verify-change-impact.sh` to validate the generated packet. Review the Markdown or HTML matrix before making any live change.\n'); return dir; }
export function buildImpact({ agents, selector, change = 'all', out = DEFAULT_OUT, now = new Date() }) { const lanes = agents.map(agent => planImpact({ agent, packets: collectServicePackets(agent.tokenId), change, now })); const packet = { schema: 'normies.serviceChangeImpact.v1', generatedAt: now.toISOString(), selector, change, status: worst(lanes.map(l => l.status)), lanes }; const errors = validateImpact(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); packet.outputDir = rel(writeImpact(packet, out)); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-change-impact.mjs --token <id> | --tokens <id,id> | --recent <N> [--change receipt|client|observability|release|handoff|all] [--out DIR] [--json]'); }
if (import.meta.url === `file://${process.argv[1]}`) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const agents = selectedAgents(opts); if (!agents.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildImpact({ agents, selector, change: opts.change, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `CHANGE_IMPACT ${packet.status} lanes=${packet.lanes.length} change=${packet.change} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); } }

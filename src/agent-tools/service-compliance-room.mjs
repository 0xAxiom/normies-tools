#!/usr/bin/env node
/**
 * service-compliance-room.mjs
 *
 * Offline compliance room for Normie service packets. It turns existing local
 * service receipts into explicit control checks, evidence links, owner actions,
 * and a rerunnable verifier. This tool never calls RPC/API, signs, pays,
 * deploys, posts, transfers, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-compliance-room.mjs --token 7593
 *   node src/agent-tools/service-compliance-room.mjs --recent 3 --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-compliance-rooms');
const MAX_TOKEN = 9999;
const STATUS_RANK = { PASS: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const CONTROL_SET = [
  ['identity', 'Identity context is present', ['testbench', 'receiptStudio']],
  ['consumer-contract', 'A consumer receipt contract exists', ['receiptStudio', 'clientKit']],
  ['failure-path', 'Failure and recovery evidence exists', ['incidentDrill', 'recoveryRoom', 'supportDesk']],
  ['observability', 'Operational signals and thresholds exist', ['observability', 'sloBoard']],
  ['ownership', 'An accountable owner and escalation route exist', ['operatorHandoff', 'riskRegister', 'escalationRouter']],
  ['continuity', 'The service has continuity and upkeep evidence', ['continuityBrief', 'maintenanceCalendar', 'renewalRoom']],
  ['change-control', 'Release and change evidence is available', ['changeRequests', 'releaseRoom', 'retrospective']],
];
const PACKETS = [
  ['service-testbenches', 'service-testbench.json', 'testbench'], ['service-receipt-studios', 'receipt-studio.json', 'receiptStudio'],
  ['service-client-kits', 'client-kit.json', 'clientKit'], ['service-incident-drills', 'drill.json', 'incidentDrill'],
  ['service-recovery-rooms', 'recovery-room.json', 'recoveryRoom'], ['service-observability-rooms', 'observability-room.json', 'observability'],
  ['service-slo-boards', 'slo-board.json', 'sloBoard'], ['service-operator-handoffs', 'operator-handoff.json', 'operatorHandoff'],
  ['service-risk-registers', 'risk-register.json', 'riskRegister'], ['service-support-desks', 'support-desk.json', 'supportDesk'],
  ['service-change-requests', 'change-requests.json', 'changeRequests'], ['service-release-rooms', 'release-room.json', 'releaseRoom'],
  ['service-retrospective-rooms', 'retrospective-room.json', 'retrospective'], ['service-continuity-briefs', 'continuity-brief.json', 'continuityBrief'],
  ['service-maintenance-calendars', 'maintenance-calendar.json', 'maintenanceCalendar'], ['service-renewal-rooms', 'renewal-room.json', 'renewalRoom'],
  ['service-escalation-routers', 'escalation-routers.json', 'escalationRouter'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|transfer funds|submit bankr|deploy now|tweet now|post now|buy now|sell now)/i;

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const files = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
function value(argv, i, flag) { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function token(v) { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); }
function positive(v, flag, max = 250) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, out: DEFAULT_OUT, sinceDays: 180, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--since-days') o.sinceDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

export function collectPackets({ tokenId, dataDir = DATA, sinceDays = 180 }) {
  const cutoff = Date.now() - sinceDays * 86400000;
  const found = [];
  for (const [dirName, preferred, kind] of PACKETS) {
    const base = path.join(dataDir, dirName);
    for (const child of files(base)) {
      if (!child.includes(`token-${tokenId}`) && !(child.includes('tokens-') && child.split(/[^0-9]+/).includes(String(tokenId))) && !child.includes('recent-')) continue;
      const dir = path.join(base, child);
      const candidate = path.join(dir, preferred);
      const file = exists(candidate) ? candidate : files(dir).filter(x => x.endsWith('.json')).sort().at(-1) && path.join(dir, files(dir).filter(x => x.endsWith('.json')).sort().at(-1));
      if (!file || !exists(file)) continue;
      const st = fs.statSync(file); if (st.mtimeMs < cutoff) continue;
      const body = read(file); const data = json(file);
      const rawStatus = String(data?.status || data?.overallStatus || data?.decision || data?.route || '');
      const status = /BLOCK|REFUSE|HOLD/i.test(rawStatus) || /\bBLOCK\b/i.test(body) ? 'BLOCK' : /REVIEW|REPAIR|ESCALATE/i.test(rawStatus) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body) ? 'REVIEW' : 'PASS';
      found.push({ kind, path: rel(file), modifiedAt: st.mtime.toISOString(), bytes: st.size, sha256: sha(body), status, unsafe: UNSAFE.test(body), summary: String(data?.headline || data?.summary || data?.title || kind).slice(0, 180) });
    }
  }
  return found.sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt));
}

function latestCensus() {
  const dir = path.join(DATA, 'census'); const f = files(dir).filter(x => x.endsWith('.json')).sort().at(-1);
  const rows = f ? json(path.join(dir, f)) : null; return rows?.agents || rows?.tokens || rows?.results || [];
}
function agentFor(id) { const row = latestCensus().find(x => String(x.tokenId) === String(id)); return { tokenId: String(id), name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.registeredBy || row?.operator || 'unknown'), agentId: String(row?.agentId || 'unknown') }; }
function controlStatus(evidence, required) { const usable = evidence.filter(e => required.includes(e.kind)); if (!usable.length) return { status: 'MISSING', evidence: [], reason: 'No receipt in this control family' }; if (usable.some(e => e.unsafe || e.status === 'BLOCK')) return { status: 'BLOCK', evidence: usable.map(e => e.path), reason: 'Receipt is blocked or contains unsafe action language' }; if (usable.some(e => e.status === 'REVIEW')) return { status: 'REVIEW', evidence: usable.map(e => e.path), reason: 'Receipt needs operator review' }; return { status: 'PASS', evidence: usable.map(e => e.path), reason: 'Receipt evidence is locally present and safe' }; }
function worst(rows) { return rows.reduce((a, x) => (STATUS_RANK[x.status] > STATUS_RANK[a] ? x.status : a), 'PASS'); }

export function buildComplianceLane({ agent, packets, sinceDays, now = new Date() }) {
  const controls = CONTROL_SET.map(([id, label, required]) => ({ id, label, ...controlStatus(packets, required), requiredKinds: required }));
  const status = worst(controls);
  const missing = controls.filter(x => x.status === 'MISSING');
  const blocked = controls.filter(x => x.status === 'BLOCK');
  const safeCommands = [
    `node src/agent-tools/service-compliance-room.mjs --token ${agent.tokenId} --since-days ${sinceDays}`,
    ...missing.slice(0, 4).map(x => `node src/agent-tools/${x.id === 'consumer-contract' ? 'service-receipt-studio' : x.id === 'observability' ? 'service-observability-room' : 'service-operator-handoff'}.mjs --token ${agent.tokenId}`),
    `node src/agent-tools/service-audit-trail.mjs --token ${agent.tokenId} --since-days ${sinceDays}`,
  ].filter(x => !UNSAFE.test(x));
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, agentId: agent.agentId, operator: agent.operator, generatedAt: now.toISOString(), sinceDays, status, headline: `${agent.name} service compliance is ${status}`, newVerb: `owners and builders can prove ${agent.name} service controls before trusting a release or handoff`, controls, packetCount: packets.length, packets, missingControls: missing.map(x => x.id), blockedControls: blocked.map(x => x.id), safeCommands, localOnly: true };
}

export function validateCompliance(packet) {
  const problems = [];
  if (packet?.schema !== 'normies.serviceComplianceRoom.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['PASS','REVIEW','BLOCK','MISSING'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb || !Array.isArray(lane.controls)) problems.push(`missing consumer contract for ${lane.tokenId}`);
    for (const c of lane.controls || []) if (!['PASS','REVIEW','BLOCK','MISSING'].includes(c.status)) problems.push(`bad control ${c.id}`);
    for (const p of lane.packets || []) { if (!p.path || !/^[a-f0-9]{64}$/.test(p.sha256)) problems.push(`bad packet hash for ${lane.tokenId}`); if (p.unsafe) problems.push(`unsafe packet for ${lane.tokenId}: ${p.path}`); }
    for (const cmd of lane.safeCommands || []) if (UNSAFE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return problems;
}

function markdown(packet) {
  return `# Normies service compliance room\n\nGenerated: ${packet.generatedAt}\nStatus: **${packet.status}**\nSelector: ${packet.selector}\n\n${packet.lanes.map(l => `## ${l.normieName} (${l.status})\n\n**New verb:** ${l.newVerb}\n\n| Control | Status | Evidence |\n|---|---|---|\n${l.controls.map(c => `| ${c.label} | ${c.status} | ${c.evidence.join('<br>') || c.reason} |`).join('\n')}\n\n### Safe next commands\n\n${l.safeCommands.map(c => `- \`${c}\``).join('\n')}`).join('\n\n')}\n\nLocal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies compliance room</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.REVIEW{color:#fc6}.BLOCK,.MISSING{color:#f88}code{color:#9cf}</style><h1>Normies service compliance room</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | Generated ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} <span class="${l.status}">${l.status}</span></h2><p>${esc(l.newVerb)}</p><table><tr><th>Control</th><th>Status</th><th>Evidence</th></tr>${l.controls.map(c => `<tr><td>${esc(c.label)}</td><td class="${c.status}">${c.status}</td><td>${esc(c.evidence.join(', ') || c.reason)}</td></tr>`).join('')}</table>`).join('')}`; }
function csvText(packet) { const rows = [['tokenId','name','control','status','evidence','reason']]; for (const l of packet.lanes) for (const c of l.controls) rows.push([l.tokenId,l.normieName,c.id,c.status,c.evidence.join(';'),c.reason]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }

export function writeComplianceRoom(packet, outRoot) {
  const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'compliance-room.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'compliance-room.md'), markdown(packet));
  write(path.join(dir, 'compliance-room.csv'), csvText(packet));
  write(path.join(dir, 'index.html'), html(packet));
  const commands = packet.lanes.flatMap(l => l.safeCommands).join('\n') + '\n';
  write(path.join(dir, 'safe-compliance-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../.."\n${commands}`, 0o755);
  const verifier = `#!/bin/sh\nset -eu\nnode -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("compliance-room.json","utf8")); const ok=p.schema === "normies.serviceComplianceRoom.v1" && Array.isArray(p.lanes) && p.lanes.every(l=>Array.isArray(l.controls) && l.controls.every(c=>["PASS","REVIEW","BLOCK","MISSING"].includes(c.status))); if(!ok) { console.error("FAIL malformed compliance packet"); process.exit(1); } console.log("PASS", p.selector, p.status, p.lanes.length, "lanes; blocked controls remain explicit evidence");'\n`;
  write(path.join(dir, 'verify-compliance-room.sh'), verifier, 0o755);
  write(path.join(dir, 'README.md'), '# Compliance room\n\nRun ./verify-compliance-room.sh from this directory. The packet is local-only and hashes its input receipts.\n');
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-compliance-room.mjs --token <id> | --tokens <id,id> | --recent <N> [--since-days N] [--out DIR] [--json]'); }
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); }
    const ids = opts.token ? [opts.token] : opts.tokens || latestCensus().slice(0, opts.recent).map(x => String(x.tokenId));
    if (!ids.length) throw new Error('No token ids found in census');
    const lanes = ids.map(id => buildComplianceLane({ agent: agentFor(id), packets: collectPackets({ tokenId: id, sinceDays: opts.sinceDays }), sinceDays: opts.sinceDays }));
    const packet = { schema: 'normies.serviceComplianceRoom.v1', generatedAt: new Date().toISOString(), selector: opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`, sinceDays: opts.sinceDays, status: worst(lanes), lanes };
    const problems = validateCompliance(packet); if (problems.length) throw new Error(`Validation failed: ${problems.join('; ')}`);
    const dir = writeComplianceRoom(packet, opts.out); if (opts.json) console.log(JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2)); else console.log(`COMPLIANCE_ROOM ${packet.status} lanes=${lanes.length} packets=${lanes.reduce((n,l)=>n+l.packetCount,0)} output=${rel(dir)}`);
  } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); }
}

#!/usr/bin/env node
/**
 * Offline service intake packet for Normie service evidence.
 *
 * Turns a local service evidence tree into a reviewer-ready intake room:
 * inventory, lifecycle coverage, evidence requests, intake questions, safe
 * reruns, and a fail-closed READY/REVIEW/BLOCK decision. No RPC, API calls,
 * signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-intakes');
const STATUS_RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const PACKETS = [
  ['service-playbooks', 'playbook.json', 'foundation', 'Service playbook'],
  ['service-receipt-studios', 'receipt-studio.json', 'consumer', 'Receipt contract'],
  ['service-client-kits', 'client-kit.json', 'consumer', 'Client kit'],
  ['service-testbenches', 'testbench.json', 'consumer', 'Testbench'],
  ['service-consumer-simulations', 'consumer-simulation.json', 'consumer', 'Consumer simulation'],
  ['service-observability-rooms', 'observability-room.json', 'operations', 'Observability'],
  ['service-slo-boards', 'slo-board.json', 'operations', 'SLO board'],
  ['service-incident-drills', 'drill.json', 'failure', 'Incident drill'],
  ['service-recovery-rooms', 'recovery-room.json', 'failure', 'Recovery room'],
  ['service-rollback-rooms', 'rollback-room.json', 'failure', 'Rollback room'],
  ['service-risk-registers', 'risk-register.json', 'governance', 'Risk register'],
  ['service-operator-handoffs', 'operator-handoff.json', 'governance', 'Operator handoff'],
  ['service-acceptance-reviews', 'acceptance-review.json', 'governance', 'Acceptance review'],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuity', 'Continuity brief'],
  ['service-maintenance-calendars', 'maintenance-calendar.json', 'continuity', 'Maintenance calendar'],
  ['service-change-requests', 'change-requests.json', 'change', 'Change requests'],
  ['service-release-rooms', 'release-room.json', 'change', 'Release room'],
  ['service-audit-trails', 'audit-trail.json', 'change', 'Audit trail'],
];
const PHASES = [
  ['foundation', 'Define the service', 'playbook'],
  ['consumer', 'Prove the consumer seam', 'receipt contract, client kit, testbench, consumer simulation'],
  ['operations', 'Operate and observe it', 'observability, SLO'],
  ['failure', 'Rehearse failure paths', 'incident, recovery, rollback'],
  ['governance', 'Assign ownership and acceptance', 'risk, operator handoff, acceptance'],
  ['continuity', 'Keep it alive between changes', 'continuity, maintenance'],
  ['change', 'Control future changes', 'change requests, release, audit'],
];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parse = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 3650) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, maxAgeDays: 30, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a, 250);
    else if (a === '--max-age-days') o.maxAgeDays = positive(value(argv, ++i, a), a);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestCensus() {
  const dir = path.join(DATA, 'census');
  const files = exists(dir) ? fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort() : [];
  const data = files.length ? parse(path.join(dir, files.at(-1))) : null;
  return data?.agents || data?.tokens || data?.results || [];
}
function agents(opts) {
  const rows = latestCensus();
  const one = id => { const row = rows.find(x => String(x.tokenId) === String(id)); return { tokenId: String(id), name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.registeredBy || row?.operator || 'unknown') }; };
  if (opts.token !== null) return [one(opts.token)];
  if (opts.tokens) return opts.tokens.map(one);
  return rows.slice(0, opts.recent).filter(x => x.tokenId !== undefined).map(x => one(x.tokenId));
}
function latestPacket(base, tokenId, file) {
  if (!exists(base)) return null;
  const dirs = fs.readdirSync(base).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const dir of dirs) { const candidate = path.join(base, dir, file); if (exists(candidate)) return candidate; }
  return null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}

export function collectEvidence(tokenId, dataDir = DATA, now = new Date(), maxAgeDays = 30) {
  const cutoff = now.getTime() - maxAgeDays * 86400000;
  return PACKETS.map(([dir, file, phase, label]) => {
    const source = latestPacket(path.join(dataDir, dir), tokenId, file);
    if (!source) return { kind: dir.replace(/^service-/, ''), phase, label, present: false, status: 'MISSING', stale: true, unsafe: false, path: null, bytes: 0, sha256: null };
    const body = read(source); const data = parse(source); const stat = fs.statSync(source);
    return { kind: dir.replace(/^service-/, ''), phase, label, present: true, status: statusOf(data, body), stale: stat.mtimeMs < cutoff, unsafe: UNSAFE.test(body), path: rel(source), bytes: Buffer.byteLength(body), sha256: hash(body), modifiedAt: stat.mtime.toISOString() };
  });
}
function effective(row) { return row.unsafe || row.status === 'BLOCK' ? 'BLOCK' : row.stale || row.status === 'REVIEW' ? 'REVIEW' : row.status; }
function phaseRows(evidence) {
  return PHASES.map(([id, label, expected]) => {
    const rows = evidence.filter(x => x.phase === id);
    const missing = rows.filter(x => !x.present).map(x => x.kind);
    const blocked = rows.filter(x => effective(x) === 'BLOCK').map(x => x.kind);
    const review = rows.filter(x => effective(x) === 'REVIEW').map(x => x.kind);
    const status = blocked.length ? 'BLOCK' : missing.length || review.length ? 'REVIEW' : 'READY';
    return { id, label, expected, status, missing, review, blocked, evidence: rows.map(x => x.kind) };
  });
}
function questions(phases) {
  return phases.flatMap(p => p.status === 'READY' ? [] : [
    p.status === 'BLOCK' ? `What blocked ${p.label.toLowerCase()}, and which unsafe or refused evidence must be removed?` : `Which ${p.label.toLowerCase()} evidence is missing or stale?`,
    `Who owns the next safe rerun for ${p.id}?`,
  ]);
}
function commands(tokenId, phases) {
  const map = { foundation: 'service-playbook', consumer: 'service-consumer-contract', operations: 'service-observability-room', failure: 'service-resilience-lab', governance: 'service-operator-handoff', continuity: 'service-continuity-brief', change: 'service-change-request-room' };
  return [...new Set(phases.filter(p => p.status !== 'READY').map(p => `node src/agent-tools/${map[p.id]}.mjs --token ${tokenId}`))];
}

export function buildLane(agent, { dataDir = DATA, maxAgeDays = 30, now = new Date() } = {}) {
  const evidence = collectEvidence(agent.tokenId, dataDir, now, maxAgeDays);
  const phases = phaseRows(evidence);
  const blocked = phases.filter(x => x.status === 'BLOCK');
  const missing = phases.filter(x => x.status === 'REVIEW' && x.missing.length);
  const status = blocked.length ? 'BLOCK' : phases.some(x => x.status !== 'READY') ? 'REVIEW' : 'READY';
  return { ...agent, status, evidence, phases, questions: questions(phases), safeCommands: commands(agent.tokenId, phases), nextVerb: status === 'READY' ? `hand ${agent.name} to a reviewer with the local intake packet` : blocked.length ? `remove blocked evidence before reviewing ${agent.name}` : `fill the ${missing[0]?.id || phases.find(x => x.status !== 'READY')?.id} intake gap before review`, summary: { packets: evidence.length, present: evidence.filter(x => x.present).length, missing: evidence.filter(x => !x.present).length, stale: evidence.filter(x => x.stale && x.present).length, blocked: evidence.filter(x => effective(x) === 'BLOCK').length } };
}
export function validateIntake(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceIntake.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`invalid lane status ${lane.tokenId}`);
    if (!Array.isArray(lane.evidence) || lane.evidence.length !== PACKETS.length) errors.push(`incomplete evidence ${lane.tokenId}`);
    if ((lane.evidence || []).some(x => x.present && (!/^[a-f0-9]{64}$/.test(x.sha256) || x.bytes < 1))) errors.push(`bad evidence hash ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(x => UNSAFE.test(x))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) { return ['# Normies service intake room', '', `Overall status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.newVerb, '', packet.boundary, '', ...packet.lanes.map(l => [`## ${l.name} (#${l.tokenId})`, '', `Status: **${l.status}**`, `Next verb: ${l.nextVerb}`, '', '| Phase | Status | Missing | Review | Blocked |', '|---|---|---|---|---|', ...l.phases.map(p => `| ${p.label} | ${p.status} | ${p.missing.join(', ') || 'none'} | ${p.review.join(', ') || 'none'} | ${p.blocked.join(', ') || 'none'} |`), '', '### Intake questions', ...(l.questions.length ? l.questions.map(q => `- ${q}`) : ['- No open intake questions.']), '', '### Safe reruns', ...(l.safeCommands.length ? l.safeCommands.map(c => `- \`${c}\``) : ['- No rerun required.']), '', '### Evidence inventory', ...l.evidence.map(e => `- **${e.label}**: ${e.present ? e.status : 'MISSING'}${e.stale && e.present ? ' (stale)' : ''}${e.unsafe ? ' (unsafe)' : ''} ${e.path || ''}`), ''].join('\n'))].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service intake room</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}code{color:#9cf}</style><h1>Normies service intake room</h1><p>Overall: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.newVerb)}</p>${packet.lanes.map(l => `<h2>${esc(l.name)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Phase</th><th>Status</th><th>Missing</th><th>Review</th><th>Blocked</th></tr>${l.phases.map(p => `<tr><td>${esc(p.label)}</td><td class="${p.status}">${p.status}</td><td>${esc(p.missing.join(', ') || 'none')}</td><td>${esc(p.review.join(', ') || 'none')}</td><td>${esc(p.blocked.join(', ') || 'none')}</td></tr>`).join('')}</table><h3>Intake questions</h3><ul>${(l.questions.length ? l.questions : ['No open intake questions.']).map(q => `<li>${esc(q)}</li>`).join('')}</ul><h3>Safe reruns</h3><ul>${(l.safeCommands.length ? l.safeCommands : ['No rerun required.']).map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`).join('')}<p>${esc(packet.boundary)}</p>`; }
function csvText(packet) { const rows = [['tokenId','name','status','phase','phaseStatus','missing','review','blocked','nextVerb']]; for (const l of packet.lanes) for (const p of l.phases) rows.push([l.tokenId,l.name,l.status,p.id,p.status,p.missing.join(';'),p.review.join(';'),p.blocked.join(';'),l.nextVerb]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writePacket(packet, root) { const dir = path.join(root, packet.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'service-intake.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'service-intake.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'service-intake.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-service-intake.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("service-intake.json","utf8")); const ok=p.schema==="normies.serviceIntake.v1"&&p.lanes.length>0&&p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status)&&l.evidence.length===18); if(!ok) process.exit(1); console.log("PASS",p.status,p.lanes.length,"lanes",p.summary.blocked,"blocked");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service intake room\n\nRun `./verify-service-intake.sh` to validate this local reviewer packet.\n'); return rel(dir); }
export function buildIntake({ agents: selected, out = DEFAULT_OUT, dataDir = DATA, maxAgeDays = 30, now = new Date() }) { if (!selected?.length) throw new Error('No agents found in census'); const lanes = selected.map(agent => buildLane(agent, { dataDir, maxAgeDays, now })); const packet = { schema: 'normies.serviceIntake.v1', generatedAt: now.toISOString(), selector: lanes.length === 1 ? `token-${lanes[0].tokenId}` : `lanes-${lanes.map(x => x.tokenId).join('-')}`, maxAgeDays, status: lanes.some(x => x.status === 'BLOCK') ? 'BLOCK' : lanes.some(x => x.status === 'REVIEW') ? 'REVIEW' : 'READY', summary: { lanes: lanes.length, ready: lanes.filter(x => x.status === 'READY').length, review: lanes.filter(x => x.status === 'REVIEW').length, blocked: lanes.filter(x => x.status === 'BLOCK').length }, lanes, newVerb: 'owners and builders can intake a local service lane into a reviewer-ready evidence room', boundary: 'Offline local service intake only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' }; const errors = validateIntake(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); packet.outputDir = writePacket(packet, out); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-intake.mjs --token <id> | --tokens <id,id> | --recent <N> [--max-age-days N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const selected = agents(opts); const packet = buildIntake({ agents: selected, out: opts.out, maxAgeDays: opts.maxAgeDays }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_INTAKE ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

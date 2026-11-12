#!/usr/bin/env node
/**
 * Offline operator console for Normie services.
 * Combines local service packets into a ranked operational board with
 * evidence-linked actions, owner questions, and safe rerun commands.
 * No RPC, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-operator-consoles');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const PACKETS = [
  ['launch', 'service-launch-readiness', 'launch-readiness.json'],
  ['approval', 'service-approval-rooms', 'approval-room.json'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json'],
  ['support', 'service-support-desks', 'support-desk.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
  ['release', 'service-release-rooms', 'release-room.json'],
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['risk', 'service-risk-registers', 'risk-register.json'],
];
const exists = p => fs.existsSync(p);
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
function unsafeText(body) {
  return String(body).split(/\r?\n/).some(line => {
    if (/\b(?:no|not|never|without|does not|do not|don't)\b/i.test(line)) return false;
    return UNSAFE.test(line);
  });
}
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && Boolean(o.token) === Boolean(o.tokens)) throw new Error('Choose exactly one selector: --token or --tokens');
  return o;
}

function latest(dir, tokenId, file) {
  const root = path.join(DATA, dir);
  if (!exists(root)) return null;
  const dirs = fs.readdirSync(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const d of dirs) { const p = path.join(root, d, file); if (exists(p)) return p; }
  return null;
}
function census() {
  const dir = path.join(DATA, 'census');
  if (!exists(dir)) return [];
  const files = fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort();
  if (!files.length) return [];
  try { const d = JSON.parse(read(path.join(dir, files.at(-1)))); return d.agents || d.tokens || d.results || []; } catch { return []; }
}
function agents(opts) {
  const rows = census();
  const ids = opts.token ? [opts.token] : opts.tokens;
  return ids.map(id => { const r = rows.find(x => String(x.tokenId) === id); return { tokenId: id, name: String(r?.name || `Normie #${id}`), type: String(r?.type || 'Unknown'), operator: String(r?.operator || r?.registeredBy || 'unknown') }; });
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function collect(tokenId) {
  return PACKETS.map(([kind, dir, file]) => {
    const source = latest(dir, tokenId, file);
    if (!source) return { kind, status: 'MISSING', source: null, bytes: 0, sha256: null, unsafe: false };
    const body = read(source); let data = null; try { data = JSON.parse(body); } catch {}
    return { kind, status: statusOf(data, body), source: rel(source), bytes: Buffer.byteLength(body), sha256: sha(body), unsafe: unsafeText(body) };
  });
}
const priority = { BLOCK: 0, MISSING: 1, REVIEW: 2, READY: 3 };
function buildLane(agent, now = new Date()) {
  const packets = collect(agent.tokenId);
  const blockers = packets.filter(p => p.status === 'BLOCK' || p.unsafe);
  const missing = packets.filter(p => p.status === 'MISSING');
  const review = packets.filter(p => p.status === 'REVIEW');
  const status = blockers.length ? 'BLOCK' : missing.length || review.length ? 'REVIEW' : 'READY';
  const next = blockers.length ? `remove blocked evidence before operating ${agent.name}` : missing.length ? `generate ${missing[0].kind} before operating ${agent.name}` : review.length ? `review ${review[0].kind} before operating ${agent.name}` : `run the verified local service checklist for ${agent.name}`;
  const actions = packets.map(p => ({ kind: p.kind, priority: priority[p.status], action: p.status === 'BLOCK' ? 'repair' : p.status === 'MISSING' ? 'generate' : p.status === 'REVIEW' ? 'review' : 'verify', status: p.status, source: p.source }));
  actions.sort((a, b) => a.priority - b.priority || a.kind.localeCompare(b.kind));
  const commands = [
    `node src/agent-tools/service-operator-console.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-launch-readiness.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-approval-room.mjs --token ${agent.tokenId}`,
  ].filter(c => !UNSAFE.test(c));
  return { ...agent, generatedAt: now.toISOString(), status, nextVerb: next, packets, actions, ownerQuestions: status === 'READY' ? ['Which operator owns the next local verification run?'] : [`What evidence is needed to clear ${actions[0].kind}?`], safeCommands: commands, localOnly: true };
}
export function validateConsole(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceOperatorConsole.v1') errors.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    for (const p of lane.packets || []) if (p.source && !/^[a-f0-9]{64}$/.test(p.sha256)) errors.push(`bad packet hash ${lane.tokenId}/${p.kind}`);
    if ((lane.safeCommands || []).some(c => UNSAFE.test(c))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service operator console', '', `Generated: ${packet.generatedAt}`, `Overall status: **${packet.status}**`, '', 'Local-only operational board. No RPC, signing, payments, transfers, deployment, posting, or broadcasts.', ''];
  for (const l of packet.lanes) {
    lines.push(`## ${l.name} (#${l.tokenId})`, '', `Status: **${l.status}**`, `Next verb: ${l.nextVerb}`, '', '| Packet | Status | Action | Evidence |', '|---|---|---|---|');
    for (const p of l.actions) lines.push(`| ${p.kind} | ${p.status} | ${p.action} | ${p.source || 'generate locally'} |`);
    lines.push('', 'Owner questions:', ...l.ownerQuestions.map(q => `- ${q}`), '', 'Safe reruns:', ...l.safeCommands.map(c => `- \`${c}\``), '');
  }
  return `${lines.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service operator console</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service operator console</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.name)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Packet</th><th>Status</th><th>Action</th><th>Evidence</th></tr>${l.actions.map(a => `<tr><td>${esc(a.kind)}</td><td class="${a.status}">${a.status}</td><td>${esc(a.action)}</td><td>${esc(a.source || 'generate locally')}</td></tr>`).join('')}</table><p><b>Owner question:</b> ${esc(l.ownerQuestions[0])}</p>`).join('')}<p>Local only. No live action authority.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','status','packet','packetStatus','action','source'], ...packet.lanes.flatMap(l => l.actions.map(a => [l.tokenId,l.name,l.status,a.kind,a.status,a.action,a.source || '']))]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function write(p, body, mode) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); }
export function writeConsole(packet, outRoot) {
  const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'console.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'console.md'), markdown(packet));
  write(path.join(dir, 'console.csv'), csvText(packet));
  write(path.join(dir, 'index.html'), html(packet));
  write(path.join(dir, 'safe-console-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only reruns. Review before execution.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755);
  write(path.join(dir, 'verify-console.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("console.json","utf8")); const ok=p.schema==="normies.serviceOperatorConsole.v1"&&p.lanes.length>0&&p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status)&&l.packets.every(x=>!x.source||/^[a-f0-9]{64}$/.test(x.sha256))); if(!ok) process.exit(1); console.log("PASS",p.status,p.lanes.length,"lanes");\'\n', 0o755);
  return dir;
}
export function buildConsole({ selected, selector, out = DEFAULT_OUT, now = new Date() }) {
  const lanes = selected.map(a => buildLane(a, now));
  const packet = { schema: 'normies.serviceOperatorConsole.v1', generatedAt: now.toISOString(), selector, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length }, lanes, localOnly: true };
  const errors = validateConsole(packet); if (errors.length) throw new Error(errors.join('; '));
  packet.outputDir = rel(writeConsole(packet, out)); return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-operator-console.mjs --token <id> | --tokens <id,id> [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const selected = agents(opts); const selector = opts.token ? `token-${opts.token}` : `tokens-${opts.tokens.join('-')}`; const packet = buildConsole({ selected, selector, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_OPERATOR_CONSOLE ${packet.status} lanes=${packet.summary.lanes} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

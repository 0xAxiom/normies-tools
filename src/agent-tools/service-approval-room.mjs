#!/usr/bin/env node
/**
 * Offline service approval room for Normies services.
 *
 * Composes launch readiness, rollback, dependency, and change-impact packets
 * into one reviewer-facing APPROVE / REVIEW / BLOCK decision room. It binds
 * every decision to local evidence hashes and emits a safe review queue.
 * No RPC, API calls, signing, payments, transfers, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-approval-rooms');
const MAX_TOKEN = 9999;
const RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const INPUTS = [
  ['service-launch-readiness', 'launch-readiness.json', 'launch-readiness'],
  ['service-rollback-rooms', 'rollback-room.json', 'rollback'],
  ['service-dependency-maps', 'dependency-map.json', 'dependency-map'],
  ['service-change-impacts', 'change-impact.json', 'change-impact'],
];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parseJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 100) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestJson(dir) { const files = list(dir).filter(x => x.endsWith('.json')).sort(); const f = files.at(-1); return f ? parseJson(path.join(dir, f)) : null; }
function census() { const snap = latestJson(path.join(DATA, 'census')); const rows = snap?.agents || snap?.tokens || snap?.results || []; return Array.isArray(rows) ? rows : []; }
function selectedAgents(opts) {
  const rows = census();
  const byId = id => { const r = rows.find(x => String(x.tokenId) === String(id)); return { tokenId: String(id), name: String(r?.name || `Normie #${id}`), type: String(r?.type || 'Unknown'), operator: String(r?.registeredBy || r?.operator || 'unknown') }; };
  if (opts.token !== null) return [byId(opts.token)];
  if (opts.tokens) return opts.tokens.map(byId);
  return rows.slice(0, opts.recent).map(r => byId(r.tokenId));
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function latestPacket(tokenId, dirName, fileName) {
  const root = path.join(DATA, dirName);
  const dirs = list(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(String(tokenId))).sort();
  for (const d of dirs.reverse()) {
    const file = path.join(root, d, fileName);
    if (exists(file)) return file;
  }
  return null;
}
export function collectInputs(tokenId, dataDir = DATA) {
  return INPUTS.map(([dirName, fileName, kind]) => {
    const root = path.join(dataDir, dirName);
    const dirs = list(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(String(tokenId))).sort();
    const file = dirs.map(d => path.join(root, d, fileName)).reverse().find(exists);
    if (!file) return { kind, present: false, status: 'MISSING', unsafe: false, path: null, sha256: null, bytes: 0 };
    const body = read(file); const data = parseJson(file);
    return { kind, present: true, status: statusOf(data, body), unsafe: UNSAFE.test(body), path: rel(file), sha256: sha(body), bytes: Buffer.byteLength(body), summary: String(data?.headline || data?.summary || data?.nextVerb || kind).slice(0, 180) };
  });
}
function worst(values) { return values.reduce((a, s) => RANK[s] > RANK[a] ? s : a, 'READY'); }

export function assessApproval({ agent, inputs, now = new Date() }) {
  const missing = inputs.filter(i => !i.present);
  const blocked = inputs.filter(i => i.unsafe || i.status === 'BLOCK');
  const review = inputs.filter(i => i.present && i.status === 'REVIEW');
  const status = blocked.length ? 'BLOCK' : (missing.length || review.length ? 'REVIEW' : 'READY');
  const decision = status === 'READY' ? 'APPROVE' : status === 'BLOCK' ? 'BLOCK' : 'REVIEW';
  const nextVerb = status === 'READY'
    ? `approve ${agent.name} service for operator-scoped launch review`
    : blocked.length
      ? `remove blocked or unsafe evidence before reviewing ${agent.name}`
      : `repair or generate missing service evidence before reviewing ${agent.name}`;
  const safeCommands = [
    `node src/agent-tools/service-approval-room.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-launch-readiness.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-rollback-room.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-dependency-map.mjs --token ${agent.tokenId}`,
  ].filter(c => !UNSAFE.test(c));
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, generatedAt: now.toISOString(), status, decision, nextVerb, inputs, missingInputs: missing.map(x => x.kind), blockedInputs: blocked.map(x => x.kind), reviewInputs: review.map(x => x.kind), safeCommands, boundary: 'Offline review only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}

export function validateApproval(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceApprovalRoom.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    if (!['APPROVE', 'REVIEW', 'BLOCK'].includes(lane.decision)) errors.push(`bad decision ${lane.tokenId}`);
    for (const input of lane.inputs || []) {
      if (input.present && !/^[a-f0-9]{64}$/.test(input.sha256)) errors.push(`bad evidence hash ${lane.tokenId}/${input.kind}`);
    }
    if ((lane.safeCommands || []).some(c => UNSAFE.test(c))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service approval room', '', `Generated: ${packet.generatedAt}`, `Overall decision: **${packet.decision}**`, '', 'This packet is a local review artifact. It is not permission to deploy, post, sign, pay, transfer, or broadcast.', ''];
  for (const l of packet.lanes) {
    lines.push(`## ${l.normieName} (#${l.tokenId})`, '', `Decision: **${l.decision}**`, `Next verb: ${l.nextVerb}`, '', '| Evidence input | Status | Hash | Path |', '|---|---|---|---|');
    for (const i of l.inputs) lines.push(`| ${i.kind} | ${i.present ? i.status : 'MISSING'}${i.unsafe ? ' / UNSAFE' : ''} | ${i.sha256 || 'none'} | ${i.path || 'generate packet'} |`);
    lines.push('', '### Safe review commands', ...l.safeCommands.map(c => `- [ ] \`${c}\``), '');
  }
  return `${lines.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service approval room</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY,.APPROVE{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service approval room</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)}) <span class="${l.decision}">${l.decision}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Input</th><th>Status</th><th>Evidence</th></tr>${l.inputs.map(i => `<tr><td>${esc(i.kind)}</td><td>${i.present ? esc(i.status) : 'MISSING'}${i.unsafe ? ' / UNSAFE' : ''}</td><td>${esc(i.path || 'generate packet')}</td></tr>`).join('')}</table>`).join('')}<p>Offline only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','decision','input','status','unsafe','sha256','path']]; for (const l of packet.lanes) for (const i of l.inputs) rows.push([l.tokenId,l.normieName,l.decision,i.kind,i.present ? i.status : 'MISSING',i.unsafe,i.sha256 || '',i.path || '']); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeRoom(packet, outRoot) {
  const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'approval-room.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'approval-room.md'), markdown(packet));
  write(path.join(dir, 'approval-room.csv'), csvText(packet));
  write(path.join(dir, 'index.html'), html(packet));
  write(path.join(dir, 'safe-review-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only commands. Review before execution.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755);
  write(path.join(dir, 'verify-approval-room.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("approval-room.json","utf8")); const ok=p.schema==="normies.serviceApprovalRoom.v1"&&p.lanes.length>0&&p.lanes.every(l=>["APPROVE","REVIEW","BLOCK"].includes(l.decision)&&l.inputs.every(i=>!i.present||/^[a-f0-9]{64}$/.test(i.sha256))); if(!ok) process.exit(1); console.log("PASS",p.decision,p.lanes.length,"lanes; evidence-bound review");\'\n', 0o755);
  write(path.join(dir, 'README.md'), '# Service approval room\n\nReview `approval-room.md` or `index.html`, then run `./verify-approval-room.sh`. APPROVE is a local evidence decision, not permission for live action.\n');
  return dir;
}
export function buildApproval({ agents, selector, out = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(agent => assessApproval({ agent, inputs: collectInputs(agent.tokenId), now }));
  const packet = { schema: 'normies.serviceApprovalRoom.v1', generatedAt: now.toISOString(), selector, decision: worst(lanes.map(l => l.status)) === 'READY' ? 'APPROVE' : worst(lanes.map(l => l.status)), summary: { lanes: lanes.length, approve: lanes.filter(l => l.decision === 'APPROVE').length, review: lanes.filter(l => l.decision === 'REVIEW').length, blocked: lanes.filter(l => l.decision === 'BLOCK').length }, lanes, localOnly: true };
  const errors = validateApproval(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  packet.outputDir = rel(writeRoom(packet, out)); return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-approval-room.mjs --token <id> | --tokens <id,id> | --recent <N> [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const agents = selectedAgents(opts); if (!agents.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildApproval({ agents, selector, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_APPROVAL_ROOM ${packet.decision} lanes=${packet.summary.lanes} approve=${packet.summary.approve} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

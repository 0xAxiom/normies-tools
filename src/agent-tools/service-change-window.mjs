#!/usr/bin/env node
/**
 * Offline service change-window rehearsal for Normies services.
 *
 * Converts local change, dependency, launch, rollback, observability, and
 * continuity evidence into a bounded GO/HOLD/BLOCK window with checkpoints,
 * freeze conditions, evidence hashes, and rerunnable local commands.
 * No RPC, API calls, signing, payments, transfers, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-change-windows');
const MAX_TOKEN = 9999;
const REQUIRED = [
  ['service-change-impacts', 'change-impact.json', 'change-impact'],
  ['service-dependency-maps', 'dependency-map.json', 'dependency-map'],
  ['service-launch-readiness', 'launch-readiness.json', 'launch-readiness'],
  ['service-rollback-rooms', 'rollback-room.json', 'rollback'],
  ['service-observability-rooms', 'observability-room.json', 'observability'],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuity'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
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
const positive = (v, flag, max) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, windowMinutes: 60, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a, 100);
    else if (a === '--window-minutes') o.windowMinutes = positive(value(argv, ++i, a), a, 1440);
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
function agentsFor(opts) {
  const rows = census();
  const byId = id => { const r = rows.find(x => String(x.tokenId) === String(id)); return { tokenId: String(id), name: String(r?.name || `Normie #${id}`), type: String(r?.type || 'Unknown'), operator: String(r?.registeredBy || r?.operator || 'unknown') }; };
  if (opts.token !== null) return [byId(opts.token)];
  if (opts.tokens) return opts.tokens.map(byId);
  return rows.slice(0, opts.recent).map(r => byId(r.tokenId));
}
function latestPacket(tokenId, dirName, fileName, dataDir = DATA) {
  const root = path.join(dataDir, dirName);
  const dirs = list(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(String(tokenId))).sort().reverse();
  return dirs.map(d => path.join(root, d, fileName)).find(exists) || null;
}
export function collectEvidence(tokenId, dataDir = DATA) {
  return REQUIRED.map(([dir, file, kind]) => {
    const packetPath = latestPacket(tokenId, dir, file, dataDir);
    if (!packetPath) return { kind, present: false, status: 'MISSING', unsafe: false, path: null, sha256: null, bytes: 0 };
    const body = read(packetPath); const data = parseJson(packetPath);
    const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
    const status = /BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body) ? 'BLOCK' : /REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body) ? 'REVIEW' : 'READY';
    return { kind, present: true, status, unsafe: UNSAFE.test(body), path: rel(packetPath), sha256: sha(body), bytes: Buffer.byteLength(body), summary: String(data?.headline || data?.summary || data?.nextVerb || kind).slice(0, 180) };
  });
}

export function assessWindow({ agent, evidence, windowMinutes = 60, now = new Date() }) {
  const missing = evidence.filter(x => !x.present);
  const blocked = evidence.filter(x => x.unsafe || x.status === 'BLOCK');
  const review = evidence.filter(x => x.present && x.status === 'REVIEW');
  const status = blocked.length ? 'BLOCK' : (missing.length || review.length ? 'HOLD' : 'GO');
  const reason = status === 'GO' ? 'All required local evidence is present and ready.' : status === 'BLOCK' ? `Blocked evidence: ${blocked.map(x => x.kind).join(', ')}.` : `Window held for ${[...missing.map(x => `${x.kind} missing`), ...review.map(x => `${x.kind} review`)].join(', ')}.`;
  const checkpoints = [
    { id: 'preflight', atMinute: 0, verb: 're-read evidence hashes and confirm the window scope' },
    { id: 'dependency', atMinute: Math.round(windowMinutes * 0.2), verb: 'confirm dependency and blast-radius evidence is unchanged' },
    { id: 'canary', atMinute: Math.round(windowMinutes * 0.45), verb: 'run the local consumer and failure-path checks only' },
    { id: 'decision', atMinute: Math.round(windowMinutes * 0.7), verb: 'continue, hold, or roll back from observed receipts' },
    { id: 'closeout', atMinute: windowMinutes, verb: 'write the final local receipt and preserve the next safe verb' },
  ];
  const safeCommands = [
    `node src/agent-tools/service-change-window.mjs --token ${agent.tokenId} --window-minutes ${windowMinutes}`,
    `node src/agent-tools/service-consumer-simulator.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-rollback-room.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-dependency-map.mjs --token ${agent.tokenId}`,
  ].filter(c => !UNSAFE.test(c));
  return { tokenId: agent.tokenId, normieName: agent.name, type: agent.type, operator: agent.operator, generatedAt: now.toISOString(), windowMinutes, status, reason, checkpoints, freezeConditions: ['new unsafe command or stale receipt', 'dependency evidence hash changes', 'consumer check disagrees with expected receipt', 'missing rollback evidence'], missingEvidence: missing.map(x => x.kind), reviewEvidence: review.map(x => x.kind), blockedEvidence: blocked.map(x => x.kind), evidence, safeCommands, boundary: 'Offline rehearsal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
}

export function validateWindow(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceChangeWindow.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!['GO', 'HOLD', 'BLOCK'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    for (const item of lane.evidence || []) if (item.present && !/^[a-f0-9]{64}$/.test(item.sha256 || '')) errors.push(`bad evidence hash ${lane.tokenId}/${item.kind}`);
    if ((lane.safeCommands || []).some(c => UNSAFE.test(c))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service change window', '', `Generated: ${packet.generatedAt}`, `Decision: **${packet.decision}**`, '', 'This is a local rehearsal artifact. It is not permission to deploy, post, sign, pay, transfer, or broadcast.', ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: **${lane.status}**`, `Window: ${lane.windowMinutes} minutes`, `Reason: ${lane.reason}`, '', '### Checkpoints', '| Minute | Checkpoint | Verb |', '|---:|---|---|', ...lane.checkpoints.map(c => `| ${c.atMinute} | ${c.id} | ${c.verb} |`), '', '### Evidence', '| Input | Status | Hash | Path |', '|---|---|---|---|', ...lane.evidence.map(i => `| ${i.kind} | ${i.present ? i.status : 'MISSING'}${i.unsafe ? ' / UNSAFE' : ''} | ${i.sha256 || 'none'} | ${i.path || 'generate packet'} |`), '', '### Freeze conditions', ...lane.freezeConditions.map(x => `- ${x}`), '', '### Safe commands', ...lane.safeCommands.map(c => `- [ ] \`${c}\``), '');
  }
  return `${lines.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service change window</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.GO{color:#8f8}.HOLD{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service change window</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.reason)}</p><table><tr><th>Minute</th><th>Checkpoint</th><th>Verb</th></tr>${l.checkpoints.map(c => `<tr><td>${c.atMinute}</td><td>${esc(c.id)}</td><td>${esc(c.verb)}</td></tr>`).join('')}</table><p>Freeze if: ${l.freezeConditions.map(esc).join('; ')}</p>`).join('')}<p>Offline only. No signing, payments, transfers, deployment, posting, or broadcasts.</p>`; }
function csvText(packet) { const rows = [['tokenId','name','decision','status','checkpoint','minute','evidence','evidenceStatus','sha256']]; for (const l of packet.lanes) for (const c of l.checkpoints) rows.push([l.tokenId,l.normieName,packet.decision,l.status,c.id,c.atMinute,'','','']); for (const l of packet.lanes) for (const e of l.evidence) rows.push([l.tokenId,l.normieName,packet.decision,l.status,'evidence','','',e.present ? e.status : 'MISSING',e.sha256 || '']); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'change-window.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'change-window.md'), markdown(packet)); write(path.join(dir, 'change-window.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-rehearsal-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only commands. Review before execution.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755); write(path.join(dir, 'verify-change-window.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("change-window.json","utf8")); const ok=p.schema==="normies.serviceChangeWindow.v1"&&p.lanes.length>0&&p.lanes.every(l=>["GO","HOLD","BLOCK"].includes(l.status)&&l.evidence.every(e=>!e.present||/^[a-f0-9]{64}$/.test(e.sha256))); if(!ok) process.exit(1); console.log("PASS",p.decision,p.lanes.length,"lanes; evidence-bound window");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Service change window\n\nReview `change-window.md` or `index.html`, then run `./verify-change-window.sh`. GO is a local rehearsal decision, not permission for live action.\n'); return dir; }

export function buildWindow({ agents, evidenceByToken, selector, windowMinutes = 60, out = null, now = new Date() }) {
  const lanes = agents.map(agent => assessWindow({ agent, evidence: evidenceByToken.get(String(agent.tokenId)) || [], windowMinutes, now }));
  const decision = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'HOLD') ? 'HOLD' : 'GO';
  const packet = { schema: 'normies.serviceChangeWindow.v1', generatedAt: now.toISOString(), selector, windowMinutes, decision, summary: { lanes: lanes.length, go: lanes.filter(l => l.status === 'GO').length, hold: lanes.filter(l => l.status === 'HOLD').length, blocked: lanes.filter(l => l.status === 'BLOCK').length }, lanes, localOnly: true };
  const errors = validateWindow(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = rel(writeRoom(packet, out));
  return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-change-window.mjs --token <id> | --tokens <id,id> | --recent <N> [--window-minutes N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const agents = agentsFor(opts); if (!agents.length) throw new Error('No agents found in census'); const evidenceByToken = new Map(agents.map(a => [a.tokenId, collectEvidence(a.tokenId)])); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildWindow({ agents, evidenceByToken, selector, windowMinutes: opts.windowMinutes, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_CHANGE_WINDOW ${packet.decision} lanes=${packet.summary.lanes} go=${packet.summary.go} hold=${packet.summary.hold} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

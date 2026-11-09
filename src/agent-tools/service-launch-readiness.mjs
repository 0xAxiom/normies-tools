#!/usr/bin/env node
/**
 * service-launch-readiness.mjs
 *
 * Offline launch gate for Normie services. It inspects generated local service
 * packets, scores the consumer contract and operational controls, and emits a
 * READY / REVIEW / BLOCK packet with evidence-linked next commands.
 *
 * Local only: no RPC, API calls, signing, payments, transfers, deployment,
 * posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-launch-readiness');
const MAX_TOKEN = 9999;
const SERVICE_DIRS = [
  ['service-compliance-rooms', 'compliance-room.json'],
  ['service-consumer-simulations', 'consumer-simulation.json'],
  ['service-client-kits', 'client-kit.json'],
  ['service-receipt-studios', 'receipt-studio.json'],
  ['service-testbenches', 'service-testbench.json'],
  ['service-observability-rooms', 'observability-room.json'],
  ['service-slo-boards', 'slo-board.json'],
  ['service-operator-handoffs', 'operator-handoff.json'],
  ['service-continuity-briefs', 'continuity-brief.json'],
  ['service-change-requests', 'change-requests.json'],
  ['service-release-rooms', 'release-room.json'],
  ['service-risk-registers', 'risk-register.json'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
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
  const opts = { token: null, tokens: null, recent: null, maxAgeDays: 14, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') opts.recent = positive(value(argv, ++i, a), a);
    else if (a === '--max-age-days') opts.maxAgeDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}

function walk(dir) {
  if (!exists(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full)); else out.push(full);
  }
  return out;
}
function tokenIds(body) { return [...new Set([...body.matchAll(/(?:tokenId|token_id|Normie #|token-)\D{0,8}(\d{1,5})/gi)].map(m => m[1]))]; }
function statusOf(packet, body) {
  const raw = String(packet?.status || packet?.decision || packet?.overallStatus || '');
  if (/BLOCK|REFUSE|HOLD/i.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/i.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}

export function collectEvidence({ dataDir = DATA, tokenId, maxAgeDays = 14, now = new Date() }) {
  const cutoff = now.getTime() - maxAgeDays * 86400000;
  const found = [];
  for (const [dirName, preferred] of SERVICE_DIRS) {
    const root = path.join(dataDir, dirName);
    if (!exists(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(root, entry.name);
      const all = walk(dir);
      const body = all.map(read).join('\n');
      if (!tokenIds(body).includes(String(tokenId))) continue;
      const candidate = path.join(dir, preferred);
      const file = exists(candidate) ? candidate : all.find(f => f.endsWith('.json'));
      if (!file) continue;
      const fileBody = read(file); const packet = parseJson(file);
      const latest = Math.max(...all.map(f => fs.statSync(f).mtimeMs));
      found.push({ kind: dirName, path: rel(file), directory: rel(dir), status: statusOf(packet, body), stale: latest < cutoff, unsafe: UNSAFE.test(body), sha256: sha(fileBody), bytes: fileBody.length, modifiedAt: new Date(latest).toISOString(), packet });
    }
  }
  return found.sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt));
}

function gate(id, label, evidence, predicate, reason) {
  const matches = evidence.filter(predicate);
  if (!matches.length) return { id, label, status: 'MISSING', evidence: [], reason: `No local evidence for ${reason}` };
  if (matches.some(e => e.unsafe || e.status === 'BLOCK')) return { id, label, status: 'BLOCK', evidence: matches.map(e => e.path), reason: `Evidence is blocked or contains unsafe action-shaped text for ${reason}` };
  if (matches.some(e => e.stale || e.status === 'REVIEW')) return { id, label, status: 'REVIEW', evidence: matches.map(e => e.path), reason: `Evidence requires review or is stale for ${reason}` };
  return { id, label, status: 'READY', evidence: matches.map(e => e.path), reason: `Verified local evidence for ${reason}` };
}

export function assessReadiness({ tokenId, name = `Normie #${tokenId}`, evidence = [], now = new Date(), maxAgeDays = 14 }) {
  const gates = [
    gate('consumer-contract', 'Consumer receipt contract', evidence, e => ['service-client-kits', 'service-receipt-studios', 'service-testbenches'].includes(e.kind), 'request and receipt shape'),
    gate('consumer-proof', 'Consumer path proof', evidence, e => e.kind === 'service-consumer-simulations', 'happy and hard-stop behavior'),
    gate('failure-path', 'Failure and recovery path', evidence, e => ['service-testbenches', 'service-observability-rooms', 'service-risk-registers'].includes(e.kind), 'failure handling'),
    gate('observability', 'Operational observability', evidence, e => ['service-observability-rooms', 'service-slo-boards'].includes(e.kind), 'signals and thresholds'),
    gate('ownership', 'Owner and escalation route', evidence, e => e.kind === 'service-operator-handoffs', 'accountability'),
    gate('continuity', 'Continuity and upkeep', evidence, e => e.kind === 'service-continuity-briefs', 'service continuity'),
    gate('change-control', 'Release change control', evidence, e => ['service-change-requests', 'service-release-rooms'].includes(e.kind), 'change and release evidence'),
  ];
  const missing = gates.filter(g => g.status === 'MISSING');
  const blocked = gates.filter(g => g.status === 'BLOCK');
  const review = gates.filter(g => g.status === 'REVIEW');
  const status = blocked.length ? 'BLOCK' : (missing.length || review.length ? 'REVIEW' : 'READY');
  const nextVerb = blocked.length ? `remove unsafe evidence before trusting ${name}` : missing.length ? `generate the missing ${missing[0].label.toLowerCase()} packet` : review.length ? `refresh or review ${review[0].label.toLowerCase()} evidence` : `hand off ${name} service readiness for operator approval`;
  const commands = [
    `node src/agent-tools/service-launch-readiness.mjs --token ${tokenId} --max-age-days ${maxAgeDays}`,
    `node src/agent-tools/service-compliance-room.mjs --token ${tokenId} --since-days ${maxAgeDays}`,
    `node src/agent-tools/service-consumer-simulator.mjs --token ${tokenId} --scenario all`,
  ].filter(c => !UNSAFE.test(c));
  return { tokenId: String(tokenId), normieName: name, generatedAt: now.toISOString(), maxAgeDays, status, nextVerb, gates, evidenceCount: evidence.length, evidence, missingGates: missing.map(g => g.id), reviewGates: review.map(g => g.id), blockedGates: blocked.map(g => g.id), safeCommands: commands, localOnly: true };
}

export function validateReadiness(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceLaunchReadiness.v1') errors.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    for (const g of lane.gates || []) {
      if (!['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(g.status)) errors.push(`bad gate ${lane.tokenId}/${g.id}`);
      if (g.status === 'READY' && !g.evidence.length) errors.push(`ready gate lacks evidence ${lane.tokenId}/${g.id}`);
    }
    for (const e of lane.evidence || []) if (!/^[a-f0-9]{64}$/.test(e.sha256)) errors.push(`bad evidence hash ${lane.tokenId}`);
    for (const c of lane.safeCommands || []) if (UNSAFE.test(c)) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service launch readiness', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, `Selector: ${packet.selector}`, '', 'This is a local decision packet. It does not deploy, post, sign, pay, transfer, or broadcast.', ''];
  for (const l of packet.lanes) {
    lines.push(`## ${l.normieName} (#${l.tokenId})`, '', `Decision: **${l.status}**`, `Next verb: ${l.nextVerb}`, '', '| Gate | Status | Evidence |', '|---|---|---|');
    for (const g of l.gates) lines.push(`| ${g.label} | ${g.status} | ${g.evidence.join('<br>') || g.reason} |`);
    lines.push('', '### Safe reruns', ...l.safeCommands.map(c => `- \`${c}\``), '');
  }
  return `${lines.join('\n')}\n`;
}
function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service launch readiness</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK,.MISSING{color:#f88}</style><h1>Normies service launch readiness</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.normieName)} (#${esc(l.tokenId)}) <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Gate</th><th>Status</th><th>Evidence</th></tr>${l.gates.map(g => `<tr><td>${esc(g.label)}</td><td class="${g.status}">${g.status}</td><td>${esc(g.evidence.join(', ') || g.reason)}</td></tr>`).join('')}</table>`).join('')}<p>Local only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.</p>`;
}
function csvText(packet) { const rows = [['tokenId','name','status','gate','gateStatus','evidence','reason'], ...packet.lanes.flatMap(l => l.gates.map(g => [l.tokenId,l.normieName,l.status,g.id,g.status,g.evidence.join(';'),g.reason]))]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, outRoot) {
  const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'launch-readiness.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'launch-readiness.md'), markdown(packet));
  write(path.join(dir, 'launch-readiness.csv'), csvText(packet));
  write(path.join(dir, 'index.html'), html(packet));
  write(path.join(dir, 'safe-launch-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only reruns. Review before execution.\n${[...new Set(packet.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755);
  write(path.join(dir, 'verify-launch-readiness.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("launch-readiness.json","utf8")); const ok=p.schema==="normies.serviceLaunchReadiness.v1" && Array.isArray(p.lanes) && p.lanes.length>0 && p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status) && l.gates.every(g=>["READY","REVIEW","BLOCK","MISSING"].includes(g.status))); if(!ok) process.exit(1); console.log("PASS", p.status, p.lanes.length, "lanes");\'\n', 0o755);
  write(path.join(dir, 'README.md'), '# Service launch readiness\n\nRun `./verify-launch-readiness.sh` to validate this local decision packet. READY is evidence, not permission to deploy or post.\n');
  return dir;
}

function latestCensus() { const dir = path.join(DATA, 'census'); const file = exists(dir) ? fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort().at(-1) : null; const data = file ? parseJson(path.join(dir, file)) : null; return data?.agents || data?.tokens || data?.results || []; }
function names(ids) { const census = latestCensus(); return ids.map(id => ({ tokenId: id, name: String(census.find(r => String(r.tokenId) === id)?.name || `Normie #${id}`) })); }
export function buildReadiness(opts, now = new Date()) {
  const ids = opts.token ? [opts.token] : opts.tokens || latestCensus().slice(0, opts.recent).map(r => String(r.tokenId));
  if (!ids.length) throw new Error('No token ids found in census');
  const lanes = names(ids).map(agent => assessReadiness({ tokenId: agent.tokenId, name: agent.name, evidence: collectEvidence({ tokenId: agent.tokenId, maxAgeDays: opts.maxAgeDays, now }), maxAgeDays: opts.maxAgeDays, now }));
  const packet = { schema: 'normies.serviceLaunchReadiness.v1', generatedAt: now.toISOString(), selector: opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length }, lanes, localOnly: true };
  const errors = validateReadiness(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  packet.outputDir = rel(writeRoom(packet, opts.out));
  return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-launch-readiness.mjs --token <id> | --tokens <id,id> | --recent <N> [--max-age-days N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const packet = buildReadiness(opts); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_LAUNCH_READINESS ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

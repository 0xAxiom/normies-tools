#!/usr/bin/env node
/**
 * Offline service fleet board for Normies.
 *
 * Ranks several local service evidence lanes by readiness, missing controls,
 * stale evidence, and explicit hard stops. It gives an owner a new verb:
 * compare a service fleet and choose the next safe repair queue. No RPC, API
 * calls, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-fleet-boards');
const MAX_TOKEN = 9999;
const RANK = { READY: 0, REVIEW: 1, BLOCK: 2, MISSING: 3 };
const SOURCES = [
  ['compliance', 'service-compliance-rooms', 'compliance-room.json'],
  ['launch', 'service-launch-readiness', 'launch-readiness.json'],
  ['release', 'service-release-rooms', 'release-room.json'],
  ['audit', 'service-audit-trails', 'audit-trail.json'],
  ['resilience', 'service-resilience-labs', 'resilience-lab.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = p => fs.existsSync(p);
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const files = p => { try { return fs.readdirSync(p); } catch { return []; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 250) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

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

function latestCensus() {
  const dir = path.join(DATA, 'census');
  const file = files(dir).filter(x => x.endsWith('.json')).sort().at(-1);
  const data = file ? json(path.join(dir, file)) : null;
  return data?.agents || data?.tokens || data?.results || [];
}
function selectedIds(opts) {
  if (opts.token !== null) return [opts.token];
  if (opts.tokens) return opts.tokens;
  return latestCensus().slice(0, opts.recent).map(row => String(row.tokenId));
}
function locate(root, tokenId, file, dataDir = DATA) {
  const base = path.join(dataDir, root); if (!exists(base)) return null;
  const dirs = files(base).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const dir of dirs) { const candidate = path.join(base, dir, file); if (exists(candidate)) return candidate; }
  return null;
}
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}

export function collectFleetEvidence(tokenId, dataDir = DATA, sinceDays = 180, now = Date.now()) {
  const cutoff = now - sinceDays * 86400000;
  return SOURCES.map(([kind, root, file]) => {
    const source = locate(root, tokenId, file, dataDir);
    if (!source) return { kind, source: null, status: 'MISSING', stale: true, bytes: 0, sha256: null, unsafe: false };
    const body = read(source); const data = json(source); const stat = fs.statSync(source);
    return { kind, source: path.relative(dataDir, source).replaceAll(path.sep, '/'), status: statusOf(data, body), stale: stat.mtimeMs < cutoff, modifiedAt: stat.mtime.toISOString(), bytes: stat.size, sha256: sha(body), unsafe: UNSAFE.test(body) };
  });
}
function laneStatus(evidence) { return evidence.reduce((worst, x) => RANK[x.unsafe || x.status === 'BLOCK' ? 'BLOCK' : x.stale || x.status === 'REVIEW' ? 'REVIEW' : x.status] > RANK[worst] ? (x.unsafe || x.status === 'BLOCK' ? 'BLOCK' : x.stale || x.status === 'REVIEW' ? 'REVIEW' : x.status) : worst, 'READY'); }
function identity(id) { const row = latestCensus().find(x => String(x.tokenId) === id); return { tokenId: id, name: String(row?.name || `Normie #${id}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') }; }

export function buildFleetBoard({ ids, sinceDays = 180, out = null, now = new Date() }) {
  if (!ids?.length) throw new Error('No token ids found in census');
  const lanes = ids.map(id => {
    const evidence = collectFleetEvidence(id, DATA, sinceDays, now.getTime());
    const missing = evidence.filter(x => !x.source).map(x => x.kind);
    const stale = evidence.filter(x => x.stale && x.source).map(x => x.kind);
    const blocked = evidence.filter(x => x.status === 'BLOCK' || x.unsafe).map(x => x.kind);
    const status = laneStatus(evidence);
    const nextVerb = status === 'BLOCK' ? 'repair blocked evidence before trusting this service lane' : status === 'REVIEW' ? 'refresh stale or review evidence before accepting a release' : 'run the local verifier and hand the service to the next reviewer';
    const safeCommands = [`node src/agent-tools/service-fleet-board.mjs --token ${id} --since-days ${sinceDays}`, `node src/agent-tools/service-audit-trail.mjs --token ${id}`, `node src/agent-tools/service-compliance-room.mjs --token ${id}`];
    return { ...identity(id), status, nextVerb, evidence, missing, stale, blocked, safeCommands };
  }).sort((a, b) => RANK[b.status] - RANK[a.status] || Number(a.tokenId) - Number(b.tokenId));
  const summary = { lanes: lanes.length, ready: lanes.filter(x => x.status === 'READY').length, review: lanes.filter(x => x.status === 'REVIEW').length, blocked: lanes.filter(x => x.status === 'BLOCK').length, missingEvidence: lanes.reduce((n, x) => n + x.missing.length, 0) };
  const status = summary.blocked ? 'BLOCK' : summary.review || summary.missingEvidence ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceFleetBoard.v1', generatedAt: now.toISOString(), selector: ids.length === 1 ? `token-${ids[0]}` : `tokens-${ids.join('-')}`, sinceDays, status, summary, lanes, newVerb: 'owners and builders can compare a Normie service fleet and choose the next safe repair queue', boundary: 'Offline local fleet comparison only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateFleetBoard(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = writeBoard(packet, out);
  return packet;
}
export function validateFleetBoard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceFleetBoard.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push('bad token id');
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    for (const row of lane.evidence || []) if (row.source && (!/^[a-f0-9]{64}$/.test(row.sha256) || row.bytes < 1)) errors.push(`bad evidence hash ${lane.tokenId}/${row.kind}`);
    if ((lane.safeCommands || []).some(cmd => UNSAFE.test(cmd))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  return errors;
}
function markdown(p) { return [`# Normies service fleet board`, ``, `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, ``, p.newVerb, ``, p.boundary, ``, `| Normie | Status | Missing | Stale | Blocked | Next verb |`, `|---|---|---:|---:|---:|---|`, ...p.lanes.map(x => `| ${x.name} (#${x.tokenId}) | ${x.status} | ${x.missing.length} | ${x.stale.length} | ${x.blocked.length} | ${x.nextVerb} |`), ``, `## Safe commands`, ...p.lanes.flatMap(x => [`### ${x.name} (#${x.tokenId})`, ...x.safeCommands.map(c => `- \`${c}\``)]), ``, 'Local only. Review BLOCK and REVIEW lanes before any live service action.', ``].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service fleet board</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service fleet board</h1><p>Status: <b class="${p.status}">${p.status}</b></p><p>${esc(p.newVerb)}</p><table><tr><th>Normie</th><th>Status</th><th>Missing</th><th>Stale</th><th>Blocked</th><th>Next verb</th></tr>${p.lanes.map(x => `<tr><td>${esc(x.name)} (#${x.tokenId})</td><td class="${x.status}">${x.status}</td><td>${x.missing.length}</td><td>${x.stale.length}</td><td>${x.blocked.length}</td><td>${esc(x.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(p) { const rows = [['tokenId','name','status','missing','stale','blocked','nextVerb']]; for (const x of p.lanes) rows.push([x.tokenId,x.name,x.status,x.missing.join(';'),x.stale.join(';'),x.blocked.join(';'),x.nextVerb]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeBoard(p, root) { const dir = path.join(root, p.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'fleet-board.json'), JSON.stringify(p, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'fleet-board.md'), markdown(p)); fs.writeFileSync(path.join(dir, 'fleet-board.csv'), csvText(p)); fs.writeFileSync(path.join(dir, 'index.html'), html(p)); fs.writeFileSync(path.join(dir, 'verify-fleet-board.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("fleet-board.json","utf8")); const ok=p.schema==="normies.serviceFleetBoard.v1"&&p.lanes.length>0&&p.lanes.every(x=>["READY","REVIEW","BLOCK"].includes(x.status)); if(!ok) process.exit(1); console.log("PASS",p.status,p.summary.lanes,"lanes",p.summary.missingEvidence,"missing evidence");\'\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'README.md'), '# Service fleet board\n\nRun `./verify-fleet-board.sh` to validate the local comparison packet.\n'); return rel(dir); }
function usage() { console.log('Usage: node src/agent-tools/service-fleet-board.mjs --token <id> | --tokens <id,id> | --recent <N> [--since-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const packet = buildFleetBoard({ ids: selectedIds(opts), sinceDays: opts.sinceDays, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_FLEET_BOARD ${packet.status} lanes=${packet.summary.lanes} ready=${packet.summary.ready} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

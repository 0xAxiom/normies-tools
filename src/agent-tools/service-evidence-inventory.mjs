#!/usr/bin/env node
/**
 * Inventory local Normie service evidence by lane.
 *
 * It answers a first-use question the other packet tools do not: which service
 * lanes have evidence, how fresh is it, and what should be rerun next?
 * Local-only. No RPC, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-evidence-inventories');
const PACKETS = [
  ['launch', 'service-launch-readiness', 'launch-readiness.json'],
  ['approval', 'service-approval-rooms', 'approval-room.json'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json'],
  ['support', 'service-support-desks', 'support-desk.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
  ['release', 'service-release-rooms', 'release-room.json'],
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['risk', 'service-risk-registers', 'risk-register.json'],
  ['client', 'service-client-kits', 'client-kit.json'],
  ['testbench', 'service-testbenches', 'testbench.json'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const STATUS_RANK = { BLOCK: 0, MISSING: 1, REVIEW: 2, READY: 3 };
const exists = p => fs.existsSync(p);
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };

export function parseArgs(argv) {
  const o = { token: null, recent: null, maxAgeDays: 30, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--recent') { o.recent = Number(value(argv, ++i, a)); if (!Number.isInteger(o.recent) || o.recent < 1 || o.recent > 100) throw new Error('--recent must be an integer from 1 to 100'); }
    else if (a === '--max-age-days') { o.maxAgeDays = Number(value(argv, ++i, a)); if (!Number.isFinite(o.maxAgeDays) || o.maxAgeDays < 0) throw new Error('--max-age-days must be non-negative'); }
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && o.token && o.recent) throw new Error('Choose exactly one selector: --token or --recent');
  if (!o.help && !o.token && !o.recent) throw new Error('Choose a selector: --token or --recent');
  return o;
}

function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function unsafeText(body) {
  return String(body).split(/\r?\n/).some(line => {
    if (/\b(?:no|not|never|without|does not|do not|don't)\b/i.test(line)) return false;
    return UNSAFE.test(line);
  });
}
function tokenFromPath(p) {
  const match = p.match(/(?:^|[^0-9])token[-_]?([0-9]{1,4})(?:[^0-9]|$)/i);
  return match ? match[1] : null;
}
function packetRecord(tokenId, kind, source, now, maxAgeDays) {
  if (!source) return { kind, status: 'MISSING', source: null, generatedAt: null, ageDays: null, sha256: null, unsafe: false };
  const body = read(source); let data = null; try { data = JSON.parse(body); } catch { data = {}; }
  const generated = data.generatedAt || data.createdAt || fs.statSync(source).mtime.toISOString();
  const ageDays = Math.max(0, (now.getTime() - new Date(generated).getTime()) / 86400000);
  const unsafe = unsafeText(body);
  const status = unsafe ? 'BLOCK' : statusOf(data, body);
  return { kind, status, source: rel(source), generatedAt: generated, ageDays: Number(ageDays.toFixed(2)), stale: ageDays > maxAgeDays, sha256: sha(body), unsafe };
}
function latestFor(tokenId, dir, file) {
  const root = path.join(DATA, dir); if (!exists(root)) return null;
  const candidates = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name === file && tokenFromPath(full) === tokenId) candidates.push(full);
    }
  }
  walk(root);
  return candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
}
function scanTokens() {
  const ids = new Set();
  for (const [, dir] of PACKETS) {
    const root = path.join(DATA, dir); if (!exists(root)) continue;
    function walk(current) {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        const id = tokenFromPath(full); if (id) ids.add(id);
      }
    }
    walk(root);
  }
  return [...ids].sort((a, b) => Number(a) - Number(b));
}
export function buildInventory({ tokenIds, now = new Date(), maxAgeDays = 30 }) {
  const lanes = tokenIds.map(tokenId => {
    const packets = PACKETS.map(([kind, dir, file]) => packetRecord(tokenId, kind, latestFor(tokenId, dir, file), now, maxAgeDays));
    const blocked = packets.filter(p => p.status === 'BLOCK' || p.unsafe);
    const missing = packets.filter(p => p.status === 'MISSING');
    const stale = packets.filter(p => p.stale);
    const review = packets.filter(p => p.status === 'REVIEW');
    const status = blocked.length ? 'BLOCK' : missing.length || stale.length || review.length ? 'REVIEW' : 'READY';
    const first = blocked[0] || missing[0] || stale[0] || review[0];
    const nextVerb = blocked.length ? `repair blocked ${first.kind} evidence for token ${tokenId}` : missing.length ? `generate missing ${first.kind} evidence for token ${tokenId}` : stale.length ? `refresh stale ${first.kind} evidence for token ${tokenId}` : review.length ? `review ${first.kind} evidence for token ${tokenId}` : `reverify the complete service evidence set for token ${tokenId}`;
    return { tokenId, status, nextVerb, packets, summary: { present: packets.filter(p => p.source).length, missing: missing.length, stale: stale.length, blocked: blocked.length, review: review.length }, localOnly: true };
  });
  const packetCount = lanes.reduce((n, l) => n + l.summary.present, 0);
  const inventory = { schema: 'normies.serviceEvidenceInventory.v1', generatedAt: now.toISOString(), maxAgeDays, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length, packets: packetCount }, lanes, boundary: 'Offline service evidence inventory only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.', localOnly: true };
  const errors = validateInventory(inventory); if (errors.length) throw new Error(errors.join('; '));
  return inventory;
}
export function validateInventory(inventory) {
  const errors = [];
  if (inventory?.schema !== 'normies.serviceEvidenceInventory.v1') errors.push('bad schema');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(inventory?.status)) errors.push('bad status');
  if (!Array.isArray(inventory?.lanes)) errors.push('lanes required');
  for (const lane of inventory?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad tokenId ${lane.tokenId}`);
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    for (const packet of lane.packets || []) {
      if (!['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(packet.status)) errors.push(`bad packet status ${lane.tokenId}/${packet.kind}`);
      if (packet.source && !/^[a-f0-9]{64}$/.test(packet.sha256)) errors.push(`bad hash ${lane.tokenId}/${packet.kind}`);
      if (packet.unsafe && packet.status !== 'BLOCK') errors.push(`unsafe packet not blocked ${lane.tokenId}/${packet.kind}`);
    }
  }
  return errors;
}
function markdown(i) { const lines = ['# Normies service evidence inventory', '', `Status: **${i.status}**`, `Generated: ${i.generatedAt}`, `Freshness threshold: ${i.maxAgeDays} days`, '', i.boundary, '', `Lanes: ${i.summary.lanes} | Ready: ${i.summary.ready} | Review: ${i.summary.review} | Blocked: ${i.summary.blocked} | Packets: ${i.summary.packets}`, '', '| Token | Status | Present | Missing | Stale | Blocked | Next verb |', '|---:|---|---:|---:|---:|---:|---|']; for (const l of i.lanes) lines.push(`| ${l.tokenId} | ${l.status} | ${l.summary.present} | ${l.summary.missing} | ${l.summary.stale} | ${l.summary.blocked} | ${l.nextVerb} |`); lines.push('', '## Packet detail', ''); for (const l of i.lanes) { lines.push(`### Token ${l.tokenId}`, '', '| Kind | Status | Age days | Evidence |', '|---|---|---:|---|', ...l.packets.map(p => `| ${p.kind} | ${p.status} | ${p.ageDays ?? '-'} | ${p.source || 'missing'} |`), ''); } return `${lines.join('\n')}\n`; }
function html(i) { return `<!doctype html><meta charset="utf-8"><title>Normies service evidence inventory</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service evidence inventory</h1><p>Status: <b class="${esc(i.status)}">${esc(i.status)}</b> | ${esc(i.generatedAt)} | max age ${esc(i.maxAgeDays)} days</p><p>${esc(i.boundary)}</p><table><tr><th>Token</th><th>Status</th><th>Present</th><th>Missing</th><th>Stale</th><th>Blocked</th><th>Next verb</th></tr>${i.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${esc(l.status)}">${esc(l.status)}</td><td>${l.summary.present}</td><td>${l.summary.missing}</td><td>${l.summary.stale}</td><td>${l.summary.blocked}</td><td>${esc(l.nextVerb)}</td></tr>`).join('')}</table>${i.lanes.map(l => `<h2>Token #${esc(l.tokenId)}</h2><table><tr><th>Kind</th><th>Status</th><th>Age days</th><th>Evidence</th></tr>${l.packets.map(p => `<tr><td>${esc(p.kind)}</td><td class="${esc(p.status)}">${esc(p.status)}</td><td>${esc(p.ageDays ?? '-')}</td><td>${esc(p.source || 'missing')}</td></tr>`).join('')}</table>`).join('')}`; }
function csvText(i) { const rows = [['tokenId','laneStatus','nextVerb','kind','packetStatus','ageDays','stale','unsafe','source'], ...i.lanes.flatMap(l => l.packets.map(p => [l.tokenId,l.status,l.nextVerb,p.kind,p.status,p.ageDays ?? '',p.stale ?? false,p.unsafe,p.source || '']))]; return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`; }
function write(p, body, mode) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); }
export function writeInventory(inventory, outRoot, selector) { const dir = path.join(outRoot, selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n'); write(path.join(dir, 'inventory.md'), markdown(inventory)); write(path.join(dir, 'inventory.csv'), csvText(inventory)); write(path.join(dir, 'index.html'), html(inventory)); write(path.join(dir, 'verify-inventory.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("inventory.json","utf8")); const ok=p.schema==="normies.serviceEvidenceInventory.v1"&&p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status)&&l.packets.every(x=>!x.source||/^[a-f0-9]{64}$/.test(x.sha256))); if(!ok) process.exit(1); console.log("PASS evidence inventory",p.status,p.summary.lanes,"lanes");\'\n', 0o755); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-evidence-inventory.mjs --token <id> | --recent <N> [--max-age-days N] [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const ids = opts.token ? [opts.token] : scanTokens().slice(-opts.recent); const inventory = buildInventory({ tokenIds: ids, maxAgeDays: opts.maxAgeDays }); const selector = opts.token ? `token-${opts.token}` : `recent-${opts.recent}`; inventory.outputDir = rel(writeInventory(inventory, opts.out, selector)); console.log(opts.json ? JSON.stringify(inventory, null, 2) : `SERVICE_EVIDENCE_INVENTORY ${inventory.status} lanes=${inventory.summary.lanes} packets=${inventory.summary.packets} output=${inventory.outputDir}`); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

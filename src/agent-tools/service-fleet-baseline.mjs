#!/usr/bin/env node
/**
 * Freeze a local Normie service fleet into a portable evidence baseline.
 *
 * The baseline is a dated, hash-bound snapshot for before/after review. It
 * grants no wallet, signer, facilitator, custody, spend, deployment, posting,
 * or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DEFAULT_DATA, 'service-fleet-baselines');
const SOURCES = [
  ['control-tower', 'service-control-towers', 'control-tower.json'],
  ['lifecycle', 'service-lifecycle-replays', 'lifecycle-replay.json'],
  ['release', 'service-release-rooms', 'release-room.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
  ['approval', 'service-approval-rooms', 'approval-room.json'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json'],
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['risk', 'service-risk-registers', 'risk-register.json'],
];
const STATUS_ORDER = { BLOCK: 4, REVIEW: 3, READY: 2, MISSING: 1, UNKNOWN: 0 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = file => fs.existsSync(file);
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = raw => { if (!/^\d+$/.test(String(raw)) || Number(raw) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(raw)); };
const count = raw => { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--recent must be an integer from 1 to 1000'); return n; };

export function parseArgs(argv) {
  const opts = { token: null, recent: null, data: DEFAULT_DATA, out: DEFAULT_OUT, staleDays: 30, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--token') opts.token = token(value(argv, ++i, arg));
    else if (arg === '--recent') opts.recent = count(value(argv, ++i, arg));
    else if (arg === '--data') opts.data = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--stale-days') { const n = Number(value(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 3650) throw new Error('--stale-days must be an integer from 1 to 3650'); opts.staleDays = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.token) === (opts.recent !== null)) throw new Error('Choose exactly one selector: --token or --recent');
  return opts;
}

function tokenFromDir(name) {
  const match = name.match(/(?:^|[-_])token[-_](\d+)(?:[-_]|$)/i);
  return match ? token(match[1]) : null;
}
function parseJson(file) { try { return JSON.parse(read(file)); } catch { return null; } }
function statusOf(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || data?.result || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body)) return 'REVIEW';
  if (/READY|PASS|APPROVE|ACCEPT/.test(raw)) return 'READY';
  return 'UNKNOWN';
}
function activeUnsafe(body) {
  return String(body).split(/\r?\n/).some(line => {
    if (/\b(?:no|not|never|without|does not|do not|don't)\b/i.test(line)) return false;
    return UNSAFE.test(line);
  });
}
function newestFile(dataDir, dirName, fileName, tokenId) {
  const base = path.join(dataDir, dirName);
  if (!exists(base)) return null;
  const dirs = fs.readdirSync(base).filter(name => tokenFromDir(name) === tokenId).sort().reverse();
  for (const dir of dirs) { const file = path.join(base, dir, fileName); if (exists(file)) return file; }
  return null;
}

export function collectFleet({ dataDir = DEFAULT_DATA, tokenId = null, now = new Date(), staleDays = 30 } = {}) {
  const cutoff = now.getTime() - staleDays * 86400000;
  const byToken = new Map();
  for (const [kind, dirName, fileName] of SOURCES) {
    const base = path.join(dataDir, dirName);
    if (!exists(base)) continue;
    for (const dir of fs.readdirSync(base)) {
      const id = tokenFromDir(dir);
      if (!id || (tokenId && id !== tokenId)) continue;
      const file = path.join(base, dir, fileName);
      if (!exists(file)) continue;
      const body = read(file); const data = parseJson(file);
      const generatedAt = data?.generatedAt || data?.timestamp || null;
      const modifiedAt = generatedAt || fs.statSync(file).mtime.toISOString();
      const row = { kind, source: path.relative(dataDir, file).replaceAll(path.sep, '/'), status: statusOf(data, body), bytes: Buffer.byteLength(body), sha256: sha256(body), unsafe: activeUnsafe(body), modifiedAt, stale: Number.isFinite(Date.parse(modifiedAt)) && Date.parse(modifiedAt) < cutoff };
      if (!byToken.has(id)) byToken.set(id, []);
      byToken.get(id).push(row);
    }
  }
  return [...byToken.entries()].map(([id, packets]) => {
    const status = packets.some(p => p.status === 'BLOCK' || p.unsafe) ? 'BLOCK' : packets.some(p => p.status === 'REVIEW') ? 'REVIEW' : packets.length ? 'READY' : 'MISSING';
    const newestAt = packets.map(p => Date.parse(p.modifiedAt || '')).filter(Number.isFinite).sort((a, b) => b - a)[0] || 0;
    return { tokenId: id, status, stale: packets.some(p => p.stale), packets: packets.sort((a, b) => STATUS_ORDER[b.status] - STATUS_ORDER[a.status] || a.kind.localeCompare(b.kind)), packetCount: packets.length, blockedPackets: packets.filter(p => p.status === 'BLOCK').length, unsafePackets: packets.filter(p => p.unsafe).length, newestAt: newestAt ? new Date(newestAt).toISOString() : null, sha256: sha256(JSON.stringify(packets)) };
  }).sort((a, b) => STATUS_ORDER[b.status] - STATUS_ORDER[a.status] || Number(b.stale) - Number(a.stale) || a.tokenId.localeCompare(b.tokenId));
}

export function buildBaseline({ lanes, selector, now = new Date(), staleDays = 30 }) {
  const packet = {
    schema: 'normies.serviceFleetBaseline.v1',
    generatedAt: now.toISOString(),
    selector,
    staleDays,
    status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW' || l.stale) ? 'REVIEW' : lanes.length ? 'READY' : 'MISSING',
    summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length, stale: lanes.filter(l => l.stale).length, packets: lanes.reduce((n, l) => n + l.packetCount, 0) },
    lanes,
    boundary: 'Offline service fleet baseline only. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateBaseline(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}
export function validateBaseline(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceFleetBaseline.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!['READY', 'REVIEW', 'BLOCK', 'MISSING'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.lanes)) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sha256 || '')) errors.push(`bad lane hash ${lane.tokenId}`);
    if (!Array.isArray(lane.packets)) errors.push(`packets required ${lane.tokenId}`);
    for (const p of lane.packets || []) {
      if (!['BLOCK', 'REVIEW', 'READY', 'MISSING', 'UNKNOWN'].includes(p.status)) errors.push(`bad packet status ${lane.tokenId}/${p.kind}`);
      if (!/^[a-f0-9]{64}$/.test(p.sha256 || '')) errors.push(`bad packet hash ${lane.tokenId}/${p.kind}`);
      if (p.unsafe) errors.push(`unsafe packet ${lane.tokenId}/${p.kind}`);
    }
  }
  if (!/no .*authority/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service fleet baseline', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Packets: ${packet.summary.packets} | Blocked: ${packet.summary.blocked} | Review: ${packet.summary.review} | Stale: ${packet.summary.stale}`, '', '## Frozen lanes', '', '| Token | Status | Stale | Packets | Blocked | Unsafe | Newest | SHA-256 |', '|---:|---|---|---:|---:|---:|---|---|'];
  for (const lane of packet.lanes) lines.push(`| #${lane.tokenId} | ${lane.status} | ${lane.stale ? 'yes' : 'no'} | ${lane.packetCount} | ${lane.blockedPackets} | ${lane.unsafePackets} | ${lane.newestAt || 'none'} | ${lane.sha256} |`);
  lines.push('', 'Each packet hash is a local evidence anchor. Re-run the baseline after a change and compare the JSON lanes before trusting a new state.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service fleet baseline</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service fleet baseline</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Status</th><th>Stale</th><th>Packets</th><th>Blocked</th><th>Unsafe</th><th>Newest</th><th>SHA-256</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${l.status}">${l.status}</td><td>${l.stale ? 'yes' : 'no'}</td><td>${l.packetCount}</td><td>${l.blockedPackets}</td><td>${l.unsafePackets}</td><td>${esc(l.newestAt || 'none')}</td><td><code>${esc(l.sha256)}</code></td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['tokenId','status','stale','packetCount','blockedPackets','unsafePackets','newestAt','sha256'], ...packet.lanes.map(l => [l.tokenId,l.status,l.stale,l.packetCount,l.blockedPackets,l.unsafePackets,l.newestAt || '',l.sha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
export function writeBaseline(packet, outRoot = DEFAULT_OUT) {
  const dir = path.join(outRoot, `${packet.generatedAt.replaceAll(/[:.]/g, '-')}-${packet.selector}`); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'baseline.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'baseline.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-baseline.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("baseline.json","utf8")); const ok=p.schema==="normies.serviceFleetBaseline.v1"&&p.localOnly&&Array.isArray(p.lanes)&&p.lanes.every(l=>/^[a-f0-9]{64}$/.test(l.sha256)&&l.packets.every(x=>/^[a-f0-9]{64}$/.test(x.sha256))); if(!ok) process.exit(1); console.log("PASS service fleet baseline",p.status,p.lanes.length,"lanes");\'\n', { mode: 0o755 });
  return dir;
}
function usage() { console.log('Usage: node src/agent-tools/service-fleet-baseline.mjs --token <id> | --recent <N> [--data DIR] [--stale-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const lanes = collectFleet({ dataDir: opts.data, tokenId: opts.token, staleDays: opts.staleDays });
      const selected = opts.recent === null ? lanes : lanes.slice(0, opts.recent);
      if (!selected.length) throw new Error('No local service evidence found for the selected scope');
      const packet = buildBaseline({ lanes: selected, selector: opts.token ? `token-${opts.token}` : `recent-${opts.recent}`, staleDays: opts.staleDays });
      packet.outputDir = rel(writeBaseline(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_FLEET_BASELINE ${packet.status} lanes=${packet.summary.lanes} packets=${packet.summary.packets} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

#!/usr/bin/env node
/**
 * Forecast local service commitment capacity by owner and due horizon.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-capacity');
const CLOSED = new Set(['CLOSED', 'COMPLETE', 'DONE']);
const PRIORITY = { P0: 0, P1: 1, P2: 2, P3: 3 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`cannot read JSON ${file}: ${error.message}`); } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function loadSnapshots(root, inputs) {
  const files = inputs?.length ? inputs : walk(root);
  if (!files.length) throw new Error('no commitment-ledger.json files found');
  return files.map(file => { const raw = fs.readFileSync(file, 'utf8'); const packet = JSON.parse(raw); if (packet.schema !== 'normies.serviceCommitmentLedger.v1') throw new Error(`invalid ledger schema ${file}`); return { file, raw, packet }; });
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, inputs: null, out: DEFAULT_OUT, now: null, horizonDays: 14, maxOwnerLoad: 4, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--inputs') opts.inputs = value(argv, ++i, arg).split(',').map(x => path.resolve(x));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--now') opts.now = new Date(value(argv, ++i, arg));
    else if (arg === '--horizon-days') opts.horizonDays = Number(value(argv, ++i, arg));
    else if (arg === '--max-owner-load') opts.maxOwnerLoad = Number(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(opts.horizonDays) || opts.horizonDays < 1) throw new Error('--horizon-days must be a positive integer');
  if (!Number.isInteger(opts.maxOwnerLoad) || opts.maxOwnerLoad < 1) throw new Error('--max-owner-load must be a positive integer');
  return opts;
}

function bucket(dueAt, now, horizonDays) {
  if (!dueAt) return 'undated';
  const due = new Date(dueAt).getTime();
  if (!Number.isFinite(due)) return 'undated';
  if (due < now.getTime()) return 'overdue';
  if (due <= now.getTime() + horizonDays * 86400000) return 'dueSoon';
  return 'later';
}
function rows(snapshots, now, horizonDays) {
  const seen = new Map();
  for (const snapshot of snapshots) for (const lane of snapshot.packet.lanes || []) for (const commitment of lane.commitments || []) {
    const status = String(commitment.status || lane.status || 'REVIEW').toUpperCase();
    if (CLOSED.has(status)) continue;
    const owner = commitment.owner || lane.owner || 'unassigned';
    const key = `${lane.tokenId}:${commitment.id}`;
    const row = { key, tokenId: String(lane.tokenId), normieName: lane.normieName || `Normie #${lane.tokenId}`, id: String(commitment.id), title: commitment.title || commitment.id, owner, priority: String(commitment.priority || 'P2').toUpperCase(), status, dueAt: commitment.dueAt || null, command: String(commitment.command || ''), proof: commitment.proof || null, bucket: bucket(commitment.dueAt, now, horizonDays), sourcePath: rel(snapshot.file), sourceSha256: sha256(snapshot.raw) };
    seen.set(key, row);
  }
  return [...seen.values()];
}

export function buildCapacityPlan({ snapshots, now = new Date(), horizonDays = 14, maxOwnerLoad = 4 }) {
  if (!Array.isArray(snapshots) || !snapshots.length) throw new Error('snapshots are required');
  const queue = rows(snapshots, now, horizonDays).sort((a, b) => (a.bucket === 'overdue' ? -1 : 1) - (b.bucket === 'overdue' ? -1 : 1) || (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9) || a.owner.localeCompare(b.owner) || a.key.localeCompare(b.key));
  const grouped = new Map();
  for (const item of queue) { if (!grouped.has(item.owner)) grouped.set(item.owner, []); grouped.get(item.owner).push(item); }
  const owners = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([owner, items]) => {
    const counts = { overdue: items.filter(x => x.bucket === 'overdue').length, dueSoon: items.filter(x => x.bucket === 'dueSoon').length, later: items.filter(x => x.bucket === 'later').length, undated: items.filter(x => x.bucket === 'undated').length };
    return { owner, load: items.length, capacity: maxOwnerLoad, remaining: Math.max(0, maxOwnerLoad - items.length), status: items.length > maxOwnerLoad ? 'OVERLOAD' : items.length === maxOwnerLoad ? 'FULL' : 'AVAILABLE', counts, keys: items.map(x => x.key) };
  });
  const summary = { commitments: queue.length, owners: owners.length, overdue: queue.filter(x => x.bucket === 'overdue').length, dueSoon: queue.filter(x => x.bucket === 'dueSoon').length, later: queue.filter(x => x.bucket === 'later').length, undated: queue.filter(x => x.bucket === 'undated').length, overloadedOwners: owners.filter(x => x.status === 'OVERLOAD').length, fullOwners: owners.filter(x => x.status === 'FULL').length };
  const packet = { schema: 'normies.serviceCommitmentCapacity.v1', generatedAt: now.toISOString(), horizonDays, maxOwnerLoad, status: summary.overdue || summary.overloadedOwners ? 'REVIEW' : 'READY', summary, owners, queue, newVerb: 'Operators can forecast commitment load by owner and route overdue work before opening a live workflow.', boundary: 'Offline capacity forecast only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true, sources: snapshots.map(x => ({ path: rel(x.file), sha256: sha256(x.raw) })) };
  const errors = validateCapacityPlan(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateCapacityPlan(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentCapacity.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  if (!['READY', 'REVIEW'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.queue) || packet.summary?.commitments !== packet.queue.length) errors.push('queue summary mismatch');
  if (!Array.isArray(packet?.owners) || packet.summary?.owners !== packet.owners.length) errors.push('owner summary mismatch');
  for (const item of packet?.queue || []) { if (!item.owner || !['overdue', 'dueSoon', 'later', 'undated'].includes(item.bucket)) errors.push(`invalid queue row ${item.key}`); if (UNSAFE.test(JSON.stringify(item))) errors.push(`unsafe queue row ${item.key}`); }
  for (const owner of packet?.owners || []) if (owner.load !== owner.keys.length || owner.capacity < 1) errors.push(`invalid owner row ${owner.owner}`);
  return errors;
}

function markdown(packet) { const s = packet.summary; const lines = ['# Normies service commitment capacity forecast', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, `Horizon: ${packet.horizonDays} days | Owner capacity: ${packet.maxOwnerLoad}`, '', `**New verb:** ${packet.newVerb}`, '', packet.boundary, '', `Commitments: ${s.commitments} | Owners: ${s.owners} | Overdue: ${s.overdue} | Due soon: ${s.dueSoon} | Later: ${s.later} | Undated: ${s.undated} | Overloaded owners: ${s.overloadedOwners}`, '', '## Owner capacity', '', '| Owner | Load | Capacity | Remaining | Status | Overdue | Due soon | Later | Undated |', '|---|---:|---:|---:|---|---:|---:|---:|---:|']; for (const owner of packet.owners) lines.push(`| ${owner.owner} | ${owner.load} | ${owner.capacity} | ${owner.remaining} | ${owner.status} | ${owner.counts.overdue} | ${owner.counts.dueSoon} | ${owner.counts.later} | ${owner.counts.undated} |`); lines.push('', '## Commitment queue', '', '| Rank | Bucket | Priority | Owner | Normie | Commitment | Due | Status |', '|---:|---|---|---|---|---|---|---|'); packet.queue.forEach((item, i) => lines.push(`| ${i + 1} | ${item.bucket} | ${item.priority} | ${item.owner} | ${item.normieName} (#${item.tokenId}) | ${item.title} | ${item.dueAt || 'undated'} | ${item.status} |`)); lines.push('', 'Commands remain local-only suggestions. Run the generated verifier before trusting the packet.', ''); return lines.join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment capacity</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.OVERLOAD,.overdue{color:#f88}.FULL,.dueSoon{color:#fc6}.AVAILABLE,.later{color:#8f8}</style><h1>Normies service commitment capacity forecast</h1><p>Status: <b>${esc(packet.status)}</b> | Horizon: ${packet.horizonDays} days | Owner capacity: ${packet.maxOwnerLoad}</p><p>${esc(packet.boundary)}</p><h2>Owner capacity</h2><table><tr><th>Owner</th><th>Load</th><th>Capacity</th><th>Remaining</th><th>Status</th><th>Overdue</th><th>Due soon</th><th>Later</th><th>Undated</th></tr>${packet.owners.map(x => `<tr><td>${esc(x.owner)}</td><td>${x.load}</td><td>${x.capacity}</td><td>${x.remaining}</td><td class="${esc(x.status)}">${esc(x.status)}</td><td>${x.counts.overdue}</td><td>${x.counts.dueSoon}</td><td>${x.counts.later}</td><td>${x.counts.undated}</td></tr>`).join('')}</table><h2>Commitment queue</h2><table><tr><th>#</th><th>Bucket</th><th>Priority</th><th>Owner</th><th>Normie</th><th>Commitment</th><th>Due</th><th>Status</th></tr>${packet.queue.map((x, i) => `<tr><td>${i + 1}</td><td class="${esc(x.bucket)}">${esc(x.bucket)}</td><td>${esc(x.priority)}</td><td>${esc(x.owner)}</td><td>${esc(x.normieName)} (#${esc(x.tokenId)})</td><td>${esc(x.title)}</td><td>${esc(x.dueAt || 'undated')}</td><td>${esc(x.status)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['rank','bucket','priority','owner','key','tokenId','normieName','title','dueAt','status','sourcePath','sourceSha256'], ...packet.queue.map((x, i) => [i + 1, x.bucket, x.priority, x.owner, x.key, x.tokenId, x.normieName, x.title, x.dueAt || '', x.status, x.sourcePath, x.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-capacity.json","utf8")); const ok=p.schema==="normies.serviceCommitmentCapacity.v1"&&p.localOnly===true&&/does not authorize/i.test(p.boundary)&&p.summary.commitments===p.queue.length&&p.summary.owners===p.owners.length&&!p.queue.some(x=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(x))); if(!ok) process.exit(1); console.log("PASS commitment capacity",p.status,"owners="+p.summary.owners,"commitments="+p.summary.commitments);\'\n'; }
export function writeCapacityPlan(packet, out = DEFAULT_OUT) { const dir = path.join(out, `capacity-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-capacity.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-capacity.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-capacity.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-capacity.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-capacity.mjs [--root DIR | --inputs FILE,FILE] [--horizon-days N] [--max-owner-load N] [--now ISO] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildCapacityPlan({ snapshots: loadSnapshots(opts.root, opts.inputs), now: opts.now || new Date(), horizonDays: opts.horizonDays, maxOwnerLoad: opts.maxOwnerLoad }); const dir = writeCapacityPlan(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_CAPACITY ${packet.status} owners=${packet.summary.owners} commitments=${packet.summary.commitments} overloaded=${packet.summary.overloadedOwners} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

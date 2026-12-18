#!/usr/bin/env node
/**
 * Turn a saved service commitment review into an owner-routed operations room.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-ops-rooms');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`cannot read JSON ${file}: ${error.message}`); } }
function findReview(root) {
  if (root.endsWith('.json')) return root;
  const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(root, x.name)).sort() : [];
  const files = dirs.map(dir => path.join(dir, 'commitment-review.json')).filter(fs.existsSync);
  if (!files.length) throw new Error('no commitment-review.json found');
  return files.at(-1);
}

export function parseArgs(argv) {
  const opts = { review: null, root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--review') opts.review = path.resolve(value(argv, ++i, arg));
    else if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function urgency(item) {
  if (item.latest?.status === 'BLOCK' || item.direction === 'degrading') return 'P0';
  if (item.overdue || item.latest?.status === 'REVIEW') return 'P1';
  return item.priority || 'P2';
}
function nextVerb(item) {
  if (item.latest?.status === 'BLOCK') return 'repair evidence';
  if (item.direction === 'degrading') return 'inspect trajectory';
  if (item.overdue) return 'verify overdue receipt';
  if (item.latest?.status === 'REVIEW') return 'review owner evidence';
  return 'schedule local check';
}
function ownerRoom(owner, items) {
  const queue = items.map((item, index) => ({ order: index + 1, key: item.key, tokenId: item.tokenId, normieName: item.normieName, title: item.title, status: item.latest.status, priority: item.priority, urgency: urgency(item), direction: item.direction, overdue: item.overdue, reason: item.reason, nextVerb: nextVerb(item), owner, safeCommand: `node src/agent-tools/service-commitment-review.mjs --help`, sourcePath: item.latest.sourcePath, sourceSha256: item.latest.sourceSha256 }));
  return { owner, commitments: queue.length, p0: queue.filter(x => x.urgency === 'P0').length, p1: queue.filter(x => x.urgency === 'P1').length, queue };
}

export function buildOpsRoom({ review, now = new Date() }) {
  if (review?.schema !== 'normies.serviceCommitmentReview.v1') throw new Error('unsupported commitment review schema');
  if (!review.localOnly || !/does not authorize/i.test(review.boundary || '')) throw new Error('review boundary is missing');
  if (!Array.isArray(review.queue) || !review.queue.length) throw new Error('review queue is empty');
  const grouped = new Map();
  for (const item of review.queue) { const owner = item.owner || 'unassigned'; if (!grouped.has(owner)) grouped.set(owner, []); grouped.get(owner).push(item); }
  const owners = [...grouped.keys()].sort((a, b) => a.localeCompare(b)).map(owner => ownerRoom(owner, grouped.get(owner)));
  const queue = owners.flatMap(room => room.queue);
  const summary = { commitments: queue.length, owners: owners.length, p0: queue.filter(x => x.urgency === 'P0').length, p1: queue.filter(x => x.urgency === 'P1').length, overdue: queue.filter(x => x.overdue).length, blocked: queue.filter(x => x.status === 'BLOCK').length, degrading: queue.filter(x => x.direction === 'degrading').length };
  const packet = {
    schema: 'normies.serviceCommitmentOpsRoom.v1', generatedAt: now.toISOString(), status: summary.p0 ? 'HOLD' : summary.p1 ? 'REVIEW' : 'READY',
    source: { schema: review.schema, generatedAt: review.generatedAt || null, path: review.outputDir || null, sha256: sha256(JSON.stringify(review)) },
    summary, owners, queue,
    newVerb: 'Operators can open an owner-routed commitment room and run the next safe local verification without scanning every review row.',
    boundary: 'Offline operations room only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.',
    localOnly: true,
  };
  const errors = validateOpsRoom(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateOpsRoom(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentOpsRoom.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.boundary || '')) errors.push('negative authority boundary required');
  if (!['HOLD', 'REVIEW', 'READY'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.owners) || !packet.owners.length) errors.push('owners required');
  if (!Array.isArray(packet?.queue) || packet.summary?.commitments !== packet.queue.length) errors.push('queue summary mismatch');
  for (const row of packet?.queue || []) {
    if (!row.owner || !row.key || !['P0', 'P1', 'P2', 'P3'].includes(row.urgency)) errors.push(`invalid queue row ${row.key}`);
    if (!['repair evidence', 'inspect trajectory', 'verify overdue receipt', 'review owner evidence', 'schedule local check'].includes(row.nextVerb)) errors.push(`invalid next verb ${row.key}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe queue row ${row.key}`);
  }
  return errors;
}

function markdown(packet) {
  const s = packet.summary;
  const lines = ['# Normies service commitment operations room', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.boundary, '', `Commitments: ${s.commitments} | Owners: ${s.owners} | P0: ${s.p0} | P1: ${s.p1} | Overdue: ${s.overdue} | Blocked: ${s.blocked} | Degrading: ${s.degrading}`, '', '## Owner rooms', ''];
  for (const room of packet.owners) { lines.push(`### ${room.owner}`, '', `Commitments: ${room.commitments} | P0: ${room.p0} | P1: ${room.p1}`, '', '| Order | Urgency | Normie | Commitment | Status | Direction | Next verb |', '|---:|---|---|---|---|---|---|'); for (const row of room.queue) lines.push(`| ${row.order} | ${row.urgency} | ${row.normieName} (#${row.tokenId}) | ${row.title} | ${row.status} | ${row.direction} | ${row.nextVerb} |`); lines.push(''); }
  lines.push('Commands in this room are local-only verification suggestions. Run the generated verifier before trusting the packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment operations room</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2,.P3{color:#8f8}</style><h1>Normies service commitment operations room</h1><p>Status: <b>${esc(packet.status)}</b> | Commitments: ${packet.summary.commitments} | Owners: ${packet.summary.owners}</p><p>${esc(packet.boundary)}</p>${packet.owners.map(room => `<h2>${esc(room.owner)}</h2><p>Commitments: ${room.commitments} | P0: ${room.p0} | P1: ${room.p1}</p><table><tr><th>#</th><th>Urgency</th><th>Normie</th><th>Commitment</th><th>Status</th><th>Direction</th><th>Next verb</th></tr>${room.queue.map(row => `<tr><td>${row.order}</td><td class="${esc(row.urgency)}">${esc(row.urgency)}</td><td>${esc(row.normieName)} (#${esc(row.tokenId)})</td><td>${esc(row.title)}</td><td>${esc(row.status)}</td><td>${esc(row.direction)}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table>`).join('')}`; }
function csvText(packet) { return [['owner','order','urgency','key','tokenId','normieName','title','status','direction','overdue','reason','nextVerb','sourcePath','sourceSha256'], ...packet.queue.map(row => [row.owner,row.order,row.urgency,row.key,row.tokenId,row.normieName,row.title,row.status,row.direction,row.overdue,row.reason,row.nextVerb,row.sourcePath,row.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-ops-room.json","utf8")); const ok=p.schema==="normies.serviceCommitmentOpsRoom.v1"&&p.localOnly===true&&/does not authorize/i.test(p.boundary)&&p.summary.commitments===p.queue.length&&p.queue.length>0&&!p.queue.some(x=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(x))); if(!ok) process.exit(1); console.log("PASS commitment ops room",p.status,"owners="+p.summary.owners,"commitments="+p.summary.commitments);\'\n'; }

export function writeOpsRoom(packet, out = DEFAULT_OUT) { const dir = path.join(out, `ops-room-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-ops-room.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-ops-room.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-ops-room.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-ops-room.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-ops-room.mjs [--review FILE|--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const file = opts.review || findReview(opts.root); const review = readJson(file); const packet = buildOpsRoom({ review }); const dir = writeOpsRoom(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_OPS_ROOM ${packet.status} owners=${packet.summary.owners} commitments=${packet.summary.commitments} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

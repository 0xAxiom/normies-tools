#!/usr/bin/env node
/**
 * Turn local service commitment ledgers into an SLA review packet.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-slas');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const COMPLETE = new Set(['CLOSED', 'COMPLETE', 'DONE']);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function positive(value, flag, max) { const n = Number(value); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, horizon: 7, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--horizon') opts.horizon = positive(value(argv, ++i, arg), '--horizon', 90);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(x => x.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}
function parseDay(value) { if (!value) return null; const day = new Date(`${String(value).slice(0, 10)}T00:00:00Z`); return Number.isNaN(day.getTime()) ? null : day; }
function classification(due, status, now, horizon) {
  if (COMPLETE.has(String(status || '').toUpperCase())) return 'complete';
  const day = parseDay(due);
  if (!day) return 'undated';
  const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
  const delta = Math.ceil((day - today) / 86400000);
  return delta < 0 ? 'overdue' : delta <= horizon ? 'dueSoon' : 'later';
}

export function buildSla({ ledgers, now = new Date(), horizon = 7 }) {
  const rows = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).flatMap(lane => (lane.commitments || []).map(commitment => {
    const status = String(commitment.status ?? lane.status ?? 'OPEN').toUpperCase();
    return { ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId ?? 'unknown'), status, laneStatus: lane.status, bucket: classification(commitment.due, status, now, horizon), sourcePath: rel(file), sourceSha256: sha256(raw) };
  })));
  const rank = { overdue: 0, dueSoon: 1, undated: 2, later: 3, complete: 4 };
  rows.sort((a, b) => rank[a.bucket] - rank[b.bucket] || String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.tokenId).localeCompare(String(b.tokenId)));
  const active = rows.filter(row => row.bucket !== 'complete');
  const owners = Object.fromEntries([...new Set(active.map(row => row.owner || 'unassigned'))].sort().map(owner => [owner, active.filter(row => (row.owner || 'unassigned') === owner).length]));
  const summary = { commitments: rows.length, active: active.length, overdue: rows.filter(row => row.bucket === 'overdue').length, dueSoon: rows.filter(row => row.bucket === 'dueSoon').length, undated: rows.filter(row => row.bucket === 'undated').length, complete: rows.filter(row => row.bucket === 'complete').length, owners };
  const status = rows.some(row => UNSAFE.test(JSON.stringify(row))) ? 'BLOCK' : summary.overdue || summary.undated ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceCommitmentSla.v1', generatedAt: now.toISOString(), horizonDays: horizon, status, summary, rows, sources: ledgers.map(({ file, raw }) => ({ path: rel(file), sha256: sha256(raw) })), newVerb: 'Operators can review service commitment SLA risk by overdue work, due horizon, and owner load before choosing a safe rerun.', safeBoundary: 'Offline SLA review only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateSla(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateSla(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentSla.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.rows)) errors.push('rows required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId)) || !row.id || !['overdue', 'dueSoon', 'undated', 'later', 'complete'].includes(row.bucket)) errors.push(`invalid row ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.id}`);
  }
  for (const source of packet?.sources || []) if (!/^[a-f0-9]{64}$/i.test(source.sha256)) errors.push(`invalid source hash ${source.path}`);
  if (packet?.summary?.commitments !== packet?.rows?.length) errors.push('summary mismatch');
  return errors;
}

function markdown(packet) {
  const s = packet.summary;
  const lines = ['# Normies service commitment SLA', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${s.commitments} | Active: ${s.active} | Overdue: ${s.overdue} | Due soon: ${s.dueSoon} | Undated: ${s.undated} | Complete: ${s.complete}`, '', '| Bucket | Due | Priority | Token | Status | Commitment | Owner | Safe command |', '|---|---|---|---:|---|---|---|---|'];
  for (const row of packet.rows) lines.push(`| ${row.bucket} | ${row.due ?? 'undated'} | ${row.priority ?? ''} | #${row.tokenId} | ${row.status} | ${row.title ?? row.id} | ${row.owner ?? 'unassigned'} | ${row.command ?? ''} |`);
  lines.push('', '## Owner load', '', ...Object.entries(s.owners).map(([owner, count]) => `- ${owner}: ${count} active`), '', 'Run `./verify-commitment-sla.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment SLA</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.overdue{color:#f88}.dueSoon{color:#fc6}.complete{color:#8f8}</style><h1>Normies service commitment SLA</h1><p>Status: <b>${esc(packet.status)}</b> | Active: ${packet.summary.active} | Overdue: ${packet.summary.overdue} | Due soon: ${packet.summary.dueSoon}</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>Bucket</th><th>Due</th><th>Token</th><th>Status</th><th>Commitment</th><th>Owner</th><th>Command</th></tr>${packet.rows.map(row => `<tr><td class="${esc(row.bucket)}">${esc(row.bucket)}</td><td>${esc(row.due ?? 'undated')}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.status)}</td><td>${esc(row.title ?? row.id)}</td><td>${esc(row.owner ?? 'unassigned')}</td><td>${esc(row.command ?? '')}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['bucket','due','priority','tokenId','status','title','owner','command','acceptance','sourcePath','sourceSha256'], ...packet.rows.map(row => [row.bucket,row.due,row.priority,row.tokenId,row.status,row.title,row.owner,row.command,row.acceptance,row.sourcePath,row.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-sla.json","utf8")); const ok=p.schema==="normies.serviceCommitmentSla.v1"&&p.localOnly===true&&["READY","REVIEW","BLOCK"].includes(p.status)&&Array.isArray(p.rows)&&p.summary.commitments===p.rows.length&&p.rows.every(r=>["overdue","dueSoon","undated","later","complete"].includes(r.bucket))&&!p.rows.some(r=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment SLA",p.status,"commitments="+p.summary.commitments);\'\n'; }
export function writeSla(packet, out = DEFAULT_OUT) { const dir = path.join(out, `sla-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-sla.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-sla.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-sla.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-sla.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-sla.mjs [--root DIR] [--horizon N] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildSla({ ledgers: loadLedgers(opts.root), horizon: opts.horizon }); const dir = writeSla(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_SLA ${packet.status} commitments=${packet.summary.commitments} overdue=${packet.summary.overdue} dueSoon=${packet.summary.dueSoon} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

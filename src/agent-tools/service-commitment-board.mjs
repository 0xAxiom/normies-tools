#!/usr/bin/env node
/**
 * Turn local service commitment ledgers into a due-horizon board.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-boards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function positive(v, flag, max = 1000) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, horizon: 7, json: false, help: false };
  for (let i = 0; i < argv.length; i++) { const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--horizon') opts.horizon = positive(value(argv, ++i, a), '--horizon', 90);
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(x => x.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}
function day(value) { const d = new Date(`${String(value).slice(0, 10)}T00:00:00Z`); return Number.isNaN(d.getTime()) ? null : d; }
function horizonFor(due, now, horizon) { const d = day(due); if (!d) return 'undated'; const today = new Date(now); today.setUTCHours(0, 0, 0, 0); const delta = Math.ceil((d - today) / 86400000); return delta < 0 ? 'overdue' : delta <= horizon ? 'next7Days' : 'later'; }

export function buildBoard({ ledgers, now = new Date(), horizon = 7 }) {
  const rows = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).flatMap(lane => (lane.commitments || []).map(commitment => ({ ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId ?? 'unknown'), laneStatus: lane.status, sourcePath: rel(file), sourceSha256: sha256(raw), horizon: horizonFor(commitment.due, now, horizon) }))));
  const rank = { overdue: 0, next7Days: 1, later: 2, undated: 3 };
  rows.sort((a, b) => rank[a.horizon] - rank[b.horizon] || String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.tokenId).localeCompare(String(b.tokenId)));
  const ownerLoad = Object.fromEntries([...new Set(rows.map(r => r.owner || 'unassigned'))].sort().map(owner => [owner, rows.filter(r => (r.owner || 'unassigned') === owner).length]));
  const horizons = { overdue: rows.filter(r => r.horizon === 'overdue').length, next7Days: rows.filter(r => r.horizon === 'next7Days').length, later: rows.filter(r => r.horizon === 'later').length, undated: rows.filter(r => r.horizon === 'undated').length };
  const unsafe = rows.filter(r => UNSAFE.test(JSON.stringify(r)));
  const packet = { schema: 'normies.serviceCommitmentBoard.v1', generatedAt: now.toISOString(), horizonDays: horizon, status: unsafe.length ? 'BLOCK' : horizons.overdue ? 'REVIEW' : 'READY', summary: { sourceLedgers: ledgers.length, commitments: rows.length, horizons, ownerLoad }, newVerb: 'Operators can forecast local service commitments by due horizon and owner load before choosing the next safe rerun.', rows, sources: ledgers.map(({ file, raw }) => ({ path: rel(file), sha256: sha256(raw) })), safeBoundary: 'Offline scheduling and review only. This packet records local commitments and does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateBoard(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateBoard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentBoard.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.rows) || !packet?.summary?.horizons) errors.push('board rows and summary required');
  for (const row of packet?.rows || []) { if (!/^\d+$/.test(String(row.tokenId)) || !row.id || !['overdue', 'next7Days', 'later', 'undated'].includes(row.horizon)) errors.push(`invalid row ${row.id}`); if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.id}`); }
  for (const source of packet?.sources || []) if (!/^[a-f0-9]{64}$/.test(source.sha256)) errors.push(`invalid source hash ${source.path}`);
  return errors;
}
function markdown(p) { const lines = [`# Normies service commitment board`, '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.safeBoundary, '', `**New verb:** ${p.newVerb}`, '', `Ledgers: ${p.summary.sourceLedgers} | Commitments: ${p.summary.commitments} | Overdue: ${p.summary.horizons.overdue} | Next ${p.horizonDays} days: ${p.summary.horizons.next7Days}`, '', '## Routed commitments', '', '| Horizon | Due | Priority | Token | Status | Commitment | Owner | Safe command |', '|---|---|---|---:|---|---|---|---|']; for (const r of p.rows) lines.push(`| ${r.horizon} | ${r.due ?? 'undated'} | ${r.priority} | #${r.tokenId} | ${r.status} | ${r.title} | ${r.owner ?? 'unassigned'} | ${r.command} |`); lines.push('', '## Owner load', '', ...Object.entries(p.summary.ownerLoad).map(([owner, count]) => `- ${owner}: ${count}`), '', 'Run `./verify-commitment-board.sh` before trusting this board.', ''); return lines.join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment board</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.overdue{color:#f88}.next7Days{color:#fc6}.later{color:#8f8}</style><h1>Normies service commitment board</h1><p>Status: <b>${esc(p.status)}</b> | ${p.summary.commitments} commitments</p><p>${esc(p.safeBoundary)}</p><table><tr><th>Horizon</th><th>Due</th><th>Priority</th><th>Token</th><th>Status</th><th>Commitment</th><th>Owner</th><th>Safe command</th></tr>${p.rows.map(r => `<tr><td class="${esc(r.horizon)}">${esc(r.horizon)}</td><td>${esc(r.due ?? 'undated')}</td><td>${esc(r.priority)}</td><td>#${esc(r.tokenId)}</td><td>${esc(r.status)}</td><td>${esc(r.title)}</td><td>${esc(r.owner ?? 'unassigned')}</td><td>${esc(r.command)}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['horizon','due','priority','tokenId','status','title','owner','command','acceptance','sourcePath','sourceSha256'], ...p.rows.map(r => [r.horizon,r.due,r.priority,r.tokenId,r.status,r.title,r.owner,r.command,r.acceptance,r.sourcePath,r.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-board.json","utf8")); if(p.schema!=="normies.serviceCommitmentBoard.v1"||p.localOnly!==true||!Array.isArray(p.rows)||p.rows.some(r=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r)))) process.exit(1); console.log("PASS commitment board",p.summary.commitments,"commitments");\'\n'; }
export function writeBoard(packet, out = DEFAULT_OUT) { const dir = path.join(out, `board-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-board.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-board.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-board.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-board.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-board.mjs [--root DIR] [--horizon N] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildBoard({ ledgers: loadLedgers(opts.root), horizon: opts.horizon }); const dir = writeBoard(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_BOARD ${packet.status} commitments=${packet.summary.commitments} overdue=${packet.summary.horizons.overdue} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

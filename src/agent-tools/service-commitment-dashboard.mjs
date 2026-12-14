#!/usr/bin/env node
/**
 * Open one ranked local dashboard from Normies service commitment evidence.
 * Offline only: it does not execute commands or grant wallet, signer,
 * facilitator, custody, spend, deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-dashboards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const STATUS_RANK = { BLOCK: 0, REVIEW: 1, READY: 2 };
const HORIZON_RANK = { overdue: 0, next7Days: 1, later: 2, undated: 3 };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function day(value) { const date = new Date(`${String(value ?? '').slice(0, 10)}T00:00:00Z`); return Number.isNaN(date.getTime()) ? null : date; }
function horizonFor(due, now) { const date = day(due); if (!date) return 'undated'; const today = new Date(now); today.setUTCHours(0, 0, 0, 0); const delta = Math.ceil((date - today) / 86400000); return delta < 0 ? 'overdue' : delta <= 7 ? 'next7Days' : 'later'; }
function actionFor(row) { if (row.status === 'BLOCK' || row.laneStatus === 'BLOCK') return 'BLOCK'; if (row.horizon === 'overdue') return 'REPAIR'; if (row.horizon === 'next7Days') return 'VERIFY'; if (row.horizon === 'later') return 'PREPARE'; return 'CLARIFY'; }
function statusFor(rows) { return rows.some(row => actionFor(row) === 'BLOCK') ? 'BLOCK' : rows.some(row => ['REPAIR', 'VERIFY'].includes(actionFor(row))) ? 'REVIEW' : 'READY'; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, rehearsal: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--rehearsal') opts.rehearsal = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).sort().map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(item => item.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}

export function buildDashboard({ ledgers, rehearsal = null, now = new Date() }) {
  const rows = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).flatMap(lane => (lane.commitments || []).map(commitment => {
    const row = { ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId ?? 'unknown'), normieName: lane.normieName || `Normie #${lane.tokenId}`, laneStatus: lane.status, horizon: horizonFor(commitment.due, now), sourcePath: rel(file), sourceSha256: sha256(raw) };
    return { ...row, action: actionFor(row) };
  })));
  if (rows.some(row => UNSAFE.test(JSON.stringify(row)))) throw new Error('unsafe commitment evidence cannot be dashboarded');
  rows.sort((a, b) => STATUS_RANK[a.laneStatus] - STATUS_RANK[b.laneStatus] || HORIZON_RANK[a.horizon] - HORIZON_RANK[b.horizon] || String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.tokenId).localeCompare(String(b.tokenId)) || String(a.id).localeCompare(String(b.id)));
  const ownerLoad = Object.fromEntries([...new Set(rows.map(row => row.owner || 'unassigned'))].sort().map(owner => [owner, rows.filter(row => (row.owner || 'unassigned') === owner).length]));
  const summary = { sourceLedgers: ledgers.length, commitments: rows.length, overdue: rows.filter(row => row.horizon === 'overdue').length, next7Days: rows.filter(row => row.horizon === 'next7Days').length, later: rows.filter(row => row.horizon === 'later').length, undated: rows.filter(row => row.horizon === 'undated').length, blocked: rows.filter(row => row.action === 'BLOCK').length, ownerLoad };
  const packet = { schema: 'normies.serviceCommitmentDashboard.v1', generatedAt: now.toISOString(), status: statusFor(rows), summary, actions: rows, rehearsal: rehearsal ? { schema: rehearsal.schema, status: rehearsal.status, commitments: rehearsal.summary?.commitments ?? null, overdue: rehearsal.summary?.overdue ?? null } : null, sources: ledgers.map(({ file, raw }) => ({ path: rel(file), sha256: sha256(raw) })), newVerb: 'Owners can open one ranked dashboard to choose the next safe service commitment verb from local evidence.', safeBoundary: 'Offline dashboard and review only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateDashboard(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateDashboard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentDashboard.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.actions) || !packet?.summary?.ownerLoad) errors.push('actions and owner summary required');
  for (const row of packet?.actions || []) {
    if (!/^\d+$/.test(String(row.tokenId)) || !row.id || !['BLOCK', 'REPAIR', 'VERIFY', 'PREPARE', 'CLARIFY'].includes(row.action)) errors.push(`invalid action ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe action ${row.id}`);
  }
  for (const source of packet?.sources || []) if (!/^[a-f0-9]{64}$/.test(source.sha256)) errors.push(`invalid source hash ${source.path}`);
  return errors;
}

function markdown(packet) {
  const lines = [`# Normies service commitment dashboard`, '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.safeBoundary, '', `**New verb:** ${packet.newVerb}`, '', `Commitments: ${packet.summary.commitments} | Blocked: ${packet.summary.blocked} | Overdue: ${packet.summary.overdue} | Next 7 days: ${packet.summary.next7Days}`, '', '## Next safe actions', '', '| Action | Horizon | Priority | Token | Owner | Commitment | Status |', '|---|---|---|---:|---|---|---|'];
  for (const row of packet.actions) lines.push(`| ${row.action} | ${row.horizon} | ${row.priority} | #${row.tokenId} | ${row.owner || 'unassigned'} | ${row.title} | ${row.status} |`);
  lines.push('', '## Owner load', '', ...Object.entries(packet.summary.ownerLoad).map(([owner, count]) => `- ${owner}: ${count}`), '', 'Run `./verify-dashboard.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment dashboard</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK,.REPAIR{color:#f88}.VERIFY{color:#fc6}.PREPARE{color:#8f8}</style><h1>Normies service commitment dashboard</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>Action</th><th>Horizon</th><th>Priority</th><th>Token</th><th>Owner</th><th>Commitment</th><th>Status</th></tr>${packet.actions.map(row => `<tr><td class="${esc(row.action)}">${esc(row.action)}</td><td>${esc(row.horizon)}</td><td>${esc(row.priority)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.owner || 'unassigned')}</td><td>${esc(row.title)}</td><td>${esc(row.status)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['action','horizon','priority','tokenId','owner','status','title','command','acceptance','sourcePath','sourceSha256'], ...packet.actions.map(row => [row.action,row.horizon,row.priority,row.tokenId,row.owner,row.status,row.title,row.command,row.acceptance,row.sourcePath,row.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-dashboard.json","utf8")); const ok=p.schema==="normies.serviceCommitmentDashboard.v1"&&p.localOnly===true&&Array.isArray(p.actions)&&p.actions.every(r=>["BLOCK","REPAIR","VERIFY","PREPARE","CLARIFY"].includes(r.action)&&!/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment dashboard",p.status,"actions="+p.actions.length);\'\n'; }

export function writeDashboard(packet, out = DEFAULT_OUT) { const dir = path.join(out, `dashboard-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-dashboard.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-dashboard.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-dashboard.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-dashboard.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-dashboard.mjs [--root DIR] [--rehearsal FILE] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const rehearsal = opts.rehearsal ? readJson(opts.rehearsal) : null; const packet = buildDashboard({ ledgers: loadLedgers(opts.root), rehearsal }); const dir = writeDashboard(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_DASHBOARD ${packet.status} commitments=${packet.summary.commitments} blocked=${packet.summary.blocked} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

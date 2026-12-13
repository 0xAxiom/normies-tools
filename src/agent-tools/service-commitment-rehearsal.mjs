#!/usr/bin/env node
/**
 * Turn saved service commitment ledgers into an execution-free rehearsal room.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-rehearsals');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|claim\s+now|swap\s+now)/i;
const PHASES = [
  ['orient', 'Read the commitment and confirm the owner, token, and local evidence scope.'],
  ['inspect', 'Inspect the referenced local packet and compare its recorded hash or status.'],
  ['verify', 'Run the named safe command locally and capture its verifier output.'],
  ['handoff', 'Record the acceptance result and route unresolved findings to the owner.'],
];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function horizon(due, now) { const d = new Date(`${String(due ?? '').slice(0, 10)}T00:00:00Z`); if (Number.isNaN(d.getTime())) return 'undated'; const today = new Date(now); today.setUTCHours(0, 0, 0, 0); const delta = Math.ceil((d - today) / 86400000); return delta < 0 ? 'overdue' : delta <= 7 ? 'next7Days' : 'later'; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, token: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) { const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') { opts.token = value(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(x => x.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}

function phasesFor(commitment) {
  return PHASES.map(([id, instruction], index) => ({ id, order: index + 1, instruction, command: id === 'verify' ? commitment.command : null, acceptance: id === 'handoff' ? commitment.acceptance : null }));
}

export function buildRehearsal({ ledgers, now = new Date(), token = null }) {
  const selected = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).filter(lane => !token || String(lane.tokenId) === String(token)).flatMap(lane => (lane.commitments || []).map(commitment => ({
    ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId), normieName: lane.normieName || `Normie #${lane.tokenId}`, laneStatus: lane.status,
    sourcePath: rel(file), sourceSha256: sha256(raw), horizon: horizon(commitment.due, now), phases: phasesFor(commitment),
  }))));
  const unsafe = selected.filter(row => UNSAFE.test(JSON.stringify(row)));
  if (unsafe.length) throw new Error(`unsafe commitment ${unsafe[0].id}`);
  selected.sort((a, b) => ({ overdue: 0, next7Days: 1, later: 2, undated: 3 }[a.horizon] - ({ overdue: 0, next7Days: 1, later: 2, undated: 3 }[b.horizon]) || String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.tokenId).localeCompare(String(b.tokenId))));
  const byOwner = Object.fromEntries([...new Set(selected.map(row => row.owner || 'unassigned'))].sort().map(owner => [owner, selected.filter(row => (row.owner || 'unassigned') === owner).length]));
  const summary = { sourceLedgers: ledgers.length, commitments: selected.length, overdue: selected.filter(row => row.horizon === 'overdue').length, next7Days: selected.filter(row => row.horizon === 'next7Days').length, later: selected.filter(row => row.horizon === 'later').length, undated: selected.filter(row => row.horizon === 'undated').length, byOwner };
  const packet = { schema: 'normies.serviceCommitmentRehearsal.v1', generatedAt: now.toISOString(), status: selected.some(row => row.status === 'BLOCKED' || row.laneStatus === 'BLOCK') ? 'BLOCK' : selected.some(row => row.status === 'REVIEW' || row.laneStatus === 'REVIEW' || row.horizon === 'overdue') ? 'REVIEW' : 'READY', summary, rows: selected, newVerb: 'Owners can rehearse each local service commitment from orientation through evidence verification and handoff before live work.', safeBoundary: 'Offline rehearsal only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateRehearsal(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateRehearsal(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentRehearsal.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.rows) || !packet?.summary?.byOwner) errors.push('rows and owner summary required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId)) || !row.id || !['overdue', 'next7Days', 'later', 'undated'].includes(row.horizon)) errors.push(`invalid row ${row.id}`);
    if (!Array.isArray(row.phases) || row.phases.length !== 4) errors.push(`phases missing ${row.id}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.id}`);
  }
  return errors;
}

function markdown(packet) {
  const lines = [`# Normies service commitment rehearsal`, '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.safeBoundary, '', `**New verb:** ${packet.newVerb}`, '', `Ledgers: ${packet.summary.sourceLedgers} | Commitments: ${packet.summary.commitments} | Overdue: ${packet.summary.overdue} | Next 7 days: ${packet.summary.next7Days}`, '', '## Rehearsal queue', '', '| Horizon | Priority | Token | Owner | Commitment | Status | Phases |', '|---|---|---:|---|---|---|---:|'];
  for (const row of packet.rows) lines.push(`| ${row.horizon} | ${row.priority} | #${row.tokenId} | ${row.owner || 'unassigned'} | ${row.title} | ${row.status} | ${row.phases.length} |`);
  lines.push('', '## Phase contract', '', ...PHASES.map(([id, instruction], i) => `${i + 1}. **${id}**: ${instruction}`), '', '## Owner load', '', ...Object.entries(packet.summary.byOwner).map(([owner, count]) => `- ${owner}: ${count}`), '', 'Run `./verify-rehearsal.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment rehearsal</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.overdue{color:#f88}.next7Days{color:#fc6}.later{color:#8f8}</style><h1>Normies service commitment rehearsal</h1><p>Status: <b>${esc(packet.status)}</b> | ${packet.summary.commitments} commitments</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>Horizon</th><th>Priority</th><th>Token</th><th>Owner</th><th>Commitment</th><th>Status</th><th>Phases</th></tr>${packet.rows.map(row => `<tr><td class="${esc(row.horizon)}">${esc(row.horizon)}</td><td>${esc(row.priority)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.owner || 'unassigned')}</td><td>${esc(row.title)}</td><td>${esc(row.status)}</td><td>${row.phases.length}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['horizon','priority','tokenId','owner','status','title','command','acceptance','sourcePath','sourceSha256'], ...packet.rows.map(row => [row.horizon,row.priority,row.tokenId,row.owner,row.status,row.title,row.command,row.acceptance,row.sourcePath,row.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-rehearsal.json","utf8")); const ok=p.schema==="normies.serviceCommitmentRehearsal.v1"&&p.localOnly===true&&Array.isArray(p.rows)&&p.rows.every(r=>Array.isArray(r.phases)&&r.phases.length===4&&!/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(r))); if(!ok) process.exit(1); console.log("PASS commitment rehearsal",p.summary.commitments,"commitments");\'\n'; }
export function writeRehearsal(packet, out = DEFAULT_OUT) { const dir = path.join(out, `rehearsal-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-rehearsal.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-rehearsal.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-rehearsal.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-rehearsal.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-rehearsal.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildRehearsal({ ledgers: loadLedgers(opts.root), token: opts.token }); const dir = writeRehearsal(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_REHEARSAL ${packet.status} commitments=${packet.summary.commitments} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

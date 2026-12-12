#!/usr/bin/env node
/**
 * Merge local service commitment ledgers into one fleet queue.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-fleets');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function positive(v, flag, max = 1000) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, limit: 100, priority: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--limit') opts.limit = positive(value(argv, ++i, a), '--limit');
    else if (a === '--priority') { opts.priority = value(argv, ++i, a); if (!/^P[012]$/.test(opts.priority)) throw new Error('--priority must be P0, P1, or P2'); }
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function priorityRank(value) { return ({ P0: 0, P1: 1, P2: 2 }[value] ?? 9); }

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(x => x.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}
export function buildFleet({ ledgers, limit = 100, priority = null, now = new Date() }) {
  const sourceFiles = ledgers.map(x => ({ path: rel(x.file), sha256: sha256(x.raw) }));
  const commitments = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).flatMap(lane => (lane.commitments || []).map(c => ({ ...c, tokenId: String(c.tokenId ?? lane.tokenId ?? 'unknown'), laneStatus: lane.status, sourcePath: rel(file), sourceSha256: sha256(raw) }))));
  const filtered = commitments.filter(c => !priority || c.priority === priority).sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || String(a.due).localeCompare(String(b.due)) || String(a.tokenId).localeCompare(String(b.tokenId))).slice(0, limit);
  const unsafe = filtered.filter(c => UNSAFE.test(JSON.stringify(c)));
  const packet = { schema: 'normies.serviceCommitmentFleet.v1', generatedAt: now.toISOString(), status: unsafe.length ? 'BLOCK' : filtered.some(c => c.status === 'BLOCKED') ? 'REVIEW' : 'READY', summary: { sourceLedgers: sourceFiles.length, commitmentsFound: commitments.length, commitmentsShown: filtered.length, p0: filtered.filter(c => c.priority === 'P0').length, blocked: filtered.filter(c => c.status === 'BLOCKED').length }, newVerb: 'Operators can merge many local commitment ledgers into one priority-ordered fleet queue.', commitments: filtered, sources: sourceFiles, safeBoundary: 'Offline fleet coordination only. This packet records local commitments and does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateFleet(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}
export function validateFleet(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentFleet.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.sources) || !Array.isArray(packet?.commitments)) errors.push('fleet arrays required');
  for (const c of packet?.commitments || []) { if (!/^P[012]$/.test(c.priority) || !/^\d+$/.test(String(c.tokenId)) || !c.id) errors.push(`invalid commitment ${c.id}`); if (UNSAFE.test(JSON.stringify(c))) errors.push(`unsafe commitment ${c.id}`); }
  for (const s of packet?.sources || []) if (!/^[a-f0-9]{64}$/.test(s.sha256)) errors.push(`invalid source hash ${s.path}`);
  return errors;
}
function markdown(p) { const lines = [`# Normies service commitment fleet`, '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.safeBoundary, '', `**New verb:** ${p.newVerb}`, '', `Ledgers: ${p.summary.sourceLedgers} | Found: ${p.summary.commitmentsFound} | Shown: ${p.summary.commitmentsShown} | P0: ${p.summary.p0} | Blocked: ${p.summary.blocked}`, '', '## Priority queue', '', '| Priority | Due | Token | Status | Commitment | Owner | Safe command | Source |', '|---|---|---:|---|---|---|---|---|']; for (const c of p.commitments) lines.push(`| ${c.priority} | ${c.due} | #${c.tokenId} | ${c.status} | ${c.title} | ${c.owner} | ${c.command} | ${c.sourcePath} |`); lines.push('', '## Sources', ...p.sources.map(s => `- ${s.path} (${s.sha256})`), '', 'Run `./verify-commitment-fleet.sh` before trusting this queue.', ''); return lines.join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment fleet</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#8f8}</style><h1>Normies service commitment fleet</h1><p>Status: <b>${esc(p.status)}</b> | ${p.summary.commitmentsShown} commitments</p><p>${esc(p.safeBoundary)}</p><table><tr><th>Priority</th><th>Due</th><th>Token</th><th>Status</th><th>Commitment</th><th>Owner</th><th>Safe command</th></tr>${p.commitments.map(c => `<tr><td class="${esc(c.priority)}">${esc(c.priority)}</td><td>${esc(c.due)}</td><td>#${esc(c.tokenId)}</td><td>${esc(c.status)}</td><td>${esc(c.title)}</td><td>${esc(c.owner)}</td><td>${esc(c.command)}</td></tr>`).join('')}</table>`; }
function csvText(p) { return [['priority','due','tokenId','status','title','owner','command','acceptance','sourcePath','sourceSha256'], ...p.commitments.map(c => [c.priority,c.due,c.tokenId,c.status,c.title,c.owner,c.command,c.acceptance,c.sourcePath,c.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-fleet.json","utf8")); if(p.schema!=="normies.serviceCommitmentFleet.v1"||p.localOnly!==true||!Array.isArray(p.commitments)||p.commitments.some(c=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(c)))) process.exit(1); console.log("PASS commitment fleet",p.summary.commitmentsShown,"commitments");\'\n'; }
export function writeFleet(packet, out = DEFAULT_OUT) { const dir = path.join(out, `fleet-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-fleet.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-fleet.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-fleet.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-fleet.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-fleet.mjs [--root DIR] [--limit N] [--priority P0|P1|P2] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildFleet({ ledgers: loadLedgers(opts.root), ...opts }); const dir = writeFleet(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_FLEET ${packet.status} ledgers=${packet.summary.sourceLedgers} commitments=${packet.summary.commitmentsShown} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

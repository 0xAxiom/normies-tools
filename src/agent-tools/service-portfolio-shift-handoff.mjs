#!/usr/bin/env node
/** Build an offline, acknowledgement-oriented shift handoff from portfolio triage evidence. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-shift-handoffs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const PRIORITY = { P0: 0, P1: 1, P2: 2 };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'incoming-operator', limit: 25, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = argValue(argv, ++i, arg);
    else if (arg === '--limit') { const n = Number(argValue(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error('--limit must be an integer from 1 to 500'); opts.limit = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function walk(root, fileName) {
  const found = [];
  const visit = dir => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name === fileName) found.push(file);
    }
  };
  visit(root);
  return found;
}
function latest(root, fileName, schema) {
  const packets = walk(root, fileName).map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${rel(file)}: ${error.message}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) return null;
    return { file, raw, packet, generatedAt: packet.generatedAt, sha256: sha256(raw) };
  }).filter(Boolean).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  return packets[0] || null;
}
function norm(value, fallback = '') { return String(value ?? fallback).trim(); }
function routeFor(row) {
  if (row.priority === 'P0' || row.status === 'BLOCK' || row.unsafePackets > 0) return 'ESCALATE';
  if (row.priority === 'P1' || row.status === 'REVIEW' || row.stale) return 'OPEN';
  return 'ACK';
}
function nextVerb(route, row) {
  if (route === 'ESCALATE') return row.verb === 'contain' ? 'contain' : 'resolve';
  if (route === 'OPEN') return row.verb === 'recheck' ? 'repair' : row.verb;
  return 'recheck';
}
function handoffReason(route, row) {
  if (route === 'ESCALATE') return row.unsafePackets > 0 ? 'Unsafe evidence requires containment before handoff.' : 'Blocking evidence needs an owner decision before the shift can close.';
  if (route === 'OPEN') return row.stale ? 'Evidence is stale and needs a local refresh.' : 'Review evidence and assign the next bounded repair.';
  return 'No blocking or stale signal is present in the saved triage row.';
}

export function buildShiftHandoff({ root = DEFAULT_ROOT, owner = 'incoming-operator', limit = 25, now = new Date() } = {}) {
  const triage = latest(root, 'triage-room.json', 'normies.servicePortfolioTriageRoom.v1');
  if (!triage) throw new Error('one normies.servicePortfolioTriageRoom.v1 packet is required');
  const rows = (triage.packet.rows || []).map(row => {
    const priority = norm(row.priority, 'P2').toUpperCase();
    const status = norm(row.status, 'UNKNOWN').toUpperCase();
    const normalized = { tokenId: norm(row.tokenId), priority, status, verb: norm(row.verb, 'recheck'), stale: Boolean(row.stale), unsafePackets: Number(row.unsafePackets || 0), blockedPackets: Number(row.blockedPackets || 0), alerts: Number(row.alerts?.length || 0), commitments: Number(row.commitments?.length || 0), command: norm(row.command), reason: norm(row.reason) };
    const route = routeFor(normalized);
    return { ...normalized, route, nextVerb: nextVerb(route, normalized), handoffReason: handoffReason(route, normalized), acknowledgement: route === 'ACK' ? 'ACK_REQUIRED' : 'OWNER_REQUIRED', source: row.evidence || null };
  }).filter(row => /^\d+$/.test(row.tokenId)).sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || ({ ESCALATE: 0, OPEN: 1, ACK: 2 }[a.route] - { ESCALATE: 0, OPEN: 1, ACK: 2 }[b.route]) || Number(a.tokenId) - Number(b.tokenId)).slice(0, limit);
  if (!rows.length) throw new Error('triage room contains no numeric token rows');
  const summary = { rows: rows.length, escalate: rows.filter(row => row.route === 'ESCALATE').length, open: rows.filter(row => row.route === 'OPEN').length, ack: rows.filter(row => row.route === 'ACK').length, ownerRequired: rows.filter(row => row.acknowledgement === 'OWNER_REQUIRED').length };
  const status = summary.escalate ? 'ESCALATE' : summary.open ? 'OPEN' : 'ACK';
  const packet = {
    schema: 'normies.servicePortfolioShiftHandoff.v1', generatedAt: now.toISOString(), status, owner, limit, summary, rows,
    newVerb: 'Incoming operators can accept, open, or escalate a saved Normies portfolio shift without rereading every evidence packet.',
    boundary: 'Offline shift handoff only. This packet routes local evidence and acknowledgement state, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    sources: { triage: { path: rel(triage.file), generatedAt: triage.generatedAt, sha256: triage.sha256 } },
    safeCommands: ['node src/agent-tools/service-portfolio-shift-handoff.mjs --help', 'node src/agent-tools/service-portfolio-verifier.mjs --help'],
    localOnly: true,
  };
  const errors = validateShiftHandoff(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateShiftHandoff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioShiftHandoff.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!['ESCALATE', 'OPEN', 'ACK'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.rows) || !packet.rows.length) errors.push('rows required');
  if (!/^[a-f0-9]{64}$/.test(packet?.sources?.triage?.sha256 || '')) errors.push('triage source hash required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(row.tokenId)) errors.push(`invalid token ${row.tokenId}`);
    if (!['P0', 'P1', 'P2'].includes(row.priority)) errors.push(`invalid priority ${row.tokenId}`);
    if (!['ESCALATE', 'OPEN', 'ACK'].includes(row.route)) errors.push(`invalid route ${row.tokenId}`);
    if (!['ACK_REQUIRED', 'OWNER_REQUIRED'].includes(row.acknowledgement)) errors.push(`invalid acknowledgement ${row.tokenId}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet.safeCommands || []))) errors.push('unsafe safe command');
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service portfolio shift handoff', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, `Owner: ${packet.owner}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Rows: ${packet.summary.rows} | Escalate: ${packet.summary.escalate} | Open: ${packet.summary.open} | Ack: ${packet.summary.ack} | Owner required: ${packet.summary.ownerRequired}`, '', '## Shift queue', '', '| Rank | Route | Token | Priority | Status | Next verb | Acknowledgement | Reason |', '|---:|---|---:|---|---|---|---|---|', ...packet.rows.map((row, index) => `| ${index + 1} | ${row.route} | #${row.tokenId} | ${row.priority} | ${row.status} | ${row.nextVerb} | ${row.acknowledgement} | ${row.handoffReason} |`), '', '## Safe local commands', ...packet.rows.map(row => `- #${row.tokenId}: \`${row.command}\``), '', '## Evidence source', `- Triage: ${packet.sources.triage.path} (${packet.sources.triage.sha256})`, '', 'Run `./verify-shift-handoff.sh` before trusting this packet.', ''];
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio shift handoff</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.ESCALATE{color:#f88}.OPEN{color:#fc6}.ACK{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio shift handoff</h1><p>Status: <b>${esc(packet.status)}</b> | Owner: ${esc(packet.owner)} | Escalate ${packet.summary.escalate} | Open ${packet.summary.open} | Ack ${packet.summary.ack}</p><p>${esc(packet.boundary)}</p><table><tr><th>Route</th><th>Token</th><th>Priority</th><th>Status</th><th>Next verb</th><th>Acknowledgement</th><th>Reason</th></tr>${packet.rows.map(row => `<tr><td class="${row.route}">${row.route}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.priority)}</td><td>${esc(row.status)}</td><td>${esc(row.nextVerb)}</td><td>${esc(row.acknowledgement)}</td><td>${esc(row.handoffReason)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${packet.rows.map(row => `<li>#${esc(row.tokenId)}: <code>${esc(row.command)}</code></li>`).join('')}</ul>`; }
function csvText(packet) { return [['route','tokenId','priority','status','nextVerb','acknowledgement','alerts','commitments','blockedPackets','unsafePackets','handoffReason','command'], ...packet.rows.map(row => [row.route,row.tokenId,row.priority,row.status,row.nextVerb,row.acknowledgement,row.alerts,row.commitments,row.blockedPackets,row.unsafePackets,row.handoffReason,row.command])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("shift-handoff.json","utf8")); const routes=new Set(["ESCALATE","OPEN","ACK"]); if(p.schema!=="normies.servicePortfolioShiftHandoff.v1"||p.localOnly!==true||!p.rows.length||!routes.has(p.status)||p.rows.some(r=>!/^\\d+$/.test(r.tokenId)||!routes.has(r.route)||/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i.test(JSON.stringify(r)))) process.exit(1); console.log("PASS portfolio shift handoff",p.status,p.rows.length,"rows");\'\n'; }
export function writeShiftHandoff(packet, out = DEFAULT_OUT) { const dir = path.join(out, `handoff-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'shift-handoff.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'shift-handoff.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'shift-handoff.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-shift-handoff.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-shift-handoff.mjs [--root DIR] [--out DIR] [--owner NAME] [--limit N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildShiftHandoff(opts); const dir = writeShiftHandoff(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_SHIFT_HANDOFF ${packet.status} rows=${packet.rows.length} escalate=${packet.summary.escalate} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

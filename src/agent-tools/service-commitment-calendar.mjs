#!/usr/bin/env node
/**
 * Export local service commitments as a portable calendar and review packet.
 * Offline only: no RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-commitment-ledgers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-commitment-calendars');
const COMPLETE = new Set(['CLOSED', 'COMPLETE', 'DONE']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const ics = value => String(value ?? '').replace(/[\\;,\n]/g, c => ({ '\\':'\\\\', ';':'\\;', ',':'\\,', '\n':'\\n' }[c]));
function value(argv, index, flag) { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function walk(dir, out = []) { if (!fs.existsSync(dir)) return out; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file, out); else if (entry.name === 'commitment-ledger.json') out.push(file); } return out; }
function parseDue(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return null; const date = new Date(`${value}T00:00:00Z`); return Number.isNaN(date.getTime()) ? null : date; }
function dateStamp(value) { return value.replaceAll('-', ''); }
function plusDay(value) { const next = new Date(value.getTime() + 86400000); return next.toISOString().slice(0, 10).replaceAll('-', ''); }

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function loadLedgers(root = DEFAULT_ROOT) {
  return walk(root).map(file => ({ file, raw: fs.readFileSync(file, 'utf8'), packet: readJson(file) })).filter(x => x.packet?.schema === 'normies.serviceCommitmentLedger.v1');
}

export function buildCalendar({ ledgers, now = new Date() }) {
  const rows = ledgers.flatMap(({ file, raw, packet }) => (packet.lanes || []).flatMap(lane => (lane.commitments || []).map(commitment => {
    const status = String(commitment.status ?? lane.status ?? 'OPEN').toUpperCase();
    return { ...commitment, tokenId: String(commitment.tokenId ?? lane.tokenId ?? 'unknown'), status, sourcePath: rel(file), sourceSha256: sha256(raw) };
  })));
  const events = rows.filter(row => !COMPLETE.has(row.status) && parseDue(row.due)).map(row => {
    const due = parseDue(row.due);
    return { uid: `${row.tokenId}-${row.id}@normies-tools`, tokenId: row.tokenId, id: String(row.id), due: row.due, until: plusDay(due), status: row.status, priority: row.priority ?? '', title: row.title ?? row.id, owner: row.owner ?? 'unassigned', command: row.command ?? '', acceptance: row.acceptance ?? '', sourcePath: row.sourcePath, sourceSha256: row.sourceSha256 };
  }).sort((a, b) => a.due.localeCompare(b.due) || a.tokenId.localeCompare(b.tokenId) || a.id.localeCompare(b.id));
  const summary = { commitments: rows.length, events: events.length, excludedComplete: rows.filter(row => COMPLETE.has(row.status)).length, excludedUndated: rows.filter(row => !COMPLETE.has(row.status) && !parseDue(row.due)).length };
  const status = rows.some(row => UNSAFE.test(JSON.stringify(row))) ? 'BLOCK' : 'READY';
  const packet = { schema: 'normies.serviceCommitmentCalendar.v1', generatedAt: now.toISOString(), status, summary, events, sources: ledgers.map(({ file, raw }) => ({ path: rel(file), sha256: sha256(raw) })), newVerb: 'Operators can import dated service commitments into a calendar and route the next safe local review.', safeBoundary: 'Offline calendar export only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast activity.', localOnly: true };
  const errors = validateCalendar(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateCalendar(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceCommitmentCalendar.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize/i.test(packet?.safeBoundary || '')) errors.push('local-only boundary required');
  if (packet?.status !== 'READY' && packet?.status !== 'BLOCK') errors.push('invalid status');
  if (!Array.isArray(packet?.events)) errors.push('events required');
  for (const event of packet?.events || []) {
    if (!/^\d+$/.test(String(event.tokenId)) || !event.id || !parseDue(event.due) || !/^\d{8}$/.test(String(event.until))) errors.push(`invalid event ${event.id}`);
    if (UNSAFE.test(JSON.stringify(event))) errors.push(`unsafe event ${event.id}`);
  }
  if (packet?.summary?.events !== packet?.events?.length) errors.push('summary mismatch');
  for (const source of packet?.sources || []) if (!/^[a-f0-9]{64}$/i.test(source.sha256)) errors.push(`invalid source hash ${source.path}`);
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service commitment calendar', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', `**New verb:** ${packet.newVerb}`, '', packet.safeBoundary, '', `Commitments: ${packet.summary.commitments} | Calendar events: ${packet.summary.events} | Complete excluded: ${packet.summary.excludedComplete} | Undated excluded: ${packet.summary.excludedUndated}`, '', '| Due | Token | Priority | Status | Commitment | Owner | Safe command |', '|---|---:|---|---|---|---|---|'];
  for (const event of packet.events) lines.push(`| ${event.due} | #${event.tokenId} | ${event.priority} | ${event.status} | ${event.title} | ${event.owner} | ${event.command} |`);
  lines.push('', 'Import `commitment-calendar.ics` into a calendar application, then run the listed local commands only after reviewing the packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service commitment calendar</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}</style><h1>Normies service commitment calendar</h1><p>Status: <b>${esc(packet.status)}</b> | Events: ${packet.summary.events} | Complete excluded: ${packet.summary.excludedComplete} | Undated excluded: ${packet.summary.excludedUndated}</p><p>${esc(packet.safeBoundary)}</p><table><tr><th>Due</th><th>Token</th><th>Priority</th><th>Status</th><th>Commitment</th><th>Owner</th><th>Command</th></tr>${packet.events.map(event => `<tr><td>${esc(event.due)}</td><td>#${esc(event.tokenId)}</td><td>${esc(event.priority)}</td><td>${esc(event.status)}</td><td>${esc(event.title)}</td><td>${esc(event.owner)}</td><td>${esc(event.command)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['due','until','uid','tokenId','priority','status','title','owner','command','acceptance','sourcePath','sourceSha256'], ...packet.events.map(e => [e.due,e.until,e.uid,e.tokenId,e.priority,e.status,e.title,e.owner,e.command,e.acceptance,e.sourcePath,e.sourceSha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function icsText(packet) { const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Normies Tools//Service Commitment Calendar//EN','CALSCALE:GREGORIAN','X-WR-CALNAME:Normies service commitments']; for (const event of packet.events) lines.push('BEGIN:VEVENT', `UID:${ics(event.uid)}`, `DTSTAMP:${packet.generatedAt.replace(/[-:.]/g, '').replace(/\d{3}Z$/, 'Z')}`, `DTSTART;VALUE=DATE:${dateStamp(event.due)}`, `DTEND;VALUE=DATE:${event.until}`, `SUMMARY:${ics(`#${event.tokenId} ${event.title}`)}`, `DESCRIPTION:${ics(`Status: ${event.status}; Priority: ${event.priority}; Owner: ${event.owner}; Safe command: ${event.command}; Acceptance: ${event.acceptance}`)}`, 'END:VEVENT'); lines.push('END:VCALENDAR',''); return lines.join('\r\n'); }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("commitment-calendar.json","utf8")); const ok=p.schema==="normies.serviceCommitmentCalendar.v1"&&p.localOnly===true&&["READY","BLOCK"].includes(p.status)&&Array.isArray(p.events)&&p.summary.events===p.events.length&&p.events.every(e=>/^\\d{4}-\\d{2}-\\d{2}$/.test(e.due))&&!p.events.some(e=>/PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(JSON.stringify(e))); if(!ok) process.exit(1); console.log("PASS commitment calendar",p.status,"events="+p.summary.events);\'\n'; }
export function writeCalendar(packet, out = DEFAULT_OUT) { const dir = path.join(out, `calendar-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'commitment-calendar.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'commitment-calendar.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'commitment-calendar.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'commitment-calendar.ics'), icsText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-commitment-calendar.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-commitment-calendar.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildCalendar({ ledgers: loadLedgers(opts.root) }); const dir = writeCalendar(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_COMMITMENT_CALENDAR ${packet.status} commitments=${packet.summary.commitments} events=${packet.summary.events} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

#!/usr/bin/env node
/** Build an offline owner escalation pack from the latest portfolio shift handoff. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-escalation-packs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'portfolio-owner', limit: 25, json: false, help: false };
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

function walk(root, fileName, found = []) {
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) walk(file, fileName, found);
    else if (entry.isFile() && entry.name === fileName) found.push(file);
  }
  return found;
}
function latest(root, fileName, schema) {
  return walk(root, fileName).map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${rel(file)}: ${error.message}`); }
    return { file, raw, packet, sha256: sha256(raw) };
  }).filter(x => x.packet?.schema === schema && x.packet.generatedAt && !Number.isNaN(Date.parse(x.packet.generatedAt)))
    .sort((a, b) => Date.parse(b.packet.generatedAt) - Date.parse(a.packet.generatedAt))[0] || null;
}
function severity(row) { return row.route === 'ESCALATE' || row.priority === 'P0' ? 'URGENT' : 'ATTENTION'; }
function nextVerb(row) { return row.nextVerb === 'contain' ? 'contain' : row.nextVerb === 'resolve' ? 'resolve' : 'recheck'; }

export function buildEscalationPack({ root = DEFAULT_ROOT, owner = 'portfolio-owner', limit = 25, now = new Date() } = {}) {
  const handoff = latest(root, 'shift-handoff.json', 'normies.servicePortfolioShiftHandoff.v1');
  if (!handoff) throw new Error('one normies.servicePortfolioShiftHandoff.v1 packet is required');
  const rows = (handoff.packet.rows || []).filter(row => row.route !== 'ACK').slice(0, limit).map(row => ({
    tokenId: String(row.tokenId), severity: severity(row), route: row.route, priority: row.priority, status: row.status,
    nextVerb: nextVerb(row), acknowledgement: row.acknowledgement, reason: row.handoffReason,
    ownerQuestion: row.route === 'ESCALATE' ? `Which local evidence must be contained or resolved for Normie #${row.tokenId}?` : `Who owns the next local recheck for Normie #${row.tokenId}?`,
    safeCommand: row.command || `node src/agent-tools/service-portfolio-review.mjs --token ${row.tokenId}`,
    source: row.source || null,
  })).filter(row => /^\d+$/.test(row.tokenId));
  if (!rows.length) throw new Error('shift handoff contains no OPEN or ESCALATE rows');
  const packet = {
    schema: 'normies.servicePortfolioEscalationPack.v1', generatedAt: now.toISOString(), owner,
    status: rows.some(row => row.severity === 'URGENT') ? 'URGENT' : 'ATTENTION',
    summary: { escalations: rows.filter(row => row.severity === 'URGENT').length, attention: rows.filter(row => row.severity === 'ATTENTION').length, rows: rows.length },
    rows,
    newVerb: 'Owners can turn a saved portfolio shift into an evidence-bound escalation queue with one question and one safe rerun per lane.',
    boundary: 'Offline escalation packaging only. This packet routes local evidence and owner questions, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    sources: { shiftHandoff: { path: rel(handoff.file), generatedAt: handoff.packet.generatedAt, sha256: handoff.sha256 } },
    safeCommands: ['node src/agent-tools/service-portfolio-escalation-pack.mjs --help', 'node src/agent-tools/service-portfolio-review.mjs --help'],
    localOnly: true,
  };
  const errors = validateEscalationPack(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateEscalationPack(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioEscalationPack.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!['URGENT', 'ATTENTION'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.rows) || !packet.rows.length) errors.push('rows required');
  if (!/^[a-f0-9]{64}$/.test(packet?.sources?.shiftHandoff?.sha256 || '')) errors.push('shift handoff hash required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(row.tokenId)) errors.push(`invalid token ${row.tokenId}`);
    if (!['URGENT', 'ATTENTION'].includes(row.severity)) errors.push(`invalid severity ${row.tokenId}`);
    if (!['ESCALATE', 'OPEN'].includes(row.route)) errors.push(`invalid route ${row.tokenId}`);
    if (!row.ownerQuestion || !row.safeCommand) errors.push(`missing owner handoff ${row.tokenId}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet.safeCommands || []))) errors.push('unsafe safe command');
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service portfolio escalation pack', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, `Owner: ${packet.owner}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Urgent: ${packet.summary.escalations} | Attention: ${packet.summary.attention} | Rows: ${packet.summary.rows}`, '', '## Owner queue', '', '| Rank | Severity | Token | Route | Next verb | Owner question | Reason |', '|---:|---|---:|---|---|---|---|'];
  packet.rows.forEach((row, index) => lines.push(`| ${index + 1} | ${row.severity} | #${row.tokenId} | ${row.route} | ${row.nextVerb} | ${row.ownerQuestion} | ${row.reason} |`));
  lines.push('', '## Safe local reruns', ...packet.rows.map(row => `- #${row.tokenId}: \`${row.safeCommand}\``), '', '## Evidence source', `- Shift handoff: ${packet.sources.shiftHandoff.path} (${packet.sources.shiftHandoff.sha256})`, '', 'Run `./verify-escalation-pack.sh` before trusting this packet.', '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio escalation pack</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.URGENT{color:#f88}.ATTENTION{color:#fc6}code{color:#9cf}</style><h1>Normies service portfolio escalation pack</h1><p>Status: <b>${esc(packet.status)}</b> | Owner: ${esc(packet.owner)} | Urgent ${packet.summary.escalations} | Attention ${packet.summary.attention}</p><p>${esc(packet.boundary)}</p><table><tr><th>Severity</th><th>Token</th><th>Route</th><th>Next verb</th><th>Owner question</th><th>Reason</th></tr>${packet.rows.map(row => `<tr><td class="${row.severity}">${row.severity}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.route)}</td><td>${esc(row.nextVerb)}</td><td>${esc(row.ownerQuestion)}</td><td>${esc(row.reason)}</td></tr>`).join('')}</table><h2>Safe local reruns</h2><ul>${packet.rows.map(row => `<li>#${esc(row.tokenId)}: <code>${esc(row.safeCommand)}</code></li>`).join('')}</ul>`; }
function csvText(packet) { return [['severity','tokenId','route','priority','status','nextVerb','acknowledgement','ownerQuestion','reason','safeCommand'], ...packet.rows.map(row => [row.severity,row.tokenId,row.route,row.priority,row.status,row.nextVerb,row.acknowledgement,row.ownerQuestion,row.reason,row.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("escalation-pack.json","utf8")); const ok=new Set(["URGENT","ATTENTION"]); if(p.schema!=="normies.servicePortfolioEscalationPack.v1"||p.localOnly!==true||!p.rows.length||!ok.has(p.status)||p.rows.some(r=>!/^[0-9]+$/.test(r.tokenId)||!ok.has(r.severity)||!new Set(["ESCALATE","OPEN"]).has(r.route)||/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i.test(JSON.stringify(r)))) process.exit(1); console.log("PASS portfolio escalation pack",p.status,p.rows.length,"rows");\'\n'; }
export function writeEscalationPack(packet, out = DEFAULT_OUT) { const dir = path.join(out, `pack-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'escalation-pack.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'escalation-pack.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'escalation-pack.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-escalation-pack.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-escalation-pack.mjs [--root DIR] [--out DIR] [--owner NAME] [--limit N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildEscalationPack(opts); const dir = writeEscalationPack(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_ESCALATION_PACK ${packet.status} rows=${packet.rows.length} urgent=${packet.summary.escalations} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

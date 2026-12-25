#!/usr/bin/env node
/**
 * Offline promotion gate for a saved Normies service portfolio.
 *
 * Combines a decision log, incident board, and optional owner brief into one
 * explicit GO / HOLD / BLOCK result with evidence hashes and safe reruns.
 * Local-only: no RPC, API calls, signing, payments, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-gates');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { decisionLog: null, incidentBoard: null, brief: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--decision-log') opts.decisionLog = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--incident-board') opts.incidentBoard = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--brief') opts.brief = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.decisionLog && !opts.incidentBoard && !opts.brief) throw new Error('at least one evidence packet is required');
  return opts;
}

function load(file, schema) {
  const body = read(file);
  const packet = JSON.parse(body);
  if (schema && packet.schema !== schema) throw new Error(`${path.basename(file)} must use ${schema}`);
  return { packet, file: rel(file), sha256: sha256(body) };
}
function statusFrom(packet) {
  const raw = String(packet?.status || packet?.decision || '').toUpperCase();
  if (raw === 'HOLD' || raw === 'BLOCK' || raw === 'OPEN' || raw === 'REVIEW') return raw;
  if (raw === 'CLOSED' || raw === 'CLEAR' || raw === 'READY' || raw === 'CLOSE') return 'READY';
  return 'UNKNOWN';
}
function tokenRows(packet, kind) {
  if (kind === 'decision') return (packet.decisions || []).map(row => ({ tokenId: String(row.tokenId), status: String(row.decision || 'UNKNOWN').toUpperCase(), reason: (row.reasons || []).join('; ') || 'decision packet', safeCommand: row.safeCommand }));
  if (kind === 'incident') return (packet.incidents || []).map(row => ({ tokenId: String(row.tokenId), status: String(row.route || row.status || 'UNKNOWN').toUpperCase() === 'CONTAIN' ? 'BLOCK' : String(row.route || row.status || 'UNKNOWN').toUpperCase() === 'INVESTIGATE' ? 'REVIEW' : 'READY', reason: row.issue || 'incident packet', safeCommand: `node src/agent-tools/service-portfolio-review.mjs --token ${row.tokenId}` }));
  return (packet.items || []).map(row => ({ tokenId: String(row.tokenId), status: String(row.status || 'UNKNOWN').toUpperCase(), reason: row.attention || 'brief packet', safeCommand: (row.safeCommands || [])[0] }));
}
function gateFor(rows) {
  if (rows.some(row => row.status === 'HOLD' || row.status === 'BLOCK')) return 'BLOCK';
  if (rows.some(row => ['OPEN', 'REVIEW', 'INVESTIGATE', 'UNKNOWN'].includes(row.status))) return 'HOLD';
  return 'GO';
}
export function buildPortfolioGate({ packets = [], now = new Date() } = {}) {
  if (!Array.isArray(packets) || !packets.length) throw new Error('at least one evidence packet is required');
  const allRows = packets.flatMap(({ packet, kind }) => tokenRows(packet, kind));
  if (!allRows.length || allRows.some(row => !/^\d+$/.test(row.tokenId))) throw new Error('evidence packets must contain numeric token rows');
  const byToken = new Map();
  for (const row of allRows) { if (!byToken.has(row.tokenId)) byToken.set(row.tokenId, []); byToken.get(row.tokenId).push(row); }
  const lanes = [...byToken.entries()].map(([tokenId, rows]) => {
    const decision = gateFor(rows);
    const reasons = [...new Set(rows.map(row => row.reason).filter(Boolean))].slice(0, 4);
    return { tokenId, decision, reasons, safeCommands: [...new Set(rows.map(row => row.safeCommand).filter(Boolean))].filter(command => !UNSAFE.test(command)).slice(0, 4), evidenceKinds: [...new Set(packets.map(item => item.kind))] };
  }).sort((a, b) => ({ BLOCK: 0, HOLD: 1, GO: 2 }[a.decision] - ({ BLOCK: 0, HOLD: 1, GO: 2 }[b.decision]) || Number(a.tokenId) - Number(b.tokenId)));
  const summary = { lanes: lanes.length, block: lanes.filter(l => l.decision === 'BLOCK').length, hold: lanes.filter(l => l.decision === 'HOLD').length, go: lanes.filter(l => l.decision === 'GO').length };
  const gate = summary.block ? 'BLOCK' : summary.hold ? 'HOLD' : 'GO';
  const packet = { schema: 'normies.servicePortfolioGate.v1', generatedAt: now.toISOString(), gate, summary, lanes, sources: packets.map(({ file, sha256: hash, kind }) => ({ file, sha256: hash, kind })), newVerb: 'Operators can gate a saved service portfolio before handing it to a live workflow.', boundary: 'Offline portfolio gate only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioGate(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}
export function validatePortfolioGate(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioGate.v1') errors.push('schema mismatch');
  if (!['GO', 'HOLD', 'BLOCK'].includes(packet?.gate)) errors.push('invalid gate');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.summary || !Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('gate fields required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`);
    if (!['GO', 'HOLD', 'BLOCK'].includes(lane.decision)) errors.push(`invalid decision ${lane.tokenId}`);
    if (!Array.isArray(lane.reasons) || !lane.reasons.length) errors.push(`missing reasons ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(command => UNSAFE.test(command))) errors.push(`unsafe command ${lane.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet?.sources || []))) errors.push('unsafe source');
  return errors;
}
function markdown(packet) { return ['# Normies service portfolio gate', '', `Gate: **${packet.gate}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | Block: ${packet.summary.block} | Hold: ${packet.summary.hold} | Go: ${packet.summary.go}`, '', '| Token | Gate | Reasons |', '|---:|---|---|', ...packet.lanes.map(l => `| #${l.tokenId} | ${l.decision} | ${l.reasons.join('; ')} |`), '', '## Safe local reruns', ...packet.lanes.flatMap(l => [`### #${l.tokenId}`, ...(l.safeCommands.length ? l.safeCommands.map(c => `- \`${c}\``) : ['- none'])]), '', '## Evidence sources', ...packet.sources.map(s => `- ${s.kind}: ${s.file} (${s.sha256})`), ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio gate</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.6rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.HOLD{color:#fc6}.GO{color:#8f8}</style><h1>Normies service portfolio gate</h1><p>Gate: <b class="${packet.gate}">${packet.gate}</b> | Block: ${packet.summary.block} | Hold: ${packet.summary.hold} | Go: ${packet.summary.go}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Gate</th><th>Reasons</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${l.decision}">${l.decision}</td><td>${esc(l.reasons.join('; '))}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['tokenId','decision','reasons','safeCommands','evidenceKinds'], ...packet.lanes.map(l => [l.tokenId,l.decision,l.reasons.join('|'),l.safeCommands.join('|'),l.evidenceKinds.join('|')])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-gate.json","utf8")); const bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send)/i; const ok=p.schema==="normies.servicePortfolioGate.v1"&&p.localOnly&&["GO","HOLD","BLOCK"].includes(p.gate)&&p.lanes.length>0&&!bad.test(JSON.stringify(p)); if(!ok) process.exit(1); console.log("PASS portfolio gate",p.gate,p.summary.lanes,"lanes");\'\n'; }
export function writePortfolioGate(packet, out = DEFAULT_OUT) { const dir = path.join(out, `gate-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-gate.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-gate.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-gate.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-gate.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-gate.mjs [--decision-log FILE] [--incident-board FILE] [--brief FILE] [--out DIR] [--json]'); }
function main() { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const sources = []; if (opts.decisionLog) sources.push({ ...load(opts.decisionLog, 'normies.servicePortfolioDecisionLog.v1'), kind: 'decision' }); if (opts.incidentBoard) sources.push({ ...load(opts.incidentBoard, 'normies.servicePortfolioIncidentBoard.v1'), kind: 'incident' }); if (opts.brief) sources.push({ ...load(opts.brief, 'normies.servicePortfolioBrief.v1'), kind: 'brief' }); const packet = buildPortfolioGate({ packets: sources }); const outputDir = writePortfolioGate(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(outputDir) }, null, 2) : `SERVICE_PORTFOLIO_GATE ${packet.gate} lanes=${packet.summary.lanes} output=${rel(outputDir)}`); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { main(); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

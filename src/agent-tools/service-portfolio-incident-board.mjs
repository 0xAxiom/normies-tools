#!/usr/bin/env node
/**
 * Offline incident command board for saved Normies service evidence.
 *
 * Collapses incident drills, support desks, and observability rooms into one
 * ordered containment, investigate, or handoff board. Local-only: no RPC,
 * API calls, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-incident-boards');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const SEVERITY = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
const STATUS = { BLOCK: 0, REVIEW: 1, READY: 2, UNKNOWN: 3 };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DATA, out: DEFAULT_OUT, token: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--token') opts.token = argValue(argv, ++i, arg).replace(/^token-/, '');
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && opts.token !== null && !/^\d+$/.test(opts.token)) throw new Error('--token must be numeric');
  return opts;
}

function latestJsonFiles(root, directory, fileName) {
  const base = path.join(root, directory);
  return entries(base).filter(entry => entry.isDirectory()).map(entry => path.join(base, entry.name, fileName)).filter(file => fs.existsSync(file)).sort();
}
function loadPacketFiles(root, token) {
  const specs = [
    ['service-incident-drills', 'drill.json', 'drill'],
    ['service-support-desks', 'support-desk.json', 'support'],
    ['service-observability-rooms', 'observability-room.json', 'observability'],
  ];
  const files = [];
  for (const [directory, fileName, kind] of specs) {
    const candidates = latestJsonFiles(root, directory, fileName).filter(file => !token || file.includes(`token-${token}-`));
    if (candidates.length) files.push({ file: candidates.at(-1), kind });
  }
  return files;
}
function normalizePacket(file, kind) {
  const body = read(file);
  const packet = JSON.parse(body);
  const lanes = Array.isArray(packet.lanes) ? packet.lanes : [];
  return lanes.map(lane => {
    const statusRaw = String(lane.status || packet.summary?.status || 'UNKNOWN').toUpperCase();
    const severityRaw = String(lane.severity || packet.severity || lane.priority || 'MEDIUM').toUpperCase();
    const evidence = [
      ...(lane.evidence || []),
      ...(lane.evidenceFiles || []).map(item => item.path || item),
      ...(lane.tickets || []).map(item => item.evidencePath).filter(Boolean),
    ].filter(Boolean);
    const issue = lane.issue || lane.readiness || lane.blockers?.[0] || lane.warnings?.[0] || `${kind} packet requires review`;
    return { tokenId: String(lane.tokenId), status: ['BLOCK', 'REVIEW', 'READY'].includes(statusRaw) ? statusRaw : 'UNKNOWN', severity: SEVERITY[severityRaw] === undefined ? 'MEDIUM' : severityRaw, owner: lane.owner || lane.recipient || packet.recipient || 'operator', issue: String(issue), evidence: [...new Set(evidence.map(String))].slice(0, 8), nextVerb: lane.nextVerb || lane.action || lane.readiness || `inspect ${kind} evidence`, source: rel(file), sourceHash: sha256(body), sourceKind: kind };
  });
}

function routeFor(item) {
  if (item.status === 'BLOCK' || item.severity === 'CRITICAL') return 'CONTAIN';
  if (item.status === 'REVIEW' || item.severity === 'HIGH') return 'INVESTIGATE';
  return 'HANDOFF';
}

export function buildIncidentBoard({ incidents, now = new Date(), sourceFiles = [] } = {}) {
  if (!Array.isArray(incidents) || !incidents.length) throw new Error('at least one incident lane is required');
  const normalized = incidents.map(item => {
    const tokenId = String(item.tokenId ?? '');
    if (!/^\d+$/.test(tokenId)) throw new Error(`invalid tokenId ${tokenId}`);
    const severity = String(item.severity || 'MEDIUM').toUpperCase();
    const status = String(item.status || 'UNKNOWN').toUpperCase();
    const row = { tokenId, status: ['BLOCK', 'REVIEW', 'READY'].includes(status) ? status : 'UNKNOWN', severity: SEVERITY[severity] === undefined ? 'MEDIUM' : severity, owner: String(item.owner || 'operator'), issue: String(item.issue || 'inspect local evidence'), evidence: [...new Set((item.evidence || []).map(String))].slice(0, 8), nextVerb: String(item.nextVerb || 'inspect local evidence'), source: item.source || null, sourceHash: item.sourceHash || null };
    return { ...row, route: routeFor(row), priority: routeFor(row) === 'CONTAIN' ? 'P0' : routeFor(row) === 'INVESTIGATE' ? 'P1' : 'P2' };
  }).sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || STATUS[a.status] - STATUS[b.status] || Number(a.tokenId) - Number(b.tokenId));
  const summary = { incidents: normalized.length, critical: normalized.filter(i => i.severity === 'CRITICAL').length, high: normalized.filter(i => i.severity === 'HIGH').length, open: normalized.filter(i => i.route !== 'HANDOFF').length, ready: normalized.filter(i => i.route === 'HANDOFF').length };
  const packet = {
    schema: 'normies.servicePortfolioIncidentBoard.v1', generatedAt: now.toISOString(), status: summary.open ? 'OPEN' : 'CLEAR', summary, incidents: normalized,
    sourceFiles, safeCommands: normalized.slice(0, 8).map(item => `node src/agent-tools/service-portfolio-review.mjs --token ${item.tokenId}`),
    nextVerbs: normalized.slice(0, 8).map(item => `${item.route.toLowerCase()} token ${item.tokenId}: ${item.nextVerb}`),
    newVerb: 'Owners can open one incident command board to contain, investigate, and hand off service lanes.',
    boundary: 'Offline incident command board only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true,
  };
  const errors = validateIncidentBoard(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateIncidentBoard(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioIncidentBoard.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.summary || !Array.isArray(packet?.incidents) || !Array.isArray(packet?.safeCommands)) errors.push('board fields required');
  for (const item of packet?.incidents || []) {
    if (!/^\d+$/.test(item.tokenId)) errors.push(`invalid token ${item.tokenId}`);
    if (!['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(item.status)) errors.push(`invalid status ${item.tokenId}`);
    if (!['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'].includes(item.severity)) errors.push(`invalid severity ${item.tokenId}`);
    if (!['CONTAIN', 'INVESTIGATE', 'HANDOFF'].includes(item.route)) errors.push(`invalid route ${item.tokenId}`);
    if (UNSAFE.test(JSON.stringify(item))) errors.push(`unsafe incident ${item.tokenId}`);
  }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio incident board', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Incidents: ${packet.summary.incidents} | Open: ${packet.summary.open} | Critical: ${packet.summary.critical} | High: ${packet.summary.high} | Ready: ${packet.summary.ready}`, '', '| Token | Route | Priority | Severity | Status | Owner | Issue |', '|---:|---|---|---|---|---|---|', ...packet.incidents.map(i => `| #${i.tokenId} | ${i.route} | ${i.priority} | ${i.severity} | ${i.status} | ${i.owner} | ${i.issue} |`), '', '## Safe next commands', ...packet.safeCommands.map(c => `- \`${c}\``), '', '## Next verbs', ...packet.nextVerbs.map(v => `- ${v}`), '', '## Evidence sources', ...(packet.sourceFiles.length ? packet.sourceFiles.map(s => `- ${s.file} (${s.sha256})`) : ['- direct input']), ''].join('\n');
}
function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio incident board</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.CONTAIN{color:#f88}.INVESTIGATE{color:#fc6}.HANDOFF{color:#8f8}</style><h1>Normies service portfolio incident board</h1><p>Status: <b>${esc(packet.status)}</b> | Open: ${packet.summary.open} | Critical: ${packet.summary.critical} | High: ${packet.summary.high}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Route</th><th>Priority</th><th>Severity</th><th>Status</th><th>Owner</th><th>Issue</th></tr>${packet.incidents.map(i => `<tr><td>#${esc(i.tokenId)}</td><td class="${i.route}">${i.route}</td><td>${i.priority}</td><td>${i.severity}</td><td>${i.status}</td><td>${esc(i.owner)}</td><td>${esc(i.issue)}</td></tr>`).join('')}</table><h2>Safe next commands</h2><ul>${packet.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`;
}
function csvText(packet) { return [['tokenId','route','priority','severity','status','owner','issue','evidence'], ...packet.incidents.map(i => [i.tokenId,i.route,i.priority,i.severity,i.status,i.owner,i.issue,i.evidence.join('|')])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("incident-board.json","utf8")); const unsafe=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send)/i; const ok=p.schema==="normies.servicePortfolioIncidentBoard.v1"&&p.localOnly&&p.incidents.length>0&&p.incidents.every(i=>["CONTAIN","INVESTIGATE","HANDOFF"].includes(i.route))&&!unsafe.test(JSON.stringify(p)); if(!ok) process.exit(1); console.log("PASS incident board",p.status,p.summary.incidents,"incidents",p.summary.open,"open");\'\n'; }
export function writeIncidentBoard(packet, out = DEFAULT_OUT) { const dir = path.join(out, `board-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'incident-board.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'incident-board.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'incident-board.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-incident-board.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-incident-board.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
function main() { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const files = loadPacketFiles(opts.root, opts.token); const incidents = files.flatMap(item => normalizePacket(item.file, item.kind)).filter(item => !opts.token || item.tokenId === opts.token); if (!incidents.length) throw new Error('no incident, support, or observability lanes found for the selected scope'); const sourceFiles = files.map(item => ({ file: rel(item.file), sha256: sha256(read(item.file)) })); const packet = buildIncidentBoard({ incidents, sourceFiles }); const outputDir = writeIncidentBoard(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(outputDir) }, null, 2) : `SERVICE_PORTFOLIO_INCIDENT_BOARD ${packet.status} incidents=${packet.summary.incidents} open=${packet.summary.open} output=${rel(outputDir)}`); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { main(); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

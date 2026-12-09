#!/usr/bin/env node
/** Open a local service portfolio radar from triage and alert packets. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_TRIAGE = path.join(DATA, 'service-portfolio-triages');
const DEFAULT_ALERTS = path.join(DATA, 'service-portfolio-alerts');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-radars');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { triage: null, alerts: null, triageRoot: DEFAULT_TRIAGE, alertsRoot: DEFAULT_ALERTS, out: DEFAULT_OUT, owner: 'operator', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--triage') opts.triage = path.resolve(value(argv, ++i, arg));
    else if (arg === '--alerts') opts.alerts = path.resolve(value(argv, ++i, arg));
    else if (arg === '--triage-root') opts.triageRoot = path.resolve(value(argv, ++i, arg));
    else if (arg === '--alerts-root') opts.alertsRoot = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = value(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function newest(root, filename, schema) {
  const found = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === filename) found.push(file); } };
  walk(root);
  return found.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid ${filename} ${file}: ${error.message}`); }
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema}: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(read(file)) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function loadPacket(file, filename, schema) {
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid ${filename}: ${error.message}`); }
  if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema}: ${file}`);
  return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(read(file)) };
}

function sourceOrLatest(file, root, filename, schema) {
  return file ? loadPacket(file, filename, schema) : newest(root, filename, schema);
}

const severityRank = { BLOCK: 5, P0: 4, HIGH: 3, P1: 2, REVIEW: 1, INFO: 0 };
function rank(item) { return severityRank[item.severity] ?? 0; }

export function buildPortfolioRadar({ triage, alerts, now = new Date(), owner = 'operator' } = {}) {
  if (!triage?.packet || !alerts?.packet) throw new Error('triage and alerts packets are required');
  const tickets = Array.isArray(triage.packet.tickets) ? triage.packet.tickets : [];
  const alertRows = Array.isArray(alerts.packet.alerts) ? alerts.packet.alerts : [];
  if (!tickets.length) throw new Error('triage packet must contain tickets');
  const alertsByToken = new Map();
  for (const alert of alertRows) { const id = String(alert.tokenId); if (!alertsByToken.has(id)) alertsByToken.set(id, []); alertsByToken.get(id).push(alert); }
  const rows = tickets.map(ticket => {
    const tokenId = String(ticket.tokenId);
    const tokenAlerts = alertsByToken.get(tokenId) || [];
    const topAlert = [...tokenAlerts].sort((a, b) => rank(b) - rank(a))[0] || null;
    const severity = topAlert?.severity || ticket.severity;
    return {
      rank: 0, tokenId, severity, owner: String(owner), route: String(ticket.route || 'operator-review'),
      issue: String(topAlert?.title || ticket.issue || 'inspect local evidence'),
      evidence: topAlert ? String(topAlert.detail || '') : 'No matching alert packet row; verify the triage evidence locally.',
      nextVerb: String(topAlert?.nextVerb || ticket.acceptance || 'rerun the local verifier'),
      safeCommand: String(ticket.safeCommand || 'node src/agent-tools/service-portfolio-triage.mjs --help'),
      alertCount: tokenAlerts.length,
      sourceTicketRank: Number(ticket.rank || 0),
    };
  }).sort((a, b) => rank(b) - rank(a) || a.sourceTicketRank - b.sourceTicketRank || Number(a.tokenId) - Number(b.tokenId));
  rows.forEach((row, index) => { row.rank = index + 1; });
  const counts = Object.fromEntries(['BLOCK', 'HIGH', 'P0', 'P1', 'REVIEW', 'INFO'].map(level => [level, rows.filter(row => row.severity === level).length]));
  const packet = {
    schema: 'normies.servicePortfolioRadar.v1', generatedAt: now.toISOString(), status: rows.some(row => ['BLOCK', 'P0', 'HIGH'].includes(row.severity)) ? 'REVIEW' : 'READY',
    summary: { lanes: rows.length, alerts: alertRows.length, owner: String(owner), counts },
    sources: { triage: { file: rel(triage.file), generatedAt: triage.generatedAt, sha256: triage.sha256 }, alerts: { file: rel(alerts.file), generatedAt: alerts.generatedAt, sha256: alerts.sha256 } },
    rows,
    safeCommands: [...new Set(['node src/agent-tools/service-portfolio-triage.mjs --help', ...rows.map(row => row.safeCommand)])],
    newVerb: 'Owners can open one evidence-ranked radar that routes the next local service review before live work.',
    boundary: 'Offline local service portfolio radar only. Context and rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validatePortfolioRadar(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validatePortfolioRadar(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioRadar.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!/^[a-f0-9]{64}$/.test(packet?.sources?.triage?.sha256 || '') || !/^[a-f0-9]{64}$/.test(packet?.sources?.alerts?.sha256 || '')) errors.push('source hashes required');
  if (!Array.isArray(packet?.rows) || !Array.isArray(packet?.safeCommands)) errors.push('radar arrays required');
  for (const row of packet?.rows || []) { if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid radar token ${row.tokenId}`); if (!row.severity || !row.issue || !row.nextVerb) errors.push(`incomplete radar row ${row.tokenId}`); if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe radar row ${row.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio radar', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Alerts: ${p.summary.alerts} | Owner: ${p.summary.owner}`, '', '| Rank | Token | Severity | Route | Issue | Next verb |', '|---:|---:|---|---|---|---|', ...p.rows.map(row => `| ${row.rank} | #${row.tokenId} | ${row.severity} | ${row.route} | ${row.issue} ${row.evidence} | ${row.nextVerb} |`), '', '## Safe local commands', ...p.safeCommands.map(command => `- \`${command}\``), '', `Triage source: ${p.sources.triage.file}`, `Alerts source: ${p.sources.alerts.file}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio radar</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK,.P0{color:#f88}.HIGH{color:#f96}.P1,.REVIEW{color:#fc6}.INFO{color:#9cf}code{color:#9cf}</style><h1>Normies service portfolio radar</h1><p>Status: <b>${esc(p.status)}</b> | Lanes: ${p.summary.lanes} | Alerts: ${p.summary.alerts}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Token</th><th>Severity</th><th>Route</th><th>Issue</th><th>Next verb</th></tr>${p.rows.map(row => `<tr><td>${row.rank}</td><td>#${esc(row.tokenId)}</td><td class="${esc(row.severity)}">${esc(row.severity)}</td><td>${esc(row.route)}</td><td>${esc(row.issue)} ${esc(row.evidence)}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${p.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','tokenId','severity','owner','route','issue','evidence','nextVerb','safeCommand'], ...p.rows.map(row => [row.rank,row.tokenId,row.severity,row.owner,row.route,row.issue,row.evidence,row.nextVerb,row.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("radar.json","utf8")); if(p.schema!=="normies.servicePortfolioRadar.v1"||!p.localOnly||!p.sources.triage.sha256||!p.sources.alerts.sha256||p.rows.some(r=>!/^\\d+$/.test(r.tokenId)||!r.nextVerb)) process.exit(1); console.log("PASS service portfolio radar",p.summary.lanes,"lanes");\'\n'; }

export function writePortfolioRadar(packet, out = DEFAULT_OUT) { const dir = path.join(out, `radar-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'radar.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'radar.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'radar.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-radar.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-radar.mjs [--triage FILE] [--alerts FILE] [--triage-root DIR] [--alerts-root DIR] [--out DIR] [--owner NAME] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const triage = sourceOrLatest(opts.triage, opts.triageRoot, 'triage.json', 'normies.servicePortfolioTriage.v1'); const alerts = sourceOrLatest(opts.alerts, opts.alertsRoot, 'alerts.json', 'normies.servicePortfolioAlerts.v1'); if (!triage || !alerts) throw new Error('one triage packet and one alerts packet are required'); const packet = buildPortfolioRadar({ triage, alerts, owner: opts.owner }); packet.outputDir = rel(writePortfolioRadar(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_RADAR ${packet.status} lanes=${packet.summary.lanes} alerts=${packet.summary.alerts} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

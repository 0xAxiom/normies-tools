#!/usr/bin/env node
/** Turn a saved portfolio command center into an owner-assigned triage board. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-triages');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'operator', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = value(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findLatest(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'command-center.json') files.push(file); } };
  walk(root);
  return files.map(file => { const body = read(file); let packet; try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid command center JSON ${file}: ${error.message}`); } if (packet?.schema !== 'normies.servicePortfolioCommandCenter.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid portfolio command center: ${file}`); return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(body) }; }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function severity(action) { return action.state === 'HOLD' || Number(action.alerts || 0) >= 3 ? 'P0' : 'P1'; }
function acceptance(action) { return action.state === 'HOLD' ? `Evidence for token ${action.tokenId} is complete, safe, and passes the local verifier.` : `The local verifier for token ${action.tokenId} passes and the next verb is recorded.`; }

export function buildPortfolioTriage({ root = DEFAULT_ROOT, now = new Date(), owner = 'operator' } = {}) {
  const source = findLatest(root);
  if (!source) throw new Error('one portfolio command center is required');
  const actions = Array.isArray(source.packet.actions) ? source.packet.actions : [];
  if (!actions.length) throw new Error('portfolio command center must contain at least one action');
  const tickets = actions.map((action, index) => ({
    rank: index + 1, tokenId: String(action.tokenId), severity: severity(action), owner: String(owner), route: String(action.route || 'operator-review'),
    issue: String(action.ownerQuestion || action.nextVerb || 'inspect local evidence'),
    acceptance: acceptance(action), safeCommand: String(action.safeCommand || 'node src/agent-tools/service-portfolio-command-center.mjs --help'),
    sourceRank: Number(action.rank || index + 1),
  }));
  const packet = {
    schema: 'normies.servicePortfolioTriage.v1', generatedAt: now.toISOString(), status: tickets.some(t => t.severity === 'P0') ? 'REVIEW' : 'READY',
    source: { commandCenter: { file: rel(source.file), generatedAt: source.generatedAt, sha256: source.sha256 } },
    summary: { tickets: tickets.length, p0: tickets.filter(t => t.severity === 'P0').length, p1: tickets.filter(t => t.severity === 'P1').length, owner: String(owner) },
    tickets, ownerChecklist: tickets.map(t => `Owner ${t.owner}: resolve token ${t.tokenId} and prove: ${t.acceptance}`),
    safeCommands: [...new Set(['node src/agent-tools/service-portfolio-command-center.mjs --help', ...tickets.map(t => t.safeCommand)])],
    newVerb: 'Owners can triage a saved portfolio into assigned P0/P1 tickets with acceptance checks before live work.',
    boundary: 'Offline local triage only. Context and rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validatePortfolioTriage(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validatePortfolioTriage(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioTriage.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!/^[a-f0-9]{64}$/.test(packet?.source?.commandCenter?.sha256 || '')) errors.push('command-center hash required');
  if (!Array.isArray(packet?.tickets) || !Array.isArray(packet?.safeCommands)) errors.push('triage arrays required');
  for (const ticket of packet?.tickets || []) { if (!/^\d+$/.test(String(ticket.tokenId))) errors.push(`invalid ticket token ${ticket.tokenId}`); if (!['P0', 'P1'].includes(ticket.severity)) errors.push(`invalid severity ${ticket.tokenId}`); if (UNSAFE.test(JSON.stringify(ticket))) errors.push(`unsafe ticket ${ticket.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio triage', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Tickets: ${p.summary.tickets} | P0: ${p.summary.p0} | P1: ${p.summary.p1} | Owner: ${p.summary.owner}`, '', '## Triage tickets', '', '| Rank | Token | Severity | Owner | Route | Issue | Acceptance |', '|---:|---:|---|---|---|---|---|', ...p.tickets.map(t => `| ${t.rank} | #${t.tokenId} | ${t.severity} | ${t.owner} | ${t.route} | ${t.issue} | ${t.acceptance} |`), '', '## Owner checklist', ...p.ownerChecklist.map(c => `- ${c}`), '', '## Safe local commands', ...p.safeCommands.map(c => `- \`${c}\``), '', `Source: ${p.source.commandCenter.file}`, `SHA-256: ${p.source.commandCenter.sha256}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio triage</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}code{color:#9cf}</style><h1>Normies service portfolio triage</h1><p>Status: <b>${esc(p.status)}</b> | Tickets: ${p.summary.tickets} | P0: ${p.summary.p0} | P1: ${p.summary.p1}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Token</th><th>Severity</th><th>Owner</th><th>Route</th><th>Issue</th><th>Acceptance</th></tr>${p.tickets.map(t => `<tr><td>${t.rank}</td><td>#${esc(t.tokenId)}</td><td class="${esc(t.severity)}">${esc(t.severity)}</td><td>${esc(t.owner)}</td><td>${esc(t.route)}</td><td>${esc(t.issue)}</td><td>${esc(t.acceptance)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','tokenId','severity','owner','route','issue','acceptance','safeCommand'], ...p.tickets.map(t => [t.rank,t.tokenId,t.severity,t.owner,t.route,t.issue,t.acceptance,t.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("triage.json","utf8")); if(p.schema!=="normies.servicePortfolioTriage.v1"||!p.localOnly||p.tickets.some(t=>!/^\\d+$/.test(t.tokenId)||!/(P0|P1)/.test(t.severity))) process.exit(1); console.log("PASS portfolio triage",p.summary.tickets,"tickets");\'\n'; }
export function writePortfolioTriage(packet, out = DEFAULT_OUT) { const dir = path.join(out, `triage-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'triage.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'OPEN_ME.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'tickets.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-triage.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-triage.mjs [--root DIR] [--out DIR] [--owner NAME] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioTriage(opts); const dir = writePortfolioTriage(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_TRIAGE ${packet.status} tickets=${packet.summary.tickets} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

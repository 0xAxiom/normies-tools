#!/usr/bin/env node
/** Open a ranked, local-only command center from the latest portfolio checkpoint. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-command-centers');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findLatest(root) {
  const files = [];
  const walk = dir => {
    for (const entry of entries(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === 'portfolio-checkpoint.json') files.push(file);
    }
  };
  walk(root);
  return files.map(file => {
    const body = read(file);
    let packet;
    try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid checkpoint JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioCheckpoint.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid portfolio checkpoint: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(body) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function questionFor(lane) {
  if (lane.state === 'HOLD' || lane.route === 'owner-review') return `What evidence is missing or unsafe for token ${lane.tokenId}, and who owns the repair?`;
  return `Which local verifier confirms token ${lane.tokenId} can move from review to handoff?`;
}

function commandFor(lane) {
  if (lane.state === 'HOLD') return `node src/agent-tools/service-portfolio-reconciler.mjs --help`;
  return `node src/agent-tools/service-portfolio-checkpoint.mjs --help`;
}

export function buildPortfolioCommandCenter({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const source = findLatest(root);
  if (!source) throw new Error('one portfolio checkpoint is required');
  const lanes = Array.isArray(source.packet.lanes) ? source.packet.lanes : [];
  if (!lanes.length) throw new Error('portfolio checkpoint must contain at least one lane');
  const actions = lanes.filter(lane => lane.state !== 'CLOSED').sort((a, b) => {
    const rank = { HOLD: 0, OPEN: 1, CLOSED: 2 };
    return (rank[a.state] ?? 9) - (rank[b.state] ?? 9) || Number(b.alerts || 0) - Number(a.alerts || 0) || String(a.tokenId).localeCompare(String(b.tokenId), undefined, { numeric: true });
  }).map((lane, index) => ({
    rank: index + 1,
    tokenId: String(lane.tokenId),
    state: String(lane.state),
    route: String(lane.route),
    priority: lane.state === 'HOLD' ? 'P0' : 'P1',
    alerts: Number(lane.alerts || 0),
    evidenceCount: Number(lane.evidenceCount || 0),
    nextVerb: String(lane.nextVerb || 'inspect local evidence'),
    ownerQuestion: questionFor(lane),
    safeCommand: commandFor(lane),
  }));
  const packet = {
    schema: 'normies.servicePortfolioCommandCenter.v1',
    generatedAt: now.toISOString(),
    status: source.packet.status,
    source: { checkpoint: { file: rel(source.file), generatedAt: source.generatedAt, sha256: source.sha256 } },
    summary: { lanes: lanes.length, actions: actions.length, hold: actions.filter(a => a.state === 'HOLD').length, open: actions.filter(a => a.state === 'OPEN').length, closed: lanes.filter(l => l.state === 'CLOSED').length },
    actions,
    ownerQuestions: actions.map(a => a.ownerQuestion),
    safeCommands: ['node src/agent-tools/service-portfolio-checkpoint.mjs --help', ...actions.map(a => a.safeCommand)],
    newVerb: 'Owners can open one portfolio command center and route the next safe local action without scanning every packet by hand.',
    boundary: 'Offline local portfolio command center only. Context and rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validatePortfolioCommandCenter(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioCommandCenter(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioCommandCenter.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!/^[a-f0-9]{64}$/.test(packet?.source?.checkpoint?.sha256 || '')) errors.push('checkpoint hash required');
  if (!Array.isArray(packet?.actions) || !Array.isArray(packet?.safeCommands)) errors.push('command-center arrays required');
  for (const action of packet?.actions || []) {
    if (!/^\d+$/.test(String(action.tokenId))) errors.push(`invalid action token ${action.tokenId}`);
    if (!['HOLD', 'OPEN'].includes(action.state)) errors.push(`invalid action state ${action.tokenId}`);
    if (UNSAFE.test(JSON.stringify(action))) errors.push(`unsafe action ${action.tokenId}`);
  }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) {
  return ['# Normies service portfolio command center', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Actions: ${p.summary.actions} | Hold: ${p.summary.hold} | Open: ${p.summary.open} | Closed: ${p.summary.closed}`, '', '## Ranked actions', '', '| Rank | Token | State | Priority | Route | Alerts | Evidence | Next verb | Owner question |', '|---:|---:|---|---|---|---:|---:|---|---|', ...p.actions.map(a => `| ${a.rank} | #${a.tokenId} | ${a.state} | ${a.priority} | ${a.route} | ${a.alerts} | ${a.evidenceCount} | ${a.nextVerb} | ${a.ownerQuestion} |`), '', '## Safe local commands', ...p.safeCommands.map(c => `- \`${c}\``), '', '## Source', `- Checkpoint: ${p.source.checkpoint.file}`, `- SHA-256: ${p.source.checkpoint.sha256}`, ''].join('\n');
}

function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio command center</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.HOLD{color:#f88}.OPEN{color:#fc6}code{color:#9cf}</style><h1>Normies service portfolio command center</h1><p>Status: <b>${esc(p.status)}</b> | Actions: ${p.summary.actions} | Hold: ${p.summary.hold} | Open: ${p.summary.open}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Token</th><th>State</th><th>Priority</th><th>Route</th><th>Alerts</th><th>Evidence</th><th>Next verb</th><th>Owner question</th></tr>${p.actions.map(a => `<tr><td>${a.rank}</td><td>#${esc(a.tokenId)}</td><td class="${esc(a.state)}">${esc(a.state)}</td><td>${esc(a.priority)}</td><td>${esc(a.route)}</td><td>${a.alerts}</td><td>${a.evidenceCount}</td><td>${esc(a.nextVerb)}</td><td>${esc(a.ownerQuestion)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','tokenId','state','priority','route','alerts','evidenceCount','nextVerb','ownerQuestion'], ...p.actions.map(a => [a.rank,a.tokenId,a.state,a.priority,a.route,a.alerts,a.evidenceCount,a.nextVerb,a.ownerQuestion])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("command-center.json","utf8")); if(p.schema!=="normies.servicePortfolioCommandCenter.v1"||!p.localOnly||!p.source?.checkpoint?.sha256||p.actions.some(a=>!/^\\d+$/.test(a.tokenId)||!/(HOLD|OPEN)/.test(a.state))) process.exit(1); console.log("PASS portfolio command center",p.summary.actions,"actions",p.summary.hold,"hold");\'\n'; }

export function writePortfolioCommandCenter(packet, out = DEFAULT_OUT) { const dir = path.join(out, `center-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'command-center.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'OPEN_ME.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'actions.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-command-center.sh'), verifier(), { mode: 0o755 }); return dir; }

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-command-center.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioCommandCenter(opts); const dir = writePortfolioCommandCenter(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_COMMAND_CENTER ${packet.status} actions=${packet.summary.actions} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

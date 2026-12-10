#!/usr/bin/env node
/**
 * Build a portable operator pack from saved service portfolio evidence.
 *
 * This is local-only review routing. It reads saved JSON packets, ranks the
 * lanes that need attention, and emits a self-verifying handoff bundle. It
 * never grants wallet, signer, spend, deployment, posting, or broadcast power.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-operator-packs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const STATUS_RANK = { BLOCK: 0, HOLD: 0, REVIEW: 1, OPEN: 1, READY: 2, PASS: 2, CLOSED: 3, INFO: 3 };
const sha = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const exists = file => { try { return fs.existsSync(file); } catch { return false; } };
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { input: null, token: null, out: DEFAULT_OUT, owner: 'operator', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input') opts.input = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') opts.token = value(argv, ++i, arg);
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = value(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.input && !opts.token) throw new Error('choose --input DIR or --token ID');
  if (!opts.help && opts.input && opts.token) throw new Error('choose either --input or --token, not both');
  return opts;
}

function collectFiles(root) {
  if (!exists(root)) throw new Error(`input directory not found: ${root}`);
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.json')) files.push(file);
    }
  };
  walk(root);
  return files.sort();
}

function packetStatus(packet) {
  return String(packet?.status || packet?.decision || packet?.severity || 'INFO').toUpperCase();
}
function tokenOf(packet, file) {
  const raw = packet?.tokenId ?? packet?.token ?? packet?.id ?? file.match(/token[-_](\d+)/i)?.[1];
  return raw === undefined || raw === null ? 'portfolio' : String(raw);
}
function titleOf(packet, tokenId) { return packet?.normieName || packet?.name || (tokenId === 'portfolio' ? 'Portfolio' : `Normie #${tokenId}`); }
function nextVerb(packet, status) {
  if (typeof packet?.nextVerb === 'string' && packet.nextVerb.trim()) return packet.nextVerb;
  if (Array.isArray(packet?.safeCommands) && packet.safeCommands.length) return 'rerun the saved local verifier and inspect the packet';
  if (status === 'BLOCK' || status === 'HOLD') return 'inspect the blocking evidence before any live work';
  if (status === 'REVIEW' || status === 'OPEN') return 'review the newest evidence and assign an owner';
  return 'record the next local check';
}

export function buildPack(files, { now = new Date(), owner = 'operator' } = {}) {
  if (!Array.isArray(files) || !files.length) throw new Error('no JSON evidence packets found');
  const rows = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    const packet = readJson(file);
    if (!packet || typeof packet !== 'object') throw new Error(`invalid JSON packet: ${file}`);
    const status = packetStatus(packet);
    const tokenId = tokenOf(packet, file);
    return { tokenId, name: titleOf(packet, tokenId), status, rank: STATUS_RANK[status] ?? 4, nextVerb: nextVerb(packet, status), source: rel(file), sha256: sha(raw), packetSchema: packet.schema || 'unknown', generatedAt: packet.generatedAt || null };
  }).sort((a, b) => a.rank - b.rank || Number(a.tokenId) - Number(b.tokenId) || a.source.localeCompare(b.source));
  const priority = rows.map((row, index) => ({ ...row, priority: index === 0 ? 'P0' : index === 1 ? 'P1' : 'P2', action: `${row.nextVerb} for ${row.name}` }));
  const counts = Object.fromEntries([...new Set(priority.map(row => row.status))].sort().map(status => [status, priority.filter(row => row.status === status).length]));
  const status = priority.some(row => ['BLOCK', 'HOLD'].includes(row.status)) ? 'HOLD' : priority.some(row => ['REVIEW', 'OPEN'].includes(row.status)) ? 'REVIEW' : 'READY';
  return {
    schema: 'normies.servicePortfolioOperatorPack.v1', generatedAt: now.toISOString(), owner: String(owner), status,
    summary: { packets: priority.length, statusCounts: counts, priorityActions: priority.filter(row => ['P0', 'P1'].includes(row.priority)).length },
    actions: priority,
    safeCommands: ['node src/agent-tools/service-portfolio-operator-pack.mjs --help', 'node src/agent-tools/service-portfolio-review.mjs --help'],
    boundary: 'Offline local operator routing only. Context and review output, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
}

export function validatePack(pack) {
  const errors = [];
  if (pack?.schema !== 'normies.servicePortfolioOperatorPack.v1') errors.push('schema mismatch');
  if (pack?.localOnly !== true || !/not .*authority/i.test(pack?.boundary || '')) errors.push('negative local-only boundary required');
  if (!Array.isArray(pack?.actions) || !pack.actions.length) errors.push('actions required');
  for (const row of pack?.actions || []) {
    if (!['P0', 'P1', 'P2'].includes(row.priority)) errors.push(`invalid priority ${row.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(row.sha256 || '')) errors.push(`source hash required ${row.source}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe action ${row.tokenId}`);
  }
  for (const command of pack?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  if (!['READY', 'REVIEW', 'HOLD'].includes(pack?.status)) errors.push('invalid pack status');
  return errors;
}

function markdown(pack) {
  const lines = ['# Normies service portfolio operator pack', '', `Status: **${pack.status}**`, `Generated: ${pack.generatedAt}`, `Owner: ${pack.owner}`, '', pack.boundary, '', `Packets: ${pack.summary.packets} | Priority actions: ${pack.summary.priorityActions}`, '', '| Priority | Status | Normie | Next action | Evidence |', '|---|---|---|---|---|'];
  for (const row of pack.actions) lines.push(`| ${row.priority} | ${row.status} | ${row.name} (#${row.tokenId}) | ${row.action} | ${row.source} |`);
  lines.push('', '## Safe local commands', ...pack.safeCommands.map(command => `- \`${command}\``), '', 'This pack is a routing surface only. It does not authorize live actions.', '');
  return lines.join('\n');
}
function html(pack) { return `<!doctype html><meta charset="utf-8"><title>Normies operator pack</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#aaa}.HOLD{color:#f88}.REVIEW{color:#fc6}.READY{color:#9c9}code{color:#9cf}</style><h1>Normies service portfolio operator pack</h1><p>Status: <b class="${esc(pack.status)}">${esc(pack.status)}</b> | Owner: ${esc(pack.owner)} | Packets: ${pack.summary.packets}</p><p>${esc(pack.boundary)}</p><table><tr><th>Priority</th><th>Status</th><th>Normie</th><th>Action</th><th>Evidence</th></tr>${pack.actions.map(row => `<tr><td class="${esc(row.priority)}">${esc(row.priority)}</td><td>${esc(row.status)}</td><td>${esc(row.name)} (#${esc(row.tokenId)})</td><td>${esc(row.action)}</td><td><code>${esc(row.source)}</code></td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${pack.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`; }
function csvText(pack) { return [['priority','status','tokenId','name','action','source','sha256'], ...pack.actions.map(row => [row.priority,row.status,row.tokenId,row.name,row.action,row.source,row.sha256])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("operator-pack.json","utf8")); if(p.schema!=="normies.servicePortfolioOperatorPack.v1"||p.localOnly!==true||!p.actions.length||p.actions.some(r=>!/^([a-f0-9]{64})$/.test(r.sha256)||!/^P[012]$/.test(r.priority))) process.exit(1); console.log("PASS operator pack",p.status,p.actions.length,"actions");\'\n'; }

export function writePack(pack, out) {
  const dir = path.join(out, `pack-${pack.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'operator-pack.json'), JSON.stringify({ ...pack, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'operator-pack.md'), markdown(pack));
  fs.writeFileSync(path.join(dir, 'operator-pack.csv'), csvText(pack));
  fs.writeFileSync(path.join(dir, 'index.html'), html(pack));
  fs.writeFileSync(path.join(dir, 'verify-operator-pack.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-operator-pack.mjs --input DIR [--out DIR] [--owner NAME] [--json]\n   or: node src/agent-tools/service-portfolio-operator-pack.mjs --token ID [--out DIR] [--owner NAME] [--json]'); }
function tokenInput(token) { return path.join(ROOT, 'data', 'service-portfolio-reviews', `token-${token}`); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const root = opts.input || tokenInput(opts.token); const pack = buildPack(collectFiles(root), { owner: opts.owner }); const errors = validatePack(pack); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); pack.outputDir = rel(writePack(pack, opts.out)); console.log(opts.json ? JSON.stringify(pack, null, 2) : `SERVICE_PORTFOLIO_OPERATOR_PACK ${pack.status} packets=${pack.summary.packets} priority=${pack.summary.priorityActions} output=${pack.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

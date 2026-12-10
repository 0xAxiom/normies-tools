#!/usr/bin/env node
/** Close one local service portfolio radar cycle without live authority. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-closures');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { before: null, after: null, out: DEFAULT_OUT, owner: 'operator', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--before') opts.before = path.resolve(value(argv, ++i, arg));
    else if (arg === '--after') opts.after = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = value(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.before || !opts.after) throw new Error('--before and --after radar packets are required');
  return opts;
}

function readSource(file) {
  let packet;
  try { packet = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`invalid radar ${file}: ${error.message}`); }
  if (packet?.schema !== 'normies.servicePortfolioRadar.v1' || !packet.generatedAt) throw new Error(`invalid radar schema: ${file}`);
  return { file, packet, sha256: sha256(fs.readFileSync(file)) };
}

function fingerprint(row) { return JSON.stringify([row.issue || '', row.nextVerb || '']); }
const severity = row => String(row?.severity || 'INFO').toUpperCase();
const open = row => !['INFO', 'CLOSED', 'RESOLVED'].includes(severity(row));

export function classifyChanges(before, after) {
  const oldRows = new Map((before.rows || []).map(row => [String(row.tokenId), row]));
  const newRows = new Map((after.rows || []).map(row => [String(row.tokenId), row]));
  const result = [];
  for (const [tokenId, row] of newRows) {
    const previous = oldRows.get(tokenId);
    if (!previous) result.push({ kind: 'NEW', tokenId, from: 'ABSENT', to: severity(row), issue: row.issue || '', nextVerb: row.nextVerb || '' });
    else if (fingerprint(previous) === fingerprint(row) && severity(previous) === severity(row)) result.push({ kind: 'PERSISTENT', tokenId, from: severity(previous), to: severity(row), issue: row.issue || '', nextVerb: row.nextVerb || '' });
    else result.push({ kind: 'CHANGED', tokenId, from: severity(previous), to: severity(row), issue: row.issue || '', nextVerb: row.nextVerb || '' });
  }
  for (const [tokenId, row] of oldRows) if (!newRows.has(tokenId)) result.push({ kind: 'RESOLVED', tokenId, from: severity(row), to: 'CLOSED', issue: row.issue || '', nextVerb: 'record closure and recheck the next cycle' });
  const rank = { NEW: 0, CHANGED: 1, PERSISTENT: 2, RESOLVED: 3 };
  return result.sort((a, b) => rank[a.kind] - rank[b.kind] || Number(a.tokenId) - Number(b.tokenId));
}

export function buildClosure({ before, after, now = new Date(), owner = 'operator' } = {}) {
  if (!before?.packet || !after?.packet) throw new Error('before and after radar packets are required');
  const changes = classifyChanges(before.packet, after.packet);
  const active = changes.filter(row => row.kind !== 'RESOLVED' && row.to !== 'INFO');
  const hard = active.some(row => ['BLOCK', 'P0', 'HIGH'].includes(row.to));
  const status = hard ? 'HOLD' : active.length ? 'REVIEW' : 'CLOSED';
  const packet = {
    schema: 'normies.servicePortfolioClosure.v1', generatedAt: now.toISOString(), owner: String(owner), status,
    summary: { changes: changes.length, new: changes.filter(r => r.kind === 'NEW').length, changed: changes.filter(r => r.kind === 'CHANGED').length, persistent: changes.filter(r => r.kind === 'PERSISTENT').length, resolved: changes.filter(r => r.kind === 'RESOLVED').length, open: active.length },
    sources: { before: { file: rel(before.file), generatedAt: before.packet.generatedAt, sha256: before.sha256 }, after: { file: rel(after.file), generatedAt: after.packet.generatedAt, sha256: after.sha256 } },
    changes,
    safeCommands: ['node src/agent-tools/service-portfolio-radar.mjs --help', 'node src/agent-tools/service-portfolio-closure.mjs --help'],
    newVerb: 'Owners can close one local service review cycle and see what persisted, changed, resolved, or needs another safe review.',
    boundary: 'Offline local service portfolio closeout only. Context and review routing, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateClosure(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateClosure(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioClosure.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  for (const key of ['before', 'after']) if (!/^[a-f0-9]{64}$/.test(packet?.sources?.[key]?.sha256 || '')) errors.push(`${key} source hash required`);
  if (!Array.isArray(packet?.changes) || !Array.isArray(packet?.safeCommands)) errors.push('closeout arrays required');
  for (const row of packet?.changes || []) { if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid token ${row.tokenId}`); if (!['NEW','CHANGED','PERSISTENT','RESOLVED'].includes(row.kind)) errors.push(`invalid change kind ${row.kind}`); if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe change ${row.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  if (!['CLOSED', 'REVIEW', 'HOLD'].includes(packet?.status)) errors.push('invalid closure status');
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio closeout', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, `Owner: ${packet.owner}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Changes: ${packet.summary.changes} | New: ${packet.summary.new} | Changed: ${packet.summary.changed} | Persistent: ${packet.summary.persistent} | Resolved: ${packet.summary.resolved} | Open: ${packet.summary.open}`, '', '| Kind | Token | From | To | Issue | Next verb |', '|---|---:|---|---|---|---|', ...packet.changes.map(row => `| ${row.kind} | #${row.tokenId} | ${row.from} | ${row.to} | ${row.issue} | ${row.nextVerb} |`), '', '## Safe local commands', ...packet.safeCommands.map(command => `- \`${command}\``), '', `Before: ${packet.sources.before.file}`, `After: ${packet.sources.after.file}`, ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio closeout</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.RESOLVED{color:#9c9}.HOLD{color:#f88}.REVIEW{color:#fc6}.CLOSED{color:#9c9}code{color:#9cf}</style><h1>Normies service portfolio closeout</h1><p class="${esc(packet.status)}">Status: <b>${esc(packet.status)}</b> | Owner: ${esc(packet.owner)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Kind</th><th>Token</th><th>From</th><th>To</th><th>Issue</th><th>Next verb</th></tr>${packet.changes.map(row => `<tr><td>${esc(row.kind)}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.from)}</td><td>${esc(row.to)}</td><td>${esc(row.issue)}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${packet.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`; }
function csvText(packet) { return [['kind','tokenId','from','to','issue','nextVerb'], ...packet.changes.map(row => [row.kind,row.tokenId,row.from,row.to,row.issue,row.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("closure.json","utf8")); if(p.schema!=="normies.servicePortfolioClosure.v1"||p.localOnly!==true||!p.sources.before.sha256||!p.sources.after.sha256||p.changes.some(r=>!/^\\d+$/.test(r.tokenId))) process.exit(1); console.log("PASS service portfolio closeout",p.status,p.summary.changes,"changes");\'\n'; }

export function writeClosure(packet, out = DEFAULT_OUT) { const dir = path.join(out, `closure-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'closure.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'closure.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'closure.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-closure.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-closure.mjs --before FILE --after FILE [--out DIR] [--owner NAME] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildClosure({ before: readSource(opts.before), after: readSource(opts.after), owner: opts.owner }); packet.outputDir = rel(writeClosure(packet, opts.out)); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_CLOSURE ${packet.status} changes=${packet.summary.changes} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

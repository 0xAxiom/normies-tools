#!/usr/bin/env node
/** Build a local operating plan from a portfolio checkpoint and capacity forecast. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-operating-plans');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function latest(root, fileName, schema) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === fileName) files.push(file); } };
  walk(root);
  return files.map(file => {
    const body = fs.readFileSync(file, 'utf8');
    const packet = JSON.parse(body);
    if (packet?.schema !== schema || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) throw new Error(`invalid ${schema} packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(body) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'operator', json: false, help: false };
  const value = (i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
  for (let i = 0; i < argv.length; i++) { const arg = argv[i]; if (arg === '--root') opts.root = path.resolve(value(++i, arg)); else if (arg === '--out') opts.out = path.resolve(value(++i, arg)); else if (arg === '--owner') opts.owner = value(++i, arg); else if (arg === '--json') opts.json = true; else if (arg === '--help' || arg === '-h') opts.help = true; else throw new Error(`Unknown argument: ${arg}`); }
  return opts;
}

function routeFor(lane, overdue = false) {
  if (lane.state === 'HOLD' || lane.status === 'BLOCK' || overdue) return { priority: 'P0', state: 'HOLD', action: overdue ? 'resolve overdue commitment evidence before rerunning the lane' : 'inspect blocked evidence and assign an owner repair' };
  return { priority: 'P1', state: 'OPEN', action: lane.nextVerb || 'review the newest local evidence' };
}

export function buildOperatingPlan({ root = DEFAULT_ROOT, now = new Date(), owner = 'operator' } = {}) {
  const checkpoint = latest(root, 'portfolio-checkpoint.json', 'normies.servicePortfolioCheckpoint.v1');
  if (!checkpoint) throw new Error('one portfolio checkpoint is required');
  const capacity = latest(root, 'commitment-capacity.json', 'normies.serviceCommitmentCapacity.v1');
  const overdueTokens = new Set((capacity?.packet?.queue || []).filter(row => row.bucket === 'overdue').map(row => String(row.tokenId || '')));
  const routes = (checkpoint.packet.lanes || []).map(lane => {
    const tokenId = String(lane.tokenId);
    const route = routeFor(lane, overdueTokens.has(tokenId));
    return { tokenId, priority: route.priority, state: route.state, action: route.action, owner, source: rel(checkpoint.file), reason: lane.reason || 'local evidence review' };
  });
  const overloadedOwners = capacity?.packet?.owners?.filter(row => row.status === 'OVERLOAD').length || 0;
  const overdue = capacity?.packet?.summary?.overdue || 0;
  const holds = routes.filter(row => row.state === 'HOLD').length;
  const status = holds || overdue || overloadedOwners ? 'HOLD' : routes.some(row => row.state === 'OPEN') ? 'REVIEW' : 'READY';
  const phases = [
    { id: 'orient', title: 'Orient', actions: ['read this plan and its source hashes', 'confirm the owner and current status before touching evidence'] },
    { id: 'inspect', title: 'Inspect', actions: ['open P0 routes first', 'compare each route against its source packet and reason'] },
    { id: 'verify', title: 'Verify', actions: ['run only the safe local verifier named by the source packet', 'record changed evidence before rerouting the lane'] },
    { id: 'handoff', title: 'Handoff', actions: ['route only READY evidence to the next recipient', 'keep HOLD and REVIEW lanes local until their checks pass'] },
  ];
  const packet = {
    schema: 'normies.servicePortfolioOperatingPlan.v1', generatedAt: now.toISOString(), owner: String(owner), status,
    source: { checkpoint: { file: rel(checkpoint.file), generatedAt: checkpoint.generatedAt, sha256: checkpoint.sha256 }, capacity: capacity ? { file: rel(capacity.file), generatedAt: capacity.generatedAt, sha256: capacity.sha256 } : null },
    summary: { routes: routes.length, holds, overdue, overloadedOwners }, routes, phases,
    safeCommands: ['node src/agent-tools/service-portfolio-checkpoint.mjs --help', 'node src/agent-tools/service-portfolio-command-center.mjs --help'],
    boundary: 'Offline operating plan only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true,
    newVerb: 'Owners can turn a portfolio checkpoint and capacity forecast into one ordered local operating plan before handoff.',
  };
  const errors = validateOperatingPlan(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateOperatingPlan(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioOperatingPlan.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize .*authority/i.test(packet?.boundary || '')) errors.push('boundary must deny authority');
  if (!['READY', 'REVIEW', 'HOLD'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.routes) || !Array.isArray(packet?.phases)) errors.push('routes and phases required');
  for (const route of packet?.routes || []) { if (!/^\d+$/.test(route.tokenId) || !/^P[01]$/.test(route.priority)) errors.push(`invalid route ${route.tokenId}`); if (UNSAFE.test(JSON.stringify(route))) errors.push(`unsafe route ${route.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio operating plan', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Owner: ${p.owner}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Routes: ${p.summary.routes} | Holds: ${p.summary.holds} | Overdue: ${p.summary.overdue} | Overloaded owners: ${p.summary.overloadedOwners}`, '', '| Priority | Token | State | Action | Reason |', '|---|---:|---|---|---|', ...p.routes.map(r => `| ${r.priority} | #${r.tokenId} | ${r.state} | ${r.action} | ${r.reason} |`), '', '## Phases', ...p.phases.flatMap(phase => [`### ${phase.title}`, ...phase.actions.map(action => `- ${action}`)]), '', '## Safe local commands', ...p.safeCommands.map(c => `- \`${c}\``), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies operating plan</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0,.HOLD{color:#f88}.P1,.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio operating plan</h1><p>Status: <b>${esc(p.status)}</b> | Routes: ${p.summary.routes} | Holds: ${p.summary.holds}</p><p>${esc(p.boundary)}</p><table><tr><th>Priority</th><th>Token</th><th>State</th><th>Action</th><th>Reason</th></tr>${p.routes.map(r => `<tr><td class="${r.priority}">${r.priority}</td><td>#${esc(r.tokenId)}</td><td class="${r.state}">${r.state}</td><td>${esc(r.action)}</td><td>${esc(r.reason)}</td></tr>`).join('')}</table><h2>Phases</h2>${p.phases.map(phase => `<h3>${esc(phase.title)}</h3><ul>${phase.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`).join('')}<h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['priority','tokenId','state','action','owner','source','reason'], ...p.routes.map(r => [r.priority,r.tokenId,r.state,r.action,r.owner,r.source,r.reason])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("operating-plan.json","utf8")); if(p.schema!=="normies.servicePortfolioOperatingPlan.v1"||!p.localOnly||!/does not authorize .*authority/i.test(p.boundary)||p.routes.some(r=>!/^(P0|P1)$/.test(r.priority)||!/^\\d+$/.test(r.tokenId))) process.exit(1); console.log("PASS operating plan",p.status,p.routes.length,"routes");\'\n'; }

export function writeOperatingPlan(packet, out = DEFAULT_OUT) { const dir = path.join(out, `plan-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'operating-plan.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'operating-plan.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'operating-plan.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-operating-plan.sh'), verifier(), { mode: 0o755 }); return dir; }

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-operating-plan.mjs [--root DIR] [--out DIR] [--owner NAME] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const packet = buildOperatingPlan(opts); const dir = writeOperatingPlan(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_OPERATING_PLAN ${packet.status} routes=${packet.summary.routes} holds=${packet.summary.holds} output=${rel(dir)}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

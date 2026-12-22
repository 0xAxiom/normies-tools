#!/usr/bin/env node
/** Build a bounded, evidence-linked local runbook from the newest service portfolio review. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-runbooks');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function argValue(argv, index, flag) { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; }
export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'operator', maxLanes: 20, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = argValue(argv, ++i, arg);
    else if (arg === '--max-lanes') { const n = Number(argValue(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--max-lanes must be an integer from 1 to 1000'); opts.maxLanes = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function newestReview(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  return files.map(file => {
    const body = fs.readFileSync(file, 'utf8');
    let packet; try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid review JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(body) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function statusOf(lane) { return ['BLOCK', 'REVIEW', 'READY'].includes(String(lane?.status).toUpperCase()) ? String(lane.status).toUpperCase() : 'UNKNOWN'; }
function ageDays(lane, now) { const timestamp = Date.parse(lane.newestAt || now.toISOString()); return Number.isFinite(timestamp) ? Math.max(0, Math.round(((now.getTime() - timestamp) / 86400000) * 10) / 10) : 0; }
function routeFor(lane, now, owner, rank) {
  const status = statusOf(lane);
  const age = ageDays(lane, now);
  const blocked = Number(lane.blockedPackets || 0);
  const unsafe = Number(lane.unsafePackets || 0);
  const stale = Boolean(lane.stale) || age > 30;
  let phase = 'verify'; let priority = 'P2'; let verb = 'recheck'; let reason = 'Re-run the local verifier and record the result.';
  if (unsafe > 0) { phase = 'contain'; priority = 'P0'; verb = 'contain'; reason = 'Quarantine unsafe packet shapes before any handoff or public copy.'; }
  else if (status === 'BLOCK' || blocked > 0) { phase = 'resolve'; priority = 'P0'; verb = 'resolve'; reason = `Resolve ${blocked || 1} blocking evidence packet${blocked === 1 ? '' : 's'} before progression.`; }
  else if (status === 'REVIEW' || stale) { phase = 'repair'; priority = 'P1'; verb = 'repair'; reason = stale ? 'Refresh stale evidence, then rerun the affected local verifier.' : 'Repair review findings, then rerun the affected local verifier.'; }
  return { rank, tokenId: String(lane.tokenId), owner, priority, phase, verb, status, stale, ageDays: age, packets: Number(lane.packets || 0), blockedPackets: blocked, unsafePackets: unsafe, source: String(lane.source || lane.sources?.[0]?.source || ''), reason, command: `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}` };
}

export function buildRunbook({ root = DEFAULT_ROOT, now = new Date(), owner = 'operator', maxLanes = 20 } = {}) {
  const review = newestReview(root);
  if (!review) throw new Error('one portfolio review packet is required');
  const routes = review.packet.lanes.map((lane, index) => routeFor(lane, now, owner, index + 1)).sort((a, b) => ({ P0: 0, P1: 1, P2: 2 }[a.priority] - ({ P0: 0, P1: 1, P2: 2 }[b.priority]) || b.blockedPackets - a.blockedPackets || b.unsafePackets - a.unsafePackets || b.ageDays - a.ageDays || Number(a.tokenId) - Number(b.tokenId))).slice(0, maxLanes).map((route, index) => ({ ...route, rank: index + 1 }));
  const summary = { lanes: routes.length, p0: routes.filter(r => r.priority === 'P0').length, p1: routes.filter(r => r.priority === 'P1').length, p2: routes.filter(r => r.priority === 'P2').length, contain: routes.filter(r => r.phase === 'contain').length, resolve: routes.filter(r => r.phase === 'resolve').length, repair: routes.filter(r => r.phase === 'repair').length, verify: routes.filter(r => r.phase === 'verify').length };
  const packet = { schema: 'normies.servicePortfolioRunbook.v1', generatedAt: now.toISOString(), owner: String(owner), status: summary.p0 ? 'HOLD' : summary.p1 ? 'REVIEW' : 'READY', source: { file: rel(review.file), generatedAt: review.generatedAt, sha256: review.sha256 }, summary, routes, phases: [
    { id: 'orient', title: 'Orient', steps: ['read this runbook and source hash', 'confirm the owner and status before touching evidence'] },
    { id: 'contain', title: 'Contain', steps: ['handle P0 contain routes first', 'keep unsafe packets local and do not copy their commands into a live workflow'] },
    { id: 'resolve', title: 'Resolve', steps: ['resolve blocked evidence packets', 'rerun the local review command and preserve its output'] },
    { id: 'repair', title: 'Repair', steps: ['refresh stale or review evidence', 'rerun the local verifier before routing onward'] },
    { id: 'verify', title: 'Verify', steps: ['run remaining safe local checks', 'route only evidence with a verified local receipt to handoff'] },
  ], safeCommands: ['node src/agent-tools/service-portfolio-review.mjs --help', 'node src/agent-tools/service-portfolio-verifier.mjs --help'], newVerb: 'Owners can turn a saved portfolio review into a phased, ranked local runbook before handoff or live work.', boundary: 'Offline runbook planning only. This packet is context and local rerun guidance, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validateRunbook(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validateRunbook(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioRunbook.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.source?.sha256 || !/^[a-f0-9]{64}$/.test(packet.source.sha256)) errors.push('source hash required');
  if (!['READY', 'REVIEW', 'HOLD'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.routes) || !Array.isArray(packet?.phases) || !Array.isArray(packet?.safeCommands)) errors.push('runbook arrays required');
  for (const route of packet?.routes || []) { if (!/^\d+$/.test(route.tokenId)) errors.push(`invalid token ${route.tokenId}`); if (!['P0', 'P1', 'P2'].includes(route.priority)) errors.push(`invalid priority ${route.priority}`); if (!['contain', 'resolve', 'repair', 'verify'].includes(route.phase)) errors.push(`invalid phase ${route.phase}`); if (UNSAFE.test(JSON.stringify(route))) errors.push(`unsafe route ${route.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio runbook', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Owner: ${p.owner}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Routes: ${p.summary.lanes} | P0: ${p.summary.p0} | P1: ${p.summary.p1} | P2: ${p.summary.p2}`, '', '| Rank | Priority | Phase | Token | Status | Age days | Reason |', '|---:|---|---|---:|---|---:|---|', ...p.routes.map(r => `| ${r.rank} | ${r.priority} | ${r.phase} | #${r.tokenId} | ${r.status} | ${r.ageDays} | ${r.reason} |`), '', '## Phases', ...p.phases.flatMap(phase => [`### ${phase.title}`, ...phase.steps.map(step => `- ${step}`)]), '', '## Safe local commands', ...p.safeCommands.map(c => `- \`${c}\``), '', `Review source: ${p.source.file}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio runbook</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0,.contain,.resolve{color:#f88}.P1,.repair{color:#fc6}.P2,.verify{color:#9cf}code{color:#9cf}</style><h1>Normies service portfolio runbook</h1><p>Status: <b>${esc(p.status)}</b> | Owner: ${esc(p.owner)} | Routes: ${p.summary.lanes}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Priority</th><th>Phase</th><th>Token</th><th>Status</th><th>Age days</th><th>Reason</th></tr>${p.routes.map(r => `<tr><td>${r.rank}</td><td class="${r.priority}">${r.priority}</td><td class="${r.phase}">${r.phase}</td><td>#${esc(r.tokenId)}</td><td>${esc(r.status)}</td><td>${r.ageDays}</td><td>${esc(r.reason)}</td></tr>`).join('')}</table><h2>Phases</h2>${p.phases.map(phase => `<h3>${esc(phase.title)}</h3><ul>${phase.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ul>`).join('')}<h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','priority','phase','tokenId','status','stale','ageDays','packets','blockedPackets','unsafePackets','source','reason','command'], ...p.routes.map(r => [r.rank,r.priority,r.phase,r.tokenId,r.status,r.stale,r.ageDays,r.packets,r.blockedPackets,r.unsafePackets,r.source,r.reason,r.command])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("runbook.json","utf8")); if(p.schema!=="normies.servicePortfolioRunbook.v1"||!p.localOnly||!/not .*authority/i.test(p.boundary)||p.routes.some(r=>!/^\\d+$/.test(r.tokenId)||!["P0","P1","P2"].includes(r.priority)||!["contain","resolve","repair","verify"].includes(r.phase))) process.exit(1); console.log("PASS portfolio runbook",p.status,p.summary.lanes,"routes");\'\n'; }
export function writeRunbook(packet, out = DEFAULT_OUT) { const dir = path.join(out, `runbook-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'runbook.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'runbook.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'runbook.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-runbook.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-runbook.mjs [--root DIR] [--out DIR] [--owner NAME] [--max-lanes N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildRunbook(opts); const dir = writeRunbook(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_RUNBOOK ${packet.status} routes=${packet.summary.lanes} p0=${packet.summary.p0} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

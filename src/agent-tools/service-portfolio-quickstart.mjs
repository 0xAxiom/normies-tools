#!/usr/bin/env node
/**
 * Offline first-use quickstart for a saved Normies portfolio morning pack.
 * Turns evidence-ranked attention into a short, runnable local route.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_PACKS = path.join(ROOT, 'data', 'service-portfolio-morning-packs');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-quickstarts');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;

const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };
const integer = (raw, flag, min, max) => { const number = Number(raw); if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${flag} must be an integer from ${min} to ${max}`); return number; };

export function parseArgs(argv) {
  const opts = { morningPack: null, packs: DEFAULT_PACKS, out: DEFAULT_OUT, limit: 5, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--morning-pack') opts.morningPack = path.resolve(value(argv, ++i, arg));
    else if (arg === '--packs') opts.packs = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--limit') opts.limit = integer(value(argv, ++i, arg), arg, 1, 20);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findPacks(root) {
  const found = [];
  const walk = dir => { for (const entry of list(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'morning-pack.json') found.push(file); } };
  walk(root);
  return found.sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
}

export function loadMorningPack(fileOrRoot) {
  const file = fileOrRoot && fs.existsSync(fileOrRoot) && fs.statSync(fileOrRoot).isFile() ? fileOrRoot : findPacks(fileOrRoot || DEFAULT_PACKS).at(-1);
  if (!file) throw new Error('no morning-pack.json found; run service-portfolio-morning-pack first');
  let packet;
  try { packet = json(file); } catch (error) { throw new Error(`invalid morning pack ${file}: ${error.message}`); }
  if (packet?.schema !== 'normies.servicePortfolioMorningPack.v1' || !packet.localOnly || !packet.generatedAt) throw new Error(`invalid morning pack contract: ${file}`);
  return { file: rel(file), packet };
}

function routeFor(item) {
  const tokenId = String(item.tokenId);
  const command = item.status === 'BLOCK'
    ? `node src/agent-tools/service-portfolio-review.mjs --token ${tokenId}`
    : `node src/agent-tools/safe-command-rehearsal.mjs --token ${tokenId}`;
  const verb = item.status === 'BLOCK' ? 'inspect' : item.stale ? 'rehearse' : 'review';
  return { tokenId, status: item.status, priority: item.priority || item.status, verb, reason: item.reason || 'review local evidence', command, alert: item.alert?.title || null };
}

export function buildQuickstart({ morningPack, now = new Date(), limit = 5 }) {
  if (!morningPack?.localOnly || morningPack?.schema !== 'normies.servicePortfolioMorningPack.v1') throw new Error('local morning pack required');
  const attention = Array.isArray(morningPack.attention) ? morningPack.attention : [];
  const routes = attention.filter(item => /^\d+$/.test(String(item.tokenId))).slice(0, limit).map(routeFor);
  const commitments = (morningPack.commitments || []).filter(item => item.status !== 'DONE').slice(0, limit).map(item => ({ id: String(item.id), tokenId: item.tokenId == null ? null : String(item.tokenId), nextVerb: item.nextVerb || 'review local evidence', dueAt: item.dueAt || null, overdue: Boolean(item.overdue) }));
  const status = morningPack.status === 'BLOCK' || routes.some(item => item.status === 'BLOCK') ? 'BLOCK' : morningPack.status === 'REVIEW' || commitments.length ? 'REVIEW' : 'READY';
  const quickstart = {
    schema: 'normies.servicePortfolioQuickstart.v1', generatedAt: now.toISOString(), status, sourceMorningPack: morningPack.sourceReview || null,
    summary: { routes: routes.length, commitments: commitments.length, blocked: routes.filter(item => item.status === 'BLOCK').length, sourceStatus: morningPack.status },
    routes, commitments,
    firstVerb: routes[0] ? `${routes[0].verb} token ${routes[0].tokenId}` : 'inspect the saved morning pack',
    boundary: 'Offline local quickstart only. Commands are review or rehearsal hints; no RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
    localOnly: true,
  };
  const errors = validateQuickstart(quickstart);
  if (errors.length) throw new Error(errors.join('; '));
  return quickstart;
}

export function validateQuickstart(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioQuickstart.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !packet?.boundary) errors.push('local-only boundary required');
  if (!packet?.summary || !Array.isArray(packet?.routes) || !Array.isArray(packet?.commitments)) errors.push('required sections missing');
  for (const route of packet?.routes || []) {
    if (!/^\d+$/.test(route.tokenId)) errors.push(`invalid token ${route.tokenId}`);
    if (UNSAFE.test(`${route.command} ${route.reason}`)) errors.push(`unsafe command ${route.command}`);
  }
  for (const item of packet?.commitments || []) if (UNSAFE.test(item.nextVerb)) errors.push(`unsafe commitment ${item.id}`);
  return errors;
}

function markdown(packet) {
  return ['# Normies portfolio quickstart', '', `Generated: ${packet.generatedAt}`, `Status: **${packet.status}**`, '', packet.boundary, '', `Routes: ${packet.summary.routes} | Blocked: ${packet.summary.blocked} | Commitments: ${packet.summary.commitments}`, '', '## First routes', '', '| Token | Status | Verb | Reason | Command |', '|---:|---|---|---|---|', ...packet.routes.map(item => `| #${item.tokenId} | ${item.status} | ${item.verb} | ${item.reason} | \`${item.command}\` |`), '', '## Commitments', '', ...packet.commitments.map(item => `- ${item.id}: ${item.nextVerb}${item.dueAt ? ` due ${item.dueAt}` : ''}${item.overdue ? ' overdue' : ''}`), '', `First verb: **${packet.firstVerb}**`, ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies portfolio quickstart</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9dc}</style><h1>Normies portfolio quickstart</h1><p>Status: <b class="${esc(packet.status)}">${esc(packet.status)}</b> | Routes: ${packet.summary.routes} | Blocked: ${packet.summary.blocked}</p><p>${esc(packet.boundary)}</p><p><b>First verb:</b> ${esc(packet.firstVerb)}</p><table><tr><th>Token</th><th>Status</th><th>Verb</th><th>Reason</th><th>Command</th></tr>${packet.routes.map(item => `<tr><td>#${esc(item.tokenId)}</td><td class="${esc(item.status)}">${esc(item.status)}</td><td>${esc(item.verb)}</td><td>${esc(item.reason)}</td><td><code>${esc(item.command)}</code></td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['tokenId','status','verb','reason','command','alert'], ...packet.routes.map(item => [item.tokenId,item.status,item.verb,item.reason,item.command,item.alert || ''])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }

export function writeQuickstart(packet, out) {
  const dir = path.join(out, `quickstart-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'quickstart.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'quickstart.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'quickstart.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-quickstart.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("quickstart.json","utf8")); if(p.schema!=="normies.servicePortfolioQuickstart.v1"||!p.localOnly||p.routes.some(r=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live/.test(r.command))) process.exit(1); console.log("PASS service portfolio quickstart",p.summary.routes,"routes",p.summary.commitments,"commitments");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-quickstart.mjs [--morning-pack FILE | --packs DIR] [--limit N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const loaded = loadMorningPack(opts.morningPack || opts.packs);
      const packet = buildQuickstart({ morningPack: loaded.packet, limit: opts.limit });
      packet.outputDir = rel(writeQuickstart(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_QUICKSTART ${packet.status} routes=${packet.summary.routes} blocked=${packet.summary.blocked} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

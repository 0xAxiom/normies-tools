#!/usr/bin/env node
/**
 * Build a first-use owner summary from the newest saved Normies service review.
 *
 * It turns evidence-heavy portfolio lanes into a compact decision surface:
 * current state, blocking evidence, stale evidence, owner questions, and safe
 * local reruns. Offline only. It never authorizes wallets, signers, payments,
 * deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-owner-summaries');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

function newestReview(root) {
  if (!fs.existsSync(root)) throw new Error(`review root not found: ${root}`);
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  const candidates = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !Array.isArray(packet.lanes) || !packet.generatedAt) return null;
    const time = Date.parse(packet.generatedAt);
    return Number.isFinite(time) ? { file, raw, packet, time } : null;
  }).filter(Boolean).sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
  if (!candidates.length) throw new Error('no valid portfolio-review.json packets found');
  return candidates[0];
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: '', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--token') { opts.token = argValue(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function routeFor(lane) {
  const status = String(lane.status || 'UNKNOWN').toUpperCase();
  if (Number(lane.unsafePackets || 0) > 0) return { route: 'CONTAIN', priority: 'P0', reason: 'unsafe evidence needs local containment' };
  if (status === 'BLOCK' || Number(lane.blockedPackets || 0) > 0) return { route: 'RESOLVE', priority: 'P0', reason: 'blocking evidence needs resolution' };
  if (status === 'REVIEW' || lane.stale === true || lane.sources?.some(source => source.staleSource)) return { route: 'REFRESH', priority: 'P1', reason: 'review or stale evidence needs refresh' };
  return { route: 'VERIFY', priority: 'P2', reason: 'fresh evidence needs a local verification pass' };
}

function laneSummary(lane) {
  const sources = Array.isArray(lane.sources) ? lane.sources : [];
  const route = routeFor(lane);
  const blocked = sources.filter(source => String(source.status || '').toUpperCase() === 'BLOCK');
  const stale = sources.filter(source => source.staleSource === true);
  const review = sources.filter(source => String(source.status || '').toUpperCase() === 'REVIEW');
  const evidenceKinds = [...new Set(sources.map(source => String(source.kind || '').trim()).filter(Boolean))];
  const nextVerb = route.route === 'CONTAIN' ? `inspect unsafe evidence for token ${lane.tokenId}`
    : route.route === 'RESOLVE' ? `resolve blocked evidence for token ${lane.tokenId}`
    : route.route === 'REFRESH' ? `refresh stale or review evidence for token ${lane.tokenId}`
    : `run the local verifier for token ${lane.tokenId}`;
  const question = route.route === 'CONTAIN' ? `Which local packet is unsafe for token ${lane.tokenId}, and what evidence replaces it?`
    : route.route === 'RESOLVE' ? `What exact evidence is still blocking token ${lane.tokenId}, and who owns the local repair?`
    : route.route === 'REFRESH' ? `Which stale or review packet for token ${lane.tokenId} should be refreshed first?`
    : `What local receipt should be verified next for token ${lane.tokenId}?`;
  return {
    tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: route.priority, route: route.route,
    reason: route.reason, packets: Number(lane.packets || sources.length || 0), blockedPackets: Number(lane.blockedPackets || blocked.length),
    unsafePackets: Number(lane.unsafePackets || 0), stale: Boolean(lane.stale || stale.length), staleSources: stale.length,
    reviewSources: review.length, evidenceKinds, newestAt: lane.newestAt || null, source: String(lane.source || ''),
    evidenceHash: String(lane.sha256 || ''), nextVerb, ownerQuestion: question,
    safeCommand: `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`,
  };
}

export function buildOwnerSummary({ root = DEFAULT_ROOT, token = '', now = new Date() } = {}) {
  const review = newestReview(root);
  const lanes = review.packet.lanes.filter(lane => !token || String(lane.tokenId) === token).map(laneSummary);
  if (!lanes.length) throw new Error(token ? `no portfolio lane found for token ${token}` : 'portfolio review contains no lanes');
  if (UNSAFE.test(JSON.stringify(lanes))) throw new Error('unsafe content in portfolio review');
  lanes.sort((a, b) => ({ P0: 0, P1: 1, P2: 2 }[a.priority] - { P0: 0, P1: 1, P2: 2 }[b.priority] || Number(a.tokenId) - Number(b.tokenId)));
  const summary = {
    lanes: lanes.length,
    packets: lanes.reduce((sum, lane) => sum + lane.packets, 0),
    blockedPackets: lanes.reduce((sum, lane) => sum + lane.blockedPackets, 0),
    staleSources: lanes.reduce((sum, lane) => sum + lane.staleSources, 0),
    contain: lanes.filter(lane => lane.route === 'CONTAIN').length,
    resolve: lanes.filter(lane => lane.route === 'RESOLVE').length,
    refresh: lanes.filter(lane => lane.route === 'REFRESH').length,
    verify: lanes.filter(lane => lane.route === 'VERIFY').length,
    decision: lanes.some(lane => lane.priority === 'P0') ? 'HOLD' : lanes.some(lane => lane.priority === 'P1') ? 'REVIEW' : 'OPEN',
  };
  const packet = {
    schema: 'normies.servicePortfolioOwnerSummary.v1', generatedAt: now.toISOString(), status: summary.decision, summary, lanes,
    sourceReview: { file: rel(review.file), generatedAt: review.packet.generatedAt, sha256: sha256(review.raw) },
    headline: summary.decision === 'HOLD' ? 'Owner attention is needed before this service portfolio moves forward.' : summary.decision === 'REVIEW' ? 'The service portfolio has a bounded refresh queue.' : 'The service portfolio has no local P0 or P1 route in this review.',
    newVerb: 'Owners can open one compact first-use summary that routes each Normie service lane to a safe local next verb.',
    boundary: 'Offline owner summary only. This packet is context, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateOwnerSummary(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateOwnerSummary(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioOwnerSummary.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.sourceReview?.file || !/^[a-f0-9]{64}$/.test(packet?.sourceReview?.sha256 || '')) errors.push('source review receipt required');
  if (!['HOLD', 'REVIEW', 'OPEN'].includes(packet?.status)) errors.push('invalid decision');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`);
    if (!['P0', 'P1', 'P2'].includes(lane.priority)) errors.push(`invalid priority ${lane.tokenId}`);
    if (!['CONTAIN', 'RESOLVE', 'REFRESH', 'VERIFY'].includes(lane.route)) errors.push(`invalid route ${lane.tokenId}`);
    if (UNSAFE.test(`${lane.nextVerb} ${lane.ownerQuestion} ${lane.safeCommand}`)) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  if (packet.summary?.lanes !== packet.lanes?.length || packet.summary?.packets !== packet.lanes?.reduce((n, lane) => n + lane.packets, 0)) errors.push('summary mismatch');
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio owner summary', '', `Decision: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.headline, '', `**New verb:** ${packet.newVerb}`, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Packets: ${packet.summary.packets} | Blocked: ${packet.summary.blockedPackets} | Stale sources: ${packet.summary.staleSources}`, '', '## Ranked next verbs', '', '| Token | Priority | Route | Status | Packets | Next verb | Owner question |', '|---:|---|---|---|---:|---|---|', ...packet.lanes.map(lane => `| #${lane.tokenId} | ${lane.priority} | ${lane.route} | ${lane.status} | ${lane.packets} | ${lane.nextVerb} | ${lane.ownerQuestion} |`), '', '## Safe local reruns', '', ...packet.lanes.map(lane => `- #${lane.tokenId}: \`${lane.safeCommand}\``), '', `Source review: ${packet.sourceReview.file}`, ''].join('\n');
}

function html(packet) {
  return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Normies service portfolio owner summary</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}h1{color:#fff}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left;vertical-align:top}.P0{color:#f88}.P1{color:#fc6}.P2{color:#9cf}code{color:#9cf}.boundary{border:1px solid #555;padding:1rem;background:#181818}</style><h1>Normies service portfolio owner summary</h1><p><b>${esc(packet.status)}</b> | ${packet.summary.lanes} lanes | ${packet.summary.packets} packets | ${packet.summary.blockedPackets} blocked | ${packet.summary.staleSources} stale sources</p><p>${esc(packet.headline)}</p><p class="boundary">${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Priority</th><th>Route</th><th>Status</th><th>Packets</th><th>Next verb</th><th>Owner question</th></tr>${packet.lanes.map(lane => `<tr><td>#${esc(lane.tokenId)}</td><td class="${esc(lane.priority)}">${esc(lane.priority)}</td><td>${esc(lane.route)}</td><td>${esc(lane.status)}</td><td>${lane.packets}</td><td>${esc(lane.nextVerb)}</td><td>${esc(lane.ownerQuestion)}</td></tr>`).join('')}</table><h2>Safe local reruns</h2><ul>${packet.lanes.map(lane => `<li>#${esc(lane.tokenId)}: <code>${esc(lane.safeCommand)}</code></li>`).join('')}</ul>`;
}

function csvText(packet) {
  return [['tokenId','priority','route','status','packets','blockedPackets','unsafePackets','staleSources','newestAt','nextVerb','ownerQuestion','safeCommand','source'], ...packet.lanes.map(lane => [lane.tokenId,lane.priority,lane.route,lane.status,lane.packets,lane.blockedPackets,lane.unsafePackets,lane.staleSources,lane.newestAt,lane.nextVerb,lane.ownerQuestion,lane.safeCommand,lane.source])].map(row => row.map(csv).join(',')).join('\n') + '\n';
}

function verifier() {
  return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module <<\'NODE\'\nimport fs from "node:fs";\nconst p=JSON.parse(fs.readFileSync("owner-summary.json","utf8"));\nconst unsafe=/(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.(env|key)|cast\\s+send|--(live|send|broadcast)|submit\\s+bankr|transfer\\s+funds|git\\s+(push|reset|clean)|rm\\s+-rf)/i;\nconst routes=new Set(["CONTAIN","RESOLVE","REFRESH","VERIFY"]);\nif(p.schema!=="normies.servicePortfolioOwnerSummary.v1"||p.localOnly!==true||!Array.isArray(p.lanes)||!p.lanes.length||!routes.size||p.lanes.some(l=>!routes.has(l.route)||unsafe.test(`${l.nextVerb} ${l.safeCommand}`)||!/^\\d+$/.test(l.tokenId))||p.summary.lanes!==p.lanes.length) process.exit(1);\nconsole.log("PASS owner summary",p.summary.lanes,"lanes",p.summary.packets,"packets",p.status);\nNODE\n';
}

export function writeOwnerSummary(packet, out = DEFAULT_OUT) {
  const dir = path.join(out, `${packet.generatedAt.slice(0, 10)}-owner-summary`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'owner-summary.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'owner-summary.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'owner-summary.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-owner-summary.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-owner-summary.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else { const packet = buildOwnerSummary(opts); const dir = writeOwnerSummary(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_OWNER_SUMMARY status=${packet.status} lanes=${packet.summary.lanes} packets=${packet.summary.packets} output=${rel(dir)}`); }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

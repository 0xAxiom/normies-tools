#!/usr/bin/env node
/**
 * Offline release-readiness gate for a saved Normies service portfolio review.
 *
 * Turns portfolio evidence into explicit READY, HOLD, or BLOCK lanes with
 * source hashes, release checks, safe reruns, and portable review artifacts.
 * It has no RPC, signer, payment, deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-release-readiness');
const DECISIONS = new Set(['READY', 'HOLD', 'BLOCK']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, token: '', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') { opts.token = value(argv, ++i, arg); if (!/^\d+$/.test(opts.token)) throw new Error('--token must be numeric'); }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function newestReview(root) {
  if (!fs.existsSync(root)) throw new Error(`review root not found: ${root}`);
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file);
    }
  };
  walk(root);
  const candidates = files.map(file => {
    const raw = fs.readFileSync(file, 'utf8');
    let packet;
    try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${rel(file)}: ${error.message}`); }
    return packet?.schema === 'normies.servicePortfolioReview.v1' && Array.isArray(packet.lanes) && packet.generatedAt
      ? { file, raw, packet, time: Date.parse(packet.generatedAt) } : null;
  }).filter(Boolean).filter(item => Number.isFinite(item.time));
  candidates.sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
  if (!candidates.length) throw new Error('no valid portfolio-review.json packets found');
  return candidates[0];
}

function laneDecision(lane) {
  const sources = Array.isArray(lane.sources) ? lane.sources : [];
  const unsafeSources = sources.filter(source => source.unsafe || UNSAFE.test(JSON.stringify(source)));
  const blockedSources = sources.filter(source => String(source.status || '').toUpperCase() === 'BLOCK');
  const staleSources = sources.filter(source => source.staleSource === true);
  const blockers = [];
  if (String(lane.status || '').toUpperCase() === 'BLOCK') blockers.push('portfolio lane is BLOCK');
  if (Number(lane.blockedPackets || 0) > 0 || blockedSources.length) blockers.push(`${Math.max(Number(lane.blockedPackets || 0), blockedSources.length)} blocked evidence packet(s)`);
  if (Number(lane.unsafePackets || 0) > 0 || unsafeSources.length) blockers.push(`${Math.max(Number(lane.unsafePackets || 0), unsafeSources.length)} unsafe evidence packet(s)`);
  const holds = [];
  if (Boolean(lane.stale) || staleSources.length) holds.push(`${Math.max(staleSources.length, Boolean(lane.stale) ? 1 : 0)} stale evidence source(s)`);
  if (!sources.length) holds.push('no source evidence listed');
  const decision = blockers.length ? 'BLOCK' : holds.length ? 'HOLD' : String(lane.status || '').toUpperCase() === 'READY' ? 'READY' : 'HOLD';
  const nextVerb = decision === 'BLOCK' ? `node src/agent-tools/service-compliance-room.mjs --token ${lane.tokenId}` : decision === 'HOLD' ? `node src/agent-tools/service-lifecycle-replay.mjs --token ${lane.tokenId}` : `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`;
  return {
    tokenId: String(lane.tokenId),
    decision,
    status: String(lane.status || 'UNKNOWN').toUpperCase(),
    priority: decision === 'BLOCK' ? 'P0' : decision === 'HOLD' ? 'P1' : 'P2',
    packets: Number(lane.packets || sources.length || 0),
    blockedPackets: Number(lane.blockedPackets || blockedSources.length || 0),
    unsafePackets: Number(lane.unsafePackets || unsafeSources.length || 0),
    stale: Boolean(lane.stale) || staleSources.length > 0,
    newestAt: lane.newestAt || null,
    source: String(lane.source || ''),
    sourceSha256: /^[a-f0-9]{64}$/.test(lane.sha256 || '') ? lane.sha256 : sha256(JSON.stringify(lane)),
    checks: { sourceCount: sources.length, blockedSources: blockedSources.length, unsafeSources: unsafeSources.length, staleSources: staleSources.length },
    blockers,
    holds,
    nextVerb,
  };
}

export function buildReleaseReadiness({ root = DEFAULT_ROOT, token = '', now = new Date() } = {}) {
  const review = newestReview(root);
  const lanes = review.packet.lanes.filter(lane => !token || String(lane.tokenId) === token).map(laneDecision);
  if (!lanes.length) throw new Error(token ? `no portfolio lane found for token ${token}` : 'portfolio review contains no lanes');
  const decision = lanes.some(lane => lane.decision === 'BLOCK') ? 'BLOCK' : lanes.some(lane => lane.decision === 'HOLD') ? 'HOLD' : 'READY';
  const packet = {
    schema: 'normies.servicePortfolioReleaseReadiness.v1',
    generatedAt: now.toISOString(),
    sourceReview: { path: rel(review.file), generatedAt: review.packet.generatedAt, sha256: sha256(review.raw) },
    filters: { token },
    decision,
    summary: { lanes: lanes.length, ready: lanes.filter(l => l.decision === 'READY').length, hold: lanes.filter(l => l.decision === 'HOLD').length, block: lanes.filter(l => l.decision === 'BLOCK').length, stale: lanes.filter(l => l.stale).length, blockedPackets: lanes.reduce((n, l) => n + l.blockedPackets, 0) },
    lanes,
    newVerb: 'Owners can gate a local service portfolio release and route each lane to a bounded repair or recheck verb.',
    boundary: 'Offline release-readiness review only. This packet is not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateReleaseReadiness(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateReleaseReadiness(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReleaseReadiness.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/not .*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!DECISIONS.has(packet?.decision)) errors.push('invalid decision');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  if (packet?.summary?.lanes !== packet?.lanes?.length) errors.push('summary lane count mismatch');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId)) errors.push(`invalid token ${lane.tokenId}`);
    if (!DECISIONS.has(lane.decision)) errors.push(`invalid lane decision ${lane.tokenId}`);
    if (!/^[a-f0-9]{64}$/.test(lane.sourceSha256 || '')) errors.push(`missing source hash ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio release readiness', '', `Generated: ${packet.generatedAt}`, `Decision: **${packet.decision}**`, '', packet.newVerb, '', packet.boundary, '', `Source review: ${packet.sourceReview.path} (${packet.sourceReview.generatedAt})`, `Lanes: ${packet.summary.lanes} | READY ${packet.summary.ready} | HOLD ${packet.summary.hold} | BLOCK ${packet.summary.block}`, '', '## Release lanes', '', '| Token | Decision | Status | Priority | Packets | Stale | Blockers | Next verb |', '|---:|---|---|---|---:|---|---|---|', ...packet.lanes.map(l => `| #${l.tokenId} | ${l.decision} | ${l.status} | ${l.priority} | ${l.packets} | ${l.stale ? 'yes' : 'no'} | ${l.blockers.concat(l.holds).join('; ') || 'none'} | \`${l.nextVerb}\` |`), '', 'Run `./verify-release-readiness.sh` before trusting this packet.', ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio release readiness</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.HOLD{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio release readiness</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | READY ${packet.summary.ready} | HOLD ${packet.summary.hold} | BLOCK ${packet.summary.block}</p><p>${esc(packet.newVerb)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Decision</th><th>Priority</th><th>Packets</th><th>Stale</th><th>Blockers and holds</th><th>Next verb</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${l.decision}">${l.decision}</td><td>${l.priority}</td><td>${l.packets}</td><td>${l.stale ? 'yes' : 'no'}</td><td>${esc(l.blockers.concat(l.holds).join('; ') || 'none')}</td><td><code>${esc(l.nextVerb)}</code></td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['tokenId','decision','status','priority','packets','blockedPackets','unsafePackets','stale','newestAt','source','sourceSha256','blockers','holds','nextVerb'], ...packet.lanes.map(l => [l.tokenId,l.decision,l.status,l.priority,l.packets,l.blockedPackets,l.unsafePackets,l.stale,l.newestAt,l.source,l.sourceSha256,l.blockers.join(';'),l.holds.join(';'),l.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("release-readiness.json","utf8")); const ok=new Set(["READY","HOLD","BLOCK"]); if(p.schema!=="normies.servicePortfolioReleaseReadiness.v1"||p.localOnly!==true||!ok.has(p.decision)||p.summary.lanes!==p.lanes.length||p.lanes.some(l=>!/^[0-9]+$/.test(l.tokenId)||!ok.has(l.decision)||!/^[a-f0-9]{64}$/.test(l.sourceSha256)||/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i.test(JSON.stringify(l)))) process.exit(1); console.log("PASS release readiness",p.decision,p.summary.lanes,"lanes");\'\n'; }
export function writeReleaseReadiness(packet, out = DEFAULT_OUT) { const dir = path.join(out, `readiness-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'release-readiness.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'release-readiness.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'release-readiness.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-release-readiness.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-release-readiness.mjs [--root DIR] [--token ID] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildReleaseReadiness(opts); const dir = writeReleaseReadiness(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_RELEASE_READINESS decision=${packet.decision} lanes=${packet.summary.lanes} ready=${packet.summary.ready} hold=${packet.summary.hold} block=${packet.summary.block} output=${rel(dir)}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

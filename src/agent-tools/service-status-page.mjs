#!/usr/bin/env node
/** Build a portable, public-safe status page from a saved Normies service portfolio review. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-status-pages');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { review: null, out: DEFAULT_OUT, audience: 'owner', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--review') opts.review = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--audience') opts.audience = argValue(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.review) throw new Error('--review FILE is required');
  if (!['owner', 'builder', 'operator'].includes(opts.audience)) throw new Error('--audience must be owner, builder, or operator');
  return opts;
}

function readReview(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`review file not found: ${file}`);
  const body = fs.readFileSync(file, 'utf8');
  let review;
  try { review = JSON.parse(body); } catch (error) { throw new Error(`invalid review JSON: ${error.message}`); }
  if (review?.schema !== 'normies.servicePortfolioReview.v1' || !review.generatedAt || Number.isNaN(Date.parse(review.generatedAt)) || !Array.isArray(review.lanes) || !review.lanes.length) {
    throw new Error('review must be a non-empty normies.servicePortfolioReview.v1 packet');
  }
  for (const lane of review.lanes) if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`invalid tokenId ${lane.tokenId}`);
  return { review, body, sha256: sha256(body), source: rel(file) };
}

function laneRoute(lane) {
  const status = String(lane.status || '').toUpperCase();
  if (Number(lane.unsafePackets || 0) > 0) return { label: 'CONTAIN', priority: 'P0', detail: 'Keep unsafe evidence out of handoff and public copy. Inspect the flagged packet locally.' };
  if (status === 'BLOCK' || Number(lane.blockedPackets || 0) > 0) return { label: 'RESOLVE', priority: 'P0', detail: 'Resolve the blocking evidence before calling this lane ready.' };
  if (status === 'REVIEW' || lane.stale === true) return { label: 'REPAIR', priority: 'P1', detail: 'Refresh stale or review evidence, then rerun the local verifier.' };
  return { label: 'VERIFY', priority: 'P2', detail: 'Preserve a fresh local receipt before the next handoff.' };
}

function safeCommand(lane) {
  return `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`;
}

export function buildStatusPage({ review, now = new Date(), audience = 'owner' }) {
  if (!['owner', 'builder', 'operator'].includes(audience)) throw new Error('audience must be owner, builder, or operator');
  const loaded = typeof review === 'string' ? readReview(review) : review;
  if (!loaded?.review?.lanes?.length) throw new Error('review lanes are required');
  const source = loaded.source || 'inline-review';
  const lanes = loaded.review.lanes.map(lane => {
    const route = laneRoute(lane);
    return {
      tokenId: String(lane.tokenId), status: String(lane.status || 'UNKNOWN').toUpperCase(), priority: route.priority,
      route: route.label, detail: route.detail, packets: Number(lane.packets || 0), blockedPackets: Number(lane.blockedPackets || 0),
      unsafePackets: Number(lane.unsafePackets || 0), stale: lane.stale === true, newestAt: lane.newestAt || null,
      source: String(lane.source || ''), safeCommand: safeCommand(lane), evidenceHash: String(lane.sha256 || ''),
    };
  }).sort((a, b) => {
    const priority = { P0: 0, P1: 1, P2: 2 };
    const route = { CONTAIN: 0, RESOLVE: 1, REPAIR: 2, VERIFY: 3 };
    return priority[a.priority] - priority[b.priority] || route[a.route] - route[b.route] || Number(a.tokenId) - Number(b.tokenId);
  });  const summary = {
    lanes: lanes.length,
    packets: lanes.reduce((sum, lane) => sum + lane.packets, 0),
    contain: lanes.filter(l => l.route === 'CONTAIN').length,
    resolve: lanes.filter(l => l.route === 'RESOLVE').length,
    repair: lanes.filter(l => l.route === 'REPAIR').length,
    verify: lanes.filter(l => l.route === 'VERIFY').length,
    decision: lanes.some(l => l.priority === 'P0') ? 'HOLD' : lanes.some(l => l.priority === 'P1') ? 'REVIEW' : 'OPEN',
  };
  const packet = {
    schema: 'normies.serviceStatusPage.v1', generatedAt: now.toISOString(), audience, status: summary.decision, summary, lanes,
    headline: summary.decision === 'HOLD' ? 'Local service evidence needs containment or resolution.' : summary.decision === 'REVIEW' ? 'Local service evidence needs a bounded review pass.' : 'Local service evidence is ready for the next local verification pass.',
    publicCopy: `Normies service status: ${summary.decision}. ${summary.lanes} lane${summary.lanes === 1 ? '' : 's'} and ${summary.packets} local evidence packet${summary.packets === 1 ? '' : 's'} were reviewed. This page reports local evidence only; it does not authorize live actions.`,
    source: { file: source, generatedAt: loaded.review.generatedAt, sha256: loaded.sha256 || sha256(JSON.stringify(loaded.review)) },
    newVerb: 'Owners can publish a portable, public-safe service status page from a saved local review without granting live authority.',
    boundary: 'Offline status reporting only. This page is context, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateStatusPage(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateStatusPage(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceStatusPage.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.source?.file || !/^[a-f0-9]{64}$/.test(packet?.source?.sha256 || '')) errors.push('source receipt required');
  if (!['HOLD', 'REVIEW', 'OPEN'].includes(packet?.status)) errors.push('invalid decision');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`invalid token ${lane.tokenId}`);
    if (!['P0', 'P1', 'P2'].includes(lane.priority)) errors.push(`invalid priority ${lane.tokenId}`);
    if (!['CONTAIN', 'RESOLVE', 'REPAIR', 'VERIFY'].includes(lane.route)) errors.push(`invalid route ${lane.tokenId}`);
    if (UNSAFE.test(`${lane.detail} ${lane.safeCommand}`)) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  if (UNSAFE.test(packet.publicCopy) || UNSAFE.test(packet.headline)) errors.push('unsafe public copy');
  return errors;
}

function markdown(packet) {
  return [
    '# Normies service status', '', `Decision: **${packet.status}**`, `Generated: ${packet.generatedAt}`, `Audience: ${packet.audience}`, '',
    packet.headline, '', packet.newVerb, '', packet.boundary, '',
    `Lanes: ${packet.summary.lanes} | Packets: ${packet.summary.packets} | Contain: ${packet.summary.contain} | Resolve: ${packet.summary.resolve} | Repair: ${packet.summary.repair} | Verify: ${packet.summary.verify}`,
    '', '## Lane routes', '', '| Token | Priority | Route | Status | Packets | Newest evidence | Detail |', '|---:|---|---|---|---:|---|---|',
    ...packet.lanes.map(l => `| #${l.tokenId} | ${l.priority} | ${l.route} | ${l.status} | ${l.packets} | ${l.newestAt || 'none'} | ${l.detail} |`),
    '', '## Safe local reruns', '', ...packet.lanes.map(l => `- #${l.tokenId}: \`${l.safeCommand}\``), '', '## Public-safe copy', '', packet.publicCopy, '', `Review source: ${packet.source.file}`, '',
  ].join('\n');
}

function html(packet) {
  return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Normies service status</title><style>body{font:15px system-ui;max-width:1180px;margin:2rem auto;background:#111;color:#ddd}h1{color:#fff}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#9cf}.copy{border:1px solid #444;padding:1rem;background:#181818}code{color:#9cf}</style><h1>Normies service status</h1><p><b>${esc(packet.status)}</b> | ${packet.summary.lanes} lanes | ${packet.summary.packets} packets | Generated ${esc(packet.generatedAt)}</p><p>${esc(packet.headline)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Priority</th><th>Route</th><th>Status</th><th>Packets</th><th>Newest evidence</th><th>Detail</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${esc(l.priority)}">${esc(l.priority)}</td><td>${esc(l.route)}</td><td>${esc(l.status)}</td><td>${l.packets}</td><td>${esc(l.newestAt || 'none')}</td><td>${esc(l.detail)}</td></tr>`).join('')}</table><h2>Public-safe copy</h2><div class="copy">${esc(packet.publicCopy)}</div>`;
}

function csvText(packet) {
  return [['tokenId','priority','route','status','packets','blockedPackets','unsafePackets','stale','newestAt','source','evidenceHash','detail','safeCommand'], ...packet.lanes.map(l => [l.tokenId,l.priority,l.route,l.status,l.packets,l.blockedPackets,l.unsafePackets,l.stale,l.newestAt,l.source,l.evidenceHash,l.detail,l.safeCommand])].map(row => row.map(csv).join(',')).join('\n') + '\n';
}

function verifier() {
  return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module <<\'NODE\'\nimport fs from "node:fs";\nconst p=JSON.parse(fs.readFileSync("status-page.json","utf8"));\nconst bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.(env|key)|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i;\nconst routes=new Set(["CONTAIN","RESOLVE","REPAIR","VERIFY"]);\nif(p.schema!=="normies.serviceStatusPage.v1"||p.localOnly!==true||!Array.isArray(p.lanes)||!p.lanes.length||!routes.size||p.lanes.some(l=>!routes.has(l.route)||bad.test(l.safeCommand)||!/^\\d+$/.test(String(l.tokenId)))||bad.test(p.publicCopy)) process.exit(1);\nconsole.log("PASS service status page",p.summary.lanes,"lanes",p.summary.packets,"packets",p.status);\nNODE\n';
}

export function writeStatusPage(packet, outRoot = DEFAULT_OUT) {
  const dir = path.join(outRoot, `${packet.generatedAt.slice(0, 10)}-service-status`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status-page.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'status-page.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'status-page.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-status-page.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-status-page.mjs --review REVIEW.json [--audience owner|builder|operator] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = buildStatusPage(opts);
      const dir = writeStatusPage(packet, opts.out);
      console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_STATUS_PAGE status=${packet.status} lanes=${packet.summary.lanes} packets=${packet.summary.packets} output=${rel(dir)}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

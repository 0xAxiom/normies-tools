#!/usr/bin/env node
/** Build a portable release-note packet from two saved Normies portfolio reviews. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-release-notes');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { before: null, after: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--before') opts.before = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--after') opts.after = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.before) throw new Error('--before FILE is required');
  if (!opts.help && !opts.after) throw new Error('--after FILE is required');
  return opts;
}

function readReview(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`review file not found: ${file}`);
  const body = fs.readFileSync(file, 'utf8');
  let packet;
  try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid review JSON: ${error.message}`); }
  if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) {
    throw new Error('review must be a normies.servicePortfolioReview.v1 packet');
  }
  for (const lane of packet.lanes) if (!/^\d+$/.test(String(lane.tokenId))) throw new Error(`invalid tokenId ${lane.tokenId}`);
  return { packet, file: rel(file), sha256: sha256(body) };
}

const statusRank = { BLOCK: 0, REVIEW: 1, READY: 2, OPEN: 2, CLOSED: 2, HOLD: 0 };
function normalizedStatus(lane) { return String(lane?.status || 'UNKNOWN').toUpperCase(); }
function classify(before, after) {
  if (!before) return 'ADDED';
  if (!after) return 'REMOVED';
  const oldStatus = normalizedStatus(before);
  const newStatus = normalizedStatus(after);
  if (oldStatus === newStatus) return JSON.stringify(before) === JSON.stringify(after) ? 'STABLE' : 'CHANGED';
  return (statusRank[newStatus] ?? 1) > (statusRank[oldStatus] ?? 1) ? 'IMPROVED' : 'REGRESSED';
}
function detail(kind, oldStatus, newStatus) {
  if (kind === 'ADDED') return 'New lane appeared in the after review.';
  if (kind === 'REMOVED') return 'Lane is absent from the after review; confirm whether removal was intentional.';
  if (kind === 'IMPROVED') return `Status moved from ${oldStatus} to ${newStatus}.`;
  if (kind === 'REGRESSED') return `Status moved from ${oldStatus} to ${newStatus}; route a local repair or review.`;
  if (kind === 'CHANGED') return `Status stayed ${newStatus}, but the saved lane evidence changed.`;
  return `Status stayed ${newStatus} with no saved lane change.`;
}

export function buildReleaseNotes({ before, after, now = new Date() } = {}) {
  const old = typeof before === 'string' ? readReview(before) : before;
  const next = typeof after === 'string' ? readReview(after) : after;
  if (!old?.packet?.lanes || !next?.packet?.lanes) throw new Error('before and after review lanes are required');
  const beforeMap = new Map(old.packet.lanes.map(lane => [String(lane.tokenId), lane]));
  const afterMap = new Map(next.packet.lanes.map(lane => [String(lane.tokenId), lane]));
  const ids = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort((a, b) => Number(a) - Number(b));
  const lanes = ids.map(tokenId => {
    const prior = beforeMap.get(tokenId);
    const current = afterMap.get(tokenId);
    const kind = classify(prior, current);
    const oldStatus = prior ? normalizedStatus(prior) : 'ABSENT';
    const newStatus = current ? normalizedStatus(current) : 'ABSENT';
    return {
      tokenId, change: kind, beforeStatus: oldStatus, afterStatus: newStatus,
      packetsBefore: Number(prior?.packets || 0), packetsAfter: Number(current?.packets || 0),
      detail: detail(kind, oldStatus, newStatus),
      sourceBefore: prior?.source || null, sourceAfter: current?.source || null,
      hashBefore: prior?.sha256 || null, hashAfter: current?.sha256 || null,
    };
  });
  const summary = Object.fromEntries(['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'STABLE'].map(kind => [kind.toLowerCase(), lanes.filter(lane => lane.change === kind).length]));
  const status = summary.regressed || summary.removed ? 'REVIEW' : summary.improved || summary.added ? 'OPEN' : 'STABLE';
  const packet = {
    schema: 'normies.servicePortfolioReleaseNotes.v1', generatedAt: now.toISOString(), status,
    before: { file: old.file, generatedAt: old.packet.generatedAt, sha256: old.sha256 },
    after: { file: next.file, generatedAt: next.packet.generatedAt, sha256: next.sha256 },
    summary, lanes,
    headline: status === 'REVIEW' ? 'Portfolio changes need an owner review before the next handoff.' : status === 'OPEN' ? 'Portfolio changes are ready for a bounded local follow-up.' : 'Portfolio evidence is stable across the selected reviews.',
    publicCopy: `Normies service portfolio update: ${summary.improved} improved, ${summary.regressed} regressed, ${summary.added} added, ${summary.removed} removed, and ${summary.changed} changed lane${lanes.length === 1 ? '' : 's'}. This is a local evidence comparison, not live-action authority.`,
    newVerb: 'Owners can turn two saved portfolio reviews into a release-note packet that makes evidence movement visible without replaying every source file.',
    boundary: 'Offline release-note comparison only. This packet is context, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateReleaseNotes(packet);
  if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateReleaseNotes(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioReleaseNotes.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.before?.file || !packet?.after?.file || !/^[a-f0-9]{64}$/.test(packet?.before?.sha256 || '') || !/^[a-f0-9]{64}$/.test(packet?.after?.sha256 || '')) errors.push('source receipts required');
  if (!['REVIEW', 'OPEN', 'STABLE'].includes(packet?.status)) errors.push('invalid release-note status');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`invalid token ${lane.tokenId}`);
    if (!['ADDED', 'REMOVED', 'IMPROVED', 'REGRESSED', 'CHANGED', 'STABLE'].includes(lane.change)) errors.push(`invalid change ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  if (UNSAFE.test(packet.publicCopy) || UNSAFE.test(packet.headline)) errors.push('unsafe public copy');
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio release notes', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.headline, '', packet.newVerb, '', packet.boundary, '', `Added: ${packet.summary.added} | Removed: ${packet.summary.removed} | Improved: ${packet.summary.improved} | Regressed: ${packet.summary.regressed} | Changed: ${packet.summary.changed} | Stable: ${packet.summary.stable}`, '', '| Token | Change | Before | After | Packets before | Packets after | Detail |', '|---:|---|---|---|---:|---:|---|', ...packet.lanes.map(l => `| #${l.tokenId} | ${l.change} | ${l.beforeStatus} | ${l.afterStatus} | ${l.packetsBefore} | ${l.packetsAfter} | ${l.detail} |`), '', '## Source reviews', `- Before: ${packet.before.file} (${packet.before.sha256})`, `- After: ${packet.after.file} (${packet.after.sha256})`, '', '## Public-safe copy', packet.publicCopy, ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Normies service portfolio release notes</title><style>body{font:15px system-ui;max-width:1180px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.REGRESSED,.REMOVED{color:#f88}.IMPROVED,.ADDED{color:#8f8}.CHANGED{color:#fc6}.STABLE{color:#aaa}.copy{border:1px solid #444;padding:1rem}</style><h1>Normies service portfolio release notes</h1><p><b>${esc(packet.status)}</b> | Added ${packet.summary.added} | Improved ${packet.summary.improved} | Regressed ${packet.summary.regressed}</p><p>${esc(packet.boundary)}</p><table><tr><th>Token</th><th>Change</th><th>Before</th><th>After</th><th>Detail</th></tr>${packet.lanes.map(l => `<tr><td>#${esc(l.tokenId)}</td><td class="${esc(l.change)}">${esc(l.change)}</td><td>${esc(l.beforeStatus)}</td><td>${esc(l.afterStatus)}</td><td>${esc(l.detail)}</td></tr>`).join('')}</table><h2>Public-safe copy</h2><div class="copy">${esc(packet.publicCopy)}</div>`; }
function csvText(packet) { return [['tokenId','change','beforeStatus','afterStatus','packetsBefore','packetsAfter','detail','sourceBefore','sourceAfter','hashBefore','hashAfter'], ...packet.lanes.map(l => [l.tokenId,l.change,l.beforeStatus,l.afterStatus,l.packetsBefore,l.packetsAfter,l.detail,l.sourceBefore,l.sourceAfter,l.hashBefore,l.hashAfter])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("release-notes.json","utf8")); const kinds=new Set(["ADDED","REMOVED","IMPROVED","REGRESSED","CHANGED","STABLE"]); const bad=/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i; if(p.schema!=="normies.servicePortfolioReleaseNotes.v1"||p.localOnly!==true||!Array.isArray(p.lanes)||!p.lanes.length||p.lanes.some(l=>!kinds.has(l.change)||!/^[0-9]+$/.test(String(l.tokenId)))||bad.test(p.publicCopy)) process.exit(1); console.log("PASS portfolio release notes",p.status,p.lanes.length,"lanes");\'\n'; }
export function writeReleaseNotes(packet, outRoot = DEFAULT_OUT) { const dir = path.join(outRoot, `${packet.generatedAt.slice(0, 10)}-portfolio-release-notes`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'release-notes.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'release-notes.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'release-notes.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-release-notes.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-release-notes.mjs --before REVIEW.json --after REVIEW.json [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildReleaseNotes(opts); const dir = writeReleaseNotes(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_RELEASE_NOTES status=${packet.status} lanes=${packet.lanes.length} improved=${packet.summary.improved} regressed=${packet.summary.regressed} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

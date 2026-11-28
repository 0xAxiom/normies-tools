#!/usr/bin/env node
/**
 * Freeze a local service portfolio digest into a recipient-ready handoff bundle.
 *
 * The bundle carries the digest snapshot, source hashes, ranked lane queue,
 * safe rerun commands, CSV/HTML views, and a verifier. It never authorizes
 * RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-handoffs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => { try { return fs.existsSync(file); } catch { return false; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { digest: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--digest') opts.digest = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.digest) throw new Error('--digest is required');
  return opts;
}

export function readDigest(file) {
  if (!exists(file)) throw new Error(`digest file not found: ${file}`);
  let digest;
  try { digest = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid digest JSON: ${error.message}`); }
  const errors = validateDigest(digest);
  if (errors.length) throw new Error(`${file}: ${errors.join('; ')}`);
  return { file, digest, digestSha256: sha256(read(file)) };
}

export function validateDigest(digest) {
  const errors = [];
  if (digest?.schema !== 'normies.servicePortfolioDigest.v1') errors.push('schema mismatch');
  if (!digest?.localOnly) errors.push('localOnly boundary required');
  if (!digest?.sourceReviews?.before || !digest?.sourceReviews?.current) errors.push('source review paths required');
  if (!Array.isArray(digest?.topLanes)) errors.push('topLanes required');
  if (!Array.isArray(digest?.nextVerbs)) errors.push('nextVerbs required');
  for (const lane of digest?.topLanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`invalid lane token ${lane.tokenId}`);
    if (UNSAFE.test(JSON.stringify(lane))) errors.push(`unsafe lane ${lane.tokenId}`);
  }
  for (const verb of digest?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  if (UNSAFE.test(digest?.boundary || '')) errors.push('unsafe boundary');
  return errors;
}

function laneVerb(lane) {
  if (lane.status === 'BLOCK') return `inspect blocked evidence for token ${lane.tokenId}`;
  if (lane.status === 'REVIEW' || lane.stale) return `rerun the smallest local verifier for token ${lane.tokenId}`;
  return `verify the current service packet for token ${lane.tokenId}`;
}

export function buildHandoff({ file, digest, digestSha256, now = new Date() }) {
  const laneQueue = (digest.topLanes || []).map((lane, index) => ({
    rank: index + 1,
    tokenId: String(lane.tokenId),
    status: lane.status,
    priority: lane.priority,
    packets: Number(lane.packets || 0),
    stale: Boolean(lane.stale),
    source: lane.source || null,
    nextVerb: laneVerb(lane),
  }));
  const commands = [
    'node src/agent-tools/service-portfolio-digest.mjs --help',
    ...laneQueue.slice(0, 5).map(row => `node src/agent-tools/service-portfolio-review.mjs --token ${row.tokenId}`),
  ];
  const packet = {
    schema: 'normies.servicePortfolioHandoff.v1',
    generatedAt: now.toISOString(),
    status: digest.status,
    digest: { source: rel(file), sha256: digestSha256, generatedAt: digest.generatedAt },
    summary: { ...digest.summary, queue: laneQueue.length, commands: commands.length },
    laneQueue,
    topAlerts: digest.topAlerts || [],
    nextVerbs: laneQueue.map(row => row.nextVerb),
    safeCommands: commands,
    boundary: 'Offline local service portfolio handoff only. Review context, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateHandoff(packet);
  if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

export function validateHandoff(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioHandoff.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!/^[a-f0-9]{64}$/.test(packet?.digest?.sha256 || '')) errors.push('digest hash required');
  if (!Array.isArray(packet?.laneQueue) || !Array.isArray(packet?.safeCommands)) errors.push('handoff arrays required');
  for (const row of packet?.laneQueue || []) {
    if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid queue token ${row.tokenId}`);
    if (UNSAFE.test(`${row.nextVerb} ${row.source || ''}`)) errors.push(`unsafe queue row ${row.tokenId}`);
  }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  if (/wallet|signer|facilitator|custody|spend authority/i.test(packet?.boundary || '') && !/not .*authority/i.test(packet.boundary)) errors.push('authority boundary must be negative');
  return errors;
}

function markdown(packet) {
  return [
    '# Normies service portfolio handoff', '',
    `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '',
    packet.boundary, '',
    `Digest: ${packet.digest.source}`, `Digest SHA-256: \`${packet.digest.sha256}\``, '',
    `Lanes: ${packet.summary.lanes} | Changed: ${packet.summary.changed} | Evidence drift: ${packet.summary.evidenceDrift} | Alerts: ${packet.summary.alerts}`, '',
    '## Ranked lane queue', '',
    '| Rank | Token | Status | Priority | Packets | Stale | Next verb |', '|---:|---:|---|---|---:|---|---|',
    ...packet.laneQueue.map(row => `| ${row.rank} | #${row.tokenId} | ${row.status} | ${row.priority} | ${row.packets} | ${row.stale ? 'yes' : 'no'} | ${row.nextVerb} |`), '',
    '## Safe reruns', '', ...packet.safeCommands.map(command => `- \`${command}\``), '',
    '## Recipient check', '',
    '- Confirm the digest hash matches the included source before using this packet.',
    '- Treat every command as local context and rerun only after reviewing its output.',
    '- This packet grants no wallet, signer, spend, deployment, posting, or broadcast authority.', '',
  ].join('\n');
}

function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio handoff</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio handoff</h1><p>Status: <b>${esc(packet.status)}</b> | Lanes: ${packet.summary.lanes} | Alerts: ${packet.summary.alerts}</p><p>${esc(packet.boundary)}</p><p>Digest SHA-256: <code>${esc(packet.digest.sha256)}</code></p><table><tr><th>Rank</th><th>Token</th><th>Status</th><th>Priority</th><th>Packets</th><th>Stale</th><th>Next verb</th></tr>${packet.laneQueue.map(row => `<tr><td>${row.rank}</td><td>#${esc(row.tokenId)}</td><td class="${esc(row.status)}">${esc(row.status)}</td><td>${esc(row.priority)}</td><td>${row.packets}</td><td>${row.stale ? 'yes' : 'no'}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table><h2>Safe reruns</h2><ul>${packet.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`;
}

function csvText(packet) {
  const rows = [['rank','tokenId','status','priority','packets','stale','source','nextVerb'], ...packet.laneQueue.map(row => [row.rank,row.tokenId,row.status,row.priority,row.packets,row.stale,row.source,row.nextVerb])];
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}

export function writeHandoff(packet, digestFile, out) {
  const dir = path.join(out, `handoff-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(digestFile, path.join(dir, 'portfolio-digest.json'));
  fs.writeFileSync(path.join(dir, 'handoff.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'OPEN_ME.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'lane-queue.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-handoff.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; import crypto from "node:crypto"; const p=JSON.parse(fs.readFileSync("handoff.json","utf8")); const d=fs.readFileSync("portfolio-digest.json"); const ok=p.schema==="normies.servicePortfolioHandoff.v1"&&p.localOnly&&p.digest.sha256===crypto.createHash("sha256").update(d).digest("hex")&&Array.isArray(p.laneQueue)&&p.safeCommands.every(c=>!/(PRIVATE_KEY|cast\\s+send|--broadcast|--live)/i.test(c)); if(!ok) process.exit(1); console.log("PASS service portfolio handoff",p.summary.queue,"queued lanes",p.digest.sha256.slice(0,12));\'\n', { mode: 0o755 });
  return rel(dir);
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-handoff.mjs --digest FILE [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const source = readDigest(opts.digest);
      const packet = buildHandoff(source);
      packet.outputDir = writeHandoff(packet, opts.digest, opts.out);
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_HANDOFF ${packet.status} queued=${packet.summary.queue} alerts=${packet.summary.alerts} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

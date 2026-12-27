#!/usr/bin/env node
/** Compose portfolio review, alert, and commitment evidence into one owner triage room. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-triage-rooms');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const PRIORITY = { P0: 0, P1: 1, P2: 2 };
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, owner: 'operator', limit: 20, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--owner') opts.owner = argValue(argv, ++i, arg);
    else if (arg === '--limit') { const n = Number(argValue(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error('--limit must be an integer from 1 to 500'); opts.limit = n; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function walk(root, names, found = []) {
  for (const entry of entries(root)) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) walk(file, names, found);
    else if (entry.isFile() && names.has(entry.name)) found.push(file);
  }
  return found;
}
function readPacket(file) {
  const raw = fs.readFileSync(file, 'utf8');
  let packet;
  try { packet = JSON.parse(raw); } catch (error) { throw new Error(`invalid JSON ${rel(file)}: ${error.message}`); }
  return { file, raw, packet, sha256: sha256(raw) };
}
function newest(root, filename, schema) {
  return walk(root, new Set([filename])).map(readPacket)
    .filter(x => x.packet?.schema === schema && x.packet.generatedAt && !Number.isNaN(Date.parse(x.packet.generatedAt)))
    .sort((a, b) => Date.parse(b.packet.generatedAt) - Date.parse(a.packet.generatedAt))[0] || null;
}
function newestMany(root, filename, schema) {
  return walk(root, new Set([filename])).map(readPacket)
    .filter(x => x.packet?.schema === schema && x.packet.generatedAt && !Number.isNaN(Date.parse(x.packet.generatedAt)))
    .sort((a, b) => Date.parse(b.packet.generatedAt) - Date.parse(a.packet.generatedAt));
}
function statusOf(value) { return String(value || 'UNKNOWN').toUpperCase(); }
function lanePriority(lane) {
  if (Number(lane.unsafePackets) > 0 || statusOf(lane.status) === 'BLOCK' || Number(lane.blockedPackets) > 0) return 'P0';
  if (lane.stale || statusOf(lane.status) === 'REVIEW') return 'P1';
  return 'P2';
}
function safeVerb(priority, status) {
  if (priority === 'P0') return status === 'BLOCK' ? 'resolve' : 'contain';
  if (priority === 'P1') return 'repair';
  return 'recheck';
}
function laneReason(lane, priority) {
  if (Number(lane.unsafePackets) > 0) return `Contain ${lane.unsafePackets} unsafe packet${Number(lane.unsafePackets) === 1 ? '' : 's'} before handoff.`;
  if (Number(lane.blockedPackets) > 0 || statusOf(lane.status) === 'BLOCK') return `Resolve ${Number(lane.blockedPackets) || 1} blocking packet${Number(lane.blockedPackets) === 1 ? '' : 's'} before progression.`;
  if (lane.stale || statusOf(lane.status) === 'REVIEW') return 'Refresh review evidence and rerun the local verifier.';
  return 'Recheck the lane on the next local review cycle.';
}
function commandFor(lane) { return `node src/agent-tools/service-portfolio-review.mjs --token ${lane.tokenId}`; }

export function buildTriageRoom({ root = DEFAULT_ROOT, owner = 'operator', limit = 20, now = new Date() } = {}) {
  const review = newest(root, 'portfolio-review.json', 'normies.servicePortfolioReview.v1');
  if (!review) throw new Error('one normies.servicePortfolioReview.v1 packet is required');
  const alertPackets = newestMany(root, 'alerts.json', 'normies.servicePortfolioAlerts.v1');
  const alertByToken = new Map();
  for (const packet of alertPackets) for (const alert of packet.packet.alerts || []) {
    const token = String(alert.tokenId ?? '');
    if (!token) continue;
    const current = alertByToken.get(token) || [];
    current.push({ severity: statusOf(alert.severity), kind: alert.kind || 'alert', title: alert.title || 'Portfolio alert', detail: alert.detail || '', nextVerb: alert.nextVerb || '' });
    alertByToken.set(token, current);
  }
  const commitmentFleet = newest(root, 'commitment-fleet.json', 'normies.serviceCommitmentFleet.v1');
  const commitmentsByToken = new Map();
  for (const commitment of commitmentFleet?.packet?.commitments || []) {
    const token = String(commitment.tokenId ?? '');
    if (!token) continue;
    const current = commitmentsByToken.get(token) || [];
    current.push({ id: commitment.id, title: commitment.title, priority: commitment.priority, status: commitment.status, owner: commitment.owner, command: commitment.command, proof: commitment.proof });
    commitmentsByToken.set(token, current);
  }
  const rows = (review.packet.lanes || []).map(lane => {
    const tokenId = String(lane.tokenId);
    const alerts = alertByToken.get(tokenId) || [];
    const commitments = commitmentsByToken.get(tokenId) || [];
    const p0Evidence = alerts.some(a => ['BLOCK', 'HIGH'].includes(a.severity)) || commitments.some(c => c.priority === 'P0' && c.status !== 'DONE');
    const basePriority = lanePriority(lane);
    const priority = p0Evidence ? 'P0' : basePriority;
    return {
      tokenId, priority, verb: safeVerb(priority, statusOf(lane.status)), status: statusOf(lane.status), owner,
      packets: Number(lane.packets || 0), blockedPackets: Number(lane.blockedPackets || 0), unsafePackets: Number(lane.unsafePackets || 0), stale: Boolean(lane.stale),
      reason: laneReason(lane, priority), command: commandFor(lane), source: lane.source || null,
      alerts, commitments,
      evidence: { review: { path: rel(review.file), sha256: review.sha256 }, alertCount: alerts.length, commitmentCount: commitments.length },
    };
  }).sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || b.alerts.length - a.alerts.length || b.blockedPackets - a.blockedPackets || Number(a.tokenId) - Number(b.tokenId)).slice(0, limit);
  if (!rows.length) throw new Error('portfolio review contains no lanes');
  const summary = { lanes: review.packet.lanes.length, shown: rows.length, p0: rows.filter(r => r.priority === 'P0').length, p1: rows.filter(r => r.priority === 'P1').length, p2: rows.filter(r => r.priority === 'P2').length, alerts: rows.reduce((n, r) => n + r.alerts.length, 0), commitments: rows.reduce((n, r) => n + r.commitments.length, 0) };
  const status = summary.p0 ? 'REVIEW' : summary.p1 ? 'OPEN' : 'READY';
  const packet = {
    schema: 'normies.servicePortfolioTriageRoom.v1', generatedAt: now.toISOString(), status, owner, limit, summary, rows,
    sources: { review: { path: rel(review.file), generatedAt: review.packet.generatedAt, sha256: review.sha256 }, alerts: alertPackets.slice(0, 5).map(x => ({ path: rel(x.file), generatedAt: x.packet.generatedAt, sha256: x.sha256 })), commitmentFleet: commitmentFleet ? { path: rel(commitmentFleet.file), generatedAt: commitmentFleet.packet.generatedAt, sha256: commitmentFleet.sha256 } : null },
    newVerb: 'Owners can merge the latest portfolio review, alerts, and commitments into one ranked triage room before choosing the next local repair.',
    boundary: 'Offline portfolio triage only. This packet is context and local rerun guidance, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    safeCommands: ['node src/agent-tools/service-portfolio-triage-room.mjs --help', 'node src/agent-tools/service-portfolio-verifier.mjs --help'],
    localOnly: true,
  };
  const errors = validateTriageRoom(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateTriageRoom(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioTriageRoom.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!['READY', 'OPEN', 'REVIEW'].includes(packet?.status)) errors.push('invalid status');
  if (!Array.isArray(packet?.rows) || !packet.rows.length) errors.push('rows required');
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid token ${row.tokenId}`);
    if (!['P0', 'P1', 'P2'].includes(row.priority)) errors.push(`invalid priority ${row.tokenId}`);
    if (!['contain', 'resolve', 'repair', 'recheck'].includes(row.verb)) errors.push(`invalid verb ${row.tokenId}`);
    if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe row ${row.tokenId}`);
  }
  if (UNSAFE.test(JSON.stringify(packet.safeCommands || []))) errors.push('unsafe safe command');
  return errors;
}
function markdown(p) {
  const lines = ['# Normies service portfolio triage room', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Owner: ${p.owner}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Shown: ${p.summary.shown} | P0: ${p.summary.p0} | P1: ${p.summary.p1} | P2: ${p.summary.p2} | Alerts: ${p.summary.alerts} | Commitments: ${p.summary.commitments}`, '', '| Rank | Priority | Token | Verb | Status | Alerts | Commitments | Reason |', '|---:|---|---:|---|---|---:|---:|---|'];
  p.rows.forEach((r, i) => lines.push(`| ${i + 1} | ${r.priority} | #${r.tokenId} | ${r.verb} | ${r.status} | ${r.alerts.length} | ${r.commitments.length} | ${r.reason} |`));
  lines.push('', '## Next local commands', ...p.rows.map(r => `- #${r.tokenId}: \`${r.command}\``), '', '## Evidence sources', `- Review: ${p.sources.review.path} (${p.sources.review.sha256})`, ...p.sources.alerts.map(s => `- Alerts: ${s.path} (${s.sha256})`), ...(p.sources.commitmentFleet ? [`- Commitments: ${p.sources.commitmentFleet.path} (${p.sources.commitmentFleet.sha256})`] : []), '');
  return lines.join('\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio triage room</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0{color:#f88}.P1{color:#fc6}.P2{color:#9cf}code{color:#9cf}</style><h1>Normies service portfolio triage room</h1><p>Status: <b>${esc(p.status)}</b> | Owner: ${esc(p.owner)} | P0 ${p.summary.p0} | P1 ${p.summary.p1} | P2 ${p.summary.p2}</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Priority</th><th>Token</th><th>Verb</th><th>Status</th><th>Alerts</th><th>Commitments</th><th>Reason</th></tr>${p.rows.map((r, i) => `<tr><td>${i + 1}</td><td class="${r.priority}">${r.priority}</td><td>#${esc(r.tokenId)}</td><td>${esc(r.verb)}</td><td>${esc(r.status)}</td><td>${r.alerts.length}</td><td>${r.commitments.length}</td><td>${esc(r.reason)}</td></tr>`).join('')}</table><h2>Next local commands</h2><ul>${p.rows.map(r => `<li>#${esc(r.tokenId)}: <code>${esc(r.command)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','priority','tokenId','verb','status','alerts','commitments','packets','blockedPackets','unsafePackets','stale','reason','command'], ...p.rows.map((r, i) => [i + 1,r.priority,r.tokenId,r.verb,r.status,r.alerts.length,r.commitments.length,r.packets,r.blockedPackets,r.unsafePackets,r.stale,r.reason,r.command])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("triage-room.json","utf8")); const safe=new Set(["contain","resolve","repair","recheck"]); if(p.schema!=="normies.servicePortfolioTriageRoom.v1"||p.localOnly!==true||!Array.isArray(p.rows)||!p.rows.length||p.rows.some(r=>!/^[0-9]+$/.test(String(r.tokenId))||!safe.has(r.verb)||!/P[012]/.test(r.priority)||/(PRIVATE_KEY|NET_PRIVATE_KEY|cast\\s+send|--(live|send|broadcast)|git\\s+(push|reset|clean)|rm\\s+-rf)/i.test(JSON.stringify(r)))) process.exit(1); console.log("PASS portfolio triage room",p.status,p.rows.length,"rows");\'\n'; }
export function writeTriageRoom(packet, out = DEFAULT_OUT) { const dir = path.join(out, `triage-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'triage-room.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'triage-room.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'triage-room.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-triage-room.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-triage-room.mjs [--root DIR] [--out DIR] [--owner NAME] [--limit N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildTriageRoom(opts); const dir = writeTriageRoom(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_TRIAGE_ROOM ${packet.status} rows=${packet.rows.length} p0=${packet.summary.p0} alerts=${packet.summary.alerts} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

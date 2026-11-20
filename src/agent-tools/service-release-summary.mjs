#!/usr/bin/env node
/**
 * Offline release summary for Normie service release rooms.
 *
 * Aggregates generated service-release.json packets into one fleet-level review
 * surface. It ranks blocked and review lanes, preserves source hashes, emits
 * safe next commands, and writes portable JSON/Markdown/CSV/HTML plus a
 * verifier. It never performs RPC, signing, payments, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_ROOT = path.join(DATA, 'service-release-rooms');
const DEFAULT_OUT = path.join(DATA, 'service-release-summaries');
const STATUSES = new Set(['BLOCK', 'REVIEW', 'READY']);
const TRAINS = new Set(['patch', 'beta', 'stable', 'handoff']);
const RANK = { BLOCK: 3, REVIEW: 2, READY: 1 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;

const read = file => fs.readFileSync(file, 'utf8');
const json = file => { try { return JSON.parse(read(file)); } catch { return null; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, status: null, train: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--status') { opts.status = value(argv, ++i, arg).toUpperCase(); if (!STATUSES.has(opts.status)) throw new Error('--status must be BLOCK, REVIEW, or READY'); }
    else if (arg === '--train') { opts.train = value(argv, ++i, arg).toLowerCase(); if (!TRAINS.has(opts.train)) throw new Error('--train must be patch, beta, stable, or handoff'); }
    else if (arg === '--recent') { const n = Number(value(argv, ++i, arg)); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--recent must be an integer from 1 to 1000'); opts.recent = n; }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.root) throw new Error('--root is required');
  return opts;
}

function findPackets(root) {
  const packets = [];
  if (!fs.existsSync(root)) return packets;
  const visit = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name === 'service-release.json') {
        const packet = json(file);
        if (packet?.schema === 'normies.serviceReleaseRoom.v1' && Array.isArray(packet.lanes) && packet.generatedAt) packets.push({ file, packet, timestamp: Date.parse(packet.generatedAt) });
      }
    }
  };
  visit(path.resolve(root));
  return packets.filter(x => Number.isFinite(x.timestamp)).sort((a, b) => b.timestamp - a.timestamp || b.file.localeCompare(a.file));
}

function laneFromPacket(lane, source, packet) {
  const status = String(lane.status || '').toUpperCase();
  if (!STATUSES.has(status) || !/^\d+$/.test(String(lane.tokenId))) return null;
  const safeCommands = Array.isArray(lane.safeCommands) ? lane.safeCommands.map(String) : [];
  const evidenceFiles = Array.isArray(lane.evidenceFiles) ? lane.evidenceFiles.map(x => ({ kind: String(x.kind || 'unknown'), path: String(x.path || ''), sha256: x.sha256 || null, bytes: Number(x.bytes || 0) })) : [];
  const unsafe = safeCommands.some(cmd => UNSAFE.test(cmd)) || UNSAFE.test(JSON.stringify(lane.recipientUpdate || '')) || evidenceFiles.some(x => !x.path || (x.sha256 !== null && !/^[a-f0-9]{64}$/.test(x.sha256)));
  const effective = unsafe ? 'BLOCK' : status;
  const nextAction = effective === 'BLOCK' ? 'repair release gates before review' : effective === 'REVIEW' ? 'resolve review gates before handoff' : 'reverify release evidence before live action';
  return { tokenId: String(lane.tokenId), normieName: String(lane.normieName || `Normie #${lane.tokenId}`), train: String(lane.train || packet.train || 'unknown'), status: effective, source: rel(source), generatedAt: packet.generatedAt, priority: String(lane.priority || (effective === 'BLOCK' ? 'P0' : effective === 'REVIEW' ? 'P1' : 'P2')), releaseTitle: String(lane.releaseTitle || ''), requestCount: Number(lane.releaseNotes?.requestCount || 0), gateCount: Array.isArray(lane.gates) ? lane.gates.length : 0, blockedGates: Array.isArray(lane.gates) ? lane.gates.filter(g => String(g.status).toUpperCase() === 'BLOCK').map(g => String(g.id || g.title || 'unknown')) : [], safeCommands, evidenceFiles, nextAction };
}

export function buildReleaseSummary({ root = DEFAULT_ROOT, status = null, train = null, recent = null, out = null, now = new Date() } = {}) {
  let lanes = findPackets(root).flatMap(({ file, packet }) => packet.lanes.map(lane => laneFromPacket(lane, file, packet)).filter(Boolean));
  if (status) lanes = lanes.filter(lane => lane.status === status);
  if (train) lanes = lanes.filter(lane => lane.train === train);
  lanes.sort((a, b) => RANK[b.status] - RANK[a.status] || Number(a.tokenId) - Number(b.tokenId) || a.source.localeCompare(b.source));
  if (recent !== null) lanes = lanes.slice(0, recent);
  if (!lanes.length) throw new Error('no matching service-release.json lanes found');
  const summary = { lanes: lanes.length, blocked: lanes.filter(x => x.status === 'BLOCK').length, review: lanes.filter(x => x.status === 'REVIEW').length, ready: lanes.filter(x => x.status === 'READY').length, blockedGates: lanes.reduce((n, x) => n + x.blockedGates.length, 0), evidenceFiles: lanes.reduce((n, x) => n + x.evidenceFiles.length, 0), trains: new Set(lanes.map(x => x.train)).size };
  const packet = { schema: 'normies.serviceReleaseSummary.v1', generatedAt: now.toISOString(), filters: { status, train, recent }, summary, lanes, newVerb: 'owners and builders can review every local service release lane in one ranked queue', boundary: 'Offline local release summary only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateReleaseSummary(packet);
  if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = writeSummary(packet, out);
  return packet;
}

export function validateReleaseSummary(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceReleaseSummary.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(String(lane.tokenId))) errors.push(`bad token ${lane.tokenId}`);
    if (!STATUSES.has(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    if (!lane.source || !lane.nextAction) errors.push(`provenance missing ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(cmd => UNSAFE.test(cmd))) errors.push(`unsafe command ${lane.tokenId}`);
    for (const evidence of lane.evidenceFiles || []) if (evidence.sha256 !== null && !/^[a-f0-9]{64}$/.test(evidence.sha256)) errors.push(`bad evidence hash ${lane.tokenId}`);
  }
  if (packet?.summary?.lanes !== packet?.lanes?.length) errors.push('summary mismatch');
  return errors;
}

function markdown(packet) { return ['# Normies service release summary', '', `Generated: ${packet.generatedAt}`, `Lanes: **${packet.summary.lanes}** | BLOCK: **${packet.summary.blocked}** | REVIEW: **${packet.summary.review}** | READY: **${packet.summary.ready}**`, '', packet.newVerb, '', packet.boundary, '', '| Status | Normie | Train | Gates | Evidence | Next action |', '|---|---|---|---:|---:|---|', ...packet.lanes.map(l => `| ${l.status} | ${l.normieName} (#${l.tokenId}) | ${l.train} | ${l.gateCount} | ${l.evidenceFiles.length} | ${l.nextAction} |`), '', '## Safe reruns', ...packet.lanes.flatMap(l => [`### ${l.normieName} (#${l.tokenId})`, ...l.safeCommands.map(cmd => `- \`${cmd}\``)]), ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service release summary</title><style>body{font:15px system-ui;max-width:1300px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service release summary</h1><p>${esc(packet.newVerb)}</p><p>BLOCK: ${packet.summary.blocked} | REVIEW: ${packet.summary.review} | READY: ${packet.summary.ready}</p><table><tr><th>Status</th><th>Normie</th><th>Train</th><th>Gates</th><th>Evidence</th><th>Next action</th></tr>${packet.lanes.map(l => `<tr><td class="${l.status}">${l.status}</td><td>${esc(l.normieName)} (#${esc(l.tokenId)})</td><td>${esc(l.train)}</td><td>${l.gateCount}</td><td>${l.evidenceFiles.length}</td><td>${esc(l.nextAction)}</td></tr>`).join('')}</table><p>${esc(packet.boundary)}</p>`; }
function csvText(packet) { const rows = [['status','tokenId','normieName','train','priority','gateCount','blockedGates','evidenceFiles','source','nextAction']]; for (const l of packet.lanes) rows.push([l.status,l.tokenId,l.normieName,l.train,l.priority,l.gateCount,l.blockedGates.join(';'),l.evidenceFiles.length,l.source,l.nextAction]); return rows.map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function writeSummary(packet, out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'release-summary.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(out, 'release-summary.md'), markdown(packet)); fs.writeFileSync(path.join(out, 'release-summary.csv'), csvText(packet)); fs.writeFileSync(path.join(out, 'index.html'), html(packet)); fs.writeFileSync(path.join(out, 'verify-release-summary.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("release-summary.json","utf8")); const ok=p.schema==="normies.serviceReleaseSummary.v1"&&p.summary.lanes===p.lanes.length&&p.lanes.length>0&&p.lanes.every(x=>["BLOCK","REVIEW","READY"].includes(x.status)&&x.source&&x.nextAction); if(!ok) process.exit(1); console.log("PASS",p.summary.lanes,"lanes",p.summary.blocked,"blocked",p.summary.review,"review");\'\n', { mode: 0o755 }); return out; }
function usage() { console.log('Usage: node src/agent-tools/service-release-summary.mjs [--root DIR] [--status BLOCK|REVIEW|READY] [--train patch|beta|stable|handoff] [--recent N] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildReleaseSummary(opts); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_RELEASE_SUMMARY lanes=${packet.summary.lanes} blocked=${packet.summary.blocked} review=${packet.summary.review} ready=${packet.summary.ready} output=${packet.outputDir || 'none'}`); } }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

#!/usr/bin/env node
/**
 * Offline shift handoff brief for Normie service operations.
 *
 * Combines a service control tower with optional service history into one
 * evidence-linked shift packet. It ranks the next local review verbs, preserves
 * source packet hashes, and emits Markdown, HTML, CSV, JSON, and a verifier.
 * No RPC, API calls, signing, payments, transfers, deployment, posting, or
 * broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-shift-briefs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);
const RANK = { BLOCK: 0, REVIEW: 1, READY: 2, MISSING: 3 };

const read = file => fs.readFileSync(file, 'utf8');
const parse = file => { try { return JSON.parse(read(file)); } catch (error) { throw new Error(`invalid JSON ${file}: ${error.message}`); } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { tower: null, history: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tower') opts.tower = path.resolve(value(argv, ++i, arg));
    else if (arg === '--history') opts.history = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.tower) throw new Error('--tower is required');
  return opts;
}

function loadTower(file) {
  const packet = parse(file);
  if (packet.schema !== 'normies.serviceControlTower.v1' || !Array.isArray(packet.lanes)) throw new Error(`${file} is not a service control tower packet`);
  return { packet, source: rel(file), sha256: sha(read(file)) };
}
function loadHistory(file) {
  if (!file) return null;
  const packet = parse(file);
  if (packet.schema !== 'normies.serviceHistory.v1' || !Array.isArray(packet.lanes)) throw new Error(`${file} is not a service history packet`);
  return { packet, source: rel(file), sha256: sha(read(file)) };
}
function normalizePacket(input, kind) {
  if (input?.packet && Array.isArray(input.packet.lanes)) return input;
  if (input?.schema && Array.isArray(input.lanes)) {
    const body = JSON.stringify(input);
    return { packet: input, source: `${kind}-fixture.json`, sha256: sha(body) };
  }
  throw new Error(`${kind} packet is missing lanes`);
}
function historyFor(history, tokenId) { return history?.packet?.lanes.find(l => String(l.tokenId) === String(tokenId)) || null; }
function safeCommands(lane, historyLane) {
  const candidates = [
    ...(lane.safeCommands || []),
    ...(historyLane?.safeCommands || []),
    `node src/agent-tools/service-history.mjs --token ${lane.tokenId}`,
    `node src/agent-tools/service-control-tower.mjs --token ${lane.tokenId}`,
  ];
  return [...new Set(candidates.map(String))].filter(command => !UNSAFE.test(command)).slice(0, 6);
}
function findings(lane, historyLane) {
  const values = [
    ...(lane.missing || []).map(x => `missing:${x}`),
    ...(lane.stale || []).map(x => `stale:${x}`),
    ...(lane.blocked || []).map(x => `blocked:${x}`),
    ...(historyLane?.recurringFindings || []).map(x => `recurring:${x.finding}`),
  ];
  return [...new Set(values)].sort();
}
function handoffText(lane, historyLane) {
  if (lane.status === 'BLOCK' || historyLane?.latestStatus === 'BLOCK') return `Incoming operator: hold live action for ${lane.name || `Normie #${lane.tokenId}`}; inspect blocked evidence first.`;
  if (lane.status === 'REVIEW' || historyLane?.latestStatus === 'REVIEW') return `Incoming operator: review ${lane.name || `Normie #${lane.tokenId}`} evidence before accepting the next service change.`;
  if (historyLane?.direction === 'degrading') return `Incoming operator: inspect the latest regression for ${lane.name || `Normie #${lane.tokenId}`} before treating the lane as ready.`;
  return `Incoming operator: rerun the local verifier for ${lane.name || `Normie #${lane.tokenId}`} and preserve the receipt.`;
}

export function buildShiftBrief({ tower, history = null, now = new Date() }) {
  tower = normalizePacket(tower, 'tower');
  history = history ? normalizePacket(history, 'history') : null;
  const items = tower.packet.lanes.map(lane => {
    const historyLane = historyFor(history, lane.tokenId);
    const effective = lane.status || historyLane?.latestStatus || 'MISSING';
    const priority = RANK[effective] ?? RANK.MISSING;
    return {
      tokenId: String(lane.tokenId),
      name: String(lane.name || `Normie #${lane.tokenId}`),
      status: effective,
      priority,
      nextAction: String(lane.nextAction || historyLane?.nextVerb || 'inspect local service evidence'),
      direction: String(historyLane?.direction || 'unknown'),
      findings: findings(lane, historyLane),
      safeCommands: safeCommands(lane, historyLane),
      handoff: handoffText(lane, historyLane),
      evidence: {
        tower: { source: tower.source, sha256: tower.sha256 },
        history: history ? { source: history.source, sha256: history.sha256 } : null,
      },
    };
  }).sort((a, b) => a.priority - b.priority || Number(a.tokenId) - Number(b.tokenId));
  const summary = {
    lanes: items.length,
    blocked: items.filter(x => x.status === 'BLOCK').length,
    review: items.filter(x => x.status === 'REVIEW').length,
    ready: items.filter(x => x.status === 'READY').length,
    findings: items.reduce((n, x) => n + x.findings.length, 0),
  };
  const decision = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.serviceShiftBrief.v1',
    generatedAt: now.toISOString(),
    decision,
    summary,
    items,
    sources: { tower: tower.source, towerSha256: tower.sha256, history: history?.source || null, historySha256: history?.sha256 || null },
    nextVerb: decision === 'BLOCK' ? 'hold live service action and route blocked evidence to the incoming operator' : decision === 'REVIEW' ? 'review the ranked service queue and refresh the highest-risk local evidence' : 'hand off the verified service queue and preserve the next local receipt',
    boundary: 'Offline shift handoff only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validateShiftBrief(packet);
  if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateShiftBrief(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceShiftBrief.v1') errors.push('schema mismatch');
  if (!DECISIONS.has(packet?.decision)) errors.push('invalid decision');
  if (!Array.isArray(packet?.items) || !packet.items.length) errors.push('items required');
  for (const item of packet?.items || []) {
    if (!/^\d+$/.test(item.tokenId)) errors.push(`bad token ${item.tokenId}`);
    if (!DECISIONS.has(item.status)) errors.push(`bad status ${item.tokenId}`);
    if (!Number.isInteger(item.priority) || item.priority < 0) errors.push(`bad priority ${item.tokenId}`);
    if (!Array.isArray(item.safeCommands) || item.safeCommands.some(command => UNSAFE.test(command))) errors.push(`unsafe command ${item.tokenId}`);
    if (!item.evidence?.tower?.sha256 || !/^[a-f0-9]{64}$/.test(item.evidence.tower.sha256)) errors.push(`missing tower hash ${item.tokenId}`);
    if (item.evidence.history && !/^[a-f0-9]{64}$/.test(item.evidence.history.sha256)) errors.push(`bad history hash ${item.tokenId}`);
  }
  if (packet.decision === 'BLOCK' && !packet.summary.blocked) errors.push('BLOCK decision without blocked lanes');
  return errors;
}
function markdown(packet) {
  const out = ['# Normies service shift brief', '', `Decision: **${packet.decision}**`, `Generated: ${packet.generatedAt}`, '', packet.nextVerb, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Blocked: ${packet.summary.blocked} | Review: ${packet.summary.review} | Ready: ${packet.summary.ready} | Findings: ${packet.summary.findings}`, '', '| Priority | Normie | Status | Direction | Findings | Handoff |', '|---:|---|---|---|---:|---|'];
  for (const item of packet.items) out.push(`| ${item.priority} | ${item.name} (#${item.tokenId}) | ${item.status} | ${item.direction} | ${item.findings.length} | ${item.handoff} |`);
  out.push('', '## Incoming operator queue', '');
  for (const item of packet.items) {
    out.push(`### ${item.name} (#${item.tokenId})`, `- Status: **${item.status}**`, `- Next action: ${item.nextAction}`, `- Handoff: ${item.handoff}`, `- Evidence: ${item.evidence.tower.source} sha256 ${item.evidence.tower.sha256}`);
    if (item.evidence.history) out.push(`- History: ${item.evidence.history.source} sha256 ${item.evidence.history.sha256}`);
    out.push('- Findings:', ...(item.findings.length ? item.findings.map(x => `  - ${x}`) : ['  - none']), '- Safe local commands:', ...item.safeCommands.map(x => `  - \`${x}\``), '');
  }
  return `${out.join('\n')}\n`;
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service shift brief</title><style>body{font:15px system-ui;max-width:1250px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}code{color:#9cf}</style><h1>Normies service shift brief</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b> | ${esc(packet.nextVerb)}</p><p>${esc(packet.boundary)}</p><table><tr><th>Priority</th><th>Normie</th><th>Status</th><th>Direction</th><th>Findings</th><th>Handoff</th></tr>${packet.items.map(i => `<tr><td>${i.priority}</td><td>${esc(i.name)} (#${esc(i.tokenId)})</td><td class="${i.status}">${i.status}</td><td>${esc(i.direction)}</td><td>${i.findings.length}</td><td>${esc(i.handoff)}</td></tr>`).join('')}</table><h2>Safe local commands</h2>${packet.items.map(i => `<h3>${esc(i.name)} (#${esc(i.tokenId)})</h3><ul>${i.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`).join('')}<p>Evidence is hash-bound to the source packets listed in the JSON receipt.</p>`; }
function csvText(packet) { const rows = [['priority','tokenId','name','status','direction','findings','nextAction','handoff','towerSource','towerSha256','historySource','historySha256'], ...packet.items.map(i => [i.priority,i.tokenId,i.name,i.status,i.direction,i.findings.join(';'),i.nextAction,i.handoff,i.evidence.tower.source,i.evidence.tower.sha256,i.evidence.history?.source || '',i.evidence.history?.sha256 || ''])]; return rows.map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
export function writeShiftBrief(packet, outRoot) {
  const dir = path.join(outRoot, packet.generatedAt.replaceAll(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'shift-brief.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'shift-brief.md'), markdown(packet));
  write(path.join(dir, 'shift-brief.csv'), csvText(packet));
  write(path.join(dir, 'index.html'), html(packet));
  write(path.join(dir, 'verify-shift-brief.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("shift-brief.json","utf8")); const ok=p.schema==="normies.serviceShiftBrief.v1"&&["READY","REVIEW","BLOCK"].includes(p.decision)&&p.items.length>0&&p.items.every(i=>/^[a-f0-9]{64}$/.test(i.evidence.tower.sha256)); if(!ok) process.exit(1); console.log("PASS",p.decision,p.items.length,"lanes",p.summary.blocked,"blocked");\'\n', 0o755);
  write(path.join(dir, 'README.md'), '# Normies service shift brief\n\nRead `shift-brief.md`, then run `./verify-shift-brief.sh`. This is an offline handoff receipt, not permission for live action.\n');
  return dir;
}
function usage() { console.log('Usage: node src/agent-tools/service-shift-brief.mjs --tower <control-tower.json> [--history <history.json>] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const packet = buildShiftBrief({ tower: loadTower(opts.tower), history: loadHistory(opts.history) });
      const outputDir = writeShiftBrief(packet, opts.out);
      console.log(opts.json ? JSON.stringify({ ...packet, outputDir }, null, 2) : `SERVICE_SHIFT_BRIEF ${packet.decision} lanes=${packet.summary.lanes} blocked=${packet.summary.blocked} review=${packet.summary.review} output=${rel(outputDir)}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

#!/usr/bin/env node
/**
 * Offline incident bridge for Normies services.
 *
 * Opens a repeatable local response room from saved service evidence. It
 * ranks the first operator checkpoints, preserves source hashes, and emits
 * Markdown, HTML, JSON, CSV, a safe command packet, and a verifier.
 * No RPC, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-incident-bridges');
const BLOCKED = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const SOURCES = [
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['incident', 'service-incident-drills', 'incident-drill.json'],
  ['recovery', 'service-recovery-rooms', 'recovery-room.json'],
  ['support', 'service-support-desks', 'support-desk.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json'],
];
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const exists = file => fs.existsSync(file);
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = raw => { if (!/^\d+$/.test(String(raw)) || Number(raw) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(raw)); };

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--token') opts.token = token(value(argv, ++i, arg));
    else if (arg === '--tokens') opts.tokens = value(argv, ++i, arg).split(',').map(x => token(x.trim()));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.token) === Boolean(opts.tokens)) throw new Error('Choose exactly one selector: --token or --tokens');
  return opts;
}

function candidateDirs(root, tokenId) {
  if (!exists(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && (entry.name.includes(`token-${tokenId}`) || entry.name.split(/[^0-9]+/).includes(tokenId)))
    .map(entry => path.join(root, entry.name)).sort().reverse();
}

export function findEvidence(tokenId, dataRoot = DATA) {
  return SOURCES.map(([kind, dir, file]) => {
    const root = path.join(dataRoot, dir);
    for (const folder of candidateDirs(root, tokenId)) {
      const source = path.join(folder, file);
      if (!exists(source)) continue;
      const body = read(source);
      let packet = null;
      try { packet = JSON.parse(body); } catch { continue; }
      return { kind, source: rel(source), bytes: Buffer.byteLength(body), sha256: hash(body), packet };
    }
    return { kind, source: null, bytes: 0, sha256: null, packet: null };
  });
}

function status(packet, raw = '') {
  const declared = String(packet?.status || packet?.decision || packet?.overallStatus || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(declared) || /\bBLOCK\b/i.test(raw)) return 'BLOCK';
  if (/REVIEW|REPAIR|ESCALATE/.test(declared) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(raw)) return 'REVIEW';
  return packet ? 'READY' : 'MISSING';
}

function checkpoint(kind, evidence, index) {
  const current = evidence.find(item => item.kind === kind);
  const state = current?.packet ? status(current.packet, JSON.stringify(current.packet)) : 'MISSING';
  const action = state === 'BLOCK' ? 'stop and repair' : state === 'REVIEW' ? 'review evidence' : state === 'MISSING' ? 'generate evidence' : 'confirm checkpoint';
  return { order: index, kind, state, action, source: current?.source || null, sha256: current?.sha256 || null, ownerQuestion: state === 'READY' ? `Who confirms the ${kind} checkpoint?` : `What evidence clears the ${kind} checkpoint?` };
}

function laneFor(agent, dataRoot) {
  const evidence = findEvidence(agent.tokenId, dataRoot);
  const checkpoints = ['observability', 'incident', 'recovery', 'support', 'continuity', 'rollback'].map((kind, i) => checkpoint(kind, evidence, i + 1));
  const blocked = checkpoints.some(x => x.state === 'BLOCK');
  const missing = checkpoints.some(x => x.state === 'MISSING');
  const review = checkpoints.some(x => x.state === 'REVIEW');
  const state = blocked ? 'BLOCK' : missing || review ? 'REVIEW' : 'READY';
  const first = checkpoints.find(x => x.state !== 'READY') || checkpoints[0];
  const safeCommands = [
    `node src/agent-tools/service-incident-bridge.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId}`,
    `node src/agent-tools/service-recovery-room.mjs --token ${agent.tokenId}`,
  ];
  return { ...agent, state, nextVerb: state === 'BLOCK' ? `repair ${first.kind} before resuming the bridge` : state === 'REVIEW' ? `review ${first.kind} before advancing the bridge` : `confirm ${first.kind} and continue the local bridge`, checkpoints, safeCommands, localOnly: true };
}

export function validateBridge(bridge) {
  const errors = [];
  if (bridge?.schema !== 'normies.serviceIncidentBridge.v1') errors.push('schema mismatch');
  if (!Array.isArray(bridge?.lanes) || !bridge.lanes.length) errors.push('lanes required');
  for (const lane of bridge.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.state)) errors.push(`invalid state for ${lane.tokenId}`);
    if (lane.safeCommands.some(command => BLOCKED.test(command))) errors.push(`unsafe command for ${lane.tokenId}`);
    for (const point of lane.checkpoints) if (point.source && !/^[a-f0-9]{64}$/.test(point.sha256)) errors.push(`invalid source hash for ${lane.tokenId}/${point.kind}`);
  }
  return errors;
}

function markdown(bridge) {
  const lines = ['# Normies service incident bridge', '', `Generated: ${bridge.generatedAt}`, `Overall state: **${bridge.state}**`, '', 'Local-only response room. No RPC, signing, payments, transfers, deployment, posting, or broadcasts.', ''];
  for (const lane of bridge.lanes) {
    lines.push(`## ${lane.name} (#${lane.tokenId})`, '', `State: **${lane.state}**`, `Next verb: ${lane.nextVerb}`, '', '| Order | Checkpoint | State | Action | Evidence |', '|---:|---|---|---|---|');
    for (const point of lane.checkpoints) lines.push(`| ${point.order} | ${point.kind} | ${point.state} | ${point.action} | ${point.source || 'generate locally'} |`);
    lines.push('', 'Owner questions:', ...lane.checkpoints.map(point => `- ${point.ownerQuestion}`), '', 'Safe reruns:', ...lane.safeCommands.map(command => `- \`${command}\``), '');
  }
  return `${lines.join('\n')}\n`;
}

function html(bridge) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service incident bridge</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service incident bridge</h1><p>State: <b class="${bridge.state}">${bridge.state}</b> | ${esc(bridge.generatedAt)}</p>${bridge.lanes.map(lane => `<h2>${esc(lane.name)} (#${esc(lane.tokenId)}) <span class="${lane.state}">${lane.state}</span></h2><p>${esc(lane.nextVerb)}</p><table><tr><th>Order</th><th>Checkpoint</th><th>State</th><th>Action</th><th>Evidence</th></tr>${lane.checkpoints.map(point => `<tr><td>${point.order}</td><td>${esc(point.kind)}</td><td class="${point.state}">${point.state}</td><td>${esc(point.action)}</td><td>${esc(point.source || 'generate locally')}</td></tr>`).join('')}</table>`).join('')}<p>Local only. This room has no live action authority.</p>`;
}

function csvText(bridge) {
  const rows = [['tokenId', 'name', 'laneState', 'order', 'checkpoint', 'checkpointState', 'action', 'source'], ...bridge.lanes.flatMap(lane => lane.checkpoints.map(point => [lane.tokenId, lane.name, lane.state, point.order, point.kind, point.state, point.action, point.source || '']))];
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}

function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }

export function writeBridge(bridge, outRoot) {
  const dir = path.join(outRoot, bridge.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'bridge.json'), JSON.stringify(bridge, null, 2) + '\n');
  write(path.join(dir, 'bridge.md'), markdown(bridge));
  write(path.join(dir, 'bridge.csv'), csvText(bridge));
  write(path.join(dir, 'index.html'), html(bridge));
  write(path.join(dir, 'safe-bridge-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only reruns. Review before execution.\n${[...new Set(bridge.lanes.flatMap(lane => lane.safeCommands))].join('\n')}\n`, 0o755);
  write(path.join(dir, 'verify-bridge.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("bridge.json","utf8")); const ok=p.schema==="normies.serviceIncidentBridge.v1"&&p.lanes.length>0&&p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.state)&&l.checkpoints.every(x=>!x.source||/^[a-f0-9]{64}$/.test(x.sha256))); if(!ok) process.exit(1); console.log("PASS",p.state,p.lanes.length,"lanes");\'\n', 0o755);
  return dir;
}

export function buildBridge({ selected, dataRoot = DATA, selector, out = DEFAULT_OUT, now = new Date() }) {
  const lanes = selected.map(agent => laneFor(agent, dataRoot));
  const state = lanes.some(lane => lane.state === 'BLOCK') ? 'BLOCK' : lanes.some(lane => lane.state === 'REVIEW') ? 'REVIEW' : 'READY';
  const bridge = { schema: 'normies.serviceIncidentBridge.v1', generatedAt: now.toISOString(), selector, state, summary: { lanes: lanes.length, ready: lanes.filter(x => x.state === 'READY').length, review: lanes.filter(x => x.state === 'REVIEW').length, blocked: lanes.filter(x => x.state === 'BLOCK').length }, lanes, localOnly: true };
  const errors = validateBridge(bridge); if (errors.length) throw new Error(errors.join('; '));
  bridge.outputDir = rel(writeBridge(bridge, out));
  return bridge;
}

function usage() { console.log('Usage: node src/agent-tools/service-incident-bridge.mjs --token <id> | --tokens <id,id> [--out DIR] [--json]'); }
function selected(opts) { return (opts.token ? [opts.token] : opts.tokens).map(tokenId => ({ tokenId, name: `Normie #${tokenId}`, type: 'Unknown', operator: 'local evidence' })); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const selector = opts.token ? `token-${opts.token}` : `tokens-${opts.tokens.join('-')}`;
      const bridge = buildBridge({ selected: selected(opts), selector, out: opts.out });
      console.log(opts.json ? JSON.stringify(bridge, null, 2) : `SERVICE_INCIDENT_BRIDGE ${bridge.state} lanes=${bridge.summary.lanes} review=${bridge.summary.review} blocked=${bridge.summary.blocked} output=${bridge.outputDir}`);
    }
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

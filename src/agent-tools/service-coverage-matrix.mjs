#!/usr/bin/env node
/**
 * Offline service coverage matrix for Normies.
 *
 * Reconciles lifecycle evidence across a token set into one matrix of READY,
 * REVIEW, BLOCK, MISSING, and STALE stages. It produces an owner-facing
 * portfolio report and safe local reruns only. No RPC, signing, payments,
 * transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-coverage-matrices');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const SPECS = [
  ['consumer', 'service-consumer-contracts', 'consumer-contract.json', 'service-consumer-contract'],
  ['testbench', 'service-testbenches', 'service-testbench.json', 'service-testbench'],
  ['receipt', 'service-receipt-studios', 'receipt-studio.json', 'service-receipt-studio'],
  ['observability', 'service-observability-rooms', 'observability-room.json', 'service-observability-room'],
  ['risk', 'service-risk-registers', 'risk-register.json', 'service-risk-register'],
  ['release', 'service-release-rooms', 'release-room.json', 'service-release-room'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json', 'service-continuity-brief'],
  ['approval', 'service-approval-rooms', 'approval-room.json', 'service-approval-room'],
];
const exists = p => fs.existsSync(p);
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => p ? path.relative(ROOT, p).replaceAll(path.sep, '/') : null;
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = raw => { if (!/^\d+$/.test(String(raw)) || Number(raw) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(raw)); };
const positive = (raw, flag, max) => { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const opts = { token: null, recent: null, staleDays: 30, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--recent') opts.recent = positive(value(argv, ++i, a), a, 100);
    else if (a === '--stale-days') opts.staleDays = positive(value(argv, ++i, a), a, 3650);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && Boolean(opts.token) === (opts.recent !== null)) throw new Error('Choose exactly one selector: --token or --recent');
  return opts;
}

function latestPacket(tokenId, [kind, dir, file, command], dataRoot = DATA) {
  const root = path.join(dataRoot, dir);
  if (!exists(root)) return { kind, status: 'MISSING', source: null, sha256: null, ageDays: null, safeCommand: `node src/agent-tools/${command}.mjs --token ${tokenId}` };
  const dirs = fs.readdirSync(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const name of dirs) {
    const source = path.join(root, name, file);
    if (!exists(source)) continue;
    const body = read(source);
    const packet = json(source);
    const raw = String(packet?.status || packet?.decision || packet?.overallStatus || packet?.route || '').toUpperCase();
    const status = /BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body) ? 'BLOCK' : /REVIEW|REPAIR|ESCALATE/.test(raw) || /\b(REVIEW|REPAIR|ESCALATE)\b/i.test(body) ? 'REVIEW' : 'READY';
    const ageDays = Math.max(0, Math.floor((Date.now() - fs.statSync(source).mtimeMs) / 86400000));
    return { kind, status, source: rel(source), sha256: sha(body), ageDays, bytes: Buffer.byteLength(body), safeCommand: `node src/agent-tools/${command}.mjs --token ${tokenId}` };
  }
  return { kind, status: 'MISSING', source: null, sha256: null, ageDays: null, safeCommand: `node src/agent-tools/${command}.mjs --token ${tokenId}` };
}

function stageWithStaleness(packet, staleDays) {
  if (packet.status === 'READY' && packet.ageDays !== null && packet.ageDays > staleDays) return { ...packet, status: 'STALE' };
  return packet;
}

function laneFor(agent, staleDays, dataRoot = DATA) {
  const stages = agent.stages
    ? agent.stages.map(stage => stageWithStaleness(stage, staleDays))
    : SPECS.map(spec => stageWithStaleness(latestPacket(agent.tokenId, spec, dataRoot), staleDays));
  const blocked = stages.find(x => x.status === 'BLOCK');
  const first = blocked || stages.find(x => ['MISSING', 'STALE', 'REVIEW'].includes(x.status));
  const status = blocked ? 'BLOCK' : first ? 'REVIEW' : 'READY';
  const nextVerb = blocked ? `repair ${blocked.kind}` : first ? (first.status === 'MISSING' ? `generate ${first.kind}` : first.status === 'STALE' ? `refresh ${first.kind}` : `review ${first.kind}`) : 'verify service coverage';
  return {
    ...agent,
    status,
    nextVerb,
    stages,
    safeCommands: [...new Set([`node src/agent-tools/service-coverage-matrix.mjs --token ${agent.tokenId}`, ...(first ? [first.safeCommand] : [])])],
    localOnly: true,
  };
}

export function validateCoverageMatrix(matrix) {
  const errors = [];
  if (matrix?.schema !== 'normies.serviceCoverageMatrix.v1') errors.push('schema mismatch');
  if (!Array.isArray(matrix?.lanes) || !matrix.lanes.length) errors.push('lanes required');
  for (const lane of matrix?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) errors.push(`bad lane status ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(c => UNSAFE.test(c))) errors.push(`unsafe command ${lane.tokenId}`);
    for (const stage of lane.stages || []) {
      if (!['READY', 'REVIEW', 'BLOCK', 'MISSING', 'STALE'].includes(stage.status)) errors.push(`bad stage status ${lane.tokenId}/${stage.kind}`);
      if (stage.source && !/^[a-zA-Z0-9_./-]+$/.test(stage.source)) errors.push(`bad source ${lane.tokenId}/${stage.kind}`);
      if (stage.source && !/^[a-f0-9]{64}$/.test(stage.sha256 || '')) errors.push(`bad hash ${lane.tokenId}/${stage.kind}`);
    }
  }
  return errors;
}

export function buildCoverageMatrix({ selected, staleDays = 30, dataRoot = DATA, out = DEFAULT_OUT, now = new Date() }) {
  const lanes = selected.map(agent => laneFor(agent, staleDays, dataRoot));
  const matrix = {
    schema: 'normies.serviceCoverageMatrix.v1', generatedAt: now.toISOString(), selector: selected.length === 1 ? `token-${selected[0].tokenId}` : `recent-${selected.length}`,
    staleDays, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY',
    summary: { lanes: lanes.length, ready: lanes.filter(l => l.status === 'READY').length, review: lanes.filter(l => l.status === 'REVIEW').length, blocked: lanes.filter(l => l.status === 'BLOCK').length, missing: lanes.reduce((n, l) => n + l.stages.filter(s => s.status === 'MISSING').length, 0), stale: lanes.reduce((n, l) => n + l.stages.filter(s => s.status === 'STALE').length, 0) },
    lanes, localOnly: true, boundary: 'Offline local evidence reconciliation only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validateCoverageMatrix(matrix); if (errors.length) throw new Error(errors.join('; '));
  if (out) matrix.outputDir = rel(writeCoverageMatrix(matrix, out));
  return matrix;
}

function markdown(matrix) {
  const lines = ['# Normies service coverage matrix', '', `Status: **${matrix.status}**`, `Generated: ${matrix.generatedAt}`, `Stale threshold: ${matrix.staleDays} days`, '', matrix.boundary, '', '| Token | Lane | Next verb | READY | REVIEW | BLOCK | MISSING | STALE |', '|---:|---|---|---:|---:|---:|---:|---:|'];
  for (const lane of matrix.lanes) {
    const counts = Object.fromEntries(['READY', 'REVIEW', 'BLOCK', 'MISSING', 'STALE'].map(s => [s, lane.stages.filter(x => x.status === s).length]));
    lines.push(`| ${lane.tokenId} | ${lane.status} | ${lane.nextVerb} | ${counts.READY} | ${counts.REVIEW} | ${counts.BLOCK} | ${counts.MISSING} | ${counts.STALE} |`);
    lines.push('', `### #${lane.tokenId}`, '', `Next verb: ${lane.nextVerb}`, '', '| Stage | Status | Age days | Evidence |', '|---|---|---:|---|', ...lane.stages.map(s => `| ${s.kind} | ${s.status} | ${s.ageDays ?? ''} | ${s.source || 'generate locally'} |`), '', 'Safe reruns:', ...lane.safeCommands.map(c => `- \`${c}\``), '');
  }
  return `${lines.join('\n')}\n`;
}
function csvText(matrix) {
  const rows = [['tokenId', 'name', 'laneStatus', 'nextVerb', 'stage', 'stageStatus', 'ageDays', 'source'], ...matrix.lanes.flatMap(l => l.stages.map(s => [l.tokenId, l.name, l.status, l.nextVerb, s.kind, s.status, s.ageDays ?? '', s.source || '']))];
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function html(matrix) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service coverage matrix</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{padding:.45rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW,.STALE,.MISSING{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service coverage matrix</h1><p>Status: <b class="${matrix.status}">${matrix.status}</b> | stale threshold: ${matrix.staleDays} days</p><p>${esc(matrix.boundary)}</p>${matrix.lanes.map(l => `<h2>#${esc(l.tokenId)} ${esc(l.name)} <span class="${l.status}">${l.status}</span></h2><p>${esc(l.nextVerb)}</p><table><tr><th>Stage</th><th>Status</th><th>Age days</th><th>Evidence</th></tr>${l.stages.map(s => `<tr><td>${esc(s.kind)}</td><td class="${s.status}">${s.status}</td><td>${s.ageDays ?? ''}</td><td>${esc(s.source || 'generate locally')}</td></tr>`).join('')}</table>`).join('')}`;
}
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
export function writeCoverageMatrix(matrix, outRoot) {
  const dir = path.join(outRoot, matrix.selector); fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'coverage-matrix.json'), JSON.stringify(matrix, null, 2) + '\n');
  write(path.join(dir, 'coverage-matrix.md'), markdown(matrix));
  write(path.join(dir, 'coverage-matrix.csv'), csvText(matrix));
  write(path.join(dir, 'index.html'), html(matrix));
  write(path.join(dir, 'safe-coverage-commands.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")/../../.."\n# Local-only reruns. Review before execution.\n${[...new Set(matrix.lanes.flatMap(l => l.safeCommands))].join('\n')}\n`, 0o755);
  write(path.join(dir, 'verify-coverage-matrix.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("coverage-matrix.json","utf8")); const ok=p.schema==="normies.serviceCoverageMatrix.v1"&&p.lanes.length>0&&p.lanes.every(l=>["READY","REVIEW","BLOCK"].includes(l.status)&&l.stages.every(s=>!s.source||/^[a-f0-9]{64}$/.test(s.sha256))); if(!ok) process.exit(1); console.log("PASS coverage matrix",p.status,p.lanes.length,"lanes");\'\n', 0o755);
  return dir;
}

function census() { const dir = path.join(DATA, 'census'); if (!exists(dir)) return []; const files = fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort(); const data = files.length ? json(path.join(dir, files.at(-1))) : null; return data?.agents || data?.tokens || data?.results || []; }
function selected(opts) { const rows = census(); if (opts.token) { const row = rows.find(r => String(r.tokenId) === opts.token); return [{ tokenId: opts.token, name: String(row?.name || `Normie #${opts.token}`), type: String(row?.type || 'Unknown'), operator: String(row?.operator || row?.registeredBy || 'unknown') }]; } return rows.slice(0, opts.recent).map(r => ({ tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`), type: String(r.type || 'Unknown'), operator: String(r.operator || r.registeredBy || 'unknown') })); }
function usage() { console.log('Usage: node src/agent-tools/service-coverage-matrix.mjs --token <id> | --recent <N> [--stale-days N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const matrix = buildCoverageMatrix({ selected: selected(opts), staleDays: opts.staleDays, out: opts.out }); console.log(opts.json ? JSON.stringify(matrix, null, 2) : `SERVICE_COVERAGE_MATRIX ${matrix.status} lanes=${matrix.summary.lanes} missing=${matrix.summary.missing} stale=${matrix.summary.stale} output=${matrix.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

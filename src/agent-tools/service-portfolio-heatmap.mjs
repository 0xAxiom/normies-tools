#!/usr/bin/env node
/**
 * Offline service portfolio heatmap for Normie operators.
 *
 * Turns one service control tower into a control-by-lane matrix. The matrix
 * makes missing, stale, blocked, and ready evidence visible in one local
 * review surface. It never authorizes RPC, API calls, signing, payments,
 * transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_TOWER = path.join(ROOT, 'data', 'service-control-towers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-heatmaps');
const STATUS_RANK = { BLOCK: 4, MISSING: 3, REVIEW: 2, READY: 1 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => { try { return fs.existsSync(file); } catch { return false; } };
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');

export function parseArgs(argv) {
  const opts = { tower: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tower') opts.tower = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.tower) throw new Error('--tower is required');
  return opts;
}

export function readTower(file) {
  if (!exists(file)) throw new Error(`control tower file not found: ${file}`);
  let tower;
  try { tower = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid control tower JSON: ${error.message}`); }
  if (tower?.schema !== 'normies.serviceControlTower.v1' || !Array.isArray(tower.lanes) || !tower.lanes.length) throw new Error('control tower must contain service lanes');
  return tower;
}

function cellFor(row) {
  if (!row) return { status: 'MISSING', stale: true, source: null, sha256: null, bytes: 0 };
  const status = String(row.status || 'MISSING').toUpperCase();
  return { status: STATUS_RANK[status] ? status : 'REVIEW', stale: Boolean(row.stale), source: row.source || null, sha256: row.sha256 || null, bytes: Number(row.bytes || 0) };
}

function effective(cell) {
  if (cell.status === 'BLOCK') return 'BLOCK';
  if (cell.status === 'MISSING') return 'MISSING';
  if (cell.status === 'REVIEW' || cell.stale) return 'REVIEW';
  return 'READY';
}

function nextVerb(row) {
  const bad = Object.entries(row.cells).filter(([, cell]) => effective(cell) === 'BLOCK');
  if (bad.length) return `inspect blocked ${bad[0][0]} evidence for token ${row.tokenId}`;
  const missing = Object.entries(row.cells).filter(([, cell]) => effective(cell) === 'MISSING');
  if (missing.length) return `generate missing ${missing[0][0]} evidence for token ${row.tokenId}`;
  const stale = Object.entries(row.cells).filter(([, cell]) => effective(cell) === 'REVIEW');
  if (stale.length) return `refresh ${stale[0][0]} evidence for token ${row.tokenId}`;
  return `run the local verifier for token ${row.tokenId}`;
}

export function buildHeatmap({ tower, now = new Date() }) {
  if (!tower || tower.schema !== 'normies.serviceControlTower.v1' || !Array.isArray(tower.lanes) || !tower.lanes.length) throw new Error('a populated service control tower is required');
  const controlNames = [...new Set(tower.lanes.flatMap(lane => (lane.evidence || []).map(row => String(row.kind || '').trim()).filter(Boolean)))];
  if (!controlNames.length) throw new Error('control tower contains no evidence controls');
  const controlSeverity = name => tower.lanes.reduce((score, lane) => {
    const evidence = (lane.evidence || []).find(row => String(row.kind) === name);
    if (!evidence) return score + STATUS_RANK.MISSING;
    const status = String(evidence.status || 'MISSING').toUpperCase();
    return score + (STATUS_RANK[status] || STATUS_RANK.REVIEW) + (evidence.stale ? 1 : 0);
  }, 0);
  const controls = controlNames.sort((a, b) => controlSeverity(b) - controlSeverity(a) || a.localeCompare(b));
  const rows = tower.lanes.map(lane => {
    const evidence = new Map((lane.evidence || []).map(row => [String(row.kind), row]));
    const cells = Object.fromEntries(controls.map(control => [control, cellFor(evidence.get(control))]));
    const row = { tokenId: String(lane.tokenId), name: String(lane.name || `Normie #${lane.tokenId}`), priority: Number(lane.priority || 0), status: String(lane.status || 'REVIEW'), cells };
    row.nextVerb = nextVerb(row);
    return row;
  }).sort((a, b) => b.priority - a.priority || Number(a.tokenId) - Number(b.tokenId));
  const counts = Object.fromEntries(['BLOCK', 'MISSING', 'REVIEW', 'READY'].map(status => [status, rows.reduce((n, row) => n + Object.values(row.cells).filter(cell => effective(cell) === status).length, 0)]));
  const packet = {
    schema: 'normies.servicePortfolioHeatmap.v1',
    generatedAt: now.toISOString(),
    source: { schema: tower.schema, generatedAt: tower.generatedAt, selector: tower.selector || null },
    status: rows.some(row => row.nextVerb.startsWith('inspect blocked')) ? 'BLOCK' : rows.some(row => row.nextVerb.includes('missing') || row.nextVerb.includes('refresh')) ? 'REVIEW' : 'READY',
    summary: { lanes: rows.length, controls: controls.length, cells: rows.length * controls.length, counts },
    controls,
    rows,
    boundary: 'Offline local service portfolio heatmap only. Review context, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateHeatmap(packet);
  if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateHeatmap(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioHeatmap.v1') errors.push('schema mismatch');
  if (!packet?.localOnly) errors.push('localOnly boundary required');
  if (!Array.isArray(packet?.controls) || !packet.controls.length) errors.push('controls required');
  if (!Array.isArray(packet?.rows) || !packet.rows.length) errors.push('rows required');
  if (UNSAFE.test(packet?.boundary || '')) errors.push('unsafe boundary');
  for (const control of packet?.controls || []) if (!/^[a-z][a-z0-9_-]*$/.test(control)) errors.push(`invalid control ${control}`);
  for (const row of packet?.rows || []) {
    if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid token ${row.tokenId}`);
    if (UNSAFE.test(`${row.nextVerb || ''} ${row.name || ''}`)) errors.push(`unsafe row ${row.tokenId}`);
    for (const control of packet?.controls || []) {
      const cell = row.cells?.[control];
      if (!cell) errors.push(`missing cell ${row.tokenId}/${control}`);
      else if (cell.source && (!/^[a-f0-9]{64}$/.test(cell.sha256 || '') || cell.bytes < 1)) errors.push(`invalid source hash ${row.tokenId}/${control}`);
      else if (cell.status !== 'MISSING' && !cell.source) errors.push(`missing source ${row.tokenId}/${control}`);
    }
  }
  return errors;
}

function markdown(packet) {
  const lines = ['# Normies service portfolio heatmap', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `Lanes: ${packet.summary.lanes} | Controls: ${packet.summary.controls} | Cells: ${packet.summary.cells}`, '', '| Normie | Priority | ' + packet.controls.join(' | ') + ' | Next verb |', '|---|---:|' + packet.controls.map(() => '---').join('|') + '|---|'];
  for (const row of packet.rows) lines.push(`| ${row.name} (#${row.tokenId}) | ${row.priority} | ${packet.controls.map(control => effective(row.cells[control])).join(' | ')} | ${row.nextVerb} |`);
  lines.push('', '## Control totals', '', ...packet.controls.map(control => `- **${control}**: ${packet.rows.map(row => effective(row.cells[control])).join(', ')}`), '', 'Local only. This packet grants no wallet, signer, spend, deployment, posting, or broadcast authority.', '');
  return lines.join('\n');
}

function html(packet) {
  const headers = packet.controls.map(control => `<th>${esc(control)}</th>`).join('');
  const rows = packet.rows.map(row => `<tr><td>${esc(row.name)} (#${esc(row.tokenId)})</td><td>${row.priority}</td>${packet.controls.map(control => { const state = effective(row.cells[control]); return `<td class="${state}">${state}</td>`; }).join('')}<td>${esc(row.nextVerb)}</td></tr>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio heatmap</title><style>body{font:15px system-ui;max-width:1400px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.MISSING{color:#fc6}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio heatmap</h1><p>Status: <b>${esc(packet.status)}</b> | Lanes: ${packet.summary.lanes} | Controls: ${packet.summary.controls}</p><p>${esc(packet.boundary)}</p><table><tr><th>Normie</th><th>Priority</th>${headers}<th>Next verb</th></tr>${rows}</table>`;
}

function csvText(packet) {
  const rows = [['tokenId', 'name', 'priority', ...packet.controls, 'nextVerb']];
  for (const row of packet.rows) rows.push([row.tokenId, row.name, row.priority, ...packet.controls.map(control => effective(row.cells[control])), row.nextVerb]);
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}

export function writeHeatmap(packet, out) {
  const dir = path.join(out, `heatmap-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'heatmap.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'heatmap.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'heatmap.csv'), csvText(packet));
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-heatmap.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("heatmap.json","utf8")); const ok=p.schema==="normies.servicePortfolioHeatmap.v1"&&p.localOnly&&p.controls.length>0&&p.rows.length>0&&p.rows.every(r=>p.controls.every(c=>r.cells[c])); if(!ok) process.exit(1); console.log("PASS service portfolio heatmap",p.summary.lanes,"lanes",p.summary.controls,"controls");\'\n', { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-heatmap.mjs --tower FILE [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const tower = readTower(opts.tower);
      const packet = buildHeatmap({ tower });
      packet.outputDir = rel(writeHeatmap(packet, opts.out));
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_HEATMAP ${packet.status} lanes=${packet.summary.lanes} controls=${packet.summary.controls} output=${packet.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

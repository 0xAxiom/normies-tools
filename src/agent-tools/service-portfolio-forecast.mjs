#!/usr/bin/env node
/** Forecast local service-portfolio review pressure from the newest saved review. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-reviews');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-forecasts');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, horizonDays: 7, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--horizon-days') { const days = Number(value(argv, ++i, arg)); if (!Number.isInteger(days) || days < 1) throw new Error('--horizon-days requires a positive integer'); opts.horizonDays = days; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function newestReview(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-review.json') files.push(file); } };
  walk(root);
  return files.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid review JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio review packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: sha256(read(file)) };
  }).sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))[0] || null;
}

function statusOf(lane) { return ['BLOCK', 'REVIEW', 'READY'].includes(String(lane?.status).toUpperCase()) ? String(lane.status).toUpperCase() : 'UNKNOWN'; }
function routeFor(score) { return score >= 80 ? 'BLOCK' : score >= 50 ? 'REPAIR' : score >= 25 ? 'VERIFY' : 'PREPARE'; }
function pressure(lane, now, horizonDays) {
  const status = statusOf(lane);
  const ageDays = Math.max(0, (now.getTime() - Date.parse(lane.newestAt || now.toISOString())) / 86400000);
  const stale = Boolean(lane.stale) || ageDays > horizonDays;
  const score = Math.min(100, (status === 'BLOCK' ? 55 : status === 'REVIEW' ? 30 : status === 'READY' ? 8 : 40) + Number(lane.blockedPackets || 0) * 12 + Number(lane.unsafePackets || 0) * 20 + (stale ? 18 : 0) + Math.min(15, Number(lane.packets || 0)));
  return { status, ageDays: Math.round(ageDays * 10) / 10, stale, pressureScore: score, route: routeFor(score) };
}

export function buildPortfolioForecast({ root = DEFAULT_ROOT, now = new Date(), horizonDays = 7 } = {}) {
  const review = newestReview(root);
  if (!review) throw new Error('one portfolio review packet is required');
  const rows = review.packet.lanes.map(lane => {
    const p = pressure(lane, now, horizonDays);
    return { tokenId: String(lane.tokenId), status: p.status, priority: String(lane.priority || p.status), pressureScore: p.pressureScore, route: p.route, ageDays: p.ageDays, stale: p.stale, packets: Number(lane.packets || 0), blockedPackets: Number(lane.blockedPackets || 0), unsafePackets: Number(lane.unsafePackets || 0), nextVerb: p.route === 'BLOCK' ? `resolve blocking evidence for token ${lane.tokenId}` : p.route === 'REPAIR' ? `repair the highest-pressure packet for token ${lane.tokenId}` : p.route === 'VERIFY' ? `rerun local verification for token ${lane.tokenId}` : `prepare the next local review for token ${lane.tokenId}` };
  }).sort((a, b) => b.pressureScore - a.pressureScore || Number(a.tokenId) - Number(b.tokenId));
  const summary = { lanes: rows.length, block: rows.filter(r => r.route === 'BLOCK').length, repair: rows.filter(r => r.route === 'REPAIR').length, verify: rows.filter(r => r.route === 'VERIFY').length, prepare: rows.filter(r => r.route === 'PREPARE').length, horizonDays, maxPressure: rows[0]?.pressureScore || 0 };
  const packet = { schema: 'normies.servicePortfolioForecast.v1', generatedAt: now.toISOString(), status: summary.block || summary.repair ? 'REVIEW' : 'READY', summary, source: { file: rel(review.file), generatedAt: review.generatedAt, sha256: review.sha256 }, rows, safeCommands: ['node src/agent-tools/service-portfolio-verifier.mjs --help', 'node src/agent-tools/service-portfolio-review.mjs --help'], newVerb: 'Owners can forecast portfolio review pressure and route the next bounded local action before live work.', boundary: 'Offline portfolio pressure forecast only. Context and rerun hints, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioForecast(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); return packet;
}

export function validatePortfolioForecast(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioForecast.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/not .*authority/i.test(packet?.boundary || '')) errors.push('negative local-only boundary required');
  if (!packet?.source?.sha256 || !/^[a-f0-9]{64}$/.test(packet.source.sha256)) errors.push('source hash required');
  if (!Array.isArray(packet?.rows) || !Array.isArray(packet?.safeCommands)) errors.push('forecast arrays required');
  for (const row of packet?.rows || []) { if (!/^\d+$/.test(String(row.tokenId))) errors.push(`invalid forecast token ${row.tokenId}`); if (!['BLOCK','REPAIR','VERIFY','PREPARE'].includes(row.route)) errors.push(`invalid route ${row.route}`); if (row.pressureScore < 0 || row.pressureScore > 100) errors.push(`invalid pressure ${row.tokenId}`); if (UNSAFE.test(JSON.stringify(row))) errors.push(`unsafe forecast row ${row.tokenId}`); }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies service portfolio forecast', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Lanes: ${p.summary.lanes} | Horizon: ${p.summary.horizonDays} days | Block: ${p.summary.block} | Repair: ${p.summary.repair} | Verify: ${p.summary.verify} | Prepare: ${p.summary.prepare}`, '', '| Rank | Token | Status | Pressure | Route | Age days | Next verb |', '|---:|---:|---|---:|---|---:|---|', ...p.rows.map((row, index) => `| ${index + 1} | #${row.tokenId} | ${row.status} | ${row.pressureScore} | ${row.route} | ${row.ageDays} | ${row.nextVerb} |`), '', '## Safe local commands', ...p.safeCommands.map(command => `- \`${command}\``), '', `Review source: ${p.source.file}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio forecast</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REPAIR{color:#fc6}.VERIFY{color:#9cf}.PREPARE{color:#8f8}code{color:#9cf}</style><h1>Normies service portfolio forecast</h1><p>Status: <b>${esc(p.status)}</b> | Lanes: ${p.summary.lanes} | Horizon: ${p.summary.horizonDays} days</p><p>${esc(p.boundary)}</p><table><tr><th>Rank</th><th>Token</th><th>Status</th><th>Pressure</th><th>Route</th><th>Age days</th><th>Next verb</th></tr>${p.rows.map((row, index) => `<tr><td>${index + 1}</td><td>#${esc(row.tokenId)}</td><td>${esc(row.status)}</td><td>${row.pressureScore}</td><td class="${esc(row.route)}">${esc(row.route)}</td><td>${row.ageDays}</td><td>${esc(row.nextVerb)}</td></tr>`).join('')}</table><h2>Safe local commands</h2><ul>${p.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['rank','tokenId','status','pressureScore','route','ageDays','stale','packets','blockedPackets','unsafePackets','nextVerb'], ...p.rows.map((row, index) => [index + 1,row.tokenId,row.status,row.pressureScore,row.route,row.ageDays,row.stale,row.packets,row.blockedPackets,row.unsafePackets,row.nextVerb])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-forecast.json","utf8")); if(p.schema!=="normies.servicePortfolioForecast.v1"||!p.localOnly||!p.source?.sha256||p.rows.some(r=>!/^\\d+$/.test(r.tokenId)||r.pressureScore<0||r.pressureScore>100)) process.exit(1); console.log("PASS portfolio forecast",p.summary.lanes,"lanes",p.status);\'\n'; }

export function writePortfolioForecast(packet, out = DEFAULT_OUT) { const dir = path.join(out, `forecast-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-forecast.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-forecast.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-forecast.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-forecast.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-forecast.mjs [--root DIR] [--out DIR] [--horizon-days N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioForecast(opts); const dir = writePortfolioForecast(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_FORECAST ${packet.status} lanes=${packet.summary.lanes} block=${packet.summary.block} repair=${packet.summary.repair} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

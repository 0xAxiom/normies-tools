#!/usr/bin/env node
/** Offline trend metrics for saved Normies service portfolio audits. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-portfolio-audits');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-metrics');
const ORDER = { BLOCK: 4, REVIEW: 3, READY: 2, UNKNOWN: 1 };
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = file => fs.readFileSync(file, 'utf8');
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function findAudits(root) {
  const files = [];
  const walk = dir => { for (const entry of entries(dir)) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else if (entry.isFile() && entry.name === 'portfolio-audit.json') files.push(file); } };
  walk(root);
  return files.map(file => {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid audit JSON ${file}: ${error.message}`); }
    if (packet?.schema !== 'normies.servicePortfolioAudit.v1' || !packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt)) || !Array.isArray(packet.lanes)) throw new Error(`invalid portfolio audit packet: ${file}`);
    return { file, packet, generatedAt: packet.generatedAt, sha256: hash(read(file)) };
  }).sort((a, b) => Date.parse(a.generatedAt) - Date.parse(b.generatedAt));
}

const status = lane => ['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(String(lane?.status).toUpperCase()) ? String(lane.status).toUpperCase() : 'UNKNOWN';
const laneMap = packet => new Map((packet.lanes || []).map(lane => [String(lane.tokenId), lane]));

export function buildPortfolioMetrics({ root = DEFAULT_ROOT, now = new Date() } = {}) {
  const snapshots = findAudits(root);
  if (snapshots.length < 2) throw new Error('two portfolio audit snapshots are required');
  const before = snapshots.at(-2);
  const current = snapshots.at(-1);
  const prior = laneMap(before.packet);
  const latest = laneMap(current.packet);
  const ids = [...new Set([...prior.keys(), ...latest.keys()])].filter(id => /^\d+$/.test(id)).sort((a, b) => Number(a) - Number(b));
  const transitions = ids.map(tokenId => {
    const oldLane = prior.get(tokenId);
    const newLane = latest.get(tokenId);
    const beforeStatus = status(oldLane);
    const afterStatus = status(newLane);
    let classification = 'UNCHANGED';
    if (!oldLane) classification = 'ADDED';
    else if (!newLane) classification = 'REMOVED';
    else if (ORDER[afterStatus] > ORDER[beforeStatus]) classification = 'REGRESSED';
    else if (ORDER[afterStatus] < ORDER[beforeStatus]) classification = 'IMPROVED';
    else if (JSON.stringify(oldLane) !== JSON.stringify(newLane)) classification = 'CHANGED';
    return { tokenId, before: oldLane ? beforeStatus : null, after: newLane ? afterStatus : null, classification, evidenceBefore: oldLane?.evidence?.length || 0, evidenceAfter: newLane?.evidence?.length || 0, fresh: Boolean(newLane?.fresh), source: newLane?.evidence?.[0]?.file || null };
  }).sort((a, b) => (({ REGRESSED: 0, ADDED: 1, REMOVED: 2, CHANGED: 3, IMPROVED: 4, UNCHANGED: 5 }[a.classification] ?? 9) - ({ REGRESSED: 0, ADDED: 1, REMOVED: 2, CHANGED: 3, IMPROVED: 4, UNCHANGED: 5 }[b.classification] ?? 9)) || Number(a.tokenId) - Number(b.tokenId));
  const currentLanes = [...latest.entries()];
  const covered = currentLanes.filter(([, lane]) => Boolean(lane.fresh) && (lane.evidence?.length || 0) > 0).length;
  const coveragePercent = currentLanes.length ? Math.round((covered / currentLanes.length) * 100) : 0;
  const nextVerbs = transitions.filter(row => row.classification !== 'UNCHANGED').slice(0, 8).map(row => row.classification === 'REGRESSED' ? `inspect changed evidence for token ${row.tokenId}` : row.classification === 'ADDED' ? `review the new service lane for token ${row.tokenId}` : row.classification === 'REMOVED' ? `confirm removal evidence for token ${row.tokenId}` : `rerun the local verifier for token ${row.tokenId}`);
  const summary = { snapshots: snapshots.length, lanes: currentLanes.length, added: transitions.filter(r => r.classification === 'ADDED').length, removed: transitions.filter(r => r.classification === 'REMOVED').length, regressed: transitions.filter(r => r.classification === 'REGRESSED').length, improved: transitions.filter(r => r.classification === 'IMPROVED').length, changed: transitions.filter(r => r.classification === 'CHANGED').length, unchanged: transitions.filter(r => r.classification === 'UNCHANGED').length, covered, coveragePercent };
  const packet = { schema: 'normies.servicePortfolioMetrics.v1', generatedAt: now.toISOString(), status: summary.regressed ? 'REVIEW' : 'READY', sources: { before: { file: rel(before.file), generatedAt: before.generatedAt, sha256: before.sha256 }, current: { file: rel(current.file), generatedAt: current.generatedAt, sha256: current.sha256 } }, summary, transitions, nextVerbs, newVerb: 'Owners can measure portfolio change and route the next evidence review before trusting a service handoff.', boundary: 'Offline portfolio trend metrics only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioMetrics(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioMetrics(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioMetrics.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/No wallet.*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!packet?.sources?.before?.sha256 || !packet?.sources?.current?.sha256) errors.push('source hashes required');
  if (!Array.isArray(packet?.transitions) || !Array.isArray(packet?.nextVerbs)) errors.push('metrics arrays required');
  for (const row of packet?.transitions || []) if (!/^\d+$/.test(row.tokenId) || !['ADDED','REMOVED','REGRESSED','IMPROVED','CHANGED','UNCHANGED'].includes(row.classification)) errors.push(`invalid transition ${row.tokenId}`);
  for (const verb of packet?.nextVerbs || []) if (UNSAFE.test(verb)) errors.push(`unsafe next verb ${verb}`);
  if (packet?.summary?.coveragePercent < 0 || packet?.summary?.coveragePercent > 100) errors.push('coverage out of range');
  return errors;
}

function markdown(p) { return ['# Normies service portfolio metrics', '', `Generated: ${p.generatedAt}`, `Status: **${p.status}**`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Snapshots: ${p.summary.snapshots} | Lanes: ${p.summary.lanes} | Coverage: ${p.summary.coveragePercent}% | Added: ${p.summary.added} | Removed: ${p.summary.removed} | Regressed: ${p.summary.regressed} | Improved: ${p.summary.improved}`, '', '| Token | Before | After | Classification | Evidence after | Fresh |', '|---:|---|---|---|---:|---|', ...p.transitions.map(row => `| #${row.tokenId} | ${row.before || 'none'} | ${row.after || 'none'} | ${row.classification} | ${row.evidenceAfter} | ${row.fresh ? 'yes' : 'no'} |`), '', '## Next verbs', ...p.nextVerbs.map(verb => `- ${verb}`), '', '## Source hashes', `- Before: ${p.sources.before.file} ${p.sources.before.sha256}`, `- Current: ${p.sources.current.file} ${p.sources.current.sha256}`, ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio metrics</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.REGRESSED{color:#f88}.IMPROVED{color:#8f8}.CHANGED{color:#fc6}</style><h1>Normies service portfolio metrics</h1><p>Status: <b>${esc(p.status)}</b> | Coverage: ${p.summary.coveragePercent}% | Regressed: ${p.summary.regressed}</p><p>${esc(p.boundary)}</p><table><tr><th>Token</th><th>Before</th><th>After</th><th>Classification</th><th>Fresh</th></tr>${p.transitions.map(row => `<tr><td>#${esc(row.tokenId)}</td><td>${esc(row.before || 'none')}</td><td>${esc(row.after || 'none')}</td><td class="${row.classification}">${row.classification}</td><td>${row.fresh ? 'yes' : 'no'}</td></tr>`).join('')}</table><h2>Next verbs</h2><ul>${p.nextVerbs.map(verb => `<li>${esc(verb)}</li>`).join('')}</ul>`; }
function csvText(p) { return [['tokenId','before','after','classification','evidenceAfter','fresh','source'], ...p.transitions.map(row => [row.tokenId,row.before,row.after,row.classification,row.evidenceAfter,row.fresh,row.source])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-metrics.json","utf8")); if(p.schema!=="normies.servicePortfolioMetrics.v1"||!p.localOnly||!p.sources?.current?.sha256||p.nextVerbs.some(v=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(v))) process.exit(1); console.log("PASS portfolio metrics",p.summary.lanes,"lanes",p.summary.coveragePercent,"percent covered");\'\n'; }
export function writePortfolioMetrics(packet, out = DEFAULT_OUT) { const dir = path.join(out, `metrics-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-metrics.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-metrics.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-metrics.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-metrics.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-metrics.mjs [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioMetrics(opts); const dir = writePortfolioMetrics(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_METRICS ${packet.status} snapshots=${packet.summary.snapshots} coverage=${packet.summary.coveragePercent}% regressed=${packet.summary.regressed} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

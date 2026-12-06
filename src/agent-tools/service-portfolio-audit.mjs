#!/usr/bin/env node
/** Offline cross-lane audit for a Normie service portfolio. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-portfolio-audits');
const SOURCES = [
  ['control-tower', 'service-control-towers', ['control-tower.json', 'service-control-tower.json']],
  ['approval', 'service-approval-rooms', ['approval-room.json']],
  ['continuity', 'service-continuity-briefs', ['continuity-brief.json']],
  ['release', 'service-release-rooms', ['service-release.json', 'release-room.json']],
  ['risk', 'service-risk-registers', ['risk-register.json']],
];
const STATUS = new Set(['BLOCK', 'REVIEW', 'READY', 'UNKNOWN']);
const UNSAFE = /PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--(?:send|live)\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|swap\s+now|claim\s+now/i;
const read = file => fs.readFileSync(file, 'utf8');
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const options = { token: null, recent: null, root: DATA, out: DEFAULT_OUT, maxAgeHours: 24, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--token') { const id = value(argv, ++i, arg); if (!/^\d{1,4}$/.test(id)) throw new Error('token must be 1-4 digits'); options.token = String(Number(id)); }
    else if (arg === '--recent') { const count = Number(value(argv, ++i, arg)); if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('--recent must be 1-100'); options.recent = count; }
    else if (arg === '--max-age-hours') { const hours = Number(value(argv, ++i, arg)); if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) throw new Error('--max-age-hours must be positive'); options.maxAgeHours = hours; }
    else if (arg === '--root') options.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') options.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.help && options.token && options.recent) throw new Error('choose either --token or --recent');
  return options;
}

function walk(dir, names, found = []) {
  for (const entry of entries(dir)) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, names, found);
    else if (entry.isFile() && names.includes(entry.name)) found.push(file);
  }
  return found;
}
function strings(valueToScan, output = []) {
  if (typeof valueToScan === 'string') output.push(valueToScan);
  else if (Array.isArray(valueToScan)) valueToScan.forEach(item => strings(item, output));
  else if (valueToScan && typeof valueToScan === 'object') Object.values(valueToScan).forEach(item => strings(item, output));
  return output;
}
function tokenOf(packet, file) {
  const candidates = [packet?.tokenId, packet?.selector, ...Object.values(packet || {}).flatMap(v => Array.isArray(v) ? v.map(x => x?.tokenId) : [])];
  return candidates.map(String).map(v => v.match(/(?:token[- ]?)?(\d{1,4})/i)?.[1]).find(Boolean) || file.match(/token[-_](\d+)/i)?.[1] || null;
}
function statusOf(packet) {
  const candidates = [packet?.status, packet?.decision, packet?.summary?.status, packet?.result, packet?.outcome];
  return candidates.map(valueToScan => String(valueToScan || '').toUpperCase()).find(status => STATUS.has(status)) || 'UNKNOWN';
}
function generatedAt(packet, file) { return packet?.generatedAt || packet?.createdAt || packet?.timestamp || fs.statSync(file).mtime.toISOString(); }
function laneRows(packet) { return Array.isArray(packet?.lanes) ? packet.lanes : Array.isArray(packet?.items) ? packet.items : [packet]; }
function safeCommands(packet) { return [...new Set(strings(packet).filter(item => item.startsWith('node src/agent-tools/')))]; }

function sourceFiles(root) {
  return SOURCES.flatMap(([kind, dir, names]) => walk(path.join(root, dir), names).map(file => ({ kind, file })));
}
function latestSources(root, wantedToken) {
  const grouped = new Map();
  for (const source of sourceFiles(root)) {
    let packet;
    try { packet = JSON.parse(read(source.file)); } catch { continue; }
    const token = tokenOf(packet, source.file);
    if (wantedToken && token && token !== wantedToken) continue;
    const key = `${source.kind}:${token || 'portfolio'}`;
    const candidate = { ...source, packet, token, generatedAt: generatedAt(packet, source.file) };
    const prior = grouped.get(key);
    if (!prior || candidate.generatedAt > prior.generatedAt) grouped.set(key, candidate);
  }
  return [...grouped.values()];
}

export function buildPortfolioAudit({ root = DATA, token = null, recent = null, maxAgeHours = 24, now = new Date() } = {}) {
  const sources = latestSources(root, token);
  if (!sources.length) throw new Error('no portfolio evidence matched the selector');
  const ids = [...new Set(sources.flatMap(source => [source.token, ...laneRows(source.packet).map(row => tokenOf(row, '')).filter(Boolean)]).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
  let selected = ids.length ? ids : ['portfolio'];
  if (token) selected = selected.filter(id => id === token);
  if (recent) selected = selected.slice(0, recent);
  const nowMs = now.getTime();
  const lanes = selected.map(tokenId => {
    const matching = sources.filter(source => !tokenId || source.token === tokenId || laneRows(source.packet).some(row => tokenOf(row, '') === tokenId));
    const evidence = matching.map(source => {
      const row = laneRows(source.packet).find(candidate => !tokenId || tokenOf(candidate, '') === tokenId);
      const sourceStatus = row ? statusOf(row) : statusOf(source.packet);
      return { kind: source.kind, file: rel(source.file), status: sourceStatus, generatedAt: source.generatedAt, fresh: nowMs - Date.parse(source.generatedAt) <= maxAgeHours * 3600000, sha256: hash(read(source.file)) };
    });
    const statuses = evidence.map(item => item.status);
    const unsafeCommands = matching.flatMap(source => safeCommands(source.packet).filter(command => UNSAFE.test(command)));
    const status = unsafeCommands.length || statuses.includes('BLOCK') ? 'BLOCK' : statuses.includes('REVIEW') || evidence.some(item => !item.fresh) ? 'REVIEW' : statuses.length ? 'READY' : 'UNKNOWN';
    const nextVerb = status === 'BLOCK' ? 'repair blocked evidence before live work' : status === 'REVIEW' ? 'rerun stale or review evidence before promotion' : 'freeze the verified evidence and hand it to the next operator';
    return { tokenId, status, nextVerb, fresh: evidence.length > 0 && evidence.every(item => item.fresh), evidence, unsafeCommands, safeCommands: [...new Set(matching.flatMap(source => safeCommands(source.packet)).filter(command => !UNSAFE.test(command)))].slice(0, 8) };
  }).sort((a, b) => {
    const rank = { BLOCK: 0, REVIEW: 1, READY: 2, UNKNOWN: 3 };
    return rank[a.status] - rank[b.status] || Number(a.tokenId) - Number(b.tokenId);
  });
  const summary = { lanes: lanes.length, blocked: lanes.filter(lane => lane.status === 'BLOCK').length, review: lanes.filter(lane => lane.status === 'REVIEW').length, ready: lanes.filter(lane => lane.status === 'READY').length, fresh: lanes.filter(lane => lane.fresh).length, evidenceFiles: lanes.reduce((count, lane) => count + lane.evidence.length, 0) };
  const packet = { schema: 'normies.servicePortfolioAudit.v1', generatedAt: now.toISOString(), selector: token ? `token-${token}` : recent ? `recent-${recent}` : 'all', maxAgeHours, decision: summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY', summary, lanes, newVerb: 'Owners can audit a whole Normie service portfolio and choose the next safe verb before promotion.', boundary: 'Offline portfolio evidence audit only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
  const errors = validatePortfolioAudit(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validatePortfolioAudit(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioAudit.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/no .*authority/i.test(packet?.boundary || '')) errors.push('local-only boundary required');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) {
    if (!/^\d+$/.test(lane.tokenId) && lane.tokenId !== 'portfolio') errors.push(`bad token ${lane.tokenId}`);
    if (!['BLOCK', 'REVIEW', 'READY', 'UNKNOWN'].includes(lane.status)) errors.push(`bad status ${lane.tokenId}`);
    if (!lane.nextVerb || !Array.isArray(lane.evidence)) errors.push(`missing lane fields ${lane.tokenId}`);
    if (lane.safeCommands.some(command => UNSAFE.test(command)) || lane.unsafeCommands.some(command => !UNSAFE.test(command))) errors.push(`command boundary ${lane.tokenId}`);
    if (lane.evidence.some(item => !/^[a-f0-9]{64}$/i.test(item.sha256))) errors.push(`bad evidence hash ${lane.tokenId}`);
  }
  if (packet.summary?.lanes !== packet.lanes?.length) errors.push('summary mismatch');
  return errors;
}
function markdown(packet) { return ['# Normies service portfolio audit', '', `Generated: ${packet.generatedAt}`, `Decision: **${packet.decision}**`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Lanes: ${packet.summary.lanes} | BLOCK: ${packet.summary.blocked} | REVIEW: ${packet.summary.review} | READY: ${packet.summary.ready} | Fresh: ${packet.summary.fresh} | Evidence files: ${packet.summary.evidenceFiles}`, '', '| Status | Lane | Fresh | Next verb | Evidence |', '|---|---|---:|---|---|', ...packet.lanes.map(lane => `| ${lane.status} | ${lane.tokenId === 'portfolio' ? 'portfolio' : `#${lane.tokenId}`} | ${lane.fresh ? 'yes' : 'no'} | ${lane.nextVerb} | ${lane.evidence.map(item => `${item.kind}: ${item.file}`).join('<br>') || 'none'} |`), '', '## Evidence hashes', ...packet.lanes.flatMap(lane => [`### ${lane.tokenId}`, ...lane.evidence.map(item => `- ${item.kind}: ${item.sha256}`)]), ''].join('\n'); }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio audit</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}</style><h1>Normies service portfolio audit</h1><p>Decision: <b>${esc(packet.decision)}</b></p><p>${esc(packet.boundary)}</p><p>${esc(packet.newVerb)}</p><table><tr><th>Status</th><th>Lane</th><th>Fresh</th><th>Next verb</th></tr>${packet.lanes.map(lane => `<tr><td class="${lane.status}">${lane.status}</td><td>${esc(lane.tokenId)}</td><td>${lane.fresh ? 'yes' : 'no'}</td><td>${esc(lane.nextVerb)}</td></tr>`).join('')}</table>`; }
function csvText(packet) { return [['status','tokenId','fresh','nextVerb','evidence','safeCommands','unsafeCommands'], ...packet.lanes.map(lane => [lane.status, lane.tokenId, lane.fresh, lane.nextVerb, lane.evidence.map(item => item.file).join('; '), lane.safeCommands.join('; '), lane.unsafeCommands.join('; ')])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module - <<'NODE'\nimport fs from 'node:fs';\nconst p=JSON.parse(fs.readFileSync('portfolio-audit.json','utf8'));\nif(p.schema!=='normies.servicePortfolioAudit.v1'||!p.localOnly||!p.lanes?.length||p.lanes.some(l=>l.safeCommands.some(c=>/PRIVATE_KEY|cast\\s+send|--broadcast|--live|--send/.test(c)))) process.exit(1);\nconsole.log('PASS portfolio audit',p.summary.lanes,'lanes',p.decision);\nNODE\n`; }
export function writePortfolioAudit(packet, out = DEFAULT_OUT) { const dir = path.join(out, packet.selector); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-audit.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-audit.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-audit.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-audit.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-audit.mjs [--token ID | --recent N] [--max-age-hours N] [--root DIR] [--out DIR] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const options = parseArgs(process.argv.slice(2)); if (options.help) usage(); else { const packet = buildPortfolioAudit(options); const dir = writePortfolioAudit(packet, options.out); console.log(options.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_AUDIT ${packet.decision} lanes=${packet.summary.lanes} blocked=${packet.summary.blocked} review=${packet.summary.review} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

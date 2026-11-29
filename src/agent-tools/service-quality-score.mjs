#!/usr/bin/env node
/**
 * Offline quality score for a Normie service evidence lane.
 *
 * Converts the latest local lifecycle packets into a weighted quality score,
 * preserving source hashes, missing evidence, and hard-stop boundaries. It is
 * a review aid only: no RPC, signing, payments, transfers, deployment, posts,
 * or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-quality-scores');
const STATUS_SCORE = { READY: 100, REVIEW: 60, REPAIR: 35, MISSING: 0, BLOCK: 0 };
const SPECS = [
  ['consumer', 'service-consumer-contracts', 'consumer-contract.json', 'service-consumer-contract'],
  ['receipt', 'service-receipt-studios', 'receipt-studio.json', 'service-receipt-studio'],
  ['testbench', 'service-testbenches', 'service-testbench.json', 'service-testbench'],
  ['observability', 'service-observability-rooms', 'observability-room.json', 'service-observability-room'],
  ['risk', 'service-risk-registers', 'risk-register.json', 'service-risk-register'],
  ['release', 'service-release-rooms', 'release-room.json', 'service-release-room'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json', 'service-continuity-brief'],
  ['approval', 'service-approval-rooms', 'approval-room.json', 'service-approval-room'],
];
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const parseJson = file => { try { return JSON.parse(read(file)); } catch { return null; } };
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null;
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { token: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--token') opts.token = parseToken(value(argv, ++i, arg));
    else if (arg === '--recent') opts.recent = parseCount(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.token) === (opts.recent !== null)) throw new Error('Choose exactly one selector: --token or --recent');
  return opts;
}
function parseToken(raw) { if (!/^\d+$/.test(raw) || Number(raw) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(raw)); }
function parseCount(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('--recent must be an integer from 1 to 100'); return n; }
function newestDir(root, tokenId) {
  if (!fs.existsSync(root)) return null;
  const dirs = fs.readdirSync(root).filter(name => name.includes(`token-${tokenId}`) || name.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  return dirs[0] ? path.join(root, dirs[0]) : null;
}
function censusRows() {
  const root = path.join(DATA, 'census');
  if (!fs.existsSync(root)) return [];
  const files = fs.readdirSync(root).filter(name => name.endsWith('.json')).sort();
  const data = files.length ? parseJson(path.join(root, files.at(-1))) : null;
  return data?.agents || data?.tokens || data?.results || [];
}
function selected(opts) {
  const rows = censusRows();
  if (opts.token) return [{ tokenId: opts.token, name: rows.find(row => String(row.tokenId) === opts.token)?.name || `Normie #${opts.token}` }];
  return rows.slice(0, opts.recent).map(row => ({ tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`) }));
}
function statusFor(data, body) {
  const raw = String(data?.status || data?.decision || data?.overallStatus || data?.route || '').toUpperCase();
  if (/BLOCK|REFUSE|HOLD/.test(raw) || /\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/REPAIR/.test(raw) || /\bREPAIR\b/i.test(body)) return 'REPAIR';
  if (/REVIEW|ESCALATE/.test(raw) || /\bREVIEW\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function packetFor(tokenId, [kind, dirName, fileName, commandName]) {
  const dir = newestDir(path.join(DATA, dirName), tokenId);
  const file = dir ? path.join(dir, fileName) : null;
  if (!file || !fs.existsSync(file)) return { kind, status: 'MISSING', score: 0, source: null, sha256: null, bytes: 0, command: `node src/agent-tools/${commandName}.mjs --token ${tokenId}`, findings: ['missing_evidence'] };
  const body = read(file); const data = parseJson(file); const status = statusFor(data, body);
  const findings = [];
  if (/missing evidence|missing proof/i.test(body)) findings.push('missing_evidence');
  if (/stale|repair/i.test(body)) findings.push('repair_signal');
  if (/unsafe|forbidden|hard stop/i.test(body)) findings.push('safety_review');
  return { kind, status, score: STATUS_SCORE[status], source: rel(file), sha256: sha256(body), bytes: Buffer.byteLength(body), command: `node src/agent-tools/${commandName}.mjs --token ${tokenId}`, findings };
}

export function buildQualityScore({ selector, agent, packets, now = new Date() }) {
  const total = packets.reduce((sum, packet) => sum + packet.score, 0);
  const score = Math.round(total / packets.length);
  const blocked = packets.filter(packet => packet.status === 'BLOCK').length;
  const missing = packets.filter(packet => packet.status === 'MISSING').length;
  const review = packets.filter(packet => ['REVIEW', 'REPAIR'].includes(packet.status)).length;
  const status = blocked ? 'BLOCK' : score >= 85 && missing === 0 ? 'READY' : 'REVIEW';
  const result = {
    schema: 'normies.serviceQualityScore.v1',
    generatedAt: now.toISOString(),
    selector,
    agent,
    score,
    status,
    summary: { controls: packets.length, blocked, missing, review, ready: packets.filter(packet => packet.status === 'READY').length },
    controls: packets,
    boundary: 'Offline service quality review only. This score grants no wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateQualityScore(result);
  if (errors.length) throw new Error(errors.join('; '));
  return result;
}
export function validateQualityScore(result) {
  const errors = [];
  if (result?.schema !== 'normies.serviceQualityScore.v1') errors.push('schema mismatch');
  if (!result?.localOnly) errors.push('localOnly boundary required');
  if (!Number.isInteger(result?.score) || result.score < 0 || result.score > 100) errors.push('score must be 0-100');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(result?.status)) errors.push('invalid status');
  if (!Array.isArray(result?.controls) || result.controls.length !== SPECS.length) errors.push('all controls required');
  for (const control of result?.controls || []) {
    if (!Object.hasOwn(STATUS_SCORE, control.status) || control.score !== STATUS_SCORE[control.status]) errors.push(`bad control score ${control.kind}`);
    if (control.sha256 !== null && !/^[a-f0-9]{64}$/.test(control.sha256)) errors.push(`bad hash ${control.kind}`);
    if (UNSAFE.test(control.command || '')) errors.push(`unsafe command ${control.kind}`);
  }
  if (!/no .*authority/i.test(result?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}
function markdown(result) {
  return ['# Normies service quality score', '', `Status: **${result.status}**`, `Score: **${result.score}/100**`, `Agent: ${result.agent.name} (#${result.agent.tokenId})`, `Generated: ${result.generatedAt}`, '', result.boundary, '', '| Control | Status | Score | Evidence | Findings |', '|---|---|---:|---|---|', ...result.controls.map(c => `| ${c.kind} | ${c.status} | ${c.score} | ${c.source || 'missing'} | ${c.findings.join(', ') || 'none'} |`), '', '## Safe reruns', ...result.controls.map(c => `- \`${c.command}\``), '', 'Use this score to prioritize local inspection. It is not live-action authority.', ''].join('\n');
}
function html(result) { return `<!doctype html><meta charset="utf-8"><title>Normies service quality score</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}table{border-collapse:collapse;width:100%}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service quality score</h1><p>Status: <b class="${result.status}">${result.status}</b> | Score: <b>${result.score}/100</b> | #${esc(result.agent.tokenId)}</p><p>${esc(result.boundary)}</p><table><tr><th>Control</th><th>Status</th><th>Score</th><th>Evidence</th><th>Findings</th></tr>${result.controls.map(c => `<tr><td>${esc(c.kind)}</td><td class="${c.status}">${c.status}</td><td>${c.score}</td><td>${esc(c.source || 'missing')}</td><td>${esc(c.findings.join(', ') || 'none')}</td></tr>`).join('')}</table>`; }
function csvText(result) { const rows = [['control','status','score','source','sha256','findings'], ...result.controls.map(c => [c.kind,c.status,c.score,c.source || '',c.sha256 || '',c.findings.join('|')])]; return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`; }
export function writeQualityScore(result, outRoot) {
  const dir = path.join(outRoot, `${result.generatedAt.slice(0, 10)}-${result.selector}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'quality-score.json'), JSON.stringify({ ...result, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'quality-score.md'), markdown(result));
  fs.writeFileSync(path.join(dir, 'quality-score.csv'), csvText(result));
  fs.writeFileSync(path.join(dir, 'index.html'), html(result));
  const verifier = `#!/bin/sh
set -eu
cd "$(dirname "$0")"
node --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("quality-score.json","utf8")); const ok=p.schema==="normies.serviceQualityScore.v1"&&p.localOnly&&Number.isInteger(p.score)&&p.controls.length===8&&p.controls.every(c=>c.score>=0&&c.score<=100); if(!ok) process.exit(1); console.log("PASS service quality score",p.status,p.score+"/100");'
`;
  fs.writeFileSync(path.join(dir, 'verify-quality-score.sh'), verifier, { mode: 0o755 });
  return rel(dir);
}
function usage() { console.log('Usage: node src/agent-tools/service-quality-score.mjs --token <id> | --recent <N> [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const now = new Date(); const results = selected(opts).map(agent => buildQualityScore({ selector: `token-${agent.tokenId}`, agent, packets: SPECS.map(spec => packetFor(agent.tokenId, spec)), now })); const dirs = results.map(result => writeQualityScore(result, opts.out)); const output = { status: results.some(r => r.status === 'BLOCK') ? 'BLOCK' : results.some(r => r.status === 'REVIEW') ? 'REVIEW' : 'READY', scores: results.length, outputDirs: dirs }; console.log(opts.json ? JSON.stringify(output, null, 2) : `SERVICE_QUALITY_SCORE ${output.status} scores=${output.scores} output=${dirs.join(',')}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }

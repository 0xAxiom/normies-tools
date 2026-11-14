#!/usr/bin/env node
/**
 * Offline release-candidate packer for Normie services.
 *
 * Turns an existing service release room into a promotion-ready local packet.
 * It checks required release evidence, hashes the source bundle, records
 * blockers, and emits a verifier plus safe review commands. No network calls,
 * signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-release-candidates');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;
const REQUIRED = ['service-release.json', 'release-notes.md', 'rollback-plan.md', 'verify-release-room.sh'];
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => fs.existsSync(file);
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { release: null, token: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--release') opts.release = path.resolve(value(argv, ++i, arg));
    else if (arg === '--token') { const token = value(argv, ++i, arg); if (!/^\d+$/.test(token)) throw new Error('--token must be numeric'); opts.token = token; }
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.release) === Boolean(opts.token)) throw new Error('Choose exactly one selector: --release or --token');
  return opts;
}

function latestRelease(token) {
  const base = path.join(DATA, 'service-release-rooms');
  const dirs = exists(base) ? fs.readdirSync(base).filter(name => name.includes(`token-${token}`)).sort() : [];
  if (!dirs.length) throw new Error(`No service release room found for token ${token}`);
  return path.join(base, dirs.at(-1));
}
function files(root) {
  if (!exists(root) || !fs.statSync(root).isDirectory()) throw new Error(`release room does not exist: ${root}`);
  return fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isFile()).map(x => x.name).sort();
}
function statusFromJson(body) {
  try {
    const data = JSON.parse(body);
    return String(data?.summary?.status || data?.status || data?.lanes?.[0]?.status || 'UNKNOWN').toUpperCase();
  } catch { return 'UNKNOWN'; }
}

export function inspectRelease(release) {
  const present = files(release);
  const findings = [];
  for (const name of REQUIRED) {
    if (!present.includes(name)) findings.push({ kind: 'MISSING', file: name, detail: 'required release evidence is absent' });
  }
  const evidence = present.map(name => {
    const file = path.join(release, name); const body = read(file);
    const unsafe = !name.startsWith('verify-') && UNSAFE.test(body);
    if (unsafe) findings.push({ kind: 'UNSAFE', file: name, detail: 'unsafe live-action shape detected' });
    return { file: name, bytes: Buffer.byteLength(body), sha256: sha(body), status: name === 'service-release.json' ? statusFromJson(body) : null, unsafe };
  });
  const sourceStatus = evidence.find(x => x.file === 'service-release.json')?.status || 'UNKNOWN';
  if (['BLOCK', 'HOLD', 'REVIEW', 'UNKNOWN'].includes(sourceStatus)) findings.push({ kind: 'STATUS', file: 'service-release.json', detail: `source release status is ${sourceStatus}` });
  const decision = findings.some(x => x.kind === 'MISSING' || x.kind === 'UNSAFE' || x.kind === 'STATUS' && ['BLOCK', 'HOLD', 'UNKNOWN'].some(s => x.detail.endsWith(s))) ? 'BLOCK' : findings.length ? 'REVIEW' : 'READY';
  return { decision, sourceStatus, files: evidence, findings };
}

function markdown(packet) {
  const findings = packet.findings.length ? packet.findings.map(x => `- **${x.kind}** ${x.file}: ${x.detail}`).join('\n') : '- None';
  const rows = packet.files.map(x => `| ${x.file} | ${x.bytes} | ${x.sha256} | ${x.unsafe ? 'YES' : 'no'} |`).join('\n');
  return `# Normies service release candidate\n\nGenerated: ${packet.generatedAt}\nDecision: **${packet.decision}**\nSource release: ${packet.releaseRoom}\n\nThis is a local promotion packet. Do not deploy, post, sign, pay, transfer, or broadcast from it.\n\n## Findings\n${findings}\n\n## Source evidence\n| File | Bytes | SHA-256 | Unsafe |\n|---|---:|---|---|\n${rows}\n\n## Next safe verb\n${packet.nextSafeVerb}\n`;
}
function html(packet) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service release candidate</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service release candidate</h1><p>Decision: <b class="${packet.decision}">${packet.decision}</b></p><p>${esc(packet.nextSafeVerb)}</p><table><tr><th>File</th><th>Bytes</th><th>SHA-256</th><th>Unsafe</th></tr>${packet.files.map(x => `<tr><td>${esc(x.file)}</td><td>${x.bytes}</td><td>${esc(x.sha256)}</td><td>${x.unsafe ? 'YES' : 'no'}</td></tr>`).join('')}</table><h2>Findings</h2><ul>${packet.findings.map(x => `<li>${esc(x.kind)} ${esc(x.file)}: ${esc(x.detail)}</li>`).join('') || '<li>None</li>'}</ul><p>Offline only. No signing, payments, deployment, posting, or broadcasts.</p>`;
}
function writeRoom(packet, out) {
  const dir = path.join(out, 'release-candidate'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'candidate.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'candidate.md'), markdown(packet));
  fs.writeFileSync(path.join(dir, 'checklist.csv'), [['kind', 'file', 'detail'], ...packet.findings.map(x => [x.kind, x.file, x.detail])].map(row => row.map(csv).join(',')).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'safe-promote-commands.sh'), '#!/bin/sh\nset -eu\nprintf "%s\\n" "LOCAL REVIEW ONLY: inspect candidate.md and candidate.json" "No deployment, signing, payment, posting, or broadcast is performed."\n');
  fs.writeFileSync(path.join(dir, 'verify-candidate.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("candidate.json","utf8")); const ok=p.schema==="normies.serviceReleaseCandidate.v1"&&["READY","REVIEW","BLOCK"].includes(p.decision)&&p.files.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)); if(!ok) process.exit(1); console.log("PASS",p.decision,p.files.length,"source files");\'\n');
  fs.chmodSync(path.join(dir, 'safe-promote-commands.sh'), 0o755); fs.chmodSync(path.join(dir, 'verify-candidate.sh'), 0o755);
  return dir;
}

export function validateCandidate(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceReleaseCandidate.v1') errors.push('schema mismatch');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.decision)) errors.push('bad decision');
  if (!Array.isArray(packet?.files) || !packet.files.length) errors.push('files required');
  for (const file of packet?.files || []) if (!/^[a-f0-9]{64}$/.test(file.sha256 || '')) errors.push(`bad hash ${file.file}`);
  return errors;
}

export function buildCandidate({ release = null, token = null, out = null, now = new Date() }) {
  const releaseRoom = release || latestRelease(token);
  const report = inspectRelease(releaseRoom);
  const packet = { schema: 'normies.serviceReleaseCandidate.v1', generatedAt: now.toISOString(), releaseRoom: rel(releaseRoom), sourceStatus: report.sourceStatus, decision: report.decision, files: report.files.map(({ file, bytes, sha256, status, unsafe }) => ({ file, bytes, sha256, status, unsafe })), findings: report.findings, nextSafeVerb: report.decision === 'READY' ? 'Review the candidate with a human owner before any live service action.' : 'Repair the listed local evidence, regenerate the release room, and rerun this candidate check.', localOnly: true, boundary: 'Offline release-candidate packaging only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateCandidate(packet); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) packet.outputDir = rel(writeRoom(packet, out));
  return packet;
}

function usage() { console.log('Usage: node src/agent-tools/service-release-candidate.mjs --release DIR | --token ID [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const packet = buildCandidate(opts); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_RELEASE_CANDIDATE ${packet.decision} source=${packet.sourceStatus} findings=${packet.findings.length} output=${packet.outputDir}`); }
  catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

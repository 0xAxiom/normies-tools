#!/usr/bin/env node
/**
 * Offline service verification runner for Normies.
 *
 * Discovers generated verifier scripts in local service packets, checks their
 * command shape, runs only safe local verifiers, and records PASS/FAIL/BLOCKED
 * results in a portable report. No RPC, signing, payments, deployment, posts,
 * or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-verification-runs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|forge\s+script\b.*broadcast|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now|curl\s|wget\s|npm\s+(?:install|publish|run)|git\s+(?:push|reset|clean)|rm\s+-rf|mkfs\b)/i;
const NEGATION = /\b(?:no|not|never|without|does not|do not|don't)\b/i;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const positive = (v, flag, max = 120000) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { root: null, out: DEFAULT_OUT, timeoutMs: 5000, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') o.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--timeout-ms') o.timeoutMs = positive(value(argv, ++i, a), a);
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && !o.root) throw new Error('--root is required');
  return o;
}

function activeUnsafe(body) {
  return String(body).split(/\r?\n/).some(line => {
    const boundary = /(?:match\s*\(|unsafe command|safety scan|forbidden|must not|no live|local-only)/i.test(line);
    return !boundary && !NEGATION.test(line) && UNSAFE.test(line);
  });
}
function discover(root) {
  const found = [];
  function walk(dir, depth = 0) {
    if (depth > 6 || !exists(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const p = path.join(dir, name);
      const stat = fs.statSync(p);
      if (stat.isDirectory()) walk(p, depth + 1);
      else if (/^verify[^/]*\.sh$/.test(name) || /^verify-[^/]+\.sh$/.test(name)) found.push(p);
    }
  }
  walk(root);
  return found.sort();
}
function runVerifier(file, root, timeoutMs) {
  const body = read(file);
  const base = { verifier: rel(file), bytes: Buffer.byteLength(body), sha256: sha(body), command: `sh ${rel(file)}` };
  if (activeUnsafe(body)) return { ...base, status: 'BLOCKED', exitCode: null, output: 'blocked by local safety scan' };
  const result = spawnSync('sh', [file], { cwd: path.dirname(file), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 20000 });
  if (result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM') return { ...base, status: 'TIMEOUT', exitCode: null, output: `${result.stdout || ''}${result.stderr || ''}`.trim().slice(-4000) };
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim().slice(-4000);
  return { ...base, status: result.status === 0 ? 'PASS' : 'FAIL', exitCode: result.status, output };
}

export function validateVerificationRun(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceVerificationRun.v1') errors.push('bad schema');
  if (!Array.isArray(packet?.results)) errors.push('results required');
  for (const row of packet?.results || []) {
    if (!['PASS', 'FAIL', 'BLOCKED', 'TIMEOUT'].includes(row.status)) errors.push(`bad status ${row.verifier}`);
    if (row.source && !/^[a-f0-9]{64}$/.test(row.sha256)) errors.push(`bad hash ${row.verifier}`);
    if (UNSAFE.test(row.command) && !NEGATION.test(row.command)) errors.push(`unsafe command ${row.verifier}`);
  }
  return errors;
}
function markdown(packet) {
  const lines = ['# Normies service verification run', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', 'Runs only local verifier scripts after a command-shape safety scan. No live authority.', '', '| Verifier | Status | Exit | Evidence hash |', '|---|---|---:|---|'];
  for (const r of packet.results) lines.push(`| ${r.verifier} | ${r.status} | ${r.exitCode ?? ''} | ${r.sha256} |`);
  lines.push('', '## Output', ...packet.results.map(r => `### ${r.verifier}\n\n\`\`\`\n${r.output || '(no output)'}\n\`\`\``), '');
  return lines.join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service verification run</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.FAIL,.BLOCKED,.TIMEOUT{color:#f88}</style><h1>Normies service verification run</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | ${esc(packet.generatedAt)}</p><table><tr><th>Verifier</th><th>Status</th><th>Exit</th><th>Hash</th></tr>${packet.results.map(r => `<tr><td>${esc(r.verifier)}</td><td class="${r.status}">${r.status}</td><td>${r.exitCode ?? ''}</td><td>${r.sha256}</td></tr>`).join('')}</table><p>Local-only verification. No live authority.</p>`; }
function writePacket(packet, out) {
  const dir = path.join(out, packet.selector); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'verification-run.json'), JSON.stringify(packet, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'verification-run.md'), markdown(packet));
  const rows = [['verifier','status','exitCode','sha256','output'], ...packet.results.map(r => [r.verifier,r.status,r.exitCode ?? '',r.sha256,r.output])];
  fs.writeFileSync(path.join(dir, 'verification-run.csv'), rows.map(r => r.map(csv).join(',')).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'index.html'), html(packet));
  fs.writeFileSync(path.join(dir, 'verify-run.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("verification-run.json","utf8")); const ok=p.schema==="normies.serviceVerificationRun.v1"&&p.results.length>0&&p.results.every(r=>["PASS","FAIL","BLOCKED","TIMEOUT"].includes(r.status)); if(!ok) process.exit(1); console.log("PASS",p.status,p.summary.total,"verifiers");\'\n', { mode: 0o755 });
  return rel(dir);
}

export function buildVerificationRun({ root, out = DEFAULT_OUT, selector = 'latest', timeoutMs = 5000, now = new Date() }) {
  if (!exists(root) || !fs.statSync(root).isDirectory()) throw new Error(`root directory not found: ${root}`);
  const results = discover(root).map(file => runVerifier(file, root, timeoutMs));
  if (!results.length) throw new Error('no verifier scripts found under root');
  const summary = { total: results.length, passed: results.filter(x => x.status === 'PASS').length, failed: results.filter(x => x.status === 'FAIL').length, blocked: results.filter(x => x.status === 'BLOCKED').length, timedOut: results.filter(x => x.status === 'TIMEOUT').length };
  const status = summary.blocked || summary.timedOut ? 'BLOCK' : summary.failed ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.serviceVerificationRun.v1', generatedAt: now.toISOString(), selector, root: path.resolve(root), status, summary, results, localOnly: true, boundary: 'Local verifier execution only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  const errors = validateVerificationRun(packet); if (errors.length) throw new Error(errors.join('; '));
  packet.outputDir = writePacket(packet, out); return packet;
}
function usage() { console.log('Usage: node src/agent-tools/service-verification-runner.mjs --root <packet-dir> [--out DIR] [--timeout-ms N] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildVerificationRun({ root: opts.root, out: opts.out, selector: path.basename(opts.root), timeoutMs: opts.timeoutMs }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_VERIFICATION_RUN ${packet.status} total=${packet.summary.total} passed=${packet.summary.passed} failed=${packet.summary.failed} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

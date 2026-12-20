#!/usr/bin/env node
/** Verify a saved Normies service portfolio bundle end to end. */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-verifications');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now|curl\s|wget\s|git\s+(?:push|reset|clean)|rm\s+-rf)/i;
const NEGATION = /\b(?:no|not|never|without|does not|do not|don't)\b/i;
const KNOWN = new Set(['normies.servicePortfolioReview.v1', 'normies.servicePortfolioDashboard.v1', 'normies.servicePortfolioCheckpoint.v1', 'normies.servicePortfolioOperatingPlan.v1', 'normies.servicePortfolioAcceptance.v1', 'normies.servicePortfolioHandoff.v1']);
const exists = file => { try { return fs.existsSync(file); } catch { return false; } };
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, selector: 'latest', timeoutMs: 5000, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--selector') opts.selector = argValue(argv, ++i, arg);
    else if (arg === '--timeout-ms') opts.timeoutMs = Number(argValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(opts.timeoutMs) || opts.timeoutMs < 1 || opts.timeoutMs > 120000) throw new Error('--timeout-ms must be an integer from 1 to 120000');
  return opts;
}

function walk(dir, predicate, depth = 0, result = []) {
  if (!exists(dir) || depth > 8) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, predicate, depth + 1, result);
    else if (entry.isFile() && predicate(file, entry.name)) result.push(file);
  }
  return result;
}

function packetFiles(root, selector) {
  const files = walk(root, file => ['portfolio-review.json', 'portfolio-dashboard.json', 'portfolio-checkpoint.json', 'operating-plan.json', 'portfolio-acceptance.json', 'portfolio-handoff.json'].includes(path.basename(file)));
  const parsed = [];
  for (const file of files) {
    let packet;
    try { packet = JSON.parse(read(file)); } catch (error) { parsed.push({ file, error: `invalid JSON: ${error.message}` }); continue; }
    if (!KNOWN.has(packet?.schema)) continue;
    if (selector !== 'latest' && !file.includes(selector)) continue;
    if (!packet.generatedAt || Number.isNaN(Date.parse(packet.generatedAt))) parsed.push({ file, packet, error: 'missing or invalid generatedAt' });
    else parsed.push({ file, packet, error: null });
  }
  if (selector === 'latest') {
    const newest = new Map();
    for (const row of parsed) {
      if (row.error) continue;
      const prior = newest.get(row.packet.schema);
      if (!prior || Date.parse(row.packet.generatedAt) > Date.parse(prior.packet.generatedAt)) newest.set(row.packet.schema, row);
    }
    return [...newest.values()].sort((a, b) => a.packet.schema.localeCompare(b.packet.schema));
  }
  return parsed.sort((a, b) => a.file.localeCompare(b.file));
}

function activeUnsafe(text) {
  return String(text).split(/\r?\n/).some(line => {
    const boundary = /(?:safety scan|forbidden|must not|no live|local-only|does not authorize|no wallet)/i.test(line);
    return !boundary && !NEGATION.test(line) && UNSAFE.test(line);
  });
}

function checkPacket(row) {
  const findings = [];
  if (row.error) return [{ kind: 'packet', source: rel(row.file), status: 'BLOCK', detail: row.error }];
  const packet = row.packet;
  if (!KNOWN.has(packet.schema)) findings.push({ kind: 'schema', source: rel(row.file), status: 'BLOCK', detail: `unsupported schema ${packet.schema}` });
  if (!packet.localOnly || !/no (?:wallet|signer|facilitator|custody|spend|deployment|posting|broadcast).*authority/i.test(packet.boundary || '')) findings.push({ kind: 'boundary', source: rel(row.file), status: 'BLOCK', detail: 'packet does not state a local-only authority boundary' });
  if (activeUnsafe(JSON.stringify(packet))) findings.push({ kind: 'safety', source: rel(row.file), status: 'BLOCK', detail: 'active unsafe command shape found in packet' });
  if (!findings.length) findings.push({ kind: 'packet', source: rel(row.file), status: 'PASS', detail: `${packet.schema} is local-only and structurally acceptable` });
  return findings;
}

function referencedFiles(packet, packetFile) {
  const refs = [];
  const visit = (value, key = '') => {
    if (Array.isArray(value)) return value.forEach(item => visit(item, key));
    if (!value || typeof value !== 'object') return;
    for (const [childKey, child] of Object.entries(value)) {
      if (typeof child === 'string' && /(?:source|file|path|resolved)$/i.test(childKey) && (child.endsWith('.json') || child.endsWith('.md') || child.endsWith('.csv'))) refs.push({ path: child, expectedSha256: value.sha256 || value.expectedSha256 || null });
      else visit(child, childKey);
    }
  };
  visit(packet);
  return refs.map(ref => {
    const candidate = path.isAbsolute(ref.path) ? ref.path : path.resolve(ROOT, ref.path);
    const fallback = path.resolve(path.dirname(packetFile), ref.path);
    const file = exists(candidate) ? candidate : fallback;
    if (!exists(file)) return { kind: 'reference', source: ref.path, status: 'REVIEW', detail: 'referenced file is missing' };
    const actual = sha256(read(file));
    if (ref.expectedSha256 && ref.expectedSha256 !== actual) return { kind: 'reference', source: rel(file), status: 'REVIEW', detail: 'referenced file hash drift', expectedSha256: ref.expectedSha256, actualSha256: actual };
    return { kind: 'reference', source: rel(file), status: 'PASS', detail: 'referenced file exists and is hash-current', actualSha256: actual };
  });
}

function runVerifiers(rows, timeoutMs) {
  const dirs = [...new Set(rows.map(row => path.dirname(row.file)))];
  const scripts = dirs.flatMap(dir => walk(dir, (file, name) => /^verify-[^/]+\.sh$/.test(name), 1));
  return scripts.map(file => {
    const body = read(file);
    const base = { kind: 'verifier', source: rel(file), sha256: sha256(body) };
    if (activeUnsafe(body)) return { ...base, status: 'BLOCK', detail: 'verifier blocked by safety scan' };
    const result = spawnSync('sh', [file], { cwd: path.dirname(file), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 20000 });
    const output = `${result.stdout || ''}${result.stderr || ''}`.trim().slice(-1000);
    if (result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM') return { ...base, status: 'BLOCK', detail: `verifier timed out: ${output}` };
    return { ...base, status: result.status === 0 ? 'PASS' : 'REVIEW', detail: output || `exit ${result.status}` };
  });
}

export function buildPortfolioVerification({ root = DEFAULT_ROOT, out = DEFAULT_OUT, selector = 'latest', timeoutMs = 5000, now = new Date() } = {}) {
  if (!exists(root) || !fs.statSync(root).isDirectory()) throw new Error(`root directory not found: ${root}`);
  const rows = packetFiles(root, selector);
  if (!rows.length) throw new Error('no saved portfolio packets found');
  const findings = rows.flatMap(row => [...checkPacket(row), ...(row.error ? [] : referencedFiles(row.packet, row.file))]);
  findings.push(...runVerifiers(rows, timeoutMs));
  const summary = { packets: rows.length, checks: findings.length, passed: findings.filter(x => x.status === 'PASS').length, review: findings.filter(x => x.status === 'REVIEW').length, blocked: findings.filter(x => x.status === 'BLOCK').length };
  const status = summary.blocked ? 'BLOCK' : summary.review ? 'REVIEW' : 'READY';
  const packet = { schema: 'normies.servicePortfolioVerification.v1', generatedAt: now.toISOString(), selector, status, root: path.resolve(root), summary, findings, localOnly: true, boundary: 'Local portfolio verification only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', newVerb: 'Owners can verify a saved service portfolio bundle end to end before trusting its handoff.' };
  const errors = validatePortfolioVerification(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  packet.outputDir = writePortfolioVerification(packet, out);
  return packet;
}

export function validatePortfolioVerification(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.servicePortfolioVerification.v1') errors.push('schema mismatch');
  if (!packet?.localOnly || !/does not authorize .*authority/i.test(packet?.boundary || '')) errors.push('authority boundary required');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status) || !Array.isArray(packet?.findings)) errors.push('status and findings required');
  for (const finding of packet?.findings || []) if (!['PASS', 'REVIEW', 'BLOCK'].includes(finding.status)) errors.push(`invalid finding status ${finding.status}`);
  return errors;
}

function markdown(packet) {
  return ['# Normies service portfolio verification', '', `Status: **${packet.status}**`, `Generated: ${packet.generatedAt}`, '', packet.boundary, '', `**New verb:** ${packet.newVerb}`, '', `Packets: ${packet.summary.packets} | Checks: ${packet.summary.checks} | Passed: ${packet.summary.passed} | Review: ${packet.summary.review} | Blocked: ${packet.summary.blocked}`, '', '| Status | Kind | Source | Detail |', '|---|---|---|---|', ...packet.findings.map(row => `| ${row.status} | ${row.kind} | ${row.source} | ${row.detail} |`), ''].join('\n');
}
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio verification</title><style>body{font:15px system-ui;max-width:1150px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service portfolio verification</h1><p>Status: <b class="${packet.status}">${packet.status}</b> | Packets: ${packet.summary.packets} | Checks: ${packet.summary.checks}</p><p>${esc(packet.boundary)}</p><table><tr><th>Status</th><th>Kind</th><th>Source</th><th>Detail</th></tr>${packet.findings.map(row => `<tr><td class="${row.status}">${row.status}</td><td>${esc(row.kind)}</td><td>${esc(row.source)}</td><td>${esc(row.detail)}</td></tr>`).join('')}</table>`; }
function writePortfolioVerification(packet, out) { const dir = path.join(out, `verification-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-verification.json'), JSON.stringify(packet, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'portfolio-verification.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'portfolio-verification.csv'), [['status','kind','source','detail'], ...packet.findings.map(row => [row.status,row.kind,row.source,row.detail])].map(row => row.map(csv).join(',')).join('\n') + '\n'); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-portfolio-verification.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("portfolio-verification.json","utf8")); if(p.schema!=="normies.servicePortfolioVerification.v1"||!p.localOnly||!/does not authorize .*authority/i.test(p.boundary)||p.findings.some(f=>!["PASS","REVIEW","BLOCK"].includes(f.status))) process.exit(1); console.log("PASS portfolio verification",p.status,p.summary.checks,"checks");\'\n', { mode: 0o755 }); return rel(dir); }
function usage() { console.log('Usage: node src/agent-tools/service-portfolio-verifier.mjs [--root DIR] [--out DIR] [--selector latest|TEXT] [--timeout-ms N] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildPortfolioVerification(opts); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_PORTFOLIO_VERIFICATION ${packet.status} packets=${packet.summary.packets} checks=${packet.summary.checks} review=${packet.summary.review} blocked=${packet.summary.blocked} output=${packet.outputDir}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

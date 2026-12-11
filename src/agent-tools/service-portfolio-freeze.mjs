#!/usr/bin/env node
/**
 * Freeze a generated service portfolio pack into a portable, hash-bound snapshot.
 *
 * The freeze is a consumer-facing handoff artifact: it copies the pack files,
 * records every SHA-256, and emits a verifier that detects drift or missing
 * files before a recipient trusts the snapshot. Local-only: no RPC, API calls,
 * signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-freezes');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const result = argv[index]; if (!result || result.startsWith('--')) throw new Error(`${flag} requires a value`); return result; };

export function parseArgs(argv) {
  const opts = { input: null, out: DEFAULT_OUT, label: 'portfolio', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input') opts.input = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--label') opts.label = value(argv, ++i, arg).replace(/[^a-zA-Z0-9._-]/g, '-');
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.input) throw new Error('--input DIR is required');
  return opts;
}

function collectFiles(input) {
  if (!fs.existsSync(input) || !fs.statSync(input).isDirectory()) throw new Error(`input directory not found: ${input}`);
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (!entry.name.startsWith('.') && entry.name !== 'snapshot-manifest.json') files.push(file);
    }
  };
  walk(input);
  return files.sort();
}

function safeRelative(input, file) {
  const result = path.relative(input, file).replaceAll(path.sep, '/');
  if (!result || result.startsWith('../') || path.isAbsolute(result)) throw new Error(`unsafe source path: ${file}`);
  return result;
}

export function buildFreeze(input, files, { now = new Date(), label = 'portfolio' } = {}) {
  if (!files.length) throw new Error('input directory contains no files');
  const entries = files.map(file => {
    const body = fs.readFileSync(file);
    return { path: `source/${safeRelative(input, file)}`, bytes: body.byteLength, sha256: sha256(body.toString()) };
  });
  const manifest = {
    schema: 'normies.servicePortfolioFreeze.v1',
    generatedAt: now.toISOString(),
    label,
    sourceDirectory: rel(input),
    files: entries,
    summary: { files: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), manifestSha256: null },
    boundary: 'Offline evidence snapshot only. It records context and hashes, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  manifest.summary.manifestSha256 = sha256(JSON.stringify({ ...manifest, summary: { ...manifest.summary, manifestSha256: null } }));
  return manifest;
}

export function validateFreeze(manifest) {
  const errors = [];
  if (manifest?.schema !== 'normies.servicePortfolioFreeze.v1') errors.push('schema mismatch');
  if (manifest?.localOnly !== true || !/not .*authority/i.test(manifest?.boundary || '')) errors.push('negative local-only boundary required');
  if (!Array.isArray(manifest?.files) || !manifest.files.length) errors.push('files required');
  const seen = new Set();
  for (const entry of manifest?.files || []) {
    if (seen.has(entry.path)) errors.push(`duplicate path ${entry.path}`);
    seen.add(entry.path);
    if (!entry.path || entry.path.startsWith('/') || entry.path.includes('..')) errors.push(`unsafe path ${entry.path}`);
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0) errors.push(`invalid byte count ${entry.path}`);
    if (!/^[a-f0-9]{64}$/.test(entry.sha256 || '')) errors.push(`invalid hash ${entry.path}`);
  }
  if (!/^[a-f0-9]{64}$/.test(manifest?.summary?.manifestSha256 || '')) errors.push('manifest hash required');
  return errors;
}

function markdown(manifest) {
  const lines = ['# Normies service portfolio freeze', '', `Label: **${manifest.label}**`, `Generated: ${manifest.generatedAt}`, '', manifest.boundary, '', `Files: ${manifest.summary.files} | Bytes: ${manifest.summary.bytes}`, '', '| Path | Bytes | SHA-256 |', '|---|---:|---|'];
  for (const entry of manifest.files) lines.push(`| ${entry.path} | ${entry.bytes} | ${entry.sha256} |`);
  lines.push('', '## Verification', '', 'Run `./verify-freeze.sh` from this directory. A non-zero result means the snapshot is incomplete or drifted.', '');
  return lines.join('\n');
}
function html(manifest) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio freeze</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}code{color:#9cf}</style><h1>Normies service portfolio freeze</h1><p>Label: <b>${esc(manifest.label)}</b> | Files: ${manifest.summary.files} | Bytes: ${manifest.summary.bytes}</p><p>${esc(manifest.boundary)}</p><table><tr><th>Path</th><th>Bytes</th><th>SHA-256</th></tr>${manifest.files.map(entry => `<tr><td><code>${esc(entry.path)}</code></td><td>${entry.bytes}</td><td><code>${entry.sha256}</code></td></tr>`).join('')}</table><p>Run <code>./verify-freeze.sh</code> before trusting this snapshot.</p>`;
}
function verifier() {
  return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module <<\'NODE\'\nimport fs from "node:fs";\nimport crypto from "node:crypto";\nconst manifest = JSON.parse(fs.readFileSync("snapshot-manifest.json", "utf8"));\nif (manifest.schema !== "normies.servicePortfolioFreeze.v1" || manifest.localOnly !== true || !Array.isArray(manifest.files) || !manifest.files.length) process.exit(1);\nfor (const entry of manifest.files) {\n  if (entry.path.startsWith("/") || entry.path.includes("..")) process.exit(1);\n  if (!fs.existsSync(entry.path)) { console.error("MISSING", entry.path); process.exit(1); }\n  const body = fs.readFileSync(entry.path);\n  const hash = crypto.createHash("sha256").update(body).digest("hex");\n  if (body.byteLength !== entry.bytes || hash !== entry.sha256) { console.error("DRIFT", entry.path); process.exit(1); }\n}\nconsole.log("PASS portfolio freeze", manifest.label, manifest.files.length, "files");\nNODE\n';
}
function csvText(manifest) {
  return [['path','bytes','sha256'], ...manifest.files.map(entry => [entry.path, entry.bytes, entry.sha256])].map(row => row.map(csv).join(',')).join('\n') + '\n';
}

export function writeFreeze(input, manifest, outRoot) {
  const dir = path.join(outRoot, `${manifest.generatedAt.replaceAll(/[:.]/g, '-')}-${manifest.label}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of manifest.files) {
    const destination = path.join(dir, entry.path);
    const sourcePath = entry.path.replace(/^source\//, '');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(input, sourcePath), destination);
  }
  fs.writeFileSync(path.join(dir, 'snapshot-manifest.json'), JSON.stringify({ ...manifest, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'freeze.md'), markdown(manifest));
  fs.writeFileSync(path.join(dir, 'freeze.csv'), csvText(manifest));
  fs.writeFileSync(path.join(dir, 'index.html'), html(manifest));
  fs.writeFileSync(path.join(dir, 'verify-freeze.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-freeze.mjs --input DIR [--out DIR] [--label NAME] [--json]'); }
async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    const files = collectFiles(opts.input);
    const manifest = buildFreeze(opts.input, files, { label: opts.label });
    const errors = validateFreeze(manifest);
    if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
    manifest.outputDir = rel(writeFreeze(opts.input, manifest, opts.out));
    console.log(opts.json ? JSON.stringify(manifest, null, 2) : `SERVICE_PORTFOLIO_FREEZE files=${manifest.summary.files} bytes=${manifest.summary.bytes} output=${manifest.outputDir}`);
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

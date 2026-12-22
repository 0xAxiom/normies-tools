#!/usr/bin/env node
/** Freeze the newest portfolio review as a hash-bound, status-aware baseline. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-portfolio-baselines');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const argValue = (argv, index, flag) => { const value = argv[index]; if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`); return value; };

export function parseArgs(argv) {
  const opts = { input: null, out: DEFAULT_OUT, label: 'portfolio', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input') opts.input = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(argValue(argv, ++i, arg));
    else if (arg === '--label') opts.label = argValue(argv, ++i, arg).replace(/[^a-zA-Z0-9._-]/g, '-');
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.input) throw new Error('--input FILE is required');
  return opts;
}

function readReview(input) {
  if (!fs.existsSync(input) || !fs.statSync(input).isFile()) throw new Error(`review file not found: ${input}`);
  const body = fs.readFileSync(input, 'utf8');
  let packet;
  try { packet = JSON.parse(body); } catch (error) { throw new Error(`invalid review JSON: ${error.message}`); }
  if (packet?.schema !== 'normies.servicePortfolioReview.v1' || !packet.generatedAt || !Array.isArray(packet.lanes)) throw new Error('input must be a normies.servicePortfolioReview.v1 packet');
  if (!Number.isFinite(Date.parse(packet.generatedAt))) throw new Error('review generatedAt must be an ISO timestamp');
  return { body, packet, sha256: sha256(body) };
}

export function buildBaseline(input, { now = new Date(), label = 'portfolio' } = {}) {
  const review = readReview(input);
  const lanes = review.packet.lanes;
  const count = status => lanes.filter(lane => String(lane.status || '').toUpperCase() === status).length;
  const summary = {
    lanes: lanes.length,
    block: count('BLOCK'),
    review: count('REVIEW'),
    ready: count('READY'),
    unsafe: lanes.reduce((sum, lane) => sum + Number(lane.unsafePackets || 0), 0),
    blockedPackets: lanes.reduce((sum, lane) => sum + Number(lane.blockedPackets || 0), 0),
  };
  const status = summary.block || summary.unsafe ? 'HOLD' : summary.review ? 'REVIEW' : 'READY';
  const baseline = {
    schema: 'normies.servicePortfolioBaseline.v1',
    generatedAt: now.toISOString(),
    label,
    status,
    source: { file: rel(input), generatedAt: review.packet.generatedAt, sha256: review.sha256 },
    summary,
    boundary: 'Offline portfolio baseline only. It records evidence context and status, not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  baseline.baselineSha256 = sha256(JSON.stringify({ ...baseline, baselineSha256: null }));
  return baseline;
}

export function validateBaseline(baseline) {
  const errors = [];
  if (baseline?.schema !== 'normies.servicePortfolioBaseline.v1') errors.push('schema mismatch');
  if (baseline?.localOnly !== true || !/not .*authority/i.test(baseline?.boundary || '')) errors.push('negative local-only boundary required');
  if (!['READY', 'REVIEW', 'HOLD'].includes(baseline?.status)) errors.push('invalid status');
  if (!baseline?.source?.file || !/^[a-f0-9]{64}$/.test(baseline?.source?.sha256 || '')) errors.push('source receipt required');
  if (!/^[a-f0-9]{64}$/.test(baseline?.baselineSha256 || '')) errors.push('baseline hash required');
  if (!baseline?.summary || !Number.isInteger(baseline.summary.lanes) || baseline.summary.lanes < 1) errors.push('summary required');
  return errors;
}

function markdown(baseline) {
  return ['# Normies service portfolio baseline', '', `Status: **${baseline.status}**`, `Label: ${baseline.label}`, `Generated: ${baseline.generatedAt}`, '', baseline.boundary, '', `Lanes: ${baseline.summary.lanes} | BLOCK: ${baseline.summary.block} | REVIEW: ${baseline.summary.review} | READY: ${baseline.summary.ready}`, `Unsafe packets: ${baseline.summary.unsafe} | Blocked packets: ${baseline.summary.blockedPackets}`, '', '## Source receipt', `- File: ${baseline.source.file}`, `- Generated: ${baseline.source.generatedAt}`, `- SHA-256: ${baseline.source.sha256}`, '', 'Run `./verify-baseline.sh` before using this baseline for a handoff or review.', ''].join('\n');
}
function html(baseline) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service portfolio baseline</title><style>body{font:15px system-ui;max-width:900px;margin:2rem auto;background:#111;color:#ddd}code{color:#9cf}.hold{color:#f88}.review{color:#fc6}.ready{color:#9f9}</style><h1>Normies service portfolio baseline</h1><p class="${baseline.status.toLowerCase()}">Status: <b>${esc(baseline.status)}</b> | Label: ${esc(baseline.label)}</p><p>${esc(baseline.boundary)}</p><ul><li>Lanes: ${baseline.summary.lanes}</li><li>BLOCK: ${baseline.summary.block}</li><li>REVIEW: ${baseline.summary.review}</li><li>READY: ${baseline.summary.ready}</li><li>Unsafe packets: ${baseline.summary.unsafe}</li><li>Blocked packets: ${baseline.summary.blockedPackets}</li></ul><h2>Source receipt</h2><p><code>${esc(baseline.source.file)}</code><br>Generated ${esc(baseline.source.generatedAt)}<br><code>${esc(baseline.source.sha256)}</code></p><p>Run <code>./verify-baseline.sh</code> before trusting this snapshot.</p>`;
}
function csvText(baseline) { return [['field','value'], ['status', baseline.status], ['label', baseline.label], ['generatedAt', baseline.generatedAt], ['lanes', baseline.summary.lanes], ['block', baseline.summary.block], ['review', baseline.summary.review], ['ready', baseline.summary.ready], ['unsafe', baseline.summary.unsafe], ['blockedPackets', baseline.summary.blockedPackets], ['sourceFile', baseline.source.file], ['sourceSha256', baseline.source.sha256], ['baselineSha256', baseline.baselineSha256]].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() {
  return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module <<\'NODE\'\nimport fs from "node:fs";\nimport crypto from "node:crypto";\nconst p = JSON.parse(fs.readFileSync("baseline.json", "utf8"));\nif (p.schema !== "normies.servicePortfolioBaseline.v1" || p.localOnly !== true || !/not .*authority/i.test(p.boundary) || !p.source?.sha256 || !p.baselineSha256) process.exit(1);\nconst source = fs.readFileSync("source/portfolio-review.json");\nif (crypto.createHash("sha256").update(source).digest("hex") !== p.source.sha256) { console.error("DRIFT source/portfolio-review.json"); process.exit(1); }\nconst { outputDir: _outputDir, ...withoutOutputDir } = p;\nconst expected = crypto.createHash("sha256").update(JSON.stringify({ ...withoutOutputDir, baselineSha256: null })).digest("hex");\nif (expected !== p.baselineSha256) { console.error("DRIFT baseline hash"); process.exit(1); }\nconsole.log("PASS portfolio baseline", p.status, p.summary.lanes, "lanes");\nNODE\n';
}

export function writeBaseline(input, baseline, outRoot) {
  const dir = path.join(outRoot, `${baseline.generatedAt.replaceAll(/[:.]/g, '-')}-${baseline.label}`);
  fs.mkdirSync(path.join(dir, 'source'), { recursive: true });
  fs.copyFileSync(input, path.join(dir, 'source', 'portfolio-review.json'));
  fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify({ ...baseline, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'baseline.md'), markdown(baseline));
  fs.writeFileSync(path.join(dir, 'baseline.csv'), csvText(baseline));
  fs.writeFileSync(path.join(dir, 'index.html'), html(baseline));
  fs.writeFileSync(path.join(dir, 'verify-baseline.sh'), verifier(), { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-portfolio-baseline.mjs --input REVIEW.json [--out DIR] [--label NAME] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else { const baseline = buildBaseline(opts.input, { label: opts.label }); const errors = validateBaseline(baseline); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`); const dir = writeBaseline(opts.input, baseline, opts.out); console.log(opts.json ? JSON.stringify({ ...baseline, outputDir: rel(dir) }, null, 2) : `SERVICE_PORTFOLIO_BASELINE ${baseline.status} lanes=${baseline.summary.lanes} output=${rel(dir)}`); }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

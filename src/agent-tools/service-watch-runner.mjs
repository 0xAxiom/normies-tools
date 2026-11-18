#!/usr/bin/env node
/**
 * Offline runner for saved Normies service-control-tower snapshots.
 *
 * Finds the two newest matching control-tower packets, compares them with
 * service-watch, and emits one provenance-bearing review packet. It never
 * reads RPC, signs, pays, deploys, posts, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-watch-runner.mjs --root data/service-control-towers --selector token-7593
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareTowers, writeWatch } from './service-watch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data', 'service-control-towers');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-watch-runs');
const read = file => fs.readFileSync(file, 'utf8');
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const positive = (v, flag) => { const n = Number(v); if (!Number.isInteger(n) || n < 2 || n > 20) throw new Error(`${flag} must be an integer from 2 to 20`); return n; };
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');

export function parseArgs(argv) {
  const opts = { root: null, selector: null, limit: 2, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = path.resolve(value(argv, ++i, a));
    else if (a === '--selector') opts.selector = value(argv, ++i, a);
    else if (a === '--limit') opts.limit = positive(value(argv, ++i, a), a);
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.help && !opts.root) throw new Error('--root is required');
  if (!opts.help && opts.selector && !/^[a-zA-Z0-9_-]+$/.test(opts.selector)) throw new Error('--selector contains unsupported characters');
  return opts;
}

function filesUnder(root, depth = 0) {
  if (!fs.existsSync(root) || depth > 3) return [];
  const found = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(file, depth + 1));
    else if (entry.isFile() && entry.name === 'control-tower.json') found.push(file);
  }
  return found;
}

export function discoverTowers(root, selector = null) {
  const packets = [];
  for (const file of filesUnder(path.resolve(root))) {
    let packet;
    try { packet = JSON.parse(read(file)); } catch { continue; }
    if (packet?.schema !== 'normies.serviceControlTower.v1' || !Array.isArray(packet.lanes) || !packet.generatedAt) continue;
    if (selector && packet.selector !== selector) continue;
    const timestamp = Date.parse(packet.generatedAt);
    if (!Number.isFinite(timestamp)) continue;
    packets.push({ file, relativeFile: rel(file), generatedAt: packet.generatedAt, timestamp, selector: packet.selector, packet });
  }
  return packets.sort((a, b) => b.timestamp - a.timestamp || b.file.localeCompare(a.file));
}

export function validateWatchRun(run) {
  const errors = [];
  if (run?.schema !== 'normies.serviceWatchRun.v1') errors.push('schema mismatch');
  if (!run?.watch || !['READY', 'REVIEW', 'BLOCK'].includes(run.watch.decision)) errors.push('watch decision missing');
  if (!run?.sources?.before?.file || !run?.sources?.after?.file) errors.push('source provenance missing');
  if (run?.sources?.before?.file === run?.sources?.after?.file) errors.push('sources must differ');
  if (!run?.boundary || !/Offline local service comparison only/.test(run.boundary)) errors.push('boundary missing');
  return errors;
}

export function buildWatchRun({ root, selector = null, limit = 2, out = null, now = new Date() }) {
  const found = discoverTowers(root, selector);
  if (found.length < 2) throw new Error(`at least two matching control-tower snapshots are required; found ${found.length}`);
  const chosen = found.slice(0, limit).sort((a, b) => a.timestamp - b.timestamp);
  const before = chosen.at(-2);
  const after = chosen.at(-1);
  const watch = compareTowers(before.packet, after.packet, now);
  const run = {
    schema: 'normies.serviceWatchRun.v1',
    generatedAt: now.toISOString(),
    selector: selector || after.selector || null,
    snapshotsConsidered: found.length,
    sources: {
      before: { file: before.relativeFile, generatedAt: before.generatedAt, selector: before.selector },
      after: { file: after.relativeFile, generatedAt: after.generatedAt, selector: after.selector },
    },
    watch,
    newVerb: 'owners and builders can rerun one command to compare the newest local service snapshots',
    boundary: 'Offline local service comparison only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validateWatchRun(run);
  if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`);
  if (out) {
    const dir = path.join(out, (run.selector || 'all').replace(/[^a-zA-Z0-9_-]+/g, '_'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'watch-run.json'), JSON.stringify(run, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'watch-run.md'), `# Normies service watch run\n\nDecision: **${run.watch.decision}**\n\n${run.newVerb}.\n\nBefore: \`${run.sources.before.file}\`\nAfter: \`${run.sources.after.file}\`\n\n${run.boundary}\n`);
    run.outputDir = rel(dir);
  }
  return run;
}

function usage() { console.log('Usage: node src/agent-tools/service-watch-runner.mjs --root DIR [--selector NAME] [--limit N] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const run = buildWatchRun({ root: opts.root, selector: opts.selector, limit: opts.limit, out: opts.out });
      console.log(opts.json ? JSON.stringify(run, null, 2) : `SERVICE_WATCH_RUN ${run.watch.decision} selector=${run.selector || 'all'} snapshots=${run.snapshotsConsidered} output=${run.outputDir}`);
    }
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

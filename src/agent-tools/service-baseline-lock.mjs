#!/usr/bin/env node
/**
 * Offline service baseline locker for Normies.
 * Locks a local service packet as an evidence-hashed baseline and reruns the
 * comparison later to expose drift before promotion, handoff, or support work.
 * No RPC, signing, payments, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'service-baseline-locks');
const GENERATED = /(?:^|\/)(?:baseline-lock\.json|baseline-verification\.json|verify-baseline\.sh|[^/]+\.lock\.json)$/;
const sha = body => createHash('sha256').update(body).digest('hex');
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const relTo = (root, file) => path.relative(root, file).replaceAll(path.sep, '/');

export function parseArgs(argv) {
  const o = { root: null, out: DEFAULT_OUT, selector: 'service', verify: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') o.root = path.resolve(value(argv, ++i, a));
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--selector') o.selector = value(argv, ++i, a).replace(/[^a-zA-Z0-9._-]/g, '_');
    else if (a === '--verify') o.verify = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && !o.root) throw new Error('--root is required');
  return o;
}

function walk(root, dir = root, found = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    if (stat.isDirectory()) walk(root, file, found);
    else if (!GENERATED.test(relTo(root, file))) found.push(file);
  }
  return found;
}

export function collectManifest(root, io = {}) {
  const listFiles = io.listFiles || (() => walk(root));
  const readFile = io.readFile || (file => fs.readFileSync(file, 'utf8'));
  return listFiles().map(file => {
    const body = readFile(file);
    return { path: relTo(root, file), bytes: Buffer.byteLength(body), sha256: sha(body) };
  }).filter(row => !GENERATED.test(row.path)).sort((a, b) => a.path.localeCompare(b.path));
}

export function compareManifests(before, after) {
  const oldMap = new Map(before.map(row => [row.path, row]));
  const newMap = new Map(after.map(row => [row.path, row]));
  const added = [...newMap.keys()].filter(k => !oldMap.has(k)).sort();
  const removed = [...oldMap.keys()].filter(k => !newMap.has(k)).sort();
  const changed = [...newMap.keys()].filter(k => oldMap.has(k) && (oldMap.get(k).sha256 !== newMap.get(k).sha256 || oldMap.get(k).bytes !== newMap.get(k).bytes)).sort();
  const unchanged = [...newMap.keys()].filter(k => oldMap.has(k) && !changed.includes(k)).sort();
  return { added, removed, changed, unchanged };
}

export function validateBaseline(packet) {
  const errors = [];
  if (!['normies.serviceBaselineLock.v1', 'normies.serviceBaselineVerification.v1'].includes(packet?.schema)) errors.push('bad schema');
  if (!['LOCKED', 'DRIFT'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.files)) errors.push('files required');
  for (const row of packet?.files || []) {
    if (!row.path || !/^\d+$/.test(String(row.bytes)) || !/^[a-f0-9]{64}$/.test(row.sha256)) errors.push(`bad file row ${row.path}`);
  }
  if (packet?.schema === 'normies.serviceBaselineVerification.v1' && !packet.comparison) errors.push('comparison required');
  return errors;
}

export function buildBaseline({ root, files, selector = 'service', now = new Date() }) {
  const packet = {
    schema: 'normies.serviceBaselineLock.v1',
    generatedAt: now.toISOString(),
    selector,
    root: path.resolve(root),
    status: 'LOCKED',
    summary: { files: files.length, bytes: files.reduce((sum, row) => sum + row.bytes, 0) },
    files,
    localOnly: true,
    boundary: 'Local evidence hashing only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
  };
  const errors = validateBaseline(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

function buildVerification({ root, baseline, selector = baseline.selector, now = new Date() }) {
  const files = collectManifest(root);
  const comparison = compareManifests(baseline.files || [], files);
  const drift = comparison.added.length + comparison.removed.length + comparison.changed.length > 0;
  const packet = {
    schema: 'normies.serviceBaselineVerification.v1',
    generatedAt: now.toISOString(),
    selector,
    root: path.resolve(root),
    baselineGeneratedAt: baseline.generatedAt,
    status: drift ? 'DRIFT' : 'LOCKED',
    summary: { files: files.length, added: comparison.added.length, removed: comparison.removed.length, changed: comparison.changed.length, unchanged: comparison.unchanged.length },
    files,
    comparison,
    localOnly: true,
    boundary: 'Local evidence comparison only. Drift is a review signal, not live authority.',
  };
  const errors = validateBaseline(packet); if (errors.length) throw new Error(errors.join('; '));
  return packet;
}

function writeLock(packet, out) {
  const dir = path.join(out, packet.selector); fs.mkdirSync(dir, { recursive: true });
  const mainName = packet.schema === 'normies.serviceBaselineVerification.v1' ? 'baseline-verification.json' : 'baseline-lock.json';
  fs.writeFileSync(path.join(dir, mainName), JSON.stringify(packet, null, 2) + '\n');
  const verifierBody = packet.schema === 'normies.serviceBaselineVerification.v1'
    ? '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("baseline-verification.json","utf8")); if(p.schema!=="normies.serviceBaselineVerification.v1"||!p.comparison) process.exit(1); console.log("PASS",p.status,p.summary.files,"files checked")\'\n'
    : '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("baseline-lock.json","utf8")); if(p.schema!=="normies.serviceBaselineLock.v1"||p.status!=="LOCKED"||!p.files.length) process.exit(1); console.log("PASS",p.summary.files,"files locked")\'\n';
  fs.writeFileSync(path.join(dir, 'verify-baseline.sh'), verifierBody, { mode: 0o755 });
  return dir;
}

function usage() { console.log('Usage: node src/agent-tools/service-baseline-lock.mjs --root <DIR> [--selector NAME] [--out DIR] [--verify BASELINE] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      if (!fs.existsSync(opts.root) || !fs.statSync(opts.root).isDirectory()) throw new Error(`root directory not found: ${opts.root}`);
      const packet = opts.verify ? buildVerification({ root: opts.root, baseline: JSON.parse(fs.readFileSync(opts.verify, 'utf8')), selector: opts.selector }) : buildBaseline({ root: opts.root, files: collectManifest(opts.root), selector: opts.selector });
      const dir = writeLock(packet, opts.out);
      packet.outputDir = path.relative(ROOT, dir).replaceAll(path.sep, '/');
      fs.writeFileSync(path.join(dir, opts.verify ? 'baseline-verification.json' : 'baseline-lock.json'), JSON.stringify(packet, null, 2) + '\n');
      console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_BASELINE_${opts.verify ? 'VERIFY' : 'LOCK'} ${packet.status} files=${packet.summary.files} added=${packet.summary.added ?? 0} removed=${packet.summary.removed ?? 0} changed=${packet.summary.changed ?? 0} output=${packet.outputDir}`);
      if (opts.verify && packet.status === 'DRIFT') process.exitCode = 2;
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; }
}

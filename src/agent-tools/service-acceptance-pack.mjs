#!/usr/bin/env node
/**
 * Package local service acceptance evidence for a recipient.
 *
 * This is an offline handoff surface: it combines the latest acceptance review,
 * client kit, and optional verification pack into one recipient-ready packet
 * with explicit checks, safe reruns, and a verifier. It never grants live
 * wallet, signer, payment, deployment, posting, or broadcast authority.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-acceptance-packs');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const exists = file => fs.existsSync(file);
const read = file => fs.readFileSync(file, 'utf8');
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = value => { if (!/^\d+$/.test(String(value)) || Number(value) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(value)); };

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, acceptance: null, client: null, verification: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--token') opts.token = token(value(argv, ++i, arg));
    else if (arg === '--tokens') opts.tokens = value(argv, ++i, arg).split(',').map(item => token(item.trim()));
    else if (arg === '--acceptance') opts.acceptance = path.resolve(value(argv, ++i, arg));
    else if (arg === '--client') opts.client = path.resolve(value(argv, ++i, arg));
    else if (arg === '--verification') opts.verification = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.token) === Boolean(opts.tokens)) throw new Error('Choose exactly one selector: --token or --tokens');
  return opts;
}

function newest(root, tokenId, filename) {
  if (!exists(root)) return null;
  const dirs = fs.readdirSync(root).filter(name => name.includes(`token-${tokenId}`) || name.split(/[^0-9]+/).includes(tokenId)).sort().reverse();
  for (const dir of dirs) { const candidate = path.join(root, dir, filename); if (exists(candidate)) return candidate; }
  return null;
}

function discover(tokenId, kind, explicit) {
  if (explicit) return explicit;
  const roots = {
    acceptance: path.join(DATA, 'service-acceptance-reviews'),
    client: path.join(DATA, 'service-client-kits'),
    verification: path.join(DATA, 'service-verification-packs'),
  };
  const files = { acceptance: 'acceptance-review.json', client: 'client-kit.json', verification: 'verification-pack.json' };
  return newest(roots[kind], tokenId, files[kind]);
}

function parsePacket(file, kind) {
  if (!file) return null;
  if (!exists(file)) throw new Error(`${kind} packet not found: ${file}`);
  let packet;
  try { packet = JSON.parse(read(file)); } catch (error) { throw new Error(`invalid ${kind} JSON: ${error.message}`); }
  return { kind, file, packet, sha256: sha256(read(file)) };
}

function packetStatus(packet) {
  const raw = JSON.stringify(packet?.packet || {}).toUpperCase();
  if (/\b(BLOCK|REFUSE|HOLD)\b/.test(raw)) return 'BLOCK';
  if (/\b(REVIEW|REPAIR|ESCALATE)\b/.test(raw)) return 'REVIEW';
  return 'READY';
}

export function buildAcceptancePack({ tokenId, acceptance, client, verification = null, now = new Date() }) {
  const sources = [acceptance, client, verification].filter(Boolean);
  const rows = sources.map(source => ({
    kind: source.kind,
    source: rel(source.file),
    sha256: source.sha256,
    status: packetStatus(source),
    schema: source.packet.schema || null,
    generatedAt: source.packet.generatedAt || null,
  }));
  const decision = rows.some(row => row.status === 'BLOCK') ? 'BLOCK' : rows.some(row => row.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const checks = [
    { id: 'acceptance-review', status: packetStatus(acceptance), detail: 'Recipient acceptance criteria and reviewer questions are present.' },
    { id: 'client-contract', status: packetStatus(client), detail: 'Request, endpoint, and receipt fields are available for local inspection.' },
    ...(verification ? [{ id: 'verification-pack', status: packetStatus(verification), detail: 'Consumer-facing packet verification evidence is attached.' }] : [{ id: 'verification-pack', status: 'MISSING', detail: 'No verification pack was found; review before acceptance.' }]),
  ];
  const safeCommands = [
    `node src/agent-tools/service-acceptance-review.mjs --token ${tokenId}`,
    `node src/agent-tools/service-client-kit.mjs --token ${tokenId} --goal service`,
    ...(verification ? [`node src/agent-tools/service-verification-runner.mjs --root ${path.dirname(verification.file)}`] : []),
  ];
  const pack = {
    schema: 'normies.serviceAcceptancePack.v1',
    generatedAt: now.toISOString(),
    tokenId: String(tokenId),
    decision,
    checks,
    sources: rows,
    safeCommands,
    boundary: 'Offline recipient acceptance context only. This packet is not wallet, signer, facilitator, custody, spend authority, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateAcceptancePack(pack);
  if (errors.length) throw new Error(errors.join('; '));
  return pack;
}

export function validateAcceptancePack(pack) {
  const errors = [];
  if (pack?.schema !== 'normies.serviceAcceptancePack.v1') errors.push('schema mismatch');
  if (!pack?.localOnly) errors.push('localOnly boundary required');
  if (!/^\d+$/.test(String(pack?.tokenId))) errors.push('tokenId required');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(pack?.decision)) errors.push('invalid decision');
  if (!Array.isArray(pack?.checks) || !Array.isArray(pack?.sources) || !Array.isArray(pack?.safeCommands)) errors.push('packet arrays required');
  for (const source of pack?.sources || []) {
    if (!/^([a-z0-9._-]+\/)*[a-z0-9._-]+\.json$/i.test(source.source)) errors.push(`invalid source path ${source.source}`);
    if (!/^[a-f0-9]{64}$/.test(source.sha256 || '')) errors.push(`missing source hash ${source.kind}`);
  }
  for (const command of pack?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  if (!/not .*authority/i.test(pack?.boundary || '')) errors.push('negative authority boundary required');
  return errors;
}

function markdown(pack) {
  return [
    '# Normies service acceptance pack', '',
    `Decision: **${pack.decision}**`, `Token: #${pack.tokenId}`, `Generated: ${pack.generatedAt}`, '',
    pack.boundary, '', '## Evidence sources', '',
    '| Kind | Status | Schema | Source | SHA-256 |', '|---|---|---|---|---|',
    ...pack.sources.map(row => `| ${row.kind} | ${row.status} | ${row.schema || 'unknown'} | ${row.source} | ${row.sha256} |`), '',
    '## Acceptance checks', '', ...pack.checks.map(check => `- **${check.id}**: ${check.status} - ${check.detail}`), '',
    '## Safe local reruns', '', ...pack.safeCommands.map(command => `- \`${command}\``), '',
    'Recipient rule: inspect the source hashes and packet statuses before accepting. This bundle grants no live action authority.', '',
  ].join('\n');
}

function html(pack) {
  return `<!doctype html><meta charset="utf-8"><title>Normies service acceptance pack</title><style>body{font:15px system-ui;max-width:1200px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.BLOCK{color:#f88}.REVIEW{color:#fc6}.READY{color:#8f8}code{color:#9cf}</style><h1>Normies service acceptance pack</h1><p>Decision: <b class="${esc(pack.decision)}">${esc(pack.decision)}</b> | Token #${esc(pack.tokenId)}</p><p>${esc(pack.boundary)}</p><table><tr><th>Kind</th><th>Status</th><th>Schema</th><th>Source</th><th>SHA-256</th></tr>${pack.sources.map(row => `<tr><td>${esc(row.kind)}</td><td class="${esc(row.status)}">${esc(row.status)}</td><td>${esc(row.schema || 'unknown')}</td><td>${esc(row.source)}</td><td><code>${esc(row.sha256)}</code></td></tr>`).join('')}</table><h2>Checks</h2><ul>${pack.checks.map(check => `<li><b>${esc(check.id)}</b>: ${esc(check.status)} - ${esc(check.detail)}</li>`).join('')}</ul><h2>Safe reruns</h2><ul>${pack.safeCommands.map(command => `<li><code>${esc(command)}</code></li>`).join('')}</ul>`;
}

function csvText(pack) {
  const rows = [['kind', 'status', 'schema', 'source', 'sha256'], ...pack.sources.map(row => [row.kind, row.status, row.schema, row.source, row.sha256])];
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}

export function writeAcceptancePack(pack, sources, out) {
  const dir = path.join(out, `token-${pack.tokenId}-${pack.generatedAt.replaceAll(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const source of sources) fs.copyFileSync(source.file, path.join(dir, `${source.kind}.json`));
  fs.writeFileSync(path.join(dir, 'acceptance-pack.json'), JSON.stringify({ ...pack, outputDir: rel(dir) }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'README.md'), markdown(pack));
  fs.writeFileSync(path.join(dir, 'acceptance-matrix.csv'), csvText(pack));
  fs.writeFileSync(path.join(dir, 'index.html'), html(pack));
  const verifier = `#!/bin/sh
set -eu
cd "$(dirname "$0")"
node --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("acceptance-pack.json","utf8")); const ok=p.schema==="normies.serviceAcceptancePack.v1"&&p.localOnly&&["READY","REVIEW","BLOCK"].includes(p.decision)&&p.sources.every(s=>/^[a-f0-9]{64}$/.test(s.sha256)); if(!ok) process.exit(1); console.log("PASS service acceptance pack",p.decision,"sources="+p.sources.length);'
`;
  fs.writeFileSync(path.join(dir, 'verify-acceptance-pack.sh'), verifier, { mode: 0o755 });
  return rel(dir);
}

function usage() { console.log('Usage: node src/agent-tools/service-acceptance-pack.mjs --token ID [--acceptance FILE] [--client FILE] [--verification FILE] [--out DIR] [--json]'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) usage();
    else {
      const ids = opts.token ? [opts.token] : opts.tokens;
      if (ids.length !== 1) throw new Error('Use one token per acceptance pack; use --tokens only for future batch selection');
      const id = ids[0];
      const acceptance = parsePacket(discover(id, 'acceptance', opts.acceptance), 'acceptance');
      const client = parsePacket(discover(id, 'client', opts.client), 'client');
      const verification = parsePacket(discover(id, 'verification', opts.verification), 'verification');
      if (!acceptance || !client) throw new Error('acceptance and client packets are required');
      const pack = buildAcceptancePack({ tokenId: id, acceptance, client, verification });
      pack.outputDir = writeAcceptancePack(pack, [acceptance, client, ...(verification ? [verification] : [])], opts.out);
      console.log(opts.json ? JSON.stringify(pack, null, 2) : `SERVICE_ACCEPTANCE_PACK ${pack.decision} sources=${pack.sources.length} output=${pack.outputDir}`);
    }
  } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); }
}

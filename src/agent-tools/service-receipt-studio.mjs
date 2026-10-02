#!/usr/bin/env node
/**
 * service-receipt-studio.mjs - Offline receipt schema studio for Normie services.
 *
 * Turns local service playbooks, testbenches, proof packs, and launch gates into
 * a deploy-beforehand receipt contract: JSON schema, sample READY/REVIEW/BLOCK
 * receipts, HTTP-header suggestions, verifier script, Markdown, CSV, and HTML.
 * No network, no signing, no broadcasts, no posts.
 *
 * Usage:
 *   node src/agent-tools/service-receipt-studio.mjs --token 7593 --goal service
 *   node src/agent-tools/service-receipt-studio.mjs --tokens 7593,294 --recipient builder --json
 *   node src/agent-tools/service-receipt-studio.mjs --recent 3 --goal handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-receipt-studios');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'activation', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);

const SOURCE_SPECS = [
  { kind: 'service-playbook', dir: 'service-playbooks', command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: 'service-testbench', dir: 'service-testbenches', command: t => `node src/agent-tools/service-testbench.mjs --token ${t} --goal service` },
  { kind: 'proof-pack', dir: 'proof-packs', command: t => `node src/agent-tools/proof-pack.mjs --token ${t} --goal service` },
  { kind: 'launch-gate', dir: 'launch-gates', command: t => `node src/agent-tools/launch-gate.mjs --token ${t} --goal service` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', command: t => `node src/agent-tools/public-surface-review.mjs --token ${t}` },
  { kind: 'recipient-proof-route', dir: 'recipient-proof-routes', command: t => `node src/agent-tools/recipient-proof-route.mjs --token ${t} --goal service` },
];

const REQUIRED_FIELDS = ['tokenId', 'normieName', 'serviceId', 'requestId', 'decision', 'evidence', 'safeBoundary', 'generatedAt', 'artifactHashes'];
const DECISIONS = ['READY', 'REVIEW', 'BLOCK'];
const UNSAFE_TEXT_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|seed phrase|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|buy now|sell now)/i;
const UNSAFE_CMD_RE = /(?:--send\b|--live\b|cast\s+send|forge\s+script\b.*--broadcast|PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|claim now|swap now|bond .* now|post now|tweet now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'service', recipient: 'builder', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}

function usage() {
  console.log(`Usage:\n  node src/agent-tools/service-receipt-studio.mjs --token <tokenId> [--goal service|handoff|activation|public-profile|conversation|portfolio|any] [--recipient builder|operator|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-receipt-studio.mjs --tokens <id,id,...>\n  node src/agent-tools/service-receipt-studio.mjs --recent <N>\n\nWrites an offline service receipt studio: receipt-studio.md/json/csv/html, receipt-schema.json, sample-receipts.json, and verify-receipts.sh. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 300000) { try { const st = fs.statSync(file); if (st.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'service-receipt-studio'; }
function isoDate(d) { return d.toISOString().slice(0, 10); }

function latestJson(dir) {
  const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? readJson(path.join(dir, file), null) : null;
}

function latestCensusRows() {
  const snap = latestJson(CENSUS_DIR);
  const rows = snap?.agents || snap?.tokens || snap?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` };
}
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown') }; }

function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of safeList(cur)) {
      const full = path.join(cur, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) stack.push(full);
      else if (st.isFile()) out.push(full);
    }
  }
  return out.sort();
}

function artifactNameMatchesToken(name, tokenId) {
  return name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(String(tokenId))) || name.includes('recent-');
}

export function findReceiptSources({ tokenId, dataDir = DATA_DIR }) {
  return SOURCE_SPECS.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const match = safeList(base).filter(name => artifactNameMatchesToken(name, tokenId)).sort().at(-1);
    const dir = match ? path.join(base, match) : null;
    return { ...spec, status: dir ? 'PRESENT' : 'MISSING', dir };
  });
}

function sourceFiles(dir) {
  if (!dir) return [];
  return walkFiles(dir).filter(file => ['.md', '.json', '.csv', '.txt', '.html'].includes(path.extname(file).toLowerCase()) && fs.statSync(file).size <= 300000);
}

function sourceDigest(src) {
  const files = sourceFiles(src.dir).slice(0, 16);
  const text = files.map(f => readText(f, 80000)).join('\n');
  return { kind: src.kind, status: src.status, dir: src.dir, files: files.map(f => ({ path: path.relative(ROOT, f).replaceAll(path.sep, '/'), sha256: hashFile(f), bytes: fs.statSync(f).size })), unsafe: hasUnsafeActionText(text), textHash: sha(text) };
}

function hasUnsafeActionText(text) {
  return String(text || '').split(/\r?\n/).some(line => {
    if (!UNSAFE_TEXT_RE.test(line)) return false;
    if (/\b(no|not|never|without|blocked|blocks|block|refuse|refuses|forbidden|boundary|hard-stop|safe boundary|does not|must not|outside the tool|outside this tool)\b/i.test(line)) return false;
    return true;
  });
}

function safeCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd || UNSAFE_CMD_RE.test(cmd)) return null;
  if (!/^node src\/agent-tools\/[a-z0-9-]+\.mjs\b/.test(cmd)) return null;
  return cmd;
}

function inferServiceId(agent, digests, goal) {
  const joined = digests.flatMap(d => d.files || []).map(f => f.path).join(' ');
  if (/service-testbench/i.test(joined)) return `normie-${agent.tokenId}-${goal}-receipt`;
  return `${slug(agent.name)}-${agent.tokenId}-${goal}`.slice(0, 80);
}

export function buildReceiptContract({ agent, sources, goal = 'service', recipient = 'builder' }) {
  const digests = sources.map(sourceDigest);
  const present = digests.filter(d => d.status === 'PRESENT');
  const missing = digests.filter(d => d.status === 'MISSING').map(d => d.kind);
  const unsafe = digests.filter(d => d.unsafe).map(d => d.kind);
  const artifactHashes = present.flatMap(d => d.files.slice(0, 4).map(f => ({ kind: d.kind, path: f.path, sha256: f.sha256, bytes: f.bytes })));
  const status = unsafe.length ? 'BLOCK' : present.length >= 2 ? 'READY' : 'REVIEW';
  const serviceId = inferServiceId(agent, digests, goal);
  const headers = {
    'x-normie-token': agent.tokenId,
    'x-normie-service-id': serviceId,
    'x-normie-decision': status,
    'x-normie-receipt-hash': '<sha256-of-response-body>',
    'x-normie-safe-boundary': 'local-only-no-signing-no-broadcast',
  };
  const samples = DECISIONS.map(decision => ({
    tokenId: agent.tokenId,
    normieName: agent.name,
    serviceId,
    requestId: `${agent.tokenId}-${decision.toLowerCase()}-sample`,
    decision,
    evidence: decision === 'READY' ? artifactHashes.slice(0, 3) : [],
    missingEvidence: decision === 'REVIEW' ? missing.slice(0, 3) : [],
    blockedReason: decision === 'BLOCK' ? (unsafe[0] || 'live-action-request') : null,
    safeBoundary: 'No signing, funding, bonding, posting, deployment, transfer, claim, swap, or broadcast.',
    generatedAt: '2026-01-01T00:00:00.000Z',
    artifactHashes: artifactHashes.slice(0, 6),
  }));
  const commands = sources.filter(s => s.status === 'MISSING').map(s => safeCommand(s.command(agent.tokenId))).filter(Boolean).slice(0, 8);
  const findings = [
    ...missing.map(kind => ({ severity: 'review', id: `missing-${kind}`, message: `Generate ${kind} before claiming a complete service receipt.` })),
    ...unsafe.map(kind => ({ severity: 'block', id: `unsafe-${kind}`, message: `${kind} contains live-action-shaped text and must be repaired before handoff.` })),
  ];
  return { agent, goal, recipient, status, serviceId, headers, sources: digests, requiredFields: REQUIRED_FIELDS, artifactHashes, samples, commands, findings };
}

export function buildReceiptSchema() {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Normies service receipt',
    type: 'object',
    required: REQUIRED_FIELDS,
    additionalProperties: true,
    properties: {
      tokenId: { type: 'string', pattern: '^[0-9]{1,4}$' },
      normieName: { type: 'string', minLength: 1 },
      serviceId: { type: 'string', minLength: 3 },
      requestId: { type: 'string', minLength: 3 },
      decision: { type: 'string', enum: DECISIONS },
      evidence: { type: 'array', items: { type: 'object' } },
      missingEvidence: { type: 'array', items: { type: 'string' } },
      blockedReason: { type: ['string', 'null'] },
      safeBoundary: { type: 'string', minLength: 10 },
      generatedAt: { type: 'string' },
      artifactHashes: { type: 'array', items: { type: 'object', required: ['path', 'sha256'], properties: { kind: { type: 'string' }, path: { type: 'string' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' }, bytes: { type: 'number' } } } },
    },
  };
}

export function validateReceipt(receipt) {
  const missing = REQUIRED_FIELDS.filter(f => !(f in receipt));
  const badDecision = !DECISIONS.includes(receipt.decision);
  const badToken = !/^\d{1,4}$/.test(String(receipt.tokenId || ''));
  const badHashes = (receipt.artifactHashes || []).some(h => !/^[a-f0-9]{64}$/.test(String(h.sha256 || '')));
  return { ok: missing.length === 0 && !badDecision && !badToken && !badHashes, missing, badDecision, badToken, badHashes };
}

export function buildServiceReceiptStudio({ agents, selector, goal = 'service', recipient = 'builder', outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date(), writeFile = write }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-service-receipts`);
  const contracts = agents.map(agent => buildReceiptContract({ agent, sources: findReceiptSources({ tokenId: agent.tokenId, dataDir }), goal, recipient }));
  const schema = buildReceiptSchema();
  const samples = contracts.flatMap(c => c.samples);
  const commands = [...new Set(contracts.flatMap(c => c.commands))];
  const summary = { agents: agents.length, contracts: contracts.length, ready: contracts.filter(c => c.status === 'READY').length, review: contracts.filter(c => c.status === 'REVIEW').length, blocks: contracts.filter(c => c.status === 'BLOCK').length, samples: samples.length, commands: commands.length };
  const packet = { kind: 'service-receipt-studio', generatedAt: now.toISOString(), selector, goal, recipient, summary, schema, contracts, samples, commands };
  const outputs = { markdown: path.join(dir, 'receipt-studio.md'), json: path.join(dir, 'receipt-studio.json'), csv: path.join(dir, 'receipt-studio.csv'), html: path.join(dir, 'index.html'), schema: path.join(dir, 'receipt-schema.json'), samples: path.join(dir, 'sample-receipts.json'), verifier: path.join(dir, 'verify-receipts.sh') };
  const json = JSON.stringify(packet, null, 2) + '\n';
  const markdown = renderMarkdown(packet);
  const verifier = renderVerifier(packet);
  writeFile(outputs.markdown, markdown);
  writeFile(outputs.json, json);
  writeFile(outputs.csv, renderCsv(packet));
  writeFile(outputs.html, renderHtml(packet));
  writeFile(outputs.schema, JSON.stringify(schema, null, 2) + '\n');
  writeFile(outputs.samples, JSON.stringify(samples, null, 2) + '\n');
  writeFile(outputs.verifier, verifier, 0o755);
  packet.outputs = outputs;
  packet.sha256 = { json: sha(json), markdown: sha(markdown), schema: sha(JSON.stringify(schema)), samples: sha(JSON.stringify(samples)), verifier: sha(verifier) };
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Normies service receipt studio', '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Summary: ${packet.summary.contracts} receipt contracts across ${packet.summary.agents} agents, READY ${packet.summary.ready}, REVIEW ${packet.summary.review}, BLOCK ${packet.summary.blocks}`, '', '## Safe boundary', '', 'This studio is local-only. It defines receipt shapes, headers, sample decisions, and verifier scripts. It does not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast.', '', '## Required receipt fields', '', packet.schema.required.map(f => `- ${f}`).join('\n'), '', '## Contracts', ''];
  for (const c of packet.contracts) {
    lines.push(`### ${c.agent.name} #${c.agent.tokenId}: ${c.status}`, '', `Service id: ${c.serviceId}`, `Artifact hashes: ${c.artifactHashes.length}`, `Findings: ${c.findings.length ? c.findings.map(f => f.id).join(', ') : 'none'}`, '', 'Headers:', '');
    for (const [k, v] of Object.entries(c.headers)) lines.push(`- ${k}: ${v}`);
    lines.push('', 'Repair commands:', '', ...(c.commands.length ? c.commands.map(cmd => `    ${cmd}`) : ['    none']), '');
  }
  return lines.join('\n');
}

function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'serviceId', 'status', 'artifactHashes', 'findings', 'commands']];
  for (const c of packet.contracts) rows.push([c.agent.tokenId, c.agent.name, c.serviceId, c.status, c.artifactHashes.length, c.findings.map(f => f.id).join(';'), c.commands.join('; ')]);
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service receipt studio</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e4dc;margin:2rem;line-height:1.45}.contract{border:1px solid #3a3731;padding:1rem;margin:1rem 0;background:#181612}.READY{border-left:4px solid #6f9f72}.REVIEW{border-left:4px solid #c7a85a}.BLOCK{border-left:4px solid #b45d5d}code{color:#d9c28f;white-space:pre-wrap}</style></head><body><h1>Normies service receipt studio</h1><p>${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)} | ${esc(packet.recipient)}</p><p>${packet.summary.contracts} contracts, READY ${packet.summary.ready}, REVIEW ${packet.summary.review}, BLOCK ${packet.summary.blocks}</p>${packet.contracts.map(c => `<section class="contract ${esc(c.status)}"><h2>${esc(c.agent.name)} #${esc(c.agent.tokenId)}: ${esc(c.status)}</h2><p>Service id: <code>${esc(c.serviceId)}</code></p><p>Hashes: ${c.artifactHashes.length}. Findings: ${esc(c.findings.map(f => f.id).join(', ') || 'none')}</p><pre>${esc(JSON.stringify(c.headers, null, 2))}</pre></section>`).join('')}</body></html>\n`;
}

function renderVerifier(packet) {
  const samples = packet.samples.map(s => ({ tokenId: s.tokenId, decision: s.decision, serviceId: s.serviceId, ok: validateReceipt(s).ok }));
  const payload = JSON.stringify({ samples, required: REQUIRED_FIELDS });
  return `#!/usr/bin/env bash\nset -euo pipefail\nnode -e 'const payload = JSON.parse(process.argv[1]); let failures = 0; for (const sample of payload.samples) { if (!sample.ok) { console.error("invalid sample receipt", sample.tokenId, sample.decision); failures++; } } if (failures) process.exit(1); console.log("service receipt studio verified: " + payload.samples.length + " samples, required fields " + payload.required.length);' ${JSON.stringify(payload)}\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { usage(); return 0; }
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const agents = selected.rows.map(normalizeAgent);
  const packet = buildServiceReceiptStudio({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify({ output: packet.outputs.json, schema: packet.outputs.schema, samples: packet.outputs.samples, summary: packet.summary, sha256: packet.sha256 }, null, 2));
  else console.log(`Wrote service receipt studio: ${packet.outputs.markdown}\nSummary: ${packet.summary.contracts} contracts across ${packet.summary.agents} agents, READY ${packet.summary.ready}, REVIEW ${packet.summary.review}, BLOCK ${packet.summary.blocks}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(`ERROR: ${err.message}`); process.exit(1); });
}

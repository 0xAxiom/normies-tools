#!/usr/bin/env node
/**
 * service-client-kit.mjs - Offline client kit generator for Normie services.
 *
 * Turns local service receipt studios, testbenches, and service playbooks into a
 * rerunnable client bundle: client.mjs, request examples, receipt fixtures,
 * endpoint map, README, HTML, JSON, and a safe command packet. No network calls,
 * no signing, no broadcasts, no posts.
 *
 * Usage:
 *   node src/agent-tools/service-client-kit.mjs --token 7593 --goal service
 *   node src/agent-tools/service-client-kit.mjs --tokens 7593,294 --recipient builder --json
 *   node src/agent-tools/service-client-kit.mjs --recent 3 --goal handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-client-kits');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'activation', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);
const REQUIRED_RECEIPT_FIELDS = ['tokenId', 'normieName', 'serviceId', 'requestId', 'decision', 'evidence', 'safeBoundary', 'generatedAt', 'artifactHashes'];
const DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);
const LIVE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|buy now|sell now)/i;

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
  console.log(`Usage:\n  node src/agent-tools/service-client-kit.mjs --token <tokenId> [--goal service|handoff|activation|public-profile|conversation|portfolio|any] [--recipient builder|operator|owner|agent|collector|recipient|any] [--out <dir>] [--json]\n  node src/agent-tools/service-client-kit.mjs --tokens <id,id,...>\n  node src/agent-tools/service-client-kit.mjs --recent <N>\n\nWrites an offline service client kit: README.md, client-kit.json, client.mjs, request-examples.json, receipt-fixtures.json, endpoint-map.csv, index.html, and safe-client-commands.sh. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'service-client-kit'; }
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

function findLatestDir(baseDir, tokenId) {
  const token = String(tokenId);
  const match = safeList(baseDir).filter(name => name.includes(`token-${token}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(token)) || name.includes('recent-')).sort().at(-1);
  return match ? path.join(baseDir, match) : null;
}

function readMaybeJson(file) { return readJson(file, null); }
function relativeMaybe(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function scanDirFiles(dir) {
  if (!dir) return [];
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

export function validateReceipt(receipt) {
  const missing = REQUIRED_RECEIPT_FIELDS.filter(field => !(field in (receipt || {})));
  const errors = [];
  if (missing.length) errors.push(`missing fields: ${missing.join(', ')}`);
  if (!DECISIONS.has(String(receipt?.decision || ''))) errors.push('decision must be READY, REVIEW, or BLOCK');
  if (!Array.isArray(receipt?.artifactHashes)) errors.push('artifactHashes must be an array');
  if (!Array.isArray(receipt?.evidence)) errors.push('evidence must be an array');
  if (receipt?.tokenId !== undefined && !/^\d{1,4}$/.test(String(receipt.tokenId))) errors.push('tokenId must be a 0-9999 string or number');
  return { ok: errors.length === 0, errors };
}

export function buildRequestEnvelope({ agent, goal = 'service', recipient = 'builder', serviceId = null, intent = 'preview' }) {
  const safeIntent = String(intent || 'preview').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48) || 'preview';
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    serviceId: serviceId || `${slug(agent.name)}-${agent.tokenId}-${goal}`.slice(0, 80),
    requestId: `local-${agent.tokenId}-${safeIntent}`,
    intent: safeIntent,
    recipient,
    goal,
    clientBoundary: 'offline-client-preview-no-network-no-signing-no-broadcast',
    requestedFields: REQUIRED_RECEIPT_FIELDS,
  };
}

export function loadClientEvidence({ tokenId, dataDir = DATA_DIR }) {
  const receiptStudioDir = findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId);
  const testbenchDir = findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId);
  const playbookDir = findLatestDir(path.join(dataDir, 'service-playbooks'), tokenId);
  const receiptStudio = receiptStudioDir ? readMaybeJson(path.join(receiptStudioDir, 'receipt-studio.json')) : null;
  const samples = receiptStudioDir ? readMaybeJson(path.join(receiptStudioDir, 'sample-receipts.json')) : null;
  const schema = receiptStudioDir ? readMaybeJson(path.join(receiptStudioDir, 'receipt-schema.json')) : null;
  const testbench = testbenchDir ? readMaybeJson(path.join(testbenchDir, 'testbench.json')) : null;
  const playbook = playbookDir ? readMaybeJson(path.join(playbookDir, 'service-playbook.json')) : null;
  const files = [receiptStudioDir, testbenchDir, playbookDir].flatMap(dir => scanDirFiles(dir).filter(f => ['.md', '.json', '.csv', '.html', '.txt'].includes(path.extname(f).toLowerCase())).slice(0, 12));
  return {
    receiptStudioDir,
    testbenchDir,
    playbookDir,
    receiptStudio,
    samples,
    schema,
    testbench,
    playbook,
    files: files.map(file => ({ path: relativeMaybe(file), sha256: hashFile(file), bytes: fs.statSync(file).size })),
  };
}

function statusFromEvidence(evidence) {
  if (Array.isArray(evidence.samples)) {
    const invalid = evidence.samples.filter(r => !validateReceipt(r).ok);
    if (invalid.length) return 'REVIEW';
  }
  if (evidence.receiptStudioDir && evidence.testbenchDir) return 'READY';
  if (evidence.receiptStudioDir || evidence.testbenchDir || evidence.playbookDir) return 'REVIEW';
  return 'BLOCK';
}

function hasLiveActionText(packet) {
  return JSON.stringify(packet).split(/\r?\n/).some(line => LIVE_ACTION_RE.test(line) && !/\b(no|not|never|without|blocked|blocks|forbidden|boundary|safe|offline|local-only)\b/i.test(line));
}

export function buildClientKit({ agents, selector, goal = 'service', recipient = 'builder', dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const builtAt = now.toISOString();
  const kitSlug = `${isoDate(now)}-${selector}-${goal}-${recipient}-service-client-kit`;
  const dir = path.join(outDir, kitSlug);
  const entries = agents.map(agent => {
    const evidence = loadClientEvidence({ tokenId: agent.tokenId, dataDir });
    const request = buildRequestEnvelope({ agent, goal, recipient, serviceId: evidence.receiptStudio?.contracts?.[0]?.serviceId || evidence.receiptStudio?.contracts?.[0]?.service_id || null });
    const receiptFixtures = Array.isArray(evidence.samples) && evidence.samples.length ? evidence.samples : [
      {
        tokenId: agent.tokenId,
        normieName: agent.name,
        serviceId: request.serviceId,
        requestId: request.requestId,
        decision: statusFromEvidence(evidence),
        evidence: evidence.files.slice(0, 3),
        safeBoundary: 'No network calls, signing, funding, bonding, posting, deployment, transfer, claim, swap, or broadcast.',
        generatedAt: builtAt,
        artifactHashes: evidence.files.slice(0, 6),
      },
    ];
    const validation = receiptFixtures.map((receipt, index) => ({ index, ...validateReceipt(receipt) }));
    let status = validation.some(v => !v.ok) ? 'REVIEW' : statusFromEvidence(evidence);
    const entry = { agent, request, status, evidenceFiles: evidence.files, sources: {
      receiptStudio: relativeMaybe(evidence.receiptStudioDir),
      serviceTestbench: relativeMaybe(evidence.testbenchDir),
      servicePlaybook: relativeMaybe(evidence.playbookDir),
    }, receiptFixtures, validation };
    if (hasLiveActionText(entry)) status = 'BLOCK';
    entry.status = status;
    entry.findings = buildFindings(entry);
    return entry;
  });
  const summary = {
    selector,
    goal,
    recipient,
    builtAt,
    agents: entries.length,
    ready: entries.filter(e => e.status === 'READY').length,
    review: entries.filter(e => e.status === 'REVIEW').length,
    block: entries.filter(e => e.status === 'BLOCK').length,
  };
  const packet = { kind: 'normies-service-client-kit', summary, entries, outputs: {} };
  packet.outputs = writeKit(dir, packet);
  return packet;
}

function buildFindings(entry) {
  const findings = [];
  if (!entry.sources.receiptStudio) findings.push({ severity: 'review', id: 'missing-receipt-studio', message: 'Generate a service receipt studio before treating this client kit as deploy-ready.' });
  if (!entry.sources.serviceTestbench) findings.push({ severity: 'review', id: 'missing-service-testbench', message: 'Generate a service testbench so client fixtures have expected endpoint cases.' });
  for (const v of entry.validation) {
    if (!v.ok) findings.push({ severity: 'review', id: `invalid-fixture-${v.index}`, message: v.errors.join('; ') });
  }
  if (hasLiveActionText(entry)) findings.push({ severity: 'block', id: 'live-action-shaped-text', message: 'A source or fixture contains live-action-shaped text. Keep the kit local-only before sharing.' });
  return findings;
}

function writeKit(dir, packet) {
  const clientSource = renderClientMjs(packet);
  const requestExamples = packet.entries.map(e => e.request);
  const receiptFixtures = packet.entries.flatMap(e => e.receiptFixtures.map(r => ({ ...r, sourceTokenId: e.agent.tokenId })));
  const outputs = {
    readme: path.join(dir, 'README.md'),
    json: path.join(dir, 'client-kit.json'),
    client: path.join(dir, 'client.mjs'),
    requests: path.join(dir, 'request-examples.json'),
    receipts: path.join(dir, 'receipt-fixtures.json'),
    csv: path.join(dir, 'endpoint-map.csv'),
    html: path.join(dir, 'index.html'),
    commands: path.join(dir, 'safe-client-commands.sh'),
  };
  write(outputs.readme, renderMarkdown(packet));
  write(outputs.json, JSON.stringify({ ...packet, outputs: undefined }, null, 2) + '\n');
  write(outputs.client, clientSource, 0o755);
  write(outputs.requests, JSON.stringify(requestExamples, null, 2) + '\n');
  write(outputs.receipts, JSON.stringify(receiptFixtures, null, 2) + '\n');
  write(outputs.csv, renderCsv(packet));
  write(outputs.html, renderHtml(packet));
  write(outputs.commands, renderCommands(packet), 0o755);
  return Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, relativeMaybe(v)]));
}

function renderMarkdown(packet) {
  const s = packet.summary;
  return `# Normies service client kit\n\nBuilt: ${s.builtAt}\nSelector: ${s.selector}\nGoal: ${s.goal}\nRecipient: ${s.recipient}\nStatus: ${s.ready} READY / ${s.review} REVIEW / ${s.block} BLOCK\n\nThis packet gives a builder an offline client contract before any service is deployed. It contains request envelopes, receipt fixtures, endpoint mapping, and a local validator. It does not call networks, sign, fund, bond, post, deploy, or broadcast.\n\n## How to use\n\n1. Review \`request-examples.json\` for the request fields a client sends.\n2. Review \`receipt-fixtures.json\` for READY / REVIEW / BLOCK receipt shapes.\n3. Run \`node client.mjs receipt-fixtures.json\` to validate fixtures.\n4. Use \`endpoint-map.csv\` to wire service routes only after the receipt contract is accepted.\n\n## Entries\n\n${packet.entries.map(e => `### Normie #${e.agent.tokenId}: ${e.agent.name}\n\n- Status: ${e.status}\n- Service id: ${e.request.serviceId}\n- Request id: ${e.request.requestId}\n- Receipt studio: ${e.sources.receiptStudio || 'missing'}\n- Testbench: ${e.sources.serviceTestbench || 'missing'}\n- Playbook: ${e.sources.servicePlaybook || 'missing'}\n- Findings: ${e.findings.length ? e.findings.map(f => `${f.severity}:${f.id}`).join(', ') : 'none'}\n`).join('\n')}\n## Safe boundary\n\nLocal-only client kit. No live endpoint calls, no wallet access, no signing, no transaction submission, no posting.\n`;
}

function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'serviceId', 'requestId', 'receiptStudio', 'serviceTestbench', 'servicePlaybook', 'findings']];
  for (const e of packet.entries) rows.push([e.agent.tokenId, e.agent.name, e.status, e.request.serviceId, e.request.requestId, e.sources.receiptStudio || '', e.sources.serviceTestbench || '', e.sources.servicePlaybook || '', e.findings.map(f => `${f.severity}:${f.id}`).join(';')]);
  return rows.map(row => row.map(csv).join(',')).join('\n') + '\n';
}

function renderHtml(packet) {
  const rows = packet.entries.map(e => `<tr><td>${esc(e.agent.tokenId)}</td><td>${esc(e.agent.name)}</td><td>${esc(e.status)}</td><td>${esc(e.request.serviceId)}</td><td>${esc(e.findings.map(f => `${f.severity}:${f.id}`).join(', ') || 'none')}</td></tr>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service client kit</title><style>body{font-family:system-ui;background:#111;color:#eee;margin:2rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:.5rem}code{color:#ddd}</style></head><body><h1>Normies service client kit</h1><p>Built ${esc(packet.summary.builtAt)}. Local-only, no signing, no broadcasts.</p><table><thead><tr><th>Token</th><th>Name</th><th>Status</th><th>Service</th><th>Findings</th></tr></thead><tbody>${rows}</tbody></table><p>Run <code>node client.mjs receipt-fixtures.json</code> to validate fixtures.</p></body></html>\n`;
}

function renderCommands(packet) {
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode client.mjs receipt-fixtures.json\nnode client.mjs --print-request request-examples.json\n`;
}

function renderClientMjs(packet) {
  const required = JSON.stringify(REQUIRED_RECEIPT_FIELDS);
  const hash = hashText(JSON.stringify(packet.entries.map(e => e.request)));
  return `#!/usr/bin/env node\n// Generated by normies service-client-kit. Local validation only. Kit request hash: ${hash}\nimport fs from 'node:fs';\nimport { fileURLToPath } from 'node:url';\nconst REQUIRED = ${required};\nconst DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);\nfunction readJson(file){ return JSON.parse(fs.readFileSync(file, 'utf8')); }\nexport function validateReceipt(receipt){\n  const missing = REQUIRED.filter(field => !(field in (receipt || {})));\n  const errors = [];\n  if (missing.length) errors.push('missing fields: ' + missing.join(', '));\n  if (!DECISIONS.has(String(receipt?.decision || ''))) errors.push('decision must be READY, REVIEW, or BLOCK');\n  if (!Array.isArray(receipt?.artifactHashes)) errors.push('artifactHashes must be an array');\n  if (!Array.isArray(receipt?.evidence)) errors.push('evidence must be an array');\n  return { ok: errors.length === 0, errors };\n}\nexport function classifyReceipt(receipt){\n  const validation = validateReceipt(receipt);\n  if (!validation.ok) return { status: 'INVALID', validation };\n  return { status: receipt.decision, validation };\n}\nfunction main(argv){\n  if (argv.includes('--help') || argv.length === 0) { console.log('Usage: node client.mjs <receipt-fixtures.json> | --print-request <request-examples.json>'); return; }\n  if (argv[0] === '--print-request') { const requests = readJson(argv[1]); console.log(JSON.stringify(requests, null, 2)); return; }\n  const data = readJson(argv[0]);\n  const receipts = Array.isArray(data) ? data : [data];\n  const results = receipts.map((receipt, index) => ({ index, ...classifyReceipt(receipt) }));\n  console.log(JSON.stringify({ checked: results.length, ok: results.every(r => r.validation.ok), results }, null, 2));\n  if (!results.every(r => r.validation.ok)) process.exit(1);\n}\nif (process.argv[1]) main(process.argv.slice(2));\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const census = latestCensusRows();
    const selected = selectRows(opts, census);
    const agents = selected.rows.map(normalizeAgent);
    const packet = buildClientKit({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, dataDir: DATA_DIR, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else {
      console.log(`Normies service client kit: ${packet.summary.ready} READY / ${packet.summary.review} REVIEW / ${packet.summary.block} BLOCK`);
      console.log(`Wrote ${packet.outputs.readme}`);
      console.log(`Validate: cd ${path.dirname(packet.outputs.client)} && node client.mjs receipt-fixtures.json`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

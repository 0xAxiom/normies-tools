#!/usr/bin/env node
/**
 * Assemble a portable offline consumer contract from service evidence.
 * A builder can inspect request fields, receipt fields, endpoint mapping,
 * test cases, and hard boundaries before wiring a live service.
 * No RPC, signing, payments, transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-consumer-contracts');
const FORBIDDEN = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const exists = file => fs.existsSync(file);
const json = file => { try { return JSON.parse(read(file)); } catch { return null; } };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = value => { if (!/^\d+$/.test(String(value)) || Number(value) > 9999) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(value)); };

export function parseArgs(argv) {
  const opts = { token: null, client: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--token') opts.token = token(value(argv, ++i, arg));
    else if (arg === '--client') opts.client = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && Boolean(opts.token) === Boolean(opts.client)) throw new Error('Choose exactly one selector: --token or --client');
  return opts;
}

function latestDir(root, tokenId, marker) {
  if (!exists(root)) return null;
  const dirs = fs.readdirSync(root).filter(name => name.includes(`token-${tokenId}`)).sort().reverse();
  for (const dir of dirs) { const candidate = path.join(root, dir, marker); if (exists(candidate)) return candidate; }
  return null;
}
function inputs(opts) {
  if (opts.client) return { client: opts.client, receipt: path.join(path.dirname(opts.client), 'receipt-fixtures.json'), request: path.join(path.dirname(opts.client), 'request-examples.json') };
  const client = latestDir(path.join(DATA, 'service-client-kits'), opts.token, 'client-kit.json');
  const receipt = latestDir(path.join(DATA, 'service-receipt-studios'), opts.token, 'receipt-studio.json');
  const testbench = latestDir(path.join(DATA, 'service-testbenches'), opts.token, 'testbench.json');
  if (!client || !receipt || !testbench) throw new Error(`missing service evidence for token ${opts.token}`);
  return { client, receipt, testbench, fixtures: path.join(path.dirname(client), 'receipt-fixtures.json'), request: path.join(path.dirname(client), 'request-examples.json') };
}
function readRequired(file, label) { if (!file || !exists(file)) throw new Error(`${label} not found: ${file || 'none'}`); const data = json(file); if (!data) throw new Error(`${label} is not valid JSON: ${file}`); return data; }
function unsafe(value) { return FORBIDDEN.test(String(value ?? '')); }
function fieldsFromStudio(studio) {
  const candidates = studio.fields || studio.receiptFields || studio.schema?.required || studio.summary?.requiredFields || [];
  return [...new Set(candidates.map(x => typeof x === 'string' ? x : x.name).filter(Boolean))];
}
function casesFromBench(bench) {
  const rows = bench.benches || bench.cases || bench.testCases || [];
  const nested = rows.flatMap(row => Array.isArray(row.cases) ? row.cases : []);
  const source = nested.length ? nested : rows;
  return source.map((row, index) => ({ id: String(row.caseId || row.id || `${row.tokenId || 'case'}-${index + 1}`), kind: String(row.caseType || row.type || row.kind || 'scenario'), expected: String(row.expectedDecision || row.decision || row.status || 'REVIEW'), evidenceCount: Number(row.evidenceCount ?? row.evidence?.length ?? 0), name: String(row.serviceName || row.name || 'local service') }));
}
export function contractFromFiles(files, now = new Date()) {
  const client = readRequired(files.client, 'client kit');
  const studio = readRequired(files.receipt, 'receipt studio');
  const bench = readRequired(files.testbench, 'service testbench');
  const fixtures = files.fixtures && exists(files.fixtures) ? readRequired(files.fixtures, 'receipt fixtures') : [];
  const requests = files.request && exists(files.request) ? readRequired(files.request, 'request examples') : [];
  const entries = client.entries || client.agents || [];
  const tokenId = String(entries[0]?.agent?.tokenId || entries[0]?.tokenId || client.summary?.selector?.match(/token-(\d+)/)?.[1] || 'unknown');
  const name = String(entries[0]?.agent?.name || entries[0]?.name || `Normie #${tokenId}`);
  const cases = casesFromBench(bench);
  const fields = fieldsFromStudio(studio);
  const boundary = 'Local consumer contract only. No RPC, API calls, wallet access, signing, payments, transfers, deployment, posting, or broadcasts.';
  const hazards = [client, studio, bench, fixtures, requests].flatMap(x => JSON.stringify(x)).filter(unsafe);
  const status = hazards.length || cases.some(c => c.expected === 'BLOCK') ? 'REVIEW' : 'READY';
  const contract = {
    schema: 'normies.serviceConsumerContract.v1', generatedAt: now.toISOString(), tokenId, normieName: name, status,
    serviceId: String(entries[0]?.request?.serviceId || entries[0]?.serviceId || `normie-${tokenId}-service`),
    requestFields: fields.length ? fields : ['tokenId', 'serviceId', 'requestId', 'intent', 'recipient'],
    receiptFields: ['tokenId', 'normieName', 'serviceId', 'requestId', 'decision', 'evidence', 'safeBoundary', 'generatedAt', 'artifactHashes'],
    testCases: cases, fixtureCount: Array.isArray(fixtures) ? fixtures.length : 0, requestExamples: Array.isArray(requests) ? requests.length : 0,
    sourceEvidence: Object.fromEntries(Object.entries(files).filter(([, file]) => file && exists(file)).map(([kind, file]) => [kind, { path: rel(file), bytes: Buffer.byteLength(read(file)), sha256: sha(read(file)) }])),
    nextVerbs: ['inspect requestFields and receiptFields', 'run the generated verifier', 'wire a local client against the fixtures'],
    safeBoundary: boundary, localOnly: true,
  };
  return contract;
}
export function validateContract(contract) {
  const errors = [];
  if (contract?.schema !== 'normies.serviceConsumerContract.v1') errors.push('bad schema');
  if (!['READY', 'REVIEW'].includes(contract?.status)) errors.push('bad status');
  if (!Array.isArray(contract?.requestFields) || !contract.requestFields.length) errors.push('requestFields required');
  if (!Array.isArray(contract?.receiptFields) || !contract.receiptFields.includes('decision')) errors.push('receiptFields missing decision');
  if (!Array.isArray(contract?.testCases) || !contract.testCases.length) errors.push('testCases required');
  if (!contract?.localOnly || unsafe(contract?.safeBoundary)) errors.push('unsafe boundary');
  for (const c of contract.testCases || []) if (unsafe(JSON.stringify(c))) errors.push(`unsafe test case ${c.id}`);
  return errors;
}
function markdown(c) { return ['# Normies service consumer contract', '', `Normie: **${c.normieName}** (#${c.tokenId})`, `Status: **${c.status}**`, `Service: \`${c.serviceId}\``, '', `New verb: inspect and validate a portable consumer contract before wiring a live service.`, '', '## Request fields', ...c.requestFields.map(x => `- \`${x}\``), '', '## Receipt fields', ...c.receiptFields.map(x => `- \`${x}\``), '', '## Test cases', '| Case | Kind | Expected | Evidence |', '|---|---|---|---|', ...c.testCases.map(x => `| ${x.id} | ${x.kind} | ${x.expected} | ${x.evidenceCount} |`), '', '## Safe next verbs', ...c.nextVerbs.map(x => `- ${x}`), '', `Fixtures: ${c.fixtureCount}`, `Request examples: ${c.requestExamples}`, '', `**Boundary:** ${c.safeBoundary}`, ''].join('\n'); }
function html(c) { return `<!doctype html><meta charset="utf-8"><title>Normies service consumer contract</title><style>body{font:15px system-ui;max-width:900px;margin:2rem auto;background:#111;color:#ddd}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}</style><h1>Normies service consumer contract</h1><p><b>${esc(c.normieName)}</b> (#${esc(c.tokenId)}) | <span class="${c.status}">${c.status}</span></p><p>Service: <code>${esc(c.serviceId)}</code></p><h2>Request fields</h2><ul>${c.requestFields.map(x => `<li><code>${esc(x)}</code></li>`).join('')}</ul><h2>Receipt fields</h2><ul>${c.receiptFields.map(x => `<li><code>${esc(x)}</code></li>`).join('')}</ul><h2>Test cases</h2><table><tr><th>Case</th><th>Kind</th><th>Expected</th><th>Evidence</th></tr>${c.testCases.map(x => `<tr><td>${esc(x.id)}</td><td>${esc(x.kind)}</td><td>${esc(x.expected)}</td><td>${x.evidenceCount}</td></tr>`).join('')}</table><p>${esc(c.safeBoundary)}</p>`; }
function csvText(c) { return [['tokenId','normieName','serviceId','status','caseId','caseKind','expected','evidenceCount'], ...c.testCases.map(x => [c.tokenId,c.normieName,c.serviceId,c.status,x.id,x.kind,x.expected,x.evidenceCount])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function writeContract(c, outRoot) { const dir = path.join(outRoot, `token-${c.tokenId}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'consumer-contract.json'), JSON.stringify(c, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'consumer-contract.md'), markdown(c)); fs.writeFileSync(path.join(dir, 'consumer-contract.csv'), csvText(c)); fs.writeFileSync(path.join(dir, 'index.html'), html(c)); const verify = `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e 'const p=JSON.parse(require("fs").readFileSync("consumer-contract.json","utf8")); if(p.schema!=="normies.serviceConsumerContract.v1"||!p.localOnly||!p.testCases.length||!p.receiptFields.includes("decision")) process.exit(1); console.log("PASS",p.status,p.testCases.length,"test cases",p.requestFields.length,"request fields");'\n`; fs.writeFileSync(path.join(dir, 'verify-consumer-contract.sh'), verify, { mode: 0o755 }); return dir; }
export function buildContract(opts, now = new Date()) { const files = inputs(opts); const contract = contractFromFiles(files, now); const errors = validateContract(contract); if (errors.length) throw new Error(`Validation failed: ${errors.join('; ')}`); contract.outputDir = rel(writeContract(contract, opts.out)); return contract; }
function usage() { console.log('Usage: node src/agent-tools/service-consumer-contract.mjs --token <id> [--out DIR] [--json]\n   or: node src/agent-tools/service-consumer-contract.mjs --client path/to/client-kit.json [--out DIR] [--json]'); }
async function main() { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) return usage(); const contract = buildContract(opts); console.log(opts.json ? JSON.stringify(contract, null, 2) : `SERVICE_CONSUMER_CONTRACT ${contract.status} token=${contract.tokenId} cases=${contract.testCases.length} output=${contract.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exitCode = 1; } }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

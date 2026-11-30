#!/usr/bin/env node
/**
 * Offline service consumer path for Normies service packets.
 *
 * Turns a saved client kit, receipt studio, and consumer simulation into one
 * first-use path: inspect the request contract, list expected receipt fields,
 * replay the four consumer decisions, and emit the exact safe reruns needed to
 * repair a missing or blocked lane. No RPC, API calls, signing, payments,
 * transfers, deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-consumer-paths');
const MAX_TOKEN = 9999;
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|sign.*transaction|fund.*wallet|bond.*now|post.*now|deploy.*now|buy now|sell now)/i;
const REQUIRED_RECEIPT_FIELDS = ['tokenId', 'normieName', 'serviceId', 'requestId', 'decision', 'evidence', 'safeBoundary', 'generatedAt', 'artifactHashes'];

const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const count = (v, flag) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error(`${flag} must be an integer from 1 to 100`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = count(value(argv, ++i, a), a);
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.help && [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}

function latestJson(dir) { const f = list(dir).filter(x => x.endsWith('.json')).sort().at(-1); return f ? json(path.join(dir, f)) : null; }
function census() { const s = latestJson(path.join(DATA, 'census')); const rows = s?.agents || s?.tokens || s?.results || []; return Array.isArray(rows) ? rows : []; }
function selected(o) {
  const rows = census();
  if (o.token !== null) return [{ tokenId: o.token, name: rows.find(r => String(r.tokenId) === o.token)?.name || `Normie #${o.token}` }];
  if (o.tokens) return o.tokens.map(id => ({ tokenId: id, name: rows.find(r => String(r.tokenId) === id)?.name || `Normie #${id}` }));
  return rows.slice(0, o.recent).map(r => ({ tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`) }));
}
function latestDir(root, id) { const dirs = list(root).filter(x => x.includes(`token-${id}`) || (x.includes('tokens-') && x.split(/[^0-9]+/).includes(String(id))) || x.includes('recent-')).sort(); return dirs.at(-1) ? path.join(root, dirs.at(-1)) : null; }
function source(root, id, file, kind) { const dir = latestDir(path.join(DATA, root), id); const abs = dir && path.join(dir, file); if (!abs || !fs.existsSync(abs)) return null; const body = read(abs); return { kind, path: rel(abs), sha256: hash(body), bytes: Buffer.byteLength(body), data: json(abs), body }; }
function receiptFields(kit) { const entry = kit?.data?.entries?.[0]; const fields = entry?.request?.requestedFields || REQUIRED_RECEIPT_FIELDS; return [...new Set(fields)]; }
function cases(sim) { return sim?.data?.lanes?.[0]?.cases || []; }
function statusFor(sources, simCases) { if (sources.unsafe || simCases.some(c => !c.pass)) return 'BLOCK'; if (!sources.client || !sources.receipt) return 'REVIEW'; return 'READY'; }

export function buildConsumerPath({ agent, now = new Date(), sourceData = {}, simulation = null }) {
  const fields = receiptFields(sourceData.client);
  const simCases = cases(simulation);
  const unsafe = [...Object.values(sourceData).filter(Boolean).filter(s => UNSAFE.test(s.body || '')).map(s => s.path), ...(simulation && UNSAFE.test(JSON.stringify(simulation.data)) ? ['simulation:unsafe-text'] : [])];
  const status = statusFor({ ...sourceData, unsafe: unsafe.length > 0 }, simCases);
  const missing = ['client', 'receipt', 'testbench', 'simulation'].filter(k => !sourceData[k] && k !== 'simulation' || k === 'simulation' && !simulation).map(k => k);
  const safeCommands = [
    `node src/agent-tools/service-client-kit.mjs --token ${agent.tokenId} --profile builder --scenario baseline`,
    `node src/agent-tools/service-receipt-studio.mjs --token ${agent.tokenId} --goal service --recipient builder`,
    `node src/agent-tools/service-testbench.mjs --token ${agent.tokenId} --goal service --recipient builder`,
    `node src/agent-tools/service-consumer-simulator.mjs --token ${agent.tokenId} --scenario all`,
  ].filter(c => !UNSAFE.test(c));
  return {
    tokenId: agent.tokenId, name: agent.name, generatedAt: now.toISOString(), status,
    newVerb: `builders can rehearse ${agent.name}'s exact request-to-receipt consumer path before wiring a live service`,
    request: sourceData.client?.data?.entries?.[0]?.request || { tokenId: agent.tokenId, serviceId: `local-normie-service-${agent.tokenId}`, intent: 'preview', requestedFields: fields },
    expectedReceiptFields: fields,
    scenarios: simCases.map(c => ({ scenario: c.scenario, expectedDecision: c.expectedDecision, observedDecision: c.observedDecision, pass: c.pass, reason: c.reason })),
    sourcePackets: Object.fromEntries(Object.entries(sourceData).filter(([, v]) => v).map(([k, v]) => [k, { path: v.path, sha256: v.sha256, bytes: v.bytes }])),
    missingPackets: missing,
    unsafeSources: unsafe,
    safeCommands,
    localOnly: true,
    boundary: 'This path is local-only context. It grants no wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
  };
}

export function validateConsumerPath(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceConsumerPath.v1') errors.push('bad schema');
  if (!packet?.localOnly || !/no .*authority/i.test(packet.boundary || '')) errors.push('missing negative authority boundary');
  if (!['READY', 'REVIEW', 'BLOCK'].includes(packet?.status)) errors.push('bad status');
  if (!Array.isArray(packet?.expectedReceiptFields) || !packet.expectedReceiptFields.length) errors.push('receipt fields missing');
  if (!Array.isArray(packet?.safeCommands) || packet.safeCommands.some(c => UNSAFE.test(c))) errors.push('unsafe or missing safe commands');
  if (packet?.unsafeSources?.length) errors.push('unsafe source evidence present');
  for (const s of packet?.sourcePackets ? Object.values(packet.sourcePackets) : []) if (!s.path || !/^[a-f0-9]{64}$/.test(s.sha256)) errors.push('invalid source hash');
  return errors;
}
function markdown(p) {
  const rows = p.scenarios.map(c => `| ${c.scenario} | ${c.expectedDecision} | ${c.observedDecision} | ${c.pass ? 'PASS' : 'REVIEW'} |`).join('\\n') || '| none | REVIEW | REVIEW | REVIEW |';
  return [
    '# Normies service consumer path', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, '', `**New verb:** ${p.newVerb}`, '', p.boundary,
    '', '## Request contract', '', `- Service: ${p.request.serviceId || 'local preview'}`, `- Intent: ${p.request.intent || 'preview'}`, `- Fields: ${p.expectedReceiptFields.join(', ')}`,
    '', '## Scenario replay', '', '| Scenario | Expected | Observed | Result |', '|---|---|---|---|', rows,
    '', '## Missing packets', '', p.missingPackets.length ? p.missingPackets.map(x => `- ${x}`).join('\\n') : '- none',
    '', '## Safe reruns', '', p.safeCommands.map(c => `- ${c}`).join('\\n'), '', 'Source packets are hash-bound in consumer-path.json.', '',
  ].join('\\n');
}
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies service consumer path</title><style>body{font:15px system-ui;max-width:1050px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.READY{color:#8f8}.REVIEW{color:#fc6}.BLOCK{color:#f88}code{color:#9cf}</style><h1>Normies service consumer path</h1><p>Status: <b class="${p.status}">${esc(p.status)}</b> | #${esc(p.tokenId)}</p><p>${esc(p.newVerb)}</p><p>${esc(p.boundary)}</p><table><tr><th>Scenario</th><th>Expected</th><th>Observed</th><th>Result</th></tr>${p.scenarios.map(c => `<tr><td>${esc(c.scenario)}</td><td>${esc(c.expectedDecision)}</td><td>${esc(c.observedDecision)}</td><td>${c.pass ? 'PASS' : 'REVIEW'}</td></tr>`).join('')}</table><h2>Receipt fields</h2><p>${p.expectedReceiptFields.map(esc).join(', ')}</p></html>`; }
function csvText(p) { const rows = [['tokenId','scenario','expected','observed','pass','reason'], ...p.scenarios.map(c => [p.tokenId,c.scenario,c.expectedDecision,c.observedDecision,c.pass,c.reason])]; return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
export function writeConsumerPath(packet, outRoot) { const dir = path.join(outRoot, `token-${packet.tokenId}`); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'consumer-path.json'), JSON.stringify({ ...packet, schema: 'normies.serviceConsumerPath.v1', outputDir: rel(dir) }, null, 2) + '\n'); write(path.join(dir, 'consumer-path.md'), markdown(packet)); write(path.join(dir, 'consumer-path.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-consumer-path.sh'), `#!/bin/sh\nset -eu\ncd "$(git rev-parse --show-toplevel)"\n${packet.safeCommands.join('\n')}\n`, 0o755); write(path.join(dir, 'verify-consumer-path.sh'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("consumer-path.json","utf8")); const ok=p.schema==="normies.serviceConsumerPath.v1"&&p.localOnly&&["READY","REVIEW","BLOCK"].includes(p.status)&&p.expectedReceiptFields.length&&!p.unsafeSources.length; if(!ok) process.exit(1); console.log("PASS consumer path", p.status, p.tokenId, p.expectedReceiptFields.length, "receipt fields");'\n`, 0o755); write(path.join(dir, 'README.md'), '# Consumer path\n\nRun `./verify-consumer-path.sh` to verify the local request-to-receipt packet.\n'); return dir; }

export function buildConsumerPathPacket({ agents, selector, out = DEFAULT_OUT, now = new Date() }) { const lanes = agents.map(agent => { const sourceData = { client: source('service-client-kits', agent.tokenId, 'client-kit.json', 'client'), receipt: source('service-receipt-studios', agent.tokenId, 'receipt-studio.json', 'receipt'), testbench: source('service-testbenches', agent.tokenId, 'testbench.json', 'testbench') }; const sim = source('service-consumer-simulations', agent.tokenId, 'consumer-simulation.json', 'simulation'); return buildConsumerPath({ agent, now, sourceData, simulation: sim }); }); const packet = { schema: 'normies.serviceConsumerPath.v1', generatedAt: now.toISOString(), selector, status: lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY', lanes }; const errors = lanes.flatMap(l => validateConsumerPath({ ...l, schema: 'normies.serviceConsumerPath.v1' })); if (errors.length) throw new Error(errors.join('; ')); packet.outputDirs = lanes.map(l => writeConsumerPath({ ...l, schema: packet.schema }, out)); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-consumer-path.mjs --token <id> | --tokens <id,id> | --recent <N> [--out DIR] [--json]'); }
if (import.meta.url === `file://${process.argv[1]}`) { try { const o = parseArgs(process.argv.slice(2)); if (o.help) usage(); else { const a = selected(o); if (!a.length) throw new Error('No agents found in census'); const selector = o.token ? `token-${o.token}` : o.tokens ? `tokens-${o.tokens.join('-')}` : `recent-${o.recent}`; const packet = buildConsumerPathPacket({ agents: a, selector, out: o.out }); console.log(o.json ? JSON.stringify(packet, null, 2) : `CONSUMER_PATH ${packet.status} lanes=${packet.lanes.length} output=${packet.outputDirs.join(',')}`); } } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); } }

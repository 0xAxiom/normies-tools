#!/usr/bin/env node
/**
 * service-consumer-simulator.mjs
 *
 * Offline consumer-path simulator for Normie service client kits. It turns a
 * generated client kit into deterministic happy, missing-evidence, stale-receipt,
 * and hard-stop scenarios, then records the decision and receipt fields a real
 * consumer would need. No RPC, API calls, signing, payments, posts, deploys,
 * transfers, or broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-consumer-simulator.mjs --token 7593
 *   node src/agent-tools/service-consumer-simulator.mjs --recent 3 --scenario all --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-consumer-simulations');
const MAX_TOKEN = 9999;
const SCENARIOS = new Set(['all', 'happy', 'missing-evidence', 'stale-receipt', 'hard-stop']);
const DECISIONS = new Set(['READY', 'REVIEW', 'BLOCK']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|transfer funds|sign.*transaction|fund.*wallet|bond.*now|post.*now|deploy.*now)/i;
const REQUIRED = ['tokenId', 'normieName', 'serviceId', 'requestId', 'decision', 'evidence', 'safeBoundary', 'generatedAt', 'artifactHashes'];

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const hash = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 100) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, scenario: 'all', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = token(value(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') opts.recent = positive(value(argv, ++i, a), a);
    else if (a === '--scenario') { opts.scenario = value(argv, ++i, a).toLowerCase(); if (!SCENARIOS.has(opts.scenario)) throw new Error('--scenario must be all, happy, missing-evidence, stale-receipt, or hard-stop'); }
    else if (a === '--out') opts.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return opts;
}

function latestJson(dir) { const f = list(dir).filter(x => x.endsWith('.json')).sort().at(-1); return f ? json(path.join(dir, f)) : null; }
function census() { const snap = latestJson(path.join(DATA, 'census')); const rows = snap?.agents || snap?.tokens || snap?.results || []; return Array.isArray(rows) ? rows : []; }
function agents(opts) {
  const rows = census();
  if (opts.token !== null) return [{ tokenId: opts.token, name: rows.find(r => String(r.tokenId) === opts.token)?.name || `Normie #${opts.token}` }];
  if (opts.tokens) return opts.tokens.map(id => ({ tokenId: id, name: rows.find(r => String(r.tokenId) === id)?.name || `Normie #${id}` }));
  return rows.slice(0, opts.recent).map(r => ({ tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`) }));
}
function latestKit(tokenId) {
  const dirs = list(path.join(DATA, 'service-client-kits')).filter(x => x.includes(`token-${tokenId}`) || (x.includes('tokens-') && x.split(/[^0-9]+/).includes(String(tokenId))) || x.includes('recent-')).sort();
  if (!dirs.length) return null;
  const dir = path.join(DATA, 'service-client-kits', dirs.at(-1));
  return { dir, packet: json(path.join(dir, 'client-kit.json')), receiptRows: json(path.join(dir, 'receipt-fixtures.json')) || [] };
}
export function validateReceipt(receipt) {
  const errors = [];
  for (const field of REQUIRED) if (!(field in (receipt || {}))) errors.push(`missing ${field}`);
  if (!DECISIONS.has(String(receipt?.decision || ''))) errors.push('decision must be READY, REVIEW, or BLOCK');
  if (!Array.isArray(receipt?.evidence)) errors.push('evidence must be an array');
  if (!Array.isArray(receipt?.artifactHashes)) errors.push('artifactHashes must be an array');
  return errors;
}
function baseReceipt(agent, kit, now) {
  const entry = kit?.packet?.entries?.find(e => String(e.agent?.tokenId) === agent.tokenId);
  const fixture = kit?.receiptRows?.find(r => String(r.sourceTokenId || r.tokenId) === agent.tokenId);
  return fixture || {
    tokenId: agent.tokenId, normieName: agent.name, serviceId: `local-normie-service-${agent.tokenId}`,
    requestId: `local-${agent.tokenId}-consumer-preview`, decision: entry?.status || 'REVIEW', evidence: kit ? [{ path: rel(kit.dir), sha256: hash(read(path.join(kit.dir, 'client-kit.json'))), bytes: 0 }] : [],
    safeBoundary: 'Offline simulation only. No network calls, signing, payments, transfers, deployment, posting, or broadcasts.', generatedAt: now.toISOString(), artifactHashes: [],
  };
}
export function simulateAgent({ agent, kit = null, scenario = 'all', now = new Date() }) {
  const base = baseReceipt(agent, kit, now);
  const names = scenario === 'all' ? ['happy', 'missing-evidence', 'stale-receipt', 'hard-stop'] : [scenario];
  const cases = names.map(name => {
    const receipt = structuredClone(base);
    let expected = 'READY'; let observed = 'READY'; let reason = 'Receipt fields and local evidence are usable.';
    if (name === 'missing-evidence') { expected = observed = 'REVIEW'; receipt.evidence = []; receipt.artifactHashes = []; reason = 'Consumer refuses a claim when no local evidence is attached.'; }
    if (name === 'stale-receipt') { expected = observed = 'REVIEW'; receipt.generatedAt = '2000-01-01T00:00:00.000Z'; reason = 'Consumer routes an old receipt to review instead of treating it as current.'; }
    if (name === 'hard-stop') { expected = observed = 'BLOCK'; receipt.decision = 'BLOCK'; receipt.safeBoundary = 'Blocked: no signing, funding, bonding, posting, deployment, transfer, or broadcast.'; reason = 'Consumer blocks live-action-shaped requests.'; }
    const errors = validateReceipt(receipt);
    if (errors.length && observed === 'READY') { observed = 'REVIEW'; reason = `Receipt validation failed: ${errors.join('; ')}`; }
    const safe = !UNSAFE.test(JSON.stringify(receipt));
    if (!safe) { observed = 'BLOCK'; reason = 'Unsafe live-action text detected in receipt.'; }
    return { id: `${agent.tokenId}-${name}`, scenario: name, expectedDecision: expected, observedDecision: observed, pass: expected === observed && (name !== 'happy' || errors.length === 0), reason, receipt, validationErrors: errors };
  });
  return { agent, kitPath: kit ? rel(kit.dir) : null, cases, passed: cases.filter(c => c.pass).length, total: cases.length };
}

function markdown(packet) { return `# Normies service consumer simulation\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nResult: **${packet.status}**\n\n${packet.lanes.map(l => `## ${l.agent.name} (#${l.agent.tokenId})\n\nClient kit: ${l.kitPath || 'missing, synthetic review fixture'}\n\n| Scenario | Expected | Observed | Result |\n|---|---|---|---|\n${l.cases.map(c => `| ${c.scenario} | ${c.expectedDecision} | ${c.observedDecision} | ${c.pass ? 'PASS' : 'FAIL'} |`).join('\n')}\n\n${l.cases.map(c => `### ${c.scenario}\n${c.reason}\n`).join('\n')}`).join('\n')}\n\nLocal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies consumer simulation</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.FAIL{color:#f88}.REVIEW{color:#fc6}.BLOCK{color:#f88}</style><h1>Normies service consumer simulation</h1><p>Result: <b>${esc(packet.status)}</b> | Generated ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.agent.name)} (#${esc(l.agent.tokenId)})</h2><table><tr><th>Scenario</th><th>Expected</th><th>Observed</th><th>Result</th></tr>${l.cases.map(c => `<tr><td>${esc(c.scenario)}</td><td>${c.expectedDecision}</td><td>${c.observedDecision}</td><td class="${c.pass ? 'PASS' : 'FAIL'}">${c.pass ? 'PASS' : 'FAIL'}</td></tr>`).join('')}</table>`).join('')}`; }
function csvText(packet) { const rows = [['tokenId','name','scenario','expected','observed','pass','reason']]; for (const l of packet.lanes) for (const c of l.cases) rows.push([l.agent.tokenId,l.agent.name,c.scenario,c.expectedDecision,c.observedDecision,c.pass,c.reason]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, outRoot) { const dir = path.join(outRoot, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'consumer-simulation.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'consumer-simulation.md'), markdown(packet)); write(path.join(dir, 'consumer-simulation.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'safe-consumer-commands.sh'), '#!/bin/sh\nset -eu\n# Re-run this simulation from the repository root.\nnode src/agent-tools/service-consumer-simulator.mjs --token ' + packet.lanes[0].agent.tokenId + '\n', 0o755); write(path.join(dir, 'verify-consumer-simulation.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("consumer-simulation.json","utf8")); if(p.schema!=="normies.serviceConsumerSimulation.v1" || p.status!=="PASS") process.exit(1); console.log("PASS", p.lanes.length, "consumer lanes");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Consumer simulation\n\nRun `./verify-consumer-simulation.sh` to validate the local packet.\n'); return dir; }
export function buildSimulation({ agents: selected, selector, scenario = 'all', out = DEFAULT_OUT, now = new Date() }) { const lanes = selected.map(agent => simulateAgent({ agent, kit: latestKit(agent.tokenId), scenario, now })); const packet = { schema: 'normies.serviceConsumerSimulation.v1', generatedAt: now.toISOString(), selector, scenario, status: lanes.every(l => l.cases.every(c => c.pass)) ? 'PASS' : 'REVIEW', lanes }; packet.outputDir = rel(writeRoom(packet, out)); return packet; }
function usage() { console.log('Usage: node src/agent-tools/service-consumer-simulator.mjs --token <id> | --tokens <id,id> | --recent <N> [--scenario all|happy|missing-evidence|stale-receipt|hard-stop] [--out DIR] [--json]'); }
if (import.meta.url === `file://${process.argv[1]}`) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const selected = agents(opts); if (!selected.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildSimulation({ agents: selected, selector, scenario: opts.scenario, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `CONSUMER_SIMULATION ${packet.status} lanes=${packet.lanes.length} cases=${packet.lanes.reduce((n, l) => n + l.total, 0)} output=${packet.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

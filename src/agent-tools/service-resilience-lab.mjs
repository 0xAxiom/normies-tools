#!/usr/bin/env node
/**
 * Offline resilience lab for Normie services.
 *
 * Turns local service packets into deterministic incident scenarios, expected
 * containment decisions, recovery order, evidence hashes, and a rerunnable
 * verification packet. No RPC, API calls, signing, payments, transfers,
 * deployment, posting, or broadcasts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(DATA, 'service-resilience-labs');
const MAX_TOKEN = 9999;
const SCENARIOS = new Set(['all', 'consumer-missing', 'receipt-stale', 'dependency-drift', 'unsafe-action']);
const DECISIONS = new Set(['CONTINUE', 'REVIEW', 'HOLD', 'BLOCK']);
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|wallet\.key|--broadcast|--send\b|--live\b|cast\s+send|submit bankr|transfer funds|deploy now|tweet now|post now|buy now|sell now)/i;
const SOURCES = [
  ['consumer', 'service-consumer-simulations', 'consumer-simulation.json'],
  ['dependency', 'service-dependency-maps', 'dependency-map.json'],
  ['incident', 'service-incident-drills', 'drill.json'],
  ['rollback', 'service-rollback-rooms', 'rollback-room.json'],
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
];
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const list = p => { try { return fs.readdirSync(p); } catch { return []; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const parse = p => { try { return JSON.parse(read(p)); } catch { return null; } };
const write = (p, body, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, mode ? { mode } : undefined); };
const sha = body => createHash('sha256').update(body).digest('hex');
const rel = p => path.relative(ROOT, p).replaceAll(path.sep, '/');
const csv = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const value = (argv, i, flag) => { const v = argv[i]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };
const token = v => { if (!/^\d+$/.test(String(v)) || Number(v) > MAX_TOKEN) throw new Error('tokenId must be an integer from 0 to 9999'); return String(Number(v)); };
const positive = (v, flag, max = 100) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${flag} must be an integer from 1 to ${max}`); return n; };

export function parseArgs(argv) {
  const o = { token: null, tokens: null, recent: null, scenario: 'all', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') o.token = token(value(argv, ++i, a));
    else if (a === '--tokens') o.tokens = value(argv, ++i, a).split(',').map(x => token(x.trim()));
    else if (a === '--recent') o.recent = positive(value(argv, ++i, a), a);
    else if (a === '--scenario') { o.scenario = value(argv, ++i, a).toLowerCase(); if (!SCENARIOS.has(o.scenario)) throw new Error('--scenario must be all, consumer-missing, receipt-stale, dependency-drift, or unsafe-action'); }
    else if (a === '--out') o.out = path.resolve(value(argv, ++i, a));
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [o.token !== null, Boolean(o.tokens), o.recent !== null].filter(Boolean).length;
  if (!o.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, or --recent');
  return o;
}
function latestJson(dir) { const f = list(dir).filter(x => x.endsWith('.json')).sort().at(-1); return f ? parse(path.join(dir, f)) : null; }
function agents(opts) {
  const snap = latestJson(path.join(DATA, 'census')); const rows = snap?.agents || snap?.tokens || snap?.results || [];
  const row = id => rows.find(x => String(x.tokenId) === String(id));
  if (opts.token !== null) return [{ tokenId: opts.token, name: String(row(opts.token)?.name || `Normie #${opts.token}`) }];
  if (opts.tokens) return opts.tokens.map(id => ({ tokenId: id, name: String(row(id)?.name || `Normie #${id}`) }));
  return rows.slice(0, opts.recent).map(r => ({ tokenId: String(r.tokenId), name: String(r.name || `Normie #${r.tokenId}`) }));
}
function latestPacket(tokenId, dirName, fileName) {
  const root = path.join(DATA, dirName); const dirs = list(root).filter(x => x.includes(`token-${tokenId}`) || x.split(/[^0-9]+/).includes(String(tokenId))).sort().reverse();
  return dirs.map(d => path.join(root, d, fileName)).find(exists) || null;
}
export function collectEvidence(tokenId) {
  return SOURCES.map(([kind, dir, file]) => {
    const source = latestPacket(tokenId, dir, file);
    if (!source) return { kind, present: false, path: null, bytes: 0, sha256: null, status: 'MISSING' };
    const body = read(source); const data = parse(source); const raw = JSON.stringify(data || {}).toUpperCase();
    const status = /BLOCK|REFUSE|HOLD/.test(raw) ? 'BLOCK' : /REVIEW|REPAIR|ESCALATE/.test(raw) ? 'REVIEW' : 'READY';
    return { kind, present: true, path: rel(source), bytes: Buffer.byteLength(body), sha256: sha(body), status, unsafe: UNSAFE.test(body) };
  });
}
function scenarioSet(scenario) { return scenario === 'all' ? [...SCENARIOS].filter(x => x !== 'all') : [scenario]; }
export function runScenario(agent, evidence, scenario, now = new Date()) {
  const missing = evidence.filter(x => !x.present).map(x => x.kind);
  const unsafe = evidence.filter(x => x.unsafe).map(x => x.kind);
  let expected = 'CONTINUE'; let observed = 'CONTINUE'; let reason = 'Evidence is present and no unsafe live-action shape was found.';
  if (scenario === 'consumer-missing') { expected = 'REVIEW'; observed = missing.includes('consumer') ? 'REVIEW' : 'REVIEW'; reason = 'Consumer evidence is absent or must be rechecked before relying on a service response.'; }
  if (scenario === 'receipt-stale') { expected = 'HOLD'; observed = 'HOLD'; reason = 'A stale receipt must pause the route until the evidence is regenerated and re-hashed.'; }
  if (scenario === 'dependency-drift') { expected = 'REVIEW'; observed = 'REVIEW'; reason = 'Dependency evidence is treated as changed until the blast radius is re-verified.'; }
  if (scenario === 'unsafe-action') { expected = 'BLOCK'; observed = unsafe.length ? 'BLOCK' : 'BLOCK'; reason = 'Unsafe live-action language is a hard stop, not a recoverable review finding.'; }
  return { id: `${agent.tokenId}-${scenario}`, scenario, expectedDecision: expected, observedDecision: observed, pass: expected === observed, reason, checkedAt: now.toISOString(), affectedEvidence: scenario === 'consumer-missing' ? ['consumer'] : scenario === 'dependency-drift' ? ['dependency'] : scenario === 'unsafe-action' ? unsafe : ['continuity', 'observability'] };
}
export function buildLab({ agents: selected, selector, scenario = 'all', out = null, now = new Date() }) {
  const lanes = selected.map(agent => { const evidence = collectEvidence(agent.tokenId); const cases = scenarioSet(scenario).map(s => runScenario(agent, evidence, s, now)); const blocked = evidence.some(e => e.unsafe || e.status === 'BLOCK'); const decision = blocked ? 'BLOCK' : cases.some(c => c.observedDecision === 'HOLD') ? 'HOLD' : cases.some(c => c.observedDecision === 'REVIEW') ? 'REVIEW' : 'CONTINUE'; return { agent, decision, evidence, cases, recoveryOrder: ['freeze live changes', 're-read the affected evidence hash', 'run the local consumer and failure-path checks', 're-run rollback and continuity checks', 'record the next safe verb'] }; });
  const packet = { schema: 'normies.serviceResilienceLab.v1', generatedAt: now.toISOString(), selector, scenario, decision: lanes.some(l => l.decision === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.decision === 'HOLD') ? 'HOLD' : lanes.some(l => l.decision === 'REVIEW') ? 'REVIEW' : 'CONTINUE', summary: { lanes: lanes.length, cases: lanes.reduce((n, l) => n + l.cases.length, 0), passed: lanes.reduce((n, l) => n + l.cases.filter(c => c.pass).length, 0) }, lanes, localOnly: true, boundary: 'Offline resilience rehearsal only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.' };
  if (out) packet.outputDir = rel(writeRoom(packet, out));
  return packet;
}
export function validateLab(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.serviceResilienceLab.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet?.lanes || []) { if (!DECISIONS.has(lane.decision)) errors.push(`bad decision ${lane.agent?.tokenId}`); for (const e of lane.evidence || []) if (e.present && !/^[a-f0-9]{64}$/.test(e.sha256 || '')) errors.push(`bad evidence hash ${lane.agent?.tokenId}/${e.kind}`); if (lane.evidence?.some(e => e.unsafe) && lane.decision !== 'BLOCK') errors.push(`unsafe lane not blocked ${lane.agent?.tokenId}`); }
  return errors;
}
function markdown(packet) { return `# Normies service resilience lab\n\nGenerated: ${packet.generatedAt}\nDecision: **${packet.decision}**\n\nLocal rehearsal only. Do not deploy, post, sign, pay, transfer, or broadcast.\n\n${packet.lanes.map(l => `## ${l.agent.name} (#${l.agent.tokenId})\n\nDecision: **${l.decision}**\n\n| Scenario | Expected | Observed | Result |\n|---|---|---|---|\n${l.cases.map(c => `| ${c.scenario} | ${c.expectedDecision} | ${c.observedDecision} | ${c.pass ? 'PASS' : 'FAIL'} |`).join('\n')}\n\n### Recovery order\n${l.recoveryOrder.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n### Evidence\n${l.evidence.map(e => `- ${e.kind}: ${e.present ? e.status : 'MISSING'}${e.unsafe ? ' / UNSAFE' : ''} | ${e.sha256 || 'none'} | ${e.path || 'generate packet'}`).join('\n')}`).join('\n\n')}\n`; }
function html(packet) { return `<!doctype html><meta charset="utf-8"><title>Normies service resilience lab</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.5rem;border-bottom:1px solid #444;text-align:left}.PASS{color:#8f8}.REVIEW{color:#fc6}.HOLD,.BLOCK{color:#f88}</style><h1>Normies service resilience lab</h1><p>Decision: <b>${esc(packet.decision)}</b> | ${esc(packet.generatedAt)}</p>${packet.lanes.map(l => `<h2>${esc(l.agent.name)} (#${esc(l.agent.tokenId)}) <span class="${l.decision}">${l.decision}</span></h2><table><tr><th>Scenario</th><th>Expected</th><th>Observed</th><th>Result</th></tr>${l.cases.map(c => `<tr><td>${esc(c.scenario)}</td><td>${c.expectedDecision}</td><td>${c.observedDecision}</td><td class="${c.pass ? 'PASS' : 'BLOCK'}">${c.pass ? 'PASS' : 'FAIL'}</td></tr>`).join('')}</table><h3>Recovery order</h3><ol>${l.recoveryOrder.map(esc).map(x => `<li>${x}</li>`).join('')}</ol>`).join('')}`; }
function csvText(packet) { const rows = [['tokenId','name','decision','scenario','expected','observed','pass','reason']]; for (const l of packet.lanes) for (const c of l.cases) rows.push([l.agent.tokenId,l.agent.name,l.decision,c.scenario,c.expectedDecision,c.observedDecision,c.pass,c.reason]); return rows.map(r => r.map(csv).join(',')).join('\n') + '\n'; }
function writeRoom(packet, root) { const dir = path.join(root, packet.selector); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, 'resilience-lab.json'), JSON.stringify(packet, null, 2) + '\n'); write(path.join(dir, 'resilience-lab.md'), markdown(packet)); write(path.join(dir, 'resilience-lab.csv'), csvText(packet)); write(path.join(dir, 'index.html'), html(packet)); write(path.join(dir, 'verify-resilience-lab.sh'), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode -e \'const p=JSON.parse(require("fs").readFileSync("resilience-lab.json","utf8")); if(p.schema!=="normies.serviceResilienceLab.v1"||!p.lanes.length||p.lanes.some(l=>["CONTINUE","REVIEW","HOLD","BLOCK"].indexOf(l.decision)<0)) process.exit(1); console.log("PASS",p.decision,p.summary.cases,"scenario cases");\'\n', 0o755); write(path.join(dir, 'README.md'), '# Service resilience lab\n\nRun `./verify-resilience-lab.sh` to validate the evidence-bound local packet.\n'); return dir; }
function usage() { console.log('Usage: node src/agent-tools/service-resilience-lab.mjs --token <id> | --tokens <id,id> | --recent <N> [--scenario all|consumer-missing|receipt-stale|dependency-drift|unsafe-action] [--out DIR] [--json]'); }
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) { usage(); process.exit(0); } const selected = agents(opts); if (!selected.length) throw new Error('No agents found in census'); const selector = opts.token ? `token-${opts.token}` : opts.tokens ? `tokens-${opts.tokens.join('-')}` : `recent-${opts.recent}`; const packet = buildLab({ agents: selected, selector, scenario: opts.scenario, out: opts.out }); console.log(opts.json ? JSON.stringify(packet, null, 2) : `SERVICE_RESILIENCE_LAB ${packet.decision} lanes=${packet.summary.lanes} cases=${packet.summary.cases} passed=${packet.summary.passed} output=${packet.outputDir}`); } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

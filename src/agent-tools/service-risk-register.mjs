#!/usr/bin/env node
/**
 * service-risk-register.mjs - Offline risk register for Normie services.
 *
 * Converts local service packets into a prioritized risk register with owners,
 * mitigations, evidence hashes, safe local commands, CSV/JSON/Markdown/HTML,
 * and a verifier. No network calls, no signing, no deployment, no posting, no
 * broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-risk-register.mjs --token 7593 --stage pilot --owner builder
 *   node src/agent-tools/service-risk-register.mjs --tokens 7593,294 --stage deploy --json
 *   node src/agent-tools/service-risk-register.mjs --recent 3 --stage handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-risk-registers');
const MAX_TOKEN = 9999;
const STAGES = new Set(['design', 'testbench', 'pilot', 'handoff', 'deploy', 'operate']);
const OWNERS = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const LIVE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;
const REQUIRED_RECEIPT_FIELDS = ['status', 'evidence', 'risk', 'next_command', 'generated_at'];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, stage: 'pilot', owner: 'builder', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--stage') opts.stage = choice(requireValue(argv, ++i, a), STAGES, '--stage');
    else if (a === '--owner') opts.owner = choice(requireValue(argv, ++i, a), OWNERS, '--owner');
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
  console.log(`Usage:\n  node src/agent-tools/service-risk-register.mjs --token <tokenId> [--stage design|testbench|pilot|handoff|deploy|operate] [--owner owner|builder|operator|recipient|agent] [--out <dir>] [--json]\n  node src/agent-tools/service-risk-register.mjs --tokens <id,id,...>\n  node src/agent-tools/service-risk-register.mjs --recent <N>\n\nWrites an offline risk register: README.md, risk-register.json, risks.csv, mitigations.md, safe-commands.sh, index.html, and verify-risk-register.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-risk-register'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function latestJson(dir) { const file = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1); return file ? readJson(path.join(dir, file), null) : null; }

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

function evidenceFile(dir, name) {
  if (!dir) return null;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  const body = readText(file);
  return { path: rel(file), abs: file, sha256: hashText(body), bytes: Buffer.byteLength(body), body };
}

export function loadRiskEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    pilot: findLatestDir(path.join(dataDir, 'service-pilot-rooms'), tokenId),
    operatorHandoff: findLatestDir(path.join(dataDir, 'service-operator-handoffs'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    cutover: findLatestDir(path.join(dataDir, 'service-cutover-rooms'), tokenId),
    recovery: findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId),
    incident: findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId),
    deploy: findLatestDir(path.join(dataDir, 'service-deploy-plans'), tokenId),
    client: findLatestDir(path.join(dataDir, 'service-client-kits'), tokenId),
    studio: findLatestDir(path.join(dataDir, 'service-receipt-studios'), tokenId),
    testbench: findLatestDir(path.join(dataDir, 'service-testbenches'), tokenId),
    launchGate: findLatestDir(path.join(dataDir, 'launch-gates'), tokenId),
  };
  const files = [
    evidenceFile(dirs.pilot, 'pilot-room.json'),
    evidenceFile(dirs.operatorHandoff, 'handoff.json'),
    evidenceFile(dirs.slo, 'slo-board.json'),
    evidenceFile(dirs.observability, 'observability-room.json'),
    evidenceFile(dirs.cutover, 'cutover-room.json'),
    evidenceFile(dirs.recovery, 'recovery-room.json'),
    evidenceFile(dirs.incident, 'incident-drill.json'),
    evidenceFile(dirs.deploy, 'deploy-plan.json'),
    evidenceFile(dirs.client, 'client-kit.json'),
    evidenceFile(dirs.studio, 'receipt-schema.json'),
    evidenceFile(dirs.testbench, 'testbench.json'),
    evidenceFile(dirs.launchGate, 'launch-gate.json'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasAnyDir(evidence, keys) { return keys.some(k => Boolean(evidence.dirs[k])); }
function receiptFieldCoverage(evidence) {
  const text = evidence.files.map(f => f.body.toLowerCase()).join('\n');
  return REQUIRED_RECEIPT_FIELDS.map(field => ({ field, present: text.includes(field.replace('_', '')) || text.includes(field) }));
}

function scoreRisk(risk) {
  const severity = { critical: 4, high: 3, medium: 2, low: 1 }[risk.severity] || 1;
  const likelihood = { likely: 3, possible: 2, rare: 1 }[risk.likelihood] || 1;
  return severity * likelihood;
}

function risk(id, title, severity, likelihood, owner, evidencePath, mitigation, safeCommand, status = 'OPEN') {
  const r = { id, title, severity, likelihood, owner, evidencePath, mitigation, safeCommand, status };
  r.priority = scoreRisk(r);
  return r;
}

export function buildRiskLane({ agent, evidence, stage, owner, now }) {
  const risks = [];
  const files = evidence.files.map(({ body, abs, ...rest }) => rest);
  const liveHits = evidence.files.filter(f => LIVE_ACTION_RE.test(f.body)).map(f => f.path);
  if (liveHits.length) {
    risks.push(risk('live-action-language', 'Packet contains live-action or signer-shaped language that must be reviewed before a recipient acts', 'critical', 'possible', owner, liveHits.join(', '), 'Edit the named packet so every wallet, post, deploy, transfer, Bankr, funding, and broadcast action is explicitly operator-gated or removed from the local workflow.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage ${stage} --owner ${owner}`, 'OPEN'));
  }
  if (!hasAnyDir(evidence, ['testbench', 'client'])) {
    risks.push(risk('missing-consumer-test', 'No service testbench or client kit found for a consumer to validate the service locally', 'high', 'likely', 'builder', null, 'Generate a service testbench or client kit before any deployment discussion.', `node src/agent-tools/service-testbench.mjs --token ${agent.tokenId}`));
  }
  if (!hasAnyDir(evidence, ['studio'])) {
    risks.push(risk('missing-receipt-schema', 'No receipt schema studio found, so consumers cannot verify output fields consistently', 'high', 'possible', 'builder', null, 'Generate a receipt schema studio and rerun this register.', `node src/agent-tools/service-receipt-studio.mjs --token ${agent.tokenId}`));
  }
  if (['deploy', 'operate'].includes(stage) && !hasAnyDir(evidence, ['deploy', 'cutover', 'recovery', 'slo'])) {
    risks.push(risk('missing-operational-packets', `Stage ${stage} needs deploy, cutover, recovery, or SLO packets before live operations`, 'critical', 'likely', 'operator', null, 'Build the missing deployment and operations packets before live work.', `node src/agent-tools/service-deploy-plan.mjs --token ${agent.tokenId}`));
  }
  if (['pilot', 'handoff', 'deploy', 'operate'].includes(stage) && !hasAnyDir(evidence, ['pilot'])) {
    risks.push(risk('missing-pilot-room', 'No pilot room found, so recipient usefulness has not been rehearsed locally', 'medium', 'likely', 'owner', null, 'Run a pilot room to collect trial cases, acceptance metrics, and feedback prompts.', `node src/agent-tools/service-pilot-room.mjs --token ${agent.tokenId} --stage service`.replace('--stage', '--goal')));
  }
  const coverage = receiptFieldCoverage(evidence);
  const missingFields = coverage.filter(f => !f.present).map(f => f.field);
  if (missingFields.length) {
    risks.push(risk('receipt-fields-missing', `Receipt evidence is missing fields: ${missingFields.join(', ')}`, 'medium', 'possible', 'builder', files[0]?.path || null, 'Add the missing fields to local receipt schema, testbench expected output, or operator handoff packet.', `node src/agent-tools/service-receipt-studio.mjs --token ${agent.tokenId}`));
  }
  if (!files.length) {
    risks.push(risk('no-service-evidence', 'No local service evidence packets found for this selector', 'high', 'likely', owner, null, 'Start with a service playbook, receipt studio, or testbench packet before promising a service surface.', `node src/agent-tools/service-playbook.mjs --token ${agent.tokenId}`));
  }
  const closed = risks.length === 0;
  const status = closed ? 'READY' : risks.some(r => r.severity === 'critical') ? 'BLOCK' : 'REVIEW';
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    operator: agent.operator,
    stage,
    owner,
    status,
    generatedAt: now.toISOString(),
    evidenceFiles: files,
    receiptFieldCoverage: coverage,
    risks: risks.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id)),
    nextSafeCommands: risks.length ? [...new Set(risks.map(r => r.safeCommand).filter(Boolean))] : [`node src/agent-tools/service-pilot-room.mjs --token ${agent.tokenId} --goal service`],
  };
}

export function validateRiskRegister(packet) {
  const problems = [];
  if (!packet || !Array.isArray(packet.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    for (const r of lane.risks || []) {
      if (!r.id || !r.title || !r.mitigation) problems.push(`incomplete risk for ${lane.tokenId}`);
      if (LIVE_ACTION_RE.test(r.safeCommand || '')) problems.push(`unsafe command in risk ${r.id}`);
    }
  }
  const joined = JSON.stringify(packet);
  if (LIVE_ACTION_RE.test(joined)) problems.push('packet contains live-action language');
  return { ok: problems.length === 0, problems };
}

function renderReadme(packet) {
  const rows = packet.lanes.map(l => `| ${l.tokenId} | ${l.normieName} | ${l.stage} | ${l.status} | ${l.risks.length} | ${l.evidenceFiles.length} |`).join('\n');
  return `# Service Risk Register\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nStage: ${packet.stage}\nOwner: ${packet.owner}\nStatus: ${packet.summary.status}\n\nThis packet turns local Normies service evidence into a risk register before any deployment, post, wallet action, funding, Tool Pass bond, signing, Bankr submit, or broadcast. It is local-only.\n\n## Lanes\n\n| Token | Name | Stage | Status | Risks | Evidence files |\n|---|---|---|---|---:|---:|\n${rows}\n\n## Use\n\n1. Open \`index.html\` for the review room.\n2. Read \`risks.csv\` to assign owners.\n3. Run only commands from \`safe-commands.sh\`; each command is local-only and generates more evidence.\n4. Re-run the register until BLOCK items become REVIEW or READY.\n\n## Boundary\n\nNo network calls are required by this packet. No signing, funding, transfer, post, deploy, Bankr submit, or broadcast is performed.\n`;
}

function renderCsv(packet) {
  const lines = ['tokenId,normieName,status,riskId,severity,likelihood,priority,owner,evidencePath,mitigation,safeCommand'];
  for (const lane of packet.lanes) {
    if (!lane.risks.length) lines.push([lane.tokenId, lane.normieName, lane.status, 'none', 'low', 'rare', '0', lane.owner, '', 'No open risks in current local evidence.', lane.nextSafeCommands[0] || ''].map(csv).join(','));
    for (const r of lane.risks) lines.push([lane.tokenId, lane.normieName, lane.status, r.id, r.severity, r.likelihood, r.priority, r.owner, r.evidencePath || '', r.mitigation, r.safeCommand || ''].map(csv).join(','));
  }
  return lines.join('\n') + '\n';
}

function renderMitigations(packet) {
  return `# Mitigations\n\n${packet.lanes.map(lane => `## ${lane.normieName} ${lane.tokenId}\n\nStatus: ${lane.status}\n\n${lane.risks.length ? lane.risks.map(r => `- **${r.id}** (${r.severity}, priority ${r.priority})\n  - Mitigation: ${r.mitigation}\n  - Safe command: \`${r.safeCommand}\``).join('\n') : '- No open risks from current local evidence.'}`).join('\n\n')}\n`;
}

function renderSafeCommands(packet) {
  const commands = [...new Set(packet.lanes.flatMap(l => l.nextSafeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n\n# Local-only evidence repair commands generated by service-risk-register.mjs.\n# Review before running. These commands do not sign, fund, post, deploy, submit, or broadcast.\n\n${commands.map(c => `echo ${JSON.stringify(`NEXT: ${c}`)}\n${c}`).join('\n\n')}\n`;
}

function renderHtml(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} #${esc(lane.tokenId)} <span>${esc(lane.status)}</span></h2><p>Stage: ${esc(lane.stage)}. Owner: ${esc(lane.owner)}. Evidence files: ${lane.evidenceFiles.length}.</p><h3>Risks</h3><ol>${(lane.risks.length ? lane.risks : [{ id: 'none', title: 'No open risks from current local evidence.', severity: 'low', priority: 0, mitigation: 'Keep evidence current.' }]).map(r => `<li><strong>${esc(r.id)}</strong> ${esc(r.title)}<br><small>Severity ${esc(r.severity)} Priority ${esc(r.priority)} Owner ${esc(r.owner || lane.owner)}</small><br>${esc(r.mitigation || '')}</li>`).join('')}</ol><h3>Next safe commands</h3><pre>${esc(lane.nextSafeCommands.join('\n'))}</pre></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service risk register</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#111;color:#e8e3d6;margin:2rem;line-height:1.45}section{border:1px solid #4c493f;border-radius:10px;padding:1rem;margin:1rem 0;background:#181713}span{float:right;color:#d6c48c}pre{white-space:pre-wrap;background:#0b0b0a;padding:1rem;border-radius:8px}small{color:#aaa}</style></head><body><h1>Normies service risk register</h1><p>Generated ${esc(packet.generatedAt)}. Status ${esc(packet.summary.status)}. Local-only, no live actions.</p>${cards}</body></html>`;
}

export function buildRiskRegister({ agents, selector, stage, owner, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildRiskLane({ agent, evidence: loadRiskEvidence({ tokenId: agent.tokenId, dataDir }), stage, owner, now }));
  const summaryStatus = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const packet = {
    generatedAt: now.toISOString(),
    selector,
    stage,
    owner,
    summary: {
      status: summaryStatus,
      tokens: lanes.length,
      openRisks: lanes.reduce((n, l) => n + l.risks.length, 0),
      criticalRisks: lanes.reduce((n, l) => n + l.risks.filter(r => r.severity === 'critical').length, 0),
      evidenceFiles: lanes.reduce((n, l) => n + l.evidenceFiles.length, 0),
    },
    lanes,
  };
  const validation = validateRiskRegister(packet);
  if (!validation.ok) throw new Error(`Risk register validation failed: ${validation.problems.join('; ')}`);
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(selector)}-${slug(stage)}-service-risk-register`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'risk-register.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'risks.csv'), renderCsv(packet));
  write(path.join(dir, 'mitigations.md'), renderMitigations(packet));
  write(path.join(dir, 'safe-commands.sh'), renderSafeCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  const verifier = `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!p.summary||!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("bad packet"); if(JSON.stringify(p).match(/PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|cast\\s+send|--broadcast|--send\\b|--live\\b|submit bankr|transfer funds|tweet now|post now|deploy now/i)) throw new Error("unsafe live-action language"); console.log(` + JSON.stringify('OK service-risk-register lanes=') + `+p.lanes.length+` + JSON.stringify(' risks=') + `+p.summary.openRisks);' "$DIR/risk-register.json"\ntest -s "$DIR/risks.csv"\ntest -s "$DIR/mitigations.md"\ntest -s "$DIR/index.html"\n`;
  write(path.join(dir, 'verify-risk-register.sh'), verifier, 0o755);
  return { dir, packet, files: ['README.md', 'risk-register.json', 'risks.csv', 'mitigations.md', 'safe-commands.sh', 'index.html', 'verify-risk-register.sh'].map(f => path.join(dir, f)) };
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const result = buildRiskRegister({ agents: selected.rows, selector: selected.selector, stage: opts.stage, owner: opts.owner, dataDir: DATA_DIR, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ outDir: rel(result.dir), summary: result.packet.summary, lanes: result.packet.lanes.map(l => ({ tokenId: l.tokenId, status: l.status, risks: l.risks.length })) }, null, 2));
    else console.log(`Wrote ${rel(result.dir)} status=${result.packet.summary.status} risks=${result.packet.summary.openRisks}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

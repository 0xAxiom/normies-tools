#!/usr/bin/env node
/**
 * service-acceptance-review.mjs - Offline acceptance review for Normie services.
 *
 * Turns local service packets into an ACCEPT / REVIEW / REFUSE packet with
 * acceptance criteria, evidence hashes, reviewer questions, safe next commands,
 * CSV/JSON/Markdown/HTML, and a verifier. No network calls, no signing, no
 * deployment, no posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-acceptance-review.mjs --token 7593 --recipient builder --mode pilot
 *   node src/agent-tools/service-acceptance-review.mjs --tokens 7593,294 --mode operate --json
 *   node src/agent-tools/service-acceptance-review.mjs --recent 3 --recipient operator
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-acceptance-reviews');
const MAX_TOKEN = 9999;
const RECIPIENTS = new Set(['owner', 'builder', 'operator', 'collector', 'agent', 'recipient']);
const MODES = new Set(['design', 'pilot', 'handoff', 'operate', 'incident']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;
const REQUIRED_ACCEPTANCE = ['identity', 'receipt', 'consumer', 'risk', 'operation'];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, recipient: 'builder', mode: 'pilot', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
    else if (a === '--mode') opts.mode = choice(requireValue(argv, ++i, a), MODES, '--mode');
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
  console.log(`Usage:\n  node src/agent-tools/service-acceptance-review.mjs --token <tokenId> [--recipient owner|builder|operator|collector|agent|recipient] [--mode design|pilot|handoff|operate|incident] [--out <dir>] [--json]\n  node src/agent-tools/service-acceptance-review.mjs --tokens <id,id,...>\n  node src/agent-tools/service-acceptance-review.mjs --recent <N>\n\nWrites an offline acceptance review: README.md, acceptance-review.json, acceptance-matrix.csv, reviewer-questions.md, safe-next-commands.sh, index.html, and verify-acceptance-review.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-acceptance-review'; }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }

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

function evidenceFile(dir, name, kind) {
  if (!dir) return null;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  const body = readText(file);
  return { kind, path: rel(file), abs: file, sha256: hashText(body), bytes: Buffer.byteLength(body), body };
}

export function loadAcceptanceEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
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
    playbook: findLatestDir(path.join(dataDir, 'service-playbooks'), tokenId),
  };
  const files = [
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.pilot, 'pilot-room.json', 'pilot'),
    evidenceFile(dirs.operatorHandoff, 'handoff.json', 'operator-handoff'),
    evidenceFile(dirs.slo, 'slo-board.json', 'slo'),
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.cutover, 'cutover-room.json', 'cutover'),
    evidenceFile(dirs.recovery, 'recovery-room.json', 'recovery'),
    evidenceFile(dirs.incident, 'incident-drill.json', 'incident'),
    evidenceFile(dirs.deploy, 'deploy-plan.json', 'deploy'),
    evidenceFile(dirs.client, 'client-kit.json', 'client'),
    evidenceFile(dirs.studio, 'receipt-schema.json', 'receipt-studio'),
    evidenceFile(dirs.testbench, 'testbench.json', 'testbench'),
    evidenceFile(dirs.playbook, 'service-playbook.json', 'playbook'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, keys) { return keys.some(k => Boolean(evidence.dirs[k])); }
function fileKinds(evidence) { return new Set(evidence.files.map(f => f.kind)); }

function criterion(id, label, status, evidencePath, rationale, nextCommand) {
  return { id, label, status, evidencePath: evidencePath || null, rationale, nextCommand: nextCommand || null };
}

function firstPath(evidence, kinds) {
  return evidence.files.find(f => kinds.includes(f.kind))?.path || null;
}

export function buildAcceptanceLane({ agent, evidence, recipient, mode, now }) {
  const criteria = [];
  const kinds = fileKinds(evidence);
  criteria.push(criterion('identity', 'Recipient can identify the Normie, service context, and operator boundary', agent.missingFromCensus ? 'REVIEW' : 'ACCEPT', firstPath(evidence, ['playbook', 'operator-handoff', 'pilot']) || 'local census', agent.missingFromCensus ? 'Token was not present in the latest census snapshot; identity needs a direct packet.' : 'Census row provides token, name, type, agent id, and operator.', agent.missingFromCensus ? `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}` : null));
  criteria.push(criterion('receipt', 'Service has a receipt schema or receipt studio for consumer-visible output', hasDir(evidence, ['studio']) ? 'ACCEPT' : 'REVIEW', firstPath(evidence, ['receipt-studio']), hasDir(evidence, ['studio']) ? 'Receipt schema evidence exists.' : 'No receipt schema studio found.', hasDir(evidence, ['studio']) ? null : `node src/agent-tools/service-receipt-studio.mjs --token ${agent.tokenId}`));
  criteria.push(criterion('consumer', 'Consumer can validate behavior locally with a client kit, testbench, or pilot room', hasDir(evidence, ['client', 'testbench', 'pilot']) ? 'ACCEPT' : 'REVIEW', firstPath(evidence, ['client', 'testbench', 'pilot']), hasDir(evidence, ['client', 'testbench', 'pilot']) ? 'Local consumer rehearsal evidence exists.' : 'No client kit, testbench, or pilot room found.', hasDir(evidence, ['client', 'testbench', 'pilot']) ? null : `node src/agent-tools/service-testbench.mjs --token ${agent.tokenId}`));
  criteria.push(criterion('risk', 'Risk register or launch gate has checked hard stops and unsafe wording', hasDir(evidence, ['risk']) ? 'ACCEPT' : 'REVIEW', firstPath(evidence, ['risk']), hasDir(evidence, ['risk']) ? 'Risk register evidence exists.' : 'No risk register found for the service packet.', hasDir(evidence, ['risk']) ? null : `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage pilot`));
  criteria.push(criterion('operation', 'Operator can run or hand off the service using only local safe commands', hasDir(evidence, ['operatorHandoff', 'slo', 'observability', 'cutover', 'recovery']) ? 'ACCEPT' : mode === 'operate' || mode === 'incident' ? 'REFUSE' : 'REVIEW', firstPath(evidence, ['operator-handoff', 'slo', 'observability', 'cutover', 'recovery']), hasDir(evidence, ['operatorHandoff', 'slo', 'observability', 'cutover', 'recovery']) ? 'Operator packet evidence exists.' : `Mode ${mode} needs stronger operator evidence before handoff.`, `node src/agent-tools/service-operator-handoff.mjs --token ${agent.tokenId}`));

  const unsafeFiles = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  if (unsafeFiles.length) {
    criteria.push(criterion('hard-stop-language', 'No packet should contain signer, broadcast, funding, post-now, or deploy-now instructions', 'REFUSE', unsafeFiles.join(', '), 'One or more evidence files contain live-action-shaped language; recipient acceptance must stop until reviewed.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage ${mode === 'operate' ? 'operate' : 'pilot'}`));
  } else {
    criteria.push(criterion('hard-stop-language', 'No signer, broadcast, funding, post-now, or deploy-now instruction was found in evidence text', 'ACCEPT', firstPath(evidence, [...kinds]) || null, 'Scanned local evidence text for hard-stop language.', null));
  }

  const missingRequired = REQUIRED_ACCEPTANCE.filter(id => !criteria.some(c => c.id === id && c.status === 'ACCEPT'));
  const status = criteria.some(c => c.status === 'REFUSE') ? 'REFUSE' : missingRequired.length ? 'REVIEW' : 'ACCEPT';
  const questions = buildQuestions({ agent, criteria, recipient, mode });
  const evidenceFiles = evidence.files.map(({ body, abs, ...rest }) => rest);
  const nextSafeCommands = [...new Set(criteria.filter(c => c.status !== 'ACCEPT' && c.nextCommand).map(c => c.nextCommand))];
  if (!nextSafeCommands.length) nextSafeCommands.push(`node src/agent-tools/service-pilot-room.mjs --token ${agent.tokenId} --goal service --audience builders`);

  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    recipient,
    mode,
    status,
    generatedAt: now.toISOString(),
    acceptanceScore: criteria.filter(c => c.status === 'ACCEPT').length,
    acceptanceMax: criteria.length,
    criteria,
    missingRequired,
    questions,
    evidenceFiles,
    nextSafeCommands,
  };
}

function buildQuestions({ agent, criteria, recipient, mode }) {
  const review = criteria.filter(c => c.status !== 'ACCEPT');
  const base = [
    `Can the ${recipient} name the exact local command that regenerates the packet for ${agent.name}?`,
    `Which evidence hash proves the service receipt fields before any live endpoint exists?`,
    `What condition would make the recipient refuse instead of continuing?`,
  ];
  if (mode === 'operate') base.push('Who owns the alert route, rollback decision, and status update draft if the service is degraded?');
  if (mode === 'incident') base.push('Which recovery packet proves the last safe state before any public status update is prepared?');
  for (const c of review.slice(0, 4)) base.push(`Resolve ${c.id}: ${c.rationale}`);
  return base;
}

export function validateAcceptanceReview(packet) {
  const problems = [];
  if (!packet || !Array.isArray(packet.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['ACCEPT', 'REVIEW', 'REFUSE'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    for (const id of REQUIRED_ACCEPTANCE) if (!lane.criteria?.some(c => c.id === id)) problems.push(`missing criterion ${id} for ${lane.tokenId}`);
    for (const c of lane.criteria || []) if (!c.id || !c.label || !c.status || !c.rationale) problems.push(`incomplete criterion for ${lane.tokenId}`);
    for (const cmd of lane.nextSafeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  const commandText = (packet.lanes || []).flatMap(l => l.nextSafeCommands || []).join('\n');
  if (UNSAFE_RE.test(commandText)) problems.push('unsafe live-action command in safe command list');
  return { ok: problems.length === 0, problems };
}

function renderReadme(packet) {
  const rows = packet.lanes.map(l => `| ${l.tokenId} | ${l.normieName} | ${l.mode} | ${l.status} | ${l.acceptanceScore}/${l.acceptanceMax} | ${l.evidenceFiles.length} |`).join('\n');
  return `# Service Acceptance Review\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nRecipient: ${packet.recipient}\nMode: ${packet.mode}\nStatus: ${packet.summary.status}\n\nThis packet gives a recipient an offline ACCEPT / REVIEW / REFUSE decision before any Normie service is deployed, posted, signed for, funded, bonded, submitted, or broadcast. It is local-only.\n\n## Lanes\n\n| Token | Name | Mode | Status | Score | Evidence files |\n|---|---|---|---|---:|---:|\n${rows}\n\n## Use\n\n1. Open \`index.html\` for the review room.\n2. Read \`acceptance-matrix.csv\` to see each acceptance criterion.\n3. Answer \`reviewer-questions.md\` before sharing with a builder, operator, or agent.\n4. Run only commands from \`safe-next-commands.sh\`; each command is local-only and creates more evidence.\n\n## Boundary\n\nNo network calls are required by this packet. No signing, funding, transfer, post, deploy, Bankr submit, or broadcast is performed.\n`;
}

function renderCsv(packet) {
  const lines = ['tokenId,normieName,laneStatus,criterionId,criterionStatus,evidencePath,rationale,nextCommand'];
  for (const lane of packet.lanes) {
    for (const c of lane.criteria) lines.push([lane.tokenId, lane.normieName, lane.status, c.id, c.status, c.evidencePath || '', c.rationale, c.nextCommand || ''].map(csv).join(','));
  }
  return lines.join('\n') + '\n';
}

function renderQuestions(packet) {
  return `# Reviewer Questions\n\n${packet.lanes.map(lane => `## ${lane.normieName} ${lane.tokenId}\n\nStatus: ${lane.status}\n\n${lane.questions.map(q => `- [ ] ${q}`).join('\n')}\n\nNext safe commands:\n${lane.nextSafeCommands.map(c => `- \`${c}\``).join('\n')}`).join('\n\n')}\n`;
}

function renderSafeCommands(packet) {
  const commands = [...new Set(packet.lanes.flatMap(l => l.nextSafeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n\n# Local-only acceptance evidence commands generated by service-acceptance-review.mjs.\n# Review before running. These commands do not sign, fund, post, deploy, submit, or broadcast.\n\n${commands.map(c => `echo ${JSON.stringify(`NEXT: ${c}`)}\n${c}`).join('\n\n')}\n`;
}

function renderHtml(packet) {
  const cards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} #${esc(lane.tokenId)} <span>${esc(lane.status)}</span></h2><p>Mode: ${esc(lane.mode)}. Recipient: ${esc(lane.recipient)}. Score: ${esc(lane.acceptanceScore)}/${esc(lane.acceptanceMax)}. Evidence files: ${esc(lane.evidenceFiles.length)}.</p><h3>Criteria</h3><ol>${lane.criteria.map(c => `<li><strong>${esc(c.id)}</strong> <b>${esc(c.status)}</b><br>${esc(c.label)}<br><small>${esc(c.rationale)}</small></li>`).join('')}</ol><h3>Reviewer questions</h3><ul>${lane.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul><h3>Next safe commands</h3><pre>${esc(lane.nextSafeCommands.join('\n'))}</pre></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service acceptance review</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#111;color:#e8e3d6;margin:2rem;line-height:1.45}section{border:1px solid #4c493f;border-radius:10px;padding:1rem;margin:1rem 0;background:#181713}span{float:right;color:#d6c48c}pre{white-space:pre-wrap;background:#0b0b0a;padding:1rem;border-radius:8px}small{color:#aaa}</style></head><body><h1>Normies service acceptance review</h1><p>Generated ${esc(packet.generatedAt)}. Status ${esc(packet.summary.status)}. Local-only, no live actions.</p>${cards}</body></html>`;
}

export function buildAcceptanceReview({ agents, selector, recipient, mode, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const normalized = agents.map(normalizeAgent);
  const lanes = normalized.map(agent => buildAcceptanceLane({ agent, evidence: loadAcceptanceEvidence({ tokenId: agent.tokenId, dataDir }), recipient, mode, now }));
  const packet = {
    generatedAt: now.toISOString(),
    selector,
    recipient,
    mode,
    summary: {
      tokens: lanes.length,
      status: lanes.some(l => l.status === 'REFUSE') ? 'REFUSE' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'ACCEPT',
      accept: lanes.filter(l => l.status === 'ACCEPT').length,
      review: lanes.filter(l => l.status === 'REVIEW').length,
      refuse: lanes.filter(l => l.status === 'REFUSE').length,
    },
    lanes,
  };
  const validation = validateAcceptanceReview(packet);
  if (!validation.ok) throw new Error(`Acceptance review failed validation: ${validation.problems.join('; ')}`);
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(selector)}-${slug(mode)}-service-acceptance-review`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'acceptance-review.json'), JSON.stringify(packet, null, 2) + '\n');
  write(path.join(dir, 'acceptance-matrix.csv'), renderCsv(packet));
  write(path.join(dir, 'reviewer-questions.md'), renderQuestions(packet));
  write(path.join(dir, 'safe-next-commands.sh'), renderSafeCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  const verifier = `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!p.summary||!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("bad packet"); for (const l of p.lanes) { if(!["ACCEPT","REVIEW","REFUSE"].includes(l.status)) throw new Error("bad status"); if(!Array.isArray(l.criteria)||l.criteria.length<5) throw new Error("missing criteria"); } const cmds=(p.lanes||[]).flatMap(l=>l.nextSafeCommands||[]).join("\\n"); if(cmds.match(/PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|cast\\s+send|--broadcast|--send\\b|--live\\b|submit bankr|transfer funds|tweet now|post now|deploy now/i)) throw new Error("unsafe command list"); console.log("acceptance review verified", p.summary.status, p.summary.tokens)' "$DIR/acceptance-review.json"\n`;
  write(path.join(dir, 'verify-acceptance-review.sh'), verifier, 0o755);
  const manifest = { generatedAt: packet.generatedAt, dir: rel(dir), files: safeList(dir).sort().map(name => ({ name, sha256: hashFile(path.join(dir, name)) })) };
  write(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { dir, packet, manifest };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) { usage(); return 0; }
    const rows = latestCensusRows();
    const selected = selectRows(opts, rows);
    const result = buildAcceptanceReview({ agents: selected.rows, selector: selected.selector, recipient: opts.recipient, mode: opts.mode, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify({ dir: rel(result.dir), summary: result.packet.summary, manifest: result.manifest }, null, 2));
    else console.log(`Wrote ${rel(result.dir)} status=${result.packet.summary.status} tokens=${result.packet.summary.tokens}`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());

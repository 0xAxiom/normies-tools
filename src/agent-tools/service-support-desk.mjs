#!/usr/bin/env node
/**
 * service-support-desk.mjs - Offline support desk for Normie services.
 *
 * Turns local service evidence into a support queue, incident response templates,
 * escalation matrix, safe local commands, JSON/CSV/Markdown/HTML, and a verifier.
 * No network calls, no signing, no deployment, no posting, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-support-desk.mjs --token 7593 --channel operator --severity degraded
 *   node src/agent-tools/service-support-desk.mjs --tokens 7593,294 --channel recipient --json
 *   node src/agent-tools/service-support-desk.mjs --recent 3 --severity outage
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-support-desks');
const MAX_TOKEN = 9999;
const CHANNELS = new Set(['owner', 'builder', 'operator', 'collector', 'agent', 'recipient']);
const SEVERITIES = new Set(['question', 'degraded', 'outage', 'handoff']);
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, channel: 'operator', severity: 'degraded', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--channel') opts.channel = choice(requireValue(argv, ++i, a), CHANNELS, '--channel');
    else if (a === '--severity') opts.severity = choice(requireValue(argv, ++i, a), SEVERITIES, '--severity');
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
  console.log(`Usage:\n  node src/agent-tools/service-support-desk.mjs --token <tokenId> [--channel owner|builder|operator|collector|agent|recipient] [--severity question|degraded|outage|handoff] [--out <dir>] [--json]\n  node src/agent-tools/service-support-desk.mjs --tokens <id,id,...>\n  node src/agent-tools/service-support-desk.mjs --recent <N>\n\nWrites an offline support desk: README.md, support-desk.json, support-tickets.csv, response-templates.md, escalation-matrix.md, safe-next-commands.sh, index.html, and verify-support-desk.sh. Local only: no network, no signing, no deployment, no posting, no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-support-desk'; }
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
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown'), missingFromCensus: Boolean(row.missingFromCensus) }; }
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

export function loadSupportEvidence({ tokenId, dataDir = DATA_DIR }) {
  const dirs = {
    observability: findLatestDir(path.join(dataDir, 'service-observability-rooms'), tokenId),
    recovery: findLatestDir(path.join(dataDir, 'service-recovery-rooms'), tokenId),
    incident: findLatestDir(path.join(dataDir, 'service-incident-drills'), tokenId),
    risk: findLatestDir(path.join(dataDir, 'service-risk-registers'), tokenId),
    acceptance: findLatestDir(path.join(dataDir, 'service-acceptance-reviews'), tokenId),
    operatorHandoff: findLatestDir(path.join(dataDir, 'service-operator-handoffs'), tokenId),
    pilot: findLatestDir(path.join(dataDir, 'service-pilot-rooms'), tokenId),
    slo: findLatestDir(path.join(dataDir, 'service-slo-boards'), tokenId),
  };
  const files = [
    evidenceFile(dirs.observability, 'observability-room.json', 'observability'),
    evidenceFile(dirs.recovery, 'recovery-room.json', 'recovery'),
    evidenceFile(dirs.incident, 'incident-drill.json', 'incident'),
    evidenceFile(dirs.risk, 'risk-register.json', 'risk'),
    evidenceFile(dirs.acceptance, 'acceptance-review.json', 'acceptance'),
    evidenceFile(dirs.operatorHandoff, 'handoff.json', 'operator-handoff'),
    evidenceFile(dirs.pilot, 'pilot-room.json', 'pilot'),
    evidenceFile(dirs.slo, 'slo-board.json', 'slo'),
  ].filter(Boolean);
  return { dirs, files };
}

function hasDir(evidence, key) { return Boolean(evidence.dirs[key]); }
function firstPath(evidence, kinds) { return evidence.files.find(f => kinds.includes(f.kind))?.path || null; }
function ticket(id, title, priority, owner, evidencePath, action, safeCommand, status = 'OPEN') { return { id, title, priority, owner, evidencePath: evidencePath || null, action, safeCommand, status }; }
function priorityFor(severity, fallback) { if (severity === 'outage') return 'P0'; if (severity === 'degraded') return 'P1'; if (severity === 'handoff') return 'P2'; return fallback; }

export function buildSupportDeskLane({ agent, evidence, channel, severity, now }) {
  const tickets = [];
  const unsafeHits = evidence.files.filter(f => UNSAFE_RE.test(f.body)).map(f => f.path);
  if (unsafeHits.length) tickets.push(ticket('hard-stop-language', 'Evidence contains live-action-shaped wording that support must not forward', 'P0', 'operator', unsafeHits.join(', '), 'Rewrite or quarantine the named packet before any recipient-facing response.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator`));
  if (agent.missingFromCensus) tickets.push(ticket('identity-unverified', 'Token is absent from the latest local census snapshot', 'P1', 'owner', 'local census', 'Generate or refresh an identity packet before support answers ownership or operator questions.', `node src/agent-tools/owner-kit.mjs --token ${agent.tokenId}`));
  if (!hasDir(evidence, 'observability')) tickets.push(ticket('missing-observability', 'No observability room found, so support lacks symptoms and thresholds', priorityFor(severity, 'P2'), 'operator', null, 'Create local signal checks before classifying the incident.', `node src/agent-tools/service-observability-room.mjs --token ${agent.tokenId} --cadence daily --goal service`));
  if (!hasDir(evidence, 'recovery')) tickets.push(ticket('missing-recovery-playbook', 'No recovery room found for rollback, verification, and status drafts', priorityFor(severity, 'P1'), 'operator', null, 'Build the recovery cockpit before any live recovery action or public status update.', `node src/agent-tools/service-recovery-room.mjs --token ${agent.tokenId} --severity ${severity === 'question' ? 'degraded' : severity}`));
  if (['degraded', 'outage'].includes(severity) && !hasDir(evidence, 'incident')) tickets.push(ticket('missing-incident-drill', 'No incident drill packet exists for this failure class', severity === 'outage' ? 'P1' : 'P2', 'builder', null, 'Run a local drill so support can rehearse failure evidence and rollback criteria.', `node src/agent-tools/service-incident-drill.mjs --token ${agent.tokenId} --scenario ${severity}`));
  if (!hasDir(evidence, 'risk')) tickets.push(ticket('missing-risk-register', 'No risk register found for hard-stop and receipt risk triage', 'P2', 'builder', null, 'Generate a risk register before support recommends next steps.', `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner builder`));
  if (!hasDir(evidence, 'acceptance') && channel === 'recipient') tickets.push(ticket('missing-acceptance-review', 'Recipient channel needs an acceptance review before handoff support', 'P2', 'owner', null, 'Create an ACCEPT / REVIEW / REFUSE review for recipient support.', `node src/agent-tools/service-acceptance-review.mjs --token ${agent.tokenId} --recipient recipient --mode operate`));

  if (!tickets.length) tickets.push(ticket('support-ready', 'Support desk has local evidence for observability, recovery, incident, risk, and acceptance context', 'P3', channel, firstPath(evidence, ['observability', 'recovery', 'incident', 'risk', 'acceptance']), 'Answer the requester with the relevant local receipt path and next safe command.', `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel ${channel} --severity ${severity}`, 'READY'));

  const status = tickets.some(t => t.priority === 'P0') ? 'BLOCK' : tickets.some(t => t.status !== 'READY') ? 'REVIEW' : 'READY';
  const responseTemplates = buildResponseTemplates({ agent, channel, severity, status, tickets });
  const escalationMatrix = buildEscalationMatrix({ agent, severity, tickets });
  const safeCommands = [...new Set(tickets.filter(t => t.status !== 'READY').map(t => t.safeCommand))];
  if (!safeCommands.length) safeCommands.push(`node src/agent-tools/service-pilot-room.mjs --token ${agent.tokenId} --goal service --audience builders`);
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    channel,
    severity,
    status,
    generatedAt: now.toISOString(),
    tickets,
    responseTemplates,
    escalationMatrix,
    safeCommands,
    evidenceFiles: evidence.files.map(({ body, abs, ...rest }) => rest),
  };
}

function buildResponseTemplates({ agent, channel, severity, status, tickets }) {
  const blocker = tickets.find(t => t.status !== 'READY');
  const base = status === 'READY'
    ? `Support packet for ${agent.name} is READY. Use the local evidence path in the desk before any live endpoint, wallet, post, deploy, or broadcast action.`
    : `Support packet for ${agent.name} is ${status}. First blocker: ${blocker?.title || 'missing local evidence'}. Continue only with local repair commands.`;
  return [
    { audience: channel, subject: `${severity} support triage for ${agent.name}`, body: base },
    { audience: 'operator', subject: `Escalation boundary for Normie #${agent.tokenId}`, body: 'Do not ask support to sign, fund, bond, deploy, post, swap, claim, or broadcast. Prepare local receipts and escalate irreversible work to the operator.' },
    { audience: 'builder', subject: `Receipt request for Normie #${agent.tokenId}`, body: 'Attach the support-desk.json ticket id, evidence hash, and safe local command output before changing any live surface.' },
  ];
}

function buildEscalationMatrix({ agent, severity, tickets }) {
  const priorities = [...new Set(tickets.map(t => t.priority))].sort();
  return priorities.map(priority => ({
    priority,
    owner: priority === 'P0' ? 'operator' : priority === 'P1' ? 'builder' : 'owner',
    when: priority === 'P0' ? 'hard stop, outage, unsafe wording, or missing recovery under outage severity' : priority === 'P1' ? 'degraded service or missing operational proof' : 'handoff, recipient, or evidence gap follow-up',
    nextEvidence: `data/service-support-desks plus token ${agent.tokenId} local repair output`,
    liveBoundary: 'No signing, funding, Tool Pass bonding, Bankr submit, deploy, public post, or broadcast from this tool.',
    severity,
  }));
}

export function validateSupportDesk(packet) {
  const problems = [];
  if (!packet || !Array.isArray(packet.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!Array.isArray(lane.tickets) || !lane.tickets.length) problems.push(`no tickets for ${lane.tokenId}`);
    if (!Array.isArray(lane.responseTemplates) || !lane.responseTemplates.length) problems.push(`no response templates for ${lane.tokenId}`);
    if (!Array.isArray(lane.escalationMatrix) || !lane.escalationMatrix.length) problems.push(`no escalation matrix for ${lane.tokenId}`);
    for (const t of lane.tickets || []) if (!t.id || !t.title || !t.priority || !t.owner || !t.action) problems.push(`incomplete ticket for ${lane.tokenId}`);
    for (const cmd of lane.safeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return { ok: problems.length === 0, problems };
}

export function buildSupportDesk({ agents, selector, channel, severity, dataDir = DATA_DIR, outDir = DEFAULT_OUT, now = new Date() }) {
  const lanes = agents.map(row => {
    const agent = normalizeAgent(row);
    return buildSupportDeskLane({ agent, evidence: loadSupportEvidence({ tokenId: agent.tokenId, dataDir }), channel, severity, now });
  });
  const status = lanes.some(l => l.status === 'BLOCK') ? 'BLOCK' : lanes.some(l => l.status === 'REVIEW') ? 'REVIEW' : 'READY';
  const packet = {
    kind: 'normies-service-support-desk',
    selector,
    channel,
    severity,
    generatedAt: now.toISOString(),
    summary: { tokens: lanes.length, status, tickets: lanes.reduce((n, l) => n + l.tickets.length, 0), blockers: lanes.reduce((n, l) => n + l.tickets.filter(t => t.priority === 'P0').length, 0) },
    lanes,
    safety: { localOnly: true, noNetwork: true, noSigning: true, noDeployment: true, noPosting: true, noBroadcasts: true },
  };
  const validation = validateSupportDesk(packet);
  if (!validation.ok) throw new Error(`support desk failed validation: ${validation.problems.join('; ')}`);
  const dir = path.join(outDir, `${now.toISOString().slice(0, 10)}-${slug(selector)}-${channel}-${severity}`);
  writeArtifacts(dir, packet);
  return { dir, packet };
}

function writeArtifacts(dir, packet) {
  write(path.join(dir, 'support-desk.json'), JSON.stringify(packet, null, 2));
  const rows = ['tokenId,normieName,status,priority,ticketId,owner,evidencePath,action,safeCommand'];
  for (const lane of packet.lanes) for (const t of lane.tickets) rows.push([lane.tokenId, lane.normieName, lane.status, t.priority, t.id, t.owner, t.evidencePath || '', t.action, t.safeCommand].map(csv).join(','));
  write(path.join(dir, 'support-tickets.csv'), rows.join('\n') + '\n');
  write(path.join(dir, 'response-templates.md'), renderTemplates(packet));
  write(path.join(dir, 'escalation-matrix.md'), renderEscalations(packet));
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'safe-next-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'verify-support-desk.sh'), renderVerifier(packet), 0o755);
}

function renderReadme(packet) {
  const lines = [`# Normies Service Support Desk`, '', `Status: ${packet.summary.status}`, `Selector: ${packet.selector}`, `Channel: ${packet.channel}`, `Severity: ${packet.severity}`, '', '## Tickets'];
  for (const lane of packet.lanes) {
    lines.push('', `### ${lane.normieName} (#${lane.tokenId})`, `Status: ${lane.status}`);
    for (const t of lane.tickets) lines.push(`- ${t.priority} ${t.id}: ${t.title}. Safe command: ${t.safeCommand}`);
  }
  lines.push('', '## Safety boundary', 'This packet is local-only. It must not sign, fund, bond, deploy, post, submit Bankr, or broadcast.');
  return lines.join('\n') + '\n';
}
function renderTemplates(packet) {
  const lines = ['# Response Templates', ''];
  for (const lane of packet.lanes) for (const t of lane.responseTemplates) lines.push(`## ${lane.normieName}: ${t.subject}`, '', `Audience: ${t.audience}`, '', t.body, '');
  return lines.join('\n') + '\n';
}
function renderEscalations(packet) {
  const lines = ['# Escalation Matrix', '', '| Token | Priority | Owner | When | Next evidence | Live boundary |', '|---|---|---|---|---|---|'];
  for (const lane of packet.lanes) for (const e of lane.escalationMatrix) lines.push(`| ${lane.tokenId} | ${e.priority} | ${e.owner} | ${e.when} | ${e.nextEvidence} | ${e.liveBoundary} |`);
  return lines.join('\n') + '\n';
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return ['#!/usr/bin/env bash', 'set -euo pipefail', '# Local-only repair commands. Review before running.', ...cmds.map(c => `printf '%s\n' ${JSON.stringify(c)}`)].join('\n') + '\n';
}
function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies Service Support Desk</title><style>body{font-family:system-ui, sans-serif;max-width:1100px;margin:40px auto;padding:0 20px;background:#f7f4ee;color:#1e1e1e}section{border:1px solid #ccc;padding:16px;margin:16px 0;background:#fff}code{background:#eee;padding:2px 4px}</style></head><body><h1>Normies Service Support Desk</h1><p>Status <strong>${esc(packet.summary.status)}</strong>. Channel ${esc(packet.channel)}. Severity ${esc(packet.severity)}.</p>${packet.lanes.map(l => `<section><h2>${esc(l.normieName)} #${esc(l.tokenId)}: ${esc(l.status)}</h2><ul>${l.tickets.map(t => `<li><strong>${esc(t.priority)} ${esc(t.id)}</strong>: ${esc(t.title)}<br><code>${esc(t.safeCommand)}</code></li>`).join('')}</ul></section>`).join('')}<p>Local-only. No signing, funding, bonding, deploys, posts, Bankr submits, or broadcasts.</p></body></html>`;
}
function renderVerifier(packet) {
  const expectedHash = hashText(JSON.stringify(packet, null, 2));
  return `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e 'const fs=require("fs"),crypto=require("crypto"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("no lanes"); for (const l of p.lanes){ if(!["READY","REVIEW","BLOCK"].includes(l.status)) throw new Error("bad status"); if(!l.tickets?.length) throw new Error("missing tickets"); if(!l.responseTemplates?.length) throw new Error("missing templates"); } const h=crypto.createHash("sha256").update(JSON.stringify(p,null,2)).digest("hex"); if(h!==process.argv[2]) throw new Error("hash mismatch"); console.log("support desk verified", p.summary.status, p.summary.tickets);' "$DIR/support-desk.json" ${expectedHash}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }
  const rows = latestCensusRows();
  const { rows: selected, selector } = selectRows(opts, rows);
  const result = buildSupportDesk({ agents: selected, selector, channel: opts.channel, severity: opts.severity, outDir: opts.out, now: new Date() });
  if (opts.json) console.log(JSON.stringify({ outDir: result.dir, summary: result.packet.summary }, null, 2));
  else console.log(`Wrote service support desk: ${path.relative(ROOT, result.dir)} status=${result.packet.summary.status} tickets=${result.packet.summary.tickets}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(`service-support-desk failed: ${err.message}`); process.exit(1); });
}

#!/usr/bin/env node
/**
 * service-escalation-router.mjs - Offline escalation routing room for Normie services.
 *
 * Combines local service support, risk, observability, recovery, acceptance, release,
 * continuity, renewal, and change-request packets into an operator-facing routing room:
 * who needs to act, what evidence to attach, what local-only command to run next,
 * and what is forbidden until a human approves. Local only: no network calls, no
 * signing, no deploys, no posts, no payments, no transfers, and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-escalation-router.mjs --token 7593 --severity degraded
 *   node src/agent-tools/service-escalation-router.mjs --tokens 7593,294 --audience builder --json
 *   node src/agent-tools/service-escalation-router.mjs --recent 3 --mode handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-escalation-routers');
const MAX_TOKEN = 9999;
const SEVERITIES = new Set(['routine', 'degraded', 'blocked', 'handoff']);
const AUDIENCES = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const MODES = new Set(['service', 'handoff', 'support', 'release', 'renewal']);
const STATUS_RANK = { READY: 0, REVIEW: 1, ESCALATE: 2, BLOCK: 3 };
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

const EVIDENCE_SPECS = [
  ['support', 'service-support-desks', 'support-desk.json'],
  ['risk', 'service-risk-registers', 'risk-register.json'],
  ['observability', 'service-observability-rooms', 'observability-room.json'],
  ['recovery', 'service-recovery-rooms', 'recovery-room.json'],
  ['acceptance', 'service-acceptance-reviews', 'acceptance-review.json'],
  ['release', 'service-release-rooms', 'release-room.json'],
  ['continuity', 'service-continuity-briefs', 'continuity-brief.json'],
  ['renewal', 'service-renewal-rooms', 'renewal-room.json'],
  ['changeRequest', 'service-change-requests', 'change-request-room.json'],
  ['clientKit', 'service-client-kits', 'client-kit.json'],
  ['receiptStudio', 'service-receipt-studios', 'receipt-studio.json'],
  ['testbench', 'service-testbenches', 'service-testbench.json'],
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, severity: 'degraded', audience: 'operator', mode: 'service', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--severity') opts.severity = choice(requireValue(argv, ++i, a), SEVERITIES, '--severity');
    else if (a === '--audience') opts.audience = choice(requireValue(argv, ++i, a), AUDIENCES, '--audience');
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
  console.log(`Usage:\n  node src/agent-tools/service-escalation-router.mjs --token <tokenId> [--severity routine|degraded|blocked|handoff] [--audience owner|builder|operator|recipient|agent] [--mode service|handoff|support|release|renewal] [--out <dir>] [--json]\n  node src/agent-tools/service-escalation-router.mjs --tokens <id,id,...>\n  node src/agent-tools/service-escalation-router.mjs --recent <N>\n\nWrites an offline escalation routing room: escalation-router.json, README.md, escalation-route.md, escalation-route.csv, safe-escalation-commands.sh, index.html, and verify-escalation-router.sh. Local only: no network, no signing, no deployment, no posting, no payments, no transfers, and no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-escalation-router'; }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function rel(file) { return file ? path.relative(ROOT, file).replaceAll(path.sep, '/') : null; }
function rankStatus(s) { return STATUS_RANK[s] ?? 1; }
function worstStatus(values) { return values.sort((a, b) => rankStatus(b) - rankStatus(a))[0] || 'READY'; }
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

function latestMatching(baseDir, tokenId) {
  const token = String(tokenId);
  const name = safeList(baseDir).filter(n => n.includes(`token-${token}`) || (n.includes('tokens-') && n.split(/[^0-9]+/).includes(token)) || n.includes('recent-')).sort().at(-1);
  return name ? path.join(baseDir, name) : null;
}

export function evidenceSnapshot(tokenId, dataDir = DATA_DIR) {
  return EVIDENCE_SPECS.map(([kind, dirName, fileName]) => {
    const dir = latestMatching(path.join(dataDir, dirName), tokenId);
    const file = dir ? path.join(dir, fileName) : null;
    if (!file || !fs.existsSync(file)) return { kind, present: false, path: null, sha256: null, bytes: 0, status: 'MISSING', signals: [], unsafe: false };
    const body = readText(file);
    const json = readJson(file, null);
    const status = normalizeEvidenceStatus(json, body);
    return { kind, present: true, path: rel(file), sha256: hashText(body), bytes: Buffer.byteLength(body), status, signals: extractSignals(json, body, kind), unsafe: UNSAFE_RE.test(body) };
  });
}

function normalizeEvidenceStatus(json, body) {
  const raw = json?.status || json?.overallStatus || json?.decision || json?.lanes?.[0]?.status || json?.rooms?.[0]?.status || null;
  const upper = String(raw || '').toUpperCase();
  if (upper.includes('BLOCK') || upper.includes('REFUSE') || upper.includes('HOLD')) return 'BLOCK';
  if (upper.includes('ESCALATE')) return 'ESCALATE';
  if (upper.includes('REVIEW') || upper.includes('REPAIR')) return 'REVIEW';
  if (upper.includes('READY') || upper.includes('ACCEPT') || upper.includes('KEEP')) return 'READY';
  if (/\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/\bREVIEW\b|\bREPAIR\b/i.test(body)) return 'REVIEW';
  return 'READY';
}

function extractSignals(json, body, kind) {
  const signals = [];
  const text = JSON.stringify(json || {}).slice(0, 30000) || body.slice(0, 30000);
  const patterns = [
    [/missing evidence|missing proof|evidence gap/i, 'evidence_gap'],
    [/unsafe|hard stop|forbidden/i, 'safety_review'],
    [/incident|outage|recovery|degraded/i, 'recovery_attention'],
    [/recipient|handoff|acceptance/i, 'recipient_context'],
    [/support|ticket|escalat/i, 'support_context'],
    [/risk|mitigation|owner/i, 'risk_context'],
    [/release|cutover|rollback/i, 'release_context'],
  ];
  for (const [re, id] of patterns) if (re.test(text)) signals.push({ id, source: kind });
  return signals.slice(0, 6);
}

export function buildEscalationLane({ agent, evidence, severity, audience, mode, now }) {
  const missing = evidence.filter(e => !e.present).map(e => e.kind);
  const unsafeEvidence = evidence.filter(e => e.unsafe).map(e => e.path);
  const blockers = evidence.filter(e => e.present && e.status === 'BLOCK');
  const reviews = evidence.filter(e => e.present && e.status === 'REVIEW');
  const signalIds = [...new Set(evidence.flatMap(e => e.signals || []).map(s => s.id))];
  const baseStatuses = [];
  if (unsafeEvidence.length) baseStatuses.push('BLOCK');
  if (severity === 'blocked') baseStatuses.push('ESCALATE');
  if (blockers.length) baseStatuses.push('ESCALATE');
  if (missing.includes('risk') || missing.includes('support')) baseStatuses.push('REVIEW');
  if (reviews.length || signalIds.length) baseStatuses.push('REVIEW');
  if (!baseStatuses.length) baseStatuses.push('READY');
  const status = worstStatus(baseStatuses);
  const route = chooseRoute({ status, severity, audience, mode, missing, blockers, reviews, signalIds });
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    generatedAt: now.toISOString(),
    severity,
    audience,
    mode,
    status,
    route: route.route,
    routeReason: route.reason,
    headline: `${agent.name} escalation route: ${route.route}`,
    newVerb: `${audience}s can route ${agent.name}'s service issue to the right human with evidence before any live action`,
    missingEvidence: missing,
    unsafeEvidence,
    blockerEvidence: blockers.map(e => ({ kind: e.kind, path: e.path, status: e.status })),
    reviewEvidence: reviews.map(e => ({ kind: e.kind, path: e.path, status: e.status })),
    signals: signalIds,
    evidence,
    escalationMemo: buildMemo({ agent, route, status, severity, audience, mode, missing, blockers, reviews, signalIds }),
    contactPlan: buildContactPlan({ agent, route: route.route, audience, mode, severity, blockers, reviews, missing }),
    actionQueue: buildActionQueue({ agent, status, severity, audience, mode, missing, blockers, reviews }),
    safeCommands: buildSafeCommands({ agent, audience, mode, severity, missing }),
  };
}

function chooseRoute({ status, severity, audience, mode, missing, blockers, reviews, signalIds }) {
  if (status === 'BLOCK') return { route: 'DO_NOT_ROUTE_LIVE', reason: 'unsafe evidence language was found in local packets' };
  if (severity === 'blocked' || blockers.length) return { route: `ESCALATE_TO_${audience.toUpperCase()}`, reason: 'blocked evidence requires a human owner before live work' };
  if (missing.includes('support') || signalIds.includes('support_context')) return { route: 'OPEN_SUPPORT_REVIEW', reason: 'support context is missing or needs review' };
  if (missing.includes('risk') || signalIds.includes('risk_context')) return { route: 'OPEN_RISK_REVIEW', reason: 'risk ownership must be refreshed before action' };
  if (mode === 'release' || signalIds.includes('release_context')) return { route: 'HOLD_FOR_RELEASE_OWNER', reason: 'release or rollback evidence should be checked first' };
  if (mode === 'handoff' || signalIds.includes('recipient_context')) return { route: 'PREPARE_RECIPIENT_HANDOFF', reason: 'recipient-facing context exists and needs a clean packet' };
  if (reviews.length || severity === 'degraded') return { route: 'REVIEW_WITH_OPERATOR', reason: 'degraded or review evidence needs triage before acting' };
  return { route: 'READY_FOR_LOCAL_NEXT_STEP', reason: 'no block or review evidence found' };
}

function buildMemo({ agent, route, status, severity, audience, mode, missing, blockers, reviews, signalIds }) {
  const why = [
    `Status: ${status}`,
    `Route: ${route.route}`,
    `Reason: ${route.reason}`,
    `Severity: ${severity}`,
    `Mode: ${mode}`,
    `Audience: ${audience}`,
    missing.length ? `Missing evidence: ${missing.join(', ')}` : 'Missing evidence: none detected',
    blockers.length ? `Blocked packets: ${blockers.map(e => e.kind).join(', ')}` : 'Blocked packets: none detected',
    reviews.length ? `Review packets: ${reviews.map(e => e.kind).join(', ')}` : 'Review packets: none detected',
    signalIds.length ? `Signals: ${signalIds.join(', ')}` : 'Signals: none detected',
  ];
  return `${agent.name} service escalation memo\n${why.join('\n')}\nBoundary: local-only routing. No deploy, post, signing, payment, transfer, or broadcast is authorized by this packet.`;
}

function buildContactPlan({ agent, route, audience, mode, severity, blockers, reviews, missing }) {
  const primary = route.includes('RECIPIENT') ? 'recipient' : route.includes('RISK') ? 'operator' : route.includes('SUPPORT') ? 'builder' : audience;
  const attachments = [
    ...blockers.map(e => e.path).filter(Boolean),
    ...reviews.slice(0, 3).map(e => e.path).filter(Boolean),
  ];
  return [
    { step: 1, audience: primary, title: `Send ${agent.name} route summary`, include: ['escalation-route.md', 'escalation-router.json', ...attachments].slice(0, 6), messageDraft: `${agent.name} is routed as ${route} for ${mode} at ${severity} severity. Please review the attached local evidence before any live action.` },
    { step: 2, audience: 'operator', title: 'Verify hard-stop boundary', include: ['safe-escalation-commands.sh'], messageDraft: missing.length ? `Missing evidence remains: ${missing.join(', ')}.` : 'No required local evidence class is missing from this route.' },
  ];
}

function buildActionQueue({ agent, status, severity, audience, mode, missing, blockers, reviews }) {
  const queue = [];
  if (missing.includes('support')) queue.push({ priority: 1, status: 'REVIEW', title: 'Generate a support desk packet', command: `node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel operator --severity ${severity === 'handoff' ? 'handoff' : 'degraded'}` });
  if (missing.includes('risk')) queue.push({ priority: 2, status: 'REVIEW', title: 'Generate a risk register', command: `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${audience}` });
  if (mode === 'release' && missing.includes('release')) queue.push({ priority: 3, status: 'REVIEW', title: 'Generate a release room', command: `node src/agent-tools/service-release-room.mjs --token ${agent.tokenId} --train beta --audience ${audience}s` });
  for (const e of blockers.slice(0, 4)) queue.push({ priority: 10 + queue.length, status: 'ESCALATE', title: `Review blocked ${e.kind} evidence`, command: `node src/agent-tools/artifact-index.mjs --token ${agent.tokenId} --kind service --json` });
  for (const e of reviews.slice(0, 4)) queue.push({ priority: 20 + queue.length, status: 'REVIEW', title: `Refresh ${e.kind} evidence`, command: refreshCommandFor(agent.tokenId, e.kind, audience, mode, severity) });
  if (!queue.length && status === 'READY') queue.push({ priority: 1, status: 'READY', title: 'Freeze route evidence', command: `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${mode === 'release' ? 'service' : mode}` });
  if (!queue.length) queue.push({ priority: 1, status: 'REVIEW', title: 'Rebuild escalation router after evidence refresh', command: `node src/agent-tools/service-escalation-router.mjs --token ${agent.tokenId} --severity ${severity} --audience ${audience} --mode ${mode}` });
  return queue;
}

function refreshCommandFor(tokenId, kind, audience, mode, severity) {
  const map = {
    support: `node src/agent-tools/service-support-desk.mjs --token ${tokenId} --channel operator --severity ${severity === 'handoff' ? 'handoff' : 'degraded'}`,
    risk: `node src/agent-tools/service-risk-register.mjs --token ${tokenId} --stage operate --owner ${audience}`,
    observability: `node src/agent-tools/service-observability-room.mjs --token ${tokenId} --cadence daily --goal service`,
    recovery: `node src/agent-tools/service-recovery-room.mjs --token ${tokenId} --severity degraded`,
    acceptance: `node src/agent-tools/service-acceptance-review.mjs --token ${tokenId} --recipient ${audience} --mode ${mode === 'handoff' ? 'handoff' : 'operate'}`,
    release: `node src/agent-tools/service-release-room.mjs --token ${tokenId} --train beta --audience ${audience}s`,
    renewal: `node src/agent-tools/service-renewal-room.mjs --token ${tokenId} --cycle 30 --goal service --owner ${audience}`,
    changeRequest: `node src/agent-tools/service-change-request-room.mjs --token ${tokenId} --mode support --owner ${audience}`,
  };
  return map[kind] || `node src/agent-tools/artifact-index.mjs --token ${tokenId} --kind service --json`;
}

function buildSafeCommands({ agent, audience, mode, severity, missing }) {
  const cmds = [
    `node src/agent-tools/service-escalation-router.mjs --token ${agent.tokenId} --severity ${severity} --audience ${audience} --mode ${mode}`,
    `node src/agent-tools/artifact-index.mjs --token ${agent.tokenId} --kind service --json`,
    `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${mode === 'release' ? 'service' : mode}`,
  ];
  if (missing.includes('support')) cmds.push(`node src/agent-tools/service-support-desk.mjs --token ${agent.tokenId} --channel operator --severity degraded`);
  if (missing.includes('risk')) cmds.push(`node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner ${audience}`);
  return [...new Set(cmds)].filter(cmd => !UNSAFE_RE.test(cmd));
}

export function validateEscalationPacket(packet) {
  const errors = [];
  if (packet.schema !== 'normies.serviceEscalationRouter.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet.lanes || []) {
    if (!lane.tokenId) errors.push('lane tokenId required');
    if (!['READY', 'REVIEW', 'ESCALATE', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.actionQueue) || !lane.actionQueue.length) errors.push(`actionQueue required for ${lane.tokenId}`);
    if (!Array.isArray(lane.contactPlan) || !lane.contactPlan.length) errors.push(`contactPlan required for ${lane.tokenId}`);
    if ((lane.safeCommands || []).some(cmd => UNSAFE_RE.test(cmd))) errors.push(`unsafe command in ${lane.tokenId}`);
    if ((lane.evidence || []).some(e => e.unsafe)) errors.push(`unsafe evidence language in ${lane.tokenId}`);
  }
  return errors;
}

export function writeEscalationPacket(packet, outDir) {
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(packet.selector)}-${packet.mode}`);
  const errors = validateEscalationPacket(packet);
  if (errors.length) throw new Error(`Refusing to write invalid escalation router: ${errors.join('; ')}`);
  write(path.join(dir, 'escalation-router.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'escalation-route.md'), renderMarkdown(packet));
  write(path.join(dir, 'escalation-route.csv'), renderCsv(packet));
  write(path.join(dir, 'safe-escalation-commands.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-escalation-router.sh'), renderVerifier(), 0o755);
  return dir;
}

function renderReadme(packet) {
  return `# Normies service escalation router\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nStatus: ${packet.status}\n\nThis packet routes local service issues to the right human with evidence attached. It is local-only: no network calls, no signing, no deploys, no posts, no payments, no transfers, and no broadcasts.\n\nOpen \`index.html\`, read \`escalation-route.md\`, inspect \`escalation-router.json\`, or run:\n\n\`\`\`bash\n./verify-escalation-router.sh\n\`\`\`\n`;
}

function renderMarkdown(packet) {
  const lines = [`# Service escalation route`, '', `Status: ${packet.status}`, `Generated: ${packet.generatedAt}`, `Severity: ${packet.severity}`, `Audience: ${packet.audience}`, `Mode: ${packet.mode}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (${lane.tokenId})`, '', `Status: ${lane.status}`, `Route: ${lane.route}`, `Reason: ${lane.routeReason}`, '', '### Escalation memo', '', lane.escalationMemo, '', '### Contact plan');
    for (const item of lane.contactPlan) lines.push(`- ${item.step}. ${item.audience}: ${item.title} (${item.include.join(', ')})`);
    lines.push('', '### Action queue');
    for (const item of lane.actionQueue) lines.push(`- [${item.status}] ${item.title}: \`${item.command}\``);
    lines.push('', '### Evidence');
    for (const e of lane.evidence) lines.push(`- ${e.kind}: ${e.present ? e.status : 'MISSING'}${e.path ? ` (${e.path})` : ''}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'route', 'routeReason', 'missingEvidence', 'blockerEvidence', 'reviewEvidence', 'nextCommand']];
  for (const lane of packet.lanes) rows.push([lane.tokenId, lane.normieName, lane.status, lane.route, lane.routeReason, lane.missingEvidence.join(';'), lane.blockerEvidence.map(e => e.kind).join(';'), lane.reviewEvidence.map(e => e.kind).join(';'), lane.actionQueue[0]?.command || '']);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.safeCommands))];
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n# Local-only suggested commands. Review before running.\n${cmds.map(c => `echo ${JSON.stringify(c)}`).join('\n')}\n`;
}

function renderHtml(packet) {
  const cards = packet.lanes.map(l => `<section><h2>${esc(l.normieName)} #${esc(l.tokenId)}</h2><p><strong>${esc(l.status)}</strong> ${esc(l.route)}</p><p>${esc(l.routeReason)}</p><h3>Contact plan</h3><ul>${l.contactPlan.map(c => `<li>${esc(c.audience)}: ${esc(c.title)}</li>`).join('')}</ul><h3>Next actions</h3><ol>${l.actionQueue.map(a => `<li><strong>${esc(a.status)}</strong> ${esc(a.title)}<br><code>${esc(a.command)}</code></li>`).join('')}</ol><h3>Evidence</h3><ul>${l.evidence.map(e => `<li>${esc(e.kind)}: ${esc(e.present ? e.status : 'MISSING')} ${e.path ? `<code>${esc(e.path)}</code>` : ''}</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service escalation router</title><style>body{font-family:system-ui, sans-serif;background:#111;color:#e7e2d8;margin:2rem;line-height:1.45}section{border:1px solid #555;padding:1rem;margin:1rem 0;background:#181818}code{color:#c7b98b}a{color:#d8c27a}</style></head><body><h1>Normies service escalation router</h1><p>Status: <strong>${esc(packet.status)}</strong> Generated: ${esc(packet.generatedAt)}</p>${cards}</body></html>\n`;
}

function renderVerifier() {
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("escalation-router.json","utf8")); if(p.schema!=="normies.serviceEscalationRouter.v1") throw new Error("schema"); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("lanes"); for (const lane of p.lanes) { if(!lane.actionQueue?.length) throw new Error("missing actionQueue"); if(!lane.contactPlan?.length) throw new Error("missing contactPlan"); if((lane.safeCommands||[]).some(c=>/--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env/i.test(c))) throw new Error("unsafe command"); } console.log("OK service escalation router", p.lanes.length)'\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const now = new Date();
    const { rows, selector } = selectRows(opts, latestCensusRows());
    const lanes = rows.map(row => {
      const agent = normalizeAgent(row);
      return buildEscalationLane({ agent, evidence: evidenceSnapshot(agent.tokenId), severity: opts.severity, audience: opts.audience, mode: opts.mode, now });
    });
    const packet = { schema: 'normies.serviceEscalationRouter.v1', generatedAt: now.toISOString(), selector, severity: opts.severity, audience: opts.audience, mode: opts.mode, status: worstStatus(lanes.map(l => l.status)), lanes };
    const dir = writeEscalationPacket(packet, opts.out);
    const summary = { status: packet.status, selector, lanes: lanes.length, outputDir: rel(dir), routes: lanes.map(l => ({ tokenId: l.tokenId, status: l.status, route: l.route, nextCommand: l.actionQueue[0]?.command })) };
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else {
      console.log(`Service escalation router: ${packet.status}`);
      console.log(`Output: ${rel(dir)}`);
      for (const r of summary.routes) console.log(`- #${r.tokenId}: ${r.status} ${r.route}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

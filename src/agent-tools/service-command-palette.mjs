#!/usr/bin/env node
/**
 * service-command-palette.mjs - Offline command palette for Normie service operators.
 *
 * Scans generated local service packets, ranks the safest next local commands, and
 * writes a reviewable command palette so an owner, builder, operator, recipient,
 * or agent can choose the next runnable verb before any live work. Local only: no
 * network calls, no signing, no deployments, no posts, no payments, no transfers,
 * and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-command-palette.mjs --token 7593 --goal service
 *   node src/agent-tools/service-command-palette.mjs --tokens 7593,294 --audience builder --json
 *   node src/agent-tools/service-command-palette.mjs --recent 3 --focus repair
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-command-palettes');
const MAX_TOKEN = 9999;
const GOALS = new Set(['service', 'handoff', 'profile', 'conversation', 'activation']);
const AUDIENCES = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const FOCUSES = new Set(['next', 'repair', 'evidence', 'review', 'launch']);
const STATUS_RANK = { READY: 0, REVIEW: 1, REPAIR: 2, BLOCK: 3 };
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

const SERVICE_PACKET_SPECS = [
  { kind: 'testbench', dir: 'service-testbenches', file: 'service-testbench.json', command: token => `node src/agent-tools/service-testbench.mjs --token ${token} --goal service`, benefit: 'mock service endpoint behavior' },
  { kind: 'receiptStudio', dir: 'service-receipt-studios', file: 'receipt-studio.json', command: token => `node src/agent-tools/service-receipt-studio.mjs --token ${token} --goal service`, benefit: 'define consumer receipt fields' },
  { kind: 'clientKit', dir: 'service-client-kits', file: 'client-kit.json', command: token => `node src/agent-tools/service-client-kit.mjs --token ${token} --goal service`, benefit: 'validate client request and receipt fixtures' },
  { kind: 'deployPlan', dir: 'service-deploy-plans', file: 'deploy-plan.json', command: token => `node src/agent-tools/service-deploy-plan.mjs --token ${token} --goal service`, benefit: 'prepare canaries and rollback boundaries' },
  { kind: 'incidentDrill', dir: 'service-incident-drills', file: 'drill.json', command: token => `node src/agent-tools/service-incident-drill.mjs --token ${token} --goal service`, benefit: 'rehearse outage handling locally' },
  { kind: 'recoveryRoom', dir: 'service-recovery-rooms', file: 'recovery-room.json', command: token => `node src/agent-tools/service-recovery-room.mjs --token ${token} --severity degraded`, benefit: 'coordinate recovery evidence' },
  { kind: 'observability', dir: 'service-observability-rooms', file: 'observability-room.json', command: token => `node src/agent-tools/service-observability-room.mjs --token ${token} --cadence daily --goal service`, benefit: 'define signals and thresholds' },
  { kind: 'sloBoard', dir: 'service-slo-boards', file: 'slo-board.json', command: token => `node src/agent-tools/service-slo-board.mjs --token ${token} --tier beta --window 30d`, benefit: 'set SLO and alert ownership' },
  { kind: 'supportDesk', dir: 'service-support-desks', file: 'support-desk.json', command: token => `node src/agent-tools/service-support-desk.mjs --token ${token} --channel operator --severity degraded`, benefit: 'route support tickets' },
  { kind: 'riskRegister', dir: 'service-risk-registers', file: 'risk-register.json', command: token => `node src/agent-tools/service-risk-register.mjs --token ${token} --stage operate --owner operator`, benefit: 'rank service risks' },
  { kind: 'acceptanceReview', dir: 'service-acceptance-reviews', file: 'acceptance-review.json', command: token => `node src/agent-tools/service-acceptance-review.mjs --token ${token} --recipient builder --mode operate`, benefit: 'decide accept or repair' },
  { kind: 'releaseRoom', dir: 'service-release-rooms', file: 'release-room.json', command: token => `node src/agent-tools/service-release-room.mjs --token ${token} --train beta --audience builders`, benefit: 'package release evidence' },
  { kind: 'continuityBrief', dir: 'service-continuity-briefs', file: 'continuity-brief.json', command: token => `node src/agent-tools/service-continuity-brief.mjs --token ${token} --cadence daily`, benefit: 'checkpoint service continuity' },
  { kind: 'maintenanceCalendar', dir: 'service-maintenance-calendars', file: 'maintenance-calendar.json', command: token => `node src/agent-tools/service-maintenance-calendar.mjs --token ${token} --cadence weekly`, benefit: 'schedule recurring upkeep' },
  { kind: 'renewalRoom', dir: 'service-renewal-rooms', file: 'renewal-room.json', command: token => `node src/agent-tools/service-renewal-room.mjs --token ${token} --cycle 30 --goal service --owner operator`, benefit: 'decide keep repair or pause' },
  { kind: 'renewalDiff', dir: 'service-renewal-diffs', file: 'renewal-diff.json', command: token => `node src/agent-tools/service-renewal-diff.mjs --token ${token} --cycle 30 --goal service`, benefit: 'compare renewal changes' },
  { kind: 'escalationRouter', dir: 'service-escalation-routers', file: 'escalation-router.json', command: token => `node src/agent-tools/service-escalation-router.mjs --token ${token} --severity degraded --audience operator --mode service`, benefit: 'route issues to a human' },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'service', audience: 'operator', focus: 'next', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--audience') opts.audience = choice(requireValue(argv, ++i, a), AUDIENCES, '--audience');
    else if (a === '--focus') opts.focus = choice(requireValue(argv, ++i, a), FOCUSES, '--focus');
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
  console.log(`Usage:\n  node src/agent-tools/service-command-palette.mjs --token <tokenId> [--goal service|handoff|profile|conversation|activation] [--audience owner|builder|operator|recipient|agent] [--focus next|repair|evidence|review|launch] [--out <dir>] [--json]\n  node src/agent-tools/service-command-palette.mjs --tokens <id,id,...>\n  node src/agent-tools/service-command-palette.mjs --recent <N>\n\nWrites command-palette.json, README.md, command-palette.md, command-palette.csv, safe-command-palette.sh, index.html, and verify-command-palette.sh. Local only: no network, no signing, no deployment, no posting, no payments, no transfers, and no broadcasts.`);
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
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-command-palette'; }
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

export function packetInventory(tokenId, dataDir = DATA_DIR) {
  return SERVICE_PACKET_SPECS.map(spec => {
    const dir = latestMatching(path.join(dataDir, spec.dir), tokenId);
    const file = dir ? path.join(dir, spec.file) : null;
    if (!file || !fs.existsSync(file)) return { kind: spec.kind, present: false, path: null, sha256: null, bytes: 0, status: 'MISSING', signals: [], unsafe: false, defaultCommand: spec.command(tokenId), benefit: spec.benefit };
    const body = readText(file);
    const json = readJson(file, null);
    return { kind: spec.kind, present: true, path: rel(file), sha256: hashText(body), bytes: Buffer.byteLength(body), status: normalizePacketStatus(json, body), signals: extractSignals(json, body), unsafe: UNSAFE_RE.test(body), defaultCommand: spec.command(tokenId), benefit: spec.benefit };
  });
}

function normalizePacketStatus(json, body) {
  const raw = json?.status || json?.overallStatus || json?.decision || json?.lanes?.[0]?.status || json?.rooms?.[0]?.status || json?.route || '';
  const upper = String(raw).toUpperCase();
  if (upper.includes('BLOCK') || upper.includes('REFUSE') || upper.includes('HOLD')) return 'BLOCK';
  if (upper.includes('REPAIR')) return 'REPAIR';
  if (upper.includes('REVIEW') || upper.includes('ESCALATE')) return 'REVIEW';
  if (upper.includes('READY') || upper.includes('ACCEPT') || upper.includes('KEEP')) return 'READY';
  if (/\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/\bREPAIR\b/i.test(body)) return 'REPAIR';
  if (/\bREVIEW\b|\bESCALATE\b/i.test(body)) return 'REVIEW';
  return 'READY';
}

function extractSignals(json, body) {
  const text = JSON.stringify(json || {}).slice(0, 30000) || body.slice(0, 30000);
  const patterns = [
    [/missing evidence|missing proof|evidence gap/i, 'evidence_gap'],
    [/unsafe|hard stop|forbidden/i, 'safety_review'],
    [/repair|stale|refresh/i, 'repair_needed'],
    [/support|ticket|escalat/i, 'support_context'],
    [/release|rollback|cutover/i, 'release_context'],
    [/recipient|handoff|acceptance/i, 'recipient_context'],
    [/monitor|alert|observability|SLO/i, 'monitoring_context'],
  ];
  return patterns.filter(([re]) => re.test(text)).map(([, id]) => id).slice(0, 8);
}

export function buildPaletteLane({ agent, inventory, goal, audience, focus, now }) {
  const unsafePackets = inventory.filter(p => p.unsafe).map(p => p.path);
  const missing = inventory.filter(p => !p.present).map(p => p.kind);
  const blocks = inventory.filter(p => p.present && p.status === 'BLOCK');
  const repairs = inventory.filter(p => p.status === 'REPAIR');
  const reviews = inventory.filter(p => p.status === 'REVIEW');
  const signals = [...new Set(inventory.flatMap(p => p.signals || []))];
  const statuses = [];
  if (unsafePackets.length || blocks.length) statuses.push('BLOCK');
  if (repairs.length || focus === 'repair') statuses.push('REPAIR');
  if (reviews.length || missing.length || signals.length || focus === 'review') statuses.push('REVIEW');
  if (!statuses.length) statuses.push('READY');
  const status = worstStatus(statuses);
  const commands = rankCommands({ agent, inventory, goal, audience, focus, status, missing, blocks, repairs, reviews });
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    generatedAt: now.toISOString(),
    goal,
    audience,
    focus,
    status,
    headline: `${agent.name} command palette: ${status}`,
    newVerb: `${audience}s can choose the next safe local command for ${agent.name} before live service work`,
    missingPackets: missing,
    unsafePackets,
    signals,
    packetInventory: inventory,
    commandCards: commands,
    topCommand: commands[0]?.command || null,
    operatorNote: buildOperatorNote({ agent, status, goal, audience, focus, missing, blocks, repairs, reviews, signals }),
  };
}

function rankCommands({ agent, inventory, goal, audience, focus, status, missing, blocks, repairs, reviews }) {
  const cards = [];
  const add = (priority, state, title, command, reason, evidence = []) => {
    if (UNSAFE_RE.test(command)) return;
    cards.push({ priority, state, title, command, reason, evidence, localOnly: true, forbiddenUntilApproval: ['signing', 'payments', 'transfers', 'deployments', 'public posts', 'broadcasts'] });
  };
  for (const p of blocks.slice(0, 4)) add(1 + cards.length, 'BLOCK', `Inspect blocked ${p.kind} packet`, `node src/agent-tools/artifact-index.mjs --token ${agent.tokenId} --kind service --json`, 'blocked local evidence must be reviewed before any live action', [p.path].filter(Boolean));
  for (const p of repairs.slice(0, 5)) add(10 + cards.length, 'REPAIR', `Refresh ${p.kind}`, commandForKind(agent.tokenId, p.kind, audience, goal), `${p.kind} reports repair or stale evidence`, [p.path].filter(Boolean));
  for (const p of reviews.slice(0, 5)) add(20 + cards.length, 'REVIEW', `Review ${p.kind}`, commandForKind(agent.tokenId, p.kind, audience, goal), `${p.kind} needs human or owner review`, [p.path].filter(Boolean));
  if (focus === 'evidence' || missing.length) {
    for (const kind of missing.slice(0, 6)) add(30 + cards.length, 'MISSING', `Generate missing ${kind}`, commandForKind(agent.tokenId, kind, audience, goal), `${kind} packet is missing from the local service bundle`);
  }
  if (focus === 'launch') add(40, 'REVIEW', 'Run launch gate before any public surface', `node src/agent-tools/launch-gate.mjs --token ${agent.tokenId} --goal ${goal === 'service' ? 'service' : goal}`, 'launch focus requires a local gate before posts or deploys');
  add(50, status === 'READY' ? 'READY' : 'REVIEW', 'Open service escalation router', `node src/agent-tools/service-escalation-router.mjs --token ${agent.tokenId} --severity degraded --audience ${audience} --mode service`, 'route owner-visible issues to the correct human with evidence');
  add(60, 'READY', 'Freeze the current evidence bundle', `node src/agent-tools/evidence-locker.mjs --token ${agent.tokenId} --goal ${goal}`, 'hash current local packets before handoff or repair');
  add(70, 'READY', 'Rebuild this command palette', `node src/agent-tools/service-command-palette.mjs --token ${agent.tokenId} --goal ${goal} --audience ${audience} --focus ${focus}`, 'refresh the command menu after running another local packet');
  return dedupeCards(cards).sort((a, b) => a.priority - b.priority).slice(0, 12);
}

function commandForKind(tokenId, kind, audience, goal) {
  const spec = SERVICE_PACKET_SPECS.find(s => s.kind === kind);
  if (spec) return spec.command(tokenId);
  if (kind === 'artifactIndex') return `node src/agent-tools/artifact-index.mjs --token ${tokenId} --kind service --json`;
  return `node src/agent-tools/artifact-runway.mjs --token ${tokenId} --goal ${goal || 'service'}`;
}
function dedupeCards(cards) {
  const seen = new Set();
  return cards.filter(c => { const k = c.command; if (seen.has(k)) return false; seen.add(k); return true; });
}

function buildOperatorNote({ agent, status, goal, audience, focus, missing, blocks, repairs, reviews, signals }) {
  return [
    `${agent.name} command palette`,
    `Status: ${status}`,
    `Goal: ${goal}`,
    `Audience: ${audience}`,
    `Focus: ${focus}`,
    missing.length ? `Missing packets: ${missing.join(', ')}` : 'Missing packets: none detected',
    blocks.length ? `Blocked packets: ${blocks.map(p => p.kind).join(', ')}` : 'Blocked packets: none detected',
    repairs.length ? `Repair packets: ${repairs.map(p => p.kind).join(', ')}` : 'Repair packets: none detected',
    reviews.length ? `Review packets: ${reviews.map(p => p.kind).join(', ')}` : 'Review packets: none detected',
    signals.length ? `Signals: ${signals.join(', ')}` : 'Signals: none detected',
    'Boundary: local-only command selection. No live action is authorized by this packet.',
  ].join('\n');
}

export function validateCommandPalette(packet) {
  const errors = [];
  if (packet.schema !== 'normies.serviceCommandPalette.v1') errors.push('schema mismatch');
  if (!Array.isArray(packet.lanes) || !packet.lanes.length) errors.push('lanes required');
  for (const lane of packet.lanes || []) {
    if (!lane.tokenId) errors.push('lane tokenId required');
    if (!['READY', 'REVIEW', 'REPAIR', 'BLOCK'].includes(lane.status)) errors.push(`invalid status for ${lane.tokenId}`);
    if (!Array.isArray(lane.commandCards) || !lane.commandCards.length) errors.push(`commandCards required for ${lane.tokenId}`);
    if ((lane.commandCards || []).some(c => UNSAFE_RE.test(c.command || ''))) errors.push(`unsafe command in ${lane.tokenId}`);
    if ((lane.packetInventory || []).some(p => p.unsafe)) errors.push(`unsafe packet language in ${lane.tokenId}`);
  }
  return errors;
}

export function writeCommandPalette(packet, outDir) {
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(packet.selector)}-${packet.goal}`);
  const errors = validateCommandPalette(packet);
  if (errors.length) throw new Error(`Refusing to write invalid command palette: ${errors.join('; ')}`);
  write(path.join(dir, 'command-palette.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'README.md'), renderReadme(packet));
  write(path.join(dir, 'command-palette.md'), renderMarkdown(packet));
  write(path.join(dir, 'command-palette.csv'), renderCsv(packet));
  write(path.join(dir, 'safe-command-palette.sh'), renderCommands(packet), 0o755);
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'verify-command-palette.sh'), renderVerifier(), 0o755);
  return dir;
}

function renderReadme(packet) {
  return `# Normies service command palette\n\nGenerated: ${packet.generatedAt}\nSelector: ${packet.selector}\nStatus: ${packet.status}\n\nThis packet ranks the next safe local commands for a Normie service workflow. It is local-only: no network calls, no signing, no deploys, no posts, no payments, no transfers, and no broadcasts.\n\nOpen \`index.html\`, read \`command-palette.md\`, inspect \`command-palette.json\`, or run:\n\n\`\`\`bash\n./verify-command-palette.sh\n\`\`\`\n`;
}

function renderMarkdown(packet) {
  const lines = [`# Service command palette`, '', `Status: ${packet.status}`, `Generated: ${packet.generatedAt}`, `Goal: ${packet.goal}`, `Audience: ${packet.audience}`, `Focus: ${packet.focus}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (${lane.tokenId})`, '', `Status: ${lane.status}`, '', '### Operator note', '', lane.operatorNote, '', '### Command cards');
    for (const c of lane.commandCards) lines.push(`- [${c.state}] P${c.priority} ${c.title}: \`${c.command}\``, `  - Reason: ${c.reason}`);
    lines.push('', '### Packet inventory');
    for (const p of lane.packetInventory) lines.push(`- ${p.kind}: ${p.present ? p.status : 'MISSING'}${p.path ? ` (${p.path})` : ''}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'status', 'priority', 'state', 'title', 'command', 'reason', 'evidence']];
  for (const lane of packet.lanes) for (const c of lane.commandCards) rows.push([lane.tokenId, lane.normieName, lane.status, c.priority, c.state, c.title, c.command, c.reason, (c.evidence || []).join(';')]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderCommands(packet) {
  const cmds = [...new Set(packet.lanes.flatMap(l => l.commandCards.map(c => c.command)))].filter(c => !UNSAFE_RE.test(c));
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/../../.."\n# Local-only command palette. Review before running any command.\n${cmds.map(c => `echo ${JSON.stringify(c)}`).join('\n')}\n`;
}
function renderHtml(packet) {
  const cards = packet.lanes.map(l => `<section><h2>${esc(l.normieName)} #${esc(l.tokenId)}</h2><p><strong>${esc(l.status)}</strong> ${esc(l.goal)} for ${esc(l.audience)}</p><pre>${esc(l.operatorNote)}</pre><h3>Commands</h3><ol>${l.commandCards.map(c => `<li><strong>${esc(c.state)}</strong> ${esc(c.title)}<br><code>${esc(c.command)}</code><br>${esc(c.reason)}</li>`).join('')}</ol><h3>Packet inventory</h3><ul>${l.packetInventory.map(p => `<li>${esc(p.kind)}: ${esc(p.present ? p.status : 'MISSING')} ${p.path ? `<code>${esc(p.path)}</code>` : ''}</li>`).join('')}</ul></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies service command palette</title><style>body{font-family:system-ui,sans-serif;background:#111;color:#e7e2d8;margin:2rem;line-height:1.45}section{border:1px solid #555;padding:1rem;margin:1rem 0;background:#181818}code{color:#c7b98b}pre{white-space:pre-wrap;background:#0b0b0b;padding:.75rem}a{color:#d8c27a}</style></head><body><h1>Normies service command palette</h1><p>Status: <strong>${esc(packet.status)}</strong> Generated: ${esc(packet.generatedAt)}</p>${cards}</body></html>\n`;
}
function renderVerifier() {
  return `#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("command-palette.json","utf8")); if(p.schema!=="normies.serviceCommandPalette.v1") throw new Error("schema"); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("lanes"); for (const lane of p.lanes) { if(!lane.commandCards?.length) throw new Error("missing commandCards"); for (const card of lane.commandCards) if(/--live\\b|--send\\b|--broadcast|PRIVATE_KEY|wallet\\.env/i.test(card.command)) throw new Error("unsafe command"); } console.log("OK service command palette", p.lanes.length)'\n`;
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const now = new Date();
    const { rows, selector } = selectRows(opts, latestCensusRows());
    const lanes = rows.map(row => {
      const agent = normalizeAgent(row);
      return buildPaletteLane({ agent, inventory: packetInventory(agent.tokenId), goal: opts.goal, audience: opts.audience, focus: opts.focus, now });
    });
    const packet = { schema: 'normies.serviceCommandPalette.v1', generatedAt: now.toISOString(), selector, goal: opts.goal, audience: opts.audience, focus: opts.focus, status: worstStatus(lanes.map(l => l.status)), lanes };
    const dir = writeCommandPalette(packet, opts.out);
    const summary = { status: packet.status, selector, lanes: lanes.length, outputDir: rel(dir), commands: lanes.map(l => ({ tokenId: l.tokenId, status: l.status, topCommand: l.topCommand })) };
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else {
      console.log(`Service command palette: ${packet.status}`);
      console.log(`Output: ${rel(dir)}`);
      for (const c of summary.commands) console.log(`- #${c.tokenId}: ${c.status} ${c.topCommand}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

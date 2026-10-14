#!/usr/bin/env node
/**
 * service-audit-trail.mjs - Offline service evidence audit trail for Normie services.
 *
 * Scans local generated service packets, hashes each receipt file, derives status
 * transitions, and writes Markdown/HTML/JSON/CSV plus verifier and safe command
 * packet. Local only: no network calls, no signing, no deploys, no posts, no
 * transfers, no payments, and no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/service-audit-trail.mjs --token 7593 --scope service
 *   node src/agent-tools/service-audit-trail.mjs --tokens 7593,294 --audience builder --json
 *   node src/agent-tools/service-audit-trail.mjs --recent 3 --since-days 30
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'service-audit-trails');
const MAX_TOKEN = 9999;
const SCOPES = new Set(['service', 'handoff', 'activation', 'profile', 'conversation', 'all']);
const AUDIENCES = new Set(['owner', 'builder', 'operator', 'recipient', 'agent']);
const STATUS_RANK = { READY: 0, REVIEW: 1, REPAIR: 2, BLOCK: 3, MISSING: 4 };
const UNSAFE_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

const SERVICE_DIRS = [
  ['service-testbenches', 'service-testbench.json', 'testbench'],
  ['service-receipt-studios', 'receipt-studio.json', 'receiptStudio'],
  ['service-client-kits', 'client-kit.json', 'clientKit'],
  ['service-deploy-plans', 'deploy-plan.json', 'deployPlan'],
  ['service-incident-drills', 'drill.json', 'incidentDrill'],
  ['service-recovery-rooms', 'recovery-room.json', 'recoveryRoom'],
  ['service-cutover-rooms', 'cutover-room.json', 'cutoverRoom'],
  ['service-observability-rooms', 'observability-room.json', 'observability'],
  ['service-slo-boards', 'slo-board.json', 'sloBoard'],
  ['service-operator-handoffs', 'operator-handoff.json', 'operatorHandoff'],
  ['service-pilot-rooms', 'pilot-room.json', 'pilotRoom'],
  ['service-risk-registers', 'risk-register.json', 'riskRegister'],
  ['service-acceptance-reviews', 'acceptance-review.json', 'acceptanceReview'],
  ['service-support-desks', 'support-desk.json', 'supportDesk'],
  ['service-change-requests', 'change-requests.json', 'changeRequests'],
  ['service-release-rooms', 'release-room.json', 'releaseRoom'],
  ['service-retrospective-rooms', 'retrospective-room.json', 'retrospective'],
  ['service-experiment-roadmaps', 'experiment-roadmap.json', 'experimentRoadmap'],
  ['service-continuity-briefs', 'continuity-brief.json', 'continuityBrief'],
  ['service-maintenance-calendars', 'maintenance-calendar.json', 'maintenanceCalendar'],
  ['service-renewal-rooms', 'renewal-room.json', 'renewalRoom'],
  ['service-renewal-diffs', 'renewal-diff.json', 'renewalDiff'],
  ['service-escalation-routers', 'escalation-router.json', 'escalationRouter'],
  ['service-command-palettes', 'command-palette.json', 'commandPalette'],
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, sinceDays: 90, scope: 'service', audience: 'operator', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--since-days') opts.sinceDays = parsePositiveInt(requireValue(argv, ++i, a), '--since-days', 3650);
    else if (a === '--scope') opts.scope = choice(requireValue(argv, ++i, a), SCOPES, '--scope');
    else if (a === '--audience') opts.audience = choice(requireValue(argv, ++i, a), AUDIENCES, '--audience');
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
  console.log(`Usage:\n  node src/agent-tools/service-audit-trail.mjs --token <tokenId> [--scope service|handoff|activation|profile|conversation|all] [--audience owner|builder|operator|recipient|agent] [--since-days 90] [--out <dir>] [--json]\n  node src/agent-tools/service-audit-trail.mjs --tokens <id,id,...>\n  node src/agent-tools/service-audit-trail.mjs --recent <N>\n\nWrites audit-trail.json, audit-trail.md, audit-trail.csv, index.html, safe-audit-commands.sh, and verify-audit-trail.sh. Local only: no network, no signing, no deployment, no posting, no payments, no transfers, and no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha(text) { return createHash('sha256').update(text).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 140) || 'service-audit-trail'; }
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

function matchesToken(dirname, tokenId) {
  const token = String(tokenId);
  return dirname.includes(`token-${token}`) || (dirname.includes('tokens-') && dirname.split(/[^0-9]+/).includes(token)) || dirname.includes('recent-');
}
function normalizeStatus(json, body) {
  const raw = json?.status || json?.overallStatus || json?.decision || json?.route || json?.lanes?.[0]?.status || json?.rooms?.[0]?.status || '';
  const upper = String(raw).toUpperCase();
  if (upper.includes('BLOCK') || upper.includes('REFUSE') || upper.includes('HOLD')) return 'BLOCK';
  if (upper.includes('REPAIR')) return 'REPAIR';
  if (upper.includes('REVIEW') || upper.includes('ESCALATE')) return 'REVIEW';
  if (upper.includes('READY') || upper.includes('ACCEPT') || upper.includes('KEEP') || upper.includes('GO')) return 'READY';
  if (/\bBLOCK\b/i.test(body)) return 'BLOCK';
  if (/\bREPAIR\b/i.test(body)) return 'REPAIR';
  if (/\bREVIEW\b|\bESCALATE\b/i.test(body)) return 'REVIEW';
  return 'READY';
}
function extractSummary(json, body) {
  const candidates = [json?.headline, json?.summary, json?.title, json?.newVerb, json?.recipientUpdate, json?.operatorNote].filter(Boolean);
  if (candidates.length) {
    const first = candidates[0];
    return (typeof first === 'string' ? first : JSON.stringify(first)).slice(0, 220);
  }
  const schema = json?.schema || json?.kind;
  if (schema) return String(schema).slice(0, 220);
  const line = body.split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('{') && !s.startsWith('['));
  return (line || 'local service receipt').slice(0, 220);
}

export function collectAuditEntries({ tokenId, dataDir = DATA_DIR, sinceDays = 90 }) {
  const cutoff = Date.now() - sinceDays * 24 * 60 * 60 * 1000;
  const entries = [];
  for (const [dirName, preferredFile, kind] of SERVICE_DIRS) {
    const base = path.join(dataDir, dirName);
    for (const child of safeList(base)) {
      if (!matchesToken(child, tokenId)) continue;
      const dir = path.join(base, child);
      let file = path.join(dir, preferredFile);
      if (!fs.existsSync(file)) {
        const candidate = safeList(dir).filter(f => f.endsWith('.json')).sort().at(-1);
        if (!candidate) continue;
        file = path.join(dir, candidate);
      }
      const stat = fs.statSync(file);
      if (stat.mtimeMs < cutoff) continue;
      const body = readText(file);
      const json = readJson(file, null);
      entries.push({
        kind,
        directoryKind: dirName,
        path: rel(file),
        generatedDir: rel(dir),
        modifiedAt: stat.mtime.toISOString(),
        bytes: stat.size,
        sha256: sha(body),
        status: normalizeStatus(json, body),
        unsafe: UNSAFE_RE.test(body),
        summary: extractSummary(json, body),
      });
    }
  }
  return entries.sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt) || a.kind.localeCompare(b.kind));
}

function worstStatus(statuses) {
  return statuses.sort((a, b) => (STATUS_RANK[b] ?? 1) - (STATUS_RANK[a] ?? 1))[0] || 'REVIEW';
}
function buildTransitions(entries) {
  const transitions = [];
  let prior = null;
  for (const e of entries) {
    if (!prior || prior.status !== e.status) transitions.push({ at: e.modifiedAt, from: prior?.status || null, to: e.status, kind: e.kind, path: e.path });
    prior = e;
  }
  return transitions;
}
function buildGaps(entries, tokenId) {
  const present = new Set(entries.map(e => e.kind));
  const core = [
    ['testbench', `node src/agent-tools/service-testbench.mjs --token ${tokenId} --goal service`],
    ['receiptStudio', `node src/agent-tools/service-receipt-studio.mjs --token ${tokenId} --goal service`],
    ['clientKit', `node src/agent-tools/service-client-kit.mjs --token ${tokenId} --goal service`],
    ['observability', `node src/agent-tools/service-observability-room.mjs --token ${tokenId} --cadence daily --goal service`],
    ['riskRegister', `node src/agent-tools/service-risk-register.mjs --token ${tokenId} --stage operate --owner operator`],
    ['supportDesk', `node src/agent-tools/service-support-desk.mjs --token ${tokenId} --channel operator --severity degraded`],
    ['continuityBrief', `node src/agent-tools/service-continuity-brief.mjs --token ${tokenId} --cadence daily`],
  ];
  return core.filter(([kind]) => !present.has(kind)).map(([kind, command]) => ({ kind, status: 'MISSING', command, reason: `${kind} receipt is absent from the audit window` }));
}

export function buildAuditLane({ agent, entries, sinceDays, scope, audience, now }) {
  const unsafeEntries = entries.filter(e => e.unsafe).map(e => e.path);
  const gaps = buildGaps(entries, agent.tokenId);
  const statuses = entries.map(e => e.status);
  if (unsafeEntries.length) statuses.push('BLOCK');
  if (!entries.length) statuses.push('REVIEW');
  else if (gaps.length) statuses.push('REVIEW');
  const status = worstStatus(statuses);
  const transitions = buildTransitions(entries);
  const counts = entries.reduce((acc, e) => { acc[e.status] = (acc[e.status] || 0) + 1; acc.total += 1; return acc; }, { total: 0, READY: 0, REVIEW: 0, REPAIR: 0, BLOCK: 0 });
  const commands = [
    `node src/agent-tools/service-audit-trail.mjs --token ${agent.tokenId} --scope ${scope} --audience ${audience} --since-days ${sinceDays}`,
    ...gaps.slice(0, 6).map(g => g.command),
    status === 'BLOCK' ? `node src/agent-tools/service-risk-register.mjs --token ${agent.tokenId} --stage operate --owner operator` : `node src/agent-tools/service-command-palette.mjs --token ${agent.tokenId} --goal service --audience ${audience}`,
  ].filter(cmd => !UNSAFE_RE.test(cmd));
  return {
    tokenId: agent.tokenId,
    normieName: agent.name,
    type: agent.type,
    agentId: agent.agentId,
    operator: agent.operator,
    missingFromCensus: agent.missingFromCensus,
    generatedAt: now.toISOString(),
    status,
    sinceDays,
    scope,
    audience,
    headline: `${agent.name} service audit trail is ${status}`,
    newVerb: `${audience}s can audit service evidence changes for ${agent.name} before trusting a handoff, support response, or service update`,
    counts,
    firstReceiptAt: entries[0]?.modifiedAt || null,
    latestReceiptAt: entries.at(-1)?.modifiedAt || null,
    transitions,
    gaps,
    unsafeEntries,
    entries,
    safeCommands: commands,
    recipientNote: `${agent.name} has ${counts.total} local service receipts in the last ${sinceDays} days, ${transitions.length} status transitions, and ${gaps.length} missing core receipt classes. No live action is required to verify this trail.`,
  };
}

export function validateAuditTrail(packet) {
  const problems = [];
  if (!packet || packet.schema !== 'normies.serviceAuditTrail.v1') problems.push('bad schema');
  if (!Array.isArray(packet?.lanes) || !packet.lanes.length) problems.push('no lanes');
  for (const lane of packet?.lanes || []) {
    if (!['READY', 'REVIEW', 'REPAIR', 'BLOCK'].includes(lane.status)) problems.push(`bad status for ${lane.tokenId}`);
    if (!lane.newVerb) problems.push(`missing new verb for ${lane.tokenId}`);
    if (!Array.isArray(lane.entries)) problems.push(`missing entries for ${lane.tokenId}`);
    for (const e of lane.entries || []) {
      if (!e.path || !e.sha256 || !e.modifiedAt) problems.push(`bad entry for ${lane.tokenId}`);
      if (e.unsafe) problems.push(`unsafe entry for ${lane.tokenId}: ${e.path}`);
    }
    for (const cmd of lane.safeCommands || []) if (UNSAFE_RE.test(cmd)) problems.push(`unsafe command for ${lane.tokenId}: ${cmd}`);
  }
  return problems;
}

function renderMarkdown(packet) {
  const lines = [`# Service audit trail`, '', `Generated: ${packet.generatedAt}`, `Scope: ${packet.scope}`, `Audience: ${packet.audience}`, `Since days: ${packet.sinceDays}`, '', `Status: ${packet.status}`, ''];
  for (const lane of packet.lanes) {
    lines.push(`## ${lane.normieName} (#${lane.tokenId})`, '', `Status: ${lane.status}`, '', lane.newVerb, '', lane.recipientNote, '', '### Status counts', '', `READY: ${lane.counts.READY} | REVIEW: ${lane.counts.REVIEW} | REPAIR: ${lane.counts.REPAIR} | BLOCK: ${lane.counts.BLOCK} | Total: ${lane.counts.total}`, '', '### Transitions');
    for (const t of lane.transitions) lines.push(`- ${t.at}: ${t.from || 'START'} -> ${t.to} via ${t.kind} (${t.path})`);
    if (!lane.transitions.length) lines.push('- none');
    lines.push('', '### Missing core receipts');
    for (const g of lane.gaps) lines.push(`- ${g.kind}: ${g.command}`);
    if (!lane.gaps.length) lines.push('- none');
    lines.push('', '### Receipts');
    for (const e of lane.entries) lines.push(`- **${e.status} ${e.kind}** ${e.modifiedAt} ${e.path} sha256=${e.sha256.slice(0, 16)} ${e.summary}`);
    if (!lane.entries.length) lines.push('- none found in audit window');
    lines.push('', '### Safe commands');
    for (const cmd of lane.safeCommands) lines.push(`- ${cmd}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
function renderCsv(packet) {
  const rows = [['tokenId', 'normieName', 'laneStatus', 'receiptKind', 'receiptStatus', 'modifiedAt', 'path', 'sha256', 'bytes', 'summary']];
  for (const lane of packet.lanes) for (const e of lane.entries) rows.push([lane.tokenId, lane.normieName, lane.status, e.kind, e.status, e.modifiedAt, e.path, e.sha256, e.bytes, e.summary]);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}
function renderHtml(packet) {
  const laneCards = packet.lanes.map(lane => `<section><h2>${esc(lane.normieName)} (#${esc(lane.tokenId)})</h2><p><strong>Status:</strong> ${esc(lane.status)}</p><p>${esc(lane.recipientNote)}</p><h3>Transitions</h3><ul>${lane.transitions.map(t => `<li>${esc(t.at)}: ${esc(t.from || 'START')} to ${esc(t.to)} via ${esc(t.kind)}</li>`).join('') || '<li>none</li>'}</ul><h3>Receipts</h3><table><thead><tr><th>Kind</th><th>Status</th><th>Modified</th><th>Path</th><th>Hash</th></tr></thead><tbody>${lane.entries.map(e => `<tr><td>${esc(e.kind)}</td><td>${esc(e.status)}</td><td>${esc(e.modifiedAt)}</td><td>${esc(e.path)}</td><td>${esc(e.sha256.slice(0, 16))}</td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Service audit trail</title><style>body{font-family:system-ui,sans-serif;margin:2rem;max-width:1100px;background:#111;color:#eee}section{border:1px solid #444;padding:1rem;margin:1rem 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:.35rem;text-align:left}code{color:#ddd}</style></head><body><h1>Service audit trail</h1><p>Status: ${esc(packet.status)}. Generated ${esc(packet.generatedAt)}.</p>${laneCards}</body></html>\n`;
}
function renderSafeCommands(packet) {
  const commands = [...new Set(packet.lanes.flatMap(l => l.safeCommands || []))];
  return `#!/usr/bin/env bash\nset -euo pipefail\n# Local-only audit commands. Review before running. No signing, deploy, post, transfer, payment, or broadcast commands are included.\n${commands.map(c => `printf '%s\\n' ${JSON.stringify(c)}`).join('\n')}\n`;
}
function renderVerifier(packet) {
  return `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nnode -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(p.schema!=="normies.serviceAuditTrail.v1") throw new Error("bad schema"); if(!Array.isArray(p.lanes)||!p.lanes.length) throw new Error("no lanes"); for (const lane of p.lanes) { if(!lane.newVerb) throw new Error("missing newVerb"); for (const e of lane.entries||[]) { if(!e.sha256||!e.path) throw new Error("bad entry"); if(e.unsafe) throw new Error("unsafe entry "+e.path); } for (const cmd of lane.safeCommands||[]) if(/PRIVATE_KEY|NET_PRIVATE_KEY|wallet\\.env|--broadcast|--send\\b|--live\\b|tweet now|post now|deploy now|buy now|sell now/i.test(cmd)) throw new Error("unsafe command"); } console.log("OK service audit trail", p.lanes.length);' "$DIR/audit-trail.json"\n`;
}

export function writeAuditTrail(packet, outDir) {
  const dir = path.join(outDir, `${packet.generatedAt.slice(0, 10)}-${slug(packet.selector)}-${packet.scope}`);
  write(path.join(dir, 'audit-trail.json'), `${JSON.stringify(packet, null, 2)}\n`);
  write(path.join(dir, 'audit-trail.md'), renderMarkdown(packet));
  write(path.join(dir, 'audit-trail.csv'), renderCsv(packet));
  write(path.join(dir, 'index.html'), renderHtml(packet));
  write(path.join(dir, 'safe-audit-commands.sh'), renderSafeCommands(packet), 0o755);
  write(path.join(dir, 'verify-audit-trail.sh'), renderVerifier(packet), 0o755);
  write(path.join(dir, 'README.md'), `# Service audit trail\n\nOpen audit-trail.md or index.html first. Run ./verify-audit-trail.sh to validate the local receipt.\n`);
  return dir;
}

export function buildAuditTrail(opts, now = new Date()) {
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const lanes = selected.rows.map(row => {
    const agent = normalizeAgent(row);
    const entries = collectAuditEntries({ tokenId: agent.tokenId, dataDir: DATA_DIR, sinceDays: opts.sinceDays });
    return buildAuditLane({ agent, entries, sinceDays: opts.sinceDays, scope: opts.scope, audience: opts.audience, now });
  });
  const status = worstStatus(lanes.map(l => l.status));
  return { schema: 'normies.serviceAuditTrail.v1', generatedAt: now.toISOString(), selector: selected.selector, scope: opts.scope, audience: opts.audience, sinceDays: opts.sinceDays, status, lanes };
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const packet = buildAuditTrail(opts);
    const problems = validateAuditTrail(packet);
    if (problems.length) throw new Error(`audit trail validation failed: ${problems.join('; ')}`);
    const dir = writeAuditTrail(packet, opts.out);
    if (opts.json) console.log(JSON.stringify({ outDir: rel(dir), status: packet.status, lanes: packet.lanes.length }, null, 2));
    else console.log(`Wrote service audit trail: ${rel(dir)} status=${packet.status}`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

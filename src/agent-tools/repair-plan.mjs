#!/usr/bin/env node
/**
 * repair-plan.mjs - Offline repair planner for Normies activation and handoff packets.
 *
 * Reads local generated artifacts and builds a prioritized repair queue before an
 * owner shares, posts, signs, bonds, funds, deploys, or hands a Normie to another
 * agent. No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/repair-plan.mjs --token 7593 --goal handoff
 *   node src/agent-tools/repair-plan.mjs --tokens 7593,8976 --goal service --json
 *   node src/agent-tools/repair-plan.mjs --recent 3 --goal public-profile
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const CARDS_DIR = path.join(DATA_DIR, 'agent-cards');
const DEFAULT_OUT = path.join(DATA_DIR, 'repair-plans');
const MAX_TOKEN = 9999;
const GOALS = new Set(['activation', 'service', 'public-profile', 'conversation', 'handoff']);

const GOAL_REQUIREMENTS = {
  activation: ['owner-kit', 'readiness-check', 'activation-rehearsal', 'health-monitor', 'safe-command-center', 'launch-gate'],
  service: ['service-playbook', 'eval-pack', 'proof-pack', 'launch-gate', 'handoff-contract', 'acceptance-lab'],
  'public-profile': ['share-card', 'proof-pack', 'public-surface-review', 'launch-gate', 'handoff-red-team', 'acceptance-lab'],
  conversation: ['agent-brief', 'conversation-kit', 'relationship-map', 'handoff-simulator', 'handoff-contract', 'acceptance-lab'],
  handoff: ['agent-brief', 'handoff-site', 'owner-binder', 'owner-intake', 'handoff-audit', 'evidence-locker', 'handoff-red-team', 'handoff-contract', 'acceptance-lab'],
};

const ARTIFACT_DIRS = {
  'owner-kit': 'owner-kits',
  'readiness-check': null,
  'activation-rehearsal': 'activation-rehearsals',
  'health-monitor': 'health-monitors',
  'safe-command-center': 'safe-command-centers',
  'launch-gate': 'launch-gates',
  'service-playbook': 'service-playbooks',
  'eval-pack': 'eval-packs',
  'proof-pack': 'proof-packs',
  'handoff-contract': 'handoff-contracts',
  'acceptance-lab': 'acceptance-labs',
  'share-card': 'share-cards',
  'public-surface-review': 'public-surface-reviews',
  'handoff-red-team': 'handoff-red-teams',
  'agent-brief': 'agent-briefs',
  'conversation-kit': 'conversation-kits',
  'relationship-map': 'relationship-maps',
  'handoff-simulator': 'handoff-simulations',
  'handoff-site': 'handoff-sites',
  'owner-binder': 'owner-binders',
  'owner-intake': 'owner-intakes',
  'handoff-audit': 'handoff-audits',
  'evidence-locker': 'evidence-lockers',
};

const COMMANDS = {
  'owner-kit': t => `node src/agent-tools/owner-kit.mjs --token ${t}`,
  'readiness-check': t => `node src/agent-tools/readiness-check.mjs ${t} --json`,
  'activation-rehearsal': t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}`,
  'health-monitor': t => `node src/agent-tools/health-monitor.mjs --token ${t}`,
  'safe-command-center': t => `node src/agent-tools/safe-command-center.mjs --token ${t}`,
  'launch-gate': t => `node src/agent-tools/launch-gate.mjs --token ${t}`,
  'service-playbook': t => `node src/agent-tools/service-playbook.mjs --token ${t}`,
  'eval-pack': t => `node src/agent-tools/eval-pack.mjs --token ${t}`,
  'proof-pack': t => `node src/agent-tools/proof-pack.mjs --token ${t}`,
  'handoff-contract': t => `node src/agent-tools/handoff-contract.mjs --token ${t}`,
  'acceptance-lab': t => `node src/agent-tools/acceptance-lab.mjs --token ${t}`,
  'share-card': t => `node src/agent-tools/share-card.mjs --token ${t}`,
  'public-surface-review': t => `node src/agent-tools/public-surface-review.mjs --token ${t}`,
  'handoff-red-team': t => `node src/agent-tools/handoff-red-team.mjs --token ${t}`,
  'agent-brief': t => `node src/agent-tools/agent-brief.mjs ${t}`,
  'conversation-kit': t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5`,
  'relationship-map': t => `node src/agent-tools/relationship-map.mjs --token ${t}`,
  'handoff-simulator': t => `node src/agent-tools/handoff-simulator.mjs --token ${t}`,
  'handoff-site': t => `node src/agent-tools/handoff-site.mjs --token ${t}`,
  'owner-binder': t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff`,
  'owner-intake': t => `node src/agent-tools/owner-intake.mjs --token ${t}`,
  'handoff-audit': t => `node src/agent-tools/handoff-audit.mjs --token ${t}`,
  'evidence-locker': t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff`,
};

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, fix: 'Remove secret handling from the packet and replace it with Keychain/operator-gated wording.' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bexecute now\b)/i, fix: 'Rewrite as dry-run or encode-only. Live execution needs separate operator approval.' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, fix: 'Replace money movement language with inspection, planning, or unsigned-calldata wording.' },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i, fix: 'Route public copy through content gates and leave it as draft-only inside this local packet.' },
];

const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, fix: 'Replace sample text with explicit owner-provided value slots or remove it from done artifacts.' },
  { id: 'uncertain-evidence', re: /\b(probab(?:ly|le)|assume|unverified|unknown owner|unknown operator|not sure)\b/i, fix: 'Label the field as missing evidence and add the exact safe command that can verify it.' },
  { id: 'dash-gate', re: /[—–]/, fix: 'Replace em/en dashes in public-facing copy with commas or periods.' },
  { id: 'stale-receipt', re: /\b(stale|old snapshot|outdated|expired)\b/i, fix: 'Regenerate the named packet before using it as handoff evidence.' },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/repair-plan.mjs --token <tokenId> [--goal activation|service|public-profile|conversation|handoff] [--out <dir>] [--json]
  node src/agent-tools/repair-plan.mjs --tokens <id,id,...> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/repair-plan.mjs --recent <N> [--goal <goal>] [--out <dir>] [--json]
  node src/agent-tools/repair-plan.mjs --operator <0xWallet> [--goal <goal>] [--limit N] [--out <dir>] [--json]

Creates a local repair queue: missing packets, stale packets, safety findings,
recommended safe commands, Markdown, HTML, JSON, CSV, and a local-only repair script.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, limit: 10, goal: 'handoff', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = normalizeGoal(requireValue(argv, ++i, a));
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator)].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, or --operator');
  if (!opts.help && !GOALS.has(opts.goal)) throw new Error('--goal must be one of: activation, service, public-profile, conversation, handoff');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function normalizeGoal(goal) { const g = String(goal).trim(); return g === 'profile' || g === 'public' ? 'public-profile' : g; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 350000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'repair-plan'; }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }

function latestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().at(-1);
  return file ? { file, path: path.join(dir, file), data: readJson(path.join(dir, file), {}) } : null;
}

function censusRows(snapshot) {
  const rows = snapshot?.agents || snapshot?.tokens || snapshot?.results || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Latest census snapshot has no agents array');
  return rows;
}

function loadCards() {
  const cards = new Map();
  if (!fs.existsSync(CARDS_DIR)) return cards;
  for (const file of fs.readdirSync(CARDS_DIR).filter(f => f.endsWith('.json'))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
  }
  return cards;
}

function selectRows(opts, rows) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  return { rows: rows.filter(r => String(r.registeredBy || '').toLowerCase() === opts.operator).slice(0, opts.limit), selector: `operator-${opts.operator.slice(0, 8)}` };
}

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }

function normalizeAgent(row, card = {}) {
  return {
    tokenId: String(row.tokenId ?? card.tokenId),
    name: String(card.name || row.name || `Normie #${row.tokenId}`),
    type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'),
    agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'),
    operator: String(row.registeredBy || card.registeredBy || 'unknown'),
    tagline: String(card.tagline || row.tagline || ''),
    hasCard: Boolean(card && Object.keys(card).length),
    missingFromCensus: Boolean(row.missingFromCensus),
  };
}

function defaultListFiles() {
  const out = [];
  const stack = [DATA_DIR];
  while (stack.length) {
    const dir = stack.pop();
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') stack.push(full);
      } else if (entry.isFile()) {
        const rel = path.relative(ROOT, full);
        if (/\.(md|html|json|csv|txt|sh)$/i.test(rel)) out.push(rel);
      }
    }
  }
  return out.sort();
}

function isBoundaryLine(line) {
  return /\b(no|never|forbidden|blocked|block|refuse|refusal|without|does not|do not|must not|requires separate approval|outside this|dry-run only)\b/i.test(String(line));
}

export function scanRepairFindings(text, source = 'inline') {
  const findings = [];
  for (const [idx, line] of String(text).split(/\r?\n/).entries()) {
    if (isBoundaryLine(line)) continue;
    for (const p of HARD_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'block', source, line: idx + 1, fix: p.fix });
    for (const p of WARN_PATTERNS) if (p.re.test(line)) findings.push({ id: p.id, severity: 'warn', source, line: idx + 1, fix: p.fix });
  }
  return findings;
}

function tokenRe(tokenId) { return new RegExp(`(^|[^0-9])${tokenId}([^0-9]|$)`); }
function artifactKindForFile(file) {
  for (const [kind, dir] of Object.entries(ARTIFACT_DIRS)) if (dir && file.includes(`data/${dir}/`)) return kind;
  return null;
}
function estimateAgeDays(file, nowMs) {
  const match = String(file).match(/(20\d{2}-\d{2}-\d{2})/);
  if (!match) return 0;
  const day = Date.parse(`${match[1]}T00:00:00.000Z`);
  if (!Number.isFinite(day)) return 0;
  return Math.max(0, Math.floor((nowMs - day) / 86400000));
}

function findArtifactsForAgent(agent, files, nowMs, readFile) {
  const byKind = new Map();
  const re = tokenRe(agent.tokenId);
  for (const file of files) {
    const kind = artifactKindForFile(file);
    if (!kind) continue;
    if (!re.test(file)) continue;
    const text = readFile(file);
    const rec = { kind, file, ageDays: estimateAgeDays(file, nowMs), sha256: hashText(text).slice(0, 16), findings: scanRepairFindings(text, file) };
    const current = byKind.get(kind);
    if (!current || rec.ageDays < current.ageDays || rec.file > current.file) byKind.set(kind, rec);
  }
  return byKind;
}

export function classifyRepairPlan({ blocks, warnings, missing, stale }) {
  if (blocks > 0) return { status: 'BLOCK', reason: `${blocks} hard safety repair(s)` };
  if (missing > 0 || stale > 0 || warnings > 0) return { status: 'REVIEW', reason: `${missing} missing packet(s), ${stale} stale packet(s), ${warnings} warning(s)` };
  return { status: 'READY', reason: 'required packets present with no scanned repair findings' };
}

function buildAgentPlan(agent, goal, artifacts, nowMs) {
  const required = GOAL_REQUIREMENTS[goal];
  const manifest = required.map(kind => {
    const rec = artifacts.get(kind) || null;
    const stale = Boolean(rec && rec.ageDays > 14);
    return { kind, present: Boolean(rec), stale, file: rec?.file || null, ageDays: rec?.ageDays ?? null, sha256: rec?.sha256 || null, findings: rec?.findings || [] };
  });

  const missing = manifest.filter(m => !m.present);
  const stale = manifest.filter(m => m.stale);
  const findings = manifest.flatMap(m => m.findings.map(f => ({ ...f, kind: m.kind })));
  const blocks = findings.filter(f => f.severity === 'block');
  const warnings = findings.filter(f => f.severity === 'warn');
  const decision = classifyRepairPlan({ blocks: blocks.length, warnings: warnings.length, missing: missing.length, stale: stale.length });
  const repairs = [];

  for (const item of missing) repairs.push({ priority: 'P1', kind: item.kind, issue: 'missing packet', command: COMMANDS[item.kind]?.(agent.tokenId) || `node src/agent-tools/${item.kind}.mjs --token ${agent.tokenId}`, rationale: `${item.kind} is required for ${goal}` });
  for (const item of stale) repairs.push({ priority: 'P2', kind: item.kind, issue: `stale packet (${item.ageDays}d)`, command: COMMANDS[item.kind]?.(agent.tokenId) || `node src/agent-tools/${item.kind}.mjs --token ${agent.tokenId}`, rationale: 'Regenerate before relying on old evidence' });
  for (const f of blocks) repairs.push({ priority: 'P0', kind: f.kind, issue: `${f.id} in ${f.source}:${f.line}`, command: 'edit the source packet, then rerun this repair-plan command', rationale: f.fix });
  for (const f of warnings) repairs.push({ priority: 'P2', kind: f.kind, issue: `${f.id} in ${f.source}:${f.line}`, command: 'edit or regenerate the source packet, then rerun this repair-plan command', rationale: f.fix });

  const rank = { P0: 0, P1: 1, P2: 2 };
  repairs.sort((a, b) => (rank[a.priority] - rank[b.priority]) || a.kind.localeCompare(b.kind));
  const safeCommands = [...new Set(repairs.filter(r => r.command.startsWith('node ')).map(r => r.command))];

  return { ...agent, goal, status: decision.status, reason: decision.reason, counts: { required: required.length, present: manifest.filter(m => m.present).length, missing: missing.length, stale: stale.length, blocks: blocks.length, warnings: warnings.length }, manifest, repairs, safeCommands };
}

export function buildRepairPlan({ agents, goal = 'handoff', selector = 'manual', outDir = DEFAULT_OUT, now = new Date().toISOString(), listFiles = defaultListFiles, readFile = readText, writeFile = write }) {
  const nowMs = Date.parse(now);
  const files = listFiles();
  const agentPlans = agents.map(agent => buildAgentPlan(agent, goal, findArtifactsForAgent(agent, files, nowMs, readFile), nowMs));
  const counts = agentPlans.reduce((acc, a) => {
    acc.required += a.counts.required; acc.present += a.counts.present; acc.missing += a.counts.missing; acc.stale += a.counts.stale; acc.blocks += a.counts.blocks; acc.warnings += a.counts.warnings;
    return acc;
  }, { required: 0, present: 0, missing: 0, stale: 0, blocks: 0, warnings: 0 });
  const decision = classifyRepairPlan({ blocks: counts.blocks, warnings: counts.warnings, missing: counts.missing, stale: counts.stale });
  const outSlug = `${now.slice(0, 10)}-${slug(selector)}-${goal}`;
  const base = path.join(outDir, outSlug);
  const outputs = { markdown: path.join(base, 'repair-plan.md'), json: path.join(base, 'repair-plan.json'), csv: path.join(base, 'repairs.csv'), script: path.join(base, 'safe-repair-commands.sh'), html: path.join(base, 'repair-plan.html') };
  const plan = { tool: 'repair-plan.mjs', generatedAt: now, selector, goal, status: decision.status, reason: decision.reason, counts, agents: agentPlans, outputs };
  writeFile(outputs.json, `${JSON.stringify(plan, null, 2)}\n`);
  writeFile(outputs.markdown, renderMarkdown(plan));
  writeFile(outputs.csv, renderCsv(plan));
  writeFile(outputs.script, renderScript(plan), 0o755);
  writeFile(outputs.html, renderHtml(plan));
  return plan;
}

function renderMarkdown(plan) {
  const lines = [`# Normies repair plan`, '', `Generated: ${plan.generatedAt}`, `Selector: ${plan.selector}`, `Goal: ${plan.goal}`, `Status: **${plan.status}**`, `Reason: ${plan.reason}`, '', `Counts: ${plan.counts.present}/${plan.counts.required} packets present, ${plan.counts.missing} missing, ${plan.counts.stale} stale, ${plan.counts.blocks} blocks, ${plan.counts.warnings} warnings.`, ''];
  for (const a of plan.agents) {
    lines.push(`## ${a.name} (#${a.tokenId})`, '', `Status: **${a.status}**`, `Reason: ${a.reason}`, '', '### Repair queue', '');
    if (!a.repairs.length) lines.push('- No repairs required before the next review gate.');
    for (const r of a.repairs) lines.push(`- **${r.priority} ${r.kind}**: ${r.issue}. ${r.rationale}. Command: \`${r.command}\``);
    lines.push('', '### Packet manifest', '', '| Packet | Present | Age | Findings | Receipt |', '|---|---:|---:|---:|---|');
    for (const m of a.manifest) lines.push(`| ${m.kind} | ${m.present ? 'yes' : 'no'} | ${m.ageDays ?? ''} | ${m.findings.length} | ${m.file || ''} |`);
    lines.push('');
  }
  lines.push('## Safety boundary', '', '- Local-only repair planning. No RPC, API calls, signing, broadcasts, live flags, public posting, funding, bonding, swaps, or claims.', '- Run generated commands manually after reviewing them. They create local packets only.');
  return `${lines.join('\n')}\n`;
}

function renderCsv(plan) {
  const rows = [['tokenId','name','status','priority','kind','issue','command','rationale']];
  for (const a of plan.agents) {
    if (!a.repairs.length) rows.push([a.tokenId, a.name, a.status, '', '', 'no repairs required', '', '']);
    for (const r of a.repairs) rows.push([a.tokenId, a.name, a.status, r.priority, r.kind, r.issue, r.command, r.rationale]);
  }
  return `${rows.map(row => row.map(csv).join(',')).join('\n')}\n`;
}

function renderScript(plan) {
  const cmds = [...new Set(plan.agents.flatMap(a => a.safeCommands))];
  return `#!/usr/bin/env bash
set -euo pipefail
# Local-only repair commands generated by repair-plan.mjs.
# Review before running. No live flags, no signing, no broadcasts.
${cmds.map(c => `${c}`).join('\n')}
`;
}

function renderHtml(plan) {
  const cards = plan.agents.map(a => `<section><h2>${esc(a.name)} (#${esc(a.tokenId)})</h2><p><strong>${esc(a.status)}</strong> ${esc(a.reason)}</p><h3>Repair queue</h3><ul>${a.repairs.length ? a.repairs.map(r => `<li><strong>${esc(r.priority)} ${esc(r.kind)}</strong>: ${esc(r.issue)}. ${esc(r.rationale)}<br><code>${esc(r.command)}</code></li>`).join('') : '<li>No repairs required.</li>'}</ul><h3>Manifest</h3><table><thead><tr><th>Packet</th><th>Present</th><th>Age</th><th>Findings</th><th>Receipt</th></tr></thead><tbody>${a.manifest.map(m => `<tr><td>${esc(m.kind)}</td><td>${m.present ? 'yes' : 'no'}</td><td>${m.ageDays ?? ''}</td><td>${m.findings.length}</td><td>${esc(m.file || '')}</td></tr>`).join('')}</tbody></table></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies repair plan</title><style>body{font-family:ui-sans-serif,system-ui;margin:2rem;background:#111;color:#e8e3d7}a{color:#d8c58a}code{background:#222;padding:.15rem .3rem;border-radius:4px}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #333;padding:.4rem;text-align:left}section{border:1px solid #333;padding:1rem;margin:1rem 0;background:#171717}.status{font-size:1.2rem}</style></head><body><h1>Normies repair plan</h1><p class="status"><strong>${esc(plan.status)}</strong> ${esc(plan.reason)}</p><p>${esc(plan.generatedAt)} · ${esc(plan.selector)} · ${esc(plan.goal)}</p>${cards}<footer><p>Local-only. No RPC, APIs, signing, broadcasts, funding, bonding, swaps, claims, or public posts.</p></footer></body></html>\n`;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const latest = latestJson(CENSUS_DIR);
    if (!latest) throw new Error('No census snapshot found under data/census');
    const rows = censusRows(latest.data);
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    if (!selected.rows.length) throw new Error('Selector matched zero Normies');
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const plan = buildRepairPlan({ agents, goal: opts.goal, selector: selected.selector, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(plan, null, 2));
    else {
      console.log(`Normies repair plan: ${plan.status} (${plan.reason})`);
      console.log(`Output: ${path.relative(ROOT, plan.outputs.markdown)}`);
      console.log(`Safe commands: ${path.relative(ROOT, plan.outputs.script)}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

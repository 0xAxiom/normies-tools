#!/usr/bin/env node
/**
 * portfolio-triage.mjs - Offline portfolio-level Normies action triage.
 *
 * Turns a token set, operator fleet, recent agents, or watchlist into a ranked
 * local work queue across activation, service, public-profile, conversation, and
 * handoff goals. No RPC. No APIs. No private keys. No signing. No broadcasts.
 *
 * Usage:
 *   node src/agent-tools/portfolio-triage.mjs --token 7593
 *   node src/agent-tools/portfolio-triage.mjs --tokens 7593,8976 --goal handoff --json
 *   node src/agent-tools/portfolio-triage.mjs --recent 5 --max-actions 3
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
const WATCHLIST_FILE = path.join(DATA_DIR, 'watchlist', 'watchlist.json');
const DEFAULT_OUT = path.join(DATA_DIR, 'portfolio-triage');
const MAX_TOKEN = 9999;
const GOALS = ['activation', 'service', 'public-profile', 'conversation', 'handoff'];
const GOAL_WEIGHTS = {
  activation: 6,
  service: 5,
  'public-profile': 4,
  conversation: 3,
  handoff: 4,
};

const GOAL_REQUIREMENTS = {
  activation: ['owner-kit', 'activation-rehearsal', 'health-monitor', 'safe-command-center', 'launch-gate'],
  service: ['service-playbook', 'eval-pack', 'proof-pack', 'launch-gate', 'handoff-contract', 'acceptance-lab'],
  'public-profile': ['share-card', 'proof-pack', 'public-surface-review', 'launch-gate', 'acceptance-lab'],
  conversation: ['agent-brief', 'conversation-kit', 'relationship-map', 'handoff-simulator', 'handoff-contract'],
  handoff: ['agent-brief', 'handoff-site', 'owner-binder', 'owner-intake', 'handoff-audit', 'evidence-locker', 'handoff-red-team', 'handoff-contract', 'acceptance-lab'],
};

const ARTIFACT_DIRS = {
  'owner-kit': 'owner-kits',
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
  'agent-brief': 'agent-briefs',
  'conversation-kit': 'conversation-kits',
  'relationship-map': 'relationship-maps',
  'handoff-simulator': 'handoff-simulations',
  'handoff-site': 'handoff-sites',
  'owner-binder': 'owner-binders',
  'owner-intake': 'owner-intakes',
  'handoff-audit': 'handoff-audits',
  'evidence-locker': 'evidence-lockers',
  'handoff-red-team': 'handoff-red-teams',
};

const COMMANDS = {
  'owner-kit': t => `node src/agent-tools/owner-kit.mjs --token ${t}`,
  'activation-rehearsal': t => `node src/agent-tools/activation-rehearsal.mjs --token ${t}`,
  'health-monitor': t => `node src/agent-tools/health-monitor.mjs --token ${t}`,
  'safe-command-center': t => `node src/agent-tools/safe-command-center.mjs --token ${t}`,
  'launch-gate': (t, goal) => `node src/agent-tools/launch-gate.mjs --token ${t} --goal ${goal}`,
  'service-playbook': t => `node src/agent-tools/service-playbook.mjs --token ${t}`,
  'eval-pack': (t, goal) => `node src/agent-tools/eval-pack.mjs --token ${t} --goal ${goal}`,
  'proof-pack': (t, goal) => `node src/agent-tools/proof-pack.mjs --token ${t} --goal ${goal}`,
  'handoff-contract': (t, goal) => `node src/agent-tools/handoff-contract.mjs --token ${t} --goal ${goal}`,
  'acceptance-lab': (t, goal) => `node src/agent-tools/acceptance-lab.mjs --token ${t} --goal ${goal}`,
  'share-card': t => `node src/agent-tools/share-card.mjs --token ${t}`,
  'public-surface-review': t => `node src/agent-tools/public-surface-review.mjs --token ${t}`,
  'agent-brief': t => `node src/agent-tools/agent-brief.mjs ${t}`,
  'conversation-kit': t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5`,
  'relationship-map': t => `node src/agent-tools/relationship-map.mjs --token ${t}`,
  'handoff-simulator': (t, goal) => `node src/agent-tools/handoff-simulator.mjs --token ${t} --goal ${goal}`,
  'handoff-site': t => `node src/agent-tools/handoff-site.mjs --token ${t}`,
  'owner-binder': t => `node src/agent-tools/owner-binder.mjs --token ${t} --goal handoff`,
  'owner-intake': t => `node src/agent-tools/owner-intake.mjs --token ${t}`,
  'handoff-audit': t => `node src/agent-tools/handoff-audit.mjs --token ${t}`,
  'evidence-locker': (t, goal) => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal ${goal}`,
  'handoff-red-team': (t, goal) => `node src/agent-tools/handoff-red-team.mjs --token ${t} --goal ${goal}`,
};

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bsubmit bankr\b|\bbankr submit\b|\bexecute now\b)/i },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live|open composer and post)\b/i },
];
const WARN_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i },
  { id: 'dash-gate', re: /[—–]/ },
  { id: 'stale-wording', re: /\b(stale|old snapshot|outdated|expired)\b/i },
];

function usage() {
  console.log(`Usage:
  node src/agent-tools/portfolio-triage.mjs --token <tokenId> [--goal <goal|all>] [--out <dir>] [--json]
  node src/agent-tools/portfolio-triage.mjs --tokens <id,id,...> [--goal <goal|all>] [--max-actions N]
  node src/agent-tools/portfolio-triage.mjs --recent <N> [--goal <goal|all>]
  node src/agent-tools/portfolio-triage.mjs --operator <0xWallet> [--limit N] [--goal <goal|all>]
  node src/agent-tools/portfolio-triage.mjs --watchlist [--goal <goal|all>]

Ranks local Normies work by missing packets, unsafe packet text, and next safe commands.
No RPC. No APIs. No signing. No broadcasts.`);
}

function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, operator: null, watchlist: false, limit: 25, goal: 'all', maxActions: 5, out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--operator') opts.operator = requireValue(argv, ++i, a).toLowerCase();
    else if (a === '--watchlist') opts.watchlist = true;
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 500);
    else if (a === '--goal') opts.goal = normalizeGoal(requireValue(argv, ++i, a));
    else if (a === '--max-actions') opts.maxActions = parsePositiveInt(requireValue(argv, ++i, a), '--max-actions', 50);
    else if (a === '--out') opts.out = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  const selectors = [opts.token !== null, Boolean(opts.tokens), opts.recent !== null, Boolean(opts.operator), opts.watchlist].filter(Boolean).length;
  if (!opts.help && selectors !== 1) throw new Error('Choose exactly one selector: --token, --tokens, --recent, --operator, or --watchlist');
  if (opts.goal !== 'all' && !GOALS.includes(opts.goal)) throw new Error('--goal must be one of: all, activation, service, public-profile, conversation, handoff');
  if (opts.operator && !/^0x[a-f0-9]{40}$/.test(opts.operator)) throw new Error('--operator must be a full EVM address');
  return opts;
}

function normalizeGoal(goal) { const g = String(goal).trim(); return g === 'profile' || g === 'public' ? 'public-profile' : g; }
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const tokens = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(tokens)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 250000) { try { const stat = fs.statSync(file); if (stat.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function todaySlug(now) { return now.toISOString().slice(0, 10); }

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

function loadCards({ fsReadDir = fs.readdirSync, readJsonFn = readJson } = {}) {
  const cards = new Map();
  try {
    for (const file of fsReadDir(CARDS_DIR).filter(f => f.endsWith('.json'))) {
      const card = readJsonFn(path.join(CARDS_DIR, file), null);
      const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
      if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
    }
  } catch {}
  return cards;
}

function selectRows(opts, rows, watchlistTokens = []) {
  if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` };
  if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` };
  if (opts.recent !== null) return { rows: rows.slice(0, opts.recent), selector: `recent-${opts.recent}` };
  if (opts.watchlist) return { rows: watchlistTokens.map(t => rows.find(r => String(r.tokenId) === String(t)) || fallbackRow(t)), selector: 'watchlist' };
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

export function scanTriageFindings(text, source = 'inline') {
  const findings = [];
  for (const [idx, line] of String(text).split(/\r?\n/).entries()) {
    if (!line.trim() || isBoundaryLine(line)) continue;
    for (const p of HARD_PATTERNS) if (p.re.test(line)) findings.push({ severity: 'block', id: p.id, source, line: idx + 1, excerpt: line.trim().slice(0, 180) });
    for (const p of WARN_PATTERNS) if (p.re.test(line)) findings.push({ severity: 'warn', id: p.id, source, line: idx + 1, excerpt: line.trim().slice(0, 180) });
  }
  return findings;
}

function artifactMatches(files, tokenId, kind) {
  const dir = ARTIFACT_DIRS[kind];
  if (!dir) return [];
  const tokenPattern = new RegExp(`(?:^|/)data/${dir}/[^/]*(?:token-${tokenId}|${tokenId})[^/]*(?:/|$)`);
  return files.filter(f => tokenPattern.test(f));
}

function newestMtime(matches, statFile) {
  let newest = 0;
  for (const rel of matches) {
    try { newest = Math.max(newest, statFile(rel).mtimeMs || 0); } catch {}
  }
  return newest;
}

function commandFor(kind, tokenId, goal) {
  const maker = COMMANDS[kind];
  return maker ? maker(tokenId, goal) : `node src/agent-tools/${kind}.mjs --token ${tokenId}`;
}

function scoreGoal({ agent, goal, files, readFile, statFile, nowMs }) {
  const required = GOAL_REQUIREMENTS[goal];
  const missing = [];
  const present = [];
  const findings = [];
  const stale = [];
  for (const kind of required) {
    const matches = artifactMatches(files, agent.tokenId, kind);
    if (!matches.length) {
      missing.push(kind);
      continue;
    }
    present.push(kind);
    const newest = newestMtime(matches, statFile);
    if (newest && nowMs - newest > 1000 * 60 * 60 * 24 * 14) stale.push(kind);
    for (const rel of matches.slice(-8)) findings.push(...scanTriageFindings(readFile(rel), rel));
  }
  const blocks = findings.filter(f => f.severity === 'block').length;
  const warns = findings.filter(f => f.severity === 'warn').length;
  const missingRatio = missing.length / required.length;
  const coverage = Math.round((present.length / required.length) * 100);
  const priority = Math.round((missing.length * 12) + (blocks * 20) + (warns * 4) + (stale.length * 5) + GOAL_WEIGHTS[goal]);
  const status = blocks ? 'BLOCK' : (missing.length || warns || stale.length ? 'REVIEW' : 'READY');
  const topActions = [
    ...findings.filter(f => f.severity === 'block').slice(0, 2).map(f => ({ type: 'repair-safety', command: `Review ${f.source}:${f.line} and remove ${f.id}`, reason: f.excerpt })),
    ...missing.slice(0, 4).map(kind => ({ type: 'create-packet', command: commandFor(kind, agent.tokenId, goal), reason: `missing ${kind} for ${goal}` })),
    ...stale.slice(0, 2).map(kind => ({ type: 'refresh-packet', command: commandFor(kind, agent.tokenId, goal), reason: `stale ${kind} evidence` })),
  ];
  return { tokenId: agent.tokenId, name: agent.name, type: agent.type, agentId: agent.agentId, operator: agent.operator, goal, status, priority, coverage, missingRatio, counts: { required: required.length, present: present.length, missing: missing.length, stale: stale.length, blocks, warnings: warns }, missing, stale, findings: findings.slice(0, 10), topActions };
}

export function buildPortfolioTriage({ agents, goal = 'all', selector = 'manual', outDir = DEFAULT_OUT, maxActions = 5, now = new Date(), listFiles = defaultListFiles, readFile = readText, statFile = rel => fs.statSync(path.join(ROOT, rel)), writeFile = write } = {}) {
  if (!Array.isArray(agents) || !agents.length) throw new Error('No agents selected for portfolio triage');
  const files = listFiles();
  const goals = goal === 'all' ? GOALS : [goal];
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const rows = [];
  for (const agent of agents) for (const g of goals) rows.push(scoreGoal({ agent, goal: g, files, readFile, statFile, nowMs }));
  rows.sort((a, b) => b.priority - a.priority || a.coverage - b.coverage || Number(a.tokenId) - Number(b.tokenId));
  const recommended = rows.slice(0, maxActions);
  const summary = {
    selectedAgents: agents.length,
    evaluatedRows: rows.length,
    ready: rows.filter(r => r.status === 'READY').length,
    review: rows.filter(r => r.status === 'REVIEW').length,
    block: rows.filter(r => r.status === 'BLOCK').length,
    topPriority: rows[0]?.priority || 0,
  };
  const createdAt = (now instanceof Date ? now : new Date(now)).toISOString();
  const slug = `${todaySlug(now instanceof Date ? now : new Date(now))}-${selector}-${goal}`.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const dir = path.join(outDir, slug);
  const plan = { generatedAt: createdAt, selector, goal, summary, recommended, rows, safety: { noRpc: true, noApis: true, noSigning: true, noBroadcasts: true } };
  plan.bodyHash = hashText(JSON.stringify({ selector, goal, summary, recommended, rows }, null, 2));
  plan.outputs = {
    markdown: path.join(dir, 'portfolio-triage.md'),
    json: path.join(dir, 'portfolio-triage.json'),
    csv: path.join(dir, 'triage.csv'),
    commands: path.join(dir, 'safe-next-commands.sh'),
    html: path.join(dir, 'index.html'),
  };
  writeFile(plan.outputs.json, `${JSON.stringify(plan, null, 2)}\n`);
  writeFile(plan.outputs.markdown, renderMarkdown(plan));
  writeFile(plan.outputs.csv, renderCsv(plan));
  writeFile(plan.outputs.commands, renderCommands(plan), 0o755);
  writeFile(plan.outputs.html, renderHtml(plan));
  return plan;
}

function renderMarkdown(plan) {
  const lines = [`# Normies portfolio triage`, '', `Generated: ${plan.generatedAt}`, `Selector: ${plan.selector}`, `Goal: ${plan.goal}`, `Body hash: ${plan.bodyHash}`, '', `## Summary`, '', `- Selected agents: ${plan.summary.selectedAgents}`, `- Evaluated rows: ${plan.summary.evaluatedRows}`, `- READY: ${plan.summary.ready}`, `- REVIEW: ${plan.summary.review}`, `- BLOCK: ${plan.summary.block}`, '', `## Recommended next safe actions`, ''];
  for (const row of plan.recommended) {
    lines.push(`### ${row.priority} priority | ${row.status} | #${row.tokenId} ${row.name} | ${row.goal}`);
    lines.push(`Coverage: ${row.coverage}% (${row.counts.present}/${row.counts.required})`);
    if (row.missing.length) lines.push(`Missing packets: ${row.missing.join(', ')}`);
    if (row.stale.length) lines.push(`Stale packets: ${row.stale.join(', ')}`);
    if (row.findings.length) lines.push(`Findings: ${row.findings.map(f => `${f.severity}:${f.id}`).join(', ')}`);
    lines.push('Next commands:');
    for (const action of row.topActions) lines.push(`- ${action.command} (${action.reason})`);
    lines.push('');
  }
  lines.push('## Safety boundary', '', 'This packet is local-only. It does not read RPC, call APIs, sign, broadcast, fund, bond, post, or transfer.');
  return `${lines.join('\n')}\n`;
}

function renderCsv(plan) {
  const rows = [['tokenId','name','goal','status','priority','coverage','missing','stale','blocks','warnings','firstAction']];
  for (const row of plan.rows) rows.push([row.tokenId,row.name,row.goal,row.status,row.priority,row.coverage,row.missing.join(';'),row.stale.join(';'),row.counts.blocks,row.counts.warnings,row.topActions[0]?.command || '']);
  return `${rows.map(r => r.map(csv).join(',')).join('\n')}\n`;
}

function renderCommands(plan) {
  const seen = new Set();
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '# Local-only commands. Review before running. No signing. No broadcasts.', ''];
  for (const row of plan.recommended) {
    lines.push(`# #${row.tokenId} ${row.goal} ${row.status}`);
    for (const action of row.topActions) {
      if (action.type === 'repair-safety') {
        lines.push(`# Manual review required: ${action.command}`);
        continue;
      }
      if (!seen.has(action.command)) { seen.add(action.command); lines.push(action.command); }
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function renderHtml(plan) {
  const cards = plan.recommended.map(row => `<section class="card"><h2>${esc(row.priority)} priority | ${esc(row.status)} | #${esc(row.tokenId)} ${esc(row.name)} | ${esc(row.goal)}</h2><p>Coverage ${esc(row.coverage)}% (${esc(row.counts.present)}/${esc(row.counts.required)})</p><p><strong>Missing:</strong> ${esc(row.missing.join(', ') || 'none')}</p><p><strong>Findings:</strong> ${esc(row.findings.map(f => `${f.severity}:${f.id}`).join(', ') || 'none')}</p><ol>${row.topActions.map(a => `<li><code>${esc(a.command)}</code><br><small>${esc(a.reason)}</small></li>`).join('')}</ol></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies portfolio triage</title><style>body{font-family:ui-sans-serif,system-ui;background:#101010;color:#eee;margin:32px;line-height:1.45}.card{border:1px solid #444;padding:16px;margin:16px 0;background:#181818}code{color:#cfcfcf;background:#242424;padding:2px 4px}small{color:#aaa}.muted{color:#aaa}</style></head><body><h1>Normies portfolio triage</h1><p class="muted">${esc(plan.generatedAt)} | ${esc(plan.selector)} | ${esc(plan.goal)} | ${esc(plan.bodyHash)}</p><p>READY ${esc(plan.summary.ready)} / REVIEW ${esc(plan.summary.review)} / BLOCK ${esc(plan.summary.block)}</p>${cards}<footer class="muted">Local-only. No RPC, APIs, signing, broadcasts, posts, bonds, funding, or transfers.</footer></body></html>\n`;
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    const snap = latestJson(CENSUS_DIR);
    const rows = censusRows(snap?.data || {});
    const cards = loadCards();
    const watch = readJson(WATCHLIST_FILE, []);
    const watchlistTokens = Array.isArray(watch) ? watch : (watch?.tokens || watch?.tokenIds || []);
    const selected = selectRows(opts, rows, watchlistTokens);
    const agents = selected.rows.map(r => normalizeAgent(r, cards.get(String(r.tokenId)) || {}));
    const plan = buildPortfolioTriage({ agents, goal: opts.goal, selector: selected.selector, outDir: opts.out, maxActions: opts.maxActions });
    if (opts.json) console.log(JSON.stringify(plan, null, 2));
    else {
      console.log(`Normies portfolio triage: ${plan.summary.evaluatedRows} rows, top priority ${plan.summary.topPriority}`);
      console.log(`Wrote ${path.relative(ROOT, plan.outputs.markdown)}`);
      for (const row of plan.recommended) console.log(`- #${row.tokenId} ${row.goal}: ${row.status}, priority ${row.priority}, coverage ${row.coverage}%`);
    }
  } catch (err) {
    console.error(`portfolio-triage: ${err.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

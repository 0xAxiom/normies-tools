#!/usr/bin/env node
/**
 * handoff-briefcase.mjs - Portable local handoff bundle for Normies recipients.
 *
 * Collects the latest local Normies artifacts for a token, token set, or recent
 * agents, copies safe text artifacts into a single portable briefcase, hashes
 * every copied file, and writes a recipient-first README, manifest, HTML index,
 * acceptance checklist, and verify script. No network, no signing, no broadcasts.
 *
 * Usage:
 *   node src/agent-tools/handoff-briefcase.mjs --token 7593 --recipient builder
 *   node src/agent-tools/handoff-briefcase.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/handoff-briefcase.mjs --recent 3 --recipient agent
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const CARDS_DIR = path.join(DATA_DIR, 'agent-cards');
const DEFAULT_OUT = path.join(DATA_DIR, 'handoff-briefcases');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);
const COPY_EXTENSIONS = new Set(['.md', '.json', '.csv', '.txt', '.html', '.sh']);

const GOAL_ARTIFACTS = {
  handoff: ['handoff-closeout', 'handoff-delivery-room', 'handoff-decision-digest', 'recipient-war-room', 'evidence-locker', 'handoff-contract'],
  activation: ['health-monitor', 'launch-gate', 'safe-command-center', 'proof-pack', 'handoff-closeout'],
  service: ['service-playbook', 'eval-pack', 'launch-gate', 'recipient-briefing-matrix', 'handoff-closeout'],
  'public-profile': ['share-card', 'public-surface-review', 'launch-gate', 'proof-pack', 'handoff-closeout'],
  conversation: ['conversation-kit', 'relationship-map', 'agent-brief', 'handoff-simulator', 'proof-pack'],
  portfolio: ['portfolio-triage', 'progress-ledger', 'daily-brief', 'health-monitor', 'safe-command-center'],
};

const ARTIFACT_SPECS = [
  { kind: 'handoff-closeout', dir: 'handoff-closeouts', command: t => `node src/agent-tools/handoff-closeout.mjs --token ${t}` },
  { kind: 'handoff-delivery-room', dir: 'handoff-delivery-rooms', command: t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}` },
  { kind: 'handoff-decision-digest', dir: 'handoff-decision-digests', command: t => `node src/agent-tools/handoff-decision-digest.mjs --token ${t}` },
  { kind: 'recipient-war-room', dir: 'recipient-war-rooms', command: t => `node src/agent-tools/recipient-war-room.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t} --goal handoff` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', command: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { kind: 'health-monitor', dir: 'health-monitors', command: t => `node src/agent-tools/health-monitor.mjs --token ${t}` },
  { kind: 'launch-gate', dir: 'launch-gates', command: t => `node src/agent-tools/launch-gate.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
  { kind: 'proof-pack', dir: 'proof-packs', command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: 'service-playbook', dir: 'service-playbooks', command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: 'eval-pack', dir: 'eval-packs', command: t => `node src/agent-tools/eval-pack.mjs --token ${t}` },
  { kind: 'recipient-briefing-matrix', dir: 'recipient-briefing-matrices', command: t => `node src/agent-tools/recipient-briefing-matrix.mjs --token ${t}` },
  { kind: 'share-card', dir: 'share-cards', command: t => `node src/agent-tools/share-card.mjs --token ${t}` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', command: t => `node src/agent-tools/public-surface-review.mjs --token ${t}` },
  { kind: 'conversation-kit', dir: 'conversation-kits', command: t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5` },
  { kind: 'relationship-map', dir: 'relationship-maps', command: t => `node src/agent-tools/relationship-map.mjs --token ${t}` },
  { kind: 'agent-brief', dir: 'agent-briefs', command: t => `node src/agent-tools/agent-brief.mjs ${t}` },
  { kind: 'handoff-simulator', dir: 'handoff-simulations', command: t => `node src/agent-tools/handoff-simulator.mjs --token ${t}` },
  { kind: 'portfolio-triage', dir: 'portfolio-triage', command: t => `node src/agent-tools/portfolio-triage.mjs --token ${t}` },
  { kind: 'progress-ledger', dir: 'progress-ledgers', command: t => `node src/agent-tools/progress-ledger.mjs --token ${t}` },
  { kind: 'daily-brief', dir: 'daily-briefs', command: t => `node src/agent-tools/daily-brief.mjs --token ${t}` },
];

const HARD_PATTERNS = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: 'source mentions secret material' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bexecute now\b|\bsubmit bankr\b|\bbankr submit\b)/i, why: 'source suggests live execution' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, why: 'source suggests fund movement or trading' },
  { id: 'public-post', re: /\b(tweet now|post now|publish now|reply live now|open composer and post)\b/i, why: 'source suggests public posting without gates' },
];

const REVIEW_PATTERNS = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, why: 'source contains placeholder-shaped text' },
  { id: 'uncertain-evidence', re: /\b(probably|assume|unverified|unknown owner|unknown operator|not sure|maybe)\b/i, why: 'source contains uncertainty that recipient should see' },
  { id: 'dash-character', re: /[—–]/, why: 'downstream public-copy gate can reject dash characters' },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = normalizeChoice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = normalizeChoice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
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
  console.log(`Usage:\n  node src/agent-tools/handoff-briefcase.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/handoff-briefcase.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/handoff-briefcase.mjs --recent <N> [--recipient builder]\n\nWrites a portable local handoff briefcase: OPEN_ME.md, manifest JSON, copied text artifacts, acceptance checklist, verify script, CSV, and HTML index. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function normalizeChoice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 500000) { try { const st = fs.statSync(file); if (st.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function copy(src, dest, mode) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); if (mode) fs.chmodSync(dest, mode); }
function hashText(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'handoff-briefcase'; }
function isoDate(date) { return date.toISOString().slice(0, 10); }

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

function loadCards() {
  const cards = new Map();
  for (const file of safeList(CARDS_DIR).filter(f => f.endsWith('.json'))) {
    const card = readJson(path.join(CARDS_DIR, file), null);
    const tokenId = String(card?.tokenId ?? file.replace(/\.json$/, ''));
    if (/^\d+$/.test(tokenId)) cards.set(tokenId, card || {});
  }
  return cards;
}

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row, card = {}) { return { tokenId: String(row.tokenId ?? card.tokenId), name: String(card.name || row.name || `Normie #${row.tokenId}`), type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'), agentId: row.agentId ? String(row.agentId) : (card.agentId ? String(card.agentId) : 'unknown'), operator: String(row.registeredBy || card.registeredBy || 'unknown'), tagline: String(card.tagline || row.tagline || '').slice(0, 180) }; }

function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of safeList(cur)) {
      const full = path.join(cur, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) stack.push(full);
      else if (st.isFile()) out.push(full);
    }
  }
  return out.sort();
}

function artifactNameMatchesToken(name, tokenId) {
  return name.includes(`token-${tokenId}`) || (name.includes('tokens-') && name.split(/[^0-9]+/).includes(String(tokenId))) || name.includes('recent-');
}

function findLatestArtifact(spec, tokenId, dataDir = DATA_DIR) {
  const base = path.join(dataDir, spec.dir);
  const matches = safeList(base).filter(name => artifactNameMatchesToken(name, tokenId)).sort();
  const latest = matches.at(-1);
  return latest ? path.join(base, latest) : null;
}

function riskText(text) {
  return String(text || '').split(/\r?\n/).filter(line => {
    const l = line.toLowerCase();
    if (/\b(forbidden|never|do not|no live action|hard boundary|boundary|outside this tool|not perform)\b/.test(l)) return false;
    if (/\b(signing|broadcast|funding|bonding|posting|transfer|deploy|wallet action)\b/.test(l) && /\b(no|not|without|before any|outside|forbidden)\b/.test(l)) return false;
    return true;
  }).join('\n');
}

export function scanBriefcaseRisks(text) {
  const scanned = riskText(text);
  const findings = [];
  for (const rule of HARD_PATTERNS) if (rule.re.test(scanned)) findings.push({ ...rule, severity: 'block' });
  for (const rule of REVIEW_PATTERNS) if (rule.re.test(scanned)) findings.push({ ...rule, severity: 'review' });
  return findings.map(({ id, severity, why }) => ({ id, severity, why }));
}

function copyableFiles(dir) {
  return walkFiles(dir).filter(file => COPY_EXTENSIONS.has(path.extname(file).toLowerCase()) && fs.statSync(file).size <= 500000);
}

export function stageArtifact({ artifactDir, tokenId, kind, destRoot, copyFile = copy }) {
  const files = copyableFiles(artifactDir);
  const staged = [];
  for (const file of files) {
    const rel = path.relative(artifactDir, file).replaceAll(path.sep, '/');
    const destRel = `artifacts/token-${tokenId}/${kind}/${rel}`;
    const dest = path.join(destRoot, destRel);
    const mode = path.extname(file) === '.sh' ? 0o755 : undefined;
    copyFile(file, dest, mode);
    staged.push({ source: file, path: destRel, sha256: hashFile(file), bytes: fs.statSync(file).size });
  }
  const sampleText = files.map(f => readText(f, 80000)).join('\n');
  return { files: staged, findings: scanBriefcaseRisks(sampleText) };
}

function artifactDecision(artifacts) {
  const missing = artifacts.filter(a => a.status === 'MISSING').length;
  const hard = artifacts.reduce((n, a) => n + a.findings.filter(f => f.severity === 'block').length, 0);
  const review = artifacts.reduce((n, a) => n + a.findings.filter(f => f.severity === 'review').length, 0);
  if (hard > 0) return 'BLOCK';
  if (missing > 0 || review > 0) return 'REVIEW';
  return 'READY';
}

export function buildRecipientChecklist({ agent, goal, recipient, decision, artifacts }) {
  const present = artifacts.filter(a => a.status === 'PRESENT').length;
  return [
    `Open OPEN_ME.md first and review ${agent.name} #${agent.tokenId} as the ${recipient}.`,
    `Confirm goal ${goal} matches the handoff you were asked to evaluate.`,
    `Verify copied file hashes with ./verify-briefcase.sh before trusting attachments.`,
    `Evidence coverage is ${present}/${artifacts.length}; missing packets require repair before READY closeout.`,
    `Decision is ${decision}; answer ACCEPT only for READY, REVIEW for missing or warning items, REFUSE for hard-stop items.`,
    'Do not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast from this briefcase.',
  ];
}

export function buildBriefcase({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date(), writeFile = write, copyFile = copy }) {
  const requiredKinds = GOAL_ARTIFACTS[goal] || GOAL_ARTIFACTS.handoff;
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-briefcase`);
  const rows = agents.map(agent => {
    const artifacts = requiredKinds.map(kind => {
      const spec = ARTIFACT_SPECS.find(s => s.kind === kind);
      const artifactDir = spec ? findLatestArtifact(spec, agent.tokenId, dataDir) : null;
      if (!spec || !artifactDir) return { kind, status: 'MISSING', sourcePath: null, files: [], findings: [], repairCommand: spec?.command(agent.tokenId) || `create ${kind} for token ${agent.tokenId}` };
      const staged = stageArtifact({ artifactDir, tokenId: agent.tokenId, kind, destRoot: dir, copyFile });
      return { kind, status: staged.files.length ? 'PRESENT' : 'EMPTY', sourcePath: artifactDir, files: staged.files, findings: staged.findings, repairCommand: staged.findings.length ? spec.command(agent.tokenId) : null };
    });
    const decision = artifactDecision(artifacts);
    const missing = artifacts.filter(a => a.status !== 'PRESENT').map(a => a.kind);
    const findings = artifacts.flatMap(a => a.findings.map(f => ({ ...f, artifact: a.kind, sourcePath: a.sourcePath })));
    const repairCommands = artifacts.filter(a => a.status !== 'PRESENT' || a.findings.length).map(a => a.repairCommand || `node src/agent-tools/${a.kind}.mjs --token ${agent.tokenId}`);
    const checklist = buildRecipientChecklist({ agent, goal, recipient, decision, artifacts });
    const handoffNote = `${agent.name} #${agent.tokenId} briefcase is ${decision} for ${recipient} ${goal}. Copied artifacts: ${artifacts.filter(a => a.status === 'PRESENT').length}/${artifacts.length}. Missing: ${missing.length ? missing.join(', ') : 'none'}. Verify hashes before any review.`;
    return { tokenId: agent.tokenId, agent, decision, artifacts, missing, findings, repairCommands, checklist, handoffNote };
  });
  const summary = { agentCount: rows.length, ready: rows.filter(r => r.decision === 'READY').length, review: rows.filter(r => r.decision === 'REVIEW').length, block: rows.filter(r => r.decision === 'BLOCK').length, copiedFiles: rows.reduce((n, r) => n + r.artifacts.reduce((m, a) => m + a.files.length, 0), 0), missingEvidence: rows.reduce((n, r) => n + r.missing.length, 0), findings: rows.reduce((n, r) => n + r.findings.length, 0) };
  const manifest = { kind: 'normies-handoff-briefcase', createdAt: now instanceof Date ? now.toISOString() : String(now), selector, goal, recipient, summary, rows };
  manifest.receiptHash = hashText(JSON.stringify({ kind: manifest.kind, selector, goal, recipient, summary, rows: rows.map(r => ({ tokenId: r.tokenId, decision: r.decision, artifacts: r.artifacts.map(a => [a.kind, a.status, a.files.map(f => [f.path, f.sha256]), a.findings.map(f => f.id)]) })) }));
  manifest.outputs = { manifest: path.join(dir, 'briefcase-manifest.json'), openMe: path.join(dir, 'OPEN_ME.md'), html: path.join(dir, 'index.html'), csv: path.join(dir, 'briefcase-files.csv'), checklist: path.join(dir, 'recipient-acceptance-checklist.md'), verify: path.join(dir, 'verify-briefcase.sh'), commands: path.join(dir, 'safe-briefcase-repair-commands.sh') };
  writeFile(manifest.outputs.manifest, JSON.stringify(manifest, null, 2) + '\n');
  writeFile(manifest.outputs.openMe, renderOpenMe(manifest));
  writeFile(manifest.outputs.html, renderHtml(manifest));
  writeFile(manifest.outputs.csv, renderCsv(manifest));
  writeFile(manifest.outputs.checklist, renderChecklist(manifest));
  writeFile(manifest.outputs.verify, renderVerify(manifest), 0o755);
  writeFile(manifest.outputs.commands, renderCommands(manifest), 0o755);
  return manifest;
}

function renderOpenMe(packet) {
  const lines = ['# Normies handoff briefcase', '', `Receipt hash: ${packet.receiptHash}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, '', `Summary: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK. Copied files: ${packet.summary.copiedFiles}. Missing evidence: ${packet.summary.missingEvidence}. Findings: ${packet.summary.findings}.`, '', '## How to use this briefcase', '', '1. Run `./verify-briefcase.sh` from this directory.', '2. Open `index.html` or read the copied files under `artifacts/`.', '3. Answer ACCEPT only when the row is READY and hashes verify.', '4. Use `safe-briefcase-repair-commands.sh` only as a local repair queue.', '', 'Hard boundary: this briefcase never signs, broadcasts, posts, funds, bonds, deploys, swaps, claims, or transfers.', ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.agent.name} #${row.tokenId}: ${row.decision}`, '', row.handoffNote, '', '### Recipient checklist');
    for (const item of row.checklist) lines.push(`- ${item}`);
    lines.push('', '### Copied artifacts');
    for (const artifact of row.artifacts) lines.push(`- ${artifact.kind}: ${artifact.status}, files=${artifact.files.length}${artifact.sourcePath ? `, source=${artifact.sourcePath}` : ''}`);
    if (row.findings.length) {
      lines.push('', '### Findings');
      for (const finding of row.findings) lines.push(`- ${finding.severity.toUpperCase()} ${finding.id} in ${finding.artifact}: ${finding.why}`);
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies handoff briefcase</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e1d2;margin:32px;line-height:1.5}section{border:1px solid #333;padding:18px;margin:18px 0;background:#181818}code{background:#262626;padding:2px 5px}a{color:#d7c28a}.READY{color:#9ad18b}.REVIEW{color:#e0bd72}.BLOCK{color:#ff8b8b}</style></head><body><h1>Normies handoff briefcase</h1><p>Receipt <code>${packet.receiptHash}</code></p><p>${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK. Copied files: ${packet.summary.copiedFiles}.</p>${packet.rows.map(row => `<section><h2>${esc(row.agent.name)} #${esc(row.tokenId)} <span class="${row.decision}">${row.decision}</span></h2><p>${esc(row.handoffNote)}</p><h3>Checklist</h3><ul>${row.checklist.map(i => `<li>${esc(i)}</li>`).join('')}</ul><h3>Artifacts</h3><ul>${row.artifacts.map(a => `<li>${esc(a.kind)}: ${esc(a.status)} (${a.files.length} files)</li>`).join('')}</ul></section>`).join('')}<p>Local-only package. No live action is performed.</p></body></html>\n`;
}

function renderCsv(packet) {
  const lines = ['tokenId,name,decision,artifact,status,file,path,sha256,bytes,source'];
  for (const row of packet.rows) for (const a of row.artifacts) {
    if (!a.files.length) lines.push([row.tokenId, row.agent.name, row.decision, a.kind, a.status, '', '', '', 0, a.sourcePath || ''].map(csv).join(','));
    for (const f of a.files) lines.push([row.tokenId, row.agent.name, row.decision, a.kind, a.status, path.basename(f.path), f.path, f.sha256, f.bytes, a.sourcePath || ''].map(csv).join(','));
  }
  return lines.join('\n') + '\n';
}

function renderChecklist(packet) {
  const lines = ['# Recipient acceptance checklist', '', `Briefcase receipt: ${packet.receiptHash}`, ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.agent.name} #${row.tokenId}: ${row.decision}`, '');
    for (const item of row.checklist) lines.push(`- [ ] ${item}`);
    if (row.repairCommands.length) {
      lines.push('', 'Repair queue before acceptance:');
      for (const cmd of row.repairCommands) lines.push(`- \`${cmd}\``);
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

function renderVerify(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")"', 'fail=0'];
  for (const row of packet.rows) for (const artifact of row.artifacts) for (const file of artifact.files) {
    lines.push(`printf '%s  %s\n' '${file.sha256}' '${file.path}' | shasum -a 256 -c - >/dev/null || fail=1`);
  }
  lines.push('if [ "$fail" -ne 0 ]; then echo "briefcase verification failed" >&2; exit 1; fi', `echo "briefcase verification ok: ${packet.summary.copiedFiles} files"`);
  return lines.join('\n') + '\n';
}

function renderCommands(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'cd "$(dirname "$0")/../../.." 2>/dev/null || true', '# Local-only repair commands. Review before running.'];
  const seen = new Set();
  for (const row of packet.rows) for (const cmd of row.repairCommands) if (!seen.has(cmd)) { seen.add(cmd); lines.push(cmd); }
  if (seen.size === 0) lines.push('echo "No repair commands. Verify hashes, then review OPEN_ME.md."');
  return lines.join('\n') + '\n';
}

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) { console.error(`ERROR: ${err.message}`); process.exit(1); }
  if (opts.help) { usage(); return; }
  try {
    const rows = latestCensusRows();
    const cards = loadCards();
    const selected = selectRows(opts, rows);
    const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId))));
    const packet = buildBriefcase({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else {
      console.log(`Wrote handoff briefcase: ${packet.outputs.openMe}`);
      console.log(`Decision: ${packet.summary.ready} READY, ${packet.summary.review} REVIEW, ${packet.summary.block} BLOCK`);
      console.log(`Copied files: ${packet.summary.copiedFiles}`);
      console.log(`Receipt: ${packet.receiptHash}`);
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();

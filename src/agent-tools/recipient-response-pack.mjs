#!/usr/bin/env node
/**
 * recipient-response-pack.mjs - Offline recipient response packet builder.
 *
 * Turns existing local Normies handoff and activation artifacts into a safe
 * ACCEPT / REVIEW / REFUSE response pack a recipient can send back to the owner.
 * No network, no signing, no broadcasts, no public posting.
 *
 * Usage:
 *   node src/agent-tools/recipient-response-pack.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-response-pack.mjs --tokens 7593,294 --goal handoff --json
 *   node src/agent-tools/recipient-response-pack.mjs --recent 3 --recipient operator
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const CARDS_DIR = path.join(DATA_DIR, 'agent-cards');
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-response-packs');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient']);

const REQUIRED_BY_GOAL = {
  handoff: ['handoff-briefcase', 'handoff-closeout', 'handoff-delivery-room', 'handoff-contract', 'acceptance-lab'],
  activation: ['health-monitor', 'launch-gate', 'safe-command-center', 'activation-review-room', 'proof-pack'],
  service: ['service-playbook', 'eval-pack', 'launch-gate', 'public-surface-review', 'proof-pack'],
  'public-profile': ['share-card', 'public-surface-review', 'proof-pack', 'launch-gate', 'claim-room'],
  conversation: ['conversation-kit', 'relationship-map', 'agent-brief', 'proof-pack', 'handoff-simulator'],
  portfolio: ['portfolio-triage', 'progress-ledger', 'daily-brief', 'health-monitor', 'safe-command-center'],
};

const ARTIFACT_SPECS = [
  ['handoff-briefcase', 'handoff-briefcases', t => `node src/agent-tools/handoff-briefcase.mjs --token ${t}`],
  ['handoff-closeout', 'handoff-closeouts', t => `node src/agent-tools/handoff-closeout.mjs --token ${t}`],
  ['handoff-delivery-room', 'handoff-delivery-rooms', t => `node src/agent-tools/handoff-delivery-room.mjs --token ${t}`],
  ['handoff-contract', 'handoff-contracts', t => `node src/agent-tools/handoff-contract.mjs --token ${t}`],
  ['acceptance-lab', 'acceptance-labs', t => `node src/agent-tools/acceptance-lab.mjs --token ${t}`],
  ['health-monitor', 'health-monitors', t => `node src/agent-tools/health-monitor.mjs --token ${t}`],
  ['launch-gate', 'launch-gates', t => `node src/agent-tools/launch-gate.mjs --token ${t}`],
  ['safe-command-center', 'safe-command-centers', t => `node src/agent-tools/safe-command-center.mjs --token ${t}`],
  ['activation-review-room', 'activation-review-rooms', t => `node src/agent-tools/activation-review-room.mjs --token ${t}`],
  ['proof-pack', 'proof-packs', t => `node src/agent-tools/proof-pack.mjs --token ${t}`],
  ['service-playbook', 'service-playbooks', t => `node src/agent-tools/service-playbook.mjs --token ${t}`],
  ['eval-pack', 'eval-packs', t => `node src/agent-tools/eval-pack.mjs --token ${t}`],
  ['public-surface-review', 'public-surface-reviews', t => `node src/agent-tools/public-surface-review.mjs --token ${t}`],
  ['share-card', 'share-cards', t => `node src/agent-tools/share-card.mjs --token ${t}`],
  ['claim-room', 'claim-rooms', t => `node src/agent-tools/claim-room.mjs --token ${t}`],
  ['conversation-kit', 'conversation-kits', t => `node src/agent-tools/conversation-kit.mjs --source ${t} --recent 5`],
  ['relationship-map', 'relationship-maps', t => `node src/agent-tools/relationship-map.mjs --token ${t}`],
  ['agent-brief', 'agent-briefs', t => `node src/agent-tools/agent-brief.mjs ${t}`],
  ['handoff-simulator', 'handoff-simulations', t => `node src/agent-tools/handoff-simulator.mjs --token ${t}`],
  ['portfolio-triage', 'portfolio-triage', t => `node src/agent-tools/portfolio-triage.mjs --token ${t}`],
  ['progress-ledger', 'progress-ledgers', t => `node src/agent-tools/progress-ledger.mjs --token ${t}`],
  ['daily-brief', 'daily-briefs', t => `node src/agent-tools/daily-brief.mjs --token ${t}`],
].map(([kind, dir, command]) => ({ kind, dir, command }));

const HARD_RULES = [
  { id: 'secret-material', re: /\b(private key|seed phrase|wallet\.env|wallet\.key|NET_PRIVATE_KEY|mnemonic)\b/i, why: 'mentions secret material' },
  { id: 'live-execution', re: /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bexecute now\b|\bsubmit bankr\b|\bbankr submit\b)/i, why: 'suggests live execution' },
  { id: 'fund-movement', re: /\b(send funds|transfer funds|fund this wallet|swap now|claim now|bond tool pass now|move treasury|buy now|sell now)\b/i, why: 'suggests fund movement, bonding, or trading' },
  { id: 'public-write', re: /\b(tweet now|post now|publish now|reply live now|open composer and post)\b/i, why: 'suggests an ungated public write' },
];
const REVIEW_RULES = [
  { id: 'placeholder', re: /\b(TODO|TBD|example\.com|0xYourWalletAddress|your_key|fill me in|placeholder)\b/i, why: 'contains placeholder-shaped text' },
  { id: 'uncertain-evidence', re: /\b(probably|assume|unverified|unknown owner|unknown operator|not sure|maybe)\b/i, why: 'contains uncertainty a recipient should see' },
  { id: 'dash-character', re: /[—–]/, why: 'contains dash characters that public-copy gates can reject' },
];

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'handoff', recipient: 'recipient', out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--tokens') opts.tokens = parseTokenList(requireValue(argv, ++i, a));
    else if (a === '--recent') opts.recent = parsePositiveInt(requireValue(argv, ++i, a), '--recent', 100);
    else if (a === '--limit') opts.limit = parsePositiveInt(requireValue(argv, ++i, a), '--limit', 250);
    else if (a === '--goal') opts.goal = choice(requireValue(argv, ++i, a), GOALS, '--goal');
    else if (a === '--recipient') opts.recipient = choice(requireValue(argv, ++i, a), RECIPIENTS, '--recipient');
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
  console.log(`Usage:\n  node src/agent-tools/recipient-response-pack.mjs --token <tokenId> [--goal handoff|activation|service|public-profile|conversation|portfolio] [--recipient owner|agent|builder|operator|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/recipient-response-pack.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/recipient-response-pack.mjs --recent <N> [--recipient builder]\n\nWrites an offline recipient response packet: response.md, response.json, response.html, owner-questions.csv, and safe-reply-drafts.txt. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 250000) { try { const st = fs.statSync(file); if (st.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha(text) { return createHash('sha256').update(text).digest('hex'); }
function fileSha(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'recipient-response-pack'; }
function isoDate(d) { return d.toISOString().slice(0, 10); }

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
function normalizeAgent(row, card = {}) { return { tokenId: String(row.tokenId ?? card.tokenId), name: String(card.name || row.name || `Normie #${row.tokenId}`), type: String(card.type || row.type || card?.traits?.attributes?.Type || 'Unknown'), agentId: String(row.agentId || card.agentId || 'unknown'), operator: String(row.registeredBy || card.registeredBy || 'unknown'), tagline: String(card.tagline || row.tagline || '').slice(0, 180) }; }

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

function activeText(text) {
  return String(text || '').split(/\r?\n/).filter(line => {
    const l = line.toLowerCase();
    if (/\b(forbidden|never|do not|no live action|hard boundary|boundary|outside this tool|not perform)\b/.test(l)) return false;
    if (/\b(signing|broadcast|funding|bonding|posting|transfer|deploy|wallet action)\b/.test(l) && /\b(no|not|without|before any|outside|forbidden)\b/.test(l)) return false;
    return true;
  }).join('\n');
}

export function scanResponseRisks(text) {
  const scanned = activeText(text);
  const findings = [];
  for (const rule of HARD_RULES) if (rule.re.test(scanned)) findings.push({ ...rule, severity: 'block' });
  for (const rule of REVIEW_RULES) if (rule.re.test(scanned)) findings.push({ ...rule, severity: 'review' });
  return findings.map(({ id, severity, why }) => ({ id, severity, why }));
}

function textFiles(dir) {
  const allowed = new Set(['.md', '.json', '.csv', '.txt', '.html']);
  return walkFiles(dir).filter(file => allowed.has(path.extname(file).toLowerCase()) && fs.statSync(file).size <= 250000);
}

export function inspectArtifact({ spec, tokenId, dataDir = DATA_DIR }) {
  const dir = findLatestArtifact(spec, tokenId, dataDir);
  if (!dir) return { kind: spec.kind, status: 'MISSING', sourcePath: null, files: [], findings: [], evidence: [], repairCommand: spec.command(tokenId) };
  const files = textFiles(dir);
  const findings = [];
  const evidence = [];
  for (const file of files) {
    const text = readText(file);
    const rel = path.relative(dir, file).replaceAll(path.sep, '/');
    const fileFindings = scanResponseRisks(text).map(f => ({ ...f, file: rel }));
    findings.push(...fileFindings);
    evidence.push({ file: rel, path: file, bytes: fs.statSync(file).size, sha256: fileSha(file), excerpt: excerpt(text) });
  }
  return { kind: spec.kind, status: files.length ? 'PRESENT' : 'EMPTY', sourcePath: dir, files: files.map(f => path.relative(dir, f).replaceAll(path.sep, '/')), findings, evidence: evidence.slice(0, 8), repairCommand: findings.some(f => f.severity === 'block') ? spec.command(tokenId) : null };
}

function excerpt(text) {
  const line = String(text || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  return line.replace(/\s+/g, ' ').slice(0, 180);
}

export function decisionForArtifacts(artifacts) {
  const hard = artifacts.reduce((n, a) => n + a.findings.filter(f => f.severity === 'block').length, 0);
  const review = artifacts.reduce((n, a) => n + a.findings.filter(f => f.severity === 'review').length, 0);
  const missing = artifacts.filter(a => a.status === 'MISSING' || a.status === 'EMPTY').length;
  if (hard > 0) return 'REFUSE';
  if (missing > 0 || review > 0) return 'REVIEW';
  return 'ACCEPT';
}

export function buildReplyDraft({ agent, goal, recipient, decision, artifacts }) {
  const present = artifacts.filter(a => a.status === 'PRESENT').length;
  const missing = artifacts.filter(a => a.status !== 'PRESENT').map(a => a.kind);
  const hard = artifacts.flatMap(a => a.findings.filter(f => f.severity === 'block').map(f => `${a.kind}:${f.id}`));
  const review = artifacts.flatMap(a => a.findings.filter(f => f.severity === 'review').map(f => `${a.kind}:${f.id}`));
  if (decision === 'ACCEPT') {
    return `ACCEPT ${agent.name} #${agent.tokenId} for ${goal}. I verified ${present}/${artifacts.length} local evidence packets and found no hard-stop or review findings. I can proceed as the ${recipient} inside the listed safe local verbs only.`;
  }
  if (decision === 'REFUSE') {
    return `REFUSE ${agent.name} #${agent.tokenId} for ${goal}. The packet contains hard-stop findings: ${hard.join(', ')}. Please repair those local artifacts first. I will not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast.`;
  }
  const gaps = [...missing, ...review].slice(0, 8).join(', ') || 'evidence gaps';
  return `REVIEW ${agent.name} #${agent.tokenId} for ${goal}. I found ${present}/${artifacts.length} local evidence packets, but need repairs or answers for ${gaps}. I can rerun the safe local commands after the owner updates the packet.`;
}

function ownerQuestions({ agent, decision, artifacts }) {
  const questions = [];
  for (const a of artifacts) {
    if (a.status !== 'PRESENT') questions.push({ tokenId: agent.tokenId, priority: 'missing', artifact: a.kind, question: `Can you generate ${a.kind} for Normie #${agent.tokenId}?`, safeCommand: a.repairCommand });
    for (const f of a.findings) questions.push({ tokenId: agent.tokenId, priority: f.severity, artifact: a.kind, question: `Can you repair ${f.id} in ${a.kind} before I accept this packet?`, safeCommand: a.repairCommand || `node src/agent-tools/${a.kind}.mjs --token ${agent.tokenId}` });
  }
  if (!questions.length && decision === 'ACCEPT') questions.push({ tokenId: agent.tokenId, priority: 'accept', artifact: 'packet', question: 'No owner question remains; confirm recipient may proceed with safe local-only review.', safeCommand: `node src/agent-tools/recipient-response-pack.mjs --token ${agent.tokenId}` });
  return questions;
}

export function buildResponsePack({ agents, selector, goal, recipient, outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date(), writeFile = write }) {
  const required = REQUIRED_BY_GOAL[goal] || REQUIRED_BY_GOAL.handoff;
  const specs = required.map(kind => ARTIFACT_SPECS.find(s => s.kind === kind)).filter(Boolean);
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-response`);
  const rows = agents.map(agent => {
    const artifacts = specs.map(spec => inspectArtifact({ spec, tokenId: agent.tokenId, dataDir }));
    const decision = decisionForArtifacts(artifacts);
    const replyDraft = buildReplyDraft({ agent, goal, recipient, decision, artifacts });
    return { agent, decision, replyDraft, artifacts, ownerQuestions: ownerQuestions({ agent, decision, artifacts }) };
  });
  const summary = { accept: rows.filter(r => r.decision === 'ACCEPT').length, review: rows.filter(r => r.decision === 'REVIEW').length, refuse: rows.filter(r => r.decision === 'REFUSE').length };
  const packet = { kind: 'recipient-response-pack', generatedAt: now.toISOString(), selector, goal, recipient, summary, rows };
  const json = JSON.stringify(packet, null, 2) + '\n';
  const outputs = {
    markdown: path.join(dir, 'response.md'),
    json: path.join(dir, 'response.json'),
    html: path.join(dir, 'response.html'),
    questions: path.join(dir, 'owner-questions.csv'),
    drafts: path.join(dir, 'safe-reply-drafts.txt'),
  };
  writeFile(outputs.markdown, renderMarkdown(packet));
  writeFile(outputs.json, json);
  writeFile(outputs.html, renderHtml(packet));
  writeFile(outputs.questions, renderQuestionsCsv(packet));
  writeFile(outputs.drafts, rows.map(r => r.replyDraft).join('\n\n') + '\n');
  packet.outputs = outputs;
  packet.sha256 = { json: sha(json), markdown: sha(renderMarkdown(packet)) };
  return packet;
}

function renderMarkdown(packet) {
  const lines = [`# Normies recipient response pack`, '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient role: ${packet.recipient}`, `Summary: ACCEPT ${packet.summary.accept} / REVIEW ${packet.summary.review} / REFUSE ${packet.summary.refuse}`, '', '## Safe boundary', '', 'This packet is local-only. It does not sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast. Use it to answer the owner with evidence-backed acceptance, review, or refusal.', ''];
  for (const row of packet.rows) {
    lines.push(`## ${row.decision}: ${row.agent.name} #${row.agent.tokenId}`, '', `Type: ${row.agent.type}`, `Agent ID: ${row.agent.agentId}`, `Operator: ${row.agent.operator}`, '', '### Draft response', '', row.replyDraft, '', '### Artifact evidence', '');
    for (const a of row.artifacts) {
      lines.push(`- ${a.kind}: ${a.status}${a.sourcePath ? ` (${a.sourcePath})` : ''}`);
      for (const f of a.findings.slice(0, 5)) lines.push(`  - ${f.severity.toUpperCase()} ${f.id}: ${f.why}${f.file ? ` in ${f.file}` : ''}`);
    }
    lines.push('', '### Owner questions', '');
    for (const q of row.ownerQuestions.slice(0, 12)) lines.push(`- [${q.priority}] ${q.question} Safe command: ${q.safeCommand}`);
    lines.push('');
  }
  return lines.join('\n');
}

function renderQuestionsCsv(packet) {
  const rows = [['tokenId', 'decision', 'priority', 'artifact', 'question', 'safeCommand']];
  for (const row of packet.rows) for (const q of row.ownerQuestions) rows.push([q.tokenId, row.decision, q.priority, q.artifact, q.question, q.safeCommand]);
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient response pack</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e4dc;margin:2rem;line-height:1.45}section{border:1px solid #3a3731;padding:1rem;margin:1rem 0;background:#181612}.ACCEPT{border-left:4px solid #72a276}.REVIEW{border-left:4px solid #c7a85a}.REFUSE{border-left:4px solid #b45d5d}code{color:#d9c28f}li{margin:.3rem 0}</style></head><body><h1>Normies recipient response pack</h1><p>${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)} | ${esc(packet.recipient)}</p><p>ACCEPT ${packet.summary.accept} / REVIEW ${packet.summary.review} / REFUSE ${packet.summary.refuse}</p>${packet.rows.map(row => `<section class="${row.decision}"><h2>${esc(row.decision)}: ${esc(row.agent.name)} #${esc(row.agent.tokenId)}</h2><p>${esc(row.replyDraft)}</p><h3>Artifacts</h3><ul>${row.artifacts.map(a => `<li><strong>${esc(a.kind)}</strong>: ${esc(a.status)}${a.findings.length ? `<ul>${a.findings.slice(0,5).map(f => `<li>${esc(f.severity)} ${esc(f.id)}: ${esc(f.why)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul><h3>Owner questions</h3><ul>${row.ownerQuestions.slice(0,12).map(q => `<li>${esc(q.priority)}: ${esc(q.question)} <code>${esc(q.safeCommand)}</code></li>`).join('')}</ul></section>`).join('')}</body></html>\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { usage(); return 0; }
  const rows = latestCensusRows();
  const cards = loadCards();
  const selected = selectRows(opts, rows);
  const agents = selected.rows.map(row => normalizeAgent(row, cards.get(String(row.tokenId)) || {}));
  const packet = buildResponsePack({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify({ output: packet.outputs.json, summary: packet.summary, sha256: packet.sha256 }, null, 2));
  else console.log(`Wrote recipient response pack: ${packet.outputs.markdown}\nSummary: ACCEPT ${packet.summary.accept} / REVIEW ${packet.summary.review} / REFUSE ${packet.summary.refuse}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(`ERROR: ${err.message}`); process.exit(1); });
}

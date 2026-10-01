#!/usr/bin/env node
/**
 * recipient-proof-route.mjs - Offline recipient proof route for Normies handoffs.
 *
 * Builds a recipient-facing proof map from local Normies artifacts: which files
 * answer which objections, what evidence is missing, and which safe local
 * commands should be run next. No network, no signing, no broadcasts, no posts.
 *
 * Usage:
 *   node src/agent-tools/recipient-proof-route.mjs --token 7593 --recipient builder
 *   node src/agent-tools/recipient-proof-route.mjs --tokens 7593,294 --goal service --json
 *   node src/agent-tools/recipient-proof-route.mjs --recent 3 --goal handoff
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const CENSUS_DIR = path.join(DATA_DIR, 'census');
const DEFAULT_OUT = path.join(DATA_DIR, 'recipient-proof-routes');
const MAX_TOKEN = 9999;
const GOALS = new Set(['handoff', 'activation', 'service', 'public-profile', 'conversation', 'portfolio', 'any']);
const RECIPIENTS = new Set(['owner', 'agent', 'builder', 'operator', 'collector', 'recipient', 'any']);

const EVIDENCE_SOURCES = [
  { kind: 'handoff-briefcase', dir: 'handoff-briefcases', command: t => `node src/agent-tools/handoff-briefcase.mjs --token ${t}` },
  { kind: 'recipient-response-pack', dir: 'recipient-response-packs', command: t => `node src/agent-tools/recipient-response-pack.mjs --token ${t}` },
  { kind: 'recipient-action-queue', dir: 'recipient-action-queues', command: t => `node src/agent-tools/recipient-action-queue.mjs --token ${t}` },
  { kind: 'handoff-closeout', dir: 'handoff-closeouts', command: t => `node src/agent-tools/handoff-closeout.mjs --token ${t}` },
  { kind: 'handoff-decision-digest', dir: 'handoff-decision-digests', command: t => `node src/agent-tools/handoff-decision-digest.mjs --token ${t}` },
  { kind: 'recipient-war-room', dir: 'recipient-war-rooms', command: t => `node src/agent-tools/recipient-war-room.mjs --token ${t}` },
  { kind: 'evidence-locker', dir: 'evidence-lockers', command: t => `node src/agent-tools/evidence-locker.mjs --token ${t}` },
  { kind: 'handoff-contract', dir: 'handoff-contracts', command: t => `node src/agent-tools/handoff-contract.mjs --token ${t}` },
  { kind: 'acceptance-lab', dir: 'acceptance-labs', command: t => `node src/agent-tools/acceptance-lab.mjs --token ${t}` },
  { kind: 'handoff-scorecard', dir: 'handoff-scorecards', command: t => `node src/agent-tools/handoff-scorecard.mjs --token ${t}` },
  { kind: 'safe-command-center', dir: 'safe-command-centers', command: t => `node src/agent-tools/safe-command-center.mjs --token ${t}` },
  { kind: 'proof-pack', dir: 'proof-packs', command: t => `node src/agent-tools/proof-pack.mjs --token ${t}` },
  { kind: 'launch-gate', dir: 'launch-gates', command: t => `node src/agent-tools/launch-gate.mjs --token ${t}` },
  { kind: 'service-playbook', dir: 'service-playbooks', command: t => `node src/agent-tools/service-playbook.mjs --token ${t}` },
  { kind: 'public-surface-review', dir: 'public-surface-reviews', command: t => `node src/agent-tools/public-surface-review.mjs --token ${t}` },
];

const QUESTION_RULES = [
  { id: 'identity', question: 'Who is this Normie and what evidence identifies it?', terms: ['identity', 'agent', 'token', 'name', 'persona', 'agentid', 'operator'] },
  { id: 'scope', question: 'What is the allowed scope for the recipient?', terms: ['scope', 'allowed', 'forbidden', 'contract', 'boundary', 'live action'] },
  { id: 'evidence', question: 'Which local files prove the handoff claims?', terms: ['evidence', 'sha256', 'hash', 'manifest', 'receipt', 'locker'] },
  { id: 'safety', question: 'What hard stops or safety findings must be handled first?', terms: ['safe', 'safety', 'hard stop', 'block', 'refuse', 'risk', 'hazard'] },
  { id: 'commands', question: 'Which local-only commands can be rerun next?', terms: ['command', 'node src/agent-tools', 'repair', 'rerun', 'local-only'] },
  { id: 'acceptance', question: 'Can the recipient accept, review, or refuse the bundle?', terms: ['accept', 'review', 'refuse', 'decision', 'ready', 'checklist'] },
];

const HARD_COMMAND_RE = /(?:--send|--live|cast\s+send|forge\s+script\b.*--broadcast|\bPRIVATE_KEY\b|\bNET_PRIVATE_KEY\b|\bwallet\.env\b|\bclaim now\b|\bswap now\b|\bbond .* now\b|\bpost now\b|\btweet now\b)/i;
const HARD_TEXT_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|seed phrase|cast\s+send|--broadcast|--send\b|--live\b|submit bankr|bond tool pass now|transfer funds|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { token: null, tokens: null, recent: null, limit: 10, goal: 'any', recipient: 'any', out: DEFAULT_OUT, json: false, help: false };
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
  console.log(`Usage:\n  node src/agent-tools/recipient-proof-route.mjs --token <tokenId> [--goal any|handoff|activation|service|public-profile|conversation|portfolio] [--recipient any|builder|operator|owner|agent|collector|recipient] [--out <dir>] [--json]\n  node src/agent-tools/recipient-proof-route.mjs --tokens <id,id,...> [--goal handoff]\n  node src/agent-tools/recipient-proof-route.mjs --recent <N> [--recipient builder]\n\nWrites an offline recipient proof route: proof-route.md, proof-route.json, proof-route.csv, proof-route.html, and verify-proof-route.sh. No network, no signing, no broadcasts.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_TOKEN) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function parseTokenList(v) { const ids = String(v).split(',').map(x => parseToken(x.trim())).filter(Boolean); const unique = [...new Set(ids)]; if (!unique.length) throw new Error('--tokens requires at least one token id'); return unique; }
function parsePositiveInt(v, label, max) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be an integer from 1 to ${max}`); return n; }
function choice(v, allowed, label) { const s = String(v || '').toLowerCase(); if (!allowed.has(s)) throw new Error(`${label} must be one of: ${[...allowed].join(', ')}`); return s; }
function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readText(file, maxBytes = 400000) { try { const st = fs.statSync(file); if (st.size > maxBytes) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function write(file, body, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); }
function sha(text) { return createHash('sha256').update(text).digest('hex'); }
function hashFile(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function csv(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
function esc(s) { return String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'recipient-proof-route'; }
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

function fallbackRow(tokenId) { return { tokenId: String(tokenId), name: `Normie #${tokenId}`, type: 'Unknown', registeredBy: 'unknown', agentId: 'unknown', missingFromCensus: true }; }
function selectRows(opts, rows) { if (opts.token !== null) return { rows: [rows.find(r => String(r.tokenId) === opts.token) || fallbackRow(opts.token)], selector: `token-${opts.token}` }; if (opts.tokens) return { rows: opts.tokens.map(t => rows.find(r => String(r.tokenId) === t) || fallbackRow(t)), selector: `tokens-${opts.tokens.join('-')}` }; return { rows: rows.slice(0, opts.recent).slice(0, opts.limit), selector: `recent-${opts.recent}` }; }
function normalizeAgent(row) { return { tokenId: String(row.tokenId), name: String(row.name || `Normie #${row.tokenId}`), type: String(row.type || 'Unknown'), agentId: String(row.agentId || 'unknown'), operator: String(row.registeredBy || row.operator || 'unknown') }; }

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

export function findLatestEvidence({ tokenId, dataDir = DATA_DIR }) {
  return EVIDENCE_SOURCES.map(spec => {
    const base = path.join(dataDir, spec.dir);
    const match = safeList(base).filter(name => artifactNameMatchesToken(name, tokenId)).sort().at(-1);
    const dir = match ? path.join(base, match) : null;
    return { ...spec, status: dir ? 'PRESENT' : 'MISSING', dir };
  });
}

function textFiles(dir) {
  if (!dir) return [];
  return walkFiles(dir).filter(file => ['.md', '.json', '.csv', '.txt', '.html', '.sh'].includes(path.extname(file).toLowerCase()) && fs.statSync(file).size <= 400000);
}

function scoreFileForQuestion(file, question) {
  const text = readText(file).toLowerCase();
  const hits = question.terms.filter(term => text.includes(term)).length;
  const nameHit = question.terms.filter(term => file.toLowerCase().includes(term.replaceAll(' ', '-'))).length;
  return hits + nameHit;
}

export function buildProofRows({ agent, evidence }) {
  const rows = [];
  const findings = [];
  for (const q of QUESTION_RULES) {
    const candidates = [];
    for (const ev of evidence.filter(e => e.status === 'PRESENT')) {
      for (const file of textFiles(ev.dir)) {
        const score = scoreFileForQuestion(file, q);
        if (score > 0) candidates.push({ kind: ev.kind, file, rel: path.relative(ROOT, file).replaceAll(path.sep, '/'), score, sha256: hashFile(file) });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));
    const top = candidates.slice(0, 3);
    rows.push({ tokenId: agent.tokenId, name: agent.name, questionId: q.id, question: q.question, status: top.length ? 'ANSWERED' : 'MISSING', evidence: top });
    if (!top.length) findings.push({ tokenId: agent.tokenId, severity: 'review', id: `missing-${q.id}`, detail: q.question });
  }
  for (const ev of evidence.filter(e => e.status === 'PRESENT')) {
    const sample = textFiles(ev.dir).slice(0, 12).map(f => readText(f, 60000)).join('\n');
    if (HARD_TEXT_RE.test(sample)) findings.push({ tokenId: agent.tokenId, severity: 'block', id: `unsafe-text-${ev.kind}`, detail: `${ev.kind} contains live-action-shaped text requiring review` });
  }
  for (const ev of evidence.filter(e => e.status === 'MISSING')) findings.push({ tokenId: agent.tokenId, severity: 'review', id: `missing-${ev.kind}`, detail: `Run ${ev.command(agent.tokenId)} to create ${ev.kind}` });
  return { rows, findings };
}

function safeCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd || HARD_COMMAND_RE.test(cmd)) return null;
  if (!/^node src\/agent-tools\/[a-z0-9-]+\.mjs\b/.test(cmd)) return null;
  return cmd;
}

function repairCommands(agent, evidence, rows) {
  const missingKinds = evidence.filter(e => e.status === 'MISSING').slice(0, 8).map(e => safeCommand(e.command(agent.tokenId))).filter(Boolean);
  const missingQuestions = rows.filter(r => r.status === 'MISSING').slice(0, 4).map(r => {
    if (r.questionId === 'identity') return `node src/agent-tools/handoff-briefcase.mjs --token ${agent.tokenId}`;
    if (r.questionId === 'safety') return `node src/agent-tools/launch-gate.mjs --token ${agent.tokenId}`;
    if (r.questionId === 'commands') return `node src/agent-tools/safe-command-center.mjs --token ${agent.tokenId}`;
    return `node src/agent-tools/proof-pack.mjs --token ${agent.tokenId}`;
  }).map(safeCommand).filter(Boolean);
  return [...new Set([...missingQuestions, ...missingKinds])];
}

export function buildProofRoute({ agents, selector, goal = 'any', recipient = 'any', outDir = DEFAULT_OUT, dataDir = DATA_DIR, now = new Date(), writeFile = write }) {
  const stamp = isoDate(now);
  const dir = path.join(outDir, `${stamp}-${slug(selector)}-${goal}-${recipient}-proof-route`);
  const agentRows = agents.map(agent => {
    const evidence = findLatestEvidence({ tokenId: agent.tokenId, dataDir });
    const proof = buildProofRows({ agent, evidence });
    return { agent, evidence: evidence.map(({ kind, status, dir, command }) => ({ kind, status, dir, command: command(agent.tokenId) })), proofRows: proof.rows, findings: proof.findings, commands: repairCommands(agent, evidence, proof.rows) };
  });
  const proofRows = agentRows.flatMap(a => a.proofRows);
  const findings = agentRows.flatMap(a => a.findings);
  const commands = [...new Set(agentRows.flatMap(a => a.commands))];
  const summary = { agents: agents.length, questions: proofRows.length, answered: proofRows.filter(r => r.status === 'ANSWERED').length, missing: proofRows.filter(r => r.status === 'MISSING').length, blocks: findings.filter(f => f.severity === 'block').length, review: findings.filter(f => f.severity === 'review').length, commands: commands.length };
  const packet = { kind: 'recipient-proof-route', generatedAt: now.toISOString(), selector, goal, recipient, summary, agentRows, proofRows, findings, commands };
  const outputs = { markdown: path.join(dir, 'proof-route.md'), json: path.join(dir, 'proof-route.json'), csv: path.join(dir, 'proof-route.csv'), html: path.join(dir, 'proof-route.html'), verify: path.join(dir, 'verify-proof-route.sh') };
  const json = JSON.stringify(packet, null, 2) + '\n';
  writeFile(outputs.markdown, renderMarkdown(packet));
  writeFile(outputs.json, json);
  writeFile(outputs.csv, renderCsv(packet));
  writeFile(outputs.html, renderHtml(packet));
  writeFile(outputs.verify, renderVerify(packet), 0o755);
  packet.outputs = outputs;
  packet.sha256 = { json: sha(json), markdown: sha(renderMarkdown(packet)), verify: sha(renderVerify(packet)) };
  return packet;
}

function renderMarkdown(packet) {
  const lines = ['# Normies recipient proof route', '', `Generated: ${packet.generatedAt}`, `Selector: ${packet.selector}`, `Goal: ${packet.goal}`, `Recipient: ${packet.recipient}`, `Summary: ${packet.summary.answered}/${packet.summary.questions} proof questions answered, ${packet.summary.blocks} block findings, ${packet.summary.review} review findings`, '', '## Safe boundary', '', 'This proof route is local-only. It does not read secrets, sign, fund, bond, post, deploy, transfer, claim, swap, or broadcast. It maps recipient questions to existing local proof files and lists safe commands for missing proof.', '', '## Proof map', ''];
  for (const row of packet.proofRows) {
    lines.push(`### ${row.status}: ${row.question} (${row.name} #${row.tokenId})`, '');
    if (row.evidence.length) for (const ev of row.evidence) lines.push(`- ${ev.kind}: ${ev.rel} (sha256 ${ev.sha256.slice(0, 16)}..., score ${ev.score})`);
    else lines.push('- Missing local evidence for this question.');
    lines.push('');
  }
  lines.push('## Findings', '');
  if (!packet.findings.length) lines.push('- None.');
  for (const f of packet.findings) lines.push(`- ${f.severity.toUpperCase()} ${f.id}: ${f.detail}`);
  lines.push('', '## Safe repair commands', '');
  if (!packet.commands.length) lines.push('- No missing-proof commands needed.');
  for (const cmd of packet.commands) lines.push(`    ${cmd}`);
  lines.push('');
  return lines.join('\n');
}

function renderCsv(packet) {
  const rows = [['tokenId', 'name', 'questionId', 'status', 'topEvidenceKind', 'topEvidencePath', 'topEvidenceSha256']];
  for (const row of packet.proofRows) rows.push([row.tokenId, row.name, row.questionId, row.status, row.evidence[0]?.kind || '', row.evidence[0]?.rel || '', row.evidence[0]?.sha256 || '']);
  return rows.map(r => r.map(csv).join(',')).join('\n') + '\n';
}

function renderVerify(packet) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Verifies that proof-route evidence files still exist locally. No network, no signing, no broadcasts.', ''];
  const files = [...new Set(packet.proofRows.flatMap(r => r.evidence.map(e => e.rel)))];
  if (!files.length) lines.push('echo "No evidence files were linked."');
  for (const file of files) lines.push(`test -s ${JSON.stringify(file)}`, `echo "ok ${file}"`);
  lines.push('echo "recipient proof route verified"');
  return lines.join('\n') + '\n';
}

function renderHtml(packet) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Normies recipient proof route</title><style>body{font-family:ui-sans-serif,system-ui;background:#111;color:#e8e4dc;margin:2rem;line-height:1.45}.row{border:1px solid #3a3731;padding:1rem;margin:1rem 0;background:#181612}.MISSING{border-left:4px solid #b45d5d}.ANSWERED{border-left:4px solid #6f916e}code{color:#d9c28f;white-space:pre-wrap}</style></head><body><h1>Normies recipient proof route</h1><p>${esc(packet.generatedAt)} | ${esc(packet.selector)} | ${esc(packet.goal)} | ${esc(packet.recipient)}</p><p>${packet.summary.answered}/${packet.summary.questions} answered, ${packet.summary.blocks} block findings, ${packet.summary.review} review findings</p>${packet.proofRows.map(r => `<section class="row ${esc(r.status)}"><h2>${esc(r.status)}: ${esc(r.question)}</h2><p>${esc(r.name)} #${esc(r.tokenId)}</p>${r.evidence.length ? `<ul>${r.evidence.map(e => `<li>${esc(e.kind)} <code>${esc(e.rel)}</code> ${esc(e.sha256.slice(0, 16))}</li>`).join('')}</ul>` : '<p>Missing local evidence.</p>'}</section>`).join('')}<h2>Safe repair commands</h2><pre>${esc(packet.commands.join('\n') || 'No missing-proof commands needed.')}</pre></body></html>\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { usage(); return 0; }
  const rows = latestCensusRows();
  const selected = selectRows(opts, rows);
  const agents = selected.rows.map(normalizeAgent);
  const packet = buildProofRoute({ agents, selector: selected.selector, goal: opts.goal, recipient: opts.recipient, outDir: opts.out });
  if (opts.json) console.log(JSON.stringify({ output: packet.outputs.json, summary: packet.summary, sha256: packet.sha256 }, null, 2));
  else console.log(`Wrote recipient proof route: ${packet.outputs.markdown}\nSummary: ${packet.summary.answered}/${packet.summary.questions} questions answered, ${packet.summary.blocks} block findings, ${packet.summary.review} review findings`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(`ERROR: ${err.message}`); process.exit(1); });
}

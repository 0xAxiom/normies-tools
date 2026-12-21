#!/usr/bin/env node
/** Build a local multi-Normie activation campaign from cached identity cards. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ROOT = path.join(ROOT, 'data');
const DEFAULT_OUT = path.join(ROOT, 'data', 'activation-campaigns');
const UNSAFE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.(?:env|key)|cast\s+send|--broadcast|--send\b|--live\b|submit\s+bankr|transfer\s+funds|deploy\s+now|tweet\s+now|post\s+now|buy\s+now|sell\s+now)/i;
const sha256 = body => createHash('sha256').update(body).digest('hex');
const rel = file => path.relative(ROOT, file).replaceAll(path.sep, '/');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const value = (argv, index, flag) => { const v = argv[index]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; };

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: DEFAULT_OUT, tokens: [], operator: 'operator', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(value(argv, ++i, arg));
    else if (arg === '--out') opts.out = path.resolve(value(argv, ++i, arg));
    else if (arg === '--tokens') opts.tokens = value(argv, ++i, arg).split(',').map(v => v.trim()).filter(Boolean);
    else if (arg === '--operator') opts.operator = value(argv, ++i, arg);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.help && !opts.tokens.length) throw new Error('--tokens requires one or more token IDs');
  if (opts.tokens.some(token => !/^\d+$/.test(token))) throw new Error('--tokens accepts numeric token IDs only');
  opts.tokens = [...new Set(opts.tokens)];
  return opts;
}

function cardFile(root, tokenId) {
  const file = path.join(root, 'agent-cards', `${tokenId}.json`);
  return fs.existsSync(file) ? file : null;
}

function loadCard(root, tokenId) {
  const file = cardFile(root, tokenId);
  if (!file) return { tokenId, found: false, name: `Normie #${tokenId}`, type: 'unknown', tagline: '', traits: [], source: null };
  const body = fs.readFileSync(file, 'utf8');
  const card = JSON.parse(body);
  return {
    tokenId,
    found: true,
    name: card.name || card.traits?.name || `Normie #${tokenId}`,
    type: card.type || card.traits?.attributes?.Type || 'unknown',
    tagline: card.tagline || '',
    traits: Array.isArray(card.personalityTraits) ? card.personalityTraits.slice(0, 3) : [],
    source: { file: rel(file), sha256: sha256(body) },
  };
}

function routeFor(agent) {
  if (!agent.found) return { phase: 'inspect', priority: 'P0', action: `profile Normie #${agent.tokenId} from a trusted local or operator-provided source` };
  if (!agent.tagline || !agent.traits.length) return { phase: 'prepare', priority: 'P1', action: `enrich the cached identity card for Normie #${agent.tokenId} before handoff` };
  return { phase: 'review', priority: 'P2', action: `review the bounded persona handoff for Normie #${agent.tokenId}` };
}

export function buildActivationCampaign({ root = DEFAULT_ROOT, tokens, operator = 'operator', now = new Date() } = {}) {
  if (!Array.isArray(tokens) || !tokens.length) throw new Error('at least one token is required');
  const agents = tokens.map(tokenId => ({ ...loadCard(root, String(tokenId)), ...routeFor(loadCard(root, String(tokenId))) }));
  const routes = agents.map((agent, index) => ({ order: index + 1, tokenId: agent.tokenId, name: agent.name, type: agent.type, tagline: agent.tagline, traits: agent.traits, found: agent.found, phase: agent.phase, priority: agent.priority, action: agent.action, source: agent.source }));
  const summary = { agents: routes.length, cached: routes.filter(r => r.found).length, missing: routes.filter(r => !r.found).length, inspect: routes.filter(r => r.phase === 'inspect').length, prepare: routes.filter(r => r.phase === 'prepare').length, review: routes.filter(r => r.phase === 'review').length };
  const status = summary.missing ? 'REVIEW' : summary.prepare ? 'REVIEW' : 'READY';
  const packet = {
    schema: 'normies.activationCampaign.v1', generatedAt: now.toISOString(), operator: String(operator), status, summary, routes,
    phases: [
      { id: 'inspect', title: 'Inspect', actions: ['confirm each token ID and cached identity source', 'profile missing cards before using a persona handoff'] },
      { id: 'prepare', title: 'Prepare', actions: ['fill missing tagline or personality context locally', 'keep generated prompts bounded to the cached identity'] },
      { id: 'review', title: 'Review', actions: ['review the recipient, persona, and safe next command', 'hand off only after the local receipt is readable'] },
    ],
    safeCommands: ['node src/agent-tools/agent-search.mjs --help', 'node src/agent-tools/agent-brief.mjs --help', 'node src/agent-tools/activation-audit.mjs --help'],
    newVerb: 'Owners can plan a multi-Normie activation campaign from cached identity cards before handoff or live action.',
    boundary: 'Offline activation campaign only. This packet does not authorize wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    localOnly: true,
  };
  const errors = validateActivationCampaign(packet); if (errors.length) throw new Error(`validation failed: ${errors.join('; ')}`);
  return packet;
}

export function validateActivationCampaign(packet) {
  const errors = [];
  if (packet?.schema !== 'normies.activationCampaign.v1') errors.push('schema mismatch');
  if (packet?.localOnly !== true || !/does not authorize .*authority/i.test(packet?.boundary || '')) errors.push('boundary must deny authority');
  if (!['READY', 'REVIEW'].includes(packet?.status) || !Array.isArray(packet?.routes) || !Array.isArray(packet?.phases)) errors.push('campaign fields required');
  for (const route of packet?.routes || []) {
    if (!/^\d+$/.test(route.tokenId) || !/^P[012]$/.test(route.priority) || !['inspect','prepare','review'].includes(route.phase)) errors.push(`invalid route ${route.tokenId}`);
    if (UNSAFE.test(JSON.stringify(route))) errors.push(`unsafe route ${route.tokenId}`);
  }
  for (const command of packet?.safeCommands || []) if (UNSAFE.test(command)) errors.push(`unsafe command ${command}`);
  return errors;
}

function markdown(p) { return ['# Normies activation campaign', '', `Status: **${p.status}**`, `Generated: ${p.generatedAt}`, `Operator: ${p.operator}`, '', p.boundary, '', `**New verb:** ${p.newVerb}`, '', `Agents: ${p.summary.agents} | Cached: ${p.summary.cached} | Missing: ${p.summary.missing} | Inspect: ${p.summary.inspect} | Prepare: ${p.summary.prepare} | Review: ${p.summary.review}`, '', '| Order | Token | Name | Priority | Phase | Action |', '|---:|---:|---|---|---|---|', ...p.routes.map(r => `| ${r.order} | #${r.tokenId} | ${r.name} | ${r.priority} | ${r.phase} | ${r.action} |`), '', '## Phases', ...p.phases.flatMap(phase => [`### ${phase.title}`, ...phase.actions.map(action => `- ${action}`)]), '', '## Safe local commands', ...p.safeCommands.map(command => `- \`${command}\``), ''].join('\n'); }
function html(p) { return `<!doctype html><meta charset="utf-8"><title>Normies activation campaign</title><style>body{font:15px system-ui;max-width:1100px;margin:2rem auto;background:#111;color:#ddd}table{border-collapse:collapse;width:100%}td,th{padding:.55rem;border-bottom:1px solid #444;text-align:left}.P0,.inspect{color:#f88}.P1,.prepare{color:#fc6}.P2,.review{color:#8f8}code{color:#9cf}</style><h1>Normies activation campaign</h1><p>Status: <b>${esc(p.status)}</b> | Agents: ${p.summary.agents} | Cached: ${p.summary.cached} | Missing: ${p.summary.missing}</p><p>${esc(p.boundary)}</p><table><tr><th>Order</th><th>Token</th><th>Name</th><th>Priority</th><th>Phase</th><th>Action</th></tr>${p.routes.map(r => `<tr><td>${r.order}</td><td>#${esc(r.tokenId)}</td><td>${esc(r.name)}</td><td class="${r.priority}">${r.priority}</td><td class="${r.phase}">${r.phase}</td><td>${esc(r.action)}</td></tr>`).join('')}</table><h2>Phases</h2>${p.phases.map(phase => `<h3>${esc(phase.title)}</h3><ul>${phase.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`).join('')}<h2>Safe local commands</h2><ul>${p.safeCommands.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>`; }
function csvText(p) { return [['order','tokenId','name','type','priority','phase','found','tagline','action'], ...p.routes.map(r => [r.order,r.tokenId,r.name,r.type,r.priority,r.phase,r.found,r.tagline,r.action])].map(row => row.map(csv).join(',')).join('\n') + '\n'; }
function verifier() { return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nnode --input-type=module -e \'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("activation-campaign.json","utf8")); if(p.schema!=="normies.activationCampaign.v1"||p.localOnly!==true||!/does not authorize .*authority/i.test(p.boundary)||p.routes.some(r=>!/^\\d+$/.test(r.tokenId)||!/^[P][012]$/.test(r.priority))) process.exit(1); console.log("PASS activation campaign",p.summary.agents,"agents",p.status);\'\n'; }

export function writeActivationCampaign(packet, out = DEFAULT_OUT) { const dir = path.join(out, `campaign-${packet.generatedAt.replaceAll(/[:.]/g, '-')}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'activation-campaign.json'), JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) + '\n'); fs.writeFileSync(path.join(dir, 'activation-campaign.md'), markdown(packet)); fs.writeFileSync(path.join(dir, 'activation-campaign.csv'), csvText(packet)); fs.writeFileSync(path.join(dir, 'index.html'), html(packet)); fs.writeFileSync(path.join(dir, 'verify-activation-campaign.sh'), verifier(), { mode: 0o755 }); return dir; }
function usage() { console.log('Usage: node src/agent-tools/activation-campaign.mjs --tokens 7593,8474 [--root DIR] [--out DIR] [--operator NAME] [--json]'); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const opts = parseArgs(process.argv.slice(2)); if (opts.help) usage(); else { const packet = buildActivationCampaign(opts); const dir = writeActivationCampaign(packet, opts.out); console.log(opts.json ? JSON.stringify({ ...packet, outputDir: rel(dir) }, null, 2) : `ACTIVATION_CAMPAIGN ${packet.status} agents=${packet.summary.agents} cached=${packet.summary.cached} missing=${packet.summary.missing} output=${rel(dir)}`); } } catch (error) { console.error(`ERROR: ${error.message}`); process.exit(1); } }

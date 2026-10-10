#!/usr/bin/env node
/**
 * toolpass-request-ticket.mjs — Offline request-scoped access ticket for Tool-Pass-bound Normies.
 *
 * Turns the endpoint authorizer/resale invariant into the next gateway seam:
 * a local ticket that binds premium access to one endpoint, one request nonce,
 * one caller, one Normie/TBA, and one deadline. It intentionally does not sign,
 * broadcast, pay, deploy, or call RPC; it produces the digest a future verifier
 * would ask a wallet/account to sign after operator approval.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SNAPSHOT_DIR = path.join(ROOT, 'data', 'watchlist', 'snapshots');
const DEFAULT_ENDPOINTS = new Set(['axiom.premium.agent-card', 'axiom.premium.mcp', 'axiom.premium.toolpass']);
const DEFAULT_DEADLINE_SECONDS = 900;
const DEFAULT_CHAIN_ID = 'eip155:8453';
const ZERO_LIVE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { latest: false, snapshot: null, token: null, caller: null, endpoint: 'axiom.premium.mcp', nonce: null, deadline: null, ttlSeconds: DEFAULT_DEADLINE_SECONDS, chainId: DEFAULT_CHAIN_ID, seen: null, assumeBound: false, simulateTransfer: null, json: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--latest') opts.latest = true;
    else if (a === '--snapshot') opts.snapshot = requireValue(argv, ++i, a);
    else if (a === '--token') opts.token = parseToken(requireValue(argv, ++i, a));
    else if (a === '--caller') opts.caller = requireAddress(requireValue(argv, ++i, a), '--caller');
    else if (a === '--endpoint') opts.endpoint = requireValue(argv, ++i, a);
    else if (a === '--nonce') opts.nonce = requireNonce(requireValue(argv, ++i, a));
    else if (a === '--deadline') opts.deadline = requireIso(requireValue(argv, ++i, a), '--deadline');
    else if (a === '--ttl-seconds') opts.ttlSeconds = requirePositiveInt(requireValue(argv, ++i, a), '--ttl-seconds');
    else if (a === '--chain-id') opts.chainId = requireValue(argv, ++i, a);
    else if (a === '--seen') opts.seen = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--assume-bound') opts.assumeBound = true;
    else if (a === '--simulate-transfer') opts.simulateTransfer = parseTransfer(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.help || opts.selfTest) return opts;
  const selectors = [opts.latest, Boolean(opts.snapshot)].filter(Boolean).length;
  if (selectors !== 1) throw new Error('Choose exactly one input: --latest or --snapshot <path>');
  if (opts.token === null) throw new Error('--token is required');
  if (!opts.caller) throw new Error('--caller is required');
  if (!opts.nonce) throw new Error('--nonce is required');
  if (!DEFAULT_ENDPOINTS.has(opts.endpoint)) throw new Error(`--endpoint must be one of: ${[...DEFAULT_ENDPOINTS].join(', ')}`);
  return opts;
}

function usage() {
  console.log(`Usage:\n  node src/agent-tools/toolpass-request-ticket.mjs --latest --token <id> --caller 0xWallet --endpoint axiom.premium.mcp --nonce <id> [--deadline ISO | --ttl-seconds 900] [--assume-bound] [--simulate-transfer tokenId:0xOwner] [--seen nonces.json] [--json]\n  node src/agent-tools/toolpass-request-ticket.mjs --self-test\n\nOffline only: produces endpoint+nonce+deadline-scoped access ticket and digest. No RPC, API calls, signing, payment, deployment, transfer, or broadcast.`);
}
function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function parseToken(v) { if (!/^\d+$/.test(String(v))) throw new Error('tokenId must be a number from 0 to 9999'); const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error('tokenId must be a number from 0 to 9999'); return String(n); }
function isAddress(v) { return /^0x[a-fA-F0-9]{40}$/.test(String(v || '')); }
function requireAddress(v, label) { if (!isAddress(v)) throw new Error(`${label} must be a full EVM address`); return v; }
function requireNonce(v) { const s = String(v || '').trim(); if (!/^[a-zA-Z0-9._:-]{6,96}$/.test(s)) throw new Error('--nonce must be 6-96 chars using letters, numbers, dot, underscore, colon, or dash'); return s; }
function requireIso(v, label) { const d = new Date(v); if (Number.isNaN(d.getTime())) throw new Error(`${label} must be an ISO timestamp`); return d.toISOString(); }
function requirePositiveInt(v, label) { const n = Number(v); if (!Number.isInteger(n) || n <= 0 || n > 86400) throw new Error(`${label} must be an integer from 1 to 86400`); return n; }
function parseTransfer(v) { const [tokenId, owner] = String(v).split(':'); return { tokenId: parseToken(tokenId), owner: requireAddress(owner, '--simulate-transfer owner') }; }
function normalizeAddress(v) { return String(v || '').toLowerCase(); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function latestSnapshotPath() { const files = fs.readdirSync(SNAPSHOT_DIR).filter(f => f.endsWith('.json')).sort(); if (!files.length) throw new Error(`No watchlist snapshots found in ${SNAPSHOT_DIR}`); return path.join(SNAPSHOT_DIR, files.at(-1)); }
function short(v) { const s = String(v || 'unknown'); return s.length > 12 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s; }
function sha256Object(obj) { return createHash('sha256').update(JSON.stringify(obj)).digest('hex'); }
function rel(file) { return path.relative(ROOT, file).replaceAll(path.sep, '/'); }

function normalizeAgent(agent) {
  return { tokenId: String(agent.tokenId), name: String(agent.name || `Normie #${agent.tokenId}`), type: String(agent.type || 'unknown'), owner: agent.owner || null, tba: agent.tba || null, toolPassCount: Number(agent.toolPassCount || 0), awakened: Boolean(agent.awakened), agentId: agent.agentId || null };
}
function loadSnapshot(opts) { const snapshotPath = opts.latest ? latestSnapshotPath() : path.resolve(opts.snapshot); const data = readJson(snapshotPath); if (!Array.isArray(data.agents)) throw new Error('Snapshot must contain agents[]'); return { snapshotPath, data }; }
function loadSeen(file) { if (!file) return new Set(); if (!fs.existsSync(file)) return new Set(); const parsed = readJson(file); const arr = Array.isArray(parsed) ? parsed : parsed.usedNonces; if (!Array.isArray(arr)) throw new Error('--seen file must be an array or {usedNonces:[]}'); return new Set(arr.map(String)); }
function applyTransfer(agent, transfer) { if (!transfer || transfer.tokenId !== agent.tokenId) return agent; return { ...agent, previousOwner: agent.owner, owner: transfer.owner }; }

export function buildTicket({ snapshotPath = '/tmp/snapshot.json', snapshot, tokenId, caller, endpoint = 'axiom.premium.mcp', nonce, deadline = null, ttlSeconds = DEFAULT_DEADLINE_SECONDS, chainId = DEFAULT_CHAIN_ID, seenNonces = [], assumeBound = false, simulateTransfer = null, now = new Date() }) {
  if (!isAddress(caller)) throw new Error('caller must be a full EVM address');
  if (!DEFAULT_ENDPOINTS.has(endpoint)) throw new Error('endpoint is not premium-policy-listed');
  requireNonce(nonce);
  const foundRaw = snapshot.agents.map(normalizeAgent).find(a => a.tokenId === String(tokenId));
  if (!foundRaw) throw new Error(`Token ${tokenId} not found in snapshot`);
  if (!isAddress(foundRaw.owner)) throw new Error(`Token ${tokenId} snapshot owner is not a full EVM address`);
  if (!isAddress(foundRaw.tba)) throw new Error(`Token ${tokenId} snapshot TBA is not a full EVM address`);
  const found = applyTransfer({ ...foundRaw, toolPassCount: assumeBound ? Math.max(1, foundRaw.toolPassCount) : foundRaw.toolPassCount }, simulateTransfer);
  const deadlineIso = deadline ? requireIso(deadline, 'deadline') : new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  const expired = new Date(deadlineIso).getTime() <= now.getTime();
  const nonceSeen = new Set(seenNonces.map(String)).has(String(nonce));
  const bound = found.toolPassCount > 0;
  const ownerMatches = normalizeAddress(found.owner) === normalizeAddress(caller);
  const ticket = {
    version: 1,
    local_only: true,
    unsigned: true,
    chainId,
    endpoint,
    request: { nonce, deadline: deadlineIso },
    caller,
    normie: { tokenId: found.tokenId, name: found.name, type: found.type, owner: found.owner, tba: found.tba, toolPassCount: found.toolPassCount, agentId: found.agentId, awakened: found.awakened },
    source: { snapshotPath: rel(snapshotPath), timestamp: snapshot.timestamp || null, assumeBound, simulatedTransfer: simulateTransfer || null },
  };
  const digestMaterial = { version: ticket.version, chainId, endpoint, nonce, deadline: deadlineIso, caller: normalizeAddress(caller), tokenId: found.tokenId, normieOwner: normalizeAddress(found.owner), tba: normalizeAddress(found.tba), toolPassCount: found.toolPassCount };
  ticket.access_digest = sha256Object(digestMaterial);
  ticket.decisions = {
    endpointAllowed: DEFAULT_ENDPOINTS.has(endpoint),
    nonceFresh: !nonceSeen,
    deadlineFresh: !expired,
    toolPassBound: bound,
    callerOwnsNormie: ownerMatches,
  };
  ticket.allowed = Object.values(ticket.decisions).every(Boolean);
  ticket.reason = ticket.allowed
    ? `ALLOW ${endpoint} for ${short(caller)} on Normie #${found.tokenId}; nonce and deadline are request-scoped.`
    : [
      !ticket.decisions.endpointAllowed ? 'endpoint not in premium policy' : null,
      !ticket.decisions.nonceFresh ? 'nonce already used' : null,
      !ticket.decisions.deadlineFresh ? 'deadline expired' : null,
      !ticket.decisions.toolPassBound ? 'Normie TBA does not hold a Tool Pass' : null,
      !ticket.decisions.callerOwnsNormie ? 'caller is not current owner of the Tool-Pass-bound Normie' : null,
    ].filter(Boolean).join('; ');
  ticket.responseHeaders = ticket.allowed ? {
    'X-Axiom-ToolPass-Access': 'premium',
    'X-Axiom-ToolPass-Endpoint': endpoint,
    'X-Axiom-ToolPass-Normie': found.tokenId,
    'X-Axiom-ToolPass-Nonce': nonce,
    'X-Axiom-ToolPass-Digest': ticket.access_digest,
  } : {
    'X-Axiom-ToolPass-Access': 'none',
    'X-Axiom-ToolPass-Endpoint': endpoint,
    'X-Axiom-ToolPass-Nonce': nonce,
  };
  validateTicket(ticket);
  return ticket;
}

export function validateTicket(ticket) {
  const problems = [];
  if (ticket.local_only !== true) problems.push('ticket must be local_only=true');
  if (ticket.unsigned !== true) problems.push('ticket must be unsigned=true');
  if (!ticket.access_digest || !/^[a-f0-9]{64}$/.test(ticket.access_digest)) problems.push('missing access_digest');
  if (ticket.allowed && !Object.values(ticket.decisions || {}).every(Boolean)) problems.push('allowed ticket has a failed decision');
  if (ZERO_LIVE_ACTION_RE.test(JSON.stringify(ticket))) problems.push('ticket contains unsafe live-action language');
  if (problems.length) throw new Error(`Ticket validation failed: ${problems.join('; ')}`);
  return true;
}

function renderText(ticket) {
  return [
    'Normies Tool Pass request ticket — offline gateway seam',
    `Decision: ${ticket.allowed ? 'ALLOW premium' : 'DENY premium'}`,
    `Endpoint: ${ticket.endpoint} | Nonce: ${ticket.request.nonce} | Deadline: ${ticket.request.deadline}`,
    `Caller: ${short(ticket.caller)} | Normie #${ticket.normie.tokenId} owner: ${short(ticket.normie.owner)} | TBA: ${short(ticket.normie.tba)}`,
    `Digest: ${ticket.access_digest}`,
    `Reason: ${ticket.reason}`,
    'Boundary: no RPC, no API calls, no signing, no transfers, no payment, no deployment, no broadcast.',
  ].join('\n');
}

function runSelfTest() {
  const seller = '0x1111111111111111111111111111111111111111';
  const buyer = '0x2222222222222222222222222222222222222222';
  const stranger = '0x4444444444444444444444444444444444444444';
  const tba = '0x3333333333333333333333333333333333333333';
  const now = new Date('2026-10-10T21:15:00Z');
  const snapshot = { timestamp: 'fixture', agents: [{ tokenId: 7593, name: 'Mine', type: 'Agent', owner: seller, tba, toolPassCount: 1, awakened: true, agentId: '7593' }] };
  const allowed = buildTicket({ snapshot, tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-allow-001', now });
  const replay = buildTicket({ snapshot, tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-allow-001', seenNonces: ['req-allow-001'], now });
  const expired = buildTicket({ snapshot, tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-expired-001', deadline: '2026-10-10T21:14:59Z', now });
  const crossEndpoint = buildTicket({ snapshot, tokenId: '7593', caller: seller, endpoint: 'axiom.premium.toolpass', nonce: 'req-allow-001', now });
  const sellerAfter = buildTicket({ snapshot, tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-seller-001', simulateTransfer: { tokenId: '7593', owner: buyer }, now });
  const buyerAfter = buildTicket({ snapshot, tokenId: '7593', caller: buyer, endpoint: 'axiom.premium.mcp', nonce: 'req-buyer-001', simulateTransfer: { tokenId: '7593', owner: buyer }, now });
  const strangerDenied = buildTicket({ snapshot, tokenId: '7593', caller: stranger, endpoint: 'axiom.premium.mcp', nonce: 'req-stranger-001', now });
  const checks = [
    ['bound owner allowed', allowed.allowed === true],
    ['same nonce replay denied', replay.allowed === false && replay.reason.includes('nonce already used')],
    ['expired deadline denied', expired.allowed === false && expired.reason.includes('deadline expired')],
    ['cross-endpoint digest changes', crossEndpoint.access_digest !== allowed.access_digest],
    ['seller revoked after resale', sellerAfter.allowed === false],
    ['buyer allowed after resale', buyerAfter.allowed === true],
    ['stranger denied', strangerDenied.allowed === false],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) throw new Error(`self-test failed: ${failed.map(([name]) => name).join(', ')}`);
  console.log(`PASS toolpass-request-ticket self-test checks=${checks.length}`);
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    if (opts.selfTest) { runSelfTest(); return; }
    const { snapshotPath, data } = loadSnapshot(opts);
    const ticket = buildTicket({ snapshotPath, snapshot: data, tokenId: opts.token, caller: opts.caller, endpoint: opts.endpoint, nonce: opts.nonce, deadline: opts.deadline, ttlSeconds: opts.ttlSeconds, chainId: opts.chainId, seenNonces: [...loadSeen(opts.seen)], assumeBound: opts.assumeBound, simulateTransfer: opts.simulateTransfer });
    if (opts.json) console.log(JSON.stringify(ticket, null, 2));
    else console.log(renderText(ticket));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

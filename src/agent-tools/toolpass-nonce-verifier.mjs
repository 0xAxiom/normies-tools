#!/usr/bin/env node
/**
 * toolpass-nonce-verifier.mjs — Offline saved-nonce verifier packet for Normie Tool Pass tickets.
 *
 * Reads a saved request-ticket JSON and a local nonce ledger, then proves the
 * gateway rule that matters before any live endpoint honors the ticket: the
 * first fresh ticket can be accepted, and the same nonce must deny on replay.
 * It never mutates the ledger, signs, pays, deploys, calls RPC/APIs, transfers,
 * broadcasts, or grants access.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIGEST_RE = /^[a-f0-9]{64}$/;
const NONCE_RE = /^[a-zA-Z0-9._:-]{6,96}$/;
const ZERO_LIVE_ACTION_RE = /(?:PRIVATE_KEY|NET_PRIVATE_KEY|wallet\.env|cast\s+send|forge\s+script\b.*--broadcast|--broadcast|--send\b|--live\b|submit bankr|transfer funds|claim now|swap now|bond .* now|tweet now|post now|deploy now|buy now|sell now)/i;

export function parseArgs(argv) {
  const opts = { ticket: null, ledger: null, json: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ticket') opts.ticket = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--ledger') opts.ledger = path.resolve(requireValue(argv, ++i, a));
    else if (a === '--json') opts.json = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.help || opts.selfTest) return opts;
  if (!opts.ticket) throw new Error('--ticket is required');
  if (!opts.ledger) throw new Error('--ledger is required');
  return opts;
}

function usage() {
  console.log(`Usage:\n  node src/agent-tools/toolpass-nonce-verifier.mjs --ticket data/tickets/ticket.json --ledger data/tickets/nonces.json [--json]\n  node src/agent-tools/toolpass-nonce-verifier.mjs --self-test\n\nOffline only: reads a saved Tool Pass request ticket and nonce ledger, then proves first accept plus replay denial without mutating files or touching wallets/network.`);
}

function requireValue(argv, idx, flag) { const v = argv[idx]; if (!v || v.startsWith('--')) throw new Error(`${flag} requires a value`); return v; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function rel(file) { return path.relative(ROOT, file).replaceAll(path.sep, '/'); }
function arr(value) { return Array.isArray(value) ? value : []; }
function short(v) { const s = String(v || 'unknown'); return s.length > 12 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s; }

export function normalizeLedger(input = {}) {
  const raw = Array.isArray(input) ? input : arr(input.usedNonces);
  return new Set(raw.map(String));
}

export function validateVerifierPacket(packet) {
  const problems = [];
  if (packet.local_only !== true) problems.push('packet must be local_only=true');
  if (packet.mutates_ledger !== false) problems.push('packet must not mutate ledger');
  if (!packet.ticket?.digest || !DIGEST_RE.test(packet.ticket.digest)) problems.push('missing ticket digest');
  if (!packet.ticket?.nonce || !NONCE_RE.test(packet.ticket.nonce)) problems.push('missing valid nonce');
  if (packet.decisions?.first?.allowed !== true) problems.push('first decision must allow a fresh ticket');
  if (packet.decisions?.replay?.allowed !== false) problems.push('replay decision must deny');
  if (!String(packet.decisions?.replay?.reason || '').includes('nonce already used')) problems.push('replay reason must cite nonce already used');
  if (ZERO_LIVE_ACTION_RE.test(JSON.stringify(packet))) problems.push('packet contains unsafe live-action language');
  if (problems.length) throw new Error(`Verifier packet validation failed: ${problems.join('; ')}`);
  return true;
}

export function buildVerifierPacket({ ticketPath = '/tmp/ticket.json', ledgerPath = '/tmp/nonces.json', ticket, ledger }) {
  if (!ticket || typeof ticket !== 'object') throw new Error('ticket must be a JSON object');
  if (ticket.local_only !== true || ticket.unsigned !== true) throw new Error('ticket must be local_only=true and unsigned=true');
  if (ticket.allowed !== true) throw new Error('ticket must be an allowed request ticket before nonce acceptance can be modeled');
  if (!ticket.access_digest || !DIGEST_RE.test(ticket.access_digest)) throw new Error('ticket access_digest must be a 64-char lowercase sha256 hex');
  const nonce = String(ticket.request?.nonce || '');
  if (!NONCE_RE.test(nonce)) throw new Error('ticket request.nonce is missing or invalid');
  const used = normalizeLedger(ledger);
  const firstFresh = !used.has(nonce);
  const first = {
    allowed: firstFresh,
    reason: firstFresh ? 'fresh nonce accepted for this local verifier packet' : 'nonce already used',
    nonceRecordedIfCommitted: firstFresh ? nonce : null,
  };
  const replayUsed = new Set(used);
  if (firstFresh) replayUsed.add(nonce);
  const replayFresh = !replayUsed.has(nonce);
  const replay = {
    allowed: replayFresh,
    reason: replayFresh ? 'fresh nonce accepted' : 'nonce already used',
  };
  const packet = {
    schema: 'normies.toolpassNonceVerifier.v1',
    local_only: true,
    mutates_ledger: false,
    ticket: {
      path: rel(ticketPath),
      digest: ticket.access_digest,
      endpoint: ticket.endpoint,
      nonce,
      deadline: ticket.request.deadline,
      caller: ticket.caller,
      normie: { tokenId: String(ticket.normie?.tokenId || ''), owner: ticket.normie?.owner || null, tba: ticket.normie?.tba || null },
    },
    ledger: {
      path: rel(ledgerPath),
      usedNonceCount: used.size,
      containsNonceBeforeAccept: used.has(nonce),
    },
    decisions: { first, replay },
    boundary: ['no RPC', 'no API calls', 'no signing', 'no payment', 'no deployment', 'no transfers', 'no broadcast', 'no ledger mutation'],
  };
  validateVerifierPacket(packet);
  return packet;
}

function renderText(packet) {
  return [
    'Normies Tool Pass nonce verifier — offline gateway replay seam',
    `Ticket: ${packet.ticket.path} | Ledger: ${packet.ledger.path}`,
    `Endpoint: ${packet.ticket.endpoint} | Nonce: ${packet.ticket.nonce} | Digest: ${packet.ticket.digest}`,
    `First decision: ${packet.decisions.first.allowed ? 'ALLOW' : 'DENY'} (${packet.decisions.first.reason})`,
    `Replay decision: ${packet.decisions.replay.allowed ? 'ALLOW' : 'DENY'} (${packet.decisions.replay.reason})`,
    `Caller: ${short(packet.ticket.caller)} | Normie #${packet.ticket.normie.tokenId} owner: ${short(packet.ticket.normie.owner)} | TBA: ${short(packet.ticket.normie.tba)}`,
    `Ledger before accept contained nonce: ${packet.ledger.containsNonceBeforeAccept}`,
    `Boundary: ${packet.boundary.join(', ')}.`,
  ].join('\n');
}

function runSelfTest() {
  const ticket = {
    version: 1,
    local_only: true,
    unsigned: true,
    chainId: 'eip155:8453',
    endpoint: 'axiom.premium.mcp',
    request: { nonce: 'req-verifier-001', deadline: '2026-10-13T22:00:00.000Z' },
    caller: '0x1111111111111111111111111111111111111111',
    normie: { tokenId: '7593', owner: '0x1111111111111111111111111111111111111111', tba: '0x3333333333333333333333333333333333333333' },
    access_digest: 'a'.repeat(64),
    decisions: { endpointAllowed: true, nonceFresh: true, deadlineFresh: true, toolPassBound: true, callerOwnsNormie: true },
    allowed: true,
  };
  const fresh = buildVerifierPacket({ ticket, ledger: { usedNonces: [] } });
  const stale = (() => { try { return buildVerifierPacket({ ticket, ledger: { usedNonces: ['req-verifier-001'] } }); } catch (err) { return err; } })();
  const checks = [
    ['fresh first accept', fresh.decisions.first.allowed === true],
    ['fresh replay denied', fresh.decisions.replay.allowed === false && fresh.decisions.replay.reason.includes('nonce already used')],
    ['pre-used nonce fails validation', stale instanceof Error && /first decision must allow/.test(stale.message)],
    ['ledger is not mutated', fresh.mutates_ledger === false],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) throw new Error(`self-test failed: ${failed.map(([name]) => name).join(', ')}`);
  console.log(`PASS toolpass-nonce-verifier self-test checks=${checks.length}`);
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) { usage(); return; }
    if (opts.selfTest) { runSelfTest(); return; }
    const ticket = readJson(opts.ticket);
    const ledger = fs.existsSync(opts.ledger) ? readJson(opts.ledger) : { usedNonces: [] };
    const packet = buildVerifierPacket({ ticketPath: opts.ticket, ledgerPath: opts.ledger, ticket, ledger });
    if (opts.json) console.log(JSON.stringify(packet, null, 2));
    else console.log(renderText(packet));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

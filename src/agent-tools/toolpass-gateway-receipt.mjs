#!/usr/bin/env node
/**
 * Render a client-facing gateway receipt from an offline Tool Pass nonce-verifier packet.
 *
 * This adapter is deliberately receipt-only: it reads a saved verifier packet, emits
 * structured ACCEPT / REPLAY_DENIED envelopes, and never signs, pays, mutates a nonce
 * ledger, calls a network, or grants live endpoint access.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIGEST_RE = /^[a-f0-9]{64}$/;
const NONCE_RE = /^[a-zA-Z0-9._:-]{6,96}$/;

export function parseArgs(argv) {
  const opts = { packet: null, json: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--packet') opts.packet = path.resolve(requireValue(argv, ++i, arg));
    else if (arg === '--json') opts.json = true;
    else if (arg === '--self-test') opts.selfTest = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (opts.help || opts.selfTest) return opts;
  if (!opts.packet) throw new Error('--packet is required');
  return opts;
}

function requireValue(argv, index, flag) {
  const value = argv[index];
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`);
  return value;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function rel(file) { return path.relative(ROOT, file).replaceAll(path.sep, '/'); }

export function validateVerifierPacket(packet) {
  const problems = [];
  if (!packet || typeof packet !== 'object') problems.push('packet must be an object');
  if (packet?.schema !== 'normies.toolpassNonceVerifier.v1') problems.push('unsupported verifier packet schema');
  if (packet?.local_only !== true) problems.push('packet must be local_only=true');
  if (packet?.mutates_ledger !== false) problems.push('packet must not mutate ledger');
  if (!DIGEST_RE.test(String(packet?.ticket?.digest || ''))) problems.push('ticket digest is invalid');
  if (!NONCE_RE.test(String(packet?.ticket?.nonce || ''))) problems.push('ticket nonce is invalid');
  if (packet?.decisions?.first?.allowed !== true) problems.push('first decision must allow');
  if (packet?.decisions?.replay?.allowed !== false) problems.push('replay decision must deny');
  if (!String(packet?.decisions?.replay?.reason || '').includes('nonce already used')) problems.push('replay reason must cite nonce already used');
  if (!Array.isArray(packet?.boundary) || !packet.boundary.includes('no ledger mutation')) problems.push('boundary must include no ledger mutation');
  if (problems.length) throw new Error(`Verifier packet validation failed: ${problems.join('; ')}`);
  return true;
}

export function buildGatewayReceipt({ packetPath = '/tmp/verifier-packet.json', packet }) {
  validateVerifierPacket(packet);
  const base = {
    schema: 'normies.toolpassGatewayReceipt.v1',
    local_only: true,
    live_access_granted: false,
    source_packet: rel(packetPath),
    endpoint: packet.ticket.endpoint,
    nonce: packet.ticket.nonce,
    access_digest: packet.ticket.digest,
    normie: packet.ticket.normie,
    boundary: ['no RPC', 'no API calls', 'no signing', 'no payment', 'no ledger mutation', 'no live access grant'],
  };
  const receipt = {
    ...base,
    fresh: {
      status: 'ACCEPT',
      allowed: true,
      reason: packet.decisions.first.reason,
    },
    replay: {
      status: 'REPLAY_DENIED',
      allowed: false,
      reason: packet.decisions.replay.reason,
    },
  };
  if (receipt.fresh.status !== 'ACCEPT' || receipt.replay.status !== 'REPLAY_DENIED') {
    throw new Error('gateway receipt statuses are not fail-closed');
  }
  return receipt;
}

function renderText(receipt) {
  return [
    'Normies Tool Pass gateway receipt — offline consumer seam',
    `Packet: ${receipt.source_packet} | Endpoint: ${receipt.endpoint}`,
    `Fresh: ${receipt.fresh.status} (${receipt.fresh.reason})`,
    `Replay: ${receipt.replay.status} (${receipt.replay.reason})`,
    `Live access granted: ${receipt.live_access_granted}`,
    `Boundary: ${receipt.boundary.join(', ')}.`,
  ].join('\n');
}

function runSelfTest() {
  const packet = {
    schema: 'normies.toolpassNonceVerifier.v1',
    local_only: true,
    mutates_ledger: false,
    ticket: {
      endpoint: 'axiom.premium.mcp',
      nonce: 'req-receipt-001',
      digest: 'a'.repeat(64),
      normie: { tokenId: '7593', owner: '0x1111', tba: '0x2222' },
    },
    decisions: {
      first: { allowed: true, reason: 'fresh nonce accepted' },
      replay: { allowed: false, reason: 'nonce already used' },
    },
    boundary: ['no ledger mutation'],
  };
  const receipt = buildGatewayReceipt({ packet, packetPath: '/tmp/verifier-packet.json' });
  const checks = [
    ['fresh accept', receipt.fresh.status === 'ACCEPT' && receipt.fresh.allowed === true],
    ['replay denied', receipt.replay.status === 'REPLAY_DENIED' && receipt.replay.allowed === false],
    ['live access remains denied', receipt.live_access_granted === false],
    ['local-only boundary', receipt.local_only === true],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) throw new Error(`self-test failed: ${failed.map(([name]) => name).join(', ')}`);
  console.log(`PASS toolpass-gateway-receipt self-test checks=${checks.length}`);
}

function usage() {
  console.log('Usage:\n  node src/agent-tools/toolpass-gateway-receipt.mjs --packet data/toolpass-nonce-verifiers/2026-10-13-verifier-packet.json [--json]\n  node src/agent-tools/toolpass-gateway-receipt.mjs --self-test\n\nOffline only: renders ACCEPT and REPLAY_DENIED envelopes without granting live access.');
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) return usage();
    if (opts.selfTest) return runSelfTest();
    const packet = readJson(opts.packet);
    const receipt = buildGatewayReceipt({ packetPath: opts.packet, packet });
    console.log(opts.json ? JSON.stringify(receipt, null, 2) : renderText(receipt));
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

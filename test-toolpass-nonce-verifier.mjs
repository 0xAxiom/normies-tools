import test from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, normalizeLedger, buildVerifierPacket, validateVerifierPacket } from './src/agent-tools/toolpass-nonce-verifier.mjs';

const ticket = {
  version: 1,
  local_only: true,
  unsigned: true,
  chainId: 'eip155:8453',
  endpoint: 'axiom.premium.mcp',
  request: { nonce: 'req-verifier-001', deadline: '2026-10-13T22:00:00.000Z' },
  caller: '0x1111111111111111111111111111111111111111',
  normie: {
    tokenId: '7593',
    owner: '0x1111111111111111111111111111111111111111',
    tba: '0x3333333333333333333333333333333333333333',
  },
  access_digest: 'b'.repeat(64),
  decisions: { endpointAllowed: true, nonceFresh: true, deadlineFresh: true, toolPassBound: true, callerOwnsNormie: true },
  allowed: true,
};

test('parseArgs requires saved ticket and ledger paths', () => {
  assert.throws(() => parseArgs([]), /--ticket is required/);
  assert.throws(() => parseArgs(['--ticket', '/tmp/ticket.json']), /--ledger is required/);
  const opts = parseArgs(['--ticket', '/tmp/ticket.json', '--ledger', '/tmp/nonces.json', '--json']);
  assert.equal(opts.ticket, '/tmp/ticket.json');
  assert.equal(opts.ledger, '/tmp/nonces.json');
  assert.equal(opts.json, true);
});

test('normalizeLedger accepts array or usedNonces object', () => {
  assert.equal(normalizeLedger(['a', 'b']).has('a'), true);
  assert.equal(normalizeLedger({ usedNonces: ['req-verifier-001'] }).has('req-verifier-001'), true);
  assert.equal(normalizeLedger({}).size, 0);
});

test('buildVerifierPacket proves one accept followed by replay denial', () => {
  const packet = buildVerifierPacket({
    ticketPath: '/tmp/ticket.json',
    ledgerPath: '/tmp/nonces.json',
    ticket,
    ledger: { usedNonces: [] },
  });
  assert.equal(packet.decisions.first.allowed, true);
  assert.equal(packet.decisions.first.nonceRecordedIfCommitted, 'req-verifier-001');
  assert.equal(packet.decisions.replay.allowed, false);
  assert.match(packet.decisions.replay.reason, /nonce already used/);
  assert.equal(packet.mutates_ledger, false);
  assert.equal(validateVerifierPacket(packet), true);
});

test('pre-used nonce fails closed instead of proving acceptance', () => {
  assert.throws(() => buildVerifierPacket({ ticket, ledger: { usedNonces: ['req-verifier-001'] } }), /first decision must allow/);
});

test('non-allowed or malformed tickets are refused before verification', () => {
  assert.throws(() => buildVerifierPacket({ ticket: { ...ticket, allowed: false }, ledger: { usedNonces: [] } }), /ticket must be an allowed/);
  assert.throws(() => buildVerifierPacket({ ticket: { ...ticket, access_digest: 'nope' }, ledger: { usedNonces: [] } }), /access_digest/);
  assert.throws(() => buildVerifierPacket({ ticket: { ...ticket, local_only: false }, ledger: { usedNonces: [] } }), /local_only=true/);
});

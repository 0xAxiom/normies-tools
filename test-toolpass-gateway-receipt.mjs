import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseArgs,
  validateVerifierPacket,
  buildGatewayReceipt,
} from './src/agent-tools/toolpass-gateway-receipt.mjs';

const packet = {
  schema: 'normies.toolpassNonceVerifier.v1',
  local_only: true,
  mutates_ledger: false,
  ticket: {
    endpoint: 'axiom.premium.mcp',
    nonce: 'req-receipt-001',
    digest: 'b'.repeat(64),
    normie: { tokenId: '7593', owner: '0x1111', tba: '0x2222' },
  },
  decisions: {
    first: { allowed: true, reason: 'fresh nonce accepted for this local verifier packet' },
    replay: { allowed: false, reason: 'nonce already used' },
  },
  boundary: ['no ledger mutation'],
};

test('parseArgs requires a saved verifier packet', () => {
  assert.throws(() => parseArgs([]), /--packet is required/);
  const opts = parseArgs(['--packet', '/tmp/verifier.json', '--json']);
  assert.equal(opts.packet, '/tmp/verifier.json');
  assert.equal(opts.json, true);
});

test('validateVerifierPacket rejects non-local or fail-open packets', () => {
  assert.equal(validateVerifierPacket(packet), true);
  assert.throws(() => validateVerifierPacket({ ...packet, local_only: false }), /local_only=true/);
  assert.throws(() => validateVerifierPacket({ ...packet, mutates_ledger: true }), /must not mutate ledger/);
  assert.throws(() => validateVerifierPacket({ ...packet, decisions: { ...packet.decisions, replay: { allowed: true, reason: 'fresh nonce accepted' } } }), /replay decision must deny/);
});

test('buildGatewayReceipt renders accept and replay-denied envelopes', () => {
  const receipt = buildGatewayReceipt({ packetPath: '/tmp/verifier.json', packet });
  assert.equal(receipt.schema, 'normies.toolpassGatewayReceipt.v1');
  assert.equal(receipt.fresh.status, 'ACCEPT');
  assert.equal(receipt.fresh.allowed, true);
  assert.equal(receipt.replay.status, 'REPLAY_DENIED');
  assert.equal(receipt.replay.allowed, false);
  assert.equal(receipt.live_access_granted, false);
  assert.deepEqual(receipt.normie, packet.ticket.normie);
});

test('malformed digest fails before receipt rendering', () => {
  const malformed = {
    ...packet,
    ticket: { ...packet.ticket, digest: 'bad' },
  };
  assert.throws(() => buildGatewayReceipt({ packet: malformed }), /digest is invalid/);
});

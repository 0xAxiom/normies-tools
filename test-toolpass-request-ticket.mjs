import test from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, buildTicket, validateTicket } from './src/agent-tools/toolpass-request-ticket.mjs';

const seller = '0x1111111111111111111111111111111111111111';
const buyer = '0x2222222222222222222222222222222222222222';
const stranger = '0x4444444444444444444444444444444444444444';
const tba = '0x3333333333333333333333333333333333333333';
const now = new Date('2026-10-10T21:15:00Z');

function fixture(toolPassCount = 1) {
  return {
    timestamp: 'fixture',
    agents: [
      { tokenId: 7593, name: 'Mine', type: 'Agent', owner: seller, tba, awakened: true, agentId: '7593', toolPassCount },
    ],
  };
}

test('parseArgs validates required request binding fields', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one input/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--caller', seller]), /--nonce is required/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--caller', '0xnope', '--nonce', 'req-000001']), /--caller/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--caller', seller, '--nonce', 'short']), /--nonce/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--caller', seller, '--nonce', 'req-000001', '--endpoint', 'axiom.free.status']), /--endpoint/);
  const opts = parseArgs(['--latest', '--token', '7593', '--caller', seller, '--nonce', 'req-000001', '--assume-bound']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.caller, seller);
  assert.equal(opts.assumeBound, true);
});

test('buildTicket allows bound current owner with fresh endpoint-scoped nonce', () => {
  const ticket = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-allow-001', now });
  assert.equal(ticket.allowed, true);
  assert.equal(ticket.decisions.nonceFresh, true);
  assert.equal(ticket.decisions.deadlineFresh, true);
  assert.equal(ticket.responseHeaders['X-Axiom-ToolPass-Access'], 'premium');
  assert.equal(validateTicket(ticket), true);
});

test('ticket denies stale nonce, expired deadline, stranger, and unbound rows', () => {
  const replay = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-replay-001', seenNonces: ['req-replay-001'], now });
  assert.equal(replay.allowed, false);
  assert.match(replay.reason, /nonce already used/);
  const expired = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-expired-001', deadline: '2026-10-10T21:14:59Z', now });
  assert.equal(expired.allowed, false);
  assert.match(expired.reason, /deadline expired/);
  const wrongOwner = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: stranger, endpoint: 'axiom.premium.mcp', nonce: 'req-stranger-001', now });
  assert.equal(wrongOwner.allowed, false);
  assert.match(wrongOwner.reason, /caller is not current owner/);
  const unbound = buildTicket({ snapshot: fixture(0), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-unbound-001', now });
  assert.equal(unbound.allowed, false);
  assert.match(unbound.reason, /does not hold a Tool Pass/);
});

test('request digest binds endpoint, nonce, deadline, and resale owner rotation', () => {
  const base = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-digest-001', now });
  const otherEndpoint = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.toolpass', nonce: 'req-digest-001', now });
  const otherNonce = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-digest-002', now });
  assert.notEqual(otherEndpoint.access_digest, base.access_digest);
  assert.notEqual(otherNonce.access_digest, base.access_digest);
  const sellerAfter = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-seller-001', simulateTransfer: { tokenId: '7593', owner: buyer }, now });
  const buyerAfter = buildTicket({ snapshot: fixture(1), tokenId: '7593', caller: buyer, endpoint: 'axiom.premium.mcp', nonce: 'req-buyer-001', simulateTransfer: { tokenId: '7593', owner: buyer }, now });
  assert.equal(sellerAfter.allowed, false);
  assert.equal(buyerAfter.allowed, true);
});

test('assumeBound models proposed binding against zero-bound snapshots', () => {
  const blocked = buildTicket({ snapshot: fixture(0), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-blocked-001', now });
  const assumed = buildTicket({ snapshot: fixture(0), tokenId: '7593', caller: seller, endpoint: 'axiom.premium.mcp', nonce: 'req-assumed-001', assumeBound: true, now });
  assert.equal(blocked.allowed, false);
  assert.equal(assumed.allowed, true);
  assert.equal(assumed.source.assumeBound, true);
});

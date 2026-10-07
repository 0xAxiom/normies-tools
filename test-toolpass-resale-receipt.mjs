import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildReceipt, validateReceipt, writeReceipt } from './src/agent-tools/toolpass-resale-receipt.mjs';

const seller = '0x1111111111111111111111111111111111111111';
const buyer = '0x2222222222222222222222222222222222222222';
const tba = '0x3333333333333333333333333333333333333333';

function fixture(toolPassCount = 1) {
  return {
    timestamp: 'fixture',
    agents: [
      { tokenId: 7593, name: 'Mine', type: 'Human', owner: seller, tba, awakened: true, agentId: '7593', toolPassCount },
    ],
  };
}

test('parseArgs validates selector, token, endpoint, and buyer', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one input/);
  assert.throws(() => parseArgs(['--latest', '--snapshot', 'x.json', '--token', '1']), /Choose exactly one input/);
  assert.throws(() => parseArgs(['--latest', '--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--buyer', '0xnope']), /--buyer/);
  assert.throws(() => parseArgs(['--latest', '--token', '1', '--endpoint', 'axiom.free.status']), /--endpoint/);
  const opts = parseArgs(['--latest', '--token', '7593', '--buyer', buyer, '--assume-bound']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.buyer, buyer);
  assert.equal(opts.assumeBound, true);
});

test('buildReceipt proves premium access transfers to buyer on resale', () => {
  const packet = buildReceipt({
    snapshotPath: '/tmp/snapshot.json',
    snapshot: fixture(1),
    tokenId: '7593',
    buyer,
    endpoint: 'axiom.premium.mcp',
    now: new Date('2026-10-07T21:15:00Z'),
  });
  assert.equal(packet.status, 'READY');
  assert.equal(packet.decisions.sellerBefore.allowed, true);
  assert.equal(packet.decisions.buyerBefore.allowed, false);
  assert.equal(packet.decisions.sellerAfter.allowed, false);
  assert.equal(packet.decisions.buyerAfter.allowed, true);
  assert.equal(packet.decisions.buyerAfter.headers['X-Axiom-ToolPass-Receipt'], 'normie-resale-invariant');
  assert.equal(validateReceipt(packet).ok, true);
});

test('assumeBound fixture lets current unbound watchlist rows model the proposed pattern', () => {
  const blocked = buildReceipt({ snapshotPath: '/tmp/snapshot.json', snapshot: fixture(0), tokenId: '7593', buyer });
  assert.equal(blocked.status, 'BLOCK');
  assert.ok(blocked.invariants.some(i => i.id === 'toolpass-remains-in-tba' && !i.ok));
  const assumed = buildReceipt({ snapshotPath: '/tmp/snapshot.json', snapshot: fixture(0), tokenId: '7593', buyer, assumeBound: true });
  assert.equal(assumed.status, 'READY');
  assert.equal(assumed.toolPass.beforeCount, 1);
});

test('writeReceipt writes verifiable local receipt artifacts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-resale-receipt-'));
  const packet = buildReceipt({ snapshotPath: '/tmp/snapshot.json', snapshot: fixture(1), tokenId: '7593', buyer, now: new Date('2026-10-07T21:15:00Z') });
  const result = writeReceipt(packet, tmp);
  assert.ok(fs.existsSync(path.join(result.dir, 'receipt.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'entitlement-diff.md')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-receipt.sh')));
  const written = JSON.parse(fs.readFileSync(path.join(result.dir, 'receipt.json'), 'utf8'));
  assert.equal(written.summary.passed, 5);
});

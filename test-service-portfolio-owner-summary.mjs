import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildOwnerSummary, validateOwnerSummary, writeOwnerSummary } from './src/agent-tools/service-portfolio-owner-summary.mjs';

function reviewFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-owner-summary-'));
  const file = path.join(root, 'portfolio-review.json');
  fs.writeFileSync(file, JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-12-31T03:44:41.628Z',
    lanes: [
      { tokenId: '7593', status: 'BLOCK', packets: 4, blockedPackets: 2, unsafePackets: 0, stale: true, newestAt: '2026-11-10T16:47:36.991Z', source: 'data/service-renewal-rooms/renewal-room.json', sha256: 'a'.repeat(64), sources: [
        { kind: 'renewal', status: 'BLOCK', staleSource: true }, { kind: 'release', status: 'REVIEW', staleSource: true }
      ] },
      { tokenId: '294', status: 'REVIEW', packets: 3, blockedPackets: 0, unsafePackets: 0, stale: false, newestAt: '2026-12-30T12:00:00.000Z', source: 'data/review.json', sha256: 'b'.repeat(64), sources: [
        { kind: 'consumer', status: 'REVIEW' }
      ] },
      { tokenId: '3837', status: 'READY', packets: 2, blockedPackets: 0, unsafePackets: 0, stale: false, newestAt: '2026-12-31T01:00:00.000Z', source: 'data/ready.json', sha256: 'c'.repeat(64), sources: [
        { kind: 'consumer', status: 'READY' }
      ] }
    ]
  }, null, 2) + '\n');
  return root;
}

test('builds a ranked owner summary with safe routes', () => {
  const packet = buildOwnerSummary({ root: reviewFixture(), now: new Date('2026-12-31T08:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioOwnerSummary.v1');
  assert.equal(packet.status, 'HOLD');
  assert.equal(packet.summary.lanes, 3);
  assert.equal(packet.summary.packets, 9);
  assert.equal(packet.summary.resolve, 1);
  assert.equal(packet.summary.refresh, 1);
  assert.equal(packet.summary.verify, 1);
  assert.equal(packet.lanes[0].tokenId, '7593');
  assert.deepEqual(validateOwnerSummary(packet), []);
});

test('filters one token and writes portable views plus verifier', () => {
  const root = reviewFixture();
  const packet = buildOwnerSummary({ root, token: '294' });
  assert.equal(packet.lanes.length, 1);
  assert.equal(packet.status, 'REVIEW');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-owner-summary-out-'));
  const dir = writeOwnerSummary(packet, out);
  for (const name of ['owner-summary.json', 'owner-summary.md', 'owner-summary.csv', 'index.html', 'verify-owner-summary.sh']) assert.equal(fs.existsSync(path.join(dir, name)), true, name);
});

test('rejects unsafe generated action text', () => {
  const packet = buildOwnerSummary({ root: reviewFixture() });
  packet.lanes[0].safeCommand = 'cast send 0xdead';
  assert.ok(validateOwnerSummary(packet).some(error => error.includes('unsafe lane')));
});

test('rejects invalid token input', () => {
  assert.throws(() => buildOwnerSummary({ root: reviewFixture(), token: 'not-a-token' }), /no portfolio lane|invalid/);
});

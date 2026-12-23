import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildStatusPage, validateStatusPage, writeStatusPage } from './src/agent-tools/service-status-page.mjs';

function reviewFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-status-'));
  const file = path.join(root, 'portfolio-review.json');
  fs.writeFileSync(file, JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-12-23T15:00:00.000Z',
    lanes: [
      { tokenId: 7593, status: 'BLOCK', blockedPackets: 2, unsafePackets: 0, packets: 5, source: 'data/block.json', sha256: 'a'.repeat(64) },
      { tokenId: 294, status: 'REVIEW', blockedPackets: 0, unsafePackets: 1, packets: 4, source: 'data/review.json', sha256: 'b'.repeat(64) },
      { tokenId: 3837, status: 'READY', blockedPackets: 0, unsafePackets: 0, packets: 6, source: 'data/ready.json', sha256: 'c'.repeat(64) }
    ]
  }, null, 2) + '\n');
  return file;
}

test('builds a public-safe status page with safety-first routes', () => {
  const packet = buildStatusPage({ review: reviewFixture(), now: new Date('2026-12-23T16:00:00.000Z'), audience: 'builder' });
  assert.equal(packet.schema, 'normies.serviceStatusPage.v1');
  assert.equal(packet.status, 'HOLD');
  assert.equal(packet.summary.lanes, 3);
  assert.equal(packet.summary.contain, 1);
  assert.equal(packet.summary.resolve, 1);
  assert.equal(packet.summary.verify, 1);
  assert.equal(packet.lanes[0].tokenId, '294');
  assert.equal(packet.lanes[1].tokenId, '7593');
  assert.deepEqual(validateStatusPage(packet), []);
});

test('writes JSON, Markdown, CSV, HTML, and a verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-status-out-'));
  const dir = writeStatusPage(buildStatusPage({ review: reviewFixture() }), out);
  for (const name of ['status-page.json', 'status-page.md', 'status-page.csv', 'index.html', 'verify-status-page.sh']) {
    assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  }
});

test('rejects unsafe commands and public copy', () => {
  const packet = buildStatusPage({ review: reviewFixture() });
  packet.lanes[0].safeCommand = 'cast send 0xdead';
  assert.notDeepEqual(validateStatusPage(packet), []);
  const clean = buildStatusPage({ review: reviewFixture() });
  clean.publicCopy = 'Buy now';
  assert.notDeepEqual(validateStatusPage(clean), []);
});

test('rejects invalid audience', () => {
  assert.throws(() => buildStatusPage({ review: reviewFixture(), audience: 'public' }), /validation failed|audience/);
});

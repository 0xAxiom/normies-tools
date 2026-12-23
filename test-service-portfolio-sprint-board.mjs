import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSprintBoard, validateSprintBoard, writeSprintBoard } from './src/agent-tools/service-portfolio-sprint-board.mjs';

function reviewFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-sprint-'));
  const file = path.join(root, 'portfolio-review.json');
  fs.writeFileSync(file, JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-12-22T18:00:00.000Z',
    lanes: [
      { tokenId: 7593, status: 'BLOCK', blockedPackets: 2, unsafePackets: 0, packets: 5, source: 'data/block.json', sha256: 'a'.repeat(64) },
      { tokenId: 294, status: 'REVIEW', blockedPackets: 0, unsafePackets: 1, packets: 4, source: 'data/review.json', sha256: 'b'.repeat(64) },
      { tokenId: 3837, status: 'READY', blockedPackets: 0, unsafePackets: 0, packets: 6, source: 'data/ready.json', sha256: 'c'.repeat(64) }
    ]
  }, null, 2) + '\n');
  return file;
}

test('builds a bounded multi-day sprint with safety-first ordering', () => {
  const packet = buildSprintBoard({ review: reviewFixture(), now: new Date('2026-12-22T19:00:00.000Z'), days: 3, capacity: 1, owner: 'melted' });
  assert.equal(packet.schema, 'normies.servicePortfolioSprintBoard.v1');
  assert.equal(packet.summary.lanes, 3);
  assert.equal(packet.summary.blocked, 1);
  assert.equal(packet.summary.unsafe, 1);
  assert.equal(packet.tasks[0].tokenId, '7593');
  assert.equal(packet.tasks[0].day, 1);
  assert.equal(packet.tasks[1].day, 2);
  assert.equal(packet.tasks[2].day, 3);
  assert.deepEqual(validateSprintBoard(packet), []);
});

test('writes portable views and a verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-sprint-out-'));
  const packet = buildSprintBoard({ review: reviewFixture(), now: new Date('2026-12-22T19:00:00.000Z') });
  const dir = writeSprintBoard(packet, out);
  for (const name of ['portfolio-sprint-board.json', 'portfolio-sprint-board.md', 'portfolio-sprint-board.csv', 'index.html', 'verify-sprint-board.sh']) {
    assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  }
});

test('rejects unsafe generated commands', () => {
  const packet = buildSprintBoard({ review: reviewFixture() });
  packet.tasks[0].safeCommand = 'cast send 0xdead';
  assert.notDeepEqual(validateSprintBoard(packet), []);
});

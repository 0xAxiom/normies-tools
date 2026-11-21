import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePortfolio, parseArgs, validatePortfolio } from './src/agent-tools/service-portfolio-review.mjs';

const lane = (tokenId, status, modifiedAt, stages = 3) => ({
  tokenId: String(tokenId),
  status,
  modifiedAt,
  stages,
  packets: stages * 2,
  blockedPackets: status === 'BLOCK' ? 1 : 0,
  unsafePackets: 0,
  source: `data/service-control-towers/token-${tokenId}/control-tower.json`,
  sha256: 'b'.repeat(64),
});

test('parseArgs requires a selector and accepts bounded freshness', () => {
  assert.throws(() => parseArgs([]), /selector is required/);
  const opts = parseArgs(['--recent', '5', '--stale-days', '30']);
  assert.equal(opts.recent, 5);
  assert.equal(opts.staleDays, 30);
});

test('aggregatePortfolio ranks blocked and stale service lanes first', () => {
  const packet = aggregatePortfolio({
    lanes: [
      lane('7593', 'READY', '2026-11-20T00:00:00.000Z'),
      lane('294', 'BLOCK', '2026-10-01T00:00:00.000Z', 1),
    ],
    now: new Date('2026-11-21T00:00:00.000Z'),
    staleDays: 30,
  });
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.lanes[0].tokenId, '294');
  assert.equal(packet.lanes[0].priority, 'BLOCKED');
  assert.equal(packet.lanes[0].stale, true);
  assert.deepEqual(validatePortfolio(packet), []);
});

test('validation rejects unsafe next verbs and malformed lane hashes', () => {
  const packet = aggregatePortfolio({ lanes: [lane('1', 'READY', '2026-11-21T00:00:00.000Z')] });
  packet.nextVerbs.push('cast send 0xabc');
  assert.match(validatePortfolio(packet).join('; '), /unsafe next verb/);
  packet.nextVerbs.pop();
  packet.lanes[0].sha256 = 'bad';
  assert.match(validatePortfolio(packet).join('; '), /bad hash/);
});

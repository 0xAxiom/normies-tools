import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioPipeline, validatePortfolioPipeline } from './src/agent-tools/service-portfolio-pipeline.mjs';

const source = (kind, status, tokenId = '7593') => ({
  kind,
  file: `data/${kind}.json`,
  sha256: 'a'.repeat(64),
  packet: { tokenId, status },
});

test('routes a portfolio through ordered evidence stages and stops at the first block', () => {
  const packet = buildPortfolioPipeline({
    now: new Date('2026-12-25T20:00:00.000Z'),
    tokenId: '7593',
    stages: [
      source('identity', 'READY'),
      source('consumer', 'REVIEW'),
      source('release', 'BLOCK'),
      source('later', 'READY'),
    ],
  });
  assert.equal(packet.status, 'BLOCK');
  assert.equal(packet.blockedAt, 'release');
  assert.equal(packet.summary.total, 4);
  assert.equal(packet.summary.ready, 2);
  assert.equal(packet.summary.review, 1);
  assert.equal(packet.summary.block, 1);
  assert.equal(packet.stages[3].reachable, false);
  assert.match(packet.nextVerb, /release/);
  assert.deepEqual(validatePortfolioPipeline(packet), []);
});

test('fails closed on token mismatch and unsafe stage metadata', () => {
  assert.throws(() => buildPortfolioPipeline({ tokenId: '7593', stages: [source('identity', 'READY', '1')] }), /token mismatch/);
  const packet = buildPortfolioPipeline({ tokenId: '7593', stages: [source('identity', 'READY')] });
  packet.stages[0].file = 'cast send 0xdead';
  assert.match(validatePortfolioPipeline(packet).join('; '), /unsafe/);
});

test('returns ready when every stage is ready', () => {
  const packet = buildPortfolioPipeline({ tokenId: '1', stages: [source('identity', 'READY', '1'), source('handoff', 'READY', '1')] });
  assert.equal(packet.status, 'READY');
  assert.equal(packet.blockedAt, null);
  assert.match(packet.nextVerb, /handoff token 1/);
});

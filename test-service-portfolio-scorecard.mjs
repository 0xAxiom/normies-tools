import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioScorecard, validatePortfolioScorecard } from './src/agent-tools/service-portfolio-scorecard.mjs';

test('builds a ranked fleet scorecard from saved lane evidence', () => {
  const root = '/fixture/data';
  const packet = buildPortfolioScorecard({
    now: new Date('2026-12-23T19:43:00.000Z'),
    lanes: [
      { tokenId: '7593', status: 'REVIEW', packets: 8, stages: 8, stale: true, blockedPackets: 0, unsafePackets: 0, nextVerb: 'inspect local evidence' },
      { tokenId: '294', status: 'BLOCK', packets: 4, stages: 4, stale: false, blockedPackets: 2, unsafePackets: 0, nextVerb: 'repair evidence' },
      { tokenId: '3837', status: 'READY', packets: 10, stages: 8, stale: false, blockedPackets: 0, unsafePackets: 0, nextVerb: 'handoff ready evidence' },
    ],
    root,
  });

  assert.equal(packet.schema, 'normies.servicePortfolioScorecard.v1');
  assert.equal(packet.summary.lanes, 3);
  assert.equal(packet.summary.blocked, 1);
  assert.equal(packet.summary.averageQuality, 60);
  assert.equal(packet.lanes[0].tokenId, '294');
  assert.equal(packet.lanes[0].route, 'REPAIR');
  assert.match(packet.boundary, /No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority/);
  assert.deepEqual(validatePortfolioScorecard(packet), []);
});

test('rejects scorecards with unsafe route commands', () => {
  const packet = buildPortfolioScorecard({
    now: new Date('2026-12-23T19:43:00.000Z'),
    lanes: [{ tokenId: '7593', status: 'READY', quality: 90, evidence: 8, stale: 0, blocked: 0, nextVerb: 'handoff ready evidence' }],
    root: '/fixture/data',
  });
  packet.nextCommands = ['cast send 0xdead'];
  assert.match(validatePortfolioScorecard(packet).join('; '), /unsafe command/);
});

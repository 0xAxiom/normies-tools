import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDecisionLog, validateDecisionLog } from './src/agent-tools/service-portfolio-decision-log.mjs';

test('turns saved service signals into explicit decisions', () => {
  const packet = buildDecisionLog({
    now: new Date('2026-12-24T19:43:00.000Z'),
    sourceFiles: [{ file: 'data/example.json', sha256: 'abc123' }],
    lanes: [
      { tokenId: '7593', status: 'BLOCK', blocked: 1, stale: false, issue: 'repair missing receipt', owner: 'operator', sourceKind: 'scorecard' },
      { tokenId: '7593', status: 'REVIEW', blocked: 0, stale: true, issue: 'refresh stale packet', owner: 'operator', sourceKind: 'alerts' },
      { tokenId: '294', status: 'READY', blocked: 0, stale: false, issue: 'handoff evidence', owner: 'builder', sourceKind: 'commitments' },
    ],
  });
  assert.equal(packet.schema, 'normies.servicePortfolioDecisionLog.v1');
  assert.equal(packet.status, 'HOLD');
  assert.deepEqual(packet.summary, { lanes: 2, hold: 1, open: 0, close: 1 });
  assert.equal(packet.decisions[0].tokenId, '7593');
  assert.equal(packet.decisions[0].decision, 'HOLD');
  assert.equal(packet.decisions[1].decision, 'CLOSE');
  assert.match(packet.boundary, /No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority/);
  assert.deepEqual(validateDecisionLog(packet), []);
});

test('rejects unsafe decision reruns', () => {
  const packet = buildDecisionLog({ lanes: [{ tokenId: '7593', status: 'READY', issue: 'handoff', sourceKind: 'scorecard' }] });
  packet.decisions[0].safeCommand = 'cast send 0xdead';
  assert.match(validateDecisionLog(packet).join('; '), /unsafe decision/);
});

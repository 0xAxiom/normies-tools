import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReview, validateReview } from './src/agent-tools/service-commitment-review.mjs';

const ledger = (generatedAt, rows) => ({
  schema: 'normies.serviceCommitmentLedger.v1', generatedAt, selector: 'token-7593',
  lanes: [{ tokenId: '7593', normieName: 'Mine', status: 'REVIEW', commitments: rows }],
});

const row = (id, status, priority, dueAt, owner = 'builder') => ({
  id, title: id, status, priority, owner, dueAt, command: `node ${id}.mjs`,
});

test('buildReview ranks overdue and degrading commitments into a safe owner queue', () => {
  const packet = buildReview({
    snapshots: [
      { file: '/tmp/one.json', raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', [row('continuity-check', 'READY', 'P1', '2026-12-02T00:00:00Z'), row('risk-review', 'REVIEW', 'P0', '2026-12-04T00:00:00Z')])) , packet: ledger('2026-12-01T00:00:00Z', [row('continuity-check', 'READY', 'P1', '2026-12-02T00:00:00Z'), row('risk-review', 'REVIEW', 'P0', '2026-12-04T00:00:00Z')]), generatedAt: 1 },
      { file: '/tmp/two.json', raw: JSON.stringify(ledger('2026-12-05T00:00:00Z', [row('continuity-check', 'BLOCK', 'P1', '2026-12-02T00:00:00Z'), row('risk-review', 'REVIEW', 'P0', '2026-12-04T00:00:00Z'), row('support-owner', 'REVIEW', 'P2', '2026-12-10T00:00:00Z')])) , packet: ledger('2026-12-05T00:00:00Z', [row('continuity-check', 'BLOCK', 'P1', '2026-12-02T00:00:00Z'), row('risk-review', 'REVIEW', 'P0', '2026-12-04T00:00:00Z'), row('support-owner', 'REVIEW', 'P2', '2026-12-10T00:00:00Z')]), generatedAt: 2 },
    ],
    now: new Date('2026-12-06T00:00:00Z'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentReview.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.commitments, 3);
  assert.equal(packet.summary.overdue, 2);
  assert.equal(packet.summary.degrading, 1);
  assert.equal(packet.queue[0].id, 'continuity-check');
  assert.match(packet.queue[0].reason, /degrading|overdue/);
});

test('validateReview rejects unsafe commands and missing boundary', () => {
  const packet = buildReview({ snapshots: [{ file: '/tmp/one.json', raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', [row('x', 'READY', 'P1', '2026-12-10T00:00:00Z')])), packet: ledger('2026-12-01T00:00:00Z', [row('x', 'READY', 'P1', '2026-12-10T00:00:00Z')]), generatedAt: 1 }] });
  packet.queue[0].command = 'cast send --broadcast';
  packet.boundary = 'This may authorize live actions.';
  const errors = validateReview(packet);
  assert.ok(errors.some(error => error.includes('unsafe')));
  assert.ok(errors.some(error => error.includes('boundary')));
});

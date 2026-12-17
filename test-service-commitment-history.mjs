import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, validateHistory } from './src/agent-tools/service-commitment-history.mjs';

const ledger = (generatedAt, status, commitmentStatus = 'READY', supportStatus = 'REVIEW') => ({
  schema: 'normies.serviceCommitmentLedger.v1', generatedAt, selector: 'token-7593',
  lanes: [{ tokenId: '7593', normieName: 'Mine', status, commitments: [
    { id: 'continuity-check', title: 'Reconfirm checkpoint', status: commitmentStatus, priority: 'P0', command: 'node continuity.mjs' },
    { id: 'risk-review', title: 'Review risk', status: 'REVIEW', priority: 'P1', command: 'node risk.mjs' },
    { id: 'support-owner', title: 'Assign support owner', status: supportStatus, priority: 'P0', command: 'node support.mjs' },
  ] }],
});

test('buildHistory classifies improving and degrading trajectories', () => {
  const packet = buildHistory({ snapshots: [
    { file: '/tmp/one.json', raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', 'REVIEW', 'REVIEW', 'REVIEW')), packet: ledger('2026-12-01T00:00:00Z', 'REVIEW', 'REVIEW', 'REVIEW'), generatedAt: 1 },
    { file: '/tmp/two.json', raw: JSON.stringify(ledger('2026-12-02T00:00:00Z', 'READY', 'READY', 'READY')), packet: ledger('2026-12-02T00:00:00Z', 'READY', 'READY', 'READY'), generatedAt: 2 },
    { file: '/tmp/three.json', raw: JSON.stringify(ledger('2026-12-03T00:00:00Z', 'BLOCK', 'BLOCK', 'READY')), packet: ledger('2026-12-03T00:00:00Z', 'BLOCK', 'BLOCK', 'READY'), generatedAt: 3 },
  ], now: new Date('2026-12-03T01:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceCommitmentHistory.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.snapshots, 3);
  assert.equal(packet.summary.degrading, 1);
  assert.equal(packet.summary.improving, 1);
  assert.ok(packet.commitments.every(item => item.points.length === 3));
});

test('validateHistory rejects unsafe commands in trajectory evidence', () => {
  const packet = buildHistory({ snapshots: [{ file: '/tmp/one.json', raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', 'READY')), packet: ledger('2026-12-01T00:00:00Z', 'READY'), generatedAt: 1 }] });
  packet.commitments[0].points[0].command = 'cast send --broadcast';
  assert.ok(validateHistory(packet).some(error => error.includes('unsafe')));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { diffCommitmentLedgers, validateDiff } from './src/agent-tools/service-commitment-diff.mjs';

const before = {
  schema: 'normies.serviceCommitmentLedger.v1',
  generatedAt: '2026-12-05T00:00:00.000Z',
  selector: 'token-7593',
  status: 'REVIEW',
  owner: 'builder',
  lanes: [{
    tokenId: '7593', normieName: 'Mine', status: 'REVIEW',
    commitments: [
      { id: 'continuity-check', status: 'READY', priority: 'P0', command: 'node continuity.mjs' },
      { id: 'risk-review', status: 'REVIEW', priority: 'P1', command: 'node risk.mjs' },
    ],
  }],
};

const after = {
  ...before,
  generatedAt: '2026-12-05T08:00:00.000Z',
  status: 'READY',
  lanes: [{
    tokenId: '7593', normieName: 'Mine', status: 'READY',
    commitments: [
      { id: 'continuity-check', status: 'READY', priority: 'P0', command: 'node continuity.mjs' },
      { id: 'risk-review', status: 'READY', priority: 'P1', command: 'node risk.mjs' },
      { id: 'support-owner', status: 'REVIEW', priority: 'P0', command: 'node support.mjs' },
    ],
  }, {
    tokenId: '294', normieName: 'Goire', status: 'REVIEW', commitments: [],
  }],
};

test('diffCommitmentLedgers routes added and improved commitments', () => {
  const packet = diffCommitmentLedgers(before, after, new Date('2026-12-05T08:43:00.000Z'));
  assert.equal(packet.schema, 'normies.serviceCommitmentDiff.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.summary.improved, 1);
  assert.equal(packet.summary.added, 1);
  assert.equal(packet.summary.commitmentsChanged, 2);
  const lane = packet.lanes.find(l => l.tokenId === '7593');
  assert.equal(lane.commitmentChanges.find(c => c.id === 'risk-review').change, 'IMPROVED');
  assert.equal(lane.commitmentChanges.find(c => c.id === 'support-owner').change, 'ADDED');
  assert.match(packet.nextActions[0], /risk-review|support-owner/);
});

test('validateDiff rejects live authority commands', () => {
  const packet = diffCommitmentLedgers(before, after);
  const lane = packet.lanes.find(l => l.tokenId === '7593');
  lane.commitmentChanges[0].afterCommand = 'cast send --broadcast';
  assert.ok(validateDiff(packet).some(x => x.includes('unsafe command')));
});

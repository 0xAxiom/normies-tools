import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCapacityPlan, validateCapacityPlan } from './src/agent-tools/service-commitment-capacity.mjs';

const ledger = (generatedAt, commitments) => ({
  schema: 'normies.serviceCommitmentLedger.v1',
  generatedAt,
  selector: 'token-7593',
  lanes: [{ tokenId: '7593', normieName: 'Mine', owner: 'operator', commitments }],
});
const row = (id, owner, priority, dueAt, status = 'READY') => ({
  id, title: id, owner, priority, dueAt, status,
  command: `node src/agent-tools/${id}.mjs`,
});

test('buildCapacityPlan buckets commitments and flags owner overload', () => {
  const packet = buildCapacityPlan({
    snapshots: [{
      file: '/tmp/ledger.json',
      raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', [
        row('overdue', 'operator', 'P0', '2026-11-30T00:00:00Z'),
        row('soon', 'operator', 'P1', '2026-12-04T00:00:00Z'),
        row('later', 'builder', 'P2', '2026-12-12T00:00:00Z'),
      ])),
      packet: ledger('2026-12-01T00:00:00Z', [
        row('overdue', 'operator', 'P0', '2026-11-30T00:00:00Z'),
        row('soon', 'operator', 'P1', '2026-12-04T00:00:00Z'),
        row('later', 'builder', 'P2', '2026-12-12T00:00:00Z'),
      ]),
    }],
    now: new Date('2026-12-02T00:00:00Z'),
    horizonDays: 7,
    maxOwnerLoad: 1,
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentCapacity.v1');
  assert.equal(packet.summary.commitments, 3);
  assert.equal(packet.summary.overdue, 1);
  assert.equal(packet.summary.dueSoon, 1);
  assert.equal(packet.summary.later, 1);
  assert.equal(packet.summary.overloadedOwners, 1);
  assert.equal(packet.owners.find(x => x.owner === 'operator').status, 'OVERLOAD');
  assert.equal(packet.queue[0].bucket, 'overdue');
});

test('validateCapacityPlan rejects unsafe commands and missing local boundary', () => {
  const packet = buildCapacityPlan({
    snapshots: [{
      file: '/tmp/ledger.json', raw: JSON.stringify(ledger('2026-12-01T00:00:00Z', [row('safe', 'operator', 'P1', '2026-12-04T00:00:00Z')])),
      packet: ledger('2026-12-01T00:00:00Z', [row('safe', 'operator', 'P1', '2026-12-04T00:00:00Z')]),
    }],
    now: new Date('2026-12-02T00:00:00Z'),
  });
  packet.queue[0].command = 'cast send --broadcast';
  packet.boundary = 'This authorizes live action.';
  const errors = validateCapacityPlan(packet);
  assert.ok(errors.some(error => error.includes('unsafe')));
  assert.ok(errors.some(error => error.includes('boundary')));
});

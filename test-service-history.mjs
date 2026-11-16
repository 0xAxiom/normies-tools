import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, compareStates, parseArgs, validateHistory } from './src/agent-tools/service-history.mjs';

const agent = { tokenId: '7593', name: 'Test Normie', type: 'Human', operator: 'local' };
const states = [
  { generatedAt: '2026-11-10T00:00:00.000Z', status: 'REVIEW', missing: ['approval'], blocked: [] },
  { generatedAt: '2026-11-11T00:00:00.000Z', status: 'READY', missing: [], blocked: [] },
  { generatedAt: '2026-11-12T00:00:00.000Z', status: 'BLOCK', missing: [], blocked: ['release'] },
];

test('parseArgs requires one selector and supports history window', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.deepEqual(parseArgs(['--token', '7593', '--limit', '5']).limit, 5);
  assert.throws(() => parseArgs(['--token', '7593', '--limit', '0']), /positive/);
});

test('compareStates classifies transitions and recurring findings', () => {
  const result = compareStates(states);
  assert.equal(result.transitions.length, 2);
  assert.deepEqual(result.transitions[0], { from: 'REVIEW', to: 'READY', at: '2026-11-11T00:00:00.000Z' });
  assert.deepEqual(result.recurringFindings, []);
  assert.equal(result.direction, 'degrading');
});

test('buildHistory creates a validated local history packet', () => {
  const packet = buildHistory({ selected: [agent], histories: new Map([['7593', states]]), selector: 'fixture', now: new Date('2026-11-16T00:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceHistory.v1');
  assert.equal(packet.summary.lanes, 1);
  assert.equal(packet.lanes[0].direction, 'degrading');
  assert.deepEqual(validateHistory(packet), []);
  assert.equal(packet.localOnly, true);
});

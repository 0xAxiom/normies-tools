import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRegression, parseArgs, validateGate } from './src/agent-tools/service-regression-gate.mjs';

const base = {
  schema: 'normies.serviceHistory.v1',
  generatedAt: '2026-11-16T00:00:00.000Z',
  status: 'REVIEW',
  lanes: [{
    tokenId: '7593',
    name: 'Test Normie',
    latestStatus: 'REVIEW',
    latestAt: '2026-11-16T00:00:00.000Z',
    direction: 'stable',
    recurringFindings: [{ finding: 'missing consumer proof', count: 2 }],
    states: [],
  }],
};

test('parseArgs requires a history packet and accepts a status ceiling', () => {
  assert.throws(() => parseArgs([]), /--history/);
  const parsed = parseArgs(['--history', 'history.json', '--max-status', 'REVIEW', '--json']);
  assert.equal(parsed.maxStatus, 'REVIEW');
  assert.equal(parsed.json, true);
});

test('assessRegression blocks a lane above the status ceiling', () => {
  const result = assessRegression({ history: base, maxStatus: 'READY', now: new Date('2026-11-16T01:00:00Z') });
  assert.equal(result.status, 'BLOCK');
  assert.equal(result.decision, 'BLOCK');
  assert.match(result.reasons.join('; '), /status REVIEW exceeds ceiling READY/);
});

test('assessRegression approves stable ready history and stays local-only', () => {
  const history = { ...base, status: 'READY', lanes: [{ ...base.lanes[0], latestStatus: 'READY', direction: 'improving', recurringFindings: [] }] };
  const result = assessRegression({ history, maxStatus: 'READY', now: new Date('2026-11-16T01:00:00Z') });
  assert.equal(result.status, 'READY');
  assert.equal(result.decision, 'APPROVE');
  assert.equal(result.localOnly, true);
  assert.deepEqual(validateGate(result), []);
});

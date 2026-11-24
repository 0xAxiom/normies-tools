import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoverageMatrix, parseArgs, validateCoverageMatrix } from './src/agent-tools/service-coverage-matrix.mjs';

const lane = (tokenId, stages) => ({ tokenId, name: `Normie #${tokenId}`, stages });

const stage = (kind, status, source = null) => ({
  kind,
  status,
  source,
  sha256: source ? 'a'.repeat(64) : null,
  ageDays: source ? 2 : null,
});

test('parseArgs requires a bounded selector', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--recent', '5', '--stale-days', '14']).recent, 5);
  assert.equal(parseArgs(['--recent', '5', '--stale-days', '14']).staleDays, 14);
});

test('buildCoverageMatrix ranks missing and blocked lifecycle stages', () => {
  const result = buildCoverageMatrix({
    selected: [lane('7593', [stage('consumer', 'READY', 'data/consumer.json'), stage('release', 'BLOCK', 'data/release.json'), stage('continuity', 'MISSING')])],
    now: new Date('2026-11-24T03:00:00Z'),
  });
  assert.equal(result.schema, 'normies.serviceCoverageMatrix.v1');
  assert.equal(result.summary.lanes, 1);
  assert.equal(result.summary.blocked, 1);
  assert.equal(result.lanes[0].nextVerb, 'repair release');
  assert.deepEqual(validateCoverageMatrix(result), []);
});

test('validation rejects live commands and malformed evidence hashes', () => {
  const result = buildCoverageMatrix({
    selected: [lane('1', [stage('consumer', 'READY', 'data/consumer.json')])],
    now: new Date('2026-11-24T03:00:00Z'),
  });
  result.lanes[0].safeCommands.push('cast send now');
  assert.match(validateCoverageMatrix(result).join('; '), /unsafe command/);
  result.lanes[0].safeCommands.pop();
  result.lanes[0].stages[0].sha256 = 'bad';
  assert.match(validateCoverageMatrix(result).join('; '), /bad hash/);
});

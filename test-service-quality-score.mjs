import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQualityScore, parseArgs, validateQualityScore } from './src/agent-tools/service-quality-score.mjs';

const packet = (kind, status, score = { READY: 100, REVIEW: 60, REPAIR: 35, MISSING: 0, BLOCK: 0 }[status]) => ({
  kind, status, score, source: status === 'MISSING' ? null : `data/${kind}.json`, sha256: status === 'MISSING' ? null : 'a'.repeat(64), bytes: 10, command: `node src/agent-tools/${kind}.mjs --token 7593`, findings: [],
});
const eight = status => ['consumer','receipt','testbench','observability','risk','release','continuity','approval'].map(kind => packet(kind, status));

test('parseArgs requires exactly one selector', () => {
  assert.equal(parseArgs(['--token', '7593', '--json']).token, '7593');
  assert.equal(parseArgs(['--recent', '3']).recent, 3);
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
});

test('quality score is ready only when every control is ready', () => {
  const result = buildQualityScore({ selector: 'token-7593', agent: { tokenId: '7593', name: 'Normie' }, packets: eight('READY'), now: new Date('2026-11-29T16:43:00Z') });
  assert.equal(result.score, 100);
  assert.equal(result.status, 'READY');
  assert.deepEqual(validateQualityScore(result), []);
});

test('missing and review controls produce a review score', () => {
  const packets = eight('READY');
  packets[0] = packet('consumer', 'MISSING');
  packets[1] = packet('receipt', 'REVIEW');
  const result = buildQualityScore({ selector: 'token-7593', agent: { tokenId: '7593', name: 'Normie' }, packets });
  assert.equal(result.status, 'REVIEW');
  assert.equal(result.score, 83);
  assert.equal(result.summary.missing, 1);
});

test('blocked control forces block and unsafe commands fail closed', () => {
  const result = buildQualityScore({ selector: 'token-1', agent: { tokenId: '1', name: 'Normie' }, packets: eight('READY') });
  result.controls[0] = packet('consumer', 'BLOCK');
  result.controls[0].command = 'cast send now';
  const errors = validateQualityScore(result);
  assert.match(errors.join('; '), /unsafe command/);
  assert.equal(buildQualityScore({ selector: 'token-1', agent: { tokenId: '1', name: 'Normie' }, packets: [packet('consumer', 'BLOCK'), ...eight('READY').slice(1)] }).status, 'BLOCK');
});

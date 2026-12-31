import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoverageMap, validateCoverageMap } from './src/agent-tools/service-portfolio-coverage-map.mjs';

test('builds a coverage map from the newest saved portfolio review', () => {
  const packet = buildCoverageMap({ root: 'data/service-portfolio-reviews', now: new Date('2026-12-31T04:00:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioCoverageMap.v1');
  assert.ok(packet.summary.lanes >= 1);
  assert.ok(packet.summary.sources >= 1);
  assert.ok(packet.lanes.every(row => row.coveragePercent >= 0 && row.coveragePercent <= 100));
  assert.deepEqual(validateCoverageMap(packet), []);
});

test('filters one token and refuses unsafe gap text', () => {
  const packet = buildCoverageMap({ root: 'data/service-portfolio-reviews', token: '7593', now: new Date('2026-12-31T04:00:00.000Z') });
  assert.equal(packet.lanes.length, 1);
  const unsafe = { ...packet, gaps: [{ tokenId: '7593', stage: 'x', nextVerb: 'submit Bankr now' }] };
  assert.ok(validateCoverageMap(unsafe).some(error => error.includes('unsafe gap')));
});

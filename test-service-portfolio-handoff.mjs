import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHandoff, parseArgs, validateDigest, validateHandoff } from './src/agent-tools/service-portfolio-handoff.mjs';

const digest = {
  schema: 'normies.servicePortfolioDigest.v1',
  generatedAt: '2026-11-28T00:00:00.000Z',
  status: 'REVIEW',
  localOnly: true,
  sourceReviews: { before: 'review-a.json', current: 'review-b.json' },
  summary: { lanes: 2, changed: 1, evidenceDrift: 1, alerts: 1 },
  topLanes: [
    { tokenId: '7593', status: 'BLOCK', priority: 'BLOCKED', packets: 2, stale: false, source: 'review-b.json' },
    { tokenId: '294', status: 'REVIEW', priority: 'STALE', packets: 1, stale: true, source: 'review-b.json' },
  ],
  topAlerts: [{ severity: 'BLOCK', tokenId: '7593', title: 'Missing evidence', detail: 'Review locally', nextVerb: 'inspect local evidence' }],
  nextVerbs: ['inspect blocked evidence for token 7593'],
  boundary: 'Offline local service portfolio digest only. No RPC, API calls, signing, payments, transfers, deployment, posting, or broadcasts.',
};

test('parseArgs requires a digest and accepts JSON output', () => {
  assert.throws(() => parseArgs([]), /--digest is required/);
  assert.deepEqual(parseArgs(['--digest', 'packet.json', '--json']).json, true);
});

test('buildHandoff freezes a ranked queue with safe local commands', () => {
  assert.deepEqual(validateDigest(digest), []);
  const packet = buildHandoff({ file: 'data/digest.json', digest, digestSha256: 'a'.repeat(64), now: new Date('2026-11-28T01:00:00Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioHandoff.v1');
  assert.equal(packet.summary.queue, 2);
  assert.equal(packet.laneQueue[0].tokenId, '7593');
  assert.match(packet.safeCommands[0], /service-portfolio-digest/);
  assert.equal(packet.localOnly, true);
  assert.deepEqual(validateHandoff(packet), []);
});

test('validation rejects unsafe commands and missing source hashes', () => {
  const packet = buildHandoff({ file: 'data/digest.json', digest, digestSha256: 'b'.repeat(64) });
  packet.safeCommands.push('cast send 0xabc');
  assert.match(validateHandoff(packet).join(';'), /unsafe command/);
  packet.digest.sha256 = 'bad';
  assert.match(validateHandoff(packet).join(';'), /digest hash required/);
});

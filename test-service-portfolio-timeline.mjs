import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, parseArgs, validateTimeline } from './src/agent-tools/service-portfolio-timeline.mjs';

const lane = (tokenId, status, priority, sha256) => ({
  tokenId: String(tokenId), status, priority, stale: priority === 'STALE',
  packets: 2, stages: 1, blockedPackets: status === 'BLOCK' ? 1 : 0,
  sha256: sha256 || 'a'.repeat(64),
});
const review = (at, lanes) => ({ schema: 'normies.servicePortfolioReview.v1', generatedAt: at, status: 'REVIEW', summary: {}, lanes });

test('parseArgs accepts a review root and bounded token selector', () => {
  const opts = parseArgs(['--root', 'data/reviews', '--token', '7593', '--limit', '12', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.limit, 12);
  assert.equal(opts.json, true);
});

test('buildTimeline finds regressions, recoveries, and persistent blockers', () => {
  const packet = buildTimeline({
    reviews: [
      { file: 'old.json', packet: review('2026-11-18T00:00:00Z', [lane('7593', 'READY', 'READY')]) },
      { file: 'mid.json', packet: review('2026-11-19T00:00:00Z', [lane('7593', 'BLOCK', 'BLOCKED', 'b'.repeat(64))]) },
      { file: 'new.json', packet: review('2026-11-20T00:00:00Z', [lane('7593', 'READY', 'READY', 'c'.repeat(64))]) },
    ],
    token: '7593',
  });
  assert.equal(packet.status, 'READY');
  assert.equal(packet.summary.snapshots, 3);
  assert.equal(packet.summary.regressions, 1);
  assert.equal(packet.summary.recoveries, 1);
  assert.equal(packet.trajectories[0].tokenId, '7593');
  assert.deepEqual(packet.trajectories[0].states, ['READY', 'BLOCK', 'READY']);
  assert.deepEqual(validateTimeline(packet), []);
});

test('validation rejects unsafe next verbs and bad snapshot ordering', () => {
  const packet = buildTimeline({ reviews: [{ file: 'a.json', packet: review('2026-11-20T00:00:00Z', [lane('1', 'READY', 'READY')]) }] });
  packet.nextVerbs.push('cast send now');
  assert.match(validateTimeline(packet).join('; '), /unsafe next verb/);
  packet.nextVerbs.pop();
  packet.snapshots.push({ generatedAt: '2026-11-19T00:00:00Z', source: 'late.json' });
  assert.match(validateTimeline(packet).join('; '), /chronological/);
});

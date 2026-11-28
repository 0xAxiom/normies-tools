import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, parseArgs, validateDigest } from './src/agent-tools/service-portfolio-digest.mjs';

const lane = (tokenId, status, sha256, source = `data/service-portfolio-reviews/token-${tokenId}/portfolio-review.json`) => ({
  tokenId: String(tokenId), status, priority: status, packets: 2, stale: false, sha256, source,
});
const review = (generatedAt, lanes) => ({ file: `data/service-portfolio-reviews/${generatedAt}/portfolio-review.json`, packet: { generatedAt, lanes } });

test('parseArgs keeps bounded recent review selection', () => {
  assert.equal(parseArgs([]).recent, 2);
  assert.equal(parseArgs(['--recent', '4', '--json']).recent, 4);
  assert.throws(() => parseArgs(['--recent', '1']), /from 2 to 100/);
});

test('buildDigest combines lane transitions and alert priority', () => {
  const digest = buildDigest({
    reviews: [
      review('2026-11-20T00:00:00.000Z', [lane('7593', 'READY', 'a'.repeat(64)), lane('6440', 'REVIEW', 'b'.repeat(64))]),
      review('2026-11-21T00:00:00.000Z', [lane('7593', 'BLOCK', 'c'.repeat(64)), lane('6440', 'REVIEW', 'b'.repeat(64))]),
    ],
    alerts: [{ file: 'data/service-portfolio-alerts/latest/alerts.json', packet: { alerts: [{ severity: 'BLOCK', tokenId: '7593', title: 'Blocked lane', detail: 'Evidence needs review', nextVerb: 'inspect local evidence' }] } }],
    now: new Date('2026-11-21T01:00:00.000Z'),
  });
  assert.equal(digest.status, 'REVIEW');
  assert.equal(digest.summary.lanes, 2);
  assert.equal(digest.summary.changed, 1);
  assert.equal(digest.summary.evidenceDrift, 1);
  assert.equal(digest.topAlerts[0].severity, 'BLOCK');
  assert.deepEqual(validateDigest(digest), []);
});

test('validation rejects unsafe generated verbs', () => {
  const digest = buildDigest({
    reviews: [review('2026-11-20T00:00:00.000Z', [lane('1', 'READY', 'a'.repeat(64))]), review('2026-11-21T00:00:00.000Z', [lane('1', 'READY', 'a'.repeat(64))])],
  });
  digest.nextVerbs.push('cast send 0xabc');
  assert.match(validateDigest(digest).join('; '), /unsafe next verb/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePortfolios, parseArgs, validateCompare } from './src/agent-tools/service-portfolio-compare.mjs';

const lane = (tokenId, status, priority, sha256 = 'a'.repeat(64), stale = false) => ({
  tokenId: String(tokenId), status, priority, stale, sha256,
  packets: 2, stages: 1, blockedPackets: status === 'BLOCK' ? 1 : 0,
});

test('parseArgs requires both portfolio snapshots', () => {
  assert.throws(() => parseArgs([]), /--before and --after are required/);
  const opts = parseArgs(['--before', 'old.json', '--after', 'new.json', '--json']);
  assert.equal(opts.json, true);
  assert.equal(opts.before.endsWith('/old.json'), true);
});

test('comparePortfolios classifies regressions, improvements, additions, and removals', () => {
  const packet = comparePortfolios(
    { schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-11-20T00:00:00Z', lanes: [lane('1', 'READY', 'READY'), lane('2', 'BLOCK', 'BLOCKED'), lane('4', 'REVIEW', 'REVIEW')] },
    { schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-11-21T00:00:00Z', lanes: [lane('1', 'REVIEW', 'REVIEW', 'b'.repeat(64)), lane('3', 'READY', 'READY'), lane('4', 'READY', 'READY')] },
  );
  assert.equal(packet.status, 'REVIEW');
  assert.deepEqual(packet.summary, { ADDED: 1, REMOVED: 1, REGRESSED: 1, IMPROVED: 1, CHANGED: 0, UNCHANGED: 0, lanes: 4 });
  assert.equal(packet.rows.find(r => r.tokenId === '1').transition, 'REGRESSED');
  assert.equal(packet.rows.find(r => r.tokenId === '2').transition, 'REMOVED');
  assert.equal(packet.rows.find(r => r.tokenId === '3').transition, 'ADDED');
  assert.deepEqual(validateCompare(packet), []);
});

test('validation rejects unsafe next verbs', () => {
  const packet = comparePortfolios(
    { schema: 'normies.servicePortfolioReview.v1', lanes: [lane('7', 'READY', 'READY')] },
    { schema: 'normies.servicePortfolioReview.v1', lanes: [lane('7', 'READY', 'READY')] },
  );
  packet.rows[0].nextVerb = 'cast send now';
  assert.match(validateCompare(packet).join('; '), /unsafe next verb/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewIndex, parseArgs, validateReviewIndex } from './src/agent-tools/service-portfolio-review-index.mjs';

const lane = (tokenId, status, generatedAt) => ({ tokenId: String(tokenId), status, priority: status === 'BLOCK' ? 'BLOCKED' : 'READY', stale: false, newestAt: generatedAt, packets: 2, blockedPackets: status === 'BLOCK' ? 1 : 0, unsafePackets: 0, nextVerbs: [`node src/agent-tools/service-portfolio-review.mjs --token ${tokenId}`], source: 'data/portfolio-review.json', sourceSha256: 'a'.repeat(64), sourceGeneratedAt: generatedAt });

function packet(lanes, generatedAt = '2026-12-28T16:00:00.000Z') {
  return { schema: 'normies.servicePortfolioReviewIndex.v1', generatedAt, filters: { query: '', status: '', token: '', limit: 50 }, summary: { total: lanes.length, matched: lanes.length, block: lanes.filter(r => r.status === 'BLOCK').length, review: lanes.filter(r => r.status === 'REVIEW').length, ready: lanes.filter(r => r.status === 'READY').length, stale: 0 }, lanes, boundary: 'Offline review indexing only. This catalog routes local evidence, not wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.', localOnly: true };
}

test('parseArgs accepts bounded selectors and rejects invalid status', () => {
  assert.deepEqual(parseArgs(['--query', '7593', '--status', 'block', '--token', '7593', '--limit', '4', '--json']), { root: process.cwd() + '/data/service-portfolio-reviews', out: process.cwd() + '/data/service-portfolio-review-indexes', query: '7593', status: 'BLOCK', token: '7593', limit: 4, json: true, help: false });
  assert.throws(() => parseArgs(['--status', 'urgent']), /status must be/);
});

test('buildReviewIndex selects the newest packet per token and filters it', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-review-index-'));
  const write = (name, generatedAt, lanes) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify({ schema: 'normies.servicePortfolioReview.v1', generatedAt, nextVerbs: lanes.map(r => `node src/agent-tools/service-portfolio-review.mjs --token ${r.tokenId}`), lanes })); };
  write('old', '2026-12-27T16:00:00.000Z', [{ tokenId: '7593', status: 'READY', priority: 'READY', stale: false, newestAt: '2026-12-27T16:00:00.000Z', packets: 1, blockedPackets: 0, unsafePackets: 0 }]);
  write('new', '2026-12-28T16:00:00.000Z', [{ tokenId: '7593', status: 'BLOCK', priority: 'BLOCKED', stale: false, newestAt: '2026-12-28T16:00:00.000Z', packets: 3, blockedPackets: 1, unsafePackets: 0 }, { tokenId: '294', status: 'READY', priority: 'READY', stale: false, newestAt: '2026-12-28T16:00:00.000Z', packets: 2, blockedPackets: 0, unsafePackets: 0 }]);
  const result = buildReviewIndex({ root, status: 'BLOCK', now: new Date('2026-12-29T00:00:00.000Z') });
  assert.equal(result.summary.total, 2);
  assert.equal(result.summary.matched, 1);
  assert.equal(result.lanes[0].tokenId, '7593');
  assert.equal(result.lanes[0].status, 'BLOCK');
  assert.deepEqual(validateReviewIndex(result), []);
});

test('validation rejects unsafe lane commands and count drift', () => {
  const good = packet([lane('7593', 'READY', '2026-12-28T16:00:00.000Z')]);
  assert.deepEqual(validateReviewIndex(good), []);
  assert.match(validateReviewIndex({ ...good, lanes: [{ ...good.lanes[0], nextVerbs: ['cast send 0xabc'] }] }).join('; '), /unsafe lane/);
  assert.match(validateReviewIndex({ ...good, summary: { ...good.summary, matched: 2 } }).join('; '), /matched count/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBaseline, validateBaseline, writeBaseline } from './src/agent-tools/service-portfolio-baseline.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-baseline-'));
  const reviewDir = path.join(root, 'review');
  fs.mkdirSync(reviewDir, { recursive: true });
  fs.writeFileSync(path.join(reviewDir, 'portfolio-review.json'), JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-12-22T10:00:00.000Z',
    lanes: [
      { tokenId: 7593, status: 'BLOCK', blockedPackets: 2, unsafePackets: 0 },
      { tokenId: 294, status: 'READY', blockedPackets: 0, unsafePackets: 0 },
      { tokenId: 3837, status: 'REVIEW', blockedPackets: 0, unsafePackets: 1 }
    ]
  }, null, 2) + '\n');
  return path.join(reviewDir, 'portfolio-review.json');
}

test('builds a status summary and hash-bound baseline', () => {
  const input = fixture();
  const baseline = buildBaseline(input, { now: new Date('2026-12-22T11:00:00.000Z'), label: 'morning' });
  assert.equal(baseline.schema, 'normies.servicePortfolioBaseline.v1');
  assert.equal(baseline.status, 'HOLD');
  assert.deepEqual(baseline.summary, { lanes: 3, block: 1, review: 1, ready: 1, unsafe: 1, blockedPackets: 2 });
  assert.match(baseline.source.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(validateBaseline(baseline), []);
});

test('writes baseline, copied review, and verifier', () => {
  const input = fixture();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-baseline-out-'));
  const baseline = buildBaseline(input, { now: new Date('2026-12-22T11:01:00.000Z'), label: 'portable' });
  const dir = writeBaseline(input, baseline, out);
  assert.equal(fs.existsSync(path.join(dir, 'baseline.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'source', 'portfolio-review.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'verify-baseline.sh')), true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRunbook, parseArgs, validateRunbook } from './src/agent-tools/service-portfolio-runbook.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-runbook-'));
  const dir = path.join(root, 'review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1',
    generatedAt: '2026-12-21T10:00:00.000Z',
    lanes: [
      { tokenId: 7593, status: 'BLOCK', blockedPackets: 2, unsafePackets: 0, packets: 4, newestAt: '2026-11-01T00:00:00.000Z', source: 'review-a' },
      { tokenId: 294, status: 'READY', blockedPackets: 0, unsafePackets: 0, packets: 3, newestAt: '2026-12-20T00:00:00.000Z', source: 'review-b' },
      { tokenId: 3837, status: 'REVIEW', blockedPackets: 0, unsafePackets: 1, packets: 2, newestAt: '2026-12-20T00:00:00.000Z', source: 'review-c' }
    ]
  }));
  return root;
}

test('builds ranked phased routes and fails closed on unsafe routes', () => {
  const packet = buildRunbook({ root: fixture(), now: new Date('2026-12-21T12:00:00.000Z'), owner: 'melted' });
  assert.equal(packet.schema, 'normies.servicePortfolioRunbook.v1');
  assert.equal(packet.status, 'HOLD');
  assert.deepEqual(packet.routes.map(route => route.tokenId), ['7593', '3837', '294']);
  assert.equal(packet.routes[0].phase, 'resolve');
  assert.equal(packet.routes[1].phase, 'contain');
  assert.equal(validateRunbook(packet).length, 0);
});

test('parses max lane and rejects unknown arguments', () => {
  assert.equal(parseArgs(['--max-lanes', '4', '--owner', 'ops']).maxLanes, 4);
  assert.throws(() => parseArgs(['--nope']), /Unknown argument/);
});

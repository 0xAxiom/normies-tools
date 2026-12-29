import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReleaseReadiness, parseArgs, validateReleaseReadiness } from './src/agent-tools/service-portfolio-release-readiness.mjs';

const source = sha => ({ kind: 'service-release-rooms', stage: 'change', status: 'READY', modifiedAt: '2026-12-29T00:00:00.000Z', unsafe: false, sha256: sha, bytes: 10 });
const lane = (tokenId, status, extra = {}) => ({ tokenId: String(tokenId), status, stale: false, packets: 2, blockedPackets: status === 'BLOCK' ? 1 : 0, unsafePackets: 0, newestAt: '2026-12-29T00:00:00.000Z', source: `data/service/${tokenId}.json`, sha256: 'b'.repeat(64), sources: [source('a'.repeat(64))], ...extra });

function writeReview(root, lanes) {
  const dir = path.join(root, 'portfolio-2026-12-29T00-00-00-000Z');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'portfolio-review.json'), JSON.stringify({ schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-29T00:00:00.000Z', lanes }));
}

test('parseArgs validates numeric token and paths', () => {
  const parsed = parseArgs(['--token', '7593', '--out', './tmp', '--json']);
  assert.equal(parsed.token, '7593');
  assert.equal(parsed.json, true);
  assert.throws(() => parseArgs(['--token', 'seven']), /numeric/);
});

test('buildReleaseReadiness blocks blocked evidence and holds stale evidence', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-readiness-'));
  writeReview(root, [lane('7593', 'BLOCK'), lane('294', 'READY', { stale: true, sources: [source('c'.repeat(64)), { ...source('d'.repeat(64)), staleSource: true }] })]);
  const packet = buildReleaseReadiness({ root, now: new Date('2026-12-29T01:00:00.000Z') });
  assert.equal(packet.decision, 'BLOCK');
  assert.equal(packet.summary.block, 1);
  assert.equal(packet.summary.hold, 1);
  assert.equal(packet.lanes[0].decision, 'BLOCK');
  assert.equal(packet.lanes[1].decision, 'HOLD');
  assert.deepEqual(validateReleaseReadiness(packet), []);
});

test('validation rejects unsafe next verbs and count drift', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-readiness-'));
  writeReview(root, [lane('7593', 'READY')]);
  const packet = buildReleaseReadiness({ root });
  assert.match(validateReleaseReadiness({ ...packet, summary: { ...packet.summary, lanes: 2 } }).join('; '), /summary lane count/);
  assert.match(validateReleaseReadiness({ ...packet, lanes: [{ ...packet.lanes[0], nextVerb: 'cast send 0xabc' }] }).join('; '), /unsafe lane/);
});

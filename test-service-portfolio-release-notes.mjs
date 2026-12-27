import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildReleaseNotes, parseArgs, validateReleaseNotes, writeReleaseNotes } from './src/agent-tools/service-portfolio-release-notes.mjs';

function review(generatedAt, lanes) {
  return { schema: 'normies.servicePortfolioReview.v1', generatedAt, lanes };
}
function source(root, name, packet) {
  const file = path.join(root, name);
  fs.writeFileSync(file, JSON.stringify(packet, null, 2) + '\n');
  return file;
}

test('requires both review inputs and validates paths', () => {
  assert.throws(() => parseArgs([]), /--before/);
  assert.throws(() => parseArgs(['--before', 'a']), /--after/);
  assert.equal(parseArgs(['--before', 'a', '--after', 'b']).before.endsWith('/a'), true);
});

test('classifies added, removed, improved, regressed, changed, and stable lanes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-notes-'));
  const before = source(root, 'before.json', review('2026-12-25T10:00:00.000Z', [
    { tokenId: 1, status: 'BLOCK', packets: 2, source: 'a', sha256: 'a'.repeat(64) },
    { tokenId: 2, status: 'REVIEW', packets: 3, source: 'b', sha256: 'b'.repeat(64) },
    { tokenId: 3, status: 'READY', packets: 4, source: 'c', sha256: 'c'.repeat(64) },
    { tokenId: 4, status: 'READY', packets: 1, source: 'd', sha256: 'd'.repeat(64) },
  ]));
  const after = source(root, 'after.json', review('2026-12-26T10:00:00.000Z', [
    { tokenId: 1, status: 'READY', packets: 3, source: 'a2', sha256: '1'.repeat(64) },
    { tokenId: 2, status: 'BLOCK', packets: 3, source: 'b', sha256: 'b'.repeat(64) },
    { tokenId: 3, status: 'READY', packets: 4, source: 'c', sha256: 'c'.repeat(64) },
    { tokenId: 5, status: 'REVIEW', packets: 1, source: 'e', sha256: 'e'.repeat(64) },
  ]));
  const packet = buildReleaseNotes({ before, after, now: new Date('2026-12-26T18:00:00.000Z') });
  assert.equal(packet.status, 'REVIEW');
  assert.deepEqual(packet.summary, { added: 1, removed: 1, improved: 1, regressed: 1, changed: 0, stable: 1 });
  assert.deepEqual(packet.lanes.map(l => [l.tokenId, l.change]), [['1', 'IMPROVED'], ['2', 'REGRESSED'], ['3', 'STABLE'], ['4', 'REMOVED'], ['5', 'ADDED']]);
  assert.deepEqual(validateReleaseNotes(packet), []);
});

test('changed evidence is distinct from stable status', () => {
  const packet = buildReleaseNotes({
    before: { file: 'before.json', sha256: 'a'.repeat(64), packet: review('2026-12-25T00:00:00.000Z', [{ tokenId: 7, status: 'REVIEW', packets: 1, source: 'a', sha256: 'a'.repeat(64) }]) },
    after: { file: 'after.json', sha256: 'b'.repeat(64), packet: review('2026-12-26T00:00:00.000Z', [{ tokenId: 7, status: 'REVIEW', packets: 2, source: 'b', sha256: 'b'.repeat(64) }]) },
  });
  assert.equal(packet.lanes[0].change, 'CHANGED');
});

test('unsafe public copy fails closed', () => {
  const packet = buildReleaseNotes({
    before: { file: 'before.json', sha256: 'a'.repeat(64), packet: review('2026-12-25T00:00:00.000Z', [{ tokenId: 1, status: 'READY' }]) },
    after: { file: 'after.json', sha256: 'b'.repeat(64), packet: review('2026-12-26T00:00:00.000Z', [{ tokenId: 1, status: 'READY' }]) },
  });
  packet.publicCopy = 'Buy now';
  assert.notDeepEqual(validateReleaseNotes(packet), []);
});

test('writes portable views and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-release-notes-out-'));
  const packet = buildReleaseNotes({
    before: { file: 'before.json', sha256: 'a'.repeat(64), packet: review('2026-12-25T00:00:00.000Z', [{ tokenId: 1, status: 'BLOCK' }]) },
    after: { file: 'after.json', sha256: 'b'.repeat(64), packet: review('2026-12-26T00:00:00.000Z', [{ tokenId: 1, status: 'REVIEW' }]) },
    now: new Date('2026-12-26T18:00:00.000Z'),
  });
  const dir = writeReleaseNotes(packet, out);
  for (const name of ['release-notes.json', 'release-notes.md', 'release-notes.csv', 'index.html', 'verify-release-notes.sh']) assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  const run = spawnSync('sh', ['verify-release-notes.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

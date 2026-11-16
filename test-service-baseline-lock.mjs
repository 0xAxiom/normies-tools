import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBaseline, compareManifests, collectManifest, parseArgs, validateBaseline } from './src/agent-tools/service-baseline-lock.mjs';

test('parseArgs requires a root and supports verify mode', () => {
  assert.throws(() => parseArgs([]), /--root is required/);
  const opts = parseArgs(['--root', './data/service', '--verify', './baseline.json']);
  assert.match(opts.verify, /baseline\.json$/);
});

test('collectManifest hashes files and ignores generated lock output', () => {
  const files = collectManifest('/tmp/service-fixture', {
    readFile: p => p.endsWith('a.json') ? 'alpha' : 'ignored',
    listFiles: () => ['/tmp/service-fixture/a.json', '/tmp/service-fixture/b.lock.json', '/tmp/service-fixture/index.html'],
  });
  assert.deepEqual(files, [
    { path: 'a.json', bytes: 5, sha256: '8ed3f6ad685b959ead7022518e1af76cd816f8e8ec7ccdda1ed4018e8f2223f8' },
    { path: 'index.html', bytes: 7, sha256: '3514cf816e5407a39cb7a1c1e1243f176dda121e06398a8934edb1dc426b0b34' },
  ]);
});

test('compareManifests reports added removed and changed files', () => {
  const result = compareManifests(
    [{ path: 'a', bytes: 1, sha256: 'a' }, { path: 'gone', bytes: 1, sha256: 'b' }],
    [{ path: 'a', bytes: 2, sha256: 'c' }, { path: 'new', bytes: 1, sha256: 'd' }],
  );
  assert.deepEqual(result, { added: ['new'], removed: ['gone'], changed: ['a'], unchanged: [] });
});

test('buildBaseline fails closed on drift and validates the receipt shape', () => {
  const packet = buildBaseline({ root: '/tmp/service', files: [{ path: 'a', bytes: 1, sha256: 'a'.repeat(64) }], selector: 'service', now: new Date('2026-11-16T00:00:00Z') });
  assert.equal(packet.status, 'LOCKED');
  assert.deepEqual(validateBaseline(packet), []);
  const drift = compareManifests(packet.files, [{ path: 'a', bytes: 1, sha256: 'b'.repeat(64) }]);
  assert.equal(drift.changed[0], 'a');
});

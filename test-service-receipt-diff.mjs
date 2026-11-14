import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { diffBundles, validateDiff, parseArgs, buildDiff } from './src/agent-tools/service-receipt-diff.mjs';

function fixture(dir, name, body) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify(body, null, 2) + '\n');
}

test('parseArgs requires before and after bundle paths', () => {
  assert.throws(() => parseArgs([]), /--before and --after/);
  const args = parseArgs(['--before', 'a', '--after', 'b', '--out', 'c']);
  assert.equal(args.before, path.resolve('a'));
  assert.equal(args.after, path.resolve('b'));
});

test('diffBundles categorizes added, removed, changed, and unchanged receipts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-receipt-diff-'));
  const before = path.join(root, 'before');
  const after = path.join(root, 'after');
  fixture(before, 'stable.json', { schema: 'receipt.v1', status: 'READY', value: 1 });
  fixture(before, 'changed.json', { schema: 'receipt.v1', status: 'REVIEW', value: 1 });
  fixture(before, 'removed.json', { schema: 'receipt.v1', status: 'READY' });
  fixture(after, 'stable.json', { schema: 'receipt.v1', status: 'READY', value: 1 });
  fixture(after, 'changed.json', { schema: 'receipt.v1', status: 'READY', value: 2 });
  fixture(after, 'added.json', { schema: 'receipt.v1', status: 'READY' });

  const result = diffBundles(before, after);
  assert.deepEqual(result.summary, { added: 1, removed: 1, changed: 1, unchanged: 1 });
  assert.equal(result.changes.find(x => x.path === 'changed.json').transition, 'REVIEW_TO_READY');
  assert.equal(result.changes.find(x => x.path === 'added.json').kind, 'ADDED');
});

test('buildDiff writes a portable packet and verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-receipt-diff-build-'));
  const before = path.join(root, 'before');
  const after = path.join(root, 'after');
  fixture(before, 'packet.json', { status: 'READY' });
  fixture(after, 'packet.json', { status: 'BLOCK' });
  const out = path.join(root, 'out');
  const packet = buildDiff({ before, after, out, now: new Date('2026-11-13T20:00:00.000Z') });
  assert.equal(packet.decision, 'BLOCK');
  assert.deepEqual(validateDiff(packet), []);
  const dir = path.join(out, 'receipt-diff');
  for (const file of ['receipt-diff.json', 'receipt-diff.md', 'receipt-diff.csv', 'index.html', 'verify-receipt-diff.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-receipt-diff.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validateDiff rejects a missing hash', () => {
  const packet = { schema: 'normies.serviceReceiptDiff.v1', decision: 'REVIEW', changes: [{ path: 'x.json', kind: 'CHANGED', beforeSha256: null, afterSha256: null }] };
  assert.match(validateDiff(packet).join('; '), /hash/);
});

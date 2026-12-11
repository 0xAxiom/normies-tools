import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFreeze, validateFreeze, writeFreeze } from './src/agent-tools/service-portfolio-freeze.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-freeze-'));
  fs.mkdirSync(path.join(root, 'nested'));
  fs.writeFileSync(path.join(root, 'operator-pack.json'), JSON.stringify({ schema: 'fixture', localOnly: true }) + '\n');
  fs.writeFileSync(path.join(root, 'nested', 'notes.md'), '# local evidence\n');
  return root;
}

test('builds and validates a hash-bound portfolio freeze', () => {
  const input = fixture();
  const files = [path.join(input, 'nested', 'notes.md'), path.join(input, 'operator-pack.json')];
  const manifest = buildFreeze(input, files, { now: new Date('2026-12-10T20:00:00.000Z'), label: 'smoke' });
  assert.deepEqual(validateFreeze(manifest), []);
  assert.equal(manifest.summary.files, 2);
  assert.match(manifest.summary.manifestSha256, /^[a-f0-9]{64}$/);
});

test('writes a portable snapshot and verifier', () => {
  const input = fixture();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-freeze-out-'));
  const files = [path.join(input, 'operator-pack.json')];
  const manifest = buildFreeze(input, files, { now: new Date('2026-12-10T20:01:00.000Z'), label: 'portable' });
  const dir = writeFreeze(input, manifest, out);
  assert.equal(fs.existsSync(path.join(dir, 'snapshot-manifest.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'verify-freeze.sh')), true);
  assert.equal(fs.existsSync(path.join(dir, 'source', 'operator-pack.json')), true);
});

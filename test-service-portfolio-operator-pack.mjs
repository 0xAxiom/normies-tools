import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildPack, validatePack, writePack, parseArgs } from './src/agent-tools/service-portfolio-operator-pack.mjs';

const packet = (tokenId, status, nextVerb) => ({ schema: 'normies.servicePortfolioReview.v1', tokenId, normieName: `Normie ${tokenId}`, status, nextVerb, generatedAt: '2026-12-10T15:00:00.000Z' });

test('parseArgs requires one input selector', () => {
  assert.throws(() => parseArgs([]), /choose --input DIR or --token ID/);
  assert.equal(parseArgs(['--input', 'evidence']).input, path.resolve('evidence'));
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.throws(() => parseArgs(['--input', 'a', '--token', '7593']), /either/);
});

test('buildPack ranks hard blockers before review and ready lanes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-operator-pack-'));
  const files = [];
  for (const [id, status, verb] of [['2', 'READY', 'record check'], ['1', 'BLOCK', 'inspect blocker'], ['3', 'REVIEW', 'assign owner']]) {
    const file = path.join(root, `token-${id}.json`);
    fs.writeFileSync(file, JSON.stringify(packet(id, status, verb)));
    files.push(file);
  }
  const pack = buildPack(files, { now: new Date('2026-12-10T16:00:00.000Z'), owner: 'builder' });
  assert.equal(pack.status, 'HOLD');
  assert.deepEqual(pack.actions.map(row => row.tokenId), ['1', '3', '2']);
  assert.deepEqual(pack.actions.map(row => row.priority), ['P0', 'P1', 'P2']);
  assert.equal(validatePack(pack).length, 0);
  const dir = writePack(pack, root);
  for (const name of ['operator-pack.json', 'operator-pack.md', 'operator-pack.csv', 'index.html', 'verify-operator-pack.sh']) assert.ok(fs.existsSync(path.join(dir, name)), name);
  const run = spawnSync('sh', ['verify-operator-pack.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validation rejects unsafe commands and missing hashes', () => {
  const pack = { schema: 'normies.servicePortfolioOperatorPack.v1', localOnly: true, boundary: 'Not authority', status: 'READY', actions: [{ tokenId: '1', priority: 'P0', sha256: 'x', action: 'cast send now' }], safeCommands: [] };
  assert.match(validatePack(pack).join('; '), /source hash|required|unsafe action/);
});

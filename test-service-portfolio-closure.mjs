import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { classifyChanges, buildClosure, validateClosure, writeClosure, parseArgs } from './src/agent-tools/service-portfolio-closure.mjs';

const source = (file, packet) => ({ file, packet, sha256: 'a'.repeat(64) });
const radar = (generatedAt, rows) => ({
  schema: 'normies.servicePortfolioRadar.v1', generatedAt, status: 'REVIEW', localOnly: true,
  rows, safeCommands: ['node src/agent-tools/service-portfolio-radar.mjs --help'],
  boundary: 'Offline local radar only. Not wallet, signer, spend, deployment, posting, or broadcast authority.',
});

test('parseArgs requires before and after radar packets', () => {
  assert.throws(() => parseArgs([]), /--before and --after/);
  const opts = parseArgs(['--before', 'a.json', '--after', 'b.json', '--out', 'out']);
  assert.equal(opts.before, path.resolve('a.json'));
  assert.equal(opts.after, path.resolve('b.json'));
});

test('classifyChanges finds new, resolved, persistent, and changed lanes', () => {
  const before = radar('2026-12-09T10:00:00.000Z', [
    { tokenId: '1', severity: 'BLOCK', issue: 'old blocker', nextVerb: 'inspect old' },
    { tokenId: '2', severity: 'REVIEW', issue: 'same', nextVerb: 'rerun verifier' },
    { tokenId: '3', severity: 'HIGH', issue: 'resolved', nextVerb: 'inspect' },
  ]);
  const after = radar('2026-12-09T11:00:00.000Z', [
    { tokenId: '1', severity: 'BLOCK', issue: 'old blocker', nextVerb: 'inspect old' },
    { tokenId: '2', severity: 'BLOCK', issue: 'same', nextVerb: 'rerun verifier' },
    { tokenId: '4', severity: 'INFO', issue: 'new lane', nextVerb: 'review' },
  ]);
  const changes = classifyChanges(before, after);
  assert.deepEqual(changes.map(row => row.kind), ['NEW', 'CHANGED', 'PERSISTENT', 'RESOLVED']);
  assert.equal(changes.find(row => row.tokenId === '2').from, 'REVIEW');
  assert.equal(changes.find(row => row.tokenId === '3').to, 'CLOSED');
});

test('buildClosure writes a validated portable closeout packet', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-portfolio-closure-'));
  const before = source('before.json', radar('2026-12-09T10:00:00.000Z', [{ tokenId: '1', severity: 'REVIEW', issue: 'check', nextVerb: 'inspect' }]));
  const after = source('after.json', radar('2026-12-09T11:00:00.000Z', [{ tokenId: '1', severity: 'INFO', issue: 'check', nextVerb: 'observe' }]));
  const packet = buildClosure({ before, after, now: new Date('2026-12-09T12:00:00.000Z'), owner: 'operator' });
  assert.equal(packet.schema, 'normies.servicePortfolioClosure.v1');
  assert.equal(packet.status, 'CLOSED');
  assert.equal(packet.summary.changed, 1);
  assert.deepEqual(validateClosure(packet), []);
  const dir = writeClosure(packet, root);
  for (const name of ['closure.json', 'closure.md', 'closure.csv', 'index.html', 'verify-closure.sh']) assert.ok(fs.existsSync(path.join(dir, name)), name);
  const run = spawnSync('sh', ['verify-closure.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('validation rejects unsafe closeout commands', () => {
  const packet = { schema: 'normies.servicePortfolioClosure.v1', localOnly: true, boundary: 'Not authority', sources: { before: { sha256: 'a'.repeat(64) }, after: { sha256: 'b'.repeat(64) } }, changes: [], safeCommands: ['cast send 0xabc'] };
  assert.match(validateClosure(packet).join('; '), /unsafe command/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectRelease, buildCandidate, validateCandidate, parseArgs } from './src/agent-tools/service-release-candidate.mjs';

function release(dir, status = 'READY') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'service-release.json'), JSON.stringify({ schema: 'normies.serviceReleaseRoom.v1', summary: { status }, lanes: [{ tokenId: '7593', status }] }, null, 2));
  fs.writeFileSync(path.join(dir, 'release-notes.md'), '# Release notes\n');
  fs.writeFileSync(path.join(dir, 'rollback-plan.md'), '# Rollback\n');
  fs.writeFileSync(path.join(dir, 'verify-release-room.sh'), '#!/bin/sh\nexit 0\n');
}

test('parseArgs requires a release selector', () => {
  assert.throws(() => parseArgs([]), /--release or --token/);
  assert.equal(parseArgs(['--release', 'bundle']).release, path.resolve('bundle'));
});

test('inspectRelease classifies missing and unsafe evidence', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-candidate-'));
  release(root);
  let report = inspectRelease(root);
  assert.equal(report.decision, 'READY');
  fs.unlinkSync(path.join(root, 'rollback-plan.md'));
  fs.writeFileSync(path.join(root, 'release-notes.md'), 'submit Bankr now\n');
  report = inspectRelease(root);
  assert.equal(report.decision, 'BLOCK');
  assert.ok(report.findings.some(x => x.kind === 'MISSING'));
  assert.ok(report.findings.some(x => x.kind === 'UNSAFE'));
});

test('buildCandidate writes a portable promotion packet and verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-candidate-build-'));
  const releaseDir = path.join(root, 'release');
  release(releaseDir);
  const out = path.join(root, 'out');
  const packet = buildCandidate({ release: releaseDir, out, now: new Date('2026-11-14T16:00:00.000Z') });
  assert.equal(packet.decision, 'READY');
  assert.deepEqual(validateCandidate(packet), []);
  const dir = path.join(out, 'release-candidate');
  for (const file of ['candidate.json', 'candidate.md', 'checklist.csv', 'index.html', 'verify-candidate.sh', 'safe-promote-commands.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-candidate.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

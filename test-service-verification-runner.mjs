import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildVerificationRun, parseArgs, validateVerificationRun } from './src/agent-tools/service-verification-runner.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-verification-'));
  const packet = path.join(root, 'token-7593');
  fs.mkdirSync(packet, { recursive: true });
  fs.writeFileSync(path.join(packet, 'verify-good.sh'), '#!/bin/sh\nset -eu\nprintf "PASS fixture\\n"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(packet, 'verify-bad.sh'), '#!/bin/sh\nprintf "FAIL fixture\\n"\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(packet, 'verify-boundary.sh'), '#!/bin/sh\n# local-only safety scan rejects --send and --live commands\nprintf "PASS boundary\\n"\n', { mode: 0o755 });
  return root;
}

test('parseArgs requires one packet root', () => {
  assert.throws(() => parseArgs([]), /--root/);
  assert.equal(parseArgs(['--root', 'data']).root, path.resolve('data'));
});

test('validateVerificationRun rejects unsafe runner commands', () => {
  const packet = { schema: 'normies.serviceVerificationRun.v1', results: [{ command: 'cast send now', status: 'BLOCKED' }] };
  assert.match(validateVerificationRun(packet).join(';'), /unsafe command/);
});

test('buildVerificationRun executes local verifier scripts and records outcomes', () => {
  const root = fixture();
  const result = buildVerificationRun({ root, out: path.join(root, 'out'), selector: 'fixture', timeoutMs: 2000, now: new Date('2026-11-15T16:43:00Z') });
  assert.equal(result.schema, 'normies.serviceVerificationRun.v1');
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.passed, 2);
  assert.equal(result.summary.failed, 1);
  assert.ok(result.results.some(x => x.status === 'PASS'));
  assert.ok(result.results.some(x => x.status === 'FAIL'));
  assert.equal(validateVerificationRun(result).length, 0);
});

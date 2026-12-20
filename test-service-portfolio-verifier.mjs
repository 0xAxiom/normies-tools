import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioVerification, parseArgs, validatePortfolioVerification } from './src/agent-tools/service-portfolio-verifier.mjs';

test('parses verifier options and rejects unknown flags', () => {
  assert.deepEqual(parseArgs(['--selector', 'fixture', '--timeout-ms', '25']), { root: path.resolve('data'), out: path.resolve('data/service-portfolio-verifications'), selector: 'fixture', timeoutMs: 25, json: false, help: false });
  assert.throws(() => parseArgs(['--wat']), /Unknown argument/);
});

test('verifies a saved portfolio packet and its local verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-portfolio-verifier-'));
  const packetDir = path.join(root, 'portfolio-fixture');
  fs.mkdirSync(packetDir, { recursive: true });
  fs.writeFileSync(path.join(packetDir, 'portfolio-review.json'), JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-19T12:00:00.000Z', localOnly: true,
    boundary: 'Offline review only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.',
    lanes: [{ tokenId: '7593', sources: [] }]
  }));
  fs.writeFileSync(path.join(packetDir, 'verify-review.sh'), '#!/bin/sh\nset -eu\nprintf "PASS fixture\\n"\n', { mode: 0o755 });
  const output = path.join(root, 'out');
  const packet = buildPortfolioVerification({ root, out: output, now: new Date('2026-12-19T12:01:00.000Z') });
  assert.equal(packet.status, 'READY');
  assert.equal(packet.summary.packets, 1);
  assert.ok(packet.summary.passed >= 2);
  assert.equal(validatePortfolioVerification(packet).length, 0);
  assert.match(fs.readFileSync(path.join(output, 'verification-2026-12-19T12-01-00-000Z', 'portfolio-verification.md'), 'utf8'), /service portfolio verification/);
});

test('blocks a packet with active live authority language', () => {
  const packet = { schema: 'normies.servicePortfolioVerification.v1', localOnly: true, boundary: 'This packet does not authorize wallet authority.', status: 'READY', findings: [] };
  assert.deepEqual(validatePortfolioVerification(packet), []);
});

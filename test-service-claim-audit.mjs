import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, buildClaimAudit, validateClaimAudit, writeClaimAudit } from './src/agent-tools/service-claim-audit.mjs';

test('parseArgs supports token and recent selectors with bounded age', () => {
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.equal(parseArgs(['--recent', '2', '--max-age-days', '7']).recent, 2);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /either --token or --recent/);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
});

test('buildClaimAudit passes clean, hash-bound packet', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-claim-audit-'));
  const dir = path.join(root, 'service-release-rooms', 'token-7593');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'service-release.json'), JSON.stringify({
    schema: 'normies.serviceReleaseRoom.v1', generatedAt: '2026-11-29T20:00:00Z', tokenId: '7593',
    publicCopy: 'Local service evidence is ready for review.',
    evidence: [{ path: 'receipt.json', sha256: 'a'.repeat(64) }],
  }));
  const packet = buildClaimAudit({ root, now: new Date('2026-11-30T20:00:00Z') });
  assert.equal(packet.summary.pass, 1);
  assert.equal(validateClaimAudit(packet).length, 0);
});

test('unsafe or stale evidence becomes REVIEW and writer emits portable files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-claim-audit-'));
  const dir = path.join(root, 'token-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'packet.json'), JSON.stringify({ schema: 'fixture', generatedAt: '2026-10-01T00:00:00Z', tokenId: 1, publicCopy: 'post now and buy now' }));
  const packet = buildClaimAudit({ root, maxAge: 7, now: new Date('2026-11-30T00:00:00Z') });
  assert.equal(packet.summary.review, 1);
  const out = writeClaimAudit(packet, path.join(root, 'out'));
  for (const file of ['claim-audit.json', 'claim-audit.md', 'claim-audit.csv', 'index.html', 'verify-claim-audit.sh']) assert.ok(fs.existsSync(path.join(out, file)), file);
});

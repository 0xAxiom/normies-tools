import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAcceptance, validateAcceptance, writeAcceptance } from './src/agent-tools/service-commitment-acceptance.mjs';

test('buildAcceptance routes blocked and missing evidence commitments to review', () => {
  const packet = buildAcceptance({
    handoff: {
      schema: 'normies.serviceCommitmentHandoff.v1',
      generatedAt: '2026-12-15T03:00:00.000Z',
      status: 'REVIEW',
      commitments: [
        { order: 1, id: '7593-risk', tokenId: '7593', owner: 'builder', action: 'REPAIR', priority: 'P0', title: 'Review risk', sourcePath: 'data/risk.json', sourceSha256: 'a'.repeat(64), acceptance: 'Read the receipt.' },
        { order: 2, id: '7593-support', tokenId: '7593', owner: 'operator', action: 'VERIFY', priority: 'P1', title: 'Check support', sourcePath: null, sourceSha256: null, acceptance: 'Read the receipt.' },
      ],
      safeBoundary: 'Offline handoff packet only. This packet does not authorize wallet activity.',
      localOnly: true,
    },
    now: new Date('2026-12-15T03:30:00.000Z'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentAcceptance.v1');
  assert.equal(packet.status, 'BLOCK');
  assert.equal(packet.summary.commitments, 2);
  assert.equal(packet.summary.missingEvidence, 1);
  assert.equal(packet.commitments[0].decision, 'REVIEW');
  assert.equal(packet.commitments[1].decision, 'BLOCK');
  assert.match(packet.safeBoundary, /does not authorize/i);
  assert.deepEqual(validateAcceptance(packet), []);
});

test('writeAcceptance emits portable artifacts and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-acceptance-'));
  const packet = buildAcceptance({
    handoff: { schema: 'normies.serviceCommitmentHandoff.v1', status: 'READY', commitments: [{ order: 1, id: '7593-check', tokenId: '7593', owner: 'builder', action: 'PREPARE', priority: 'P1', title: 'Prepare check', sourcePath: 'data/check.json', sourceSha256: 'b'.repeat(64), acceptance: 'Read it.' }], safeBoundary: 'This packet does not authorize live action.', localOnly: true },
    now: new Date('2026-12-15T03:30:00.000Z'),
  });
  const dir = writeAcceptance(packet, out);
  for (const file of ['commitment-acceptance.json', 'commitment-acceptance.md', 'commitment-acceptance.csv', 'index.html', 'verify-acceptance.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.match(fs.readFileSync(path.join(dir, 'commitment-acceptance.md'), 'utf8'), /Acceptance decision/);
});

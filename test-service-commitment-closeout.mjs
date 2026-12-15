import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCloseout, validateCloseout, writeCloseout } from './src/agent-tools/service-commitment-closeout.mjs';

test('buildCloseout closes accepted rows and preserves review and blocked rows', () => {
  const packet = buildCloseout({
    acceptance: {
      schema: 'normies.serviceCommitmentAcceptance.v1',
      generatedAt: '2026-12-15T03:00:00.000Z',
      status: 'BLOCK',
      localOnly: true,
      safeBoundary: 'Offline acceptance receipt only. This packet does not authorize wallet activity.',
      commitments: [
        { order: 1, id: '7593-ready', tokenId: '7593', owner: 'builder', decision: 'ACCEPT', evidencePresent: true, title: 'Ready lane', sourcePath: 'data/ready.json', sourceSha256: 'a'.repeat(64) },
        { order: 2, id: '7593-review', tokenId: '7593', owner: 'operator', decision: 'REVIEW', evidencePresent: true, title: 'Review lane', sourcePath: 'data/review.json', sourceSha256: 'b'.repeat(64) },
        { order: 3, id: '7593-block', tokenId: '7593', owner: 'owner', decision: 'BLOCK', evidencePresent: false, title: 'Blocked lane', sourcePath: null, sourceSha256: null },
      ],
    },
    now: new Date('2026-12-15T03:30:00.000Z'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentCloseout.v1');
  assert.equal(packet.status, 'BLOCK');
  assert.deepEqual(packet.summary, { commitments: 3, closed: 1, review: 1, blocked: 1, missingEvidence: 1 });
  assert.equal(packet.commitments[0].closeout, 'CLOSED');
  assert.equal(packet.commitments[1].closeout, 'OPEN_REVIEW');
  assert.equal(packet.commitments[2].closeout, 'BLOCKED');
  assert.deepEqual(validateCloseout(packet), []);
});

test('writeCloseout emits portable closeout artifacts and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-closeout-'));
  const packet = buildCloseout({
    acceptance: { schema: 'normies.serviceCommitmentAcceptance.v1', localOnly: true, safeBoundary: 'This packet does not authorize live action.', commitments: [{ id: '7593-close', tokenId: '7593', owner: 'builder', decision: 'ACCEPT', evidencePresent: true, title: 'Close lane', sourcePath: 'data/check.json', sourceSha256: 'c'.repeat(64) }] },
    now: new Date('2026-12-15T03:30:00.000Z'),
  });
  const dir = writeCloseout(packet, out);
  for (const file of ['commitment-closeout.json', 'commitment-closeout.md', 'commitment-closeout.csv', 'index.html', 'verify-closeout.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.match(fs.readFileSync(path.join(dir, 'commitment-closeout.md'), 'utf8'), /Closeout decision/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  parseArgs,
  buildCommitmentLane,
  validateCommitmentLedger,
  writeCommitmentLedger,
} from './src/agent-tools/service-commitment-ledger.mjs';

test('parseArgs requires one selector and validates cadence and horizon', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--horizon', '14d', '--cadence', 'weekly', '--owner', 'operator']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.horizon, '14d');
  assert.equal(opts.cadence, 'weekly');
  assert.equal(opts.owner, 'operator');
  assert.throws(() => parseArgs(['--token', '1', '--horizon', '0d']), /--horizon/);
  assert.throws(() => parseArgs(['--token', '1', '--cadence', 'hourly']), /--cadence/);
});

test('buildCommitmentLane turns evidence into owned, safe commitments', () => {
  const lane = buildCommitmentLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      files: [
        { kind: 'continuity', path: 'data/continuity/continuity-brief.json', sha256: 'a', body: '{}', json: { status: 'REVIEW', checkpoints: [{ id: 'c1', status: 'READY' }] } },
        { kind: 'support', path: 'data/support/support-desk.json', sha256: 'b', body: '{}', json: { tickets: [{ id: 't1', priority: 'P0' }] } },
        { kind: 'release', path: 'data/release/service-release.json', sha256: 'c', body: '{}', json: { gates: [{ id: 'g1' }] } },
      ],
    },
    horizon: '14d',
    cadence: 'weekly',
    owner: 'operator',
    now: new Date('2026-12-02T16:43:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.ok(lane.commitments.length >= 3);
  assert.ok(lane.commitments.every(c => c.owner === 'operator'));
  assert.ok(lane.commitments.every(c => !/--live|--send|--broadcast|private_key/i.test(c.command)));
  assert.ok(lane.newVerb.includes('assign'));
});

test('writeCommitmentLedger emits review files and a passing verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-commitments-'));
  const lane = buildCommitmentLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { files: [{ kind: 'continuity', path: 'data/continuity.json', sha256: 'a', body: '{}', json: { checkpoints: [{ id: 'c1' }] } }] },
    horizon: '14d', cadence: 'weekly', owner: 'operator', now: new Date('2026-12-02T16:43:00Z'),
  });
  const packet = { schema: 'normies.serviceCommitmentLedger.v1', generatedAt: '2026-12-02T16:43:00.000Z', selector: 'token-7593', horizon: '14d', cadence: 'weekly', owner: 'operator', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateCommitmentLedger(packet), []);
  const dir = writeCommitmentLedger(packet, tmp);
  for (const file of ['commitment-ledger.json', 'commitments.csv', 'operator-brief.md', 'recipient-update.md', 'safe-commitment-commands.sh', 'index.html', 'verify-commitment-ledger.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.equal(fs.statSync(path.join(dir, 'verify-commitment-ledger.sh')).mode & 0o111 ? true : false, true);
});

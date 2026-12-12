import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, buildFleet, validateFleet, writeFleet } from './src/agent-tools/service-commitment-fleet.mjs';

const ledger = (tokenId, priority = 'P0') => ({
  file: `/tmp/ledger-${tokenId}.json`,
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ status: 'READY', commitments: [{ id: `${tokenId}-continuity-check`, tokenId, priority, due: '2026-12-13', status: 'READY', title: 'Reconfirm checkpoint', owner: 'operator', command: `node src/agent-tools/service-continuity-brief.mjs --token ${tokenId}`, acceptance: 'Read back local receipt.' }] }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ status: 'READY', commitments: [{ id: `${tokenId}-continuity-check`, tokenId, priority, due: '2026-12-13', status: 'READY', title: 'Reconfirm checkpoint', owner: 'operator', command: `node src/agent-tools/service-continuity-brief.mjs --token ${tokenId}`, acceptance: 'Read back local receipt.' }] }] },
});

test('parseArgs validates fleet filters', () => {
  assert.deepEqual(parseArgs(['--limit', '3', '--priority', 'P1']), { root: path.resolve('data/service-commitment-ledgers'), out: path.resolve('data/service-commitment-fleets'), limit: 3, priority: 'P1', json: false, help: false });
  assert.throws(() => parseArgs(['--priority', 'P3']), /P0, P1, or P2/);
});

test('buildFleet merges, ranks, and filters commitments', () => {
  const packet = buildFleet({ ledgers: [ledger('7593', 'P1'), ledger('294', 'P0')], limit: 10, now: new Date('2026-12-12T16:43:00Z') });
  assert.equal(packet.schema, 'normies.serviceCommitmentFleet.v1');
  assert.equal(packet.summary.sourceLedgers, 2);
  assert.equal(packet.commitments[0].tokenId, '294');
  assert.deepEqual(validateFleet(packet), []);
});

test('writeFleet emits a self-verifying review bundle', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-fleet-'));
  const packet = buildFleet({ ledgers: [ledger('7593')], limit: 5, now: new Date('2026-12-12T16:43:00Z') });
  const dir = writeFleet(packet, tmp);
  for (const file of ['commitment-fleet.json', 'commitment-fleet.md', 'commitment-fleet.csv', 'index.html', 'verify-commitment-fleet.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

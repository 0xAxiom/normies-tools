import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBoard, validateBoard, writeBoard } from './src/agent-tools/service-commitment-board.mjs';

const ledger = (tokenId, due, owner = 'operator', status = 'READY') => ({
  file: `/tmp/ledger-${tokenId}.json`,
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status, commitments: [{ id: `${tokenId}-checkpoint`, tokenId, priority: due < '2026-12-13' ? 'P0' : 'P1', due, status, title: 'Review service checkpoint', owner, command: `node src/agent-tools/service-continuity-brief.mjs --token ${tokenId}`, acceptance: 'Read back the local receipt.' }] }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status, commitments: [{ id: `${tokenId}-checkpoint`, tokenId, priority: due < '2026-12-13' ? 'P0' : 'P1', due, status, title: 'Review service checkpoint', owner, command: `node src/agent-tools/service-continuity-brief.mjs --token ${tokenId}`, acceptance: 'Read back the local receipt.' }] }] },
});

test('buildBoard buckets commitments by due horizon and owner load', () => {
  const packet = buildBoard({
    ledgers: [ledger('7593', '2026-12-12', 'alice'), ledger('294', '2026-12-18', 'alice'), ledger('3837', '2027-01-20', 'bob')],
    now: new Date('2026-12-13T00:00:00Z'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentBoard.v1');
  assert.deepEqual(packet.summary.horizons, { overdue: 1, next7Days: 1, later: 1, undated: 0 });
  assert.deepEqual(packet.summary.ownerLoad, { alice: 2, bob: 1 });
  assert.equal(packet.rows[0].horizon, 'overdue');
  assert.deepEqual(validateBoard(packet), []);
});

test('writeBoard emits a portable, self-verifying board', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-board-'));
  const packet = buildBoard({ ledgers: [ledger('7593', '2026-12-12')], now: new Date('2026-12-13T00:00:00Z') });
  const dir = writeBoard(packet, tmp);
  for (const file of ['commitment-board.json', 'commitment-board.md', 'commitment-board.csv', 'index.html', 'verify-commitment-board.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

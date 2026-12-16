import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSla, validateSla, writeSla } from './src/agent-tools/service-commitment-sla.mjs';

const ledger = (tokenId, commitments) => ({
  file: `/tmp/ledger-${tokenId}.json`,
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status: 'OPEN', commitments }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status: 'OPEN', commitments }] },
});

const commitment = (id, due, status = 'OPEN', owner = 'operator') => ({
  id, tokenId: '7593', priority: 'P1', due, status, title: `Review ${id}`,
  owner, command: 'node src/agent-tools/service-continuity-brief.mjs --token 7593',
  acceptance: 'Read back the local receipt.',
});

test('buildSla classifies active commitments and excludes completed work from breach counts', () => {
  const packet = buildSla({
    ledgers: [ledger('7593', [
      commitment('late', '2026-12-12'),
      commitment('soon', '2026-12-18', 'IN_PROGRESS', 'alice'),
      commitment('done', '2026-12-10', 'CLOSED'),
      commitment('undated', null, 'OPEN', 'alice'),
    ])],
    now: new Date('2026-12-16T00:00:00Z'),
    horizon: 7,
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentSla.v1');
  assert.deepEqual(packet.summary, { commitments: 4, active: 3, overdue: 1, dueSoon: 1, undated: 1, complete: 1, owners: { alice: 2, operator: 1 } });
  assert.equal(packet.status, 'REVIEW');
  assert.deepEqual(validateSla(packet), []);
});

test('buildSla blocks unsafe action shapes instead of treating them as active work', () => {
  const packet = buildSla({ ledgers: [ledger('7593', [commitment('unsafe', '2026-12-18', 'OPEN', 'operator')])], now: new Date('2026-12-16T00:00:00Z') });
  packet.rows[0].command = 'cast send now';
  assert.match(validateSla(packet).join(';'), /unsafe row/);
});

test('writeSla emits portable views and a verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-sla-'));
  const packet = buildSla({ ledgers: [ledger('7593', [commitment('soon', '2026-12-18')])], now: new Date('2026-12-16T00:00:00Z') });
  const dir = writeSla(packet, tmp);
  for (const file of ['commitment-sla.json', 'commitment-sla.md', 'commitment-sla.csv', 'index.html', 'verify-commitment-sla.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

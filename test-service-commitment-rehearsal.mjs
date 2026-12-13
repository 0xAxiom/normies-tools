import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRehearsal, validateRehearsal, writeRehearsal } from './src/agent-tools/service-commitment-rehearsal.mjs';

const ledger = (tokenId, status = 'READY') => ({
  file: `/tmp/ledger-${tokenId}.json`,
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, normieName: `Normie ${tokenId}`, status, commitments: [
    { id: `${tokenId}-verify`, tokenId, priority: 'P0', due: '2026-12-12', status, title: 'Verify service receipt', owner: 'alice', command: `node src/agent-tools/service-verification-pack.mjs --token ${tokenId}`, acceptance: 'Read the verifier result.' },
    { id: `${tokenId}-handoff`, tokenId, priority: 'P1', due: '2026-12-20', status: 'REVIEW', title: 'Prepare operator handoff', owner: 'bob', command: `node src/agent-tools/service-operator-handoff.mjs --token ${tokenId}`, acceptance: 'Confirm the handoff packet is complete.' },
  ] }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, normieName: `Normie ${tokenId}`, status, commitments: [
    { id: `${tokenId}-verify`, tokenId, priority: 'P0', due: '2026-12-12', status, title: 'Verify service receipt', owner: 'alice', command: `node src/agent-tools/service-verification-pack.mjs --token ${tokenId}`, acceptance: 'Read the verifier result.' },
    { id: `${tokenId}-handoff`, tokenId, priority: 'P1', due: '2026-12-20', status: 'REVIEW', title: 'Prepare operator handoff', owner: 'bob', command: `node src/agent-tools/service-operator-handoff.mjs --token ${tokenId}`, acceptance: 'Confirm the handoff packet is complete.' },
  ] }] },
});

test('buildRehearsal orders safe phases and derives owner/status summary', () => {
  const packet = buildRehearsal({ ledgers: [ledger('7593')], now: new Date('2026-12-13T00:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceCommitmentRehearsal.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.commitments, 2);
  assert.deepEqual(packet.summary.byOwner, { alice: 1, bob: 1 });
  assert.deepEqual(packet.rows[0].phases.map(p => p.id), ['orient', 'inspect', 'verify', 'handoff']);
  assert.equal(packet.rows[0].horizon, 'overdue');
  assert.deepEqual(validateRehearsal(packet), []);
});

test('buildRehearsal rejects unsafe commands instead of rehearsing them', () => {
  const unsafe = ledger('294');
  unsafe.packet.lanes[0].commitments[0].command = 'cast send --broadcast';
  assert.throws(() => buildRehearsal({ ledgers: [unsafe] }), /unsafe/i);
});

test('writeRehearsal emits portable views and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-rehearsal-'));
  const dir = writeRehearsal(buildRehearsal({ ledgers: [ledger('7593')] }), tmp);
  for (const file of ['commitment-rehearsal.json', 'commitment-rehearsal.md', 'commitment-rehearsal.csv', 'index.html', 'verify-rehearsal.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

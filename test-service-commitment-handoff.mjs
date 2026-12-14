import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildHandoff, validateHandoff, writeHandoff } from './src/agent-tools/service-commitment-handoff.mjs';

function ledger(status = 'READY', command = 'node src/agent-tools/service-verification-pack.mjs --token 7593') {
  const packet = { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId: '7593', normieName: 'Mine', status, owner: 'operator', commitments: [
    { id: 'verify', tokenId: '7593', priority: 'P0', due: '2026-12-12', status, title: 'Verify service receipt', owner: 'operator', command, proof: 'Read the verifier result.' },
    { id: 'handoff', tokenId: '7593', priority: 'P1', due: '2026-12-20', status: 'READY', title: 'Prepare operator handoff', owner: 'operator', command: 'node src/agent-tools/service-operator-handoff.mjs --token 7593', acceptance: 'Confirm the packet.' },
  ] }] };
  return { file: '/tmp/token-7593/commitment-ledger.json', raw: JSON.stringify(packet), packet };
}

test('buildHandoff creates an ordered evidence-bound recipient queue', () => {
  const packet = buildHandoff({ ledgers: [ledger()], now: new Date('2026-12-13T00:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceCommitmentHandoff.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.commitments, 2);
  assert.equal(packet.commitments[0].id, 'verify');
  assert.match(packet.newVerb, /hand off/i);
  assert.deepEqual(validateHandoff(packet), []);
});

test('buildHandoff rejects live authority command shapes', () => {
  assert.throws(() => buildHandoff({ ledgers: [ledger('READY', 'cast send --broadcast')], now: new Date('2026-12-13T00:00:00Z') }), /unsafe/i);
});

test('writeHandoff emits portable files and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-handoff-'));
  const dir = writeHandoff(buildHandoff({ ledgers: [ledger()], now: new Date('2026-12-13T00:00:00Z') }), tmp);
  for (const file of ['commitment-handoff.json', 'commitment-handoff.md', 'commitment-handoff.csv', 'index.html', 'verify-handoff.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

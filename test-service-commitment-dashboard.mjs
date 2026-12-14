import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDashboard, validateDashboard, writeDashboard } from './src/agent-tools/service-commitment-dashboard.mjs';

const ledger = (status = 'REVIEW', command = 'node src/agent-tools/service-verification-pack.mjs --token 7593') => ({
  file: '/tmp/token-7593/commitment-ledger.json',
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId: '7593', normieName: 'Normie #7593', status, commitments: [
    { id: 'verify', tokenId: '7593', priority: 'P0', due: '2026-12-12', status, title: 'Verify service receipt', owner: 'alice', command, acceptance: 'Read the verifier result.' },
    { id: 'handoff', tokenId: '7593', priority: 'P1', due: '2026-12-20', status: 'REVIEW', title: 'Prepare operator handoff', owner: 'bob', command: 'node src/agent-tools/service-operator-handoff.mjs --token 7593', acceptance: 'Confirm the packet.' },
  ] }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId: '7593', normieName: 'Normie #7593', status, commitments: [
    { id: 'verify', tokenId: '7593', priority: 'P0', due: '2026-12-12', status, title: 'Verify service receipt', owner: 'alice', command, acceptance: 'Read the verifier result.' },
    { id: 'handoff', tokenId: '7593', priority: 'P1', due: '2026-12-20', status: 'REVIEW', title: 'Prepare operator handoff', owner: 'bob', command: 'node src/agent-tools/service-operator-handoff.mjs --token 7593', acceptance: 'Confirm the packet.' },
  ] }] },
});

const rehearsal = { schema: 'normies.serviceCommitmentRehearsal.v1', status: 'REVIEW', summary: { commitments: 2, overdue: 1, next7Days: 1, later: 0, undated: 0 }, rows: [{ id: 'verify', tokenId: '7593', horizon: 'overdue', status: 'REVIEW', phases: [{ id: 'orient' }, { id: 'inspect' }, { id: 'verify' }, { id: 'handoff' }] }] };

test('buildDashboard composes ranked action lanes and preserves local boundary', () => {
  const packet = buildDashboard({ ledgers: [ledger()], rehearsal, now: new Date('2026-12-13T00:00:00Z') });
  assert.equal(packet.schema, 'normies.serviceCommitmentDashboard.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.commitments, 2);
  assert.equal(packet.summary.overdue, 1);
  assert.equal(packet.actions[0].id, 'verify');
  assert.match(packet.newVerb, /open one ranked dashboard/i);
  assert.deepEqual(validateDashboard(packet), []);
});

test('buildDashboard blocks unsafe command shapes before writing a dashboard', () => {
  assert.throws(() => buildDashboard({ ledgers: [ledger('READY', 'cast send --broadcast')], now: new Date('2026-12-13T00:00:00Z') }), /unsafe/i);
});

test('writeDashboard emits portable review files and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-dashboard-'));
  const dir = writeDashboard(buildDashboard({ ledgers: [ledger()], rehearsal, now: new Date('2026-12-13T00:00:00Z') }), tmp);
  for (const file of ['commitment-dashboard.json', 'commitment-dashboard.md', 'commitment-dashboard.csv', 'index.html', 'verify-dashboard.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

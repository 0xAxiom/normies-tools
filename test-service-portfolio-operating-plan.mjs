import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildOperatingPlan, validateOperatingPlan, writeOperatingPlan } from './src/agent-tools/service-portfolio-operating-plan.mjs';

function writePacket(root, dir, file, packet) {
  const full = path.join(root, dir);
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(path.join(full, file), JSON.stringify(packet, null, 2) + '\n');
}

test('buildOperatingPlan routes holds, open lanes, overdue work, and owner overload', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-operating-plan-'));
  writePacket(root, 'service-portfolio-checkpoints/checkpoint-1', 'portfolio-checkpoint.json', {
    schema: 'normies.servicePortfolioCheckpoint.v1', generatedAt: '2026-12-19T15:00:00Z', status: 'HOLD',
    summary: { lanes: 2, hold: 1, open: 1, closed: 0, ownerReview: 1 },
    lanes: [
      { tokenId: '7593', status: 'BLOCK', state: 'HOLD', route: 'owner-review', reason: 'blocked evidence', nextVerb: 'inspect evidence', alerts: 1, evidenceCount: 2 },
      { tokenId: '294', status: 'REVIEW', state: 'OPEN', route: 'operator-review', reason: 'review evidence', nextVerb: 'rerun verifier', alerts: 0, evidenceCount: 3 },
    ], source: { dashboard: { file: 'dashboard.json', sha256: 'a'.repeat(64) } }, localOnly: true,
    boundary: 'Offline portfolio checkpoint only. No wallet, signer, facilitator, custody, spend, deployment, posting, or broadcast authority.'
  });
  writePacket(root, 'service-commitment-capacities/capacity-1', 'commitment-capacity.json', {
    schema: 'normies.serviceCommitmentCapacity.v1', generatedAt: '2026-12-19T14:00:00Z', status: 'HOLD',
    summary: { commitments: 2, overdue: 1, dueSoon: 1, later: 0, overloadedOwners: 1 },
    owners: [{ owner: 'operator', status: 'OVERLOAD', active: 2, overdue: 1 }],
    queue: [{ id: 'c1', owner: 'operator', title: 'Repair evidence', bucket: 'overdue', priority: 'P0', dueAt: '2026-12-18T00:00:00Z', tokenId: '7593' }],
    boundary: 'Offline commitment capacity forecast only. This packet does not authorize live action.', localOnly: true
  });

  const plan = buildOperatingPlan({ root, now: new Date('2026-12-19T16:00:00Z') });
  assert.equal(plan.schema, 'normies.servicePortfolioOperatingPlan.v1');
  assert.equal(plan.status, 'HOLD');
  assert.equal(plan.summary.holds, 1);
  assert.equal(plan.summary.overdue, 1);
  assert.equal(plan.summary.overloadedOwners, 1);
  assert.equal(plan.routes[0].tokenId, '7593');
  assert.equal(plan.routes[0].priority, 'P0');
  assert.ok(plan.phases.some(phase => phase.id === 'verify'));
  assert.deepEqual(validateOperatingPlan(plan), []);
});

test('validateOperatingPlan rejects unsafe commands and authority claims', () => {
  const packet = {
    schema: 'normies.servicePortfolioOperatingPlan.v1', status: 'READY', localOnly: true,
    boundary: 'This authorizes live action.', source: { checkpoint: { sha256: 'a'.repeat(64) } },
    summary: { routes: 1, holds: 0, overdue: 0, overloadedOwners: 0 }, routes: [{ tokenId: '1', priority: 'P1', action: 'cast send now', source: 'x' }], phases: [], safeCommands: ['--live']
  };
  assert.ok(validateOperatingPlan(packet).some(error => /boundary|unsafe/.test(error)));
});

test('writeOperatingPlan emits portable views and a verifier', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-operating-plan-write-'));
  const plan = { schema: 'normies.servicePortfolioOperatingPlan.v1', generatedAt: '2026-12-19T16:00:00.000Z', status: 'READY', owner: 'operator', localOnly: true,
    boundary: 'Offline operating plan only. This packet does not authorize wallet, signer, spend, deployment, posting, or broadcast authority.',
    source: { checkpoint: { sha256: 'a'.repeat(64), file: 'checkpoint.json' } }, summary: { routes: 1, holds: 0, overdue: 0, overloadedOwners: 0 },
    routes: [{ tokenId: '1', priority: 'P1', state: 'OPEN', action: 'inspect evidence', owner: 'operator', source: 'checkpoint.json' }],
    phases: [{ id: 'orient', title: 'Orient', actions: ['read the packet'] }], safeCommands: ['node src/agent-tools/service-portfolio-operating-plan.mjs --help'] };
  const dir = writeOperatingPlan(plan, root);
  for (const file of ['operating-plan.json', 'operating-plan.md', 'operating-plan.csv', 'index.html', 'verify-operating-plan.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  const run = spawnSync('sh', ['verify-operating-plan.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

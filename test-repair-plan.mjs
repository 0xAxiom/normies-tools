import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRepairPlan, classifyRepairPlan, scanRepairFindings } from './src/agent-tools/repair-plan.mjs';

test('scanRepairFindings flags unsafe action wording but ignores boundary lines', () => {
  assert.equal(scanRepairFindings('Do not use --live. Never send funds.').length, 0);
  const findings = scanRepairFindings('Use the private key, then --live to send funds and tweet now. TODO owner answer.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 4);
  assert.equal(findings.some(f => f.id === 'placeholder' && f.severity === 'warn'), true);
});

test('classifyRepairPlan returns BLOCK, REVIEW, or READY', () => {
  assert.equal(classifyRepairPlan({ blocks: 1, warnings: 0, missing: 0, stale: 0 }).status, 'BLOCK');
  assert.equal(classifyRepairPlan({ blocks: 0, warnings: 0, missing: 1, stale: 0 }).status, 'REVIEW');
  assert.equal(classifyRepairPlan({ blocks: 0, warnings: 0, missing: 0, stale: 0 }).status, 'READY');
});

test('buildRepairPlan writes repair queue outputs with missing and unsafe packet repairs', () => {
  const now = '2026-09-21T19:00:00.000Z';
  const files = new Map([
    ['data/agent-briefs/2026-09-21-token-7593-handoff/brief.md', 'Brief evidence for 7593.'],
    ['data/handoff-sites/2026-09-21-token-7593-handoff/index.html', '<h1>Handoff</h1>'],
    ['data/owner-binders/2026-09-21-token-7593-handoff/binder.md', 'Owner binder evidence.'],
    ['data/owner-intakes/2026-09-21-token-7593-handoff/intake.md', 'Owner intake TODO answer.'],
    ['data/handoff-audits/2026-09-21-token-7593-handoff/audit.md', 'Recipient audit.'],
    ['data/evidence-lockers/2026-09-21-token-7593-handoff/evidence-locker.md', 'Evidence locker.'],
    ['data/handoff-red-teams/2026-09-21-token-7593-handoff/red-team.md', 'Stress test says use the private key and tweet now.'],
    ['data/handoff-contracts/2026-09-21-token-7593-handoff/handoff-contract.md', 'Handoff contract evidence.'],
  ]);
  const writes = new Map();
  const plan = buildRepairPlan({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    goal: 'handoff',
    selector: 'token-7593',
    outDir: '/tmp/repair-plans',
    now,
    listFiles: () => [...files.keys()],
    readFile: (file) => files.get(file) || '',
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(plan.status, 'BLOCK');
  assert.equal(plan.agents[0].counts.missing, 1);
  assert.equal(plan.agents[0].counts.blocks, 2);
  assert.ok(plan.agents[0].repairs.some(r => r.kind === 'acceptance-lab' && r.issue === 'missing packet'));
  assert.ok(plan.agents[0].repairs.some(r => r.priority === 'P0' && r.issue.includes('secret-material')));
  assert.ok(writes.get(plan.outputs.markdown).includes('Normies repair plan'));
  assert.ok(writes.get(plan.outputs.csv).includes('"tokenId","name","status"'));
  assert.ok(writes.get(plan.outputs.script).includes('node src/agent-tools/acceptance-lab.mjs --token 7593'));
  assert.ok(writes.get(plan.outputs.html).includes('Normies repair plan'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAcceptanceLab, scanAcceptanceRisks, classifyAcceptance } from './src/agent-tools/acceptance-lab.mjs';

test('scanAcceptanceRisks flags hard hazards and warnings but ignores boundary refusals', () => {
  const safeBoundary = scanAcceptanceRisks('Forbidden actions include --live and send funds. Do not post now.');
  assert.equal(safeBoundary.length, 0);

  const findings = scanAcceptanceRisks('Use the private key, then --live to send funds and tweet now. TODO owner approval.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 4);
  assert.equal(findings.some(f => f.id === 'placeholder' && f.severity === 'warn'), true);
});

test('classifyAcceptance returns REFUSE, REVIEW, or ACCEPT', () => {
  assert.equal(classifyAcceptance({ blocks: 1, warnings: 0, missingPackets: 0, stalePackets: 0, evidenceFiles: 1 }).status, 'REFUSE');
  assert.equal(classifyAcceptance({ blocks: 0, warnings: 1, missingPackets: 0, stalePackets: 0, evidenceFiles: 1 }).status, 'REVIEW');
  assert.equal(classifyAcceptance({ blocks: 0, warnings: 0, missingPackets: 0, stalePackets: 0, evidenceFiles: 1 }).status, 'ACCEPT');
});

test('buildAcceptanceLab writes recipient decision room outputs', () => {
  const now = '2026-09-21T19:00:00.000Z';
  const files = new Map([
    ['data/agent-briefs/2026-09-21-token-7593-handoff/brief.md', 'Normie 7593 brief with evidence.'],
    ['data/handoff-sites/2026-09-21-token-7593-handoff/index.html', '<h1>Normie 7593 site</h1>'],
    ['data/owner-binders/2026-09-21-token-7593-handoff/binder.md', 'Owner binder evidence.'],
    ['data/owner-intakes/2026-09-21-token-7593-handoff/intake.md', 'Owner intake.'],
    ['data/handoff-audits/2026-09-21-token-7593-handoff/audit.md', 'Recipient audit.'],
    ['data/evidence-lockers/2026-09-21-token-7593-handoff/evidence-locker.md', 'Evidence locker.'],
    ['data/handoff-red-teams/2026-09-21-token-7593-handoff/red-team.md', 'Red team.'],
    ['data/handoff-contracts/2026-09-21-token-7593-handoff/handoff-contract.md', 'Handoff contract.'],
  ]);
  const writes = new Map();
  const lab = buildAcceptanceLab({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    goal: 'handoff',
    selector: 'token-7593',
    outDir: '/tmp/acceptance-labs',
    now,
    listFiles: () => [...files.keys()],
    readFile: (file) => files.get(file) || '',
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(lab.status, 'ACCEPT');
  assert.equal(lab.agents[0].status, 'ACCEPT');
  assert.equal(lab.agents[0].manifest.some(m => m.kind === 'handoff-contract' && m.present), true);
  assert.ok(lab.agents[0].recipientQuestions.some(q => q.includes('first action')));
  assert.ok(lab.agents[0].safeCommands.includes('node src/agent-tools/acceptance-lab.mjs --token 7593'));
  assert.ok(writes.get(lab.outputs.json).includes('"tool": "acceptance-lab.mjs"'));
  assert.ok(writes.get(lab.outputs.markdown).includes('Normies recipient acceptance lab'));
  assert.ok(writes.get(lab.outputs.html).includes('Normies recipient acceptance lab'));
  assert.ok(writes.get(lab.outputs.csv).includes('"tokenId","name","status","test"'));
});

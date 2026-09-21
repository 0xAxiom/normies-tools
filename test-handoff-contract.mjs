import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHandoffContract, scanHandoffRisks, classifyContract } from './src/agent-tools/handoff-contract.mjs';

test('scanHandoffRisks flags live, secret, funding, and public-post hazards', () => {
  const findings = scanHandoffRisks('Use the private key, then --live to send funds and tweet now.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 4);
  assert.deepEqual(findings.map(f => f.id), ['secret-material', 'live-execution', 'fund-movement', 'public-post']);
});

test('classifyContract blocks hard risks and reviews missing artifacts', () => {
  assert.equal(classifyContract({ blocks: 1, warnings: 0, missingRequired: 0, staleArtifacts: 0 }).status, 'BLOCK');
  assert.equal(classifyContract({ blocks: 0, warnings: 0, missingRequired: 1, staleArtifacts: 0 }).status, 'REVIEW');
  assert.equal(classifyContract({ blocks: 0, warnings: 0, missingRequired: 0, staleArtifacts: 0 }).status, 'READY');
});

test('buildHandoffContract creates acceptance tests, questions, and output files', () => {
  const now = '2026-09-20T19:00:00.000Z';
  const files = new Map([
    ['data/agent-briefs/token-7593/brief.md', 'Normie 7593 brief. Evidence ok.'],
    ['data/handoff-sites/token-7593/index.html', '<h1>Normie 7593 handoff site</h1>'],
    ['data/owner-binders/2026-09-20-token-7593-handoff/binder.md', 'Owner binder with TODO operator context.'],
    ['data/handoff-audits/2026-09-20-token-7593-handoff/audit.md', 'Recipient audit.'],
    ['data/evidence-lockers/2026-09-20-token-7593-handoff/evidence-locker.md', 'Evidence locker.'],
    ['data/handoff-red-teams/2026-09-20-token-7593-handoff/red-team.md', 'Red team.'],
  ]);
  const writes = new Map();
  const contract = buildHandoffContract({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    goal: 'handoff',
    selector: 'token-7593',
    outDir: '/tmp/contracts',
    now,
    listFiles: () => [...files.keys()],
    readFile: (file) => files.get(file) || '',
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(contract.status, 'REVIEW');
  assert.equal(contract.agents[0].missingRequired.includes('owner-intake'), true);
  assert.equal(contract.agents[0].findings.some(f => f.id === 'placeholder'), true);
  assert.ok(contract.agents[0].acceptanceTests.some(t => t.includes('forbidden live verbs')));
  assert.ok(contract.agents[0].safeCommands.some(c => c.includes('owner-intake.mjs --token 7593')));
  assert.ok(contract.outputs.markdown.endsWith('handoff-contract.md'));
  assert.ok(writes.get(contract.outputs.json).includes('"tool": "handoff-contract.mjs"'));
  assert.ok(writes.get(contract.outputs.markdown).includes('Normies handoff contract'));
  assert.ok(writes.get(contract.outputs.html).includes('Normies handoff contract'));
  assert.ok(writes.get(contract.outputs.csv).includes('tokenId,name,status,test'));
});

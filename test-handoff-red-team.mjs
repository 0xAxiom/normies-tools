import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRedTeamPacket, scanTextRisk, classifyReadiness } from './src/agent-tools/handoff-red-team.mjs';

test('scanTextRisk flags live execution, secret, and public-post hazards', () => {
  const findings = scanTextRisk('Paste your private key, then use --live to tweet now.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 3);
  assert.deepEqual(findings.map(f => f.id), ['secret-material', 'live-execution', 'public-post']);
});

test('classifyReadiness blocks on hard findings and missing evidence', () => {
  assert.equal(classifyReadiness({ blockFindings: 1, warnFindings: 0, missingEvidence: 0, staleArtifacts: 0 }).status, 'BLOCK');
  assert.equal(classifyReadiness({ blockFindings: 0, warnFindings: 0, missingEvidence: 2, staleArtifacts: 0 }).status, 'REVIEW');
  assert.equal(classifyReadiness({ blockFindings: 0, warnFindings: 0, missingEvidence: 0, staleArtifacts: 0 }).status, 'READY');
});

test('buildRedTeamPacket creates objections, repair commands, and output files', () => {
  const now = '2026-09-20T15:00:00.000Z';
  const files = new Map([
    ['data/proof-packs/token-7593/proof.md', 'Normie 7593 proof pack. Evidence ok.'],
    ['data/handoff-sites/token-7593/index.html', '<h1>Normie 7593 handoff</h1><p>TODO owner context</p>'],
    ['data/agent-briefs/token-7593/brief.md', 'Safe brief with no action verbs.'],
  ]);
  const writes = new Map();
  const packet = buildRedTeamPacket({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', operator: '0xabc' }],
    goal: 'handoff',
    selector: 'token-7593',
    outDir: '/tmp/red-team',
    now,
    listFiles: () => [...files.keys()],
    readFile: (file) => files.get(file) || '',
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.agents[0].missingEvidence.includes('owner-binder'), true);
  assert.equal(packet.agents[0].findings.some(f => f.id === 'placeholder'), true);
  assert.ok(packet.agents[0].objections.length >= 5);
  assert.ok(packet.agents[0].repairCommands.some(cmd => cmd.includes('owner-binder.mjs --token 7593')));
  assert.ok(packet.outputs.markdown.endsWith('red-team.md'));
  assert.ok(writes.get(packet.outputs.json).includes('"status": "REVIEW"'));
  assert.ok(writes.get(packet.outputs.markdown).includes('Recipient red-team'));
  assert.ok(writes.get(packet.outputs.html).includes('Normies handoff red-team'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { splitResponseLines, classifyLine, buildResponseRouter } from './src/agent-tools/handoff-response-router.mjs';

test('splitResponseLines normalizes bullets and drops heading', () => {
  const lines = splitResponseLines('Recipient review notes\n\n- ACCEPT: clear\n* QUESTION: who approves?\n');
  assert.deepEqual(lines, ['ACCEPT: clear', 'QUESTION: who approves?']);
});

test('classifyLine prioritizes hard boundaries over evidence and acceptance', () => {
  assert.equal(classifyLine('REFUSE: do not ask me to sign').id, 'refusal');
  assert.equal(classifyLine('Need evidence hash for the proof pack').id, 'evidence-request');
  assert.equal(classifyLine('Who owns public copy approval?').id, 'owner-question');
  assert.equal(classifyLine('ACCEPT: this packet is ready').id, 'acceptance');
});

test('buildResponseRouter writes queue artifacts and safe repair commands', () => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'normies-handoff-response-router-'));
  const packet = buildResponseRouter({
    agents: [{ tokenId: '7593', name: 'Test Normie', type: 'Human', agentId: '32811', operator: '0xabc', tagline: 'test' }],
    selector: 'token-7593',
    recipient: 'agent',
    goal: 'handoff',
    outDir,
    now: new Date('2026-09-24T23:00:00Z'),
    responseText: 'ACCEPT: identity packet is clear.\nQUESTION: who approves final public copy?\nNEED EVIDENCE: include proof hash.\nREFUSE: do not ask me to sign anything.',
  });

  assert.equal(packet.summary.agentCount, 1);
  assert.equal(packet.summary.blocked, 1);
  assert.equal(packet.rooms[0].status, 'BLOCK');
  assert.equal(packet.rooms[0].queue.length, 4);
  assert.ok(packet.rooms[0].commands.some(c => c.includes('handoff-red-team.mjs --token 7593')));
  assert.ok(statSync(packet.outputs.html).isFile());
  assert.match(readFileSync(packet.outputs.markdown, 'utf8'), /Response queue/);
  assert.match(readFileSync(packet.outputs.csv, 'utf8'), /EVIDENCE REQUEST/);
});

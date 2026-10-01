import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildActionQueue, buildTasksForAgent, findResponseRows, parseArgs } from './src/agent-tools/recipient-action-queue.mjs';

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

test('parseArgs requires exactly one selector and validates filters', () => {
  assert.deepEqual(parseArgs(['--token', '7593', '--goal', 'handoff', '--recipient', 'builder', '--status', 'review']).token, '7593');
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--token', '1', '--status', 'maybe']), /--status must be one/);
});

test('findResponseRows filters response packets by token, goal, recipient, and status', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-action-responses-'));
  const responseDir = path.join(tmp, 'responses');
  writeJson(path.join(responseDir, 'a', 'response.json'), {
    kind: 'recipient-response-pack', generatedAt: '2026-09-30T10:00:00.000Z', goal: 'handoff', recipient: 'builder',
    rows: [{ agent: { tokenId: '7593', name: 'Mine' }, decision: 'REVIEW', ownerQuestions: [] }],
  });
  writeJson(path.join(responseDir, 'b', 'response.json'), {
    kind: 'recipient-response-pack', generatedAt: '2026-09-30T11:00:00.000Z', goal: 'service', recipient: 'builder',
    rows: [{ agent: { tokenId: '7593', name: 'Mine' }, decision: 'ACCEPT', ownerQuestions: [] }],
  });

  const handoff = findResponseRows({ tokenId: '7593', goal: 'handoff', recipient: 'builder', status: 'review', responseDir });
  assert.equal(handoff.length, 1);
  assert.equal(handoff[0].row.decision, 'REVIEW');
  assert.match(handoff[0].sourcePath, /response\.json$/);

  const service = findResponseRows({ tokenId: '7593', goal: 'service', recipient: 'builder', status: 'accept', responseDir });
  assert.equal(service.length, 1);
  assert.equal(service[0].row.decision, 'ACCEPT');
});

test('buildTasksForAgent converts missing, review, refuse, and accept into safe actions', () => {
  const agent = { tokenId: '7593', name: 'Mine' };
  const missing = buildTasksForAgent({ agent, responseRows: [], goal: 'handoff', recipient: 'builder' });
  assert.equal(missing[0].decision, 'NO_RESPONSE');
  assert.match(missing[0].safeCommand, /recipient-response-pack\.mjs --token 7593 --goal handoff --recipient builder/);

  const review = buildTasksForAgent({ agent, responseRows: [{ generatedAt: 'now', sourcePath: '/tmp/response.json', packet: { goal: 'handoff', recipient: 'builder' }, row: { decision: 'REVIEW', ownerQuestions: [{ safeCommand: 'node src/agent-tools/handoff-briefcase.mjs --token 7593' }, { safeCommand: 'cast send 0xabc' }], artifacts: [{ kind: 'briefcase', findings: [{ severity: 'review', id: 'missing-proof' }] }] } }] });
  assert.equal(review[0].priority, 'P0');
  assert.equal(review.some(t => /cast send/.test(t.safeCommand)), false);
  assert.match(review[0].safeCommand, /handoff-briefcase/);

  const accept = buildTasksForAgent({ agent, responseRows: [{ generatedAt: 'now', sourcePath: '/tmp/ok.json', packet: { goal: 'handoff', recipient: 'builder' }, row: { decision: 'ACCEPT', ownerQuestions: [], artifacts: [] } }] });
  assert.equal(accept[0].priority, 'P1');
  assert.equal(accept[0].verb, 'freeze accepted evidence');
});

test('buildActionQueue writes markdown json csv html and executable command script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-action-queue-'));
  const responseDir = path.join(tmp, 'responses');
  writeJson(path.join(responseDir, '2026-token-7593', 'response.json'), {
    kind: 'recipient-response-pack', generatedAt: '2026-09-30T12:00:00.000Z', goal: 'handoff', recipient: 'builder',
    rows: [{ agent: { tokenId: '7593', name: 'Mine' }, decision: 'REFUSE', ownerQuestions: [{ safeCommand: 'node src/agent-tools/handoff-contract.mjs --token 7593' }], artifacts: [{ kind: 'contract', findings: [{ severity: 'block', id: 'live-execution' }] }] }],
  });
  const packet = buildActionQueue({
    agents: [{ tokenId: '7593', name: 'Mine' }], selector: 'token-7593', goal: 'handoff', recipient: 'builder', outDir: path.join(tmp, 'out'), responseDir, now: new Date('2026-09-30T19:00:00.000Z'),
  });
  assert.equal(packet.summary.tasks, 2);
  assert.equal(packet.summary.p0, 1);
  assert.equal(fs.existsSync(packet.outputs.markdown), true);
  assert.equal(fs.existsSync(packet.outputs.json), true);
  assert.equal(fs.existsSync(packet.outputs.csv), true);
  assert.equal(fs.existsSync(packet.outputs.html), true);
  assert.equal((fs.statSync(packet.outputs.commands).mode & 0o111) !== 0, true);
  assert.match(fs.readFileSync(packet.outputs.markdown, 'utf8'), /Normies recipient action queue/);
  assert.match(fs.readFileSync(packet.outputs.commands, 'utf8'), /handoff-contract\.mjs --token 7593/);
});

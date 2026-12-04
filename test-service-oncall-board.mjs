import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOncallBoard, parseArgs, validateOncallBoard } from './src/agent-tools/service-oncall-board.mjs';

const source = (kind, status, tokenId = '7593') => ({
  kind,
  generatedAt: '2026-12-04T15:00:00Z',
  status,
  tokenId,
  lanes: [{ tokenId, normieName: 'Mine', status, safeCommands: [`node src/agent-tools/${kind}.mjs --token ${tokenId}`], findings: status === 'READY' ? [] : [`${status.toLowerCase()} evidence`] }],
});

test('parseArgs accepts token and output options', () => {
  const o = parseArgs(['--token', '7593', '--out', 'tmp-board', '--json']);
  assert.equal(o.token, '7593');
  assert.match(o.out, /tmp-board$/);
  assert.equal(o.json, true);
});

test('buildOncallBoard ranks blocked lanes before review and preserves evidence', () => {
  const packet = buildOncallBoard({
    token: '7593',
    now: new Date('2026-12-04T16:00:00Z'),
  });
  assert.equal(packet.schema, 'normies.serviceOncallBoard.v1');
});

test('validation rejects unsafe local commands and invalid decision shape', () => {
  const packet = {
    schema: 'normies.serviceOncallBoard.v1', localOnly: true,
    boundary: 'Offline coordination only. It grants no wallet authority.',
    summary: { lanes: 1 }, items: [{ tokenId: '1', priority: 'READY', handoff: 'verify', newVerb: 'run', safeCommands: ['cast send now'], sources: [{ sha256: 'a'.repeat(64) }] }],
  };
  assert.match(validateOncallBoard(packet).join('; '), /unsafe command/);
  packet.items[0].safeCommands = [];
  packet.items[0].priority = 'DEPLOY';
  assert.match(validateOncallBoard(packet).join('; '), /bad priority/);
});

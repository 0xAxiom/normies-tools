import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioGate, validatePortfolioGate } from './src/agent-tools/service-portfolio-gate.mjs';

test('blocks a portfolio when any saved lane is blocked', () => {
  const packet = buildPortfolioGate({
    now: new Date('2026-12-25T16:43:00.000Z'),
    packets: [
      { kind: 'decision', file: 'data/decision.json', sha256: 'a'.repeat(64), packet: { decisions: [{ tokenId: '7593', decision: 'HOLD', reasons: ['missing receipt'], safeCommand: 'node src/agent-tools/service-portfolio-review.mjs --token 7593' }] } },
      { kind: 'brief', file: 'data/brief.json', sha256: 'b'.repeat(64), packet: { items: [{ tokenId: '7593', status: 'REVIEW', attention: 'refresh evidence', safeCommands: ['node src/agent-tools/service-lifecycle-replay.mjs --token 7593'] }] } },
    ],
  });
  assert.equal(packet.gate, 'BLOCK');
  assert.deepEqual(packet.summary, { lanes: 1, block: 1, hold: 0, go: 0 });
  assert.equal(packet.lanes[0].decision, 'BLOCK');
  assert.deepEqual(validatePortfolioGate(packet), []);
});

test('holds an unresolved review and rejects unsafe reruns', () => {
  const packet = buildPortfolioGate({ packets: [{ kind: 'incident', file: 'data/incident.json', sha256: 'c'.repeat(64), packet: { incidents: [{ tokenId: '294', route: 'INVESTIGATE', issue: 'inspect stale evidence' }] } }] });
  assert.equal(packet.gate, 'HOLD');
  packet.lanes[0].safeCommands = ['cast send 0xdead'];
  assert.match(validatePortfolioGate(packet).join('; '), /unsafe command/);
});

test('passes a clean lane', () => {
  const packet = buildPortfolioGate({ packets: [{ kind: 'brief', file: 'data/brief.json', sha256: 'd'.repeat(64), packet: { items: [{ tokenId: '1', status: 'READY', attention: 'preserve receipt', safeCommands: [] }] } }] });
  assert.equal(packet.gate, 'GO');
  assert.equal(packet.summary.go, 1);
});

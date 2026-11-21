import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReplay, parseArgs, validateReplay } from './src/agent-tools/service-lifecycle-replay.mjs';

const event = (status, source, stage = 'consumer') => ({ stage, packetKind: 'service-client-kits', source, generatedAt: null, modifiedAt: '2026-11-20T00:00:00.000Z', status, unsafe: false, sha256: 'a'.repeat(64), bytes: 10, headline: 'fixture' });

test('parseArgs requires a token and accepts bounded age', () => {
  assert.throws(() => parseArgs([]), /--token is required/);
  const opts = parseArgs(['--token', '7593', '--since-days', '30']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.sinceDays, 30);
});

test('buildReplay preserves events and detects status transitions', () => {
  const packet = buildReplay({ tokenId: '7593', events: [event('READY', 'data/a.json'), { ...event('BLOCK', 'data/b.json'), modifiedAt: '2026-11-21T00:00:00.000Z', stage: 'safety' }], now: new Date('2026-11-21T01:00:00.000Z') });
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.transitions, 1);
  assert.equal(packet.transitions[0].from, 'READY');
  assert.equal(packet.transitions[0].to, 'BLOCK');
  assert.deepEqual(validateReplay(packet), []);
});

test('validation rejects unsafe next verbs and malformed hashes', () => {
  const packet = buildReplay({ tokenId: '1', events: [event('PASS', 'data/a.json')] });
  packet.nextVerbs.push('cast send 0xabc');
  assert.match(validateReplay(packet).join('; '), /unsafe next verb/);
  packet.nextVerbs.pop();
  packet.events[0].sha256 = 'bad';
  assert.match(validateReplay(packet).join('; '), /bad hash/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, buildConsumerPath, validateConsumerPath, writeConsumerPath } from './src/agent-tools/service-consumer-path.mjs';

test('parseArgs selects exactly one bounded selector', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.deepEqual(parseArgs(['--tokens', '1,2']).tokens, ['1', '2']);
  assert.equal(parseArgs(['--recent', '3']).recent, 3);
  assert.throws(() => parseArgs(['--token', '1', '--recent', '2']), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
});

test('buildConsumerPath composes request, scenarios, hashes, and safe reruns', () => {
  const lane = buildConsumerPath({
    agent: { tokenId: '7593', name: 'Mine' },
    now: new Date('2026-11-29T20:00:00Z'),
    sourceData: {
      client: { path: 'client-kit.json', sha256: 'a'.repeat(64), bytes: 10, data: { entries: [{ request: { serviceId: 'svc', intent: 'preview', requestedFields: ['tokenId', 'decision'] } }] }, body: '{}' },
      receipt: { path: 'receipt.json', sha256: 'b'.repeat(64), bytes: 10, data: {}, body: '{}' },
      testbench: { path: 'testbench.json', sha256: 'c'.repeat(64), bytes: 10, data: {}, body: '{}' },
    },
    simulation: { data: { lanes: [{ cases: [{ scenario: 'happy', expectedDecision: 'READY', observedDecision: 'READY', pass: true, reason: 'ok' }] }] } },
  });
  assert.equal(lane.status, 'READY');
  assert.equal(lane.request.serviceId, 'svc');
  assert.deepEqual(lane.expectedReceiptFields, ['tokenId', 'decision']);
  assert.equal(validateConsumerPath({ ...lane, schema: 'normies.serviceConsumerPath.v1' }).length, 0);
  assert.ok(lane.safeCommands.every(c => !/--live\b|--send\b|--broadcast|PRIVATE_KEY/i.test(c)));
});

test('unsafe source fails closed and writer emits a portable packet', () => {
  const lane = buildConsumerPath({ agent: { tokenId: '1', name: 'Normie #1' }, sourceData: { client: { path: 'x', sha256: 'd'.repeat(64), bytes: 1, data: {}, body: 'cast send now' } }, simulation: null });
  assert.equal(lane.status, 'BLOCK');
  assert.match(validateConsumerPath({ ...lane, schema: 'normies.serviceConsumerPath.v1' }).join('\n'), /unsafe source/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-consumer-path-'));
  const out = writeConsumerPath({ ...lane, schema: 'normies.serviceConsumerPath.v1' }, tmp);
  for (const file of ['consumer-path.json', 'consumer-path.md', 'consumer-path.csv', 'index.html', 'safe-consumer-path.sh', 'verify-consumer-path.sh', 'README.md']) assert.ok(fs.existsSync(path.join(out, file)), file);
});

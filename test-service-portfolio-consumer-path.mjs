import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  parseArgs,
  buildPortfolioConsumerPath,
  validatePortfolioConsumerPath,
} from './src/agent-tools/service-portfolio-consumer-path.mjs';

test('parseArgs requires a portfolio selector and accepts token scope', () => {
  assert.throws(() => parseArgs([]), /selector/);
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.equal(parseArgs(['--recent', '3']).recent, 3);
  assert.throws(() => parseArgs(['--recent', '0']), /integer/);
});

test('buildPortfolioConsumerPath ranks blocked and review lanes before ready lanes', () => {
  const packet = buildPortfolioConsumerPath({
    now: new Date('2026-12-26T16:43:00.000Z'),
    selector: 'tokens-7593-294',
    sources: [
      { file: 'data/service-consumer-paths/token-7593/consumer-path.json', sha256: 'a'.repeat(64), packet: { schema: 'normies.serviceConsumerPath.v1', tokenId: '7593', status: 'READY', safeBoundary: 'Offline only. No wallet authority.', nextVerb: 'verify local receipt' } },
      { file: 'data/service-consumer-paths/token-294/consumer-path.json', sha256: 'b'.repeat(64), packet: { schema: 'normies.serviceConsumerPath.v1', tokenId: '294', status: 'BLOCK', safeBoundary: 'Offline only. No wallet authority.', nextVerb: 'inspect blocked evidence' } },
      { file: 'data/service-consumer-paths/token-400/consumer-path.json', sha256: 'c'.repeat(64), packet: { schema: 'normies.serviceConsumerPath.v1', tokenId: '400', status: 'REVIEW', safeBoundary: 'Offline only. No wallet authority.', nextVerb: 'rerun local verifier' } },
    ],
  });
  assert.equal(packet.schema, 'normies.servicePortfolioConsumerPath.v1');
  assert.equal(packet.status, 'BLOCK');
  assert.deepEqual(packet.summary, { lanes: 3, ready: 1, review: 1, block: 1 });
  assert.deepEqual(packet.lanes.map(lane => lane.tokenId), ['294', '400', '7593']);
  assert.deepEqual(validatePortfolioConsumerPath(packet), []);
});

test('unsafe source text fails closed', () => {
  const packet = buildPortfolioConsumerPath({
    selector: 'token-1',
    sources: [{ file: 'data/path.json', sha256: 'd'.repeat(64), packet: { schema: 'normies.serviceConsumerPath.v1', tokenId: '1', status: 'READY', safeBoundary: 'Offline only. No wallet authority.', nextVerb: 'cast send now' } }],
  });
  assert.match(validatePortfolioConsumerPath(packet).join('; '), /unsafe/);
});

test('writes a portable portfolio packet and verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-portfolio-consumer-path-'));
  const packet = buildPortfolioConsumerPath({
    selector: 'token-1',
    sources: [{ file: 'data/path.json', sha256: 'e'.repeat(64), packet: { schema: 'normies.serviceConsumerPath.v1', tokenId: '1', status: 'READY', safeBoundary: 'Offline only. No wallet authority.', nextVerb: 'verify local receipt' } }],
    out,
  });
  assert.equal(packet.outputDir.startsWith(out), true);
  const run = spawnSync('sh', ['verify-portfolio-consumer-path.sh'], { cwd: packet.outputDir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

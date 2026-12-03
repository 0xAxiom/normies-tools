import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectFleet, buildBaseline, validateBaseline, writeBaseline } from './src/agent-tools/service-fleet-baseline.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-baseline-'));
  const write = (rel, body) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  write('service-control-towers/token-7593-2026-12-02/control-tower.json', JSON.stringify({ status: 'READY', tokenId: '7593', generatedAt: '2026-12-02T18:00:00.000Z' }));
  write('service-release-rooms/token-7593-2026-12-02/release-room.json', JSON.stringify({ status: 'REVIEW', tokenId: '7593', generatedAt: '2026-12-02T18:30:00.000Z', note: 'Do not use --live in this local packet.' }));
  write('service-control-towers/token-294-2026-12-02/control-tower.json', JSON.stringify({ status: 'BLOCK', tokenId: '294', generatedAt: '2026-12-02T17:00:00.000Z' }));
  return root;
}

test('fleet baseline collects lanes and preserves boundary-safe evidence', () => {
  const dataDir = fixture();
  const lanes = collectFleet({ dataDir, now: new Date('2026-12-02T19:00:00.000Z'), staleDays: 2 });
  assert.equal(lanes.length, 2);
  assert.equal(lanes[0].tokenId, '294');
  assert.equal(lanes[0].status, 'BLOCK');
  assert.equal(lanes[1].tokenId, '7593');
  assert.equal(lanes[1].status, 'REVIEW');
  assert.equal(lanes[1].unsafePackets, 0);
});

test('fleet baseline validates hashes, counts, and local-only authority boundary', () => {
  const dataDir = fixture();
  const lanes = collectFleet({ dataDir, now: new Date('2026-12-02T19:00:00.000Z') });
  const packet = buildBaseline({ lanes, selector: 'fleet', now: new Date('2026-12-02T19:00:00.000Z') });
  assert.equal(packet.schema, 'normies.serviceFleetBaseline.v1');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.status, 'BLOCK');
  assert.deepEqual(validateBaseline(packet), []);
  assert.match(packet.boundary, /no .*authority/i);
});

test('fleet baseline writes portable JSON, Markdown, CSV, HTML, and verifier', () => {
  const dataDir = fixture();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-baseline-out-'));
  const lanes = collectFleet({ dataDir, now: new Date('2026-12-02T19:00:00.000Z') });
  const packet = buildBaseline({ lanes, selector: 'fleet', now: new Date('2026-12-02T19:00:00.000Z') });
  const dir = writeBaseline(packet, out);
  for (const file of ['baseline.json', 'baseline.md', 'baseline.csv', 'index.html', 'verify-baseline.sh']) {
    assert.equal(fs.existsSync(path.join(dir, file)), true, file);
  }
  assert.equal(fs.statSync(path.join(dir, 'verify-baseline.sh')).mode & 0o111, 0o111);
});

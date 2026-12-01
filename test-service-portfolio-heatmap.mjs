import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildHeatmap, validateHeatmap, writeHeatmap } from './src/agent-tools/service-portfolio-heatmap.mjs';

test('buildHeatmap turns control tower lanes into a control coverage matrix', () => {
  const tower = {
    schema: 'normies.serviceControlTower.v1',
    generatedAt: '2026-11-30T20:00:00.000Z',
    status: 'REVIEW',
    lanes: [
      { tokenId: '7593', name: 'Normie #7593', status: 'BLOCK', priority: 120, evidence: [
        { kind: 'consumer', status: 'READY', stale: false, source: 'consumer.json', sha256: 'a'.repeat(64), bytes: 12 },
        { kind: 'release', status: 'BLOCK', stale: false, source: 'release.json', sha256: 'b'.repeat(64), bytes: 12 },
        { kind: 'continuity', status: 'MISSING', stale: true, source: null, sha256: null, bytes: 0 },
      ] },
      { tokenId: '294', name: 'Normie #294', status: 'READY', priority: 10, evidence: [
        { kind: 'consumer', status: 'READY', stale: false, source: 'consumer.json', sha256: 'c'.repeat(64), bytes: 12 },
        { kind: 'release', status: 'READY', stale: false, source: 'release.json', sha256: 'd'.repeat(64), bytes: 12 },
      ] },
    ],
  };
  const packet = buildHeatmap({ tower, now: new Date('2026-11-30T20:01:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioHeatmap.v1');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.summary.controls, 3);
  assert.equal(packet.rows[0].tokenId, '7593');
  assert.equal(packet.rows[0].cells.continuity.status, 'MISSING');
  assert.equal(packet.controls[0], 'continuity');
  assert.deepEqual(validateHeatmap(packet), []);
});

test('writeHeatmap emits portable views and verifier', () => {
  const tower = { schema: 'normies.serviceControlTower.v1', generatedAt: '2026-11-30T20:00:00.000Z', status: 'READY', lanes: [{ tokenId: '1', name: 'Normie #1', status: 'READY', priority: 10, evidence: [{ kind: 'release', status: 'READY', stale: false, source: 'release.json', sha256: 'e'.repeat(64), bytes: 1 }] }] };
  const out = path.join(process.env.TMPDIR || '/tmp', `heatmap-${Date.now()}`);
  const packet = buildHeatmap({ tower });
  const dir = writeHeatmap(packet, out);
  for (const file of ['heatmap.json', 'heatmap.md', 'heatmap.csv', 'index.html', 'verify-heatmap.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.match(fs.readFileSync(path.join(dir, 'heatmap.md'), 'utf8'), /Normies service portfolio heatmap/);
});

test('validator rejects unsafe command text and missing cells', () => {
  const bad = { schema: 'normies.servicePortfolioHeatmap.v1', localOnly: true, controls: ['release'], rows: [{ tokenId: '1', cells: { release: { status: 'READY', source: null } }, nextVerb: 'run --live' }] };
  assert.ok(validateHeatmap(bad).some(error => /unsafe|missing source/.test(error)));
});

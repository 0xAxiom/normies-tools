import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPortfolioForecast, parseArgs, validatePortfolioForecast } from './src/agent-tools/service-portfolio-forecast.mjs';

test('parses forecast options and rejects unknown flags', () => {
  assert.deepEqual(parseArgs(['--root', 'fixture', '--out', 'out', '--horizon-days', '14']), {
    root: path.resolve('fixture'), out: path.resolve('out'), horizonDays: 14, json: false, help: false
  });
  assert.throws(() => parseArgs(['--horizon-days', '0']), /positive integer/);
  assert.throws(() => parseArgs(['--wat']), /Unknown argument/);
});

test('forecasts review pressure and writes a ranked local packet', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-portfolio-forecast-'));
  fs.mkdirSync(path.join(root, 'review-a'), { recursive: true });
  fs.writeFileSync(path.join(root, 'review-a', 'portfolio-review.json'), JSON.stringify({
    schema: 'normies.servicePortfolioReview.v1', generatedAt: '2026-12-19T12:00:00.000Z', status: 'REVIEW',
    lanes: [
      { tokenId: '7593', status: 'BLOCK', priority: 'BLOCKED', stale: true, packets: 4, blockedPackets: 2, unsafePackets: 0, stages: 3, newestAt: '2026-11-01T12:00:00.000Z', sources: [] },
      { tokenId: '6440', status: 'REVIEW', priority: 'P1', stale: false, packets: 3, blockedPackets: 0, unsafePackets: 0, stages: 2, newestAt: '2026-12-18T12:00:00.000Z', sources: [] }
    ]
  }));
  const packet = buildPortfolioForecast({ root, now: new Date('2026-12-20T12:00:00.000Z'), horizonDays: 14 });
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.lanes, 2);
  assert.equal(packet.rows[0].tokenId, '7593');
  assert.equal(packet.rows[0].route, 'BLOCK');
  assert.ok(packet.rows[0].pressureScore > packet.rows[1].pressureScore);
  assert.equal(validatePortfolioForecast(packet).length, 0);
});

test('rejects active authority language', () => {
  const packet = { schema: 'normies.servicePortfolioForecast.v1', localOnly: true, boundary: 'This packet authorizes wallet operations.', rows: [], safeCommands: [] };
  assert.ok(validatePortfolioForecast(packet).some(error => /boundary/i.test(error)));
});

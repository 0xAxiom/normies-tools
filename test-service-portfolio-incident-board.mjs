import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIncidentBoard, validateIncidentBoard } from './src/agent-tools/service-portfolio-incident-board.mjs';

test('builds an incident board that orders blocked lanes and preserves evidence routes', () => {
  const packet = buildIncidentBoard({
    incidents: [
      { tokenId: '7593', status: 'BLOCK', severity: 'CRITICAL', owner: 'operator', issue: 'receipt missing', evidence: ['data/service-receipts/7593.json'], nextVerb: 'inspect local evidence' },
      { tokenId: '294', status: 'REVIEW', severity: 'HIGH', owner: 'builder', issue: 'stale verifier', evidence: ['data/verifiers/294.json'], nextVerb: 'rerun local verifier' },
      { tokenId: '3837', status: 'READY', severity: 'LOW', owner: 'operator', issue: 'monitor', evidence: ['data/monitor/3837.json'], nextVerb: 'handoff local packet' },
    ],
    now: new Date('2026-12-24T16:43:00.000Z'),
  });

  assert.equal(packet.schema, 'normies.servicePortfolioIncidentBoard.v1');
  assert.equal(packet.status, 'OPEN');
  assert.deepEqual(packet.summary, { incidents: 3, critical: 1, high: 1, open: 2, ready: 1 });
  assert.equal(packet.incidents[0].tokenId, '7593');
  assert.equal(packet.incidents[0].route, 'CONTAIN');
  assert.match(packet.safeCommands[0], /service-portfolio-review/);
  assert.equal(validateIncidentBoard(packet).length, 0);
});

test('rejects an incident board containing an unsafe command shape', () => {
  const packet = buildIncidentBoard({ incidents: [{ tokenId: '1', status: 'BLOCK', severity: 'HIGH', owner: 'operator', issue: 'bad', evidence: [], nextVerb: 'inspect' }] });
  packet.safeCommands.push('cast send 0xdead');
  assert.match(validateIncidentBoard(packet).join('\n'), /unsafe command/);
});

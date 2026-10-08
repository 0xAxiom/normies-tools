import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildAcceptanceLane, buildAcceptanceReview, validateAcceptanceReview } from './src/agent-tools/service-acceptance-review.mjs';

test('parseArgs requires one selector and validates mode and recipient', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--recipient', 'operator', '--mode', 'operate']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.recipient, 'operator');
  assert.equal(opts.mode, 'operate');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--mode', 'moon']), /--mode/);
});

test('operate mode refuses without operator evidence', () => {
  const lane = buildAcceptanceLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: {}, files: [] },
    recipient: 'operator',
    mode: 'operate',
    now: new Date('2026-10-07T00:00:00Z'),
  });
  assert.equal(lane.status, 'REFUSE');
  assert.ok(lane.criteria.some(c => c.id === 'operation' && c.status === 'REFUSE'));
  assert.ok(lane.nextSafeCommands.some(c => c.includes('service-operator-handoff')));
});

test('buildAcceptanceReview writes acceptance artifacts and verifier for complete local evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-acceptance-review-'));
  const dataDir = path.join(tmp, 'data');
  const mk = (dir, file, body) => {
    const full = path.join(dataDir, dir, '2026-10-07-token-7593');
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, file), JSON.stringify(body));
  };
  mk('service-receipt-studios', 'receipt-schema.json', { status: 'READY', evidence: [], risk: [], next_command: 'local', generated_at: 'now' });
  mk('service-testbenches', 'testbench.json', { cases: [{ id: 'sample' }], status: 'READY' });
  mk('service-risk-registers', 'risk-register.json', { summary: { status: 'READY' }, lanes: [] });
  mk('service-operator-handoffs', 'handoff.json', { status: 'READY', operator: 'builder' });
  const result = buildAcceptanceReview({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    recipient: 'builder',
    mode: 'pilot',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-07T00:00:00Z'),
  });
  assert.equal(result.packet.summary.tokens, 1);
  assert.equal(result.packet.summary.status, 'ACCEPT');
  assert.ok(fs.existsSync(path.join(result.dir, 'acceptance-review.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'acceptance-matrix.csv')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-acceptance-review.sh')));
  assert.equal(validateAcceptanceReview(result.packet).ok, true);
});

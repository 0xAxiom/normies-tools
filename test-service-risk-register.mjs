import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildRiskLane, buildRiskRegister, validateRiskRegister } from './src/agent-tools/service-risk-register.mjs';

test('parseArgs requires one selector and validates stage and owner', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--stage', 'operate', '--owner', 'operator']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.stage, 'operate');
  assert.equal(opts.owner, 'operator');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--stage', 'moon']), /--stage/);
});

test('buildRiskLane blocks operate stage without operations packets', () => {
  const lane = buildRiskLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', operator: '0xoperator' },
    evidence: { dirs: {}, files: [] },
    stage: 'operate',
    owner: 'operator',
    now: new Date('2026-10-07T00:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.risks.some(r => r.id === 'missing-operational-packets'));
  assert.ok(lane.risks.some(r => r.id === 'no-service-evidence'));
  assert.ok(lane.nextSafeCommands.some(c => c.includes('service-deploy-plan')));
});

test('buildRiskRegister writes register files and verifier for local evidence', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-risk-register-'));
  const dataDir = path.join(tmp, 'data');
  const studioDir = path.join(dataDir, 'service-receipt-studios', '2026-10-07-token-7593');
  const benchDir = path.join(dataDir, 'service-testbenches', '2026-10-07-token-7593');
  const pilotDir = path.join(dataDir, 'service-pilot-rooms', '2026-10-07-token-7593');
  fs.mkdirSync(studioDir, { recursive: true });
  fs.mkdirSync(benchDir, { recursive: true });
  fs.mkdirSync(pilotDir, { recursive: true });
  fs.writeFileSync(path.join(studioDir, 'receipt-schema.json'), JSON.stringify({ status: 'READY', evidence: [], risk: [], next_command: 'local', generated_at: 'now' }));
  fs.writeFileSync(path.join(benchDir, 'testbench.json'), JSON.stringify({ status: 'READY', evidence: [], risk: [], next_command: 'local', generated_at: 'now' }));
  fs.writeFileSync(path.join(pilotDir, 'pilot-room.json'), JSON.stringify({ status: 'READY', evidence: [], risk: [], next_command: 'local', generated_at: 'now' }));
  const result = buildRiskRegister({
    agents: [{ tokenId: '7593', name: 'Normie #7593', type: 'Human', registeredBy: '0xoperator' }],
    selector: 'token-7593',
    stage: 'pilot',
    owner: 'builder',
    dataDir,
    outDir: path.join(tmp, 'out'),
    now: new Date('2026-10-07T00:00:00Z'),
  });
  assert.equal(result.packet.summary.tokens, 1);
  assert.equal(result.packet.summary.status, 'READY');
  assert.ok(fs.existsSync(path.join(result.dir, 'risk-register.json')));
  assert.ok(fs.existsSync(path.join(result.dir, 'risks.csv')));
  assert.ok(fs.existsSync(path.join(result.dir, 'verify-risk-register.sh')));
  assert.equal(validateRiskRegister(result.packet).ok, true);
});

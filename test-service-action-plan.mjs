import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildActionPlan, parseArgs, validateActionPlan, writeActionPlan } from './src/agent-tools/service-action-plan.mjs';

const packet = (kind, status, extra = {}) => ({
  kind,
  status,
  source: `data/service/${kind}.json`,
  sha256: 'a'.repeat(64),
  safeCommands: [`node src/agent-tools/${kind}.mjs --token 7593`],
  ...extra,
});

test('parseArgs requires a selector and rejects live-oriented flags', () => {
  assert.throws(() => parseArgs([]), /exactly one selector/);
  assert.throws(() => parseArgs(['--token', '7593', '--limit', '0']), /1 to 100/);
  assert.throws(() => parseArgs(['--token', '7593', '--live']), /Unknown argument/);
  const opts = parseArgs(['--token', '7593', '--limit', '4', '--owner', 'operator', '--json']);
  assert.deepEqual({ token: opts.token, limit: opts.limit, owner: opts.owner, json: opts.json }, { token: '7593', limit: 4, owner: 'operator', json: true });
});

test('buildActionPlan orders blockers before missing evidence and emits bounded work blocks', () => {
  const plan = buildActionPlan({
    selector: 'token-7593',
    agent: { tokenId: '7593', name: 'Test Normie' },
    packets: [
      packet('release', 'READY'),
      packet('consumer', 'MISSING', { source: null, sha256: null, safeCommands: ['node src/agent-tools/service-consumer-contract.mjs --token 7593'] }),
      packet('risk', 'BLOCK', { safeCommands: ['node src/agent-tools/service-risk-register.mjs --token 7593'] }),
    ],
    owner: 'operator',
    limit: 10,
    now: new Date('2026-11-20T16:00:00Z'),
  });
  assert.equal(plan.status, 'BLOCK');
  assert.equal(plan.actions[0].kind, 'risk');
  assert.equal(plan.actions[1].kind, 'consumer');
  assert.equal(plan.actions[0].liveAction, false);
  assert.equal(plan.summary.actions, 3);
  assert.match(plan.actions[0].acceptance, /evidence/);
});

test('validateActionPlan rejects unsafe commands and writeActionPlan emits a portable packet', () => {
  const plan = buildActionPlan({
    selector: 'token-7593',
    agent: { tokenId: '7593', name: 'Test Normie' },
    packets: [packet('release', 'READY')],
    owner: 'builder',
    limit: 5,
    now: new Date('2026-11-20T16:00:00Z'),
  });
  assert.deepEqual(validateActionPlan(plan), []);
  const unsafe = { ...plan, actions: [{ ...plan.actions[0], command: 'node tool.mjs --live' }] };
  assert.match(validateActionPlan(unsafe).join(';'), /unsafe command/);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-action-plan-'));
  const dir = writeActionPlan(plan, out);
  for (const file of ['action-plan.json', 'action-plan.md', 'action-plan.csv', 'index.html', 'verify-action-plan.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
});

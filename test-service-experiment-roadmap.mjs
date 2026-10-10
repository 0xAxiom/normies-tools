import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildExperimentLane, validateExperimentRoadmap, writeExperimentRoadmap } from './src/agent-tools/service-experiment-roadmap.mjs';

test('parseArgs requires one selector and validates horizon goal and audience', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--horizon', '45d', '--goal', 'handoff', '--audience', 'operators']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.horizon, '45d');
  assert.equal(opts.goal, 'handoff');
  assert.equal(opts.audience, 'operators');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--horizon', '0d']), /--horizon/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'moon']), /--goal/);
});

test('buildExperimentLane turns missing evidence into safe local experiments', () => {
  const lane = buildExperimentLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: { dirs: { risk: '/tmp/risk' }, files: [{ kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'abc', bytes: 2, body: '{}', json: { risks: [{ id: 'risk-1' }] } }] },
    horizon: '30d',
    goal: 'service',
    audience: 'builders',
    now: new Date('2026-10-10T00:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.ok(lane.findings.some(f => f.id === 'measurement-baseline'));
  assert.ok(lane.experiments.some(e => e.id === 'measure-one-service-claim'));
  assert.ok(lane.newVerb.includes('choose the next safe service experiment'));
});

test('writeExperimentRoadmap writes artifacts and verifier from complete packet', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-experiment-roadmap-'));
  const lane = buildExperimentLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { retrospective: '/tmp/retro', support: '/tmp/support', risk: '/tmp/risk', observability: '/tmp/obs', acceptance: '/tmp/acceptance' },
      files: [
        { kind: 'retrospective', path: 'data/service-retrospective-rooms/x/retrospective.json', sha256: 'a', bytes: 2, body: '{}', json: { lanes: [{ experiments: [{ id: 'exp' }], observations: [{ id: 'obs' }] }] } },
        { kind: 'support', path: 'data/service-support-desks/x/support-desk.json', sha256: 'b', bytes: 2, body: '{}', json: { tickets: [{ id: 'ticket' }] } },
        { kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'c', bytes: 2, body: '{}', json: { risks: [{ id: 'risk' }] } },
        { kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'd', bytes: 2, body: '{}', json: { signals: [{ id: 'signal' }] } },
        { kind: 'acceptance', path: 'data/service-acceptance-reviews/x/acceptance-review.json', sha256: 'e', bytes: 2, body: '{}', json: { criteria: [{ id: 'criterion' }] } },
      ],
    },
    horizon: '30d',
    goal: 'service',
    audience: 'builders',
    now: new Date('2026-10-10T00:00:00Z'),
  });
  const packet = { schema: 'normies.serviceExperimentRoadmap.v1', generatedAt: '2026-10-10T00:00:00.000Z', selector: 'token-7593', horizon: '30d', goal: 'service', audience: 'builders', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateExperimentRoadmap(packet), []);
  const dir = writeExperimentRoadmap(packet, tmp);
  assert.ok(fs.existsSync(path.join(dir, 'experiment-roadmap.json')));
  assert.ok(fs.existsSync(path.join(dir, 'experiments.csv')));
  assert.ok(fs.existsSync(path.join(dir, 'hypothesis-cards.md')));
  assert.ok(fs.existsSync(path.join(dir, 'owner-questions.md')));
  assert.ok(fs.existsSync(path.join(dir, 'safe-experiment-commands.sh')));
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-experiment-roadmap.sh')));
});

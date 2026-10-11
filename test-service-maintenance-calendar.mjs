import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, buildMaintenanceLane, validateMaintenanceCalendar, writeMaintenanceCalendar } from './src/agent-tools/service-maintenance-calendar.mjs';

test('parseArgs requires one selector and validates cadence owner days', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--days', '30', '--cadence', 'weekly', '--owner', 'operator']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.days, 30);
  assert.equal(opts.cadence, 'weekly');
  assert.equal(opts.owner, 'operator');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--days', '181']), /--days/);
  assert.throws(() => parseArgs(['--token', '1', '--owner', 'trader']), /--owner/);
});

test('buildMaintenanceLane schedules local service upkeep from partial evidence', () => {
  const lane = buildMaintenanceLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { observability: '/tmp/obs', continuity: '/tmp/continuity' },
      files: [
        { kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'abc', bytes: 2, body: '{}', json: { signals: [{ id: 'signal-1' }] } },
        { kind: 'continuity', path: 'data/service-continuity-briefs/x/continuity-brief.json', sha256: 'def', bytes: 2, body: '{}', json: { lanes: [{ checkpoints: [{ id: 'check' }] }] } },
      ],
    },
    days: 15,
    cadence: 'weekly',
    owner: 'builder',
    now: new Date('2026-10-10T12:00:00Z'),
  });
  assert.equal(lane.status, 'REVIEW');
  assert.ok(lane.calendar.length >= 2);
  assert.equal(lane.calendar[0].day, '2026-10-11');
  assert.ok(lane.newVerb.includes('schedule 15 days'));
  assert.ok(lane.safeCommands.every(cmd => !cmd.includes('--live')));
});

test('writeMaintenanceCalendar writes JSON CSV ICS HTML commands and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-maintenance-calendar-'));
  const lane = buildMaintenanceLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    evidence: {
      dirs: { continuity: '/tmp/continuity', observability: '/tmp/obs', support: '/tmp/support', risk: '/tmp/risk', release: '/tmp/release', roadmap: '/tmp/roadmap', acceptance: '/tmp/acceptance' },
      files: [
        { kind: 'continuity', path: 'data/service-continuity-briefs/x/continuity-brief.json', sha256: 'a', bytes: 2, body: '{}', json: { lanes: [{ checkpoints: [{ id: 'check' }] }] } },
        { kind: 'observability', path: 'data/service-observability-rooms/x/observability-room.json', sha256: 'b', bytes: 2, body: '{}', json: { signals: [{ id: 'signal' }] } },
        { kind: 'support', path: 'data/service-support-desks/x/support-desk.json', sha256: 'c', bytes: 2, body: '{}', json: { tickets: [{ id: 'ticket' }] } },
        { kind: 'risk', path: 'data/service-risk-registers/x/risk-register.json', sha256: 'd', bytes: 2, body: '{}', json: { risks: [{ id: 'risk' }] } },
        { kind: 'release', path: 'data/service-release-rooms/x/service-release.json', sha256: 'e', bytes: 2, body: '{}', json: { releaseNotes: [{ id: 'release' }] } },
        { kind: 'roadmap', path: 'data/service-experiment-roadmaps/x/experiment-roadmap.json', sha256: 'f', bytes: 2, body: '{}', json: { experiments: [{ id: 'exp' }] } },
        { kind: 'acceptance', path: 'data/service-acceptance-reviews/x/acceptance-review.json', sha256: 'g', bytes: 2, body: '{}', json: { criteria: [{ id: 'criterion' }] } },
      ],
    },
    days: 14,
    cadence: 'weekly',
    owner: 'builder',
    now: new Date('2026-10-10T12:00:00Z'),
  });
  const packet = { schema: 'normies.serviceMaintenanceCalendar.v1', generatedAt: '2026-10-10T12:00:00.000Z', selector: 'token-7593', days: 14, cadence: 'weekly', owner: 'builder', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateMaintenanceCalendar(packet), []);
  const dir = writeMaintenanceCalendar(packet, tmp);
  assert.ok(fs.existsSync(path.join(dir, 'maintenance-calendar.json')));
  assert.ok(fs.existsSync(path.join(dir, 'maintenance-calendar.csv')));
  assert.ok(fs.existsSync(path.join(dir, 'maintenance-calendar.ics')));
  assert.ok(fs.existsSync(path.join(dir, 'README.md')));
  assert.ok(fs.existsSync(path.join(dir, 'safe-maintenance-commands.sh')));
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-maintenance-calendar.sh')));
});

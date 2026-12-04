import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCalendars, buildFleetSchedule, validateFleetSchedule, writeFleetSchedule } from './src/agent-tools/service-fleet-scheduler.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-scheduler-'));
  const write = (rel, body) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  write('token-7593/calendar.json', JSON.stringify({
    schema: 'normies.serviceMaintenanceCalendar.v1', generatedAt: '2026-12-03T18:00:00.000Z',
    status: 'READY', tokenId: '7593', normieName: 'Normie #7593',
    calendar: [
      { id: 'observe-2026-12-04', day: '2026-12-04', lane: 'observe', title: 'Rerun signal checks', owner: 'builder', safeCommand: 'node src/agent-tools/service-observability-room.mjs --token 7593', proof: 'signal receipt' },
      { id: 'risk-2026-12-11', day: '2026-12-11', lane: 'risk', title: 'Review one risk', owner: 'operator', safeCommand: 'node src/agent-tools/service-risk-register.mjs --token 7593', proof: 'risk receipt' }
    ]
  }));
  write('token-294/calendar.json', JSON.stringify({
    schema: 'normies.serviceMaintenanceCalendar.v1', generatedAt: '2026-12-03T17:00:00.000Z',
    status: 'REVIEW', tokenId: '294', normieName: 'Normie #294',
    calendar: [
      { id: 'support-2026-12-04', day: '2026-12-04', lane: 'support', title: 'Review support friction', owner: 'builder', safeCommand: 'node src/agent-tools/service-support-desk.mjs --token 294', proof: 'support receipt' }
    ]
  }));
  return root;
}

test('fleet scheduler loads calendars and orders due work by day and status', () => {
  const root = fixture();
  const calendars = loadCalendars(root);
  const packet = buildFleetSchedule({ calendars, now: new Date('2026-12-03T20:00:00.000Z'), horizonDays: 14 });
  assert.equal(calendars.length, 2);
  assert.equal(packet.schema, 'normies.serviceFleetSchedule.v1');
  assert.equal(packet.summary.tasks, 3);
  assert.equal(packet.tasks[0].tokenId, '294');
  assert.equal(packet.tasks[0].priority, 'REVIEW');
  assert.equal(packet.tasks[0].day, '2026-12-04');
  assert.match(packet.newVerb, /schedule/i);
});

test('fleet scheduler rejects unsafe commands and preserves local-only boundary', () => {
  const root = fixture();
  const calendars = loadCalendars(root);
  calendars[0].packet.calendar[0].safeCommand = 'cast send 0xdead';
  assert.throws(() => buildFleetSchedule({ calendars, now: new Date('2026-12-03T20:00:00.000Z'), horizonDays: 14 }), /unsafe/i);
  const packet = buildFleetSchedule({ calendars: loadCalendars(root), now: new Date('2026-12-03T20:00:00.000Z'), horizonDays: 14 });
  assert.deepEqual(validateFleetSchedule(packet), []);
  assert.match(packet.boundary, /no .*authority/i);
});

test('fleet scheduler writes a portable packet and verifier', () => {
  const root = fixture();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-fleet-scheduler-out-'));
  const packet = buildFleetSchedule({ calendars: loadCalendars(root), now: new Date('2026-12-03T20:00:00.000Z'), horizonDays: 14 });
  const dir = writeFleetSchedule(packet, out);
  for (const file of ['fleet-schedule.json', 'fleet-schedule.md', 'fleet-schedule.csv', 'index.html', 'verify-fleet-schedule.sh']) {
    assert.equal(fs.existsSync(path.join(dir, file)), true, file);
  }
  assert.equal(fs.statSync(path.join(dir, 'verify-fleet-schedule.sh')).mode & 0o111, 0o111);
});

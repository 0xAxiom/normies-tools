import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCalendar, validateCalendar, writeCalendar } from './src/agent-tools/service-commitment-calendar.mjs';

const ledger = (tokenId, commitments) => ({
  file: `/tmp/ledger-${tokenId}.json`,
  raw: JSON.stringify({ schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status: 'OPEN', commitments }] }),
  packet: { schema: 'normies.serviceCommitmentLedger.v1', lanes: [{ tokenId, status: 'OPEN', commitments }] },
});
const commitment = (id, due, status = 'OPEN') => ({
  id, tokenId: '7593', priority: 'P1', due, status, title: `Review ${id}`,
  owner: 'operator', command: 'node src/agent-tools/service-continuity-brief.mjs --token 7593',
  acceptance: 'Read back the local receipt.',
});

test('buildCalendar emits dated events while excluding completed and undated commitments', () => {
  const packet = buildCalendar({
    ledgers: [ledger('7593', [
      commitment('soon', '2026-12-18'),
      commitment('done', '2026-12-17', 'CLOSED'),
      commitment('undated', null),
    ])],
    now: new Date('2026-12-16T19:43:00-08:00'),
  });
  assert.equal(packet.schema, 'normies.serviceCommitmentCalendar.v1');
  assert.equal(packet.summary.commitments, 3);
  assert.equal(packet.summary.events, 1);
  assert.equal(packet.summary.excludedComplete, 1);
  assert.equal(packet.summary.excludedUndated, 1);
  assert.equal(packet.status, 'READY');
  assert.equal(packet.events[0].uid, '7593-soon@normies-tools');
  assert.deepEqual(validateCalendar(packet), []);
});

test('buildCalendar blocks unsafe commands and invalid dates', () => {
  const packet = buildCalendar({
    ledgers: [ledger('7593', [commitment('unsafe', 'not-a-date')])],
    now: new Date('2026-12-16T00:00:00Z'),
  });
  packet.events.push({ uid: 'bad', tokenId: '7593', id: 'bad', due: '2026-12-18', title: 'bad', command: 'cast send now' });
  assert.match(validateCalendar(packet).join(';'), /unsafe event/);
});

test('writeCalendar emits portable calendar views and a verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-commitment-calendar-'));
  const packet = buildCalendar({ ledgers: [ledger('7593', [commitment('soon', '2026-12-18')])], now: new Date('2026-12-16T00:00:00Z') });
  const dir = writeCalendar(packet, tmp);
  for (const file of ['commitment-calendar.json', 'commitment-calendar.md', 'commitment-calendar.csv', 'commitment-calendar.ics', 'index.html', 'verify-commitment-calendar.sh']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.match(fs.readFileSync(path.join(dir, 'commitment-calendar.ics'), 'utf8'), /BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT[\s\S]*END:VCALENDAR/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCommandPacket, rehearsePacket, validateRehearsal, writeRehearsal } from './src/agent-tools/safe-command-rehearsal.mjs';

function packetFile(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-rehearsal-'));
  const file = path.join(dir, 'safe-commands.sh');
  fs.writeFileSync(file, body);
  return file;
}

test('parses safe commands and rejects shell metacharacters or live verbs', () => {
  const file = packetFile(`#!/bin/sh\n# local only\nnode src/agent-tools/service-playbook.mjs --token 7593\nnode src/agent-tools/service-playbook.mjs --token 7593 && cast send 0xdead\nnode src/agent-tools/watchlist.mjs add 7593\n`);
  const rows = parseCommandPacket(file);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].classification, 'ALLOWED');
  assert.match(rows[1].reason, /shell metacharacter/);
  assert.match(rows[2].reason, /not on offline allowlist/);
});

test('builds a rehearsal packet without executing commands', () => {
  const file = packetFile('node src/agent-tools/service-playbook.mjs --token 7593\nnode src/agent-tools/owner-kit.mjs --token 7593\n');
  const packet = rehearsePacket({ packet: file, now: new Date('2026-12-31T20:00:00.000Z') });
  assert.equal(packet.schema, 'normies.safeCommandRehearsal.v1');
  assert.equal(packet.summary.allowed, 2);
  assert.equal(packet.summary.rejected, 0);
  assert.equal(packet.executed, false);
  assert.deepEqual(validateRehearsal(packet), []);
});

test('executes only allowlisted local commands when explicitly requested', () => {
  const file = packetFile('node src/agent-tools/service-playbook.mjs --help\nnode src/agent-tools/watchlist.mjs add 7593\n');
  const packet = rehearsePacket({ packet: file, execute: true, now: new Date('2026-12-31T20:00:00.000Z') });
  assert.equal(packet.executed, true);
  assert.equal(packet.summary.allowed, 1);
  assert.equal(packet.summary.rejected, 1);
  assert.equal(packet.results[0].exitCode, 0);
  assert.match(packet.results[1].reason, /not on offline allowlist/);
});

test('writes portable report files and verifier', () => {
  const file = packetFile('node src/agent-tools/service-playbook.mjs --help\n');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-rehearsal-out-'));
  const dir = writeRehearsal(rehearsePacket({ packet: file }), out);
  for (const name of ['rehearsal.json', 'rehearsal.md', 'rehearsal.csv', 'index.html', 'verify-rehearsal.sh']) {
    assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  }
});

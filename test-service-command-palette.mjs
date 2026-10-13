import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs, packetInventory, buildPaletteLane, validateCommandPalette, writeCommandPalette } from './src/agent-tools/service-command-palette.mjs';

test('parseArgs requires one selector and validates goal audience focus', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--goal', 'service', '--audience', 'operator', '--focus', 'next']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.goal, 'service');
  assert.equal(opts.audience, 'operator');
  assert.equal(opts.focus, 'next');
  assert.throws(() => parseArgs(['--token', '10000']), /tokenId/);
  assert.throws(() => parseArgs(['--token', '1', '--goal', 'trading']), /--goal/);
  assert.throws(() => parseArgs(['--token', '1', '--focus', 'broadcast']), /--focus/);
});

test('packetInventory reads latest packet and marks missing command classes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-command-palette-inventory-'));
  const dir = path.join(tmp, 'service-risk-registers', '2026-10-13-token-7593-service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'risk-register.json'), JSON.stringify({ status: 'REPAIR', risks: [{ title: 'missing evidence gap' }] }));
  const inv = packetInventory('7593', tmp);
  const risk = inv.find(p => p.kind === 'riskRegister');
  const testbench = inv.find(p => p.kind === 'testbench');
  assert.equal(risk.present, true);
  assert.equal(risk.status, 'REPAIR');
  assert.ok(risk.signals.includes('evidence_gap'));
  assert.equal(testbench.present, false);
  assert.match(testbench.defaultCommand, /service-testbench/);
});

test('buildPaletteLane prioritizes blocked packets and emits only safe commands', () => {
  const lane = buildPaletteLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    inventory: [
      { kind: 'supportDesk', present: true, path: 'support.json', sha256: 'abc', status: 'BLOCK', signals: ['support_context'], unsafe: false, defaultCommand: 'node src/agent-tools/service-support-desk.mjs --token 7593 --channel operator --severity degraded', benefit: 'support' },
      { kind: 'riskRegister', present: true, path: 'risk.json', sha256: 'def', status: 'READY', signals: [], unsafe: false, defaultCommand: 'node src/agent-tools/service-risk-register.mjs --token 7593 --stage operate --owner operator', benefit: 'risk' },
      { kind: 'clientKit', present: false, path: null, sha256: null, status: 'MISSING', signals: [], unsafe: false, defaultCommand: 'node src/agent-tools/service-client-kit.mjs --token 7593 --goal service', benefit: 'client' },
    ],
    goal: 'service',
    audience: 'operator',
    focus: 'next',
    now: new Date('2026-10-13T12:00:00Z'),
  });
  assert.equal(lane.status, 'BLOCK');
  assert.match(lane.commandCards[0].title, /blocked supportDesk/);
  assert.ok(lane.commandCards.every(card => !/--live\b|--send\b|--broadcast|PRIVATE_KEY|wallet\.env/i.test(card.command)));
});

test('validateCommandPalette rejects unsafe packet language', () => {
  const packet = {
    schema: 'normies.serviceCommandPalette.v1',
    generatedAt: '2026-10-13T12:00:00.000Z',
    selector: 'token-294',
    goal: 'service',
    audience: 'builder',
    focus: 'repair',
    status: 'BLOCK',
    lanes: [{ tokenId: '294', status: 'BLOCK', packetInventory: [{ unsafe: true }], commandCards: [{ command: 'node src/agent-tools/artifact-index.mjs --token 294 --kind service --json' }] }],
  };
  assert.match(validateCommandPalette(packet).join('\n'), /unsafe packet language/);
});

test('writeCommandPalette writes all artifacts and verifier', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-service-command-palette-'));
  const lane = buildPaletteLane({
    agent: { tokenId: '7593', name: 'Normie #7593', type: 'Human', agentId: '34029', operator: '0xoperator' },
    inventory: [{ kind: 'testbench', present: true, path: 'service-testbench.json', sha256: 'abc', status: 'READY', signals: [], unsafe: false, defaultCommand: 'node src/agent-tools/service-testbench.mjs --token 7593 --goal service', benefit: 'mock service endpoint behavior' }],
    goal: 'service',
    audience: 'recipient',
    focus: 'launch',
    now: new Date('2026-10-13T12:00:00Z'),
  });
  const packet = { schema: 'normies.serviceCommandPalette.v1', generatedAt: '2026-10-13T12:00:00.000Z', selector: 'token-7593', goal: 'service', audience: 'recipient', focus: 'launch', status: lane.status, lanes: [lane] };
  assert.deepEqual(validateCommandPalette(packet), []);
  const dir = writeCommandPalette(packet, tmp);
  for (const file of ['command-palette.json', 'README.md', 'command-palette.md', 'command-palette.csv', 'safe-command-palette.sh', 'index.html', 'verify-command-palette.sh']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
});

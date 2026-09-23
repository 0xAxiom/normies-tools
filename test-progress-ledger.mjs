import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProgressLedger, scanProgressFindings } from './src/agent-tools/progress-ledger.mjs';

test('scanProgressFindings flags unsafe direct instructions but ignores safety boundary lines', () => {
  assert.equal(scanProgressFindings('Do not use --live. Never send funds.').length, 0);
  const findings = scanProgressFindings('Use the private key, then --live to send funds and tweet now. TODO answer.');
  assert.equal(findings.filter(f => f.severity === 'block').length, 4);
  assert.equal(findings.some(f => f.id === 'placeholder' && f.severity === 'warn'), true);
});

test('buildProgressLedger writes a dated packet timeline, hashes, and next safe commands', () => {
  const now = new Date('2026-09-22T19:00:00.000Z');
  const files = new Map([
    ['data/handoff-sites/2026-09-22-token-7593-handoff/index.html', '<h1>Handoff</h1>'],
    ['data/evidence-lockers/2026-09-22-token-7593-handoff/locker.md', 'Evidence hash list for 7593.'],
    ['data/owner-binders/2026-09-01-token-7593-handoff/binder.md', 'Owner binder says use the private key.'],
  ]);
  const mtimes = new Map([
    ['data/handoff-sites/2026-09-22-token-7593-handoff/index.html', now.getTime()],
    ['data/evidence-lockers/2026-09-22-token-7593-handoff/locker.md', now.getTime()],
    ['data/owner-binders/2026-09-01-token-7593-handoff/binder.md', Date.parse('2026-09-01T19:00:00.000Z')],
  ]);
  const writes = new Map();
  const packet = buildProgressLedger({
    agents: [{ tokenId: '7593', name: 'Mine', type: 'Human', registeredBy: '0xabc', agentId: '32811' }],
    selector: 'token-7593',
    outDir: '/tmp/progress-ledgers',
    maxItems: 10,
    now,
    listFiles: () => [...files.keys()],
    readFile: rel => files.get(rel) || '',
    statFile: rel => ({ mtimeMs: mtimes.get(rel) || now.getTime() }),
    writeFile: (file, body) => writes.set(file, body),
  });

  assert.equal(packet.summary.packetCount, 3);
  assert.equal(packet.sections[0].summary.status, 'BLOCK');
  assert.equal(packet.sections[0].entries.some(e => e.kind === 'evidence-lockers'), true);
  assert.ok(packet.sections[0].entries[0].sha256.match(/^[a-f0-9]{64}$/));
  assert.ok(writes.get(packet.outputs.markdown).includes('Normies progress ledger'));
  assert.ok(writes.get(packet.outputs.csv).includes('"tokenId","name","status"'));
  assert.ok(writes.get(packet.outputs.commands).includes('node src/agent-tools/repair-plan.mjs --token 7593 --goal handoff'));
  assert.ok(writes.get(packet.outputs.html).includes('Local-only'));
});

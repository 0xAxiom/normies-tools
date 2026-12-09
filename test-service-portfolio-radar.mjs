import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioRadar, validatePortfolioRadar } from './src/agent-tools/service-portfolio-radar.mjs';

const source = (file, packet) => ({ file, packet, generatedAt: packet.generatedAt, sha256: 'a'.repeat(64) });

function packets() {
  const triage = { schema: 'normies.servicePortfolioTriage.v1', generatedAt: '2026-12-09T16:00:00.000Z', tickets: [
    { rank: 1, tokenId: '7593', severity: 'P0', owner: 'operator', route: 'owner-review', issue: 'missing evidence', safeCommand: 'node src/agent-tools/service-portfolio-triage.mjs --help' },
    { rank: 2, tokenId: '294', severity: 'P1', owner: 'operator', route: 'operator-review', issue: 'rerun verifier', safeCommand: 'node src/agent-tools/service-portfolio-triage.mjs --help' }
  ] };
  const alerts = { schema: 'normies.servicePortfolioAlerts.v1', generatedAt: '2026-12-09T16:05:00.000Z', alerts: [
    { tokenId: '7593', severity: 'BLOCK', kind: 'persistent-block', title: 'Lane #7593 remains blocked', detail: 'Evidence is incomplete.', nextVerb: 'inspect the blocker for token 7593' }
  ] };
  return { triage: source('triage.json', triage), alerts: source('alerts.json', alerts) };
}

test('opens an evidence-ranked radar from triage and alerts', () => {
  const packet = buildPortfolioRadar({ ...packets(), owner: 'melted', now: new Date('2026-12-09T16:10:00.000Z') });
  assert.equal(packet.schema, 'normies.servicePortfolioRadar.v1');
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.rows[0].tokenId, '7593');
  assert.equal(packet.rows[0].severity, 'BLOCK');
  assert.equal(packet.summary.lanes, 2);
  assert.deepEqual(validatePortfolioRadar(packet), []);
});

test('fails closed on unsafe radar commands', () => {
  const packet = { schema: 'normies.servicePortfolioRadar.v1', localOnly: true, boundary: 'Offline only. Not live authority.', sources: { triage: { sha256: 'a'.repeat(64) }, alerts: { sha256: 'b'.repeat(64) } }, rows: [{ tokenId: '1', severity: 'P0', issue: 'x', nextVerb: 'cast send now' }], safeCommands: [] };
  assert.match(validatePortfolioRadar(packet).join('\n'), /unsafe radar row/);
});

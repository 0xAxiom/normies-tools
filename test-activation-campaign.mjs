import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildActivationCampaign, parseArgs, validateActivationCampaign, writeActivationCampaign } from './src/agent-tools/activation-campaign.mjs';

test('parses token list and rejects unsafe selectors', () => {
  assert.deepEqual(parseArgs(['--tokens', '7593,8474,7593', '--operator', 'owner']), {
    root: path.resolve('data'), out: path.resolve('data/activation-campaigns'), tokens: ['7593', '8474'], operator: 'owner', json: false, help: false
  });
  assert.throws(() => parseArgs(['--tokens', '7593,abc']), /numeric token IDs/);
  assert.throws(() => parseArgs(['--operator', 'owner']), /--tokens requires/);
});

test('builds a campaign with cached and missing identity routes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-activation-campaign-'));
  fs.mkdirSync(path.join(root, 'agent-cards'));
  fs.writeFileSync(path.join(root, 'agent-cards', '7593.json'), JSON.stringify({ name: 'Test Normie', type: 'Human', tagline: 'Local builder', personalityTraits: ['calm', 'precise'] }));
  const packet = buildActivationCampaign({ root, tokens: ['7593', '999999'], operator: 'owner', now: new Date('2026-12-20T20:00:00.000Z') });
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.cached, 1);
  assert.equal(packet.summary.missing, 1);
  assert.equal(packet.routes[0].phase, 'review');
  assert.equal(packet.routes[1].phase, 'inspect');
  assert.equal(validateActivationCampaign(packet).length, 0);
});

test('writes a portable campaign and rejects active authority wording', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-activation-campaign-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-activation-campaign-out-'));
  const packet = buildActivationCampaign({ root, tokens: ['7593'], now: new Date('2026-12-20T20:00:00.000Z') });
  const dir = writeActivationCampaign(packet, out);
  assert.ok(fs.existsSync(path.join(dir, 'activation-campaign.json')));
  assert.ok(fs.existsSync(path.join(dir, 'verify-activation-campaign.sh')));
  const bad = { ...packet, boundary: 'This packet authorizes wallet operations.' };
  assert.ok(validateActivationCampaign(bad).some(error => /boundary/i.test(error)));
});

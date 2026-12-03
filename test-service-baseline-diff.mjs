import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diffBaselines, validateDiff, writeDiff } from './src/agent-tools/service-baseline-diff.mjs';

const hash = n => String(n).padStart(64, '0');
function lane(tokenId, status, packetStatus = status, packetHash = hash(tokenId)) {
  return { tokenId: String(tokenId), name: `Normie #${tokenId}`, status, sha256: hash(Number(tokenId) + 10), packets: [{ kind: 'release', status: packetStatus, sha256: packetHash, stale: false, unsafe: false }] };
}
function baseline(lanes, selector) {
  return { schema: 'normies.serviceFleetBaseline.v1', generatedAt: '2026-12-03T16:00:00.000Z', selector, status: 'READY', localOnly: true, lanes, boundary: 'Offline local baseline only. It grants no wallet or signer authority.' };
}

test('baseline diff classifies added, improved, regressed, removed, and unchanged lanes', () => {
  const before = baseline([lane(7593, 'BLOCK', 'BLOCK'), lane(294, 'READY'), lane(3837, 'READY')], 'before');
  const after = baseline([lane(7593, 'READY', 'READY', hash(99)), lane(294, 'READY'), lane(9524, 'REVIEW')], 'after');
  const packet = diffBaselines(before, after, new Date('2026-12-03T17:00:00.000Z'));
  assert.equal(packet.status, 'REVIEW');
  assert.equal(packet.summary.improved, 1);
  assert.equal(packet.summary.unchanged, 1);
  assert.equal(packet.summary.removed, 1);
  assert.equal(packet.summary.added, 1);
  assert.deepEqual(validateDiff(packet), []);
  assert.equal(packet.lanes.find(x => x.tokenId === '7593').packetChanges[0].change, 'IMPROVED');
});

test('baseline diff preserves packet-level evidence changes when lane status stays equal', () => {
  const before = baseline([lane(7593, 'READY', 'READY', hash(1))], 'before');
  const after = baseline([lane(7593, 'READY', 'READY', hash(2))], 'after');
  const packet = diffBaselines(before, after);
  assert.equal(packet.summary.changed, 1);
  assert.equal(packet.lanes[0].change, 'CHANGED');
  assert.equal(packet.lanes[0].packetChanges[0].beforeHash, hash(1));
  assert.equal(packet.lanes[0].packetChanges[0].afterHash, hash(2));
});

test('baseline diff writes portable artifacts and executable verifier', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-baseline-diff-'));
  const packet = diffBaselines(baseline([lane(7593, 'READY')], 'before'), baseline([lane(7593, 'READY')], 'after'));
  const dir = writeDiff(packet, out);
  for (const file of ['baseline-diff.json', 'baseline-diff.md', 'baseline-diff.csv', 'index.html', 'verify-diff.sh']) assert.equal(fs.existsSync(path.join(dir, file)), true, file);
  assert.equal(fs.statSync(path.join(dir, 'verify-diff.sh')).mode & 0o111, 0o111);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInventory, parseArgs, validateInventory } from './src/agent-tools/service-evidence-inventory.mjs';

test('parseArgs requires one selector and validates freshness', () => {
  assert.throws(() => parseArgs([]), /Choose a selector/);
  assert.throws(() => parseArgs(['--token', '10000']), /0 to 9999/);
  assert.throws(() => parseArgs(['--recent', '0']), /1 to 100/);
  assert.throws(() => parseArgs(['--token', '7593', '--recent', '2']), /exactly one selector/);
  const opts = parseArgs(['--token', '7593', '--max-age-days', '14', '--json']);
  assert.equal(opts.token, '7593');
  assert.equal(opts.maxAgeDays, 14);
  assert.equal(opts.json, true);
});

test('buildInventory produces a bounded lane for a missing token', () => {
  const inventory = buildInventory({ tokenIds: ['9999'], now: new Date('2026-11-25T16:00:00Z'), maxAgeDays: 30 });
  assert.equal(inventory.schema, 'normies.serviceEvidenceInventory.v1');
  assert.equal(inventory.lanes.length, 1);
  assert.equal(inventory.lanes[0].tokenId, '9999');
  assert.equal(inventory.lanes[0].status, 'REVIEW');
  assert.ok(inventory.lanes[0].summary.missing > 0);
  assert.match(inventory.lanes[0].nextVerb, /generate missing/);
});

test('validateInventory fails closed on invalid hashes and live authority', () => {
  const inventory = buildInventory({ tokenIds: ['9999'] });
  assert.deepEqual(validateInventory(inventory), []);
  const bad = structuredClone(inventory);
  bad.lanes[0].packets[0].source = 'data/fake.json';
  bad.lanes[0].packets[0].sha256 = 'bad';
  assert.match(validateInventory(bad).join(';'), /bad hash/);
  bad.lanes[0].packets[0].unsafe = true;
  bad.lanes[0].packets[0].status = 'READY';
  assert.match(validateInventory(bad).join(';'), /unsafe packet not blocked/);
});

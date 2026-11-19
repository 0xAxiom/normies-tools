import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildSearch, parseArgs, validateSearch, writeSearch } from './src/agent-tools/service-evidence-search.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-evidence-search-'));
  const write = (rel, value, mtime) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
    fs.utimesSync(file, new Date(mtime), new Date(mtime));
  };
  write('service-risk-registers/token-7593/risk-register.json', { schema: 'risk', status: 'REVIEW', risks: [{ id: 'R1' }] }, '2026-11-18T08:00:00Z');
  write('service-release-rooms/token-7593/release-room.json', { schema: 'release', status: 'READY' }, '2026-11-18T08:00:00Z');
  write('service-risk-registers/token-294/risk-register.json', { schema: 'risk', status: 'BLOCK', command: 'cast send 0xdead' }, '2026-11-01T08:00:00Z');
  return root;
}

test('parseArgs requires exactly one useful selector and preserves filters', () => {
  assert.deepEqual(parseArgs(['--token', '7593', '--status', 'REVIEW', '--kind', 'risk', '--json']), {
    token: '7593', recent: null, status: 'REVIEW', kind: 'risk', staleDays: 30, out: null, json: true, help: false,
  });
  assert.deepEqual(parseArgs([]).token, null);
});

test('buildSearch ranks blocked and stale evidence while retaining unsafe findings', () => {
  const dataDir = fixture();
  const result = buildSearch({ dataDir, token: null, recent: null, status: null, kind: null, now: new Date('2026-11-19T08:00:00Z'), staleDays: 7 });
  assert.equal(result.schema, 'normies.serviceEvidenceSearch.v1');
  assert.equal(result.summary.matches, 3);
  assert.equal(result.records[0].status, 'BLOCK');
  assert.equal(result.records[0].unsafe, true);
  assert.equal(result.records[1].status, 'REVIEW');
  assert.equal(result.records[1].stale, false);
  assert.deepEqual(validateSearch(result), []);
});

test('filters and writes a portable search packet with verifier', () => {
  const dataDir = fixture();
  const result = buildSearch({ dataDir, token: '7593', status: 'REVIEW', kind: null, now: new Date('2026-11-19T08:00:00Z'), staleDays: 7 });
  assert.equal(result.summary.matches, 1);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'normies-evidence-search-out-'));
  const dir = writeSearch(result, out);
  assert.ok(fs.existsSync(path.join(dir, 'evidence-search.json')));
  const verify = spawnSync('sh', ['verify-evidence-search.sh'], { cwd: dir, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stderr);
});

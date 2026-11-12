import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { contractFromFiles, parseArgs, validateContract } from './src/agent-tools/service-consumer-contract.mjs';

const ROOT = process.cwd();
const DATA = path.join(ROOT, 'data');

test('parseArgs requires exactly one selector', () => {
  assert.throws(() => parseArgs([]), /Choose exactly one selector/);
  assert.throws(() => parseArgs(['--token', '7593', '--client', 'kit.json']), /Choose exactly one selector/);
  assert.equal(parseArgs(['--token', '7593']).token, '7593');
  assert.equal(parseArgs(['--client', 'kit.json']).client.endsWith('/kit.json'), true);
});

test('contractFromFiles assembles fields, cases, hashes, and boundary', () => {
  const files = {
    client: path.join(DATA, 'service-client-kits/2026-10-03-token-7593-service-builder-service-client-kit/client-kit.json'),
    receipt: path.join(DATA, 'service-receipt-studios/2026-10-02-token-7593-service-builder-service-receipts/receipt-studio.json'),
    testbench: path.join(DATA, 'service-testbenches/2026-10-02-token-7593-service-builder-service-testbench/testbench.json'),
    fixtures: path.join(DATA, 'service-client-kits/2026-10-03-token-7593-service-builder-service-client-kit/receipt-fixtures.json'),
    request: path.join(DATA, 'service-client-kits/2026-10-03-token-7593-service-builder-service-client-kit/request-examples.json'),
  };
  const contract = contractFromFiles(files, new Date('2026-11-12T16:43:00.000Z'));
  assert.equal(contract.schema, 'normies.serviceConsumerContract.v1');
  assert.equal(contract.tokenId, '7593');
  assert.equal(contract.testCases.length, 3);
  assert.deepEqual(validateContract(contract), []);
});

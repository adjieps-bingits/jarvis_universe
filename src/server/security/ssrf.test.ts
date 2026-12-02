import assert from 'node:assert/strict';
import test from 'node:test';
import { isPrivateOrReservedIp, validateExternalUrl } from './ssrf';

test('identifies private, loopback, link-local, and metadata IPs', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('172.16.1.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
});

test('blocks localhost and metadata endpoints via validateExternalUrl', async () => {
  const r1 = await validateExternalUrl('http://localhost:3000/api/secrets', { skipDnsLookup: true });
  assert.equal(r1.valid, false);

  const r2 = await validateExternalUrl('http://169.254.169.254/latest/meta-data', { skipDnsLookup: true });
  assert.equal(r2.valid, false);

  const r3 = await validateExternalUrl('ftp://example.com/file', { skipDnsLookup: true });
  assert.equal(r3.valid, false);

  const r4 = await validateExternalUrl('https://api.open-meteo.com/v1/forecast', { skipDnsLookup: true });
  assert.equal(r4.valid, true);
});

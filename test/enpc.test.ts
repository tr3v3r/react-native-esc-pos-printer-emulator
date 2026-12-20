import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reply } from '../src/enpc.ts';
import { createIdentity, ipv4ToInt } from '../src/printer.ts';

const identity = createIdentity('TM-m30III', 'X6ZE000001');
const ctx = (portOwner = 0) => ({
  identity,
  portOwner,
  network: { address: ipv4ToInt('127.0.0.1'), mask: ipv4ToInt('255.0.0.0'), gateway: 0 },
});
const query = (deviceType: number, func: number) =>
  Buffer.from([...Buffer.from('EPSONQ'), deviceType, 0, func >> 8, func & 0xff, 0, 0, 0, 0]);

test('answers the discovery broadcast with the MAC at data offset 40', () => {
  const r = reply(query(0, 0x0000), ctx())!;
  assert.equal(r.subarray(0, 6).toString(), 'EPSONq');
  assert.deepEqual([...r.subarray(14 + 40, 14 + 46)], identity.macAddress);
  assert.equal(r.subarray(14, 20).toString(), 'UB-E04');
});

test('reports the model name at data offset 42 of function 1', () => {
  const r = reply(query(3, 0x0001), ctx())!;
  assert.equal(r.subarray(14 + 42, 14 + 42 + 9).toString(), 'TM-m30III');
  assert.equal(r.readUInt16BE(12), 170);
});

test('reports a static address in the network settings', () => {
  const r = reply(query(0, 0x0010), ctx())!;
  assert.equal(r[14], 0x01);
  assert.deepEqual([...r.subarray(14 + 9, 14 + 13)], [127, 0, 0, 1]);
});

test('declines secure print and unknown functions', () => {
  assert.equal(reply(query(3, 0x0131), ctx())!.readUInt16BE(10), 0xffff);
  assert.equal(reply(query(3, 0x0999), ctx())!.readUInt16BE(10), 0xffff);
});

test('reports the print-port owner, 0.0.0.0 when idle', () => {
  assert.deepEqual([...reply(query(3, 0x0017), ctx())!.subarray(14)], [0, 0, 0, 0]);
  assert.deepEqual([...reply(query(3, 0x0017), ctx(ipv4ToInt('192.168.1.5')))!.subarray(14)], [192, 168, 1, 5]);
});

test('ignores non-ENPC datagrams', () => {
  assert.equal(reply(Buffer.from('hello world!!!'), ctx()), null);
});

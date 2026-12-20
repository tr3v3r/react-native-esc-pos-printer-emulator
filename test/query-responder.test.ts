import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdentity } from '../src/printer.ts';
import { respond } from '../src/query-responder.ts';

const identity = createIdentity('TM-m30III', 'X6ZE000001');
const hex = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'hex');
const replies = (data: Buffer) => respond(data, identity).replies.map((r) => r.toString('hex'));

// Byte sequences captured from Epson ePOS SDK 2.39.0 (iOS) connecting to the emulator.
test('answers the SDK connect sequence', () => {
  assert.deepEqual(replies(hex('10 04 01')), ['16']);
  assert.deepEqual(
    replies(hex('1b 3d 01 1d 61 ff 1b 3d 01 1d 28 45 02 00 06 03 1d 49 6e 1b 3d 01 1d 28 45 02 00 06 0b')),
    ['1400000f', '3727331f3600', '3d6e00', '372731311f3000'],
  );
  assert.deepEqual(replies(hex('10 14 08 01 03 14 01 06 02 08')), ['372500']);
});

test('echoes the GS ( H process ID that ends each job and keeps the content', () => {
  const result = respond(Buffer.concat([Buffer.from('Hi\n'), hex('1d 28 48 06 00 30 30 31 32 33 34')]), identity);
  assert.deepEqual(result.replies.map((r) => r.toString('hex')), ['37223132333400']);
  assert.equal(result.content.toString(), 'Hi\n');
});

test('keeps a query split across chunks pending', () => {
  const first = respond(hex('41 1d 28 48 06'), identity);
  assert.equal(first.content.toString(), 'A');
  assert.equal(first.pending.toString('hex'), '1d284806');
  const second = respond(Buffer.concat([first.pending, hex('00 30 30 41 42 43 44')]), identity);
  assert.deepEqual(second.replies.map((r) => r.toString('hex')), ['37224142434400']);
});

test('does not answer query-like bytes inside raster image data', () => {
  // GS v 0, 1 byte wide, 3 rows: the rows contain DLE EOT 1
  const image = hex('1d 76 30 00 01 00 03 00 10 04 01');
  const result = respond(image, identity);
  assert.deepEqual(result.replies, []);
  assert.equal(result.content.toString('hex'), image.toString('hex'));
});

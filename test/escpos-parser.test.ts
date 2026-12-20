import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EscPosParser, type Block } from '../src/escpos-parser.ts';

const parse = (...chunks: Buffer[]): Block[] => {
  const p = new EscPosParser();
  for (const c of chunks) p.feed(c);
  return p.finish();
};
const b = (...bytes: (number | string)[]) =>
  Buffer.concat(bytes.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : Buffer.from([x]))));

test('parses styled, aligned and sized text', () => {
  const blocks = parse(b(0x1b, 0x40, 0x1b, 0x61, 1, 0x1d, 0x21, 0x22, 'BIG', 0x0a, 0x1b, 0x45, 1, 0x1b, 0x2d, 1, 'bold', 0x0a));
  assert.deepEqual(blocks.map((x) => x.type === 'line' && [x.align, x.runs[0].text, x.runs[0].width, x.runs[0].bold]), [
    ['center', 'BIG', 3, false],
    ['center', 'bold', 3, true], // GS ! size persists across lines
  ]);
});

test('handles a command split across chunks', () => {
  const blocks = parse(b('a', 0x1b), b(0x45), b(1, 'b', 0x0a));
  assert.ok(blocks[0].type === 'line');
  assert.deepEqual(blocks[0].runs.map((r) => [r.text, r.bold]), [['a', false], ['b', true]]);
});

test('decodes raster images, barcodes, QR codes and cuts', () => {
  const blocks = parse(
    b(0x1d, 0x76, 0x30, 0, 1, 0, 2, 0, 0xff, 0x00),
    b(0x1d, 0x6b, 72, 7, 'Test123'),
    b(0x1d, 0x28, 0x6b, 10, 0, 0x31, 0x50, 0x30, 'Test123', 0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30),
    b(0x1d, 0x56, 0x41, 0),
  );
  assert.deepEqual(blocks.map((x) => x.type), ['image', 'barcode', 'qrcode', 'cut']);
  assert.deepEqual(blocks[0], { type: 'image', align: 'left', width: 8, height: 2, data: Buffer.from([0xff, 0]).toString('base64') });
  assert.deepEqual(blocks[1], { type: 'barcode', align: 'left', symbology: 'CODE93', data: 'Test123' });
  assert.deepEqual(blocks[2], { type: 'qrcode', align: 'left', data: 'Test123' });
});

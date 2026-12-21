import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STATE, createIdentity, type PrinterState } from '../src/printer.ts';
import { asbStatus, respond } from '../src/query-responder.ts';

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

const state = (s: Partial<PrinterState>): PrinterState => ({ ...DEFAULT_STATE, ...s });
const statusReplies = (data: Buffer, s: Partial<PrinterState>) =>
  respond(data, identity, state(s)).replies.map((r) => r.toString('hex'));
const DLE_EOT_1_TO_4 = hex('10 04 01 10 04 02 10 04 03 10 04 04');

test('reports cover open as offline in real-time status and ASB', () => {
  assert.deepEqual(statusReplies(DLE_EOT_1_TO_4, { coverOpen: true }), ['1e', '16', '12', '12']);
  assert.deepEqual(asbStatus(state({ coverOpen: true })), [0x3c, 0x00, 0x00, 0x0f]);
});

test('reports paper near end and paper end', () => {
  assert.deepEqual(statusReplies(DLE_EOT_1_TO_4, { paper: 'near-end' }), ['16', '12', '12', '1e']);
  assert.deepEqual(asbStatus(state({ paper: 'near-end' })), [0x14, 0x00, 0x03, 0x0f]);
  assert.deepEqual(statusReplies(DLE_EOT_1_TO_4, { paper: 'empty' }), ['1e', '32', '12', '7e']);
  assert.deepEqual(asbStatus(state({ paper: 'empty' })), [0x1c, 0x00, 0x0f, 0x0f]);
});

test('reports a printer switched offline', () => {
  assert.deepEqual(statusReplies(hex('10 04 01'), { online: false }), ['1e']);
  assert.deepEqual(statusReplies(hex('1d 61 ff'), { online: false }), ['1c00000f']);
});

test('does not echo the process ID while the printer cannot print', () => {
  const job = hex('1d 28 48 06 00 30 30 31 32 33 34');
  for (const s of [{ coverOpen: true }, { paper: 'empty' as const }, { online: false }]) {
    const result = respond(job, identity, state(s));
    assert.deepEqual(result.replies, []);
    assert.equal(result.jobEnded, true);
  }
  assert.deepEqual(statusReplies(job, { paper: 'near-end' }), ['37223132333400']);
});

test('reports Automatic Status Back being enabled and disabled', () => {
  assert.equal(respond(hex('1d 61 ff'), identity).asbEnabled, true);
  assert.equal(respond(hex('1d 61 00'), identity).asbEnabled, false);
  assert.equal(respond(hex('10 04 01'), identity).asbEnabled, undefined);
});

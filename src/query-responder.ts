import { DEFAULT_STATE, isOffline, printBlocker, type PrinterIdentity, type PrinterState } from './printer.ts';

/**
 * Answers the ESC/POS queries an Epson TM printer answers on its print socket,
 * reporting the simulated state (online, cover, paper).
 *
 * The ePOS SDK's connect sequence enables Automatic Status Back, asks for status
 * and configuration, and waits for each reply; after each job it sends `GS ( H`
 * and waits for the process-ID echo before reporting the print as finished.
 * Queries are answered and removed; what remains is the printable content.
 *
 * Byte layouts follow the MIT-licensed Thermal Printer Simulator
 * (github.com/mertizci/thermal-printer-simulator), see THIRD_PARTY_NOTICES.md.
 */

export interface ResponderResult {
  replies: Buffer[];
  content: Buffer;
  /** A query cut off at the end of the chunk; prepend it to the next chunk. */
  pending: Buffer;
  /** Set when the chunk enabled (`GS a n`, n ≠ 0) or disabled Automatic Status Back. */
  asbEnabled?: boolean;
  /** The chunk contained `GS ( H` (process ID), which the SDK sends at the end of every job. */
  jobEnded: boolean;
}

const EXTENDED_ASB = [0x39, 0x41, 0x40, 0x00];

/** The 4-byte Automatic Status Back the printer sends when enabled and whenever its status changes. */
export function asbStatus(state: PrinterState): number[] {
  const paper = (state.paper === 'ok' ? 0 : 0x03) | (state.paper === 'empty' ? 0x0c : 0);
  return [
    0x14 | (isOffline(state) ? 0x08 : 0) | (state.coverOpen ? 0x20 : 0), // drawer pin high, fixed bit 4
    0x00, // no mechanical, cutter or unrecoverable errors
    paper, // bits 0-1 near end, bits 2-3 paper end
    0x0f,
  ];
}

/** DLE EOT n real-time status. */
function realTimeStatus(n: number, state: PrinterState): number {
  switch (n) {
    case 2: // offline cause
      return 0x12 | (state.coverOpen ? 0x04 : 0) | (state.paper === 'empty' ? 0x20 : 0);
    case 3: // error cause
      return 0x12;
    case 4: // roll paper sensor
      return 0x12 | (state.paper === 'ok' ? 0 : 0x0c) | (state.paper === 'empty' ? 0x60 : 0);
    default: // printer status
      return 0x16 | (isOffline(state) ? 0x08 : 0);
  }
}

type Reply = (identity: PrinterIdentity, state: PrinterState) => number[];
type Match =
  | { kind: 'complete'; length: number; reply?: Reply; asb?: boolean; jobEnd?: boolean }
  /** A printable command whose binary payload must not be scanned for queries. */
  | { kind: 'passthrough'; length: number }
  | { kind: 'incomplete' }
  | { kind: 'none' };

const NONE: Match = { kind: 'none' };
const INCOMPLETE: Match = { kind: 'incomplete' };

export function respond(data: Buffer, identity: PrinterIdentity, state: PrinterState = DEFAULT_STATE): ResponderResult {
  const replies: Buffer[] = [];
  const content: number[] = [];
  let pending: Buffer = Buffer.alloc(0);
  let asbEnabled: boolean | undefined;
  let jobEnded = false;
  let i = 0;
  while (i < data.length) {
    const m = match(data, i);
    if (m.kind === 'complete') {
      if (m.asb !== undefined) asbEnabled = m.asb;
      if (m.jobEnd) jobEnded = true;
      if (m.reply) {
        const bytes = m.reply(identity, state);
        if (bytes.length > 0) replies.push(Buffer.from(bytes));
      }
      i += m.length;
    } else if (m.kind === 'passthrough') {
      for (let k = 0; k < m.length; k++) content.push(data[i + k]);
      i += m.length;
    } else if (m.kind === 'incomplete') {
      pending = Buffer.from(data.subarray(i));
      break;
    } else {
      content.push(data[i]);
      i += 1;
    }
  }
  return { replies, content: Buffer.from(content), pending, jobEnded, ...(asbEnabled !== undefined && { asbEnabled }) };
}

function match(data: Buffer, start: number): Match {
  const t = (k: number) => data[start + k];
  const available = data.length - start;
  const need = (n: number, reply?: Reply, asb?: boolean): Match =>
    available >= n ? { kind: 'complete', length: n, reply, asb } : INCOMPLETE;
  const lengthAt = (k: number) => t(k) | (t(k + 1) << 8);
  const pass = (n: number): Match => (available >= n ? { kind: 'passthrough', length: n } : INCOMPLETE);

  switch (t(0)) {
    case 0x10: // DLE
      if (available < 2) return INCOMPLETE;
      if (t(1) === 0x04) return need(3, (_, state) => [realTimeStatus(t(2), state)]); // DLE EOT n
      if (t(1) === 0x14) {
        // DLE DC4 fn
        if (available < 3) return INCOMPLETE;
        switch (t(2)) {
          case 0x07: // transmit specified status
            return need(4, (_, state) => {
              if (t(3) === 1) return asbStatus(state);
              if (t(3) === 2) return EXTENDED_ASB;
              return [0x37, 0x23, 0x30, 0x00];
            });
          case 0x08: // clear buffers
            return need(10, () => [0x37, 0x25, 0x00]);
          case 0x06:
            return need(12, () => [0x37, 0x5c, 0x30, 0x00]);
          default:
            return NONE; // fn 1 (pulse) etc. are printable/peripheral commands
        }
      }
      return NONE;
    case 0x1b:
      if (available < 2) return INCOMPLETE;
      if (t(1) === 0x3d) return need(3); // ESC = n: select peripheral device
      if (t(1) === 0x2a) {
        // ESC * m nL nH d1…dk: bit image
        if (available < 5) return INCOMPLETE;
        const columns = lengthAt(3);
        return pass(5 + columns * (t(2) >= 32 ? 3 : 1));
      }
      return NONE;
    case 0x1c: // FS ( e: extended ASB
      if (available < 3) return INCOMPLETE;
      if (t(1) !== 0x28 || t(2) !== 0x65) return NONE;
      if (available < 5) return INCOMPLETE;
      {
        const length = lengthAt(3);
        return need(5 + length, () => (length >= 2 && t(5) === 0x33 && t(6) !== 0 ? EXTENDED_ASB : []));
      }
    case 0x1d: // GS
      if (available < 2) return INCOMPLETE;
      switch (t(1)) {
        case 0x49: // GS I n
          return need(3, (identity) => printerId(t(2), identity));
        case 0x72: // GS r n
          return need(3, () => [0x00]);
        case 0x61: // GS a n: enable ASB
          return need(3, (_, state) => (t(2) !== 0 ? asbStatus(state) : []), available >= 3 && t(2) !== 0);
        case 0x76: // GS v 0 m xL xH yL yH d1…dk: raster bit image
          if (available < 8) return INCOMPLETE;
          return pass(8 + lengthAt(4) * lengthAt(6));
        case 0x38: // GS 8 L p1 p2 p3 p4 …: graphics data with 32-bit length
          if (available < 7) return INCOMPLETE;
          if (t(2) !== 0x4c) return NONE;
          return pass(7 + (t(3) | (t(4) << 8) | (t(5) << 16) | (t(6) << 24)));
        case 0x6b: {
          // GS k m: barcode; function B (m >= 65) is length-prefixed
          if (available < 4) return INCOMPLETE;
          if (t(2) >= 65) return pass(4 + t(3));
          return NONE;
        }
        case 0x28: {
          if (available < 3) return INCOMPLETE;
          if (available < 5) return INCOMPLETE;
          const length = lengthAt(3);
          if (t(2) !== 0x45 && t(2) !== 0x48) return pass(5 + length); // GS ( L/k/… payloads
          if (t(2) === 0x45) {
            // GS ( E fn 6: transmit customize value a
            return need(5 + length, () => {
              if (length < 2 || t(5) !== 0x06) return [];
              const a = t(6);
              return [0x37, 0x27, ...Buffer.from(String(a)), 0x1f, ...Buffer.from(a === 3 ? '6' : '0'), 0x00];
            });
          }
          // GS ( H fn 48: process ID response, sent after the job has printed (never, while it can't print)
          if (available < 5 + length) return INCOMPLETE;
          const processId = length === 6 && t(5) === 0x30;
          return {
            kind: 'complete',
            length: 5 + length,
            jobEnd: processId,
            reply: (_, state) => (processId && !printBlocker(state) ? [0x37, 0x22, t(7), t(8), t(9), t(10), 0x00] : []),
          };
        }
        default:
          return NONE;
      }
    default:
      return NONE;
  }
}

function printerId(n: number, identity: PrinterIdentity): number[] {
  const text = (s: string) => [0x5f, ...Buffer.from(s, 'ascii'), 0x00];
  switch (n) {
    case 1: case 49: return [0x20]; // model ID
    case 2: case 50: return [0x02]; // type ID: cutter present
    case 3: case 51: return [0x00]; // version ID
    case 33: return [0x3d, 0x21, 0x00, 0x00, 0x00, 0x00];
    case 36: return text('155');
    case 65: case 97: return text(identity.firmwareVersion);
    case 66: case 98: return text(identity.vendor);
    case 67: case 99: return text(identity.model);
    case 68: case 100: return text(identity.serialNumber);
    case 69: case 101: return text('EN');
    case 110: return [0x3d, 0x6e, 0x00];
    default: return text('');
  }
}

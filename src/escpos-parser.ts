export type Align = 'left' | 'center' | 'right';

export interface TextRun {
  text: string;
  bold: boolean;
  underline: boolean;
  reverse: boolean;
  width: number;
  height: number;
  font: 'A' | 'B';
}

export type Block =
  | { type: 'line'; align: Align; runs: TextRun[] }
  | { type: 'image'; align: Align; width: number; height: number; /** 1-bit rows, MSB first */ data: string }
  | { type: 'barcode'; align: Align; symbology: string; data: string }
  | { type: 'qrcode'; align: Align; data: string }
  | { type: 'cut' }
  | { type: 'pulse' };

interface State {
  bold: boolean;
  underline: boolean;
  reverse: boolean;
  width: number;
  height: number;
  font: 'A' | 'B';
  align: Align;
}

const defaultState = (): State => ({
  bold: false,
  underline: false,
  reverse: false,
  width: 1,
  height: 1,
  font: 'A',
  align: 'left',
});

const BARCODES: Record<number, string> = {
  0: 'UPC-A', 1: 'UPC-E', 2: 'EAN13', 3: 'EAN8', 4: 'CODE39', 5: 'ITF', 6: 'CODABAR',
  65: 'UPC-A', 66: 'UPC-E', 67: 'EAN13', 68: 'EAN8', 69: 'CODE39', 70: 'ITF', 71: 'CODABAR',
  72: 'CODE93', 73: 'CODE128', 74: 'GS1-128', 75: 'GS1 DataBar Omni', 76: 'GS1 DataBar Truncated',
  77: 'GS1 DataBar Limited', 78: 'GS1 DataBar Expanded', 79: 'CODE128 auto',
};

/** Parameter byte counts of fixed-length ESC / GS / FS commands this parser ignores. */
const ESC_PARAMS: Record<number, number> = {
  0x20: 1, 0x25: 1, 0x26: -1, 0x2b: 1, 0x32: 0, 0x33: 1, 0x3c: 0, 0x3d: 1, 0x3f: 1, 0x44: -2,
  0x47: 1, 0x48: 1, 0x4a: 1, 0x4b: 1, 0x4c: 0, 0x52: 1, 0x53: 0, 0x54: 1, 0x55: 1, 0x56: 1,
  0x57: 8, 0x5c: 2, 0x63: 2, 0x65: 1, 0x6b: 1, 0x72: 1, 0x74: 1, 0x75: 1, 0x76: 0, 0x7b: 1,
  0x24: 2, 0x46: 1, 0x0c: 0,
};
const GS_PARAMS: Record<number, number> = {
  0x24: 2, 0x2a: -3, 0x2f: 1, 0x3a: 0, 0x42: 1, 0x43: -4, 0x45: 1, 0x48: 1, 0x49: 1, 0x4c: 2,
  0x50: 2, 0x51: -5, 0x54: 1, 0x57: 2, 0x5c: 2, 0x5e: 3, 0x61: 1, 0x62: 1, 0x63: 0, 0x66: 1,
  0x67: -6, 0x68: 1, 0x72: 1, 0x77: 1, 0x7a: -7,
};
const FS_PARAMS: Record<number, number> = {
  0x21: 1, 0x26: 0, 0x2d: 1, 0x2e: 0, 0x43: 1, 0x53: 2, 0x57: 1, 0x70: 2,
};

/**
 * Streaming ESC/POS parser. Feed it the printable content of a job (queries
 * already removed) and call `finish()` to get the receipt blocks.
 */
export class EscPosParser {
  private state = defaultState();
  private blocks: Block[] = [];
  private runs: TextRun[] = [];
  private text = '';
  private buffer: Buffer = Buffer.alloc(0);
  private qrData = '';
  private storedGraphic: { width: number; height: number; data: Buffer } | null = null;
  readonly warnings: string[] = [];

  feed(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    let i = 0;
    while (i < this.buffer.length) {
      const used = this.step(this.buffer, i);
      if (used === 0) break; // incomplete command, wait for more bytes
      i += used;
    }
    this.buffer = Buffer.from(this.buffer.subarray(i));
  }

  /** Flushes pending text and returns the blocks parsed since the last call. */
  finish(): Block[] {
    this.flushLine(false);
    const out = this.blocks;
    this.blocks = [];
    return out;
  }

  get hasContent(): boolean {
    return this.blocks.length > 0 || this.runs.length > 0 || this.text.length > 0;
  }

  /** Parses one element at `i`; returns bytes consumed, or 0 if more data is needed. */
  private step(b: Buffer, i: number): number {
    const avail = b.length - i;
    const c = b[i];
    if (c === 0x0a) {
      this.flushLine(true);
      return 1;
    }
    if (c === 0x0d || c === 0x00) return 1;
    if (c === 0x09) {
      this.text += '    ';
      return 1;
    }
    if (c === 0x1b) return this.esc(b, i, avail);
    if (c === 0x1d) return this.gs(b, i, avail);
    if (c === 0x1c) return this.fs(b, i, avail);
    if (c === 0x10) {
      // DLE DC4 fn: real-time requests (pulse, buzzer…); queries were already removed
      if (avail < 3) return 0;
      if (b[i + 1] === 0x14) {
        if (b[i + 2] === 0x01) {
          this.flushLine(false);
          this.blocks.push({ type: 'pulse' });
          return avail >= 5 ? 5 : 0;
        }
        return 3;
      }
      return 2;
    }
    if (c >= 0x20) {
      this.text += c < 0x80 ? String.fromCharCode(c) : latin1(c);
      return 1;
    }
    return 1;
  }

  private esc(b: Buffer, i: number, avail: number): number {
    if (avail < 2) return 0;
    const cmd = b[i + 1];
    const p = (k: number) => b[i + 2 + k];
    const need = (n: number) => (avail >= 2 + n ? 2 + n : 0);
    switch (cmd) {
      case 0x40: // ESC @
        this.flushLine(false);
        this.state = defaultState();
        return 2;
      case 0x21: // ESC ! n
        if (!need(1)) return 0;
        this.style({
          font: p(0) & 0x01 ? 'B' : 'A',
          bold: !!(p(0) & 0x08),
          height: p(0) & 0x10 ? 2 : 1,
          width: p(0) & 0x20 ? 2 : 1,
          underline: !!(p(0) & 0x80),
        });
        return 3;
      case 0x45: // ESC E n
        if (!need(1)) return 0;
        this.style({ bold: !!(p(0) & 1) });
        return 3;
      case 0x2d: // ESC - n
        if (!need(1)) return 0;
        this.style({ underline: p(0) === 1 || p(0) === 2 || p(0) === 0x31 || p(0) === 0x32 });
        return 3;
      case 0x4d: // ESC M n
        if (!need(1)) return 0;
        this.style({ font: p(0) === 1 || p(0) === 0x31 ? 'B' : 'A' });
        return 3;
      case 0x61: {
        // ESC a n
        if (!need(1)) return 0;
        this.flushText();
        const n = p(0) >= 0x30 ? p(0) - 0x30 : p(0);
        this.state.align = (['left', 'center', 'right'] as const)[n % 3];
        return 3;
      }
      case 0x64: // ESC d n: print and feed n lines
        if (!need(1)) return 0;
        this.flushLine(true);
        for (let k = 1; k < p(0); k++) this.blocks.push({ type: 'line', align: this.state.align, runs: [] });
        return 3;
      case 0x4a: // ESC J n: print and feed n dots
        if (!need(1)) return 0;
        this.flushLine(false);
        return 3;
      case 0x69: // ESC i / ESC m: legacy cuts
      case 0x6d:
        this.flushLine(false);
        this.blocks.push({ type: 'cut' });
        return 2;
      case 0x70: // ESC p m t1 t2: drawer pulse
        if (!need(3)) return 0;
        this.flushLine(false);
        this.blocks.push({ type: 'pulse' });
        return 5;
      case 0x2a: {
        // ESC * m nL nH d…: column bit image (rendered as placeholder size only)
        if (avail < 5) return 0;
        const cols = p(1) | (p(2) << 8);
        const len = 5 + cols * (p(0) >= 32 ? 3 : 1);
        return avail >= len ? len : 0;
      }
      case 0x28: {
        // ESC ( X pL pH …
        if (avail < 5) return 0;
        const len = 5 + (p(1) | (p(2) << 8));
        return avail >= len ? len : 0;
      }
      default: {
        const n = ESC_PARAMS[cmd];
        if (n === undefined) {
          this.warn(`unknown ESC 0x${cmd.toString(16)}`);
          return 2;
        }
        if (n < 0) return this.skipUntilNul(b, i, 2 + 1);
        return need(n) || 0;
      }
    }
  }

  private gs(b: Buffer, i: number, avail: number): number {
    if (avail < 2) return 0;
    const cmd = b[i + 1];
    const p = (k: number) => b[i + 2 + k];
    const need = (n: number) => (avail >= 2 + n ? 2 + n : 0);
    switch (cmd) {
      case 0x21: // GS ! n
        if (!need(1)) return 0;
        this.style({ width: ((p(0) >> 4) & 0x07) + 1, height: (p(0) & 0x07) + 1 });
        return 3;
      case 0x42: // GS B n
        if (!need(1)) return 0;
        this.style({ reverse: !!(p(0) & 1) });
        return 3;
      case 0x56: {
        // GS V m [n]
        if (!need(1)) return 0;
        const m = p(0);
        const len = m === 65 || m === 66 || m === 97 || m === 98 || m === 103 || m === 104 ? 4 : 3;
        if (avail < len) return 0;
        this.flushLine(false);
        this.blocks.push({ type: 'cut' });
        return len;
      }
      case 0x76: {
        // GS v 0 m xL xH yL yH d…
        if (avail < 8) return 0;
        const wBytes = p(2) | (p(3) << 8);
        const h = p(4) | (p(5) << 8);
        const len = 8 + wBytes * h;
        if (avail < len) return 0;
        this.pushImage(wBytes * 8, h, b.subarray(i + 8, i + len));
        return len;
      }
      case 0x6b: {
        // GS k m …
        if (avail < 3) return 0;
        const m = p(0);
        if (m >= 65) {
          if (avail < 4) return 0;
          const len = 4 + p(1);
          if (avail < len) return 0;
          this.pushBarcode(m, b.subarray(i + 4, i + len));
          return len;
        }
        const end = b.indexOf(0x00, i + 3);
        if (end < 0) return 0;
        this.pushBarcode(m, b.subarray(i + 3, end));
        return end + 1 - i;
      }
      case 0x28: {
        // GS ( X pL pH …
        if (avail < 5) return 0;
        const len = 5 + (p(1) | (p(2) << 8));
        if (avail < len) return 0;
        this.gsExtended(p(0), b.subarray(i + 5, i + len));
        return len;
      }
      case 0x38: {
        // GS 8 L p1-p4 …: graphics with a 32-bit length
        if (avail < 7) return 0;
        const len = 7 + (p(1) | (p(2) << 8) | (p(3) << 16) | (p(4) << 24));
        if (avail < len) return 0;
        if (p(0) === 0x4c) this.graphics(b.subarray(i + 7, i + len));
        return len;
      }
      default: {
        const n = GS_PARAMS[cmd];
        if (n === undefined) {
          this.warn(`unknown GS 0x${cmd.toString(16)}`);
          return 2;
        }
        if (n < 0) {
          this.warn(`unsupported GS 0x${cmd.toString(16)}`);
          return 2;
        }
        return need(n) || 0;
      }
    }
  }

  private fs(b: Buffer, i: number, avail: number): number {
    if (avail < 2) return 0;
    const cmd = b[i + 1];
    if (cmd === 0x28) {
      if (avail < 5) return 0;
      const len = 5 + (b[i + 3] | (b[i + 4] << 8));
      return avail >= len ? len : 0;
    }
    const n = FS_PARAMS[cmd];
    if (n === undefined) {
      this.warn(`unknown FS 0x${cmd.toString(16)}`);
      return 2;
    }
    return avail >= 2 + n ? 2 + n : 0;
  }

  private gsExtended(fn: number, data: Buffer): void {
    if (fn === 0x6b && data.length >= 3 && data[0] === 0x31) {
      // GS ( k cn=49 (QR): fn 80 stores the data, fn 81 prints it
      if (data[1] === 0x50) this.qrData = data.subarray(3).toString('latin1');
      else if (data[1] === 0x51) {
        this.flushLine(false);
        this.blocks.push({ type: 'qrcode', align: this.state.align, data: this.qrData });
      }
      return;
    }
    if (fn === 0x4c) this.graphics(data);
  }

  /** GS ( L / GS 8 L graphics: fn 112 stores a raster, fn 50 prints it. */
  private graphics(data: Buffer): void {
    const m = data[0];
    const fn = data[1];
    if (m === 0x30 && fn === 0x70 && data.length >= 10) {
      // a bx by c xL xH yL yH d…
      const width = data[6] | (data[7] << 8);
      const height = data[8] | (data[9] << 8);
      const bytes = Math.ceil(width / 8) * height;
      if (data[5] === 0x31 || data[5] === 0x34) {
        this.storedGraphic = { width, height, data: Buffer.from(data.subarray(10, 10 + bytes)) };
      }
    } else if (m === 0x30 && (fn === 0x32 || fn === 0x02) && this.storedGraphic) {
      const g = this.storedGraphic;
      this.pushImage(Math.ceil(g.width / 8) * 8, g.height, g.data);
    }
  }

  private pushImage(width: number, height: number, data: Buffer): void {
    this.flushLine(false);
    this.blocks.push({ type: 'image', align: this.state.align, width, height, data: data.toString('base64') });
  }

  private pushBarcode(m: number, data: Buffer): void {
    this.flushLine(false);
    this.blocks.push({
      type: 'barcode',
      align: this.state.align,
      symbology: BARCODES[m] ?? `type ${m}`,
      data: data.toString('latin1').replace(/^\{[ABC]/, ''),
    });
  }

  private skipUntilNul(b: Buffer, i: number, from: number): number {
    const end = b.indexOf(0x00, i + from);
    return end < 0 ? 0 : end + 1 - i;
  }

  private style(change: Partial<State>): void {
    this.flushText();
    Object.assign(this.state, change);
  }

  private flushText(): void {
    if (!this.text) return;
    const { bold, underline, reverse, width, height, font } = this.state;
    this.runs.push({ text: this.text, bold, underline, reverse, width, height, font });
    this.text = '';
  }

  /** Ends the current line; `force` emits an empty line when nothing was printed (LF on blank). */
  private flushLine(force: boolean): void {
    this.flushText();
    if (this.runs.length === 0 && !force) return;
    this.blocks.push({ type: 'line', align: this.state.align, runs: this.runs });
    this.runs = [];
  }

  private warn(message: string): void {
    if (this.warnings.length < 50) this.warnings.push(message);
  }
}

function latin1(c: number): string {
  return Buffer.from([c]).toString('latin1');
}

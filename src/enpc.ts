import { intToBytes, type PrinterIdentity } from './printer.ts';

/**
 * Epson ENPC protocol (UDP 3289) as the ePOS SDK speaks it.
 *
 * Every datagram starts with a 14-byte header: "EPSON", a type letter ('Q' query,
 * 'C' command; replies use the lower-case letter), device type, device number,
 * a 16-bit function, a 16-bit result and a 16-bit data length (all big-endian),
 * followed by the data.
 *
 * Discovery: the SDK broadcasts function 0 and then asks each responder for its
 * name (0x0001), network settings (0x0010) and secure-print state (0x0131); a
 * printer is reported once all of them are answered. During `connect()` it asks
 * device 3 for status (0x0010 / 0x0021) and the print-port owner (0x0017).
 *
 * Reply layouts follow the MIT-licensed Thermal Printer Simulator
 * (github.com/mertizci/thermal-printer-simulator), see THIRD_PARTY_NOTICES.md.
 */

export const ENPC_PORT = 3289;
const MAGIC = Buffer.from('EPSON', 'ascii');
export const HEADER_LENGTH = 14;
const TYPE_QUERY = 0x51; // 'Q'
const TYPE_COMMAND = 0x43; // 'C'
const RESULT_UNSUPPORTED = 0xffff;
const INTERFACE_NAME = 'UB-E04'; // "UB-E" marks a TM printer to the SDK

/** Healthy TM printer: ASB 14 00 00 0F, extended ASB 39 41 40 00. */
const STATUS_DATA = [0x0e, 0x14, 0x00, 0x00, 0x0f, 0xff, 0xff, 0xff, 0xff, 0x39, 0x41, 0x40, 0x00];

export interface EnpcHeader {
  type: number;
  deviceType: number;
  deviceNumber: number;
  func: number;
  result: number;
  dataLength: number;
}

export interface EnpcNetwork {
  address: number;
  mask: number;
  gateway: number;
}

export interface EnpcContext {
  identity: PrinterIdentity;
  network: EnpcNetwork;
  /** Current TCP print-port owner as an IPv4 integer, 0 when idle. */
  portOwner: number;
}

export function parseHeader(datagram: Buffer): EnpcHeader | null {
  if (datagram.length < HEADER_LENGTH || !datagram.subarray(0, 5).equals(MAGIC)) return null;
  const type = datagram[5];
  if (type !== TYPE_QUERY && type !== TYPE_COMMAND) return null;
  return {
    type,
    deviceType: datagram[6],
    deviceNumber: datagram[7],
    func: datagram.readUInt16BE(8),
    result: datagram.readUInt16BE(10),
    dataLength: datagram.readUInt16BE(12),
  };
}

export function frame(header: EnpcHeader, data: number[] | Buffer = [], result = 0): Buffer {
  const body = Buffer.from(data);
  const out = Buffer.alloc(HEADER_LENGTH + body.length);
  MAGIC.copy(out, 0);
  out[5] = header.type + 0x20;
  out[6] = header.deviceType;
  out[7] = header.deviceNumber;
  out.writeUInt16BE(header.func, 8);
  out.writeUInt16BE(result, 10);
  out.writeUInt16BE(body.length, 12);
  body.copy(out, HEADER_LENGTH);
  return out;
}

function pad(text: string, width: number): number[] {
  const bytes = [...Buffer.from(text, 'ascii').subarray(0, width)];
  while (bytes.length < width) bytes.push(0);
  return bytes;
}

export function describe(header: EnpcHeader): string {
  const t = String.fromCharCode(header.type);
  return `${t} dev=${header.deviceType}/${header.deviceNumber} fn=0x${header.func.toString(16).padStart(4, '0')}`;
}

/** Builds the reply to one ENPC datagram, or null when it is not ENPC. */
export function reply(request: Buffer, ctx: EnpcContext): Buffer | null {
  const h = parseHeader(request);
  if (!h) return null;
  const isCommand = h.type === TYPE_COMMAND;
  const { identity, network } = ctx;

  if (!isCommand && h.deviceType === 0 && h.func === 0x0000) {
    // Broadcast answer: interface name, fixed words, then the MAC at data offset 40.
    return frame(h, [
      ...pad(INTERFACE_NAME, 32),
      0x00, 0x01, 0xff, 0xff, 0x15, 0x00, 0x02, 0x00,
      ...identity.macAddress,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    ]);
  }
  if (!isCommand && h.func === 0x0001) {
    // Printer name: interface name at 6, the 128-byte model name at 42.
    return frame(h, [...new Array(6).fill(0), ...pad(INTERFACE_NAME, 32), 0, 0, 0, 0, ...pad(identity.model, 128)]);
  }
  if (!isCommand && h.deviceType === 0 && h.func === 0x0010) {
    // Network settings: MAC, static-address flag, address, mask, gateway.
    // (A DHCP flag would make the SDK target the printer by MAC instead of IP.)
    return frame(h, [
      0x01,
      ...identity.macAddress,
      0x00, 0x00,
      ...intToBytes(network.address),
      ...intToBytes(network.mask),
      ...intToBytes(network.gateway),
      0x80, 0x7c,
    ]);
  }
  if (!isCommand && h.func === 0x0131) {
    // Secure print not supported: enough for discovery and avoids the decryption path.
    return frame(h, [], RESULT_UNSUPPORTED);
  }
  if (!isCommand && h.deviceType === 3 && (h.func === 0x0010 || h.func === 0x0021)) {
    return frame(h, STATUS_DATA);
  }
  if (!isCommand && h.deviceType === 3 && h.func === 0x0017) {
    return frame(h, intToBytes(ctx.portOwner));
  }
  if (!isCommand && h.deviceType === 3 && h.func === 0x0000) {
    // Older SDKs' single query: type words then the model name.
    return frame(h, [0x00, 0x05, 0x01, 0x02, 0x01, ...pad(identity.model, 128)]);
  }
  if (isCommand && h.func === 0x0016) {
    return frame(h);
  }
  return frame(h, [], RESULT_UNSUPPORTED);
}

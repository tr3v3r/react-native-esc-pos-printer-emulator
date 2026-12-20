import { createHash } from 'node:crypto';

export interface PrinterIdentity {
  /** Model name reported to discovery (`deviceName`) and `GS I`, e.g. "TM-m30III". */
  model: string;
  vendor: string;
  serialNumber: string;
  firmwareVersion: string;
  /** 6 bytes. Epson OUI 64:EB:8C plus 3 bytes derived from the model and serial. */
  macAddress: number[];
}

export function createIdentity(model: string, serialNumber: string): PrinterIdentity {
  const hash = createHash('sha1').update(`${model}/${serialNumber}`).digest();
  return {
    model,
    vendor: 'EPSON',
    serialNumber,
    firmwareVersion: '1.00',
    macAddress: [0x64, 0xeb, 0x8c, hash[0], hash[1], hash[2]],
  };
}

export function formatMac(mac: number[]): string {
  return mac.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

/**
 * Tracks which client holds the TCP print port. The SDK asks for it over ENPC
 * (device 3, function 0x17) before and after its TCP handshake: it must read
 * 0.0.0.0 while idle and the client's own address once connected, otherwise
 * `connect()` waits until it times out.
 */
export class PortOwners {
  private owners: { id: number; address: number }[] = [];
  private nextId = 1;

  connected(address: number): number {
    const id = this.nextId++;
    this.owners.push({ id, address });
    return id;
  }

  disconnected(id: number): void {
    this.owners = this.owners.filter((o) => o.id !== id);
  }

  get owner(): number {
    return this.owners[0]?.address ?? 0;
  }

  get connectionCount(): number {
    return this.owners.length;
  }
}

export function ipv4ToInt(address: string): number {
  const v4 = address.startsWith('::ffff:') ? address.slice(7) : address;
  const parts = v4.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return 0;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function intToBytes(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

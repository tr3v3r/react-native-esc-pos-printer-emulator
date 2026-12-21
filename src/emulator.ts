import dgram from 'node:dgram';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { ENPC_PORT, describe, parseHeader, reply as enpcReply } from './enpc.ts';
import { EscPosParser, type Block } from './escpos-parser.ts';
import { gatewayGuess, interfaceFor, isLocalAddress } from './network.ts';
import {
  DEFAULT_STATE,
  PortOwners,
  ipv4ToInt,
  printBlocker,
  type PrinterIdentity,
  type PrinterState,
} from './printer.ts';
import { asbStatus, respond } from './query-responder.ts';

export interface EmulatorOptions {
  identity: PrinterIdentity;
  tcpPort: number;
  udpPort?: number;
  /** IPv4 address to advertise; defaults to the interface facing the client. */
  advertisedAddress?: string;
  /** Emit a job when the client goes quiet for this long without ending it. */
  idleFlushMs?: number;
  verbose?: boolean;
  log?: (message: string) => void;
}

export interface Receipt {
  id: string;
  receivedAt: string;
  peer: string;
  bytes: number;
  blocks: Block[];
  warnings: string[];
}

export interface EmulatorEvents {
  receipt: [Receipt];
  connection: [{ peer: string; connected: boolean }];
  state: [PrinterState];
}

interface Connection {
  socket: net.Socket;
  peer: string;
  asb: boolean;
}

const MAX_RECEIPTS = 100;

export class PrinterEmulator extends EventEmitter<EmulatorEvents> {
  readonly receipts: Receipt[] = [];
  readonly owners = new PortOwners();
  private currentState: PrinterState = { ...DEFAULT_STATE };
  private readonly connections = new Set<Connection>();
  private udp: dgram.Socket[] = [];
  private tcp?: net.Server;
  private readonly opts: Required<Omit<EmulatorOptions, 'advertisedAddress'>> & { advertisedAddress?: string };

  constructor(options: EmulatorOptions) {
    super();
    this.opts = {
      udpPort: ENPC_PORT,
      idleFlushMs: 2000,
      verbose: false,
      log: (m) => console.log(m),
      ...options,
    };
  }

  get identity(): PrinterIdentity {
    return this.opts.identity;
  }

  async start(): Promise<void> {
    await Promise.all([this.startUdp(), this.startTcp()]);
  }

  async stop(): Promise<void> {
    await Promise.all([
      ...this.udp.map((u) => new Promise<void>((r) => u.close(() => r()))),
      new Promise<void>((r) => (this.tcp ? this.tcp.close(() => r()) : r())),
    ]);
  }

  clear(): void {
    this.receipts.length = 0;
  }

  get state(): PrinterState {
    return { ...this.currentState };
  }

  /**
   * Changes the simulated hardware state. Clients with Automatic Status Back enabled
   * get the new status pushed, as a real printer does when its cover or paper changes.
   */
  setState(update: Partial<PrinterState>): PrinterState {
    const previous = this.currentState;
    const next = { ...previous, ...update };
    this.currentState = next;
    const changed = (Object.keys(next) as (keyof PrinterState)[]).filter((k) => next[k] !== previous[k]);
    if (changed.length === 0) return this.state;
    this.log(`[state] ${changed.map((k) => `${k}=${next[k]}`).join(', ')}`);
    if (!next.connected) {
      for (const c of this.connections) c.socket.destroy();
    } else {
      const asb = Buffer.from(asbStatus(next));
      for (const c of this.connections) {
        if (!c.asb) continue;
        this.debug(`[tcp] ${c.peer} ← ${hex(asb)} (ASB)`);
        c.socket.write(asb);
      }
    }
    this.emit('state', this.state);
    return this.state;
  }

  private log(message: string): void {
    this.opts.log(message);
  }

  private debug(message: string): void {
    if (this.opts.verbose) this.opts.log(message);
  }

  /**
   * Two sockets share the ENPC port: a wildcard one for LAN clients and one bound
   * to 127.0.0.1. Clients on this machine (e.g. the iOS Simulator) are answered
   * from the loopback socket and told the printer lives at 127.0.0.1: some hosts
   * (VPN / endpoint-security network filters) drop UDP whose source and destination
   * are both the machine's own LAN address, while loopback-sourced replies pass.
   */
  private async startUdp(): Promise<void> {
    const wildcard = await this.bindUdp();
    const loopback = await this.bindUdp('127.0.0.1').catch((e: Error) => {
      this.log(`[enpc] loopback socket unavailable (${e.message}); local clients may not get replies`);
      return undefined;
    });
    this.udp = [wildcard, ...(loopback ? [loopback] : [])];
    const handler = (receivedOn: dgram.Socket) => (msg: Buffer, rinfo: dgram.RemoteInfo) => {
      const header = parseHeader(msg);
      if (!header) return;
      if (!this.currentState.connected) {
        this.debug(`[enpc] ${rinfo.address}:${rinfo.port} → ${describe(header)} ignored (printer disconnected)`);
        return;
      }
      const local = loopback && isLocalAddress(rinfo.address);
      const iface = local
        ? { name: 'lo0', address: '127.0.0.1', netmask: '255.0.0.0' }
        : interfaceFor(rinfo.address, this.opts.advertisedAddress);
      const reply = enpcReply(msg, {
        identity: this.opts.identity,
        portOwner: this.reportedOwner(),
        network: {
          address: ipv4ToInt(iface.address),
          mask: ipv4ToInt(iface.netmask),
          gateway: ipv4ToInt(local ? '0.0.0.0' : gatewayGuess(iface)),
        },
      });
      this.debug(`[enpc] ${rinfo.address}:${rinfo.port} → ${describe(header)} (${msg.length}B)`
        + (reply ? ` ← ${reply.length}B result=0x${reply.readUInt16BE(10).toString(16)} via ${local ? 'loopback' : 'lan'}` : '')
        + (header.func === 0x17 ? ` owner=${[...reply!.subarray(14, 18)].join('.')}` : ''));
      if (reply) (local ? loopback : receivedOn).send(reply, rinfo.port, rinfo.address);
    };
    for (const socket of this.udp) socket.on('message', handler(socket));
    this.log(`[enpc] discovery listening on UDP ${this.opts.udpPort}`);
  }

  /**
   * The SDK accepts the connection only if the owner equals one of its own
   * (non-loopback) interface addresses. A client on this machine connects over
   * loopback, so report the machine's LAN address instead.
   */
  private reportedOwner(): number {
    const owner = this.owners.owner;
    if (owner >>> 24 !== 127) return owner;
    return ipv4ToInt(interfaceFor('0.0.0.0', this.opts.advertisedAddress).address);
  }

  private bindUdp(address?: string): Promise<dgram.Socket> {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    return new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(this.opts.udpPort, address, () => {
        socket.setBroadcast(true);
        socket.off('error', reject);
        socket.on('error', (e) => this.log(`[enpc] error: ${e.message}`));
        resolve(socket);
      });
    });
  }

  private startTcp(): Promise<void> {
    const server = net.createServer((socket) => this.handleConnection(socket));
    this.tcp = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.opts.tcpPort, () => {
        server.off('error', reject);
        this.log(`[tcp] printer listening on TCP ${this.opts.tcpPort}`);
        resolve();
      });
    });
  }

  private handleConnection(socket: net.Socket): void {
    const peer = `${socket.remoteAddress?.replace('::ffff:', '')}:${socket.remotePort}`;
    if (!this.currentState.connected) {
      this.log(`[tcp] refused ${peer} (printer disconnected)`);
      socket.destroy();
      return;
    }
    const connection: Connection = { socket, peer, asb: false };
    this.connections.add(connection);
    const ownerId = this.owners.connected(ipv4ToInt(socket.remoteAddress ?? ''));
    this.log(`[tcp] connected ${peer}`);
    this.emit('connection', { peer, connected: true });

    let pending: Buffer = Buffer.alloc(0);
    let parser = new EscPosParser();
    let jobBytes = 0;
    let idleTimer: NodeJS.Timeout | undefined;

    const discardJob = () => {
      clearTimeout(idleTimer);
      if (parser.hasContent) parser = new EscPosParser();
      jobBytes = 0;
    };

    const finishJob = (reason: string) => {
      if (printBlocker(this.currentState)) return discardJob();
      clearTimeout(idleTimer);
      const blocks = parser.finish();
      if (blocks.length === 0) return;
      const receipt: Receipt = {
        id: randomUUID(),
        receivedAt: new Date().toISOString(),
        peer,
        bytes: jobBytes,
        blocks,
        warnings: parser.warnings,
      };
      parser = new EscPosParser();
      jobBytes = 0;
      this.receipts.unshift(receipt);
      if (this.receipts.length > MAX_RECEIPTS) this.receipts.pop();
      this.log(`[tcp] receipt ${receipt.id.slice(0, 8)} from ${peer}: ${blocks.length} blocks, ${receipt.bytes}B (${reason})`
        + (receipt.warnings.length ? `, warnings: ${receipt.warnings.join('; ')}` : ''));
      this.emit('receipt', receipt);
    };

    socket.on('data', (chunk) => {
      this.debug(`[tcp] ${peer} → ${chunk.length}B ${hex(chunk)}`);
      const state = this.currentState;
      const result = respond(pending.length ? Buffer.concat([pending, chunk]) : chunk, this.opts.identity, state);
      pending = result.pending;
      if (result.asbEnabled !== undefined) connection.asb = result.asbEnabled;
      for (const r of result.replies) {
        this.debug(`[tcp] ${peer} ← ${hex(r)}`);
        socket.write(r);
      }
      // A printer that can't print drops the job and never echoes its GS ( H process ID;
      // the SDK reports the error from the status it was sent.
      const blocker = printBlocker(state);
      if (blocker) {
        discardJob();
        if (result.jobEnded) this.log(`[tcp] job from ${peer} not printed: ${blocker}`);
        return;
      }
      if (result.content.length) {
        jobBytes += result.content.length;
        parser.feed(result.content);
      }
      // The SDK ends every sendData() with GS ( H and waits for its echo (37 22 …).
      if (result.jobEnded) {
        finishJob('job end');
      } else if (parser.hasContent) {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finishJob('idle'), this.opts.idleFlushMs);
      }
    });
    socket.on('close', () => {
      this.connections.delete(connection);
      finishJob('disconnect');
      this.owners.disconnected(ownerId);
      this.log(`[tcp] disconnected ${peer}`);
      this.emit('connection', { peer, connected: false });
    });
    socket.on('error', (e) => this.debug(`[tcp] ${peer} error: ${e.message}`));
  }
}

function hex(buf: Buffer, max = 96): string {
  const shown = buf.subarray(0, max).toString('hex').replace(/(..)/g, '$1 ').trim();
  return buf.length > max ? `${shown} …(+${buf.length - max}B)` : shown;
}

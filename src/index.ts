#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { PrinterEmulator } from './emulator.ts';
import { createHttpServer } from './http-server.ts';
import { createIdentity, formatMac } from './printer.ts';

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: process.env.PRINTER_MODEL ?? 'TM-m30III' },
    serial: { type: 'string', default: process.env.PRINTER_SERIAL ?? 'X6ZE000001' },
    'tcp-port': { type: 'string', default: process.env.TCP_PORT ?? '9100' },
    'http-port': { type: 'string', default: process.env.HTTP_PORT ?? '8080' },
    address: { type: 'string', default: process.env.PRINTER_ADDRESS },
    verbose: { type: 'boolean', short: 'v', default: process.env.VERBOSE === '1' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(`Usage: esc-pos-printer-emulator [options]

  --model <name>      Model reported to discovery and GS I   (default TM-m30III)
  --serial <serial>   Serial number                          (default X6ZE000001)
  --tcp-port <port>   ESC/POS print port                     (default 9100)
  --http-port <port>  Receipt viewer and REST API            (default 8080)
  --address <ipv4>    Address to advertise in discovery      (default: interface facing the client)
  -v, --verbose       Log every ENPC datagram and TCP byte`);
  process.exit(0);
}

const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 23)} ${m}`);
const identity = createIdentity(values.model!, values.serial!);
const emulator = new PrinterEmulator({
  identity,
  tcpPort: Number(values['tcp-port']),
  advertisedAddress: values.address,
  verbose: values.verbose,
  log,
});

try {
  await emulator.start();
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  log(`Failed to start: ${err.message}${err.code === 'EADDRINUSE' ? ' (is another emulator or printer service running?)' : ''}`);
  process.exit(1);
}
createHttpServer(emulator, Number(values['http-port']), log);
log(`Emulating Epson ${identity.model} (MAC ${formatMac(identity.macAddress)})`);

const shutdown = () => emulator.stop().finally(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

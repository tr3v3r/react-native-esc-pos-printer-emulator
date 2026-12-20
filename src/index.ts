#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { startEmulatorApp } from './app.ts';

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

try {
  const app = await startEmulatorApp({
    model: values.model!,
    serial: values.serial!,
    tcpPort: Number(values['tcp-port']),
    httpPort: Number(values['http-port']),
    address: values.address,
    verbose: values.verbose,
    echo: true,
  });
  const shutdown = () => app.stop().finally(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  console.error(`Failed to start: ${err.message}${err.code === 'EADDRINUSE' ? ' (is another emulator or printer service running?)' : ''}`);
  process.exit(1);
}

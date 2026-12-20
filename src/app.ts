import type http from 'node:http';
import { PrinterEmulator } from './emulator.ts';
import { createHttpServer } from './http-server.ts';
import { createIdentity, formatMac } from './printer.ts';

export interface AppOptions {
  model: string;
  serial: string;
  tcpPort: number;
  /** 0 picks a free port. */
  httpPort: number;
  /** Use any free port when `httpPort` is taken (the print ports stay fixed). */
  httpPortFallback?: boolean;
  address?: string;
  verbose?: boolean;
  /** Also print log lines to stdout. */
  echo?: boolean;
}

export interface RunningApp {
  emulator: PrinterEmulator;
  /** Port the viewer actually listens on. */
  httpPort: number;
  logs: string[];
  stop(): Promise<void>;
}

const MAX_LOG_LINES = 500;

/** Starts the emulator and its HTTP viewer; shared by the CLI and the desktop app. */
export async function startEmulatorApp(options: AppOptions): Promise<RunningApp> {
  const logs: string[] = [];
  const listeners = new Set<(line: string) => void>();
  const log = (message: string) => {
    const line = `${new Date().toISOString().slice(11, 23)} ${message}`;
    logs.push(line);
    if (logs.length > MAX_LOG_LINES) logs.shift();
    if (options.echo) console.log(line);
    for (const l of listeners) l(line);
  };

  const identity = createIdentity(options.model, options.serial);
  const emulator = new PrinterEmulator({
    identity,
    tcpPort: options.tcpPort,
    advertisedAddress: options.address,
    verbose: options.verbose,
    log,
  });
  await emulator.start();

  const httpOptions = { logs, onLog: (l: (line: string) => void) => listeners.add(l) };
  let server: http.Server;
  try {
    server = await createHttpServer(emulator, options.httpPort, httpOptions).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE' || !options.httpPortFallback) throw e;
      log(`[http] port ${options.httpPort} is in use, picking a free one`);
      return createHttpServer(emulator, 0, httpOptions);
    });
  } catch (e) {
    await emulator.stop();
    throw e;
  }
  const address = server.address();
  const httpPort = typeof address === 'object' && address ? address.port : options.httpPort;
  log(`[http] receipt viewer on http://localhost:${httpPort}`);
  log(`Emulating Epson ${identity.model} (MAC ${formatMac(identity.macAddress)})`);

  return {
    emulator,
    httpPort,
    logs,
    stop: async () => {
      server.closeAllConnections();
      await Promise.all([emulator.stop(), new Promise<void>((r) => server.close(() => r()))]);
    },
  };
}

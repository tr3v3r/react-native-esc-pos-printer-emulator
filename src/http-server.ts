import http from 'node:http';
import type { PrinterEmulator, Receipt } from './emulator.ts';
import { formatMac } from './printer.ts';
import { UI_HTML } from './ui.ts';

export interface HttpServerOptions {
  /** Recent log lines, served by /api/logs. */
  logs: string[];
  /** Registers a callback for new log lines, pushed to viewers as `log` events. */
  onLog: (listener: (line: string) => void) => void;
}

export function createHttpServer(emulator: PrinterEmulator, port: number, opts: HttpServerOptions): Promise<http.Server> {
  const streams = new Set<http.ServerResponse>();
  const broadcast = (event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of streams) res.write(msg);
  };
  emulator.on('receipt', (r: Receipt) => broadcast('receipt', r));
  emulator.on('connection', (c) => broadcast('connection', { ...c, connections: emulator.owners.connectionCount }));
  opts.onLog((line) => broadcast('log', line));

  const json = (res: http.ServerResponse, data: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(data));
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(UI_HTML);
    } else if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
    } else if (method === 'GET' && url.pathname === '/api/printer') {
      const id = emulator.identity;
      json(res, {
        model: id.model,
        serialNumber: id.serialNumber,
        macAddress: formatMac(id.macAddress),
        connections: emulator.owners.connectionCount,
      });
    } else if (method === 'GET' && url.pathname === '/api/logs') {
      json(res, opts.logs);
    } else if (method === 'GET' && url.pathname === '/api/receipts') {
      json(res, emulator.receipts);
    } else if (method === 'GET' && url.pathname === '/api/receipts/last') {
      const last = emulator.receipts[0];
      if (last) json(res, last);
      else json(res, null, 404);
    } else if (method === 'DELETE' && url.pathname === '/api/receipts') {
      emulator.clear();
      broadcast('cleared', {});
      json(res, { ok: true });
    } else if (method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
    } else {
      json(res, { error: 'Not found' }, 404);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

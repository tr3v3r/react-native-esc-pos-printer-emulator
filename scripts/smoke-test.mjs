#!/usr/bin/env node
// End-to-end smoke test against a running emulator (CLI or desktop app): plays the
// ePOS SDK's side of discovery, connect and print, then checks the REST API.
import dgram from 'node:dgram';
import net from 'node:net';

const HOST = process.env.EMULATOR_HOST ?? '127.0.0.1';
const HTTP = process.env.EMULATOR_HTTP ?? `http://${HOST}:8080`;
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 60000);

const step = (name) => console.log(`• ${name}`);
const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

async function waitForHttp() {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${HTTP}/api/printer`);
      if (res.ok) return res.json();
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  fail(`emulator did not answer on ${HTTP} within ${TIMEOUT_MS} ms`);
}

function enpcQuery(deviceType, func) {
  const query = Buffer.from([...Buffer.from('EPSONQ'), deviceType, 0, func >> 8, func & 0xff, 0, 0, 0, 0]);
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`no ENPC reply to function 0x${func.toString(16)}`));
    }, 3000);
    socket.on('message', (msg) => {
      clearTimeout(timer);
      socket.close();
      resolve(msg);
    });
    socket.send(query, 3289, HOST);
  });
}

function tcpExchange(payload, expectedReplyBytes) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(9100, HOST);
    let received = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`TCP reply incomplete: got ${received.toString('hex') || 'nothing'}`));
    }, 5000);
    socket.on('connect', () => socket.write(payload));
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (received.length >= expectedReplyBytes) {
        clearTimeout(timer);
        socket.end();
        resolve(received);
      }
    });
    socket.on('error', reject);
  });
}

const printer = await waitForHttp();
step(`viewer up: ${printer.model} ${printer.macAddress}`);

const discovery = await enpcQuery(0, 0x0000).catch((e) => fail(e.message));
if (discovery.subarray(0, 6).toString() !== 'EPSONq') fail('discovery reply is not EPSONq');
const name = await enpcQuery(3, 0x0001).catch((e) => fail(e.message));
const model = name.subarray(14 + 42, 14 + 42 + 128).toString().replace(/\0+$/, '');
if (model !== printer.model) fail(`ENPC model "${model}" != "${printer.model}"`);
step(`ENPC discovery ok (${model})`);

const marker = `SMOKE ${Date.now()}`;
const job = Buffer.concat([
  Buffer.from([0x10, 0x04, 0x01]), // DLE EOT 1: status
  Buffer.from([0x1b, 0x40, 0x1b, 0x61, 0x01]),
  Buffer.from(`${marker}\n`),
  Buffer.from([0x1d, 0x56, 0x41, 0x00]), // cut
  Buffer.from([0x1d, 0x28, 0x48, 0x06, 0x00, 0x30, 0x30, 0x53, 0x4d, 0x4b, 0x31]), // GS ( H "SMK1"
]);
const reply = await tcpExchange(job, 8).catch((e) => fail(e.message));
if (reply[0] !== 0x16) fail(`unexpected status byte 0x${reply[0].toString(16)}`);
if (!reply.subarray(1).equals(Buffer.from([0x37, 0x22, 0x53, 0x4d, 0x4b, 0x31, 0x00]))) {
  fail(`unexpected job acknowledgement ${reply.subarray(1).toString('hex')}`);
}
step('TCP status + print acknowledgement ok');

const last = await (await fetch(`${HTTP}/api/receipts/last`)).json();
const text = last.blocks.filter((b) => b.type === 'line').map((b) => b.runs.map((r) => r.text).join('')).join('\n');
if (!text.includes(marker)) fail(`last receipt does not contain "${marker}"`);
step('receipt rendered and available via REST');
console.log('✓ smoke test passed');

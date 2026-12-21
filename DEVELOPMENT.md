# Development

## Requirements

- Node.js ≥ 22.18 (runs the TypeScript sources directly in development)
- UDP 3289 (discovery) and TCP 9100 must be free. Stop any other printer emulator first.

## CLI from source

```bash
npm install
npm run build
npm start            # or: node dist/index.js --verbose
npm run dev          # run the TypeScript sources directly, with --verbose
npm test             # unit tests
npm run typecheck
npm run smoke-test   # end-to-end check against a running emulator (CLI or desktop app)
```

Then open **http://localhost:8080** for the receipt viewer. See [Options](./README.md#options) for the command-line
flags and environment variables.

## Desktop app (Electron)

The desktop app runs the same code as the CLI and serves the same web UI.

```bash
npm run desktop     # run from source
npm run dist:mac    # release/*.dmg, *.zip   (arm64 + x64)
npm run dist:win    # release/*.exe          (NSIS x64 + arm64, portable x64); also works on macOS without Wine
```

## CI and releases

CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) builds both platforms on native runners. It launches
each packaged app, runs [`scripts/smoke-test.mjs`](./scripts/smoke-test.mjs) (ENPC discovery, TCP status, print and
acknowledgement, REST), and publishes a GitHub release for `v*` tags. The tag must match the `version` in
`package.json`.

## How it works

```
 iOS Simulator / device                         this emulator (Node.js)
┌──────────────────────────┐   UDP 3289 (ENPC)   ┌───────────────────────────┐
│ App                      │ ──discovery──────▶ │ ENPC responder            │
│  └ react-native-esc-pos- │ ◀──model/MAC/IP──  │  (name, network, owner)   │
│     printer              │                    │                           │
│      └ Epson ePOS SDK    │   TCP 9100         │ ESC/POS query responder   │
│                          │ ──connect/print──▶ │  (status, ASB, GS I, …)   │
│                          │ ◀──status/acks───  │ ESC/POS parser → receipts │
└──────────────────────────┘                    └─────────────┬─────────────┘
                                                              │ HTTP 8080
                                                     receipt viewer + REST API
```

The ePOS SDK talks to TM printers over two channels:

1. **ENPC (UDP 3289).** Each datagram is `"EPSON"` + `Q`/`C` + device type, device number, a 16-bit function code,
   a result code and a length, followed by the data. Replies use the lower-case type letter.
   * Discovery sends function `0x0000` (broadcast), then `0x0001` (name), `0x0010` (network settings) and `0x0131`
     (secure print).
   * `connect()` asks function `0x0017` (print-port owner) before and after its TCP handshake. Before the handshake
     the owner must be `0.0.0.0`. After it, the owner must be one of the client's own non-loopback addresses,
     otherwise the SDK drops the socket and retries forever. For clients on this machine the emulator therefore
     reports the Mac's LAN address.
2. **ESC/POS (TCP 9100).** On connect, the SDK sends real-time status (`DLE EOT`), Automatic Status Back
   (`GS a`), customize values (`GS ( E`), `GS I` and buffer clear (`DLE DC4 8`), and waits for each reply.
   Every `sendData()` ends with `GS ( H` (process ID). `sendData` resolves only after the printer echoes it,
   which also marks the end of a receipt in the emulator.

Clients on this machine get their UDP replies from a socket bound to `127.0.0.1:3289`, and are told the printer
lives at `127.0.0.1`.

## Roadmap

- More state simulation (drawer, mechanical / cutter errors, battery for mobile models)
- Real barcode and QR rendering
- Android emulator: the emulator reaches the host as `10.0.2.2`, and UDP discovery through the emulator NAT needs checking
- Several virtual printers (different ports or IP aliases)
- Printer settings and information APIs (`getPrinterSetting`, `getPrinterInformation`)

# react-native-esc-pos-printer-emulator

A virtual **Epson TM printer** for testing apps built on the Epson ePOS SDK, such as
[`react-native-esc-pos-printer`](https://github.com/tr3v3r/react-native-esc-pos-printer),
without hardware. The real, unmodified SDK in your app discovers it, connects to it and prints to it.
Receipts show up in a browser viewer and through a REST API.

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

## Status (v0.1)

Verified with Epson ePOS SDK **2.39.0** (iOS) through the `react-native-esc-pos-printer` example app on the iOS Simulator:

| Feature | Status |
|---|---|
| `usePrintersDiscovery` / `Discovery.start` (TCP) | ✅ printer is listed with model, MAC, IP and `target` |
| `connect` / `monitorPrinter` / status | ✅ online, paper OK, cover closed, no errors |
| `sendData` (print) completion | ✅ resolves (`GS ( H` process-ID echo) |
| Text: size, bold, underline, reverse, font, alignment, feeds | ✅ rendered |
| Raster images (`GS v 0`, `GS ( L`) | ✅ rendered |
| Barcodes, QR codes | ⚠️ shown as labelled placeholders with their data |
| Cut, drawer pulse | ✅ shown as markers |
| Error states (cover open, paper end, offline) | ❌ not yet. The printer always reports healthy |
| Bluetooth / USB targets | ❌ network (TCP) only |

## Usage

```bash
npm install
npm run build
npm start            # or: node dist/index.js --verbose
# development (Node ≥ 22.18 runs the TypeScript sources directly):
npm run dev
```

Then open **http://localhost:8080** for the receipt viewer.

| Option | Env | Default | |
|---|---|---|---|
| `--model` | `PRINTER_MODEL` | `TM-m30III` | Reported as `deviceName` and by `GS I` |
| `--serial` | `PRINTER_SERIAL` | `X6ZE000001` | |
| `--tcp-port` | `TCP_PORT` | `9100` | Leave at 9100 for ePOS SDK clients, see below |
| `--http-port` | `HTTP_PORT` | `8080` | Viewer and REST API |
| `--address` | `PRINTER_ADDRESS` | auto | IPv4 to advertise to LAN clients |
| `-v, --verbose` | `VERBOSE=1` | off | Log every ENPC datagram and TCP byte (hex) |

UDP 3289 (discovery) and TCP 9100 must be free. Stop any other printer emulator first.

> **Ports are fixed by the SDK.** The ePOS SDK has the print port hard-coded: 9100 for `TCP:` targets and 9143 for
> `TCPS:`. A target can't carry a port (e.g. `TCP:127.0.0.1:8082` is not supported), and ENPC always uses UDP 3289.
> `--tcp-port` only helps clients that write raw ESC/POS to a socket themselves.

### REST API

| Method | Path | |
|---|---|---|
| GET | `/api/printer` | Model, serial, MAC and the number of open connections |
| GET | `/api/receipts` | All receipts, newest first (max. 100) |
| GET | `/api/receipts/last` | The latest receipt (404 when there is none) |
| DELETE | `/api/receipts` | Clear all receipts |
| GET | `/api/events` | Server-Sent Events: `receipt`, `connection`, `cleared` |

A receipt is a list of blocks (`line` with styled `runs`, `image`, `barcode`, `qrcode`, `cut`, `pulse`).
That makes it easy to assert on in automated tests:

```js
const receipt = await (await fetch('http://localhost:8080/api/receipts/last')).json();
const text = receipt.blocks.filter((b) => b.type === 'line').map((b) => b.runs.map((r) => r.text).join(''));
expect(text).toContain('Total 12.50 EUR');
```

## Connecting from the app

**Discovery.** The SDK broadcasts ENPC queries to `255.255.255.255:3289`. A device on another machine on the same
LAN should get an answer and see the printer as `TCP:<your Mac's IP>`. This has not been verified with a second
device yet.

**iOS Simulator on the same Mac.** The simulator shares the Mac's network stack. Some Macs run VPN or
endpoint-security network extensions (e.g. GlobalProtect, SentinelOne) that drop UDP sent from the Mac to its own LAN
address. On such a Mac the `255.255.255.255` broadcast does not come back to local listeners either. In that case,
point discovery at loopback:

```ts
const { start } = usePrintersDiscovery();
start({ filterOption: { broadcast: '127.0.0.1' } });
```

The printer is then listed as `TCP:127.0.0.1`. You can also skip discovery and connect directly:
`new Printer({ target: 'TCP:127.0.0.1', deviceName: 'TM-m30III' })`.

On iOS 27 simulators, the library's example app needs
[react-native-esc-pos-printer#261](https://github.com/tr3v3r/react-native-esc-pos-printer/pull/261) (UIScene lifecycle) to launch.

**Physical devices** on the same Wi-Fi use the regular broadcast, or `target: 'TCP:<Mac IP>'`. Allow incoming
connections for `node` in the macOS firewall.

## How it works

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

- Error and state simulation from the viewer (cover open, paper empty or near end, offline), pushed as ASB
- Real barcode and QR rendering
- Android emulator: the emulator reaches the host as `10.0.2.2`, and UDP discovery through the emulator NAT needs checking
- Several virtual printers (different ports or IP aliases)
- Printer settings and information APIs (`getPrinterSetting`, `getPrinterInformation`)

## Credits

The ENPC reply layouts and ESC/POS query responses are based on the MIT-licensed
[Thermal Printer Simulator](https://github.com/mertizci/thermal-printer-simulator). See
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

Not affiliated with Seiko Epson Corporation. "Epson", "TM" and "ePOS" are trademarks of Seiko Epson Corporation.

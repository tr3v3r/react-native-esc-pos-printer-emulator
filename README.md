# react-native-esc-pos-printer-emulator

A virtual **Epson TM printer** for testing apps built on the Epson ePOS SDK, such as
[`react-native-esc-pos-printer`](https://github.com/tr3v3r/react-native-esc-pos-printer),
without hardware. The real, unmodified SDK in your app discovers it, connects to it and prints to it.
Receipts show up in a browser viewer and through a REST API.

![Receipt viewer with a printed receipt](./docs/images/viewer.png)

## Status (v0.1)

Verified with Epson ePOS SDK **2.39.0** (iOS) through the `react-native-esc-pos-printer` example app on the iOS Simulator:

| Feature | Status |
|---|---|
| `usePrintersDiscovery` / `Discovery.start` (TCP) | ✅ printer is listed with model, MAC, IP and `target` |
| `connect` / `monitorPrinter` / status | ✅ online, paper OK, cover closed, no errors (by default) |
| `sendData` (print) completion | ✅ resolves (`GS ( H` process-ID echo) |
| Text: size, bold, underline, reverse, font, alignment, feeds | ✅ rendered |
| Raster images (`GS v 0`, `GS ( L`) | ✅ rendered |
| Barcodes, QR codes | ⚠️ shown as labelled placeholders with their data |
| Cut, drawer pulse | ✅ shown as markers |
| Printer states (connected, online, cover open, paper OK / near end / empty) | ✅ set from the viewer or the REST API, see [Printer state](#printer-state) |
| Bluetooth / USB targets | ❌ network (TCP) only |

## Installation

### Desktop app (macOS / Windows)

Download the latest build from the [**Releases page**](https://github.com/tr3v3r/react-native-esc-pos-printer-emulator/releases/latest):

| Platform | File |
|---|---|
| macOS (Apple silicon / Intel) | `esc-pos-printer-emulator-<version>-mac-arm64.dmg` / `-mac-x64.dmg` (also `.zip`) |
| Windows (x64 / ARM64) | `esc-pos-printer-emulator-<version>-win-x64.exe` / `-win-arm64.exe` installer, or `-win-portable-x64.exe` |

**Builds are not code-signed.**

- macOS: on first launch, right-click the app → **Open**, or run
  `xattr -dr com.apple.quarantine "/Applications/ESC-POS Printer Emulator.app"`.
- Windows: SmartScreen → **More info → Run anyway**.
- Allow incoming connections when the firewall asks, so devices on the LAN can reach the printer.

### CLI (Node.js)

Requires Node.js ≥ 22.18.

```bash
git clone https://github.com/tr3v3r/react-native-esc-pos-printer-emulator.git
cd react-native-esc-pos-printer-emulator
npm install
npm start
```

For development, building the desktop app, CI and internals, see [DEVELOPMENT.md](./DEVELOPMENT.md).

## Usage

Start the app (or `npm start`), then open **http://localhost:8080** for the receipt viewer. The desktop app serves
the same viewer, so the URL works in a browser while the app runs.

- **Menu → Printer** (desktop app): open the viewer in your browser, clear receipts (⌘/Ctrl+K), toggle verbose logging.
- **Logs** button in the viewer: live emulator log.
- Only one instance can run, because TCP 9100 and UDP 3289 are exclusive. Stop any other printer emulator first.
  If 8080 is taken, the desktop app moves the viewer to a free port.

### Options

Pass them after `--` with npm, e.g. `npm start -- --model TM-T88VI --verbose`.

| Option | Env | Default | |
|---|---|---|---|
| `--model` | `PRINTER_MODEL` | `TM-m30III` | Reported as `deviceName` and by `GS I` |
| `--serial` | `PRINTER_SERIAL` | `X6ZE000001` | |
| `--tcp-port` | `TCP_PORT` | `9100` | Leave at 9100 for ePOS SDK clients, see below |
| `--http-port` | `HTTP_PORT` | `8080` | Viewer and REST API |
| `--address` | `PRINTER_ADDRESS` | auto | IPv4 to advertise to LAN clients |
| `-v, --verbose` | `VERBOSE=1` | off | Log every ENPC datagram and TCP byte (hex) |

> **Ports are fixed by the SDK.** The ePOS SDK has the print port hard-coded: 9100 for `TCP:` targets and 9143 for
> `TCPS:`. A target can't carry a port (e.g. `TCP:127.0.0.1:8082` is not supported), and ENPC always uses UDP 3289.
> `--tcp-port` only helps clients that write raw ESC/POS to a socket themselves.

### Printer state

Click the printer at the top of the viewer's sidebar to open its settings and emulate:

| Setting | Effect |
|---|---|
| **Connected** | Off: the printer is unreachable, like when it's powered off. Open connections are dropped, new ones are refused and discovery is not answered. |
| **Online** | Off: the printer reports itself offline. It is also offline while the cover is open or the paper is empty. |
| **Cover open** | Reports the cover open (and offline). |
| **Paper** | `OK`, `Near end` (still prints) or `Empty` (offline). |

The status is reported through real-time status (`DLE EOT`) and Automatic Status Back. Like a real printer, the
emulator pushes a new ASB to connected clients when a setting changes, so `monitorPrinter` updates live. While the
cover is open, the paper is empty or the printer is offline, jobs are not printed and their `GS ( H` process ID is not
echoed, so `sendData` fails instead of resolving.

### REST API

| Method | Path | |
|---|---|---|
| GET | `/api/printer` | Model, serial, MAC, the number of open connections and the printer `state` |
| GET | `/api/printer/state` | `{ connected, online, coverOpen, paper }`, `paper` is `ok`, `near-end` or `empty` |
| PATCH | `/api/printer/state` | Change some of the state, e.g. `{ "coverOpen": true }`. Returns the new state |
| GET | `/api/receipts` | All receipts, newest first (max. 100) |
| GET | `/api/receipts/last` | The latest receipt (404 when there is none) |
| DELETE | `/api/receipts` | Clear all receipts |
| GET | `/api/logs` | Recent emulator log lines (max. 500) |
| GET | `/api/events` | Server-Sent Events: `receipt`, `connection`, `state`, `cleared`, `log` |

A receipt is a list of blocks (`line` with styled `runs`, `image`, `barcode`, `qrcode`, `cut`, `pulse`).
That makes it easy to assert on in automated tests, and the state API lets tests drive error paths:

```js
const receipt = await (await fetch('http://localhost:8080/api/receipts/last')).json();
const text = receipt.blocks.filter((b) => b.type === 'line').map((b) => b.runs.map((r) => r.text).join(''));
expect(text).toContain('Total 12.50 EUR');

await fetch('http://localhost:8080/api/printer/state', {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ paper: 'empty' }),
});
// …the next print should fail with a paper-empty error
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

## Development

Running from source, building the desktop app, CI, how the emulator works and the roadmap are in
[DEVELOPMENT.md](./DEVELOPMENT.md).

## Credits

The ENPC reply layouts and ESC/POS query responses are based on the MIT-licensed
[Thermal Printer Simulator](https://github.com/mertizci/thermal-printer-simulator). See
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

Not affiliated with Seiko Epson Corporation. "Epson", "TM" and "ePOS" are trademarks of Seiko Epson Corporation.

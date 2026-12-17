# Code39 Scanner

**Fast, dependency-free Code 39 scanning for the browser.**

### [Try the live demo](https://goat-io.github.io/code39-scanner/)

Open on your phone or desktop and start scanning immediately — no installation required. [Advanced camera controls (V7 Lab)](https://goat-io.github.io/code39-scanner/examples/lab/).

An on-device, MIT-licensed barcode engine designed for industrial inventory labels. Scan multiple barcodes at once, from a distance or close up, without a commercial SDK or cloud service.

[![MIT license](https://img.shields.io/badge/license-MIT-2ea44f)](LICENSE) [![Version](https://img.shields.io/badge/version-0.7.0-61cfa0)](package.json) [![Runtime](https://img.shields.io/badge/runtime-browser%20%2B%20WASM-654ff0)](#architecture)

## What it does

- **Multi-barcode capture** — independent detection and decoding of labels in the same frame.
- **WebAssembly SIMD** — accelerated signal matching, with a JavaScript fallback.
- **Motion tracking** — rechecks moving regions using fresh pixels; never returns stale frames as a new read.
- **Multi-frame reconstruction** — combines complementary information from difficult frames.
- **Adaptive close-up decoding** — fits uneven character widths and checks multiple scan bands.
- **Confidence voting** — separate frames must agree before a live result is accepted.
- **Camera optimization** — adaptive resolution, crop-based tracking, hardware zoom and torch when supported.
- **No runtime dependencies** — frames remain in the browser.

## Install

The package is available directly from GitHub (not published to npm yet):

```bash
npm install github:goat-io/code39-scanner#main
```

For reproducible builds, pin a commit SHA in place of `main`.

## Quick start

```ts
import { createScanner } from '@goat-io/code39-scanner';

const video = document.querySelector<HTMLVideoElement>('video')!;

const scanner = createScanner({
  video,
  format: 'inventory', // Six numeric characters; default.
  onScan: (codes) => {
    for (const code of codes) console.log(code.value);
  },
  onFrame: ({ codes, decodeMs }) => {
    console.log(codes, decodeMs); // Includes pending/confirmed status.
  },
  onError: console.error,
});

// Call from a user gesture, such as a Start button.
await scanner.start();

// On component unmount, route change, or when done:
scanner.dispose();
```

Use a `<video muted playsinline>` element. Camera access requires HTTPS or localhost and user permission. The SDK manages the camera and worker; your application manages the UI. For Next.js, initialize in a client component, never during server rendering.

## Examples

```bash
git clone https://github.com/goat-io/code39-scanner.git
cd code39-scanner
npm run demo
```

Open **http://localhost:8080/examples/**.

| Example | What it shows |
| --- | --- |
| [SDK demo](examples/) | Camera, photo upload, overlays, results, torch and configuration — uses the public SDK. |
| [Advanced V7 lab](examples/lab/) | Original standalone prototype, including manual focus and camera selection. |

To test on a phone, serve the repository over HTTPS.

## API

| Method | Description |
| --- | --- |
| `createScanner(options)` | Create an independent scanner instance. |
| `scanner.start()` | Request the rear camera and start continuous scanning. |
| `scanner.stop()` | Release camera and worker; retain confirmed results. |
| `scanner.clear()` | Clear deduplication and pending confirmation. |
| `scanner.dispose()` | Stop and detach listeners; call on unmount. |
| `scanner.results` | Read all unique confirmed results in the session. |
| `scanner.setTorch(enabled)` | Toggle the camera light when supported. |
| `scanner.setZoom(value)` | Set supported hardware zoom; disables auto zoom. |
| `scanImage(image, options)` | Decode a loaded image, canvas or ImageBitmap. |

### Options

| Option | Default | Description |
| --- | --- | --- |
| `format` | `inventory` | Six-digit Code 39; use `standard` for variable length and uppercase letters/punctuation. |
| `checkDigit` | `false` | Require Mod 43 in standard mode; returned values include the check digit. |
| `distance` | `auto` | Use `close` to prioritize close-range reading. |
| `resolution` | `auto` | Or choose 700, 1080, 1440 or 1920 pixels on the longest side. |
| `autoZoom` | `true` | Only adjusts a supported camera for a stable distant candidate. |
| `deviceId` | — | Select a physical camera when the browser exposes one. |
| `workerFactory` | — | Override module-worker creation for custom bundling setups. |

`onScan` emits newly confirmed unique codes. `onFrame` provides visible candidates, their confirmation status, geometry and timing. Geometry is in analysis-image pixels, not CSS coordinates. Scores are signal-match metrics, not calibrated probabilities.

### Photo scanning

```ts
import { scanImage } from '@goat-io/code39-scanner';

const image = new Image();
image.src = '/label.jpg';
await image.decode();
const codes = await scanImage(image, { format: 'standard' });
```

Photo reads are single-frame results and do not have live temporal confirmation.

### Low-level engine

```ts
import { initSIMD, scanFrame } from '@goat-io/code39-scanner/engine';

await initSIMD(); // Optional acceleration; graceful JS fallback.
const { results } = scanFrame(grayPixels, width, height);
```

`grayPixels` must be a contiguous 8-bit luminance buffer of length width × height. Low-level reads do not perform session confirmation. Node callers can pass the bytes of `dist/dot.wasm` explicitly to `initSIMD`.

## Architecture

```mermaid
flowchart TD
    A[Camera / photo] --> B[Adaptive grayscale capture]
    B --> C[Web Worker]
    C --> D[Localize barcode regions]
    D --> E[Code 39 signal matching + SIMD]
    E --> F[Motion tracking / multi-frame reconstruction]
    F --> G[Independent-frame verification]
    G --> H[Typed SDK callbacks]
```

The V7 engine is preserved in `dist/engine.mjs`, `dist/temporal.mjs`, and `dist/worker.mjs`. The TypeScript-facing SDK lives in `src/index.ts`. Static module-worker files and the WASM kernel must remain available to the browser. Modern ESM bundlers typically handle the URL-based worker; custom setups can use `workerFactory`. Browser/bundler combinations beyond the prototype have not all been tested.

## Development

Node.js 24+ for development and packaging; no install step is necessary.

```bash
npm run build
npm test
npm run demo
```

Tests cover standard Code 39, blank images, motion, complementary frame damage, independent confirmation, check digits and distorted wide labels. Camera and lens behavior still require real-device testing.

## Scope and limitations

Code 39 only; no QR, Code 128 or EAN yet. The optimized inventory path targets six-digit numeric labels. A Code 39 barcode must have visible start/stop symbols and adequate focus/quiet zones. The standard path supports other lengths and characters. Camera capability exposure varies by browser and device. This is an early independent scanner, not a certified inventory accuracy or performance guarantee.

## License

[MIT](LICENSE) — free to use, modify and distribute.

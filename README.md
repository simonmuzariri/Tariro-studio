# Tariro Studio

A visual programming IDE for the Tariro robotics, electronics and IoT kits by Omorfo Tech Labs.
The design lives in `docs/IDE_DESIGN.md`, the platform expansion plan in `docs/EXPANSION_PLAN.md`, progress in `docs/DEVELOPMENT_PROGRESS.md`, and the reverse-engineering reports and evidence it is based on in `docs/REA_*.md`, `docs/REA_SCREENSHOTS/` and `docs/evidence/`.

**Status: milestone M6, parts 1–2.** Blocks with live Arduino C++, or hand-edited C++ in code mode. MicroPython for the ESP32 board. Live mode for AVR boards: the blocks run on the PC and drive the board over Firmata. A Simulator tab and a 3D workbench run the blocks on a virtual circuit: build it on a breadboard or let the blocks lay it out. A multimeter, an oscilloscope and a logic view measure the virtual circuit. Verify, Upload, Serial Monitor and Plotter through arduino-cli. Project files with autosave and crash recovery. Basic Components (with rotary encoders), Actuators and kit extension packs, with 19 examples. The interface was redesigned on 2026-11-17 (dark by default, light theme, resizable panels). Checked on a real Tariro (Malkon SMRS) on Linux: upload, serial both ways, and live mode including the motors. Not yet checked on real hardware: the other boards, MicroPython, Windows. Bluetooth from the PC is not built.

## Layout
| Path | Contents |
|---|---|
| `packages/core` | Pure TypeScript domain core: product identity, typed IPC contract (zod), shared types, board definitions, extension registry and the sectioned Arduino code generator. No Electron or DOM. |
| `packages/extensions` | First-party block packs: built-in `core`, `io`, `tariro-board`, plus the kit packs `sensors`, `actuators`, `displays`, `communication`, `iot`: Blockly block JSON, toolbox categories and Arduino emitters. Golden programs and generator tests live in `test/`. |
| `packages/app` | Electron main (`src/main`), sandboxed preload (`src/preload`), React renderer (`src/renderer`), Playwright e2e (`e2e`). |

## Commands
Run from the repo root, with Node 22 or later.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run ci
```

```bash
npm run test:e2e
```

```bash
ARDUINO_CLI=/path/to/arduino-cli npm run test:compile
```

```bash
npm run package
```

- `npm run dev` starts the app with hot reload.
- `npm run ci` runs lint, typecheck, unit tests and build.
- `npm run test:e2e` builds, then launches the app under Playwright.
- `npm run test:compile` compiles every golden sketch with a real arduino-cli. It needs the `arduino:avr` core and finds the CLI through `$ARDUINO_CLI` or `PATH`.
- `npm run package` creates installers in `packages/app/release` (NSIS on Windows; deb and AppImage on Linux).

Electron 44 downloads its binary on first use. Run `node node_modules/electron/install.js` to fetch it ahead of time.

## Security baseline
- The renderer is sandboxed, with `contextIsolation` on, `nodeIntegration` off and a strict CSP. It is served from `app://studio/` rather than a localhost HTTP server.
- The renderer can only call `window.studio`. Main validates every IPC argument and result against the zod contract in `packages/core/src/ipc.ts`, and rejects calls from foreign frames.
- Packaged builds flip the Electron fuses (`electron-builder.yml`): RunAsNode off, ASAR integrity on, OnlyLoadAppFromAsar on.
- `TARIRO_STUDIO_REMOTE_DEBUG_PORT` opens a CDP port for REA inspection. It works in unpackaged builds only.

## Hardware and toolchain settings (environment variables)
| Variable | Purpose |
|---|---|
| `TARIRO_ARDUINO_CLI` | Path to arduino-cli. Without it, the app uses the bundled copy in `resources/arduino-cli/<platform>-<arch>/`, then `arduino-cli` on PATH. |
| `TARIRO_ARDUINO_DATA` | An arduino-cli data directory (cores and libraries) to use instead of the default, for offline installs. |
| `TARIRO_SERIAL_MOCK=1` | Development and tests only: a virtual Tariro on `/dev/ttyMOCK0` that echoes what you send. |
| `TARIRO_SERIAL_MOCK=firmata` | Development and tests only: the virtual port is a simulated board running StandardFirmata, for live mode. Its pin writes appear in the Output tab. |

On Linux, uploading needs your user in the `dialout` group. The app explains this if the port refuses access.

## Adding an IPC call
1. Add the channel and its zod schemas to `ipcContract` in `packages/core/src/ipc.ts`.
2. Implement the handler in `packages/app/src/main/index.ts`. `HandlerMap` makes a missing handler a compile error.
3. Expose it in `packages/app/src/preload/index.ts` and extend the `StudioApi…` type.

## Adding blocks
1. Add a `BlockSpec` (Blockly JSON) and an emitter to an extension in `packages/extensions/src`. Emitters return inline code and `contribute()` keyed snippets to the `includes`, `globals`, `functions` and `setup.init` sections.
2. Add the block to the extension's toolbox category.
3. Cover it with a generator unit test. If it is part of a typical program, also add it to a golden program in `test/golden/programs.ts`, then run `npx vitest run -u` and review the new `.ino` snapshot.

## Coding modes
- **Stage**: sprites, backdrops and sounds for animations, games and stories, with the board's blocks in the same toolbox (run from this computer over USB).
- **Upload**: blocks for the board (Arduino C++ or MicroPython) that are uploaded onto it, with Beginner / Intermediate / Advanced toolboxes, live mode and the 3D Workbench with virtual instruments.
- **Python**: Python 3 on the computer (bundled, offline), with a `tariro` module to drive the board.
All three live in one `.tsp` project file.

## Machine learning
- **ML panel** (the ML button in Upload mode): models trained on the board's own sensors. A model either names what the sensors read (a small neural network) or predicts a number from them (a fitted line or curve). Readings come from the simulator's workbench or from the board over USB. The learner labels them, and training runs on this computer. The Machine learning blocks (`ml_class_is`, `ml_class`, `ml_predict`) then use the model in the simulator, in live mode and in the uploaded C++ or MicroPython, because the trained numbers are written into the program.
- **Reinforcement learning** (in the ML panel): a simulated Tariro car with three distance sensors learns by trial and error (Q-learning) to drive around an arena without crashing. "Use it on the real car" turns what it learned into a sensor model (left, front and right sensors on A0, A1 and A2). Real sensors read differently from the simulated ones, so record some real readings into that model too.
- **Saving models**: any model (sensor, camera, sound or gesture) saves to a `.tariromodel` file and opens in another project.
- **Examples**: *Machine learning car: avoid walls* (a sensor model steers the car on its own) and *AI object car: show it which way* (the camera AI identifies objects or cards and the car drives the way each one says, in Stage mode).

## Phone camera
A phone can be the computer's camera, for photos, videos, Tariro Vision, training AI models and the stage's AI blocks. Open it from ML or Vision → Phone camera, or from "Use a phone camera" in the AI trainer.
- **Phone's web browser (no app)**: the computer serves a sender page over **HTTPS** on the link port + 1, with a self-signed certificate it makes itself (`src/main/services/selfsigned.ts`, ECDSA P-256 through Node's crypto). Phone browsers only allow the camera on secure pages. The phone scans the QR code, accepts the certificate warning once, allows the camera and sends **live video by WebRTC**. If WebRTC cannot connect on that network, it sends JPEG pictures instead. The page offers the front or back camera and a resolution, shows its status, and reconnects by itself. Electron runs with `WebRtcHideLocalIpsWithMdns` disabled, so the phone gets the computer's real LAN addresses.
- **Tariro Android app**: sends JPEG pictures to the computer (port 47820, or the next free one) over the same Wi-Fi or a hotspot.
- **Over the internet**: run `node scripts/camera-relay.mjs` on a server both devices can reach (Node.js 20 or newer, no dependencies), behind HTTPS. The computer connects to the relay with a fresh pairing code, and the phone sends to the relay's address and that code.
- Only a phone with the pairing code is accepted, and nothing listens once the link is closed. A firewall on the computer must allow the two ports.
- The Android app declares `CAMERA`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`. Capacitor's web view turns the page's camera request into Android's runtime request, which needs the permission declared. Before, it was missing, so the camera was refused at once. The app also allows plain `http://` traffic so it can reach a computer on the local network. Only the phone/web build's page may connect to other addresses (`connect-src http: https:`).
- **USB-OTG boards on Android** (`TariroSerialPlugin.java`, usb-serial-for-android): CH340/CH341, CH9102/CH343, CP210x, FTDI, Prolific and any standard CDC-ACM board. The Tariro SMRS, ESP32-S3 native USB, Raspberry Pi Pico and Arduino IDs are added explicitly. DTR and RTS are switched on when a port opens, as on a computer; CDC boards send nothing without DTR. Plugging a board in or out refreshes the list in Send to board, and unplugging closes the link at once. A USB filter (`res/xml/usb_boards.xml`) lets Android offer Tariro Studio when a board is plugged in, and remember the permission.
- **Camera settings** (Vision or the AI trainer → Camera settings): the real permission state (browser/OS), Tariro's own consent switch, front or back camera, resolution, a test picture, and where to allow a blocked camera.

## Tariro Vision (OpenCV)
The Vision button opens computer vision on the camera's picture: this computer's camera, or a linked phone's.
- **OpenCV.js 4.10.0** (official build, bundled offline, `models/opencv-4.10.0/`) runs in a **background worker** (`src/renderer/src/vision/vision.worker.ts`), so the interface never waits for it. The pipeline is in `vision/pipeline.ts`.
- **Processing steps to view**: grayscale, Gaussian blur, Canny edges, threshold (fixed or adaptive), HSV colour mask, crop, processing size.
- **Detectors**: colours, coloured balls, shapes (triangle, square, rectangle, pentagon, hexagon, circle), a line to follow, a white boundary, straight edges, ArUco markers (4×4, 5×5, 6×6) and AprilTag 36h11.
- **Competition presets**: Ball hunt, Line follower, Markers and tags, Colours and shapes.
- **Each object has**: label, a fit/confidence value, x and y, its box, its centre, a track number that stays with the object between pictures, and a distance in cm only once that kind of object is calibrated (pinhole model: a known width at a known distance). Uncalibrated, no distance is shown.
- **Models**: the project's camera model, or any opened `.tariromodel`, runs on the live picture: on the whole picture, and on each object found ("object identification"). Models switch without a restart.
- **Dataset**: capture pictures (once, or four a second while held), add them from files or the phone's gallery, label them, draw boxes, and keep every fifth picture for testing. The dataset trains the project's camera model, which is tested on the held-back pictures, or exports in **YOLO format** (`images/`, `labels/`, `data.yaml`).
- **Computer Vision blocks** (Stage mode): start/stop Vision with a preset, "Vision is running?", capture a picture, "Vision sees …?", the number seen, x/y/width/height/confidence/distance/track of an object, the marker number, and "steer towards … one step". The steer block drives the Tariro motors through the safety layer. There are also blocks to use a model, and to read its class and confidence. If Vision stops getting pictures while a stage program drives motors, they are stopped. Example: *Tariro Vision: chase a red ball*.
- **Object detector (YOLO, ONNX)**: Vision → Model → "Open a YOLO model (.onnx)". It accepts YOLOv5- or YOLOv8-style exports. Class names and input size are read from the model's metadata, or from a `data.yaml` or names file. It runs with OpenCV's DNN module in a second copy of the vision worker, at its own pace, so it never slows the other detectors. Each object found has a class, a confidence and a box; the blocks read them like any other object ("Vision sees person?"). It is slow on a CPU: about 5 s a picture for a 640 × 640 model, about four times quicker at 320 × 320. No model ships with Tariro Studio (YOLO models are AGPL-3.0). The real-model tests run when `TARIRO_YOLO_MODEL` names an `.onnx` file.
- Not yet: Vision blocks in Upload mode (they run on the computer, so they belong to Stage mode).

## Stage and layout
- **Use AI** (Stage): pick what the sprite does when the trained model sees each class (a movement, saying something, moving, or a costume), and what it does otherwise. The script is written into the sprite's code (green flag, video on, forever if/else).
- The camera keeps playing after a panel that showed it closes. Before, the browser paused it, so the stage's video and the AI saw a frozen picture.
- **Phones**: Stage shows the code or the stage, one at a time (with the green flag at hand); controls are compact (34 px).
- **Computers**: a compact toolbar (on screens under 1440 px the tool toggles become icons with tooltips), a narrower code panel with wrapped lines so the whole program is in view, and slimmer workbench panels. The code panel narrows further while the workbench is open.

## 3D workbench
- **Display quality** (Low / Medium / High): Low has no shadows and draws one pixel per pixel, for slow or software graphics. It is chosen automatically when the graphics are software-rendered.
- While a part is placed or dragged, **rings mark the breadboard holes its legs will go into**: green when it fits, red when it does not.
- Part IDs, legs, pin positions and simulation data are unchanged (see docs/CRUMB_RESEARCH.md).

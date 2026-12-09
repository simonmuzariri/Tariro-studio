# Phase 10: integration

8 December 2026, branch `m6-micropython`.

Phase 10 of the roadmap (`EXPANSION_PLAN.md` §7) is integration: a regression pass, safety tests, an REA pass over every environment, the installers, and a hardware matrix. Its exit check is the 17 acceptance criteria, each with its evidence.

Everything that needs hardware or a decision from Omorfo Tech Labs is listed, not assumed. No real board, drone, encoder or camera was connected for this phase.

---

## 1. Regression pass

| Suite | Command | Result |
|---|---|---|
| Unit and integration (core, extensions, app, parts-server) | `npx vitest run packages/core packages/app packages/extensions packages/parts-server` | **749 passed**, 1 skipped (750) |
| Electron end-to-end, built app | `npm run build`, then `npx playwright test` in `packages/app` | 102 tests: **97 passed**, 5 skipped, 0 failed |
| The 4 skipped e2e tests that need the real Arduino toolchain | the same, with `ARDUINO_CLI` set to the bundled arduino-cli 1.3.1 | **all pass** |
| Type checks | `tsc -b` (core, extensions, parts-server); `tsc --noEmit` on the app's web and node configurations | clean |
| Lint | `eslint packages scripts` | clean |

### Re-run on 9 December 2026

This re-run covers everything since the first one: Tariro Online, the website, the shop, and Tariro Online in the desktop and phone apps.

| Suite | Result |
|---|---|
| Type checks (`tsc -b`, the app's web and node configurations, the website) | clean |
| Lint (`eslint packages scripts`) | clean |
| Unit and integration, every package (`npx vitest run`) | **782 passed**, 1 skipped (783) |
| Electron end-to-end, built app, with the real arduino-cli | 102 tests: **100 passed**, 1 skipped (YOLO, as below), 1 failed under load: "M3b: work survives a crash". Run again on its own, it **passed**. |
| New end-to-end test "ONLINE APP" | **passed**: the desktop app connects to a Tariro server by its address, explains a wrong one, signs up, saves a project online, shows Offline without a network, and remembers the server for live classes |
| Website flow (`scripts/site-flow.mjs`) | **66 of 66** checks |

**Tariro Online in the desktop and phone apps (new).** The title bar has a cloud button, "Sign in", in every version. In the desktop and Android apps it first asks for the Tariro server's address, then signs in as in the browser. Without a network it reads "Offline" and does nothing.
- **Desktop:** requests go through the main process (`online:request`), limited like the parts library: only http(s) addresses, only `/api/` paths, no redirects, size caps.
- **Phone:** the app talks to the server directly. Its policy now allows ws(s) for live classes.
- **Live classes on the desktop:** the page's policy allows the chosen server's socket only, from the next start after the server first answers.

**The toolchain-gated tests.** They are "compiler errors mapped to a block", "Verify compiles", "typed C++ on the emulated ATmega328P", "encoders feed the speed-holding program" and "the smart car parks 10 cm from the wall". On the first run, two of them (the encoder and smart-car tests) failed on timing: the machine was compiling while starting a second app, and the start screen took more than the harness's 15 seconds to appear. Run again on an idle machine, both passed.

**The one test still skipped:** YOLO in Vision. It needs a YOLO `.onnx` model, and those are AGPL-3.0, so none is in the repository.

**Two e2e tests were stale** before this work, from commit `729d125`. They were dealt with in the third round (audit report §9): one test was updated, and one was fixed in the app.

---

## 2. Safety tests

| What keeps learners and hardware safe | Tests |
|---|---|
| The safety layer between programs and the board | `core/test/safety.test.ts` (7): it clamps PWM and servo values, limits motor speed on the driver's speed pins only, refuses pins the board does not have, latches the emergency stop until reset, refuses command floods (but not reads), and has a watchdog for a silent app |
| Live mode through that layer, on a pretend Firmata board | `app/test/live.test.ts` (7): the speed limit, bad pins, emergency stop, the watchdog switching the board off, and an unplugged board |
| Emergency stop in the app | e2e "SAFETY: the motor speed limit applies to live mode, and Esc is an emergency stop that stays on until Reset" |
| Real drone guard (Tello) | `core/test/tello.test.ts` (6) and `app/test/tello.test.ts` (4): no moves on the ground, no take-off on a flat battery, the fence and height limits, flips only with 50 % battery and 60 cm height, landing when the app stops sending heartbeats, and the emergency stop cutting the motors. Also the e2e "TELLO: a real-drone flight through the safety guard, against a pretend Tello" |
| Simulated drone | `extensions/test/drone.test.ts` (8): it refuses moves past the height limit or fence and says why, lands itself on a low battery, and falls on an emergency stop |
| Desktop process boundaries | Every IPC call is checked against a zod schema and refused from any frame but the app's own (`core/test/ipc.test.ts`, `app/test/app-protocol.test.ts`). **New in this phase:** 2 tests prove the shared library channel takes only http(s) addresses and `/api/` paths, no other method, and no body over 9 MB. The main process checks the resolved path again before fetching, and does not follow redirects. |
| Shared parts library | `packages/parts-server/test/server.test.ts` (13): scrypt hashing, only token hashes stored, the sign-in limit, ownership, review before visibility, moderation and suspension |

Programs uploaded to a board run on the board itself, outside the safety layer. That is unchanged and stated in the app.

---

## 3. REA pass over every environment

### Every environment in the desktop app

`scripts/phase10-tour.mjs` drives the built desktop app (`packages/app/out` in Electron 44.10.1) through every environment at 1366×768:

- the start screen;
- Blocks in Upload mode;
- the workbench;
- the Part Creator and its shared library tab;
- Vision, ML and Learn;
- Stage, C++ and Python;
- Drones, and a flight.

For each it records whether the page fits the window, any page or console errors, and a screenshot.

**Result: 13 of 13 open; every one fits the window (no scrolling either way); no page or console errors.**
- **Upload:** the desktop toolbar has its one Upload button, and the phone bar's Upload is not shown.
- **Drone flight:** the simulated drone climbed to 80 cm and flew its program.
- **What the page can reach:** no `require`, no `process`, only the app's bridge (`app, camlink, drone, library, live, media, project, serial, toolchain, window`).

Screenshots: `docs/REA_SCREENSHOTS/PHASE10_01_start.png` … `PHASE10_13_drone_flies.png`.

### The packaged app, with REA's static checks

| Check | Result | Evidence |
|---|---|---|
| Electron fuses in the packaged `tariro-studio` binary | RunAsNode **off**, NODE_OPTIONS **off**, Node inspector arguments **off**, app loaded **only from app.asar**, cookie encryption **on**, file-protocol extra privileges **off**, as `electron-builder.yml` asks. Electron enforces asar integrity on macOS and Windows only, so on Linux it is recorded but not enforced. | REA `inspect_electron_fuses`, `ev_63743084b8c3a64875677c22e415630633592abec7c276db8256e8d698725b5f` |
| Release exposure of `app.asar` | No high or medium findings. Two low ones: the asar's files are readable (true of every asar: the code is public anyway), and serialport's own Windows binaries carry their build path (third-party). No source maps ship; no credential markers were found in the text scanned. | REA `audit_release_exposure`, `ev_6a878272f78b03862f7d916d1592a99bd040bce10e18e61e7f96c4a63c52221e` |
| Driving the packaged app | Playwright cannot attach to it, because the hardened fuses refuse the inspector. That is the intended effect, so the tour drives the same built code through the development Electron. Started on its own, the packaged app ran, copied its bundled Arduino toolchain into a fresh profile on first start (316 MB), stayed up, and closed on SIGTERM. | smoke test |

---

## 4. Installers

**Packaging fix found in this phase.** The desktop packages carried `out/web`, the 156 MB web build that the Android app and browsers use, which the desktop app never loads. `electron-builder.yml` now leaves it out.

| Artifact (`packages/app/release/`) | Before | Now |
|---|---|---|
| `app.asar` | 335 MB | **173 MB** |
| `tariro-studio_0.1.0_amd64.deb` | 377 MB | **273 MB** (SHA-256 begins `aa1c1b575d645bfe`) |
| `Tariro-Studio-0.1.0-x86_64.AppImage` | 448 MB | **337 MB** (SHA-256 begins `be1abc130f17127f`) |

Both were built offline from the cached Electron 44.10.1 and electron-builder tools, with the offline Arduino toolchain inside.

**Not built in this phase:** the Windows package. It needs the Windows toolchain bundle (`resources/arduino-data-win32-x64`, about 322 MB), which is no longer on this machine. Making it again means downloading arduino-cli and the AVR tools for Windows, and the disk has about 2.3 GB free. The Setup `.exe` also needs Wine (or a Windows machine). Both are your decision (section 7).

**Not done:** code signing (it needs certificates), and installing the `.deb` (that needs an administrator password).

---

## 5. Hardware matrix

What only real hardware can prove, and the test for each. "Simulated" means it passes against the simulator or a pretend device today.

| Hardware | What to run | Today |
|---|---|---|
| **Tariro (Malkon SMRS)** | Upload Blink, the button and potentiometer-dimmer examples, and the motor examples. Run live mode with the safety layer (speed limit, Esc). Upload from an Android phone over USB-OTG. | Basics, onboard motors and live mode verified on 2026-11-16. The upload failure of 2026-11-17 is not rechecked. Phone upload not tried. |
| Malkon One, Arduino Uno, Nano, Mega | Upload Blink and the traffic-light example; for the Uno, Firmata live mode. | Compile only |
| Malkon ESP32-S3, ESP32-S3-DevKitC-1 | Upload in Arduino C++ and in MicroPython (`main.py` over the REPL); Wi-Fi blocks; Bluetooth LE upload from a phone. | Compile, plus MicroPython against stub hardware |
| Raspberry Pi Pico | MicroPython upload and Blink. | Stub hardware only |
| Rotary encoders on the Tariro car | The "hold speed" and "drive straight" examples; the encoder blocks' counts against a hand-turned wheel. | Simulated (emulated ATmega328P) |
| PCA9685 with the Servo Mini Arm, and a 4 × AA pack | The pick-and-place example. | Simulated |
| Sensors: FC-51, HC-SR04, slot speed sensor, soil moisture, TCS3200, LCD 16×2 | Each module's example on a breadboard. | Simulated |
| DJI Tello | The starter square, with supervision, through the guard; the emergency stop; the video. | Pretend Tello only |
| A webcam and a phone camera | Image, sound and gesture training with a real person; Vision presets; the phone camera link. | Image training with a laptop webcam verified; the rest not |

Each row should be recorded with its date and result in `DEVELOPMENT_PROGRESS.md` when it is run.

---

## 6. Acceptance criteria (brief §29), with evidence

Legend: ✅ implemented and verified in software (tests or the app); 🔌 implemented, waiting for the hardware in §5; 🟡 partly.

| # | Criterion | Status | Evidence now |
|---|---|---|---|
| 1 | Rotary encoders in Tariro Basic Components | 🔌 | Blocks compile for AVR and ESP32. On the emulated ATmega328P the car's encoders feed the speed-holding program (e2e "ENCODER", real toolchain). Not run with a real encoder. |
| 2 | Motors and robotic arms | 🔌 | Tariro motors verified on hardware (2026-11-16). L298N and TB6612 motors, servos, steppers and the five-joint arm compile. The Servo Mini Arm and PCA9685 are simulated on the bench (e2e "KITS", `pca9685.test.ts`). |
| 3 | Program supported microcontrollers | 🟡 | Eight boards: Tariro, Malkon One, Uno, Nano, Mega (Arduino C++); Malkon ESP32-S3 and ESP32-S3-DevKitC (Arduino C++ and MicroPython); Pico (MicroPython). Only the Tariro is verified on hardware. |
| 4 | Train own AI models | ✅ | Pictures, sounds and gestures, trained on the computer and saved in the project (e2e "ML", "AI HELPER", the vision dataset test). Image training verified with a laptop webcam. |
| 5 | Camera access with permission | ✅ | It asks first, shows "Camera on", has a picker and an off switch; the main process allows only the camera and microphone, and only for the app's own pages (e2e "VISION DATASET": camera settings show the permission). |
| 6 | Computer vision in block programs | 🟡 | Stage mode: classes, colours, ArUco markers, QR codes, body points, gestures and sounds (e2e vision and Stage tests). Not in Upload mode, because the models run on the computer. |
| 7 | AI predictions control hardware safely | ✅ | Every live, Stage and Python command passes the safety layer (§2). AI decisions go through the same path (5b), and the autonomy blocks (5c) are built. Uploaded programs are outside it, by design. |
| 8 | Small autonomous cars | 🔌 | Upload mode: obstacle stop, line following, encoder-straight driving and holding speed; Stage mode: colour following and the traffic light. "Park 10 cm from the wall" passes on the emulated chip (e2e "SMART CAR", real toolchain). Not run on a real car. |
| 9 | Drones with blocks | 🔌 | Drone Studio with its simulator, limits, recording and replay, and a Tello guard (§2). Phone layout fixed (audit report §1). A real Tello has not been flown. |
| 10 | 3D circuits in the Simulation Lab | ✅ | The workbench has every board, half and full breadboards, 20 kinds of parts (LEDs, RGB LED, resistors, buttons, switches, pots, buzzer, LCD, traffic light, 9 V battery, LDR, IR, ultrasonic, slot, soil, colour sensor, DC motor, servo, pump, robot car), and the arm, PCA9685, servo, battery-pack and block kits. **Parts the learner designs in the Part Creator** plug into the breadboard, fasten together and drive with the car (audit report §3, §8, §9). |
| 11 | Connect virtual components and simulate | ✅ | Breadboard connectivity and the solver; mistakes are explained (e2e "CHECK", `layout.test.ts`, `circuit.test.ts`). |
| 12 | Virtual instruments | ✅ | Multimeter, oscilloscope and logic view (`instruments.test.ts`, bench e2e). |
| 13 | Simulate microcontrollers and robots | ✅ | The block runner on every board; an emulated ATmega328P for compiled programs (e2e "TYPED", real toolchain); the robot car with encoders; the arm. Not emulated: the Mega and ESP32 chips. |
| 14 | Simulation to hardware | 🔌 | The wiring guide (7i) as a PDF; the same project uploads to the board. Not compared side by side on the Tariro. |
| 15 | Debug programs and hardware | ✅ | Block debugger with breakpoints, stepping and watches; circuit check; "Why isn't it working?" (e2e "DEBUG", "CHECK"). Live debugging tested against a pretend board only. |
| 16 | One project system | ✅ | One `.tsp` holds blocks, code, workbench, stage, Python, AI models, the vision dataset, the drone and custom parts. Older files open. A project with custom parts is written as format 2, so older apps say "made with a newer version" (`project.test.ts`, `custom-part.test.ts`). |
| 17 | Existing functionality still works | ✅ | §1: 749 unit tests, 97 e2e plus the 4 toolchain tests, type checks and lint, on 8 December 2026. Re-run on 9 December 2026: 782 unit tests, 100 of 102 e2e plus the crash test passing on its own, and the new Tariro Online test. |

**Exit check.**
- **Verified in software:** 10 of 17 criteria (4, 5, 7, 10, 11, 12, 13, 15, 16, 17).
- **Waiting only for the hardware in §5:** 5 criteria (1, 2, 8, 9, 14). Each is built and passes in simulation.
- **Partly met:** criteria 3 and 6.
  - 3 needs the boards in §5.
  - 6 is limited by design to Stage mode.

Phase 10 is therefore complete for software. Its exit check closes when the hardware matrix has been run.

---

## 7. Decisions needed before release

1. **Hardware for §5.** Decided 9 December 2026: the Malkon SMRS (Tariro car), the Malkon One and the Malkon ESP32 will be connected to this machine to run their rows. The Tello, the encoder car, the arm and the sensor modules are still to be arranged.
2. **The Windows package.** Decided 9 December 2026: **not built for now.** It is to be built later on a Windows PC, or here once there is more free disk space (2.2 GB left) and Wine. It needs the Windows toolchain (about 322 MB from Arduino's servers).
3. **Code signing.** Windows (Authenticode) and, later, macOS: whose certificates.
4. **Licence.** Decided 9 December 2026: **proprietary**, all rights reserved by Omorfo Tech Labs. Every package's `package.json` says `"license": "UNLICENSED"`, and `LICENSE` at the repository root says so; third-party components keep their own licences.
5. **The shared parts library hosting** (audit report §9).
6. **The AI assistant (5d)**: still left out until a provider and a policy for learners' prompts are chosen.

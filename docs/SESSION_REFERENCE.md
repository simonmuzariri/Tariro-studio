# Session reference: where Tariro Studio stands

A handover for the next working session: what was built, what was decided, how the project
runs, and what is still open. It is a summary of the work up to 14 December 2026. For the
details, read the commits and the documents it points to.

To pick up from here, start a new session with: "Read docs/SESSION_REFERENCE.md and carry on."

---

## 1. The project

- **Tariro Studio** is a block, C++, MicroPython and Python coding app for kids, made by Omorfo
  Tech Labs. It has a 3D workbench simulator, a Part Creator, Stage mode, Drone Studio, AI
  vision and Teach AI, and Tariro Online (accounts, classes, live lessons and a forum). There
  is also a public website with a kit shop.
- **Repository:** `~/Documents/Tariro-studio`, an npm workspaces monorepo. Branch
  `m6-micropython`; the main branch is `master`. Every commit below is pushed to GitHub.
- **Packages:**
  - `core`: types, the circuit simulator, layout, kits, the IPC contract.
  - `extensions`: block packs and examples.
  - `app`: the Electron desktop app, also built for the web and Android (Capacitor).
  - `server`: the Tariro server (Tariro Online, the parts library, sign-in), which also serves
    the website and the web app.
  - `site`: the public website (Vite and React).
- **Licence:** proprietary (`UNLICENSED` in every package, `LICENSE` at the root). Decided
  9 December 2026.

## 2. Working rules agreed with the user

- **Commits:** commit or push only when the user asks. They usually say "commit and push".
  Commit as `git -c user.name="Omorfo Tech Labs" -c user.email=omorfotechlabs@gmail.com commit`,
  ending the message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Never commit `.claude/`.** It holds `launch.json` and a test-accounts file with a
  password.
- **Pushes can fail once** with a GitHub access error; run `git push` again.
- **Design work:** for UI work the user asks for the **unslop** skill. Show the audit and a
  direction, wait for a yes, then build.
- **Website:** no colour gradients and no emoji. No claims that are not true. The site does
  not say the app is free, and it does not list Windows, because there is no Windows build
  yet.
- **Children:** under-13s use a username and their teacher's class code only. No email, no
  Google or GitHub sign-in, and no writing in the forum.
- **Downloads and installs** (npm packages, fonts, tools) need the user's yes first.
- **The machine is small:** 7.8 GB RAM and little free disk space. Run long jobs detached
  (for example `systemd-run --user`), because a session ending can kill child processes. The
  Electron e2e suite takes about 18 to 20 minutes.

## 3. How to build, run and test

```bash
npx tsc -b
```
Type-checks and builds `core`, `extensions` and `server` into `dist/`. The app and site read
`dist/`.

```bash
npm run build
```
Builds `core`, `extensions` and the desktop app (`packages/app/out`).

```bash
npm run build:web -w @tariro-studio/app
```
Builds the web and Android version of the app (`out/web`).

```bash
npm run build:site
```
Builds the website (`packages/site/dist`).

```bash
npx vitest run
```
Runs all unit tests: 795 passed, 1 skipped at last count.

```bash
cd packages/app && ARDUINO_CLI=$PWD/../../resources/arduino-cli/linux-x64/arduino-cli npx playwright test
```
The Electron e2e suite: about 105 tests. Use `-g "NAME"` to run some of them.

```bash
node scripts/site-flow.mjs /tmp/site-shots
```
The website flow: 68 checks.

```bash
node scripts/online-v1-flow.mjs /tmp/online-shots
```
Tariro Online end to end, with a teacher, a 10-year-old student and a phone. It needs
`build:web` and a built server first.

- **Local server for previews:** the `.claude/launch.json` config `tariro-online` serves the
  site at `http://localhost:8787/`, the app at `/app/` and installers at `/downloads/`.
  `tariro-signin-demo` (port 8790) has placeholder Google and GitHub keys, so the buttons
  show.
- **Lint:** `npx eslint packages scripts`.

### Test builds for Linux and Android

Last built 11 December 2026 from `m6-micropython`.

```bash
npm run package
```
Builds the Linux installers into `packages/app/release/`: `Tariro-Studio-0.1.0-x86_64.AppImage`
(about 337 MB) and `tariro-studio_0.1.0_amd64.deb` (about 273 MB). It takes about 15 minutes.
The packing step needs about 1.5 GB of free disk space.

```bash
cd packages/app && export JAVA_HOME=$HOME/Android/jdk ANDROID_HOME=$HOME/Android/sdk && npm run android:sync && cd android && ./gradlew assembleDebug
```
Builds the Android test APK: `packages/app/android/app/build/outputs/apk/debug/app-debug.apk`
(about 119 MB, package `com.omorfotechlabs.tariro.studio`). Use the debug build for testing.
`npm run android:apk` makes a release APK, but it has no signing key yet, so phones will not
install it. The SDK (build-tools 35, android-36) and a JDK 21 are in `~/Android`. The system
Java 25 is not used.

- **Copies for testing** are in `~/Downloads`: `Tariro-Studio-0.1.0-x86_64.AppImage`,
  `tariro-studio_0.1.0_amd64.deb` and `Tariro-Studio-0.1.0-debug.apk`.
- **Installing on a phone:** `~/Android/sdk/platform-tools/adb install -r <apk>`. The phone
  needs USB debugging on and a cable that carries data. Check with `lsusb` that the phone
  appears. Without a cable, send the APK to the phone (Drive, email) or use wireless
  debugging (`adb pair`, then `adb connect`). The APK has not been installed on a phone yet.
- **Installing on Linux:** `sudo apt install ./tariro-studio_0.1.0_amd64.deb`, or make the
  AppImage executable and run it.
- **Disk space is short** (about 1.8 GB free on 11 December 2026). Delete the old
  `packages/app/release/` before running `npm run package`. The npm cache (`~/.npm/_cacache`,
  about 1 GB) can be cleared if more room is needed.

## 4. What was built in this stretch (newest first)

| Commit | What |
|---|---|
| `60d8216` | **Part catalogue on the workbench (14 December 2026):** 35 parts from the tariro-workbench-parts skill, a parts search with pictures, and a tap on the bench folds the parts list. See section 5a. |
| `58cf642` | **Workbench features after BenchTwin and CrumbSim:** see section 5. |
| `c5a2d39` | **Website redesign** in the style of BenchTwin, Tinkercad and CrumbSim: see section 6. |
| `d7e5c6b` | **Teacher and student screens:** a dark live-class "studio bar" for the teacher, a docked live view for students (video, the teacher's blocks, Raise hand), and a calmer Tariro Online panel (My projects, Forum, School, Moderation). The "8 to 18" label was removed from the landing page. |
| `0f36122` | **Class panel:** circuit-board class cards; the class code as keycaps; a header with students, projects shared and live status; student rows with initials; a gallery with board drawings. The server now stores each online project's board. |
| `34b1f60` | **Sign in with email, Google or GitHub**, with password resets by email. See `docs/SIGN_IN_SETUP.md`. |
| `18c36c0` | **Tariro Online in the desktop and phone apps** (a cloud button: it asks for the server address, then signs in; Offline when there is no network). Phase 10 regression re-run; the licence. |
| `0cc2167`, `1f21001` | **Shop:** real product photos and prices in US dollars (section 7). |
| `3965632`, `b6b17b3`, `cfc66b5` | Earlier website versions: landing page, sign up and sign in, docs, kit shop, downloads. |
| `e2332f6` | Tariro Online v1: accounts by role and age, classes, live classes, forum, code agent. |
| `adf0e32` | Phase 10 integration: regression, safety, REA pass, smaller installers. |

Earlier work in the same conversation, all committed:
- **Five demo videos:** blink, irrigation, AI recycling sorter, robotic arm, traffic light.
  They are in `~/Downloads`, with a `/tariro-demo-video` skill in `~/.claude/skills/`.
- **Bench examples and phone work:** the irrigation example, the arm with a block to pick up,
  and the traffic light example; mobile fixes; the Part Creator; the parts library server; the
  e2e suite.

## 5. The workbench (newest features, `58cf642`)

- **Safety mode** (`layout.safety`, on by default). Off: an LED or an RGB colour above 30 mA,
  or a resistor above 0.25 W, burns out. It goes charred with smoke and stays broken until
  "Replace burnt part". A shorted battery gets hot. In code:
  `CircuitSimulator.setSafety / burntParts / replaceBurnt`.
- **Room** (`layout.room`): one light level and one soil wetness for every LDR and soil
  sensor. The bench dims with the light.
- **Tools:** Measure (M), Notes (`layout.notes`, saved with the project), X-ray (X), the
  schematic beside the 3D bench, and Save picture (PNG).
- **Build it for real:** the bench as a parts list, with the fewest Tariro kits that cover it
  (`packages/core/src/sim/kits.ts`). Shop links appear only when a Tariro server address is
  known.
- **Already there before:** Front, Top, Side and 3D view buttons; multimeter, oscilloscope and
  logic view; wiring checks; the robot car, the Servo Mini Arm with PCA9685, the Part Creator.
- **Ideas noted but not built:** an FFT on the oscilloscope (CrumbSim); live-checked learning
  challenges in tiers (CrumbSim) or lessons that check each step (BenchTwin); KiCad and netlist
  export; bench size and snap settings.

## 5a. The part catalogue (`60d8216`, 14 December 2026)

What the user asked for: every part from the **tariro-workbench-parts** skill on the
workbench; a search for parts, each with a picture; and the parts list folding away when the
bench is tapped, on the phone and on the desktop, without changing the workbench's existing
components.

- **The parts (35):** DHT11 bare and KY-015, sound, flame, YL-83 rain plate and YL-38 board,
  water level, LDR module and bare GL5528, HC-SR501 PIR, TTP223 touch, 0.96" SSD1306 OLED,
  28BYJ-48 stepper, ULN2003, JST XH 5-pin plug, NEMA 17, A4988, L298N, relay modules (1, 2
  and 4 channels), ESP8266 NodeMCU, ESP32 DevKit V1, ESP32-S3 Super Mini, XIAO ESP32-C3,
  ESP32-CAM and ESP32-CAM-MB, a 30 V 5 A bench PSU, a multimeter, and the 12 mm tactile
  button in six colours.
- **Where they are:** the models are in `workbench-parts/catalogue/` (about 39 MB, with
  textures shrunk to 512 px), the pictures are in `workbench-parts/catalogue/thumbs/`, and
  `catalogue.json` there holds each part's name, group, keywords and behaviour.
- **How they reach the bench:** `bench/catalogue.ts` turns each part into a Part Creator part
  (`kind: 'custom'` kit) with one imported model. The project does not carry the model: its
  asset is named `catalogue:<file>` with empty data, and `customPartModel.ts` loads the file
  that ships with the app. Pins come from the models' `pin_*` anchors. Parts stand on the
  table in front of the breadboard and are wired with the Wire tool; they do not plug into
  the breadboard.
- **Simulated:** PIR, touch, flame and sound sensors are digital sensors. The LDR module, water
  level and YL-38 board are analog sensors. The tactile buttons are switches. The boards,
  drivers, relays, motors, OLED, DHT11 and tools are models with pins only.
- **Parts list:** a search box (name, group and keywords), group headings (Sensors, Displays,
  Motion, Switching, Boards, Power & tools, Basics), and a picture beside each catalogue part.
  The existing components keep their icons. A tap on the bench (not a drag) closes the list.
  That close is not remembered, so a computer opens the list again at the next start.
- **Adding or changing a part:** build its `.glb` with the skill, copy it into
  `workbench-parts/catalogue/` (lower-case, dashes), add it to `catalogue.json`, then run
  `CHROME=/usr/bin/google-chrome node scripts/workbench-catalogue.mjs`. That writes the
  pictures and `packages/app/src/renderer/src/bench/catalogueData.ts`. Playwright's own
  Chromium is not installed on this PC, so the script needs `CHROME`.
- **Building the skill's parts on this PC:** `pip install --break-system-packages trimesh
  manifold3d pygltflib`. Change the scripts' `/home/claude/tariro_parts` paths to a local
  folder. `NotoSansCJK-Medium.ttc` is missing here: use `NotoSansCJK-Bold.ttc` (the flame,
  rain and stepper scripts need it).
- **Checked:** typecheck and lint pass. In the web build (`npm run build:web`, served by the
  `tariro-online` preview at `http://localhost:8787/app/`) the search, the pictures and the
  tap-to-fold work. The browser pane has no WebGL, so the parts were **not** seen on the 3D
  bench there: check them in a real browser or the desktop app.
- **Git:** this PC has no git name or email. The commit used the repository's earlier author,
  Omorfo Tech Labs.

## 6. The website (`packages/site`)

- **Look:**
  - A dark ink hero with one centred headline, "Build it on screen, then make it real", and the
    3D workbench render below it.
  - Then: a numbers band (52 examples, 8 boards, 4 ways to code, 3 kits); the "Blink an LED"
    video; "Start from a project" with kit filters and board drawings; the app on dark with
    four feature cards; three promises with line drawings (Works offline, Learn by doing, Made
    for classes); demos; teachers; kits; a dark sign-up band and footer.
- **Fonts:** Space Grotesk for headlines, numbers and buttons; Nunito for text; JetBrains Mono
  for labels. Tariro red is the one accent.
- **Pages:** Home, Docs, Shop (with a cart and a checkout that stops at "Payment is coming
  soon"), Download, Account (sign up, sign in, Google and GitHub, forgotten password, finishing
  an account, a new password).

## 7. Products and prices (`packages/site/src/data/kits.ts`)

| Product | Price | Photo |
|---|---|---|
| Tariro Mini Starter Kit (`starter-kit`) | $35 | yes |
| Tariro Robotics Kit Alpha (`robotics-kit`, the only robotics kit) | $120 | yes |
| Tariro IoT Kit (`iot-kit`) | $50 | yes |
| Malkon SMRS (`tariro-board`; the app calls it the Tariro board) | $30 | yes |
| Malkon One (`malkon-one`) | $24 | yes |
| Malkon ESP32 (`malkon-esp32`) | $35 | yes |
| Servo Mini Arm with PCA9685 driver (`servo-mini-arm`) | $65 | yes (background removed) |

Each kit's parts list follows its photo. Some IoT examples (plant watering, irrigation, smart
garden) use a pump and a soil sensor that are not in the IoT Kit. The user has not yet decided
whether to label or hide them.

## 8. Tariro Online and sign-in

- **The server** serves `/api/...`. The desktop app talks to it through the main process
  (`online:request`); the phone talks to it directly. Live classes use WebSocket and WebRTC.
- **Sign-in:** a username, an email (13 and over), Google or GitHub (13 and over). Accounts are
  never joined by email alone.
- **To switch on:** set `TARIRO_PUBLIC_URL`, `TARIRO_GOOGLE_CLIENT_ID/_SECRET`,
  `TARIRO_GITHUB_CLIENT_ID/_SECRET`, `TARIRO_SMTP_URL` and `TARIRO_MAIL_FROM`. Until they are
  set, those buttons and reset emails stay hidden. See `docs/SIGN_IN_SETUP.md`.

## 9. Still open

1. **Hardware tests (Phase 10 §5):** the Malkon SMRS, Malkon One and Malkon ESP32 have not
   been run on real hardware in this stretch. Plug them in and run their rows. See
   `docs/PHASE10_INTEGRATION.md`.
2. **Real keys:** Google and GitHub OAuth apps and an SMTP account. Nothing has been tested
   against the real Google, GitHub or a mail server yet.
3. **The Android sign-in hand-off** to the system browser has not been checked on a device.
4. **The Windows installer** is not built. It needs a Windows PC or more disk space and Wine.
5. **Code signing certificates;** hosting for the parts library and Tariro Online; the
   website's public domain (shop links in the app use the Tariro server address for now).
6. **IoT examples** that need parts the IoT Kit lacks: label or hide them.
7. **Desktop live classes from a new server** work from the next app start after the server
   first answers, because of the page's security policy.
8. **School and Moderation pages** were restyled but not seen in a screenshot. They need a
   school or admin account.

9. **Part catalogue:** see the parts on the 3D bench in a real browser or the desktop app;
   rebuild the desktop installers (`npm run package`) and the Android app (section 3), which
   were started and then stopped. The catalogue adds about 39 MB to both. Possible next steps:
   behaviours for the boards, drivers, relays and OLED, and breadboard plugging for the
   3-pin modules.

## 10. Documents to read for more

- **Phase 10:** `docs/PHASE10_INTEGRATION.md`, with the acceptance criteria, the hardware
  matrix and the decisions.
- **Commercial readiness:** `docs/COMMERCIAL_READINESS_AUDIT.md`.
- **Tariro Online design:** `docs/ONLINE_V1_DESIGN.md`.
- **Sign-in setup:** `docs/SIGN_IN_SETUP.md`.
- **App design and progress:** `docs/IDE_DESIGN.md`, `docs/DEVELOPMENT_PROGRESS.md`,
  `docs/EXPANSION_PLAN.md`.

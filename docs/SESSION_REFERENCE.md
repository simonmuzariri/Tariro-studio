# Session reference: where Tariro Studio stands

A handover for the next working session: what was built, what was decided, how the project
runs, and what is still open. **Live now:** https://studio.omorfotech.co.zw, from `d74b931` (examples, Build from code,
lessons, dashboards; section 24), published on 26 December. The user confirmed the PCB Designer there that day, but has not
yet said how the new work does. It is a summary of the work up to 26 December 2026 (last: section 25). For the
details, read the commits and the documents it points to.

To pick up from here, start a new session with: "Read docs/SESSION_REFERENCE.md and carry on."

---

## 1. The project

- **Tariro Studio** is a block, C++, MicroPython and Python coding app for kids, made by Omorfo
  Tech Labs. It has a 3D workbench simulator, a Part Creator, Stage mode, Drone Studio, AI
  vision and Teach AI, and Tariro Online (accounts, classes, live lessons and a forum). There
  is also a public website with a kit shop.
- **Repository:** `~/Documents/Tariro-studio`, an npm workspaces monorepo. All
  work is on `master` (since 25 December; `m6-micropython` is old). Every commit below is pushed to GitHub.
- **Live site:** https://studio.omorfotech.co.zw, the website, the web app and Tariro Online. **Every push to `master`
  publishes it** (`.github/workflows/deploy.yml`; the server is described in `deploy/README.md`).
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

- **Commits:** commit or push only when the user asks. They usually say "commit and
  publish": a push goes live, so run the checks and `git fetch` first. No branches.
  Commit as `git -c user.name="Omorfo Tech Labs" -c user.email=omorfotechlabs@gmail.com commit`,
  ending the message with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- **Never commit `.claude/`.** It holds `launch.json` and a test-accounts file with a
  password.
- **Pushes can fail once** with a GitHub access error; run `git push` again.
- **Design work:** for UI work the user asks for the **unslop** skill. Show the audit and a
  direction, wait for a yes, then build.
- **Website:** no colour gradients and no emoji. No claims that are not true. The site does
  not say the app is free. A platform's download shows only when its package is on the server.
- **Names in the app:** never KiCad or EasyEDA; say "PCB engine". Tools work inside Tariro's own screens, in light, dark
  and on phones.
- **Children:** under-13s use a username and their teacher's class code only. No email, no
  Google or GitHub sign-in, and no writing in the forum.
- **Downloads and installs** (npm packages, fonts, tools) need the user's yes first.
- **The machine is small:** 7.8 GB RAM and little free disk space. Run long jobs detached
  (for example `systemd-run --user`), because a session ending can kill child processes. The
  Electron e2e suite takes about 18 to 20 minutes. Sessions ended often on 20 December: run any
  job over a few minutes with `systemd-run --user --unit=NAME ... bash -c '... > LOG 2>&1'` and
  read the log afterwards. Logs in the session scratchpad (`/tmp/...`) are lost on a restart.
- **KiCad jobs:** never run two `kicad-cli` jobs at once (the app now queues them), and close any
  KiCad editor windows left open: one stray PCB editor used 1.4 GB and made a DRC take over 5
  minutes instead of under 1.
- **PCB Electron tests:** keep them in `app/e2e/pcb.spec.ts`. Tests in one file run one after
  another; two PCB test files run in parallel start two engines at once, and both time out.
- **Packaging needs the network** briefly (electron-builder checks files on github.com). A
  `getaddrinfo EAI_AGAIN github.com` error is a passing DNS failure: run
  `npm run package -w @tariro-studio/app` again (the app is already built by then).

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
Runs all unit tests: 1469 passed, 1 skipped at last count (26 December 2026), about 10 minutes. That includes
`app/test/pcb-projects.test.ts` (real KiCad), which is slow while KiCad's own editors are open.

```bash
cd packages/app && ARDUINO_CLI=$PWD/../../resources/arduino-cli/linux-x64/arduino-cli npx playwright test
```
The Electron e2e suite: 113 tests. Use `-g "NAME"` to run some of them. Do not run the unit tests at the same time:
on this computer the app then starts too slowly and tests time out.

```bash
node scripts/site-flow.mjs /tmp/site-shots
```
The website flow: 83 checks.

```bash
node scripts/online-v1-flow.mjs /tmp/online-shots
```
Tariro Online end to end, with a teacher, a 10-year-old student and a phone. It needs
`build:web` and a built server first.

```bash
npm run build:web -w @tariro-studio/app && node scripts/responsive-sweep.mjs /tmp/sweep-shots
```
Every screen at nine device sizes (section 20). Add devices and screens to run part of it, for example
`phone,tablet-upright blocks,bench`.

- **Local server for previews:** the `.claude/launch.json` config `tariro-online` serves the
  site at `http://localhost:8787/`, the app at `/app/` and installers at `/downloads/`.
  `tariro-signin-demo` (port 8790) has placeholder Google and GitHub keys, so the buttons
  show.
- **The PCB Designer online** (needs the local server of section 21 and Chrome; `GL=1` uses the graphics chip):
  `node scripts/online-pcb-flow.mjs <address> <token file> <pictures folder>` draws and makes a board;
  `online-pcb-make.mjs` (same arguments, then `phone` if wanted) fills, opens the 3D window and makes the Gerbers;
  `pcb-fab-compare.mjs` compares our Gerbers with the engine's.
- **After a push:** `https://api.github.com/repos/simonmuzariri/Tariro-studio/actions/runs?head_sha=<full commit>` says
  whether the deploy passed (`gh` is not installed).
- **Lint:** `npx eslint packages scripts`.

### Packages for Linux, Windows and Android

**The real ones are made on GitHub:** Actions → Build packages → Run workflow (section 25, `deploy/README.md`). The rest of
this part is about building on this computer.

### Test builds for Linux and Android

Linux installers last built 21 December 2026, 19:21, from `368d1a8` (board editor, calculators, automatic engine
setup). They lack everything since, sections 20 to 24 included: rebuild them before sharing. The `.deb` depends on Flatpak (checked),
and the packaged app was started and ran without app errors. The Android APK was last built 22 December 2026, from
`d54659f`'s code, so it lacks sections 21 to 24.

```bash
npm run package
```
Builds the Linux installers into `packages/app/release/`: `Tariro-Studio-0.1.0-x86_64.AppImage`
(about 314 MB) and `tariro-studio_0.1.0_amd64.deb` (about 243 MB). It takes about 15 minutes.
The release build cannot be driven by Playwright (its Electron fuses block the inspector flags), so
the e2e suite runs on the dev build; smoke-test a package by starting `release/linux-unpacked/tariro-studio`.
The packing step needs about 1.5 GB of free disk space.

```bash
cd packages/app && export JAVA_HOME=$HOME/Android/jdk ANDROID_HOME=$HOME/Android/sdk && npm run android:sync && cd android && ./gradlew assembleDebug
```
Builds the Android test APK: `packages/app/android/app/build/outputs/apk/debug/app-debug.apk`
(about 142 MB, package `com.omorfotechlabs.tariro.studio`). Use the debug build for testing.
`npm run android:apk` makes a release APK, signed when `TARIRO_ANDROID_KEYSTORE` (the key file) and
`TARIRO_ANDROID_KEYSTORE_PASSWORD` are set (`scripts/android-key.sh` makes the key); unsigned, phones will not install it. The SDK (build-tools 35, android-36) and a JDK 21 are in `~/Android`. The system
Java 25 is not used.

- **Copies for testing:** `~/Downloads/Tariro-Studio-0.1.0-debug.apk` is from 22 December, before the PCB Designer
  worked online. The `.deb` and
  AppImage in `~/Downloads` are older (21 December, 00:30, before the board editor); the newer ones are in
  `packages/app/release/`, and that `.deb` is the one installed on this computer.
- **Installing on a phone:** `~/Android/sdk/platform-tools/adb install -r <apk>`. The phone
  needs USB debugging on and a cable that carries data. Check with `lsusb` that the phone
  appears. Without a cable, send the APK to the phone (Drive, email) or use wireless
  debugging (`adb pair`, then `adb connect`). The APK has not been installed on a phone yet.
- **Installing on Linux:** `sudo apt install --reinstall <full path to the .deb>` (every build is still numbered
  0.1.0, so apt needs `--reinstall` to replace one with another), or make the AppImage executable and run it.
- **Disk space is short** (about 4 GB free on 26 December 2026, after KiCad's ~6 GB Flatpak install). Delete the old
  `packages/app/release/` before running `npm run package`. The npm cache (`~/.npm/_cacache`,
  about 1 GB) can be cleared if more room is needed.

## 4. What was built in this stretch (newest first)

| Commit | What |
|---|---|
| `d74b931` | **Examples with their real circuits, Build from code, more lessons, dashboards (26 December 2026):** one builder for every circuit, 18 new lessons, a home page for students, teachers and schools, and workbench fixes (stepper wiring, the hand-built car, small laptops). See section 24. |
| `3bcf79c` | This file brought up to date. |
| `eef3735` | **3D parts, a 3D window, Gerber and drill files online (25 December 2026):** zone filling, Gerbers, drills, the package and the 3D board are made in the page; a Gerber viewer. See section 23. |
| `8330202` | **The PCB Designer fills the window (25 December 2026):** folding panels, one parts picker with search and dragging, parts that look real. See section 22. |
| `604c293`, `b9b9b68` | The PCB part libraries are credited on the terms page; a GitHub action, "Install part libraries", puts them on the server (done). |
| `4a29956` | **Circuit boards online (25 December 2026):** the PCB Designer in the web app, on projects in the person's account. See section 21. |
| `de33e11` | **Sign up with Google, Facebook or GitHub** once the server has their keys; the deploy copies them from the repository's secrets. |
| `988f935` | People can delete their own account; teachers can delete class seats. |
| `636afde` | Privacy policy and terms (`/privacy`, `/terms`). |
| `45bef35`, `8824d9f` | One new sign-in design for the website and the app. |
| `5ec5801` | The web app needs a sign-in; Facebook added. |
| `3b4417e` to `c394d45` | **Deploying (24 December 2026):** a push to `master` publishes studio.omorfotech.co.zw. |
| `d54659f` | **Every screen fits every device (22 December 2026):** a sweep script that checks 25 screens at nine sizes, the PCB Designer on phones and tablets, the board and schematic editors at any width, Python, dock tabs, touch sizes; a new Android test APK. See section 20. |
| `368d1a8` | **Board editor in the app, calculators, automatic engine setup (21 December 2026):** the PCB layout tab became a real editor with its own routing, autorouter and live checks; engineering calculators; on Linux the app installs KiCad by itself. See section 19 and `docs/EDA_FEATURE_STATUS.md`. |
| `e09643b` (21 Dec, boards on the bench) | **3D boards in the parts skill's quality, and PCBs on the workbench (21 December 2026):** the 3D view paints each board from its own copper, mask and silkscreen; "Use on the workbench" makes the board a part whose resistors, LEDs, buttons and other simple parts work in the simulator. See section 18. |
| `a6c12d3` (21 Dec, schematic editor) | **Schematic editor, other-tool imports, ODB++ and IPC-2581 (21 December 2026):** the Schematic tab became a real editor with every schematic tool; boards from Altium, Eagle, PADS, CADSTAR, P-CAD and Fabmaster; two more manufacturing formats. See section 17. |
| `450968c` (20 Dec, PCB Design Studio) | **PCB Design Studio, first round (20 December 2026):** the audit and gap report, the autorouter (Freerouting), board facts and design rules, the manufacturing wizard with a readiness gate, a better 3D board view, and the core rules for Omorfo PCB orders and design requests. See section 16. |
| (20 Dec, PCB Designer) | **PCB Designer (16 to 20 December 2026):** circuit-board design inside Tariro Studio with KiCad as the hidden engine: projects, schematic and PCB editing, live previews, 3D, ERC/DRC, manufacturing exports, the Electronics Assistant, an EDA-style layout and the user's own icons. See section 15. |
| (20 Dec, PCB Designer) | **Robot car IR distance sensors:** two Sharp-type IR sensors on the car's bumper corners (`irPair` on the chassis, `carIrPins`, `carIrId`), simulated as analog dividers the workbench sets from the wall distance; the ML wall-avoiding car example uses them. Test: `core/test/car-ir.test.ts`. |
| (15 Dec, breadboard plugging) | **Real instruments, cars built by hand, rebuilt basic parts (15 December 2026):** one Boards section with pictures, the buzzer's sound, a bench supply and multimeter that work like real ones, robot cars built part by part and moved by hand, the eight drawn-in-code parts rebuilt with the parts skill. See section 12. |
| (15 Dec, breadboard plugging) | **Breadboard plugging, the skill's breadboards and jumper wires, faster dragging (15 December 2026):** catalogue sensors and displays push into the breadboard, 7 new parts, duplicates hidden, the skill's breadboards on the bench, Dupont jumper ends, right-click puts a tool down, lighter models. See section 13. |
| `8029472` | **Boards, the 4WD car and an example for every part (14 December 2026, night):** five ESP boards, the 4WD robot car, 53 catalogue parts, pictures for every part, the parts list redesigned, 36 part examples. See section 11. |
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
- **Sign-in:** a username, an email (13 and over), Google, Facebook or GitHub (13 and over). Accounts are
  never joined by email alone.
- **The web app needs a sign-in** (since 25 December); the desktop and Android apps do not.
- **On the live site today** (checked 26 December): username and email sign-in work. Google, Facebook, GitHub and reset
  emails are off, because their keys are not set.
- **To switch on:** add the Google, Facebook and GitHub keys to the repository's secrets on GitHub and run the deploy again;
  put `TARIRO_SMTP_URL` and `TARIRO_MAIL_FROM` in the server's `/opt/tariro-data/env`. Until then those buttons and
  emails stay hidden. The exact steps are in `docs/SIGN_IN_SETUP.md`.

## 9. Still open

1. **Hardware tests (Phase 10 §5):** the Malkon SMRS, Malkon One and Malkon ESP32 have not
   been run on real hardware in this stretch. Plug them in and run their rows. See
   `docs/PHASE10_INTEGRATION.md`.
2. **Real keys:** Google, Facebook and GitHub sign-in and an SMTP account (section 8). None is set on the live
   server, and nothing has been tested against the real services yet.
3. **The Android sign-in hand-off** to the system browser has not been checked on a device.
4. **The Windows installer** is built by the "Build packages" workflow, which has not run yet (section 25).
5. **Code signing certificates.** (Hosting and the domain are done: studio.omorfotech.co.zw.)
6. **IoT examples** that need parts the IoT Kit lacks: label or hide them.
7. **Desktop live classes from a new server** work from the next app start after the server
   first answers, because of the page's security policy.
8. **School and Moderation pages** were restyled but not seen in a screenshot. They need a
   school or admin account. (The new school home page of section 24 was seen, in light, dark and on a phone size.)

9. **Part catalogue:** possible next steps: behaviours for the boards, drivers, relays and OLED. (The parts are in
   the current Linux and Android builds.)

10. **PCB engine for everyone** (decided by the user, 21 December 2026: people only download Tariro Studio):
    - Linux: built; try it on a clean Ubuntu computer without KiCad (about 1.5 GB to download).
    - Web: done without an engine; Tariro makes the files itself (section 23). Only STEP, ODB++, IPC-2581, ray-traced
      pictures and the engine's full ERC and DRC would need KiCad on Omorfo's server, with more memory and disk there.
    - Android: the same screens, signed in to Tariro Online, but no APK has been built or tried since.
    - Windows: built, not yet run on a Windows computer (section 25). macOS: not built; the start page links to kicad.org.
    - Freerouting and Java are not in the installers (the in-app autorouter needs neither).

11. **PCB Designer:** **order one small real board** from the online files, the one proof still missing; then the list at
    the end of section 19 (SPICE first), the slow in-app DRC and its failing
    "template project" test, the `test.fixme` from section 16, and orders and design services (G6 and G7 in
    `docs/PCB_STUDIO_GAP_ANALYSIS.md`).

12. **Devices:** install the APK on a real phone and tablet; a release APK needs a signing key; Safari on iPhone and
    iPad has not been tried; no pinch zoom in the board editor; rebuild the Linux installers.

13. **After section 24:** see the new work on the live site signed in (nobody has checked it there yet: the dashboard opening
    by itself, an example, Build from code); typed MicroPython builds a circuit but does not run on the bench.

## 10. Documents to read for more

- **Phase 10:** `docs/PHASE10_INTEGRATION.md`, with the acceptance criteria, the hardware
  matrix and the decisions.
- **Commercial readiness:** `docs/COMMERCIAL_READINESS_AUDIT.md`.
- **Tariro Online design:** `docs/ONLINE_V1_DESIGN.md`.
- **Sign-in setup:** `docs/SIGN_IN_SETUP.md`.
- **PCB Design Studio gap analysis and progress:** `docs/PCB_STUDIO_GAP_ANALYSIS.md`.
- **What is built, partial and planned in the PCB Designer:** `docs/EDA_FEATURE_STATUS.md`.
- **PCB Designer:** `docs/PCB_DESIGNER.md` (architecture, finding KiCad, security, licences, tests;
  internal, so it names KiCad). Screenshots: `docs/evidence/pcb-designer/`.
- **App design and progress:** `docs/IDE_DESIGN.md`, `docs/DEVELOPMENT_PROGRESS.md`,
  `docs/EXPANSION_PLAN.md`.

## 11. Boards, the 4WD car and an example for every part (14 December 2026, night)

What the user asked for: read this file; find the four-wheel drive chassis they could not see;
pictures in the parts search for the parts that existed before the catalogue; organise the workbench
with the **unslop** skill; an example for every component, each one working; and the catalogue's
boards in the board list, programmable, with the libraries they need. The user was asleep and said
to go ahead, so the unslop direction was not shown for approval first.

- **The 4WD robot car:** it was never in the app, only in the skill (`robot_car_4wd_kit.py`). Built
  into `workbench-parts/robot-car-4wd.glb` (textures shrunk to 512 px, about 8.7 MB). The robot car
  part has a `fourWheel` option (`chassis` kind); all four wheels turn, the left pair with Motor A and
  the right pair with Motor B; the board sits on its top plate (`ON_CHASSIS_4WD`); the camera pulls
  back for it. Parts list: Robot cars → 4WD robot car.
- **New boards** (`packages/core/src/boards.ts`): ESP32 DevKit V1 (`esp32:esp32:esp32doit-devkit-v1`),
  NodeMCU ESP8266 (`esp8266:esp8266:nodemcuv2`, a new family `esp8266`), ESP32-S3 Super Mini
  (`esp32s3:CDCOnBoot=cdc`), XIAO ESP32-C3 and ESP32-CAM (`esp32cam`, through the ESP32-CAM-MB).
  - On the bench they are the catalogue's 3D models, with pins from the models' `pin_*` anchors
    (`devboards.ts`); they plug into the breadboard too.
  - `analogShared` (in `PinMap`): A0… are the same pins as their GPIOs in the simulator.
  - Libraries: the ESP8266 board package (`esp8266:esp8266@3.1.2`) joins the ESP32 one in
    `toolchain-pins.ts`, installed from the app on first use. ESP32 boards use ESP32Servo; the
    ESP8266 uses its core's Servo. Wi-Fi blocks write `ESP8266WiFi.h` and `ESP8266HTTPClient.h`
    on the ESP8266; MicroPython reads its single ADC with `ADC(0)`.
- **Catalogue:** 53 parts. Added from the skill: TT gear motor, 65 mm wheel, encoder disc, 4 × AA
  holder, three RGB LEDs, nine 5 mm LEDs, SMD 2835 and COB. The data moved to
  `packages/core/src/parts/catalogueData.ts` (with `catalogue.ts`), so examples can use the parts;
  `scripts/workbench-catalogue.mjs` writes it there now.
- **Simulator** (`circuit.ts`): relay channels, an L298N channel, a ULN2003 stepper (half-steps from
  the pattern on IN1–IN4), an A4988 (a step per rising edge on STEP), a DHT11 (`dhtRead`) and an
  SSD1306 OLED (`display`); the `sensor_dht` and `oled_*` blocks run in the simulator. Matching Part
  Creator behaviours: `rgb`, `battery`, `ldr`, `relay`, `motor-driver`, `stepper-4`, `step-dir`,
  `dht`, `oled`. Catalogue models show what they do on their named nodes (an LED's `glow`, a relay's
  `led_ch1`, a motor's `tt_shaft`, the OLED's `oled_active`).
- **Pictures for the older parts:** `scripts/workbench-builtin-thumbs.mjs` adds each part in the web
  app (the `tariro-web-dev` preview on port 5199) and draws it alone with `__tariroBench.thumbnail`,
  writing `workbench-parts/catalogue/thumbs/builtin-<kind>.png` (22 parts, 3 cars, 4 kits).
  `ONLY=led,battery` makes just those.
- **Parts list (unslop):** `bench/PartsDrawer.tsx`. Direction: a parts organiser drawer; tactile,
  orderly, friendly; the rendered pictures are the moment; section heads with a mono count. Every
  part is a picture tile, three to a row, in sections that fold; buttons and 5 mm LEDs are one tile
  each with colour swatches; robot cars and kits are searchable too. The panel is 272 px wide, the
  board and breadboard pickers sit side by side above the search.
- **Examples:** 36 in `packages/extensions/src/examples-parts.ts` (kit `Parts`), one or more for every
  built-in part, catalogue part and new board. File → "Examples · every part" opens them.
  `test/parts-examples.test.ts` checks that every part is in an example, that each is wired right,
  and that each does its job in the simulator.
- **Checked:** 1092 unit tests pass (1 skipped); typecheck passes. The new examples compile with
  arduino-cli for the Malkon One and Uno, and the ESP32 DevKit V1, S3 Super Mini, XIAO and ESP32-CAM
  blinks compile (the ESP32 and ESP8266 cores are installed in `~/.arduino15` on this PC). The 4WD car
  and the weather station were seen on the 3D bench in headless Chrome.
- **Still open:**
  1. The OLED's text does not show on the 3D bench in the web app (`simPart('oled')` has no text
     there, though the unit test does): check how the app's run reaches `display`.
  2. The NodeMCU blink does not compile yet; the compiler's error was not read.
  3. Lint, the e2e suite, a phone check and new installers were not run.

## 12. Real instruments, cars built by hand, rebuilt basic parts (15 December 2026)

What the user asked for: older parts in the same quality as the catalogue's; a picture for every board in
Select Board; the buzzer making its sound; all boards together on the workbench, without the drop-downs above
the parts list; boards put on and taken off the robot car; the car moved by hand and every robot built from
the ground up, each part chosen and placed by the user; a bench supply that shows only what the user set,
plugs into the mains, switches on and off and is set with its knobs; a multimeter that stands on its own and
works as a real one. Then: check the parts skill for new parts.

- **Boards and breadboards** (`Workbench.tsx`): the board and breadboard drop-downs are gone. The parts list
  starts with a Boards section (all 13 boards, pictures from `assets/boards/thumbs`, the one on the bench
  pressed; tapping it again puts it away) and a Breadboards section (400 and 830 holes). The catalogue's ESP
  models that are boards now (`BOARD_MODELS`) are not listed twice; the ESP32-CAM-MB stays. Select Board has
  pictures for the five ESP boards (`boardPicture()` in `BoardButton.tsx`). Test ids: `bench-board-<id>`,
  `bench-breadboard-half|full` (the e2e suite uses them).
- **Sounds** (`bench/buzzerSound.ts`, `benchSound`): a buzzer that is sounding plays an active buzzer's note
  (2.7 kHz); a multimeter on continuity beeps (4 kHz) under 50 Ω.
- **Bench supply** (catalogue `bench-psu`, behaviour `bench-supply`; circuit part `bench-supply`): CV until
  the load draws the current limit, then CC (the voltage falls; a short just holds the limit). Its settings
  are the fixture's `instrument` (`plugged`, `on`, `volts` 0–30, `amps` 0–5; new: unplugged, off, 5 V, 1 A).
  The panel (`InstrumentControls.tsx`) has the mains plug, the power button and four knobs (V and A, coarse
  and fine: drag, wheel or arrow keys). On the model (`instrumentModels.ts`) the knobs turn, the button sits
  in, a mains lead shows while plugged in, and the screen shows only the output and the set values.
- **Multimeter** (catalogue `multimeter`, behaviour `meter`): stands on its opened tilt stand (`STANDING` in
  `parts/catalogue.ts` leans it 70°, pins turned with it). Dial: OFF, V~, V⎓, mV, Ω, continuity, diode, A~,
  A⎓ (`METER_DIALS`). Volts: 10 MΩ across V/Ω–COM; amps: 50 mΩ shunt A–COM (across a supply: "fuse blows");
  ohms and diode test with the power off (`measureResistance`, `measureDiode`), a warning if there is a
  voltage. The 3D dial turns and the LCD shows the reading.
- **Settings without a rebuild:** `CircuitSimulator.setInstrument()` changes a supply's knobs or a meter's
  dial while a program runs; `useSimulation` leaves those fields out of the circuit key.
- **Robot cars built by hand** (`layout.ts`: `CAR_PARTS`, `carSteps`, `carFitted`, `carMissing`): a new car is
  the bare chassis (`fitted: ['chassis']`); Build the robot car in the parts list fits each part (2WD: motors,
  wheels, ball caster, battery; 4WD: motors, four wheels, battery holder). Tapping a fitted part takes it off
  with what hangs on it. Only fitted pieces show (`setFitted` in `chassisModel.ts`); it drives once its motors
  and wheels are on, and Problems says what is missing. A car with no `fitted` (examples, older projects) is
  built. **Board on the car** puts the board on the deck or takes it off (`boardOff`, `boardOnCar()`). A
  selected car is dragged about the table (grabbing the board on it moves the car too); it starts from there
  (`home`). Test hook: `__tariroBench.screenOfCar()`.
- **Basic parts rebuilt** (`workbench-parts/bench/`, 12 GLBs, about 3 MB): LEDs (one per colour), RGB LED,
  LDR, resistor (bands painted for its value at run time), 6 × 6 mm button (plunger moves), slide switch
  (lever slides), trimmer with a knob (turns), 12 mm active buzzer. Built by
  `workbench-parts/scripts/bench_basics.py` in the bench's part frame (first leg's hole at the origin, legs
  along +x on the 2.54 mm grid, 4 mm into the holes). Loaded by `bench/basicModels.ts`. Pictures remade with
  `ONLY=led,resistor,... node scripts/workbench-builtin-thumbs.mjs`; breadboard pictures with `ONLY=breadboard`.
- **Running the skill's scripts on this PC:** they import examples that write to `/home/claude/tariro_parts`.
  Copy the skill's `scripts/` and `examples/` to a folder, replace that path (and `NotoSansCJK-Medium` with
  `-Bold`), and run with `SKILL_DIR=<the copy>`. Python playwright is not installed: render checks were done
  with a small Node script using the repo's Playwright and `/usr/bin/google-chrome` (SwiftShader).
- **Skill check:** the skill (unchanged since 14 December, 01:17) has no part the workbench lacks; the models
  in `~/Downloads` are older ones already in use. The breadboard was kept as it is.
- **Checked:** 1097 unit tests pass (1 skipped), with new tests for the supply and the meter
  (`core/test/bench-instruments.test.ts`) and the meter example; typecheck and lint pass. Seen in headless
  Chrome: the supply's knobs and screen, the meter standing with its dial and LCD, both cars built step by step,
  the car dragged with and without its board, the eight parts in a breadboard.
- **Still open:**
  1. The Electron e2e suite was not run (its board, breadboard and car steps were updated).
  2. The supply's knobs and the meter's dial are worked from the panel, not by dragging them on the 3D model.
  3. `tone()` frequencies are not passed to the simulator; the buzzer always plays the active buzzer's note.
  4. Still open from section 11: OLED text on the 3D bench, the NodeMCU blink compile, a phone check, new
     installers.

## 13. Breadboard plugging, real breadboards and jumper wires, faster dragging (15 December 2026)

What the user asked for: catalogue sensors and displays that would not go into the breadboard; the new parts
in the tariro-workbench-parts skill (including its breadboards and jumper wires); no duplicated parts; the
multimeter's details panel and outline (they broke on the bench); the whole app's look (unslop and
frontend-design); smooth dragging (it lagged, worst with the soil moisture sensor); right-click to put the
Wire tool down; the Android build; commit and push.

- **Catalogue parts in the breadboard** (`parts/catalogue.ts`: `withLegs`): `scripts/workbench-catalogue.mjs`
  now writes each part's `legs` (the biggest group of header pins or leads that point down or sideways:
  `LEG_KINDS`). `catalogueDef` turns the part so those pins point down in a row along x on the 2.54 mm grid
  (right-angle modules stand up on their pins, components towards the learner) and gives it a `plug` with
  `depth` (how far the pins go in: 6 mm for header pins, 4 for leads); version 1.1.0, so projects saved with
  1.0.0 are offered "Use version 1.1.0". Parts whose pins point up, sit in two rows or are 5 mm apart stay on
  the table (L298N, ULN2003, A4988, 2/4-channel relays, rain plate, 16 mm pot). `catalogue.json`
  `"breadboard": false` opts a part out (rain plate, sonar holder).
  - A new part goes straight into a free place (`freePlugHoles` in `layout.ts`: rows from the edges in,
    one free column either side). Dragging a part over the breadboard shows green or red rings on its
    holes and pushes it in on release (`plugSpot` in `scene.ts`); dragging it off pulls it out.
- **New parts** (from the skill, built with its scripts, textures shrunk): buzzer module KY-012, 30 mm and
  23 mm piezo alarms, 12 mm, 16 mm (B10K) and 24 mm panel potentiometers, the ultrasonic pan holder (HC-SR04
  on a 9 g servo). Examples: "Three beepers", "Three knobs", "Ultrasonic sensor sweep".
- **Duplicates:** the catalogue's red/green/blue/yellow/white 5 mm LEDs, bare RGB LED and bare LDR are
  `hidden` in `catalogue.json` (not in the parts list; kept for older projects and examples).
- **Breadboards** (`workbench-parts/scripts/bench_breadboards.py`, writes `workbench-parts/bench/
  bench-breadboard-half|full.glb`): the skill's breadboard script (body, hole funnels and liners, spring clips,
  print) on the bench's own grid: row a at the far side, one rail hole per column, + rails outside. Loaded in
  `makeBreadboard`; the drawn board shows until it loads. Pictures remade (`ONLY=breadboard`).
- **Jumper wires:** every wire ends in a Dupont housing (`dupontEnd` in `scene.ts`: 2.54 × 2.54 × 14 mm, latch
  window, crimp): male into holes and headers, female over a module's pin; the cable runs from housing top to
  housing top. A "Jumper wires" tile (Breadboards section, picture from the skill's jumper set) takes up the
  Wire tool. **Right-click** on the bench (not a right-drag) puts the Wire tool, or any tool, down.
- **Faster dragging:** pointer moves are handled once a frame (`onMove` → `flushMove` → `handleMove`), so a
  drag no longer raycasts and rebuilds wires for every mouse event. The soil moisture, LCD, traffic light and
  colour sensor models had huge textures (soil: 14 × 960 × 2880 px, 24 MB); shrunk to 1024 px (soil 0.86 MB,
  LCD 1.6 MB, traffic light 0.6 MB, TCS3200 0.9 MB), with no visible change in a side-by-side render.
- **Multimeter:** its panel used the class `inst-meter`, which the Instruments drawer styles as two columns,
  so the dial ran off the panel; now `inst-dmm`. The red outline is measured from visible meshes only and is
  redrawn once a part's model has loaded.
- **Look of the app (unslop):** the app already has a designed system (version 3: quiet neutral chrome,
  Tariro red for the next action, Nunito, own icons), so this was a polish pass: form labels in ML, Vision,
  camera and the dataset thumbnails from 700/800 to 600, table and hint padding on the 4 px grid. Instrument
  displays keep their bold digits on purpose. No copy problems found.
- **Test hook:** `__tariroBench.screenOfConnection(id)` (a hole's or pin's place on screen).
- **Checked:** 1135 unit tests pass (1 skipped), typecheck and lint pass (lint also fixed in
  `workbench-builtin-thumbs.mjs`). In headless Chrome: parts go into the breadboard on adding, duplicates are
  gone from the list, the new breadboard renders with its holes and rails, a wire is drawn, right-click puts
  the Wire tool down.
- **Still open:**
  1. Dragging a part onto the breadboard, and the Dupont ends close up, were not seen in a screenshot.
  2. Drag smoothness was not measured on a phone.
  3. The skill's banana test leads and multimeter probes are not used: the bench draws the instruments'
     leads itself. The skill's mini (170) breadboard is not offered.


## 14. Fits every screen, cars built from the details, test leads, easy wires (15 December 2026, evening)

What the user asked for: the app had to fit and work on small phones, tablets and computers (buttons were hidden
at the top on a tablet); motors and wheels fitted to the chassis from their details, then their wires connected;
test probes ready on the multimeter and the bench supply; wires as easy to draw and move as in CRUMB or Proteus.
Done in unslop polish mode: the existing design system kept, only fit, touch size and interaction changed.

- **Fit:** the phone layout (top bar, More sheet, bottom Run bar) now covers upright tablets too (`PHONE_QUERY`
  900 px in `ui/phone.ts` and styles.css). The safe areas (`--sat/--sab/--sal/--sar`: the browser's
  `env(safe-area-inset-*)` or Capacitor's `--safe-area-inset-*`) apply at every size: the Android app is drawn
  edge to edge (target SDK 36), and on a tablet the top bar sat under the status bar. The desktop toolbar wraps
  to a second row instead of cutting buttons off. The bench folds its panels by its own width (`narrowBench`):
  one panel at a time, the parts list opens under the bench toolbar, and selecting something on a narrow bench
  opens its details sheet. Touch screens get 40 px bench buttons.
- **Robot cars:** a new car is the bare chassis with no motors. `onCar: 'A' | 'B'` on a DC motor fits it to the
  car's left or right side (core helpers `carMotorSlots`, `carWheelSlots`, `carMotorOn`, `carSideOf`,
  `carPartNeeds`; tests in `core/test/car-fitting.test.ts`). A DC motor's or the catalogue TT motor's details
  show Robot car: Left motor / Right motor (`bench/CarFit.tsx`); the catalogue 65 mm wheel shows the free
  wheels. Wires go to chooses the board's motor terminal or breadboard holes (to wire to an L298N). The car's
  own details show its building steps. Older projects (a car with no `fitted`) keep their terminal motors.
- **Test leads:** the multimeter (black COM, red V/Ω) and bench supply (red +, black −, crocodile clips) come
  with leads lying in front of them (`TEST_LEADS`, `layParkedLeads` in `scene.ts`); drag one onto a hole or pin.
  A wire from an instrument jack is drawn as a test lead; dropping its tip on empty table puts it back. The
  instruments now stand beside the breadboard (`BENCH_SPOTS`).
- **Wires:** with a mouse, drag from an empty hole or pin to another to run a wire, with a live preview; the
  Wire tool does the same by touch (or click, click). Press any wire's plug to take that end to another hole.
  Handles are bigger. Test hook: `__tariroBench.screenOfParkedLead(conn)`.
- **Checked:** 1139 unit tests pass (1 skipped), typecheck and lint pass. Seen in headless Chrome at 360×740,
  820×1180, 1024×768, 1280×800 and 1440×900: the layouts, a car built from the details, a wire dragged and
  moved, a meter probe put in a hole.
- **Still open:** the Electron e2e suite was not run (adding a car no longer adds motors); not tried on a real
  phone or tablet, or in the Android build; a car motor wired to the breadboard keeps its leads where they were
  drawn while the car drives.

## 15. PCB Designer (16 to 20 December 2026)

What the user asked for: a professional PCB design module inside Tariro Studio, built on KiCad rather
than a new engine: projects, schematic and PCB editing, component libraries, 3D, design checks,
manufacturing exports and an AI Electronics Assistant that makes real, editable projects. Later:
redesign it with the unslop and frontend-design skills (no emoji), use the user's three icons,
**never name KiCad in the interface** (users should see "a PCB tool inside Tariro Studio"), and take
the editor layout from EasyEDA (`https://easyeda.com/editor`).

- **Where it is:** toolbar button **PCB** and a **PCB Designer** card on the Home screen (More). A
  full-window panel: `packages/app/src/renderer/src/pcb/` (`PcbDesigner.tsx`, `pcb.css`,
  `Board3D.tsx`, `BoardThumb.tsx`, `PartGlyph.tsx`). Projects live in `~/Documents/Tariro PCB`.
- **Engine:** KiCad 8 or later, run as separate programs. `main/services/kicad.ts` finds it
  (`TARIRO_KICAD_CLI`, Windows/macOS installs, `kicad-cli` on PATH, the Flathub app
  `org.kicad.KiCad` and its library extensions), runs only fixed kicad-cli operations (no shell,
  time limits) and opens KiCad's own editors on a project. `main/services/pcb-projects.ts` does
  projects, folders, import checks, snapshots (last 25), previews, ERC/DRC, netlists and exports.
  IPC: the `pcb:*` channels in `core/src/ipc.ts`.
- **On this computer:** KiCad 10.0.9 from Flathub, user install (the user agreed). The Flatpak only
  sees the home folder, so projects outside it get a clear message. Its libraries are mounted at
  `/app/extensions/Library/...` inside the sandbox; `kicad.ts` maps the host paths.
- **Generating projects** (`core/src/pcb/`): an S-expression parser and writer, a 19-part catalogue
  (pins checked against KiCad 10's libraries), `generateKicadProject` (schematic with wire stubs and
  labels, power symbols, PWR_FLAGs, no-connects; board with outline, footprints placed and linked,
  M3 holes as real parts, GND pour; KiCad's library symbols and footprints copied in when found,
  generated ones in the project's own `tariro` library otherwise), five templates, the design
  review, ERC/DRC report parsing and the offline Assistant (`designFromRequest`, `answerQuestion`;
  no language model). A generated ESP32 temperature monitor gets ERC 0 errors and DRC 0 violations,
  0 schematic mismatches, only the connections left to route.
- **Look:** unslop pass, then an EDA layout after EasyEDA (structure only, not their branding): a
  left rail (Projects, Parts, History), a Parts panel with schematic-symbol glyphs by category and
  library search, document tabs (Start/Project, Schematic, PCB layout, 3D view, Checks, Export,
  Assistant), a Start page with quick actions and example boards drawn from their real generated
  geometry, a dotted work surface, and a status bar. The user's icons (originals in
  `assets/pcb/source/`, 256 px copies in `assets/pcb/`) mark the PCB Designer, the schematic editor
  and the Assistant.
- **No KiCad in the interface:** it is "the PCB engine", "the schematic editor", "the PCB editor". The
  e2e test fails if "KiCad" appears in the panel. KiCad's own editor windows still show its name.
  Internal code, file formats and `docs/PCB_DESIGNER.md` still say KiCad.
- **Tests:** `core/test/pcb.test.ts` (29), `app/test/pcb-projects.test.ts` (10, one runs real
  KiCad end to end), `app/e2e/pcb.spec.ts` (3, Electron with real KiCad; dev-only
  `TARIRO_PCB_ROOT` keeps test projects out of `~/Documents`). Whole repo: 1181 unit tests pass
  (1 skipped), lint and typecheck pass.
- **Still open:** see item 10 in section 9.

## 16. PCB Design Studio, first round (20 December 2026)

What the user asked for: the "Professional PCB Design Studio" directive (schematic, layout, routing,
DRC, stackup, libraries, 3D, manufacturing, Omorfo Tech Labs PCB orders and design services, in
phases, with an audit first), then a better 3D board view, then the screens for the new tools.
Decisions: the company is spelled **Omorfo Tech Labs** (the directive said "Omofo"); Omorfo's
manufacturing capabilities are entered later by staff (nothing invented; orders stay closed until
then); Freerouting may be downloaded (it turned out to be 66 MB, not the 20 MB first said).

- **Audit:** `docs/PCB_STUDIO_GAP_ANALYSIS.md`. KiCad's own editors, which the app already opens,
  give most of the directive's sections 1 to 7 (schematic tools, push-and-shove routing, differential
  pairs, length tuning, stackup, DRC rules, libraries, 3D). The real gaps were the autorouter, a
  manufacturing gate, rules and board facts in the app, jumping to a check's location, orders and
  design services. Its section 5 tracks progress.
- **Autorouter** (`main/services/freerouting.ts`, `main/services/pcb-studio.ts`): Freerouting 2.6.0
  (GPL-3, Java 21+) as a separate program. A copy of the board goes to Specctra DSN through KiCad's
  own Python (`pcbnew.ExportSpecctraDSN`, run as `flatpak run --command=python3 org.kicad.KiCad`),
  is routed headless, comes back with `ImportSpecctraSES`, and only the new tracks and vias are added
  to the original board, so nothing the user drew moves. Then DRC; the user applies it (snapshot
  first, refused while the PCB editor is open) or discards it. Screen: **PCB layout → Autoroute**
  (every net or chosen nets, keep my tracks, leave pour nets such as GND to the pour, passes, tidy).
  By hand on a generated ESP32 board: 8 nets in about 7 s, 0 unrouted, 0 DRC errors. In the app:
  "Every connection routed" on the same board (about 5 minutes on this PC, mostly the DRC).
- **Board facts and rules:** new **Rules** tab. Facts from `kicad-cli pcb export stats` (size,
  thickness, layers, thinnest track, closest tracks, smallest hole, holes, pads, vias, parts).
  Minimum rules and the Default net class read from and written to `.kicad_pro`, with
  contradictions shown as you type; saving is refused while the PCB editor is open.
- **Manufacturing wizard** (top of the **Export** tab; `assessReadiness` in
  `core/pcb/manufacturing.ts`, `PcbStudio.manufacturing`): measure → DRC → Gerbers and drill → BOM,
  positions, IPC-D-356 → `<name>-manufacturing.zip` (or `-NOT-READY.zip`) with
  `READINESS-REPORT.txt`. "Ready" only when every required check passes (outline, DRC rule errors,
  unrouted, schematic parity, layer count, holes, files present, and Omorfo's limits once known).
  When DRC cannot run it says why. Each failed check has a button to where it is fixed.
- **3D view** (`pcb/Board3D.tsx`): image-based lighting, filmic tone mapping, soft shadow, an opaque
  satin solder mask with the covered copper drawn as raised traces, metal pads and leads, part bodies
  made plastic (KiCad's glTF leaves metalness out, which glTF reads as metal), a Parts toggle,
  click a part to see its reference, redraws only when the view changes. The export now includes
  inner copper and cuts holes through the board. Before/after: `docs/evidence/pcb-designer/3d-*.png`.
- **Orders and design services:** only the shared rules are built (`core/pcb/manufacturing.ts`:
  capability list starting empty, order specification and validation, order and design-request
  statuses and transitions). The server tables and routes, the customer screens and the staff
  dashboards are **not** built. Orders and design requests are for adult accounts only.
- **Engine runs:** `KicadService` now runs `kicad-cli` and KiCad's Python one at a time (two at once
  stalled each other in the Flatpak for many minutes). The DRC time limit is 7 minutes.
- **Freerouting:** `resources/freerouting/freerouting-2.6.0.jar` (not committed, gitignored);
  `node scripts/fetch-freerouting.mjs` fetches it and checks its SHA-256. Not in the installers yet:
  that needs its GPL-3 licence text and a source offer shipped with it.
- **Tests:** `core/test/pcb-manufacturing.test.ts` (11) and `app/test/freerouting.test.ts` (2) are
  new; with `core/test/pcb.test.ts`, 43 pass. `app/test/pcb-projects.test.ts` passes (10; its KiCad
  test now has 20 minutes). Typecheck and lint pass.
- **The new e2e test** (`app/e2e/pcb.spec.ts`, "autorouter, board facts and rules, and the
  manufacturing wizard") **does not pass yet** and is marked `test.fixme`. Its first half works (the
  wizard says "Not ready" on an unrouted board). In the full run KiCad's PCB editor window opened by
  itself about 2 minutes in, took 1.4 GB, the PC swapped, and DRC then took over 5 minutes. A
  cut-down run of the same first steps did not open the editor, so the cause is still unknown. Next:
  run the full test detached with a check for `pcbnew` after every step.
- **Still open:** the e2e test above; orders and design services (server, app, staff dashboards);
  jumping to a check's location on the drawings; ODB++ and IPC-2581 exports; importing other EDA
  formats (`kicad-cli pcb import`); Freerouting in the installers; the full e2e suite and new
  installers were not run; nothing tried in the packaged app.

## 17. Schematic editor, boards from other tools, ODB++ and IPC-2581 (21 December 2026)

What the user asked for: carry on from this file and fix what was open; and the schematic section
had no tools to design a schematic with: every tool a schematic needs should be there.

- **The editor** (`pcb/SchematicEditor.tsx`, `pcb/schematic.css`; model in `core/src/pcb/schematic.ts`):
  the Schematic tab is no longer a picture with an "Edit schematic" button. Left: the tools — select
  and move, place a part (starter parts and a search of every KiCad symbol library), power port
  (GND, +5V, +3V3, VCC, +12V, VBUS, +BATT, PWR_FLAG, or any net name), wire, bus, bus entry,
  junction, no-connect flag, net label, global label, sheet pin (hierarchical) label, text, drawing
  line. Top: save, undo, redo, turn, flip left–right / top–bottom, duplicate, delete, "Number parts"
  (Shift: renumber all), "Check" (ERC), sheet breadcrumbs, "Full editor" (KiCad's eeschema). Right:
  the selected item's properties (reference, value, footprint with a search of all footprint
  libraries, unit, DNP / in BOM / on board, other fields and whether they show), its pins and their
  nets; with nothing selected, the parts list and how many pins are still unconnected; ERC results
  (click one: the item is selected and the sheet zooms to it). Unconnected pins and wire ends are
  marked on the sheet; a selected wire or label lights up its whole net.
- **How it works:** it edits the project's `.kicad_sch` tree directly and writes it back
  (`pcb:schematic-read`, `pcb:schematic-write`: snapshot first, atomic replace, refused while KiCad's
  schematic editor has the project open — the editor goes read-only then). Everything it does not
  understand is written back as read, so the file still opens in KiCad unchanged. Undo is the
  previous tree. Leaving the tab saves; Ctrl+S saves. A project with no schematic gets an empty
  sheet. Starter parts come through `pcb:starter-part` (KiCad's symbol, or a Tariro-drawn one kept in
  the project's own `tariro` library with its footprint and lib-table entries); library symbols
  through `pcb:lib-symbol`. The Parts side panel has "Place on the schematic" too.
- **Keys:** A part, P power, W wire, B bus, Z bus entry, J junction, Q no-connect, L label, G global
  label, H sheet label, T text, I line, R turn (Shift+R the other way), X / Y flip, Del, Ctrl+C/X/V/D,
  Ctrl+Z / Ctrl+Y, Ctrl+A, Ctrl+S, F fit, +/− zoom, / bend the other way while wiring, Esc. Wheel
  zooms, middle- or right-drag or Space-drag pans, right-click finishes a wire. Drag from an
  unconnected pin to draw a wire.
- **Checked against KiCad 10:** symbol orientation (84 pins of R, LED, 2N3904 in every rotation and
  flip connect where `kicad-cli` says), all 115 KiCad demo schematics (formats from KiCad 7 to 10)
  read, draw and write back unchanged, and the editor's live nets match `kicad-cli`'s netlist on
  four demo designs (including hidden power pins). Bug found on the way: PWR_FLAG ports were joined
  into one net (now only power-input pins make global nets, as in KiCad).
- **Fixed while testing in the app:** the hint line changed height with the tool, which moved the
  sheet under the pointer; it is one fixed line now (full hint on hover), and messages float over the
  sheet. Undo/redo did not always apply (state set inside another state update).
- **Boards from other tools** (`pcb:import-board`, `PcbProjectService.importBoard`; Start page →
  "Board from another tool"): `kicad-cli pcb import` for Altium, Eagle, PADS, CADSTAR, P-CAD and
  Fabmaster into a new project, with the original kept beside it and the importer's counts and
  warnings shown. Tried with a hand-made Eagle board (tracks and via came across); no real Altium
  or Eagle file was on this PC.
- **Exports:** ODB++ (zip) and IPC-2581 rev. C (XML) in the Export tab (zones refilled first, like
  the Gerbers). Both tried on a generated board.
- **Check reports** now carry each item's id and, for ERC, the sheet (`uuid_path`).
- **Tests:** `core/test/pcb-schematic.test.ts` (11); the editor's Electron test is in `app/e2e/pcb.spec.ts`
  ("schematic editor: …", passes with real KiCad), kept in that file so it never runs beside another
  PCB test (two engines at once stall); the template test there was updated for the new Schematic tab
  and passes. Whole repo: 1205 unit tests
  pass (1 skipped), typecheck and lint pass.
- **Still open:**
  1. The editor does not update the board: after changing the schematic, open the PCB editor
     ("Edit PCB layout") and use Update PCB from Schematic (F8). An in-app update is the next step.
  2. Not in the in-app editor: drawing new hierarchical sheets, the symbol editor, bus aliases,
     field placement by drag, rectangles and circles (they show and move, but there is no tool to
     draw them). The full editor has all of these.
  3. ERC markers on the board drawing (G5 for the PCB side); orders and design services (G6, G7);
     the `test.fixme` autorouter e2e test from section 16. New Linux installers were built
     afterwards (21 December, AppImage and .deb in `~/Downloads`; the packaged app was started and ran
     without errors, but the editor was not clicked through in the packaged build).
  4. Not tried on a phone or tablet (the PCB Designer is desktop-only anyway) or by a real user.

## 18. 3D boards in the parts skill's quality, and PCBs on the workbench (21 December 2026)

What the user asked for: read this file; make the PCB Designer's 3D output as good as the
**tariro-workbench-parts** skill's parts; and let learners put the boards they design onto the
workbench and use them in their projects.

- **The board model** (`pcb/boardModel.ts`, shared by the 3D view and the workbench). KiCad's glTF is
  kept for the board body, pads and the parts' models. The flat mask, silkscreen and copper meshes are
  dropped. Instead each side is painted from KiCad's own layer drawings (`pcb:model3d` now also returns
  black-on-clear SVGs of F/B.Cu, F/B.Mask and F/B.SilkS, with zones refilled for the drawing only, plus
  the `.kicad_pcb` text). The painting follows the skill's rules:
  - copper under the mask is the mask colour lifted a little, never metal;
  - tracks and silkscreen are raised in the normal map, the mask has a faint grain and a satin finish
    (roughness 0.5, or 0.6 for bright masks), and the silkscreen is rougher;
  - exposed pads are tin, gold or bare copper, with a metallic map;
  - the board edge is FR-4.

  Also:
  - Mask, silkscreen and finish colours come from the board's stackup. KiCad's default finish "None"
    is drawn as tin (HASL).
  - Solder fillets with cut lead ends sit under every through-hole pad of a fitted part.
  - A footprint with no 3D model whose pads are in 2.54 mm rows (the generated ESP32 DevKitC) gets
    black pin sockets.
  - Part meshes are merged into one mesh per material per part (KiCad writes one mesh per CAD face:
    6,117 on the StickHub demo) and given the skill's 38° creased normals. A gold-coloured mesh is metal
    only when it is thin (a lead or pin), so resistor bodies are paint.
  - Core reads the board in `core/src/pcb/board3d.ts` (`readBoard`: footprints, pads with board
    positions, nets and pin names, stackup look, layer user names).
- **The 3D view** (`pcb/Board3D.tsx`): the same studio as before (warm key light with shadow, cool fill,
  rim, room environment, ACES), now with `PCFShadowMap` (three r186 removed the soft one).
  `data-ready="yes"` on `pcb-3d-canvas` once painted.
- **Use on the workbench** (3D tab, `pcb-3d-to-bench`): `pcb/benchPart.ts` makes a `CustomPart`
  (category `pcb`, id `pcb-<name>-<hash of the project path>`, so a new version replaces the old one in
  My parts) carrying the board as a GLB. The GLB follows the skill's contract: metres, Y up, origin at
  the board's centre on its bottom face, `pin_*` anchors with extras, and JPEG textures. Meshes are
  quantised with `KHR_mesh_quantization` (16-bit positions and normals).
  - Sizes: ESP32 board 1.8 MB, ecc83 1.05 MB, StickHub 2.1 MB. The part limit is about 3 MB; the
    texture density steps down from 10 px/mm if needed.
  - **Pins:** connector, header, terminal-block and test-point pads (`isConnector`), up to 32, at the
    pin tips. Names like "J1 pin 1 · +5V", roles from the net names.
  - **Mounting holes** become M3 or M2 fastening points.
  - A straight 1×N 2.54 mm header on the **back** of the board becomes breadboard legs (`plug`).
  - **Behaviour** `circuit` (new in `core/src/parts/customPart.ts`): the board's own resistors, LEDs,
    push buttons and switches, potentiometers, buzzers, LDRs, batteries, motors, inductors and ferrite
    beads (as shorts). Each sits between pins or nets inside the board (`~3`); pins on one net are
    joined with 0.05 Ω of copper. Simulator ids are `<fixture>/<ref>` (`boardPartId`). Chips,
    transistors, diodes and multi-LED packages are listed as not simulated; capacitors are open at DC.
  - The part is saved to My parts. **Put it on the workbench** closes the PCB Designer, switches back
    to the circuit view if needed, and inserts the part (`insert` and `onInserted` on `Workbench`).
- **On the bench:** each LED on the board glows by its reference (`boardActivity` in
  `customPartModel.ts`). The details panel (`BoardPanel`) has Hold SW1, switch and knob controls and
  shows what each LED, buzzer and motor is doing. The Part Creator only offers the `circuit` behaviour
  for parts that already have it.
- **Checked:**
  - `core/test/pcb-board3d.test.ts` (12 tests): value parsing, reading the generated LED board and a
    hand-written red ENIG board with a part on the back, the board as a part, and simulation (the LED
    lights at 6 to 12 mA from an Arduino pin; a button on the board pulls an input low).
  - Rendered in headless Chrome from real KiCad exports (ESP32 board, ecc83, StickHub): top, bottom
    and close-ups. The exported parts were loaded back with three's GLTFLoader.
  - `app/test/pcb-projects.test.ts`: a new test, "the 3D model comes with the drawings…", checks the
    GLB, all six layer drawings and the board text against real KiCad (about 7 s). It is its own test
    so it does not wait behind DRC. In the full file run on 21 December, the long assistant-design
    test failed only because DRC passed its 7-minute limit: KiCad's own schematic and PCB editors were
    open on "My board", holding about 2 GB (see section 2, KiCad jobs). The other 9 passed.
  - **In the desktop app** (e2e, `app/e2e/pcb.spec.ts`, "PCB: the board in 3D, made a workbench part,
    wired and lit on the bench", about 30 s): the LED-indicator template is painted in 3D, Use on the
    workbench makes the part (2 pins; R1 and D1 simulated), Put it on the workbench opens the bench
    with the part. The test then puts the Tariro board on, wires J1 pin 1 to 5V and J1 pin 2 to GND,
    and runs: D1 lights at 9.7 mA and the board's panel says so. Screenshots:
    `docs/evidence/pcb-designer/3d-painted-led-board.png`, `3d-use-on-workbench.png`,
    `bench-pcb-led-lit.png`, and the ESP32 board renders `3d-esp32-board-*.png`.
  - Fixed on the way: three's `toCreasedNormals` matches corners to 0.01 units, a whole centimetre in
    metres, so small parts stayed faceted (creasing now works in millimetres). The bench test hook
    `screenOfFixture` already answers in page coordinates. Clicking a board tile on the bench toggles
    the board, so check the layout's `board` before clicking.
- **Test harness for the board model** (not in the repo): bundle a page that imports `boardModel.ts`
  with Vite, feed it `{glb, layers, board}` exported by `kicad-cli`, and drive it with Playwright and
  `/usr/bin/google-chrome --use-angle=swiftshader`.
- **Still open:**
  1. Boards with ICs: the chip is not simulated, so a board built around one (an ESP32) only gives
     pins and its simple parts.
  2. RGB and dual-colour LEDs, diodes and transistors are not simulated.
  3. A header on the top of the board takes jumper wires; only a header on the back plugs into the
     breadboard.
  4. No board model for the ESP32 module itself on its sockets.
  5. Desktop only. The web and Android builds have no PCB engine, so their PCB Designer has only the
     Assistant and project downloads: no 3D board and no "Use on the workbench". A board made into a
     part on the desktop is in that computer's My parts (IndexedDB), not in the browser's. It does
     travel inside any project that uses it, so such a project opens and runs anywhere.
  6. The Linux installers and the Android APK were not rebuilt with this work (`npm run package`,
     section 3).
  7. The web app was opened afterwards from the `tariro-web-dev` preview (`http://localhost:5199`): it
     starts with no console errors. The browser pane has no WebGL, so the 3D bench was not checked
     there.


## 19. The board editor inside the app, its engine, and calculators (21 December 2026)

What the user asked for: a complete EDA toolkit after KiCad and EasyEDA Pro (schematic, libraries, nets,
simulation, schematic to PCB, layout, manual and automatic routing, zones, DRC, 2D/3D, BOM, manufacturing,
assembly, panelization), built in working stages, with every tool doing its real job and a clear record of
what is built, partial and planned. The status of every item is in `docs/EDA_FEATURE_STATUS.md`.

- **The PCB layout tab is now an editor** (`pcb/BoardEditor.tsx`, `pcb/boardDraw.ts`, `pcb/board.css`), not a
  picture with "Edit PCB layout". Canvas 2D, layers back to front with the active copper layer on top. Tools:
  select/move (tracks on a part's pads follow), route (X), via (V), place footprint (A, library search), mounting
  hole (H), outline (E: rectangle, polygon, circle), zone (Z), keepout (K), line, rectangle, circle, arc,
  polygon, text (T), dimension (D), measure (M). Keys: R turn, F flip, L lock, Del, Ctrl+C/V/D, Ctrl+G group
  (Shift: ungroup), Ctrl+Z/Y, Ctrl+S, B fill zones, N highlight the net under the pointer, O origin,
  PgUp/PgDn layer, Home fit, / bend, Backspace undoes a routing corner, Esc. Right panel: Properties
  (part, track, via, zone, drawing; align and distribute for several; meander for a track), Layers, Nets,
  Checks (live), Board (stack of 2–8 copper layers with thicknesses and εr, colours; rules; arrange parts;
  the Freerouting engine autorouter). Leaving the tab saves; read-only while KiCad's PCB editor is open.
- **The engine** (`core/src/pcb/layout/`, exported as `pcbLayout`): `board.ts` (the model and every edit, on
  the file's own S-expression tree, nets written in the file's style: numbers for KiCad 8/9, names for
  KiCad 10), `geometry.ts`, `connectivity.ts`, `drc.ts`, `router.ts`, `sync.ts`. Calculators:
  `core/src/pcb/calc.ts` (`pcbCalc`), screen `pcb/Calculators.tsx` (Calculators tab, no project needed).
- **New IPC:** `pcb:board-read`, `pcb:board-write` (snapshot, atomic, refused while KiCad's PCB editor is
  open), `pcb:lib-footprint` (project libraries first), `pcb:fill-zones` (KiCad's `ZONE_FILLER` through its
  Python on a copy). The netlist now carries each net's full name and each symbol's link (`path`).
- **Cross-probing:** selecting parts on the board selects them in the schematic editor and the other way round.
- **Checked against KiCad:** see "Checked against KiCad itself" in `docs/EDA_FEATURE_STATUS.md` (demo-board
  connectivity agrees, an edited board loads in KiCad's Python with all 88 pads where this model puts them).
  The scripts used were throwaway (`~/.cache/tariro-drc/verify.py`, `conn.py`), not in the repo.
- **Tests:** `core/test/pcb-layout.test.ts` (21), `core/test/pcb-calc.test.ts` (8); the Electron test "board
  editor" in `app/e2e/pcb.spec.ts` passes (about 1.5 minutes); the template test there now waits for the board
  editor instead of the old picture. Screenshots: `docs/evidence/pcb-designer/board-editor/`.
- **The engine sets itself up on Linux** (asked for after the board editor: "people only download Tariro
  Studio"; the web app was to use KiCad on Omorfo's server; section 23 made that unnecessary). `main/services/engine-setup.ts`: the
  `.deb` now depends on `flatpak`; the installed app installs KiCad and its libraries from Flathub for the
  user a few seconds after opening (about 1.5 GB), with progress, Stop and Try again on the PCB Designer's
  start page; 3D models (3.2 GB) on request; AppImage without Flatpak: "Install Flatpak and the engine"
  through pkexec on apt systems. `findKicad()` now skips a KiCad older than 8 when a newer one is there.
  Tests: `app/test/engine-setup.test.ts` (4; one runs the real Flatpak commands with everything already
  installed, so nothing downloads). Not tried on a clean computer (it would download 1.5 GB here, with
  under 5 GB free). Details: `docs/PCB_DESIGNER.md`, "The engine sets itself up".
- **A test that fails, not from this work:** `app/e2e/pcb.spec.ts` "template project…" times out waiting for
  the engine's DRC in the app (still running after 90 s), with or without visiting the new layout tab; the
  same DRC run by hand on the same generated board takes 9 s. Cause not found yet (something queued ahead
  of it in the app?). The other five PCB e2e tests pass.
- **Still open** (in order; the Gerber viewer is done, section 23): SPICE (ngspice as a separate program); differential pairs
  and push-and-shove in the in-app router; in-app footprint and symbol editors; panelization, assembly
  drawings, supplier data; one Electron test running the whole acceptance sequence.

## 20. Every screen on every device, and a new Android build (22 December 2026)

- **`scripts/responsive-sweep.mjs`** opens 25 screens of the web/Android app at nine sizes (320x568 to 1920x1080,
  phones upright and sideways, tablets, laptop, desktop) in Chrome and fails on page overflow, controls cut off
  where they cannot be scrolled to, too little drawing area, and page errors; it lists touch buttons under 28 px.
  Needs `build:web` and a built core. The PCB editors get a stand-in for the engine. Arguments: folder, devices,
  screens. Run the desktop size in batches of screens here: software 3D runs Chrome out of memory.
- **Fixed:** the PCB Designer on phones (its side panel covered everything; it now opens over the work under
  1100 px and closes after a choice), the board and schematic editors fit their own width (container queries in
  `schematic.css`: details under the drawing, or beside it on a phone held sideways), calculators as a swipe row,
  the Python bar and console, the icons of the closed dock tabs (blank on phones), block undo/zoom on a phone held
  sideways, the menu sheet closing when a tool opens, touch sizes, the "From idea to board" list. Phones and
  browsers no longer suggest installing the PCB engine.
- **APK:** debug build, in `~/Downloads/Tariro-Studio-0.1.0-debug.apk`. Not installed on a real phone or tablet.
- **Limits:** on Android and the web the PCB Designer had only the Assistant and calculators (section 21 changes that). The board editor has
  no pinch zoom or two-finger pan yet (touch laptops: use its zoom buttons).
- **Checked:** the final sweep passes at every size; 1239 unit tests, typecheck and lint pass. The Electron e2e suite was
  not run after these changes.

## 21. The PCB Designer online, stage 1 (25 December 2026)

What the user asked for: PCB design in the online version, so people can "work wherever they are", as with
EasyEDA. Tariro's own code; nothing of EasyEDA's (code, icons, name, parts) is used.

- **Works in the browser**, on projects kept in the person's account: schematic and board editors, autorouter,
  libraries, quick checks, "Make the PCB", autosave, History, import, BOM, positions and project downloads, on
  phones too. How it is built: "The PCB Designer online" in `docs/PCB_DESIGNER.md`.
- **The live server has the libraries** (installed 25 December 2026 with the GitHub action "Install part libraries"; see
  `deploy/README.md`).
- **Try it here:** serve with `TARIRO_WEB_ROOT`, `TARIRO_PARTS_DATA` and `TARIRO_PCB_LIBRARIES` set, then
  `node scripts/online-pcb-flow.mjs <address> <token file> <pictures folder>`. Give it a quiet computer: with an
  engine test running, the pages load too slowly for it.
- **Checked:** every unit suite passes (core, server, extensions, app, and the engine tests run one file at a time),
  typecheck, the browser walk-through, and five of the six Electron PCB tests. The sixth is the "template project…"
  test that already failed (section 19): the engine's DRC is slower than its 90 seconds. `npx eslint .` reports one older
  error, `module` in `deploy/ecosystem.config.cjs`.
- **Credit for the libraries:** on the website's terms page, "Our work belongs to us". The app itself still names no KiCad.
- **Stage 2** was to be the engine on the server. Zone filling, Gerbers and 3D no longer need it (section 23).

## 22. The PCB Designer fills the window, with parts that look real (25 December 2026)

What the user asked for: the whole screen for the drawing, menus that fold away, easier searching and dragging of
parts, and parts that look as real as the workbench's. How it is built: "The window" and "Pictures of parts" in
`docs/PCB_DESIGNER.md`.

- **The window:** the designer covers the app (under the title bar on the desktop). One header row holds the project,
  its tabs and where it is saved. Folding: `[` the side panel, `]` the details, `Ctrl+\` everything but the drawing.
  With nothing open it always starts on Projects. A tool's options and tip float over the drawing.
- **Parts panel:** one picker for the schematic and the board (`PartsPanel.tsx`): 59 common parts on shelves with
  pictures, "Used lately", then the libraries. Click then place, or drag onto the drawing. A searches; Enter takes the
  first match. A part placed on the board only has no net: the panel says so.
- **Real / Layers:** the board is drawn as it will look (mask, gold pads, print, the parts from above with shadows).
  Routing, vias, zones and the back layer switch to layer colours by themselves.
- **Starter boards** leave room for a display's whole module, not only its header.
- **Schematics keep the standard symbols;** the real pictures are in the Parts panel and the details.
- **Slow computers:** pictures are made in a worker. Without a graphics chip the longest pause on opening a board fell from
  9 seconds to about 1.
- **Checked:** every unit suite, typecheck, the browser walk-through, the PCB screens at nine sizes
  (`responsive-sweep.mjs`), light and dark. The desktop "template project…" test (section 19) was not run again.
  `npx eslint .` reports the one older error. Not tried on a real phone.

## 23. 3D parts, the 3D window, and Gerber and drill files online (25 December 2026)

What the user asked for: the parts in the 3D view; the PCB layout as its own screen for routing; a separate 3D window;
Gerber and drill files online, so that the online version is "a full working PCB designing tool".

- **No engine on the server.** Zone filling, Gerbers, drill files, the package and the 3D board are Tariro's own
  TypeScript in the page, with no new dependency. The table is in "The PCB Designer online" in `docs/PCB_DESIGNER.md`.
- **3D window:** beside the layout, live, or out in its own window. The 3D view tab works online too.
- **PCB layout opens on Layers.** *Real* is one press away.
- **Gerber viewer:** in Export, for the package or any files.
- **Desktop without the engine:** filling zones and 3D now work; making the files there still needs the engine.
- **First opening of the 3D view:** the 4.9 second freeze on an old graphics chip is now under 1 second
  (`compileAsync`).
- **Checked:** core, server, extensions and app unit suites, typecheck, lint, both browser walk-throughs, the new screens at
  nine sizes, three Electron PCB tests (schematic, board, 3D), and the engine's own DRC on a board this code filled (no
  copper errors). The engine test "a generated assistant design…" timed out while the computer was swapping, then passed
  alone (260 s). Not run: the Electron "template project…", "assistant designs…" and "library search…" tests.
- **Live** since 25 December; the user confirmed on 26 December that it works. Not tried on a real phone, and **no board
  ordered from these files yet.**

## 24. Examples with their real circuits, Build from code, more lessons, dashboards (26 December 2026)

What the user asked for: every project example to be what its title says, with the right circuit on the workbench;
"Build from blocks" to work, and to work from written code too; more lessons; and sleek, modern dashboards for
students, teachers and schools after they sign in.

- **One builder for every circuit:** `buildFromProgram` (`packages/extensions/src/bench/`) reads the blocks
  (`needs.ts`) or the typed code (`code.ts`), and lays the parts out (`build.ts`). Most examples are built
  by it. Those with a circuit drawn by hand (the parts examples, the IR alarm, the wall car, the two that are wrong on purpose)
  are held to the same test: their parts must be on the pins their blocks use.
- **Examples open on the workbench,** framed close up. Opening another project clears the last one's message and view.
- **Build from code:** in C++ and MicroPython projects the workbench stands beside the code and the button reads it. A
  comment such as `// pin 7: Motion sensor (PIR)` names what the code cannot say; "Edit as code" writes those comments.
  Parts it cannot place are listed with the reason. Typed MicroPython, and C++ for boards that are not Uno-type, build
  but do not run on the bench; the browser version still needs the desktop app to compile C++.
- **Lessons:** 23 in six topics (18 new, `core/src/learn/catalog-more.ts`), with checks that look at the circuit too.
- **Dashboards:** `GET /api/home` (`packages/server/src/home.ts`) and `HomePage.tsx`. The Tariro Online panel opens on it
  after signing in or up, and from the website's account page (`/app/?dashboard=1`). A school sees counts by class only,
  never a student's name or work.
- **Tests:** `extensions/test/bench.test.ts` (every example: circuit, pins, no overlaps, no circuit errors),
  `lessons.test.ts`, the "home" part of `server/test/online.test.ts`, the Electron test "BENCH: every kind of example…".
- **Fixed on the way:** in code projects the workbench had no height (it opened behind the code); on a 1366 px screen the
  view buttons covered "Clear the bench"; custom parts had blank names under "On the bench".
- **Robot car built by hand:** a board put on it last added a second pair of motors beside the car, so its wheels turned and it
  never moved. `carMotorsFor` in `core/src/sim/layout.ts` wires the car's own motors instead.
- **Blink's ground wire** goes behind the LED, not in front of it (`back` in `extensions/src/bench/build.ts`).
- **Electron tests:** the workbench ones had not been run since mid-December. Those that failed on the older commit too were
  updated (the parts list folds when the bench is tapped: `openParts()`, `viewStill()`); one of them had found the robot car bug.
- **Stepper motors have pins now.** The NEMA 17 and 28BYJ-48 models had no connection points, so no example could join them to
  their driver. `"leads": true` in `workbench-parts/catalogue/catalogue.json` makes a model's `wire_*` anchors its pins
  (`CHROME=/usr/bin/google-chrome node scripts/workbench-catalogue.mjs`). A test checks no example leaves a part with pins unwired.
- **Instruments drawn when their model loads:** the bench supply could show the model's own 30.00 V instead of what it is set to.
- **Pressing a part picks up the part,** not a wire whose plug is within a few pixels (`onPart` in `scene.ts`).
- **Checked:** 1469 unit tests (1 skipped), typecheck, lint, both browser walk-throughs, and the Electron tests for the workbench,
  simulator, lessons, robot arm, live mode and Tariro Online, plus the typed C++, encoder and AI ones. "ML: a sensor model…" failed
  once (its learning car reached 40 %, the test wants over 50 %), then passed. Not run: the rest of the Electron suite, the PCB
  Designer's included, and the nine-size sweep.
- **Live** since 26 December (`d74b931`): the deploy passed, `/api/home` answers and the website is the tested build. The app
  behind the sign-in was not opened there. The installers and the APK do not have this work.

## 25. The latest PCB engine everywhere, and packages to download (26 December 2026)

What the user asked for: the PCB engine on KiCad's latest version, and packages to download for Linux, Windows and Android.

- **KiCad 10.0.9** is the latest stable release (11.0.0 is at its first release candidate, not for users). The app is tied to it by
  `ENGINE_VERSION` in `main/services/engine-setup.ts`; an older engine is updated by itself, and the newest one on the
  computer is used (before, the first of version 8 or later). How to move to a newer one: `docs/PCB_DESIGNER.md`.
- **Windows sets the engine up by itself** too: KiCad's own installer, checked and run silently for the current user.
- **Online part libraries: 10.0.9**, before 9.0.9.1 (`deploy/pcb-libraries.sh`). KiCad 10 keeps each symbol in its own file, so
  the script joins them. All 22,937 symbols came out the same as in KiCad's own packed files. **The live server has them only
  after "Install part libraries" is run again** on GitHub.
- **`.github/workflows/packages.yml`** ("Build packages", by hand only) builds the four packages, tries the Linux and Windows ones
  on clean computers until the engine is set up, and with "publish" ticked puts them on the Download page.
- **Version 0.2.0**, from `packages/app/package.json` for every package (the APK's code is made from it).
- **Android signing:** `scripts/android-key.sh` makes the key once, outside the repository (which is public).
- **Open:** the workflow has not run; the Android key is made (`~/tariro-android-key`, on this computer), its two secrets have to be added on GitHub; the Windows installer is not
  signed (Windows warns); nothing has been installed on a real phone or a real Windows computer.
- **Checked:** 1475 unit tests (1 skipped); two timed out while the app was being packaged at the same time and passed alone (the
  engine's own rules check took 3 minutes). Typecheck, lint, the 83 website checks, a signed release APK (with a throwaway key) and
  the packaged Linux app starting. Not run: the Electron suite, the finished `.deb`, AppImage and Windows installer.

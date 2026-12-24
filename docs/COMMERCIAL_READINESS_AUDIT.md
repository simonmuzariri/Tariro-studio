# Tariro Studio: mobile drone fixes, mobile Upload, Part Creator, and commercial-readiness audit

8 December 2026, branch `m6-micropython`. Nothing in this report is committed yet.

This report covers six pieces of work: the drone simulator on phones, the mobile Send and Upload buttons, a new Part Creator for the 3D workbench, an audit of the existing features with the bugs fixed, the UI review, and testing. Section 7 says exactly what was tested and how. A feature is called working only where a test or a run in the browser showed it working. Anything that could not be run here (real boards, a real Tello, the Android build, the Electron desktop build) is listed as not verified.

---

## 1. Drone simulator on mobile

### What was wrong (root causes)

1. **Phones held sideways got the desktop layout.** Every phone rule in `styles.css` used `@media (max-width: 760px)`. A phone in landscape is 667 to 932 px wide, so it got the desktop two-column studio, the desktop toolbar and the status bar. On an 844×390 phone the 3D view was 441×180 px, with about 90 px of it visible.
2. **In portrait the view came last.** Three rows of controls (simulator or Tello, the action row, then Pilot pad, Camera and Flights) sat above a view fixed at `46vh`. On a 375×667 phone the view started 215 px down, and telemetry and the safety limits were below the fold. Scrolling to them scrolled the view away. `vh` also counts the area behind a phone browser's address bar.
3. **The canvas sized the view instead of filling it.** `droneScene.fit()` wrote fixed pixel widths and heights onto the canvas. Inside a flex container (`min-width: auto`) that stopped the view shrinking when the phone was turned or the window made smaller.
4. **The pilot pad covered the drone.** It is an overlay in the top left (about 170×260 px), placed over the part of the view where the drone stands on its pad.
5. **Framing ignored the view's shape.** The camera's vertical angle was fixed at 40°, so a tall portrait view showed a narrow slice of the scene.
6. **Tooltips stuck after a tap.** On a touch screen, a tap gives the button focus and an emulated `mouseover`, so the tooltip opened and stayed until something else took the focus.
7. **It drew every frame for nothing.** The 3D view rendered on every animation frame, even with the drone still on the ground. It also kept `preserveDrawingBuffer` on and a shadow map that no light used, rendered at up to 3× pixel density on phones, and kept rendering while the phone showed the blocks.

### What changed

- **One definition of "phone"** in `ui/phone.ts`: `(max-width: 760px), (max-height: 500px) and (pointer: coarse)`. All 9 phone blocks in `styles.css` and the two `matchMedia` checks (`blockly/palette.ts`, `bench/Workbench.tsx`) use it now. A desktop window with a mouse is never a phone because of its height.
- **Portrait flight view:** the 3D view is pinned at the top (`position: sticky`, with its height set in container units, `clamp(200px, 56cqh, 560px)`) and the controls scroll underneath it. Fly, Land now and Emergency stop form one row of three, Reset, Follow and View another. All controls are 44 px tall. Telemetry is laid out as an auto-fill grid.
- **Landscape flight view:** the view sits on the left at the full height and the controls scroll in a column of their own on the right.
- **Pilot pad on a phone:** laid out as a game controller (Up/Down, turn, move, Take off/Land, then the two step selects). In portrait it sits under the view and the view grows to make room. In landscape it is an overlay in the top-right corner, clear of the take-off pad.
- **Canvas:** the canvas now fills the view (`position: absolute; inset: 0`), and `fit()` sets only the drawing buffer.
- **Framing:** a view narrower than 4:3 keeps the horizontal field of a 4:3 view, so the pad, the gate and the square flight path stay in shot.
- **Rendering:** the view draws only when something changed (the drone moved, the camera moved, the path grew, the theme or limits changed, the view was resized). There is no shadow map and no preserved drawing buffer. Pixel ratio is capped at 1.5 on touch screens. Nothing is drawn while the view is hidden. The drone camera panel still draws every frame, because it can be recording.
- **Touch:** the canvas has `touch-action: none` and buttons `touch-action: manipulation`, so there is no double-tap zoom. Tooltips ignore taps and still show for mouse hover and keyboard focus (`ui/Tooltip.tsx`).
- **Desktop:** unchanged. A screenshot at 1366×768 matches the one taken before the change pixel for pixel (flight view: no differing pixels; code view: differences below the visible threshold in antialiased text). The view's size is identical (720×398).

Files: `drone/DroneStudio.tsx` (class hooks only), `drone/droneScene.ts`, `styles.css`, `ui/phone.ts`, `ui/Tooltip.tsx`.

### Programming commands

The starter program (take off; fly forward 100 cm and turn right 90°, four times; land) was flown in the simulator on 375×667 and 844×390. It took off, climbed to 80 cm, went through the takeoff, flying, turning, landing and on-the-ground phases, came back to (0, 0, 0) at heading 0°, left a 178-point path, and finished with "Flight finished." Every control was then checked: scrolled into view, not covered by another element, at least 40 px tall.

---

## 2. Mobile Send and Upload buttons

**Before.** Phones had two buttons for the same thing:

- **Upload** in the More sheet (the desktop build bar). It runs the Arduino toolchain, which the Android app does not have, so it was always disabled there.
- **Send** in the bar at the bottom of the screen. It opens the "Send to board" window (USB-OTG or Bluetooth), which really uploads from Android.

**After.**

- **One Upload button on a phone.** The bar's button is now called **Upload** (`data-testid="phone-upload"`), and the build bar renders no Upload button wherever that bar is showing (`BuildBar`'s new `phoneUpload` prop). Nothing is hidden with CSS: the duplicate is not rendered.
- **It does the upload that fits the platform.** In the Android app (or a browser) it opens the upload window, now titled "Upload to <board>", which uses USB-OTG, classic Bluetooth (HC-05) or Bluetooth LE. That window installs the Tariro runner over USB if needed, uploads block programs to it, and uploads `main.py` to MicroPython boards. In the Electron app shown at phone size, it runs the same toolchain upload as the desktop Upload button, and is disabled with the reason when no port is chosen or the toolchain is not ready.
- **Phone screens without the bottom bar** (typed code) keep the build bar's Upload. In the Android app that button opens the same upload window.
- **Desktop is unchanged.** The desktop Upload and Run on board buttons, the Ctrl+U shortcut and the "Upload" mode tab work as before.
- The window's own wording follows: "Upload to …", "Uploading the program…", and an "Upload" button next to each device.
- **The bottom bar now fits narrow phones.** At 360 px the Run button was cut off. The columns now shrink, the panel tab labels truncate first, and spacing is tighter below 400 px. Measured at 360 px: Workbench 6–94, Code 98–186, Upload 190–278, Run 282–354.

**Verified** in a mobile browser at 390×844 and 844×390: exactly one Upload button on screen, none in the More sheet, no "Send" button, and Upload opens "Upload to Tariro Robotics (Malkon SMRS)". At 1366×768, the toolbar has its single Upload.

**Not verified:** a real upload to a board over USB-OTG or Bluetooth from an Android phone (no phone or board here), and the Electron app at phone size. The protocols the upload window uses (`sendToRunner`, `flashOptiboot`, `uploadMicroPython`) have unit tests in `core/test/upload.test.ts` and `app/test/micropython.test.ts`, and those pass.

---

## 3. Part Creator (3D workbench)

### What a learner can do

Open the Part Creator from the workbench's parts list (**My parts → Part Creator**).

- **Library:** your parts (put on the bench, edit, delete), New part from 9 templates, Import (`.tpart`), and Export all.
  - The templates: blank, sensor with a housing, motor mount, wheel with a motor, chassis plate, arm link with a servo, electronics enclosure, circuit board housing, and L bracket.
- **Editor:**
  - **Shapes:** box, cylinder, sphere, cone, ring, wedge and tube, plus imported models (GLB, glTF, OBJ).
  - **Changing shapes:** click a shape in the model or the list, and Shift-click to choose several. Move, turn and resize with the handles (G, R, S; snapping to 0.5 mm and 5°), or type the numbers: size (W×H×D), position, rotation and scale.
  - **Organising:** duplicate (Ctrl+D), delete, group and ungroup (a group moves and copies as one), and undo or redo (50 steps).
  - **Looks:** colour (12 shelf colours or any colour), material (plastic, metal, rubber, circuit board, glass, wood), texture (grid, stripes, dots, carbon fibre, circuit traces, or your own PNG or JPEG), and see-through.
- **Part tab:** category, description, real size (measured from the model or typed), weight, your own properties (name and value), maker, licence and tags.
- **Pins tab:** electrical terminals, each with a label, a name, a kind (power, ground, digital out or in, analog out, PWM in, I²C SDA or SCL, signal) and a position. Choose **Place on the model** and click where the pin goes. The same tab holds the mechanical attachment points (M2 or M3 screw, snap, shaft, hub, magnet), each with a position and a direction.
- **Behaviour tab:** how the part acts in the simulator. Each choice is a part the circuit simulator already models, wired through your part's own pins:

| Behaviour | Simulated as | Connected to the model |
|---|---|---|
| Switch or button | button, or latching switch | — |
| Digital sensor | IR module (OUT low while it detects) | — |
| Analog sensor | divider between VCC and GND | — |
| Light | LED, in the chosen colour | the chosen shape glows |
| Buzzer | buzzer | — |
| DC motor | motor | the chosen shape spins |
| Servo | servo | the chosen shape turns |

  "Add the pins it needs" creates the missing pins.
- **Saving:** Save keeps the part in your library. After that, Save new version moves the version on (1.0.0 to 1.1.0) and keeps the previous version in the part's history (up to 10).
- **Export:** `.tpart`, `.glb`, `.gltf` (metres, as glTF expects) and `.obj` (millimetres).
- **Put on bench:** the part stands on the table beside the breadboard.
  - **Wiring:** wire its pins with the Wire tool.
  - **Details panel:** its version and size, a control to work it while the program runs ("Hold to press", "Something in front", a reading slider), its readings and its properties.
  - **Changing it:** **Edit part** opens it in the Part Creator, and every copy on the bench follows the new version. When your library has a newer version, a **Use version x.y.z** button appears.
- **On a phone:** the editor takes the whole screen with a Shapes / Model / Details switch, 44 px controls and 16 px fields.

### How it is built

- **The part as data:** `core/src/parts/customPart.ts` (new). It holds `CustomPartSchema` (zod) and validation (`partProblems`).
  - **Geometry and simulation are kept apart:** the geometry is `shapes`, `groups` and `assets`. The simulation side is `dimensions`, `pins`, `mounts`, `behaviour` and `properties`.
  - **Behaviours point into the geometry** by shape id (`behaviour.shape`).
  - **Also in this file:** `measure()` (the size from the shapes, turned and scaled), the templates, reading and writing part files, and `customCircuitParts()` (behaviour to circuit primitives).
- **Projects:** `core/src/sim/layout.ts`.
  - **On the bench:** a custom part is a kit (`Fixture`) of kind `custom` with a `part` id.
  - **Its definition travels with the project:** the project keeps its own copy in `layout.customParts` (up to 16), so it opens on any computer, with or without the library.
  - **Pins:** kit-pin connection ids accept any pin id (`fx:<part>:<pin>`).
  - **New helpers:** `fixturePins`, `fixturePinName`, `fixtureFootprint` and `customPartOf`.
  - **In the simulator:** `analyseLayout` turns each custom part into its circuit primitive on its pins' nets, and reports one whose definition is missing instead of failing.
- **The model:** `bench/customPartModel.ts` (new). It builds the three.js model from a part (the same code for the editor and the bench), with procedural textures and imported GLB models, and drives glow, spin and turn from the simulator's state.
- **The editor:** `parts/PartCreator.tsx` and `parts/partScene.ts` (new). The view uses OrbitControls, TransformControls (also for a pivot that moves groups) and raycast picking, and draws only when something changes.
- **The library:** `parts/partLibrary.ts` (new) keeps it in IndexedDB on the device, with a localStorage fallback. It keeps each part's version history, refuses a version older than the one stored, and leaves out damaged entries instead of failing.
- **Import and export:** `parts/modelIO.ts` (new) uses three.js's GLTFLoader, OBJLoader, GLTFExporter and OBJExporter. Imported models are stored as GLB inside the part, at most 3 MB each. A glTF that points at outside files is refused with a clear message.
- **On the bench:** `bench/scene.ts` builds custom parts, places them, rebuilds them when their version changes, gives wires their pin positions and the hover text for their pins, and shows their activity. `bench/Workbench.tsx` holds the palette section, inserting and updating parts, and the details panel.
- **Saving files:** the Electron save dialog (`main/index.ts`) and the web bridge know `.tpart`, `.glb`, `.gltf` and `.obj`.

### Limits that keep projects safe

A project file is refused above 20 MB when it is opened, so imported data is capped at 6 MB (base64) per part and the parts in one project at 12 MB. Inserting or updating a part that would pass the project cap is refused with a message.

### Ready for a shared library later

Every part carries what publishing to a shared library needs:

- a stable `id` and a semantic `version`;
- `author`, `license` and `tags`;
- `publish.state` (private, submitted, approved or rejected), with `submittedAt`, `reviewedAt`, `reviewer`, `notes` and `forkedFrom`.

The core functions for it:

- **`publishStep()`:** the review workflow. Submit, then withdraw or approve or reject. A rejected part can be submitted again. Only a reviewer can approve or reject, and a part with errors cannot be submitted.
- **`nextVersion()`:** a changed part goes back to private.
- **`publishManifest()`:** the listing entry, with no geometry and a checksum.

The app shows the state ("only on this device"). There is no server, so there is no Submit button. A shared library needs a service that stores parts and versions, a review queue, and an account system (see section 6).

---

## 4. Audit: what works, what was fixed, what still needs attention

"Works" below means a test or a run in the browser showed it working (section 7). "Covered by tests" means the existing unit tests exercise that code and pass. Neither was checked by hand on real hardware.

### Bugs found and fixed

| # | Where | Bug | Fix |
|---|---|---|---|
| 1 | Web and Android project store (`platform/webBridge.ts`) | Saving a new project, or importing a `.tsp`, put it at `projects/<name>.tsp`. **A project with the same name as another one on the device overwrote it**, so data was lost. | `freePath()`: the project keeps its saved place; otherwise the name is used, or "Name (2)" and so on, and a file that belongs to the same project is reused. Verified: two "Twin" projects saved to `Twin.tsp` and `Twin (2).tsp`, and each reopened as itself. |
| 2 | Start screen | After a restart, **"Carry on where I left off"** closed the start screen onto a new empty project instead of the last one. | It now reopens the most recent project when the app has just started on an untouched project. Verified: save, reload, Carry on, and the project came back with its custom part and wires identical. |
| 3 | Part Creator | Imported models did not show: three.js fetched the `data:` URL and the app's Content-Security-Policy blocks that. | The GLB is decoded and parsed directly. Verified with a GLB and an OBJ: no CSP errors. |
| 4 | Phones held sideways | The desktop layout appeared on every screen. | Sideways phones get the phone layout (section 1). Verified on the blocks screen at 844×390: the phone bar shows, and there is no sideways scroll. |
| 5 | Phone bottom bar | Run was cut off at 360 px wide. | Shrinking columns and tighter spacing (section 2). |
| 6 | Phones | Tooltips stayed on screen after a tap. | Taps no longer open tooltips (section 1). |
| 7 | Drone studio on phones | Layout, framing, pilot pad, constant redrawing. | Section 1. |
| 8 | MicroPython golden snapshot | `arm-pca9685.malkon-esp32s3.py` was stale: the last commit changed the example's poses but not this snapshot, and the test suite failed. | Snapshot updated with `-u -t arm-pca9685`. The generated code now matches the example's poses. |
| 9 | Web build | `favicon.ico` 404 on every page load (a console error). | The page icon is now the brand pyramid (`index.html`). |

### Feature status

| Area | Status | Evidence |
|---|---|---|
| Projects: create, edit, save, reopen (web and Android store) | **Works** (after fix 1) | Browser run: a project opened from a `.tsp`, saved, the page reloaded, Carry on, and the content was identical. Same-name save test. |
| Projects: `.tsp` format, migration of old projects, refusing newer or damaged files | **Covered by tests** | `core/test/project.test.ts`, `app/test/projects.test.ts`, `pca9685.test.ts` (old kits upgraded), and new tests in `custom-part.test.ts`: a `.tsp` round trip with a custom part, and an old project still opening. |
| Projects: desktop (Electron) save, open, recent, history, autosave | Covered by tests, not run by hand | `app/test/projects.test.ts` and `services.test.ts`. The Electron e2e suite (`app/e2e/shell.spec.ts`, 106 tests) was **not run**: it needs a full Electron build, too heavy for this machine alongside the browser checks. |
| Projects: delete (web and Android) | **Works**: File → Projects on this device…, with a confirmation; the project's saved versions, autosave and recent entry go with it. On the desktop, projects are files and stay as they are. | Browser run (section 8). |
| Electronics simulation (circuit solver, parts, bench) | **Works** | 700+ unit tests (solver, circuit, layout, modules, PCA9685, kits). Browser run: Blink on a bench with a custom LED part lit and went out with pin 13. |
| Robotics simulation (servo arm, PCA9685, robot car) | Covered by tests | `pca9685.test.ts`, `kit-parts.test.ts`, `autonomy.test.ts`. Not run by hand. |
| Drone simulation | **Works** | Section 1: a program flown on 2 phone sizes. `extensions/test/drone.test.ts`, `core/test/tello.test.ts`. |
| Block programming and code generation (Arduino C++, MicroPython) | Covered by tests | `generator.test.ts`, `micropython*.test.ts`, the golden snapshots (all passing after fix 8). |
| Text programming (C++, Python) | Covered by tests | `python.test.ts`, `app/test/live.test.ts`. Not run by hand. |
| Upload to a board (desktop toolchain) | Covered by tests | `toolchain.test.ts`, `upload.test.ts`. **Not tried with a board.** |
| Upload from a phone (USB-OTG, Bluetooth) | Button and window **work**; the transfer itself is **not verified** | Section 2. |
| AI features (vision, ML, RL, pose, sound) | Covered by tests | `vision*.test.ts`, `ml.test.ts`, `rl.test.ts`, `sound-pose.test.ts`. They run on the device (TensorFlow.js); no cloud service or API key is involved. **Not run with a camera.** |
| Camera and computer vision | Covered by tests | `vision-pipeline.test.ts`, `vision-yolo.test.ts`. **No camera here.** |
| Hardware (serial monitor, Firmata live mode, Tello) | Covered by tests | `firmata.test.ts`, `live.test.ts`, `tello.test.ts` (with a fake Tello). **No real devices.** |
| Component libraries (extensions, kits) | Covered by tests | `components.test.ts`, `pins.test.ts`. |
| Part Creator | **Works** | Section 7. |
| User accounts or authentication | **None exist.** The app works offline on the device with no accounts. | Code search. |
| Mobile responsiveness | **Works** for the screens checked: drone studio, blocks, workbench, Part Creator, and the upload window, in portrait and landscape. | Section 7. Stage, Python, Vision, ML and Learn were **not checked** on a phone in this pass. |

### Security and data protection (code review)

- **Electron windows:** `sandbox`, `contextIsolation`, no `nodeIntegration`, `webSecurity`. Navigation is blocked, and only `https:` links open outside the app.
- **IPC:** every channel is checked against a zod schema (`core/src/ipc.ts`), and calls from frames other than the app's own are rejected (`ipc-router.ts`).
- **Content-Security-Policy:** `default-src 'self'`, `object-src 'none'`, `form-action 'none'`. The Part Creator works within it (fix 3).
- **Untrusted files:**
  - Projects: zip entries are capped at 20 MB, `project.json` is validated by its schema, and newer formats are refused.
  - Parts: validated by their schema, references checked, and their size capped.
  - Imported models: parsed by three.js and re-exported, capped at 3 MB.
  - Images: only PNG or JPEG, at most 1.5 MB.
- **No credentials:** the app stores no passwords or tokens, and has no accounts.

### Performance

- **Drone view:** draws only when something changes, and at most 1.5× density on phones (section 1).
- **Part Creator:** its view draws only when something changes, and the bench keeps its own draw-on-change rendering.
- **The bench behind the Part Creator:** it renders on request (`requestRender`) through its own mechanism. That was not measured in this pass. Under software rendering (this machine) the 3D bench is slow enough that CSS animations stall while a model draws. This was not checked on a real GPU.

### Still needs attention

1. **Real-hardware checks:**
   - upload to an Uno, a Nano and an ESP32 from the desktop;
   - USB-OTG and Bluetooth upload from an Android phone;
   - Tello flights;
   - the camera and vision panels with a camera.
2. **Shared parts library hosting:** the server is built and tested on this machine only. Where it runs, its address, who its admins and moderators are, and the legal side are decisions for you (section 9, "Decisions for you"). Nothing has been deployed.
3. **Part Creator, still open after section 9:**
   - Fastened parts drive with the robot car, but they do not collide or add weight in its physics.
   - Wires from the bench to a part on a moving car are redrawn when the bench changes, not on every frame of the drive.
4. **The two Electron e2e tests that were stale** have been updated (section 9). The rest of the suite passes.

Earlier items on this list were done in the second round (section 8) and the third round (section 9).

---

## 5. UI review (unslop, polish mode)

The existing interface is designed, not template slop: one brand red, neutral surfaces, a single icon set, and sentence-case copy. So the pass followed the existing brand instead of inventing a direction.

- **Product:** a studio where learners program boards, robots and drones, and build circuits on a 3D bench.
- **Character:** hands-on, exact, encouraging.
- **World:** a maker's bench (breadboards, printed parts, boards).
- **Moment:** the 3D model of the part is the one rich thing on the Part Creator screen.
- **Signature:** the existing red LED accent marks the selection: the selection box, the active tab underline, and the pin being placed.

Applied to the screens changed in this pass:

- **Spacing and controls:** spacing on the 4 px grid, with the existing tokens (`--s*`, `--r-*`, `--fs-*`). Controls are 32 px on the desktop and 44 px on phones, and fields are 16 px on phones so iOS does not zoom into them.
- **Colour:** neutral surfaces from the existing ramp. Brand red only on the primary action (Put on bench, Make this part), the selected template, the active tab and the selection box. No gradients, glows or emoji.
- **Typography:** sentence case, mono tabular numbers for sizes and versions, and plain labels ("Stand on the table", "Place on the model", "Add the pins it needs").
- **Template cards:** each says what the template comes with ("3 pins, digital sensor") instead of repeating its own title.
- **Phone editor header:** two rows: first where you are (My parts, the name, Close), then what you can do.
- **Drone on phones:** one grid of equal buttons instead of three ragged rows, and the view pinned in sight.

---

## 6. Changed files

**New**

- `packages/core/src/parts/customPart.ts`
- `packages/core/test/custom-part.test.ts`
- `packages/app/src/renderer/src/parts/PartCreator.tsx`
- `packages/app/src/renderer/src/parts/partScene.ts`
- `packages/app/src/renderer/src/parts/partLibrary.ts`
- `packages/app/src/renderer/src/parts/modelIO.ts`
- `packages/app/src/renderer/src/bench/customPartModel.ts`
- `packages/app/src/renderer/src/ui/phone.ts`
- `packages/app/test/part-library.test.ts`
- `docs/COMMERCIAL_READINESS_AUDIT.md`

**Changed**

- core: `sim/layout.ts`, `index.ts`
- app renderer: `App.tsx`, `styles.css`, `index.html`, `bench/Workbench.tsx`, `bench/scene.ts`, `blockly/palette.ts`, `drone/DroneStudio.tsx`, `drone/droneScene.ts`, `hardware/BuildBar.tsx`, `hardware/SendToBoard.tsx`, `platform/webBridge.ts`, `ui/Tooltip.tsx`
- app main: `main/index.ts`
- extensions: the golden snapshot `arm-pca9685.malkon-esp32s3.py`

---

## 7. What was tested

**Automated**

- `npx vitest run packages/core packages/app packages/extensions`: all pass (71 files, 716 tests passed, 1 skipped). Before this work one test failed, the stale snapshot in fix 8.
- Added tests:
  - 16 in `core/test/custom-part.test.ts`: templates, measuring, the JSON round trip, refusing bad or newer files, behaviour wiring, library files, versions, the publish workflow and manifest, a custom sensor, light and analog sensor in the circuit simulator, a missing definition, `.tsp` round trips, and old projects.
  - 5 in `app/test/part-library.test.ts`: saving, versions and history, refusing an older version, deleting, change events, damaged entries, and the phone query.
- `npx tsc --noEmit -p packages/app/tsconfig.web.json`, `tsc -b` in core and extensions, and ESLint on every changed file: clean.

**In the browser** (the web build, headless Chrome with software WebGL)

| Check | Sizes |
|---|---|
| Drone layout, controls reachable, a program flown, no tooltip after a tap | 375×667, 390×844, 360×740, 667×375, 844×390 |
| Drone on the desktop, compared pixel for pixel with the "before" shot | 1366×768 |
| One Upload button; Upload opens the upload window | 390×844, 844×390 (and 1366×768 for the toolbar) |
| Part Creator: template, add, size, material, duplicate, group, ungroup, delete, undo, behaviour tab, a pin placed by clicking the model, save, export of all four formats, put on the bench, the part in the palette | 1366×768 and 360×740 |
| Import of a GLB and an OBJ; a `.tpart` exported, deleted from the library, imported back whole; a bad file refused with a message | 1366×768 |
| A project with a custom lamp wired to pin 13 opened from a `.tsp`; Blink lit it and put it out; saved, reloaded, reopened identical | 1366×768 |
| Two projects with the same name saved without overwriting each other | 1366×768 |
| Part Creator gizmo: dragging the handle moved a shape from (0, 5, 0) to (4, 4.5, −4); Ctrl+Z put it back | 1366×768 |
| Blocks screen held sideways | 844×390 |

**Not tested:**

- dragging the gizmo to turn or resize, and dragging a group (several shapes on one pivot): only moving a single shape by its handle was tried (below);
- the Electron desktop build and its e2e suite;
- the Android APK;
- real boards, a Tello, cameras;
- a real GPU (all 3D was software-rendered).

---

## 8. Second round (8 December 2026)

### Older apps and projects with custom parts

- **Format version:** a project file is written as format **2** only when it carries custom parts (`fileFormatVersion()` in `core/src/project.ts`). Every other project is still written as format 1.
- **What an older app says:** one that reads only format 1 now refuses such a file with its "made with a newer version of Tariro Studio" message, instead of "damaged". It still opens every other project.
- **This app:** it reads formats 1 and 2 (`PROJECT_FORMAT_VERSION_READ`). In memory a project is always format 1.
- **Tests:** `core/test/custom-part.test.ts` checks that a file is format 2 with custom parts and 1 without, that it reopens, and that format 3 is refused. The older test that used version 2 as "a newer app's file" now uses one past the newest readable version.

### Deleting projects (web and Android)

- **Where:** File → **Projects on this device…** (`project/ProjectsDialog.tsx`). It lists every project kept in the app, newest first, with its size, saved versions and date.
- **Each project:** Open, or Delete. Delete asks first: "Delete for good" or "Keep".
- **What goes with it:** the project's file, its saved versions, its autosave, its "saved" marker and its entry in the recent list. Saved versions are kept if another file of the same project is still there.
- **The open project:** it cannot be deleted while it is open.
- **The API:** `project.stored()` and `project.remove()` are optional members of the bridge (`core/src/ipc.ts`), implemented only by the web bridge. The desktop menu does not show the item, because desktop projects are files.
- **Verified in the browser:** "Delete me" (2 versions) and "Keep me" were saved. After the deletion only "Keep me" remained, `versions()` of the deleted one was empty, and the recent list no longer had it.

### Part Creator

| Gap | What changed | Verified |
|---|---|---|
| Snapping pins | Placing a pin or attachment point snaps to a **2.54 mm grid** (the default), the **nearest edge** of the clicked face, or not at all. The choice is on the Pins tab and in the placing banner (`partScene.snapped`). | Grid: a pin at (7.62, 10, 10.16). Edge: a pin at z = 15, the box's edge. |
| Nested groups | Groups have a `parent`. **Group** puts the chosen whole groups and shapes in a new group (`makeGroup`). **Ungroup** takes one level off (`dissolveGroup`). A click on a shape picks its outermost group. Copy duplicates nested groups with new ids. Groups nest up to 8 deep, and loops are reported. The shape list shows the tree. | Unit tests, and a group inside a group built and taken apart in the browser. |
| Breadboard legs | A part can have **legs**: its pins, in order, 2.54 mm apart in a row (`plug.pins`; "Line the legs up" places them). On the bench, **Push in** at a row and column puts it in the breadboard (`fixture.holes`). The netlist joins each leg to its hole's strip, the holes count as taken, and a clash is reported. **Pull it out**, or dragging it, takes it out. | Unit test: a two-leg LED in e10 and e11 lights from wires to a10 and a11. Browser: pushed in at e10, it sits on the breadboard top (y = 8.5). |
| Fastening | A part can be **fastened** by one of its attachment points to a point on another part (`fixture.attachedTo`). It sits where the two points meet, turns so that sideways points face each other, and follows the other part, including along chains. Fastening to itself or in a loop is not offered. **Unfasten**, or dragging it away, takes it off. Removing the other part unfastens it, and so does a new version without that point. | Browser: a bracket's foot fastened to a chassis plate's board point moved to (−90, 24, 137), where the two points meet. |
| Active-high sensors | A digital sensor can have OUT go **HIGH** while it detects (`activeHigh`). The circuit simulator inverts the module's output and its status light still means "detecting". | Unit test: OUT reads LOW, then HIGH while detecting, with the light on. |

Bug fixed on the way: **"Add a pin" gave every new pin the id `P1`**, so a part with two added pins could not be saved. Pin ids are now P1, P2… (and VCC, then VCC2…).

### The other screens on phones

**Checked** at 390×844, 844×390 and 360×740:

- Stage: code, and stage view;
- Python;
- Vision, ML, Learn;
- the learning report;
- "Why isn't it working?";
- Projects on this device.

A script flagged controls outside the window or under 40 px, and I looked at every screenshot. No screen scrolled sideways.

**Fixed**, on phones only (desktop CSS is untouched):

- **Vision in portrait:** the Photo and "Screenshot with detections" buttons and the status line lay under the tabs.
  - **Cause:** the AI windows become one scrolling column, and their parts had `min-height: 0`, so a row could shrink below its content and spill over the next.
  - **Fix:** the parts keep their full height, and rows pack from the top. This also removed the wide empty band in the ML window.
- **Vision's camera picture:** it fits the screen in both orientations, as `min(60vh, 75vw)` tall.
- **Vision's controls:** the tabs, colour chips and selects are now 40–44 px tall.
- **AI window headers:** the close button sits level with the title.
- **Stage:** the sprite fields and tabs are 40 px. The × on sprites and backdrops keeps its look but has a 44 px tap area.
- **Project name field:** 40 px.
- **The learning report:** the "Include the project" checkbox label ran off the window's edge. Checkbox labels in windows now wrap.

**Not changed:** Python, Learn, the diagnose window and the projects window already fitted.

### Files in this round

- **New:** `packages/app/src/renderer/src/project/ProjectsDialog.tsx`.
- **Changed:**
  - core: `project.ts`, `ipc.ts`, `parts/customPart.ts`, `sim/layout.ts`, `sim/circuit.ts`
  - app renderer: `App.tsx`, `styles.css`, `i18n/en.ts`, `project/FileMenu.tsx`, `platform/webBridge.ts`, `parts/PartCreator.tsx`, `parts/partScene.ts`, `bench/Workbench.tsx`, `bench/scene.ts`
- **Tests:** `core/test/custom-part.test.ts` (16 tests before this round, 27 after it), `core/test/project.test.ts` (the newer-version test), and `app/test/part-library.test.ts`, which now loads the renderer modules by path so the Node type check does not take in DOM code.

### Tests in this round

- `npx vitest run packages/core packages/app packages/extensions`: 71 files, 727 tests passed, 1 skipped.
- Clean: `tsc -b` in core and extensions, and `tsc --noEmit -p packages/app/tsconfig.web.json`.
- ESLint: clean on every file changed in this round.
- **Browser checks** (headless Chrome, software WebGL):
  - the Part Creator's nested groups, pin snapping, breadboard legs, fastening and active-high option, at 1366×768;
  - project Delete, at 1366×768;
  - the phone survey above.
- **Not run:** the Electron e2e suite; real devices.


---

## 9. Third round (8 December 2026)

### The Electron e2e suite

- **How it was run:** `npm run build`, then `npx playwright test` in `packages/app`, with the Vite dev server stopped to keep memory free.
- **First run:** 102 tests: 94 passed, 3 failed, 5 skipped. Every skip is decided by the test itself: a missing tool or device, or the platform.
- **The failures:**
  - **Nano / Pico / DevKitC breadboard test:** it failed once on timing and passes when re-run.
  - **The other two were stale, and failed the same way at commit `06ec1c8`, before this work.** I checked that by building and running that commit in a separate worktree.
    - **OBSTACLES** expected 3 obstacles back after undo. Commit `729d125` added a fourth (a can dropped in while the car drives) but kept the old count. The app restores all four, which is correct. The test now checks the four by kind, which is stricter than the old count.
    - **KITS** ended by removing the arm from its details panel. The arm had just been dragged, and a drag never selected anything. **The app changed:** what you drag on the bench is now selected, so its details (Turn, Remove) show, as in any editor. The test is unchanged.
- **Also fixed:**
  - the 2 type errors in `e2e/shell.spec.ts`: `window` inside a page function is now `globalThis`, and `app` is non-null where the test has launched it;
  - the `react-hooks/refs` lint error in `creative/CreativeStudio.tsx`: the car view now gets the run's command log from state, not by reading a ref during render.
- **The final full run** after every change in this round is reported under "Tests in this round".

### Part Creator physics

- **Fastening at any angle** (`bench/fasten.ts`).
  - **How it turns the part:** it turns so that its attachment point faces straight into the other part's point. It is then twisted about that joint to stand as upright as the joint allows, plus the learner's own turn.
  - **A vertical joint** (a foot on a deck) keeps the other part's heading, as before.
  - **A sideways point on an upward one** tips the part over: a sensor whose screw hole faces down, fastened to the car's forward-facing bumper, lies on its side (tilt 90°).
  - **Tests:** 5 unit tests in `app/test/fasten.test.ts` cover the upright, tipped, sideways, tilted and twisted cases.
- **Across the centre channel** (`plug.straddle`).
  - **The layout:** a part with an even number of legs plugs in as a chip does. The first half go along row e, left to right, and the rest come back along row f, as a DIP chip is numbered. "Line the legs up" places them 7.62 mm apart across the channel.
  - **On the bench:** the learner chooses only the column, and the netlist joins each leg to its own strip.
  - **Tests:** a unit test lights a four-legged lamp wired across the channel. In the browser, a part pushed in at column 10 took e10, e11, f11 and f10.
- **Fastened to the robot car**, so it drives with it.
  - **Where:** the car has five attachment points (`CAR_MOUNTS`): front and back of the deck, the bumper, and both sides.
  - **How it follows the car:** a part fastened to the car, or to a part on the car, hangs from the car's pivot, which its physics moves.
  - **Checked in the browser:** while the car drove 1000 mm, the fastened sensor moved exactly 1000 mm with it.
- **Cleanup:**
  - dragging a fastened part off unfastens it;
  - removing the car leaves its parts where they were, unfastened;
  - a new version of a part keeps its fastenings to the car.

### Block search on phones

The block search above the toolbox is 44 px tall on phones, with 16 px text (iOS does not zoom into it), a 32 px clear button, and a width capped to the screen. Measured: 44 px on a 390-px phone, and still 36 px on the desktop.

### The shared parts library (`packages/parts-server`)

A self-hosted server, in this repository, with **no dependencies** beyond Node (22.13 or newer) and the project's own `@tariro-studio/core`.

| Need | How it is met |
|---|---|
| Storage | One SQLite file (Node's built-in `node:sqlite`) in `TARIRO_PARTS_DATA`. Back it up by copying that folder. |
| Versions | Every submitted version is kept. A version must be newer than any before it, and only the account that first published a part can publish its next versions. Others fork it as a new part. |
| Review queue | A new version is **submitted** and only its maker and moderators see it. A moderator **approves** it (everyone sees it) or **returns** it with a reason the maker reads. A moderator cannot approve their own part; an admin can, for a one-person library. The part's own `publish` state records each step (`publishStep`). |
| Accounts | Names of 3–32 characters, passwords of at least 10. Passwords are hashed with **scrypt** (N 2^15, r 8, p 1, random 16-byte salt) and compared in constant time. A wrong name takes as long to refuse as a wrong password. |
| Sessions | A random 32-byte bearer token, kept only as its SHA-256 hash, expiring after 30 days. Signing out ends it; a password reset or a suspension ends all of an account's sessions. There are no cookies, so other websites cannot act for a signed-in learner. |
| Abuse limits | 5 failed sign-ins per name and address in 15 minutes, then a wait. Requests are capped at 9 MB. Every part is validated with the same rules as the app, and stored parts are never run, only parsed. |
| Moderation | Members report approved parts. Moderators take a part down (with a reason) and can restore it, dismiss reports, and suspend members. An admin also suspends moderators and gives roles; no one can suspend an admin. Every review and moderation action goes into an audit log (`GET /api/audit`). |
| Running it | `tariro-parts-server serve` (PORT, HOST, TARIRO_PARTS_DATA, TARIRO_PARTS_OPEN_SIGNUP), `add-account NAME [ROLE]`, `set-role NAME ROLE`, `set-password NAME`. Passwords come from a prompt or `TARIRO_PARTS_PASSWORD`, never from the command line. It listens on 127.0.0.1:8787 by default. |

**In the app.** The Part Creator now has a **Shared library** tab next to My parts.
- **Off by default:** the shared library is off until the learner enters an address. Nothing leaves the device before then, and an address that is not a parts library is refused and not kept.
- **What a learner can do:** make an account or sign in, browse and search approved parts, add one to My parts (and update it to a newer version), report a part, and see what they sent and what reviewers said.
- **What a moderator can do:** approve or return waiting parts, and take reported parts down.
- **Sending a part:** the editor's Part tab has **Send for review** for the saved version.
- **How requests travel:** on the desktop they go through the main process (new IPC channel `library:request`, validated by schema: only http(s) addresses and `/api/` paths), so the window's content security policy stays as strict as it was. On a phone the page makes the request itself.

**Tested.**
- **13 integration tests** in `packages/parts-server/test/server.test.ts` run against a real instance on a random port. They cover hashing, accounts, sessions, the sign-in limit, publishing rules, ownership and versions, the review queue, visibility before approval, search, reports, take-down and restore, suspension, roles, the audit log, sign-out, closed sign-up and password resets.
- **In the browser**, against a local instance on 127.0.0.1, at 1366×768 and 390×844: make an account, publish a part, see it waiting, sign in as a moderator, approve it, browse and find it. From a fresh device: install it, put it on the bench (it carries its approved state and reviewer), and have a wrong address refused.

**Not done, and why:**
- nothing was deployed and no outside service was used: the server ran only on this machine, at 127.0.0.1;
- there is no email: no address is collected, so password resets are the admin's (`set-password`);
- the app keeps the session token in the device's local storage.

### Decisions for you (hosting the shared library)

Nothing leaves this machine until you decide these.

1. **Where it runs.**

| Option | What you get | What it needs | What it costs |
|---|---|---|---|
| A computer at the school or club (a Raspberry Pi 4 or an old PC), on the local network only | Simplest, with no internet exposure. Learners connect at `http://<its address>:8787` on that network. | Someone to keep it on and back it up. On plain http, passwords travel unencrypted on the local network; a local HTTPS certificate (for example Caddy's internal CA) fixes that, but each device must trust it. | The hardware only. |
| A small virtual server (Hetzner, DigitalOcean, OVH, Linode…) | Reachable from anywhere, with HTTPS from Caddy or nginx and Let's Encrypt. | A cloud account (yours or Omorfo's), a domain or subdomain, updates, backups, and someone watching it. | About $4–6 a month. |
| A platform with a persistent disk (Fly.io volumes, Render disks, Railway) | Less server care; HTTPS is included. | An account on that platform. Because it uses SQLite, it must run as a single instance with a persistent disk. | Free tiers change often; a small paid plan is about $5–10 a month. |
| One central library run by Omorfo Tech Labs for every school | One place for every school's parts. | Everything in the rows above, plus moderation staff, terms of use, a privacy notice, and data-protection obligations for children's accounts (for example Zimbabwe's Cyber and Data Protection Act, South Africa's POPIA, GDPR for EU users, and COPPA if under-13s in the US sign up). | Hosting, plus people's time. |

2. **The address.** A domain or subdomain (for example `parts.<your-domain>`), and whether the app should ship with it filled in or leave it blank, as now.
3. **Who can make accounts.** Open sign-up (anyone with the address), or accounts made only by an admin or teacher (`TARIRO_PARTS_OPEN_SIGNUP=0` and `add-account`). For children, admin-made accounts avoid collecting anything about them.
4. **Who moderates.** The first admin, and the moderators: teachers, club leaders, or Omorfo staff for a central library.
5. **Rules for shared parts.** Allowed content, the licences offered (CC BY 4.0 and others are in the Part Creator), and what happens to a part when its maker's account is suspended.
6. **Keeping data.** Backups (copying the data folder), how long reports and the audit log are kept, and deleting an account on request (not built yet: needed before a central library).

### Files in this round

- **New:**
  - `packages/parts-server/` (the server: `src/store.ts`, `src/server.ts`, `src/cli.ts`, and its tests);
  - `packages/app/src/renderer/src/parts/SharedLibrary.tsx` and `libraryClient.ts`;
  - `bench/fasten.ts`;
  - `app/test/fasten.test.ts`.
- **Changed:**
  - core: `ipc.ts`, `parts/customPart.ts`, `sim/layout.ts`
  - app: `main/index.ts`, `preload/index.ts`, `platform/webBridge.ts`, `bench/Workbench.tsx`, `bench/scene.ts`, `parts/PartCreator.tsx`, `creative/CreativeStudio.tsx`, `styles.css`, `e2e/shell.spec.ts`, `tsconfig.node.json`
  - workspace: `package.json`, `package-lock.json`, `tsconfig.json`

### Tests in this round

- **Unit tests** (`npx vitest run packages/core packages/app packages/extensions packages/parts-server`): 73 files, 747 tests passed, 1 skipped.
- **Electron e2e** (`npm run build`, then `npx playwright test`): 102 tests, 97 passed, 5 skipped, **0 failed** (17.6 minutes).
- **Type checks:** `tsc -b` in core, extensions and parts-server, and `tsc --noEmit` for the app's web and node configurations (the e2e suite included). All clean.
- **ESLint:** `eslint packages` is clean.
- **Browser** (web build, headless Chrome, software WebGL):
  - a part fastened to the car's bumper tips and drives with the car;
  - a part straddling the channel;
  - the shared library flow, at desktop and phone sizes;
  - installing from a fresh device;
  - the block search size.
- **Not run:** real devices; any hosted instance of the library (none exists).

## 10. The website (9 December 2026)

A public website now sits in front of the web app. It is in `packages/site`, built with React and Vite in the app's look: Nunito, Tariro red, and section labels printed like a circuit board's silkscreen. The Tariro server serves it:

| Address | What it serves |
|---|---|
| `/` | The site |
| `/app/` | The app, unchanged; its own files keep their paths, and the site's live under `/site-assets/` |
| `/downloads/` | The installers |

The desktop and Android apps are not changed. Tariro Online (accounts, classes, live lessons, the code agent) is described in `docs/ONLINE_V1_DESIGN.md`.

### What is on it

- **Landing page.** Real screenshots captured from the running app (`scripts/site-screenshots.mjs`) and three of the demo videos, compressed to about 1.8 MB each. It covers:
  - blocks and code;
  - the 3D workbench and kits;
  - the Part Creator;
  - Stage;
  - AI vision and Teach AI;
  - drones;
  - phones and desktop;
  - classes for teachers.

  Every claim was checked against the app. **Open Tariro Studio** goes to `/app/`.
- **Sign up and sign in**, on the landing page and at `/account`. It uses the server's own accounts: the same scrypt hashes and sessions, and no new credential store.
  - The form checks, before sending, the same rules the server applies: username format, at least 10 characters for the password, matching passwords, date of birth, educators 18 or over, a class code for under-13s, and a school name.
  - The server's answers appear beside the field they concern (a taken name, a wrong class code).
  - The token is shared with the app on the same origin, so `/app/` opens signed in.
- **Documentation**, 13 pages: getting started, blocks and code, the workbench, the Part Creator, Stage, AI, Python, drones, kits and boards, wiring, uploading (desktop, Android over USB-OTG and Bluetooth LE, browser), classes and accounts, and troubleshooting.
  - Troubleshooting follows the app's own checks in `core/src/diagnose.ts`.
  - The example lists and the board table are generated from the app's definitions (`packages/site/scripts/data.mjs`), so they cannot drift.
- **Shop:**
  - the Starter, Robotics and IoT kits, with contents from the kit lists in `docs/IDE_DESIGN.md`;
  - the three Omorfo boards;
  - the Servo Mini Arm with its PCA9685 driver;
  - product pages with contents and the kit's example projects, and a cart kept in the browser.

  **Checkout stops at "Payment is coming soon"**: no card, address or other personal details are asked for, and nothing is sent anywhere.
- **Downloads:**
  - The page lists what the server's downloads folder holds, with sizes, build dates and SHA-256 checksums, which are worked out on the server.
  - Downloads can resume, and only installer files are served.
  - Locally, `scripts/site-downloads.mjs` links the existing builds into that folder: the Linux AppImage and .deb, and the Android test APK. Nothing is copied or uploaded.
  - Windows shows "not ready yet" because no Windows build exists (see Phase 10).
  - Install steps and system requirements are on the page. Only measured or certain figures are given: about 850 MB installed, WebGL 2, a USB data cable, Android 7.0 or later.

### Decisions for you (shop, payments, fulfilment)

Nothing here is live until these are made.

1. **Prices and currency.** No price exists anywhere in the repository, so every product shows "Price to be set". Fill in `price` for each product and `CURRENCY` in `packages/site/src/data/kits.ts`:

   | Product | Price | Also to confirm |
   |---|---|---|
   | Tariro Starter Kit | — | Which board is in the box (the examples use the Malkon One); breadboard, wires and cable |
   | Tariro Robotics Kit | — | Whether the Tariro board is in the box; chassis, wheels, battery holder |
   | Tariro IoT Kit | — | Tubing and power supply for the pump |
   | Tariro board (Malkon SMRS) | — | Sold on its own? |
   | Malkon One | — | Sold on its own? |
   | Malkon ESP32 | — | Sold on its own? |
   | Servo Mini Arm with PCA9685 | — | Whether it is sold; battery holder included |

2. **A payment provider.** Choose one that pays out where Omorfo Tech Labs is registered, and that takes what schools and parents use there. Check each provider's current country list before choosing. Options to compare:
   - mobile money and local cards through a local gateway (for example Paynow in Zimbabwe, for EcoCash, OneMoney and cards);
   - a pan-African gateway (for example Flutterwave or Paystack);
   - international card processors (Stripe, PayPal), where they support your country.

   The site should never handle card numbers itself: use the provider's hosted checkout or payment page, so card data stays with the provider.
3. **Ordering by invoice.** Schools often buy with a purchase order and pay by bank transfer. An "order request" form (school, contact, quantities) that emails or lists requests for Omorfo staff may come before online payment. It would collect adults' contact details, so it needs a privacy notice, and someone must read the requests.
4. **Fulfilment.**
   - where you deliver, and how (courier, post, collection);
   - delivery prices and times;
   - stock levels (the site has none);
   - taxes (VAT) on the price;
   - returns and faulty kits;
   - who packs and ships;
   - order confirmation messages (this needs email, which Tariro Online does not have yet).
5. **Product photos.** The shop draws each product as a circuit board with its parts printed on it, because there are no photos yet. Replace these with real photos when you have them.
6. **Hosting the downloads.** The AppImage is 337 MB, the .deb 273 MB and the APK 119 MB. Serving them from the same server as the site costs bandwidth; a file host or CDN in front of `/downloads/` may be cheaper. This is part of the hosting decision in §9.
7. **The Android download** is a debug-signed test build. Publishing needs a release signing key, and a Play Store listing if you want one.
8. **A Windows build:** the Phase 10 decision (toolchain download, Wine, signing).
9. **Legal pages** for a public site with accounts: terms of use, a privacy notice (children's accounts), and the seller's details for the shop.

### Files in this round

- **New:**
  - `packages/site/` (the site, its data script, screenshots and videos);
  - `scripts/site-screenshots.mjs`, `scripts/site-downloads.mjs` and `scripts/site-flow.mjs`.
- **Changed:**
  - `packages/server/src/server.ts`: the site at `/`, the app at `/app/`, `/downloads/` and `/api/downloads`;
  - `packages/server/src/cli.ts`: `TARIRO_SITE_ROOT` and `TARIRO_DOWNLOADS`;
  - the app's `online/OnlinePanel.tsx` (class links follow the app's address) and `online/online.css` (Sign in no longer wraps on phones);
  - the workspace's `package.json`, `package-lock.json` and `tsconfig.json`.

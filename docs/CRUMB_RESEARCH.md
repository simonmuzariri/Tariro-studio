# CRUMB Simulator research and Tariro Studio improvement plan

Date: 2026-11-28 · Investigator: Claude Code using REA (`capture_web_screenshot`, `inspect_web_page` over CDP, headless Chrome)

Labels: **VERIFIED** means REA observed it. **INFERRED** means it is reasonable from what was observed. **UNKNOWN** means it could not be established.

## 1. What could be inspected

| Target | Result |
|---|---|
| https://crumbsim.com/ (home) | **VERIFIED**: a marketing site (Astro, static). Its headline says CRUMB is a "circuit simulator for Windows, macOS and Linux", sold on **Steam**. The next version, *CRUMB Advanced*, is marked "Coming soon". The page shows videos and pictures of the simulator, not the simulator itself. |
| https://crumbsim.com/guide/ (user guide), `/guide/workspace/`, `/guide/building-circuits/`, `/guide/physics/`, `/guide/instruments/` | **VERIFIED**: public documentation pages. Their text was read through REA's accessibility capture. |
| The simulator's workbench | **UNKNOWN / not reachable**: CRUMB is a paid native desktop app. There is no browser version to open. Its 3D models, textures and code cannot be inspected without buying and installing it. Copying its proprietary assets is excluded anyway. |

So this research covers **how CRUMB's workbench works and is organised**, from its own documentation and published media. It does not cover its asset files. Nothing from CRUMB was copied into Tariro Studio.

## 2. Findings (from CRUMB's documentation, VERIFIED as text)

**Workspace**
- Each circuit opens in its own tab. A ribbon of controls sits under the tabs. The panels are a hierarchy (everything in the circuit, as a list), an inspector (the settings of the selected thing) and a component toolbox. Panels can float, and the layout can be saved.
- **Display settings**: perspective or orthographic view, shadow quality, texture quality, render scale, connection-marker size, anti-aliasing, glow and depth of field. The guide tells users to "turn effects down if the view is slow". In other words, quality is the user's choice, so slow computers still work.
- Right-click without moving the mouse opens a context menu; right-drag orbits.

**Placing and moving parts**
- Parts are dragged from toolbox cards into the 3D view; double-clicking a card places the part in the middle of the view.
- Holding a modifier key **snaps a part's pins into the holes underneath**, and another key aligns it with the surface. When a part is dragged over a breadboard, **the breadboard's holes are highlighted**.
- The move and rotate tools snap to **10 mm or 15°** while a key is held.
- Right-click a part → **show its pins** (each connection is labelled).
- Each tab keeps 50 undo steps. "Paste Special" makes rows or grids of copies.

**Wires**
- Jumper wires plug in with two clicks, and each new jumper takes the **next of ten ribbon colours**. Users are told to colour-code: red for power, black for ground.
- Solid wires can have corners added by right-clicking.

**Feedback**
- Parts **fail like real ones** (an LED without a resistor, a resistor over its rating). A failed part gets a **red outline**, and a corner panel lists what failed and why; clicking a row selects the part.
- Number fields accept engineering notation (`4k7`).
- A status line shows the simulation rate actually reached.

## 3. Tariro Studio today (codebase audit)

| Area | State |
|---|---|
| 3D workbench | three.js. PCF shadows (2048 map), hemisphere and key light, RoomEnvironment reflections, pixel ratio up to 2. Models are in millimetres from the shared breadboard geometry, so a hole in the picture is the hole the connectivity rules use. |
| Component models | glTF models for 7 boards and 13 modules (servo, HC-SR04, LCD, chassis, TT motor and others). These are already detailed but heavy: 0.3–24 MB each, e.g. soil-moisture 24 MB, LCD 13 MB. LED, resistor, button, switch, potentiometer, RGB LED, buzzer and LDR are built from primitives in `scene.ts`. |
| Interaction | Orbit, pick, drag, place on the breadboard, wire, rotate, undo (Workbench.tsx). |
| Vision | `core/src/vision`: colour finding, ArUco, QR (jsQR), pose, follow. The Stage AI blocks run these on the camera picture. |
| ML | Image, sound and gesture classifiers (MobileNet features plus tfjs). Sensor models, reinforcement learning and `.tariromodel` files were added this session. |
| Phone camera | Added this session: the phone app sends JPEG pictures to the computer over Wi-Fi or a hotspot, or through a relay. Tested end to end (desktop receiver, and the web build as sender with a fake camera). |
| Android | Capacitor WebView app. Before this session it had **no `CAMERA` permission in AndroidManifest.xml**, so the WebView could never get the camera. That is the root cause of "the app cannot access the phone's camera". This session added the permission, but it has not yet been tested on a phone. |

## 4. Improvements to make (adapted, not copied)

1. **Display quality setting** (Low / Medium / High): shadow map size, render scale, anti-aliasing and environment reflections. Default to Medium; pick Low automatically on weak GPUs.
2. **Show the breadboard holes a dragged part will use**, highlighted under its legs.
3. **Snap steps for move and rotate** (10 mm / 15° with Shift).
4. **"Show pins" labels** on a selected part.
5. **Jumper wire colours** that cycle through a ribbon of colours, plus a colour menu.
6. **Failure feedback**: red outline on a faulted part, and a list that selects the part when clicked. Tariro already has part faults; they would be shown more clearly.
7. **Better primitive parts**: LED (domed lens, flat on the cathode side, a longer anode leg), resistor (tan body with end bulges and colour bands from the value), push button (square body with a round cap), potentiometer (knurled shaft) and buzzer (sealed top with a "+" mark). Same IDs, legs, pin offsets and dimensions.
8. **Lighter glTF models**: compress the textures and geometry of the 24 MB and 13 MB models. Same look, faster loading.
9. **Orthographic top view** toggle, useful for wiring.

None of these change a part's ID, legs, pin positions or simulation data.

## 5. What was implemented (2026-11-28)

Status labels: **Done** means implemented and covered by automated tests (unit and/or end to end in the real app). **Partial** means part of the request is done; what is missing is listed. **Not yet** means not started.

| Area | Status | Notes |
|---|---|---|
| CRUMB research with REA | Done, within limits | CRUMB is a paid native Steam app. Its site and user guide were inspected with REA. The simulator itself could not be opened (section 1). |
| Workbench: display quality (Low/Medium/High, auto Low on software graphics) | Done | `bench/scene.ts`; e2e "BENCH QUALITY". |
| Workbench: holes highlighted under a part being placed or dragged | Done | e2e "BENCH QUALITY". |
| Workbench: top view, wire colours, placement preview | Already there | Not changed. |
| Better geometry and textures for existing parts (LED, resistor, button…) | Not yet | The models were reviewed: LED (domed lens, glow), resistor (colour bands) and the glTF boards and modules are already detailed. Re-modelling was left for a separate pass with visual review; no part was changed. |
| Smaller glTF files (24 MB soil sensor, 13 MB LCD) | Not yet | Needs mesh/texture compression tooling (a download). |
| Snap steps (10 mm / 15°), "show pins" labels, failure outline panel | Not yet | Pin names already show on hover. |
| Tariro Vision (OpenCV in a worker, steps, detectors, tracking, calibration) | Done | Unit tests run the real OpenCV pipeline in Node; e2e "VISION: OpenCV". |
| ArUco and AprilTag | Done | Unit test decodes OpenCV-drawn ArUco 4×4 #7 and AprilTag 36h11 #12. |
| Competition presets and calibrated distance | Done | e2e checks a calibrated 50 cm. |
| Computer Vision blocks (Stage) | Done | e2e "VISION BLOCKS": the ball chaser drives the motors towards the ball. |
| Phone camera: browser page over HTTPS + WebRTC | Done (tested on one computer) | e2e "PHONE BROWSER" uses a second window with a fake camera. **Not yet tried on a real phone over Wi-Fi.** |
| Phone camera: Tariro app (JPEG) and internet relay | Done | e2e "PHONE SEND", unit test for the relay. |
| Mobile camera permission (root cause and fix) | Fixed in the build, **not yet tested on a phone** | `CAMERA` was missing from AndroidManifest.xml. It is declared now (with the microphone permissions). The APK must be rebuilt and installed. |
| Camera settings (permission state, consent, front/back, resolution, test, retry) | Done | e2e "VISION DATASET" covers the desktop. The front/back switch shows only on phones. |
| Datasets (capture, gallery upload, labels, boxes, train/test split, YOLO export, training) | Done | Unit tests (YOLO zip); e2e "VISION DATASET" (trains at 100 % on held-out pictures). |
| Live model inference, model switching, object identification | Done | The Model tab; per-object naming crops each found object. |
| YOLO / ONNX detectors | Done | YOLOv5/v8 ONNX through OpenCV's DNN module in its own worker; unit tests (decoding, NMS, metadata) and a real-model run (YOLOv5n finds a stop sign at 95 %), and e2e "VISION YOLO" in the app. TFLite is not supported. |

### New and changed files (this upgrade)
- New: `packages/app/models/opencv-4.10.0/` (OpenCV.js and its README), `src/renderer/src/vision/{pipeline,loadOpenCv,vision.worker,engine,TariroVision,DatasetTab,stageHandlers}.ts(x)`, `src/renderer/src/ai/{CameraSettings,PhoneCamera,phoneLink}.tsx/ts`, `src/main/services/{camlink,camPage,selfsigned}.ts`, `packages/core/src/{dataset,camlink}.ts`, `packages/core/src/vision/qr-encode.ts` (QR versions 2–4), `scripts/camera-relay.mjs`, tests `app/test/{vision-pipeline,selfsigned,camlink}.test.ts`, `app/test/fixtures/vision-run.ts`, `core/test/{dataset,camlink}.test.ts`.
- Changed: `ai/camera.ts` (resolution, front/back, permission state, error kinds, phone source), `bench/scene.ts` and `bench/Workbench.tsx` (quality, hole rings), `creative/blocks.ts` and `creative/CreativeStudio.tsx` (Computer Vision blocks, fail-safe), `App.tsx`, `project/useProject.ts`, `core/src/{ipc,project}.ts`, `main/index.ts` (camera-link handlers, WebRTC switch), `preload/index.ts`, `platform/webBridge.ts`, `vite.shared.ts` and `vite.web.config.ts`, `android/app/src/main/AndroidManifest.xml`, `capacitor.config.ts`, `styles.css`, `examples-ai.ts` (ball-chaser example).

### Known limitations and next steps
1. Try the phone link on real phones (Android Chrome and the app; iPhone Safari) over a school Wi-Fi and a hotspot. Some school networks block devices from reaching each other ("client isolation"); there the relay is the way.
2. Rebuild and install the APK, then confirm the Android camera permission prompt and the gallery upload.
3. Part model re-modelling and glTF compression, reviewed visually part by part.
5. Distance needs a calibration per kind of object and per camera. Accuracy depends on the camera's lens and the object facing it.

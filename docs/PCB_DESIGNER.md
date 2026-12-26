# Tariro PCB Designer

The PCB Designer (toolbar button **PCB**) adds electronics design to Tariro Studio with
[KiCad](https://www.kicad.org/) as the engine. Projects are ordinary KiCad projects
(`.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, plus libraries) that open unchanged in standalone KiCad.

## What it does

| Area | How | Where |
| --- | --- | --- |
| Project dashboard | New (5 templates), open in place, import (copy), folders, recent, move, trash | `main/services/pcb-projects.ts`, `PcbDesigner.tsx` (Explorer, Dashboard) |
| Schematic editor | Tariro's own editor in the Schematic tab, working directly on the project's `.kicad_sch`: parts (starter set and every KiCad symbol library), power ports, wires, buses, bus entries, junctions, no-connect flags, net/global/hierarchical labels, text, drawing lines; select, box select, move with wires following, rotate, flip, copy, cut, paste, duplicate, delete, undo/redo; properties (reference, value, footprint, unit, DNP, fields), annotation, live connectivity (nets, unconnected pins), ERC with markers on the sheet, sub-sheets. KiCad's own Schematic Editor (eeschema) stays one click away ("Full editor") for the symbol editor and hierarchy tools; the in-app editor goes read-only while it is open | `core/pcb/schematic.ts`, `pcb/SchematicEditor.tsx`; `pcb:schematic-read/write`, `pcb:lib-symbol`, `pcb:starter-part` |
| PCB layout editor | Tariro's own board editor in the PCB layout tab, working directly on the project's `.kicad_pcb`: place footprints from the libraries, move (tracks on the pads follow), turn, flip, align, distribute, arrange inside the outline, group, lock, copy and paste; route tracks (walkaround, highlight collisions or free angle; 45°/90°/arc corners; vias while routing), vias, mounting holes, outline, zones and keepouts, drawings, text, dimensions, measuring; layers (visibility, colours, active), nets (highlight, lengths), the stackup (2–8 copper layers, thicknesses, εr, colours), a live design rule check with markers, the ratsnest, the in-app autorouter, length tuning by meanders, zone filling (the engine's filler), Update from schematic, cross-probing with the schematic editor. KiCad's own PCB Editor stays one click away ("Full editor") for push-and-shove, differential pairs and the footprint editor; the in-app editor goes read-only while it is open | `core/pcb/layout/*` (model, geometry, connectivity, checks, router, sync), `pcb/BoardEditor.tsx`, `pcb/boardDraw.ts`; `pcb:board-read/write`, `pcb:lib-footprint`, `pcb:fill-zones` |
| Engineering calculators | Track width, current and temperature rise (IPC-2221), copper resistance and voltage drop, vias, microstrip (Hammerstad–Jensen, IPC-2141A), stripline (Cohn, IPC-2141A), differential pairs, width/height/gap solvers, conductor spacing (IPC-2221B table 6-1), resistor colour codes, E-series, LED resistor, divider, RC/LC, units; each shows its method and assumptions | `core/pcb/calc.ts`, `pcb/Calculators.tsx`; Calculators tab |
| Component library | Searchable KiCad symbol and footprint libraries (all of them), with KiCad-drawn previews (`kicad-cli sym/fp export svg`); the assistant's 19-part starter catalogue | `LibraryIndex`, Components tab |
| 3D viewer | `kicad-cli pcb export glb` (parts' 3D models, inner copper, holes cut through the body) shown with three.js: image-based lighting, filmic tone mapping, a soft shadow, opaque satin solder mask with the covered copper showing as raised traces, metal pads and leads, dielectric part bodies (glTF's "metal by default" corrected); Parts on/off; click a part to name it; draws only when the view changes. KiCad 9+ ray-traced pictures (`pcb render`) | `Board3D.tsx`, 3D tab |
| Autorouter | Freerouting (GPL-3, Java 21+) as a separate program. A copy of the board goes out as Specctra DSN through KiCad's own Python (`pcbnew.ExportSpecctraDSN`), is routed, and comes back (`ImportSpecctraSES`); only the new tracks and vias are added to the original board, so nothing the user drew moves (existing wiring is also marked protected in the DSN). Options: nets, leave pour nets (GND) to the pour, passes, optimiser. DRC runs on the result; the user applies it (a snapshot is taken first) or discards it | `services/freerouting.ts`, `services/pcb-studio.ts`; PCB layout tab → Autoroute (`StudioTools.tsx` `AutoroutePanel`) |
| Board facts and rules | `kicad-cli pcb export stats` (size, layers, thickness, thinnest track, smallest hole, pads, vias, holes); minimum rules and the Default net class read from and written to `.kicad_pro` (refused while an editor has the project open) | `core/pcb/manufacturing.ts`, `pcb-studio.ts`; Rules tab (`RulesTab`) |
| Manufacturing wizard | Measure → DRC → Gerbers and drill → BOM, positions, IPC-D-356 → package (`<name>-manufacturing.zip`, or `-NOT-READY.zip`) with `READINESS-REPORT.txt`. Ready only when every required check passes: outline, DRC rule errors, unrouted, schematic parity, layer count, holes, files present (and the manufacturer's limits when known) | `assessReadiness`, `PcbStudio.manufacturing`; Export tab, top (`ManufacturingWizard`) |
| Checks | KiCad ERC and DRC (JSON reports, each violation type explained in plain words), plus the assistant's design review of the netlist | `core/pcb/checks.ts`, Checks tab |
| Manufacturing | Gerbers (with copper pours refilled first), Excellon drill + map, zipped Gerber package, BOM CSV, pick-and-place CSV, schematic PDF, SVG, STEP, ODB++ (zip), IPC-2581 rev. C (XML), whole-project zip | `exportFiles`, Export tab |
| Boards from other tools | `kicad-cli pcb import` (Altium .PcbDoc, Eagle .brd, PADS .asc, CADSTAR .cpa, P-CAD .pcb, Fabmaster) into a new project; the original file is kept beside it. Board only (no schematic) | `importBoard`, Start page |
| AI Electronics Assistant | Natural language → a real KiCad project built from reference circuits; answers about parts, nets, ERC/DRC results and manufacturing | `core/pcb/assistant.ts`, AI Assistant tab |
| Recovery | A snapshot of the design files every time they change (last 25), restorable; KiCad's own autosave still applies | `snapshot`/`restore`, History tab |

## Architecture

```
renderer (PcbDesigner.tsx) ──typed IPC (pcb:* channels, zod-validated both ways)──► main
                                                                               │
              core/pcb (pure TS, also runs in the browser build)               ├─ PcbProjectService: ids → folders, files, snapshots, exports
              ├─ sexpr.ts      KiCad S-expression parser/writer                └─ KicadService: finds KiCad, runs kicad-cli, launches editors
              ├─ catalogue.ts  parts ↔ KiCad library symbols/footprints                     │
              ├─ design.ts     CircuitDesign schema + pin resolution                         ▼
              ├─ kicad-writer.ts  design → .kicad_pro/.kicad_sch/.kicad_pcb       kicad-cli / eeschema / pcbnew
              ├─ checks.ts     netlist + ERC/DRC report parsing, design review     (separate processes)
              ├─ assistant.ts  request → design; questions → answers
              └─ templates.ts
```

**Why separate KiCad processes, not an embedded editor.** KiCad is a native wxWidgets application;
it cannot be embedded in Electron's window or run in a browser. The app therefore:

* runs `kicad-cli` (KiCad 8+) for everything automatic: previews, ERC, DRC, netlists, exports;
* opens KiCad's real editors on the project for interactive editing, tracks them (the Project tab
  shows which are open), and watches the project folder, so saving in KiCad refreshes every
  preview here and takes a snapshot;
* reads KiCad's libraries directly (search, and copying exact definitions into generated projects).

**KiCad IPC API.** KiCad 9 introduced an IPC API (protobuf over NNG, PCB editor only, opt-in in
KiCad's preferences). It is not used yet: it needs a native NNG binding in the main process and
only covers part of the PCB editor. The file-watching loop above gives the same "edit in KiCad,
see it here" workflow for both editors. Adding it later fits in `KicadService` without changing
the renderer.

**Browser and Android builds.** KiCad cannot run there, so the PCB Designer works on projects kept in
the person's Tariro Online account; see "The PCB Designer online" below.

## The PCB Designer online

Signed in to Tariro Online, the web app has the same schematic and board editors as the desktop app. They
are Tariro's own code, so they run in the page; the server only keeps files and serves the libraries.

| Piece | Where |
| --- | --- |
| Storage: projects, folders, design files with a revision each, History (last 25 versions, one every five minutes of work), trash is final, a size limit per account; only the owner can open a project | `server/src/pcb.ts` (`/api/pcb/…`) |
| Component libraries: search, one symbol or footprint at a time | `core/pcb/library-index.ts`; the folder `TARIRO_PCB_LIBRARIES`, filled by `deploy/pcb-libraries.sh` |
| The bridge: `window.studio.pcb` over that API, so the screens are shared with the desktop app | `app/…/platform/onlinePcb.ts` |
| Netlist read from the schematic (all sheets, buses, power) | `core/pcb/netlist.ts` |
| Quick ERC and DRC, the board compared with its schematic, board facts, BOM and positions CSV | `core/pcb/quick-checks.ts` |
| Pictures of library parts | `core/pcb/library-drawing.ts` |
| Import of a project zip, a board or a schematic | `core/pcb/project-import.ts` |
| Autosave, and work kept when the connection drops | `app/…/pcb/saving.ts` |

* **Two tabs or devices on one design:** a save names the revision it was made from. If the file changed
  meanwhile, the editor says so and offers to load the saved version or keep this one; what is replaced
  goes to History either way.
* **One press from schematic to board:** "Make the PCB" numbers the parts, saves, puts every part on the
  board with its connections, and arranges them inside the outline (a new one if there is none).
* **From layout to manufacturer, in the page** (no engine, nothing extra on the server); the table below says how.
* **Only on the desktop:** STEP, ODB++, IPC-2581, IPC-D-356, the schematic PDF, imports from other board tools,
  ray-traced pictures, Freerouting, and the engine's own full ERC and DRC (online has the quick ones).

| Made in the page | Where |
| --- | --- |
| Zone filling: a fine grid finds the free copper, its edges are simplified, then thermal spokes and islands. Follows the net classes' clearances, pads' own clearances, holes, keepouts and priorities | `core/pcb/layout/fill.ts` |
| What is on each layer (pads, tracks, mask openings, paste, print, outline) and every hole: the 3D board, the layer drawings and the Gerbers all start from this | `core/pcb/layout/plot.ts` |
| Gerber X2 files, their job file, Excellon drill files (plated and not) | `core/pcb/gerber.ts` |
| Reading Gerber and drill files back | `core/pcb/gerber-read.ts` |
| The manufacturing package with its readiness report. Zones are poured again first | `core/pcb/fabricate.ts` |
| Tariro's own line letters for text on the board (screen, 3D and files are the same) | `core/pcb/stroke-font.ts` |
| The 3D board without an engine: body, holes, and each part from its footprint | `app/…/pcb/ownBoard.ts`, `boardModel.ts` |
| Gerber viewer, for the package or anyone's files | `app/…/pcb/GerberViewer.tsx` |

* **Checked against KiCad (December 2026):** copper, masks, paste, outline and holes are the same as its Gerbers on the
  starter boards and match on its demo boards, apart from the letters. The fills are nearly the same, a little
  further from other nets, without shorts. KiCad's DRC accepts the filled LED board (its DRC of larger ones is too
  slow here to have been run). No board has been ordered from a manufacturer with these files yet.
* **Checked against KiCad (December 2026):** the netlist is the same as `kicad-cli`'s on 32 demo designs, and
  the quick ERC's errors (pin not connected, pin not driven, power not driven, pin conflicts) are equal on 7.

## The window

`PcbDesigner.tsx` is the shell: header, rail, side panel (Projects, Parts, History) and the open view. The two editors
get `DrawingPanels` (`placing.ts`): the part to place, whether their details show, and a `DropTarget` they register so
a part dragged from the panel follows the pointer over the canvas (`begin`, `over`, `drop`, `cancel`). Dragging uses
pointer events, so it works by touch. Under 1100 px the side panel lies over the work, and hides while a part is dragged.
A fitted drawing is fitted again when a panel folds; any other view keeps its middle.

## The 3D window

*3D window* on the PCB layout opens the board in 3D beside the drawing (`Board3DWindow.tsx`). It follows the board as
it is edited, half a second after a change and before it is saved, and keeps the view. It moves by its title, resizes
by its corner, and fills the screen on a phone. One button takes it out into a real window for a second screen; the
desktop app allows that one window by name (`main/index.ts`, `tariro-3d`) and closes it with the app. The 3D view tab
is still there. On the desktop it shows Tariro's board at once, then the engine's with the makers' models when it is ready.

The layout opens on *Layers*, for routing; *Real* shows it as it will look.

## Pictures of parts

- `core/src/pcb/part-look.ts` works out what a footprint and value look like (body, pins, markings, resistor bands).
- `partBodies.ts` builds that in 3D, with the workbench's own models for the resistor, LEDs, light sensor, buzzer and
  OLED. `partStudio.ts` photographs it: at an angle for lists, from straight above and to scale for the board.
- The studio runs in a worker (`partStudio.worker.ts`), so the page never waits. Without a graphics chip it makes
  smaller pictures and skips reflections (preparing them alone took 10 seconds). Without 3D there are outlines.
- The common parts' pictures ship in `assets/pcb/parts`. After changing a body, run
  `node scripts/pcb-part-pictures.mjs` against the web dev server (`ONLY=led,buzzer` for a few).

## Finding KiCad

`findKicad()` (in `kicad.ts`) tries, in order: `TARIRO_KICAD_CLI`; on Windows
`%ProgramFiles%` and `%LOCALAPPDATA%\Programs`, `KiCad\<version>\bin\kicad-cli.exe` (newest first); on macOS
`/Applications/KiCad/KiCad.app`; `kicad-cli` on `PATH`; on Linux the Flathub app
`org.kicad.KiCad` (`flatpak run --command=kicad-cli`). The first one at least as new
as `ENGINE_VERSION` (`engine-setup.ts`) wins, otherwise the newest found. Libraries come from `KICAD<n>_*_DIR`, the Flathub
library extensions (`org.kicad.KiCad.Library.Symbols/Footprints/Packages3D`) or the install's
`share/kicad`. "Look again" on the dashboard repeats the search.

**Requirement:** KiCad 8 or later (KiCad 9+ for ray-traced pictures and refilled pours in
exports; with KiCad 8, press B in the PCB editor and save before exporting). Tested with KiCad 10.

### The engine sets itself up, and stays up to date (Linux and Windows)

Nobody installs KiCad by hand (`main/services/engine-setup.ts`). `ENGINE_VERSION` is the version Tariro Studio is
made for: **10.0.9**, KiCad's latest stable release on 26 December 2026 (11.0.0 was at its first release candidate).
A computer with an older engine is brought up to it the same way, and works with the old one until then.

To move to a newer KiCad: change `ENGINE_VERSION` and `WINDOWS_ENGINE` (size and SHA-256 from the release on
github.com/KiCad/kicad-source-mirror) in `engine-setup.ts`, `ENGINE_VERSION` in `.github/workflows/packages.yml`, and the
version and commits in `deploy/pcb-libraries.sh`; then run "Install part libraries" on GitHub.

**Windows:** KiCad's own installer (974 MB, from KiCad's GitHub release) is downloaded, checked against its SHA-256 and run
with `/S /currentuser`: no windows and no administrator password, into `%LOCALAPPDATA%\Programs\KiCad`. It brings the
libraries and the 3D models. It asks for 10 GB free first. Its desktop shortcut is removed again. The download can be
stopped; the installer itself is left to finish.

**Linux:**

* The `.deb` depends on `flatpak` (`electron-builder.yml`), so apt installs Flatpak with Tariro Studio.
* A few seconds after the installed app opens, if no usable engine is found, it installs from Flathub
  for the current user (no password): `app/org.kicad.KiCad/<arch>/stable` and the Symbols, Footprints
  and Templates library extensions (about 1.5 GB to download on a clean computer: KiCad 602 MB, its
  GNOME runtime 879 MB, the libraries 38 MB; about 4 GB installed). The PCB Designer's start page shows
  the progress, with Stop and Try again. Stopping remembers it (`engine-setup.json` in the user data)
  and the setup no longer starts by itself; the button still works.
* The 3D part models (3.2 GB more) are offered as a button on the start page once the engine is there.
* An AppImage on a computer without Flatpak offers "Install Flatpak and the engine" (`pkexec apt-get
  install -y flatpak`, the system's own password prompt) on apt-based systems; elsewhere it says to
  install Flatpak from the software centre.
* `TARIRO_ENGINE_FLATPAKREPO` points the setup at another `.flatpakrepo` (Omorfo's own mirror, when
  there is one). In development and tests nothing starts by itself unless `TARIRO_ENGINE_AUTOSETUP=1`.
* macOS: not yet; the start page still links to kicad.org.

Install by hand (other systems): macOS from kicad.org; Ubuntu `sudo apt install kicad` (KiCad
PPA) or `flatpak install flathub org.kicad.KiCad`.

## Security

* The renderer never names a path or a command. Projects are ids: a folder relative to
  `Documents/Tariro PCB` (checked not to escape it, at most one folder level) or `ext:<n>` for a
  project the user picked in a file dialog. Every kicad-cli argument list is built in main from a
  fixed set of operations; processes run without a shell, with time limits, and are killed with
  their children on timeout.
* Imports are checked before copying: exactly one `.kicad_pro` (valid JSON), KiCad file headers,
  at most 3000 files / 400 MB, symbolic links skipped.
* KiCad's SVG drawings are shown as `<img>` data URLs, where scripts cannot run.
* "Move to trash" uses the operating system's trash; projects opened elsewhere are only removed
  from the list, never deleted.

## Generated designs

`generateKicadProject` writes KiCad 8-format files (opened by KiCad 8, 9 and 10). Symbols and
footprints are copied from KiCad's libraries when found (derived symbols flattened), otherwise
generated into the project's own `tariro.kicad_sym` / `tariro.pretty` with `sym-lib-table` and
`fp-lib-table` entries, so the project stays editable anywhere. Each pin gets a wire stub and a
net label (power nets: KiCad power symbols); unused pins get no-connect flags; nets with power
inputs but no driver get `PWR_FLAG`. The board has its outline, footprints packed inside it with
nets assigned and linked to their symbols (no "Update PCB" needed), M3 mounting holes and a GND
pour. **Tracks are not routed** by the generator: route in the PCB editor or with the autorouter
(Freerouting, above). DRC shows the remaining connections until then.

The assistant designs only from known reference circuits (ESP32-DevKitC, SSD1306 OLED, DS18B20
with 4.7k pull-up, BME280 module, LEDs with resistors, button, transistor-driven buzzer with
flyback diode, MOSFET load driver with gate resistor/pull-down/flyback diode, protected 5 V
input). It lists every connection, its assumptions and what it did not understand, and the UI
says plainly that a generated design must be checked with ERC, DRC and datasheets. It works
offline; it does not call a language model.

## Licences

* **KiCad** — GPL-3.0-or-later. Tariro Studio does not include, link or modify KiCad; it runs the
  user's installed KiCad as separate programs, which the GPL permits for any program.
  On Linux the app installs it from Flathub, which distributes it (with its source); Omorfo does not
  ship KiCad's files itself. Shipping KiCad inside Tariro's own installers, or from Omorfo's server, would
  make Omorfo a distributor: its GPL-3 licence text and a source offer would then have to go with it.
* **KiCad libraries** — CC-BY-SA 4.0 with an exception that designs (and the library elements
  copied into them) using the libraries may be used and licensed freely. Copying symbols and
  footprints into user projects is that intended use.
* **Freerouting** (autorouter) — GPL-3.0. Run as a separate program like KiCad; not linked. It is not
  committed (`scripts/fetch-freerouting.mjs` fetches the pinned 2.6.0 jar with its SHA-256) and not yet
  put in the installers: bundling it means shipping its licence text and a source offer with them.
  Without it the autorouter says how to install it.
* No new npm dependencies: three.js (MIT, already used) for 3D, fflate (MIT, already used) for zips.

* **Online**, Omorfo's server hands out the KiCad libraries themselves, so CC-BY-SA asks for credit where
  people can see it: the terms page of the website ("Our work belongs to us") gives it.

## Tests

* `packages/core/test/pcb-netlist.test.ts`, `pcb-quick-checks.test.ts`, `pcb-project-import.test.ts` and
  `packages/server/test/pcb.test.ts` — the PCB Designer online.
* `scripts/online-pcb-flow.mjs` — the same in a real browser against a running server: draw, make the board,
  route, check, export, two pages at once, History, offline, import, a phone.
* `packages/core/test/pcb-fab.test.ts` — zone filling, layers, Gerber and drill files, reading them back, the package.
* `scripts/online-pcb-make.mjs` — in a real browser: route, fill, the 3D window (floating and on its own), the 3D view,
  the package, each download, the Gerber viewer. `GL=1` uses the graphics card; add `phone` for a phone.
* `scripts/pcb-fab-compare.mjs` — our fills, Gerbers and drill files against KiCad's for a board file.

* `packages/core/test/pcb-layout.test.ts` — the board editor's engine: geometry, reading boards (pads in board
  coordinates, outline loops), turning and flipping parts (checked against KiCad's Python: 88 pads, 0.0 mm),
  adding and editing tracks, vias (blind), zones, drawings, stackups; connectivity and the ratsnest; shorts; the
  design rule check; the router (walkaround keeps the clearance, 45° postures, vias under a wall); the
  autorouter (every connection, no errors); meanders and arc corners; Update from schematic; arranging parts;
  and, when KiCad is installed, its demo boards (read and written back unchanged, and the same shorts and
  unrouted connections as KiCad's own connectivity).
* `packages/core/test/pcb-calc.test.ts` — the calculators against known values (1 A → 0.3 mm, 3 mm microstrip
  over 1.6 mm FR-4 ≈ 50 Ω, Cohn's stripline where K(k) = K(k′), colour codes, E-series).
* `packages/app/e2e/pcb.spec.ts` "board editor" — in Electron: open the LED template's board, route one
  connection by hand, autoroute the rest, fill the ground plane with the engine, live check clean, flip and
  undo, save, and the calculators.

* `packages/core/test/pcb.test.ts` — parser, catalogue, design resolution, generation (layout,
  nets, links, determinism), library flattening, netlist review, report parsing, assistant.
* `packages/core/test/pcb-schematic.test.ts` — the schematic model: reading generated projects,
  placing and numbering parts, wires and T-junctions, crossings that do not join, moves that keep
  connections, rotations and flips stored the way KiCad stores them, copy/paste, nets by label and
  power port, picking. Checked by hand against KiCad 10: 84 pins of R, LED and 2N3904 in every
  rotation and flip land where `kicad-cli` puts them; the 115 demo schematics shipped with KiCad
  read and write back unchanged; pin groupings match `kicad-cli`'s netlist on four demo designs.
* `packages/app/e2e/pcb.spec.ts` "schematic editor" — the editor in Electron: place parts, drag a wire out of a
  pin, power ports, a label, select/turn/undo/redo, edit a value, drag a part (wires and its ground
  port follow), save, read the saved file's nets, run ERC.
* `packages/core/test/pcb-manufacturing.test.ts` — board statistics, the readiness gate (never ready
  with a failed or missing check), design rules read/write/contradictions, capabilities and orders.
* `packages/app/test/freerouting.test.ts` — DSN wiring protection, reading the Python program's answer.
* `packages/app/test/pcb-projects.test.ts` — project ids and path safety, folders, import
  validation, external projects, snapshots/restore, zips; and, when KiCad is installed, the full
  loop on a generated assistant design: ERC with no errors, DRC with only unrouted connections and
  schematic parity, netlist review, SVG previews, fabrication package, glTF export.

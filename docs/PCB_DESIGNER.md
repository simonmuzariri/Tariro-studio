# Tariro PCB Designer

The PCB Designer (toolbar button **PCB**) adds electronics design to Tariro Studio with
[KiCad](https://www.kicad.org/) as the engine. Projects are ordinary KiCad projects
(`.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, plus libraries) that open unchanged in standalone KiCad.

## What it does

| Area | How | Where |
| --- | --- | --- |
| Project dashboard | New (5 templates), open in place, import (copy), folders, recent, move, trash | `main/services/pcb-projects.ts`, `PcbDesigner.tsx` (Explorer, Dashboard) |
| Schematic editor | Tariro's own editor in the Schematic tab, working directly on the project's `.kicad_sch`: parts (starter set and every KiCad symbol library), power ports, wires, buses, bus entries, junctions, no-connect flags, net/global/hierarchical labels, text, drawing lines; select, box select, move with wires following, rotate, flip, copy, cut, paste, duplicate, delete, undo/redo; properties (reference, value, footprint, unit, DNP, fields), annotation, live connectivity (nets, unconnected pins), ERC with markers on the sheet, sub-sheets. KiCad's own Schematic Editor (eeschema) stays one click away ("Full editor") for the symbol editor and hierarchy tools; the in-app editor goes read-only while it is open | `core/pcb/schematic.ts`, `pcb/SchematicEditor.tsx`; `pcb:schematic-read/write`, `pcb:lib-symbol`, `pcb:starter-part` |
| PCB layout editor | KiCad's own PCB Editor (pcbnew); top/bottom previews from `kicad-cli pcb export svg` | Board tab |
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

**Browser and Android builds.** KiCad cannot run there. `webBridge.ts` reports that, and the
PCB Designer still offers the AI Assistant, whose designs download as a KiCad project zip
(generated in the page by `core`). A hosted KiCad service (a server running `kicad-cli` in a
container behind Tariro Online) would be the route to checks and exports on those platforms; it
is not built.

## Finding KiCad

`findKicad()` (in `kicad.ts`) tries, in order: `TARIRO_KICAD_CLI`; on Windows
`%ProgramFiles%\KiCad\<version>\bin\kicad-cli.exe` (newest first); on macOS
`/Applications/KiCad/KiCad.app`; `kicad-cli` on `PATH`; on Linux the Flathub app
`org.kicad.KiCad` (`flatpak run --command=kicad-cli`). Libraries come from `KICAD<n>_*_DIR`,
the Flathub library extensions (`org.kicad.KiCad.Library.Symbols/Footprints/Packages3D`) or the
install's `share/kicad`. "Look again" on the dashboard repeats the search.

**Requirement:** KiCad 8 or later (KiCad 9+ for ray-traced pictures and refilled pours in
exports; with KiCad 8, press B in the PCB editor and save before exporting). Tested with KiCad 10.

Install: Windows/macOS from kicad.org; Ubuntu `sudo apt install kicad` (KiCad PPA) or
`flatpak install flathub org.kicad.KiCad`.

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
* **KiCad libraries** — CC-BY-SA 4.0 with an exception that designs (and the library elements
  copied into them) using the libraries may be used and licensed freely. Copying symbols and
  footprints into user projects is that intended use.
* **Freerouting** (autorouter) — GPL-3.0. Run as a separate program like KiCad; not linked. It is not
  committed (`scripts/fetch-freerouting.mjs` fetches the pinned 2.6.0 jar with its SHA-256) and not yet
  put in the installers: bundling it means shipping its licence text and a source offer with them.
  Without it the autorouter says how to install it.
* No new npm dependencies: three.js (MIT, already used) for 3D, fflate (MIT, already used) for zips.

## Tests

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

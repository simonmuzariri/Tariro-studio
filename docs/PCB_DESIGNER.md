# Tariro PCB Designer

The PCB Designer (toolbar button **PCB**) adds electronics design to Tariro Studio with
[KiCad](https://www.kicad.org/) as the engine. Projects are ordinary KiCad projects
(`.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, plus libraries) that open unchanged in standalone KiCad.

## What it does

| Area | How | Where |
| --- | --- | --- |
| Project dashboard | New (5 templates), open in place, import (copy), folders, recent, move, trash | `main/services/pcb-projects.ts`, `PcbDesigner.tsx` (Explorer, Dashboard) |
| Schematic editor | KiCad's own Schematic Editor (eeschema), started and tracked by the app; live SVG preview drawn by `kicad-cli sch export svg`; component list and properties from the real netlist | `kicad.ts` `openEditor`, Schematic tab |
| PCB layout editor | KiCad's own PCB Editor (pcbnew); top/bottom previews from `kicad-cli pcb export svg` | Board tab |
| Component library | Searchable KiCad symbol and footprint libraries (all of them), with KiCad-drawn previews (`kicad-cli sym/fp export svg`); the assistant's 19-part starter catalogue | `LibraryIndex`, Components tab |
| 3D viewer | `kicad-cli pcb export glb` (with the parts' 3D models) shown with three.js and orbit controls; KiCad 9+ ray-traced pictures (`pcb render`) | `Board3D.tsx`, 3D tab |
| Checks | KiCad ERC and DRC (JSON reports, each violation type explained in plain words), plus the assistant's design review of the netlist | `core/pcb/checks.ts`, Checks tab |
| Manufacturing | Gerbers (with copper pours refilled first), Excellon drill + map, zipped Gerber package, BOM CSV, pick-and-place CSV, schematic PDF, SVG, STEP, whole-project zip | `exportFiles`, Export tab |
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
pour. **Tracks are not routed**: KiCad has no autorouter; route in the PCB editor (or with the
external Freerouting tool). DRC shows the remaining connections until then.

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
* No new npm dependencies: three.js (MIT, already used) for 3D, fflate (MIT, already used) for zips.

## Tests

* `packages/core/test/pcb.test.ts` — parser, catalogue, design resolution, generation (layout,
  nets, links, determinism), library flattening, netlist review, report parsing, assistant.
* `packages/app/test/pcb-projects.test.ts` — project ids and path safety, folders, import
  validation, external projects, snapshots/restore, zips; and, when KiCad is installed, the full
  loop on a generated assistant design: ERC with no errors, DRC with only unrouted connections and
  schematic parity, netlist review, SVG previews, fabrication package, glTF export.

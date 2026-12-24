# PCB Design Studio: audit and gap analysis (Phase 1)

20 December 2026. An audit of the PCB Designer (`docs/PCB_DESIGNER.md`, section 15 of
`docs/SESSION_REFERENCE.md`) measured against the "Professional PCB Design Studio" directive.
Internal document: it names KiCad.

## 1. How the PCB Designer works today

- **Engine:** KiCad 10.0.9 (Flathub) runs as separate programs. `kicad-cli` handles all the
  automatic work, and KiCad's own Schematic Editor and PCB Editor windows handle interactive
  editing. The app watches the project folder: when you save in an editor, the previews refresh
  and a snapshot is taken.
- **Shell (Tariro):** `PcbDesigner.tsx` (1479 lines) has the project explorer, the Start page,
  the Schematic and PCB tabs (SVG previews drawn by KiCad, components and nets taken from the real
  netlist), 3D (glTF from KiCad, three.js), Checks (ERC, DRC, design review), Export, the
  Assistant and History.
- **Main process:** `kicad.ts` finds the engine, runs fixed CLI operations with no shell and
  with time limits, and launches the editors. `pcb-projects.ts` handles project ids, imports,
  snapshots, previews, checks and exports.
- **Core:** an S-expression parser and writer, a project generator (schematic and board with
  footprints, outline, holes and a GND pour), report parsing, and the offline Assistant.
- **Data:** all connectivity is in KiCad's native structured files (`.kicad_sch` symbols, pins,
  wires, labels; `.kicad_pcb` footprints, pads, nets, tracks, vias, zones). Nothing important is
  stored as drawn lines in Tariro. The projects open unchanged in standalone KiCad.

## 2. Directive sections 1 to 7 are covered by the editors the app already opens

KiCad's Schematic Editor and PCB Editor are full professional tools, and the app already opens
them on the project. Measured against the directive, these are present and working through those
editors:

| Directive section | In KiCad's editors (opened from Tariro) |
|---|---|
| 1 Schematic | Wires, junctions, buses and bus entries, net, global and hierarchical labels, power symbols, no-connects, grid snapping, rotate and mirror, multi-select, copy, paste, undo and redo, selection filter, the symbol library browser, symbol editor, pin types, annotation, hierarchical sheets, title blocks, PDF and SVG output, BOM, netlist, ERC with jump-to-marker |
| 2 PCB layout | Outline and cutouts on Edge.Cuts, mounting holes, zones, keepouts, every technical and user layer, footprint placement, alignment and distribution, the footprint editor, Update PCB from Schematic (keeps existing routing), ratsnest, net highlighting |
| 3 Routing | Interactive router with shove and walk-around, 45° and free-angle modes, track width and via presets, blind, buried and micro vias, differential pairs, length tuning and serpentines, net classes, via stitching, zone fill and thermal reliefs |
| 4 DRC | Every check listed in the directive, a custom rules editor, live DRC while routing, markers you can navigate |
| 5 Layers and stackup | 1 to 32 copper layers, Board Setup's stackup editor (copper and dielectric thickness, material, εr) |
| 6 Libraries | Symbol, footprint and 3D libraries, custom libraries, import and export, KiCad's native formats |
| 7 3D | KiCad's 3D viewer, plus Tariro's own glTF viewer and ray-traced renders, STEP export |

Rebuilding these editors inside Electron would take years of work and give an inferior copy,
which the directive's own rules 3 to 5 rule out. Tariro's job is to make them easy to reach and to
add what KiCad does not have.

## 3. Gaps: what is actually missing or weak

Ordered by importance.

| # | Gap | State today | Plan |
|---|---|---|---|
| G1 | **Autorouter** | None. KiCad has no autorouter, and the generated boards ship unrouted. | Freerouting (GPL-3, Java), run as a separate program like KiCad. The board is exported to Specctra DSN with KiCad's own Python (`pcbnew.ExportSpecctraDSN`, checked: present in the Flatpak), routed, then the SES file is imported back (`ImportSpecctraSES`) into a **copy** of the board. The copy is checked with DRC, and the user chooses whether to apply it. Selected nets go through Freerouting's net options. Needs the Freerouting jar (download, user's yes). Java 21 and 25 are both on this PC. |
| G2 | **Manufacturing wizard and readiness gate** | The fabrication export runs DRC but still says "files written" when there are errors. No outline, drill or layer checks, no IPC-356, no readiness report. | A step-by-step wizard: outline closed, DRC errors, unrouted connections, schematic parity, layer count, drill sizes against the manufacturing rules, files generated, ZIP, and a report. It says "ready" only when every required check passes. |
| G3 | **Design rules from the app** | Rules can only be set in KiCad's Board Setup. | A Rules panel that reads and writes `.kicad_pro` `board.design_settings.rules` and net classes (minimum track, clearance, via, hole, edge clearance), with a "manufacturing profile" button that applies Omorfo's capabilities. |
| G4 | **Board facts** (size, layers, holes, smallest track) | Not shown. | `kicad-cli pcb export stats --format json` plus layer parsing. This feeds the order form, so customers never type dimensions by hand. |
| G5 | **Check navigation** | The violation list shows coordinates as text only. | Markers on the board and schematic previews at each violation's position, and a click that zooms to it. Opening the editor shows KiCad's own markers. |
| G6 | **Order PCB Manufacturing** (directive section 9) | Nothing exists. | Server: orders with attached fabrication ZIPs, a state machine, staff quotations, payment, manufacturing and shipping status, tracking, notes and messages. Staff-editable capability list (layers, thickness, copper, colours, finishes, delivery), empty until Omorfo fills it, so nothing is invented. App: an order screen fed from the wizard; My orders; staff dashboard. No online payment (no provider set up): payment status is set by staff. |
| G7 | **Request Professional PCB Design** (directive section 10) | Nothing exists. | Server: requests with uploads, engineer assignment, information requests, quotation, progress, revision uploads, messages, delivery. App: request form, My requests, staff dashboard. |
| G8 | Import from other EDA tools | KiCad projects only. | `kicad-cli pcb import` (KiCad 10: Altium, Eagle, CADSTAR, P-CAD, EasyEDA and others). Later. |
| G9 | IPC-D-356, ODB++, IPC-2581 exports | Missing. | `kicad-cli pcb export ipcd356 / odb / ipc2581`. Small. |
| G10 | Browser and Android | Assistant only. | A hosted engine (server-side `kicad-cli`). Out of scope for now. |

## 4. Honest limits

- The interactive editing windows are KiCad's own, so their title bars name KiCad. Tariro cannot
  embed or rebrand a native wxWidgets window.
- The KiCad IPC API (KiCad 9 and later, PCB editor only) is still unused. File watching gives the
  same loop.
- Online payment, shipping integrations and Omorfo's real manufacturing capabilities and prices
  have to come from Omorfo. The system holds them as data that staff edit, and ships with none.
- Orders and design requests collect names, addresses and money, so only adult accounts (18 and
  over) can use them. Children use classes and the forum as before.

## 5. Progress (20 December 2026)

| Gap | State |
|---|---|
| G1 Autorouter | **Done.** PCB layout tab → **Autoroute** opens a panel beside the board drawing: every net or chosen nets (search, pad count, pour and "has tracks" tags), keep my tracks, leave pour nets to the pour, passes, tidy-up. Live progress, then a result (nets, tracks, vias, length, unrouted before → after, DRC errors) with **Apply to the board** (refused while the PCB editor is open; snapshot first) or **Discard**. Tested by hand: 8 nets in about 7 s, 0 unrouted, 0 DRC errors. |
| G2 Manufacturing wizard | **Done.** Export tab, top: **Check and make the package**. Live steps, a Ready / Not ready banner, every check with its detail and a button to the place to fix it (Checks, the autorouter, Rules), the package's files. The older single-file exports stay below. |
| G3 Design rules | **Done.** New **Rules** tab: minimums and the Default net class in mm, contradictions shown as you type, save refused while the PCB editor is open. |
| G4 Board facts | **Done.** Rules tab, "The board": size, thickness, layers, thinnest track, closest tracks, smallest hole, holes, pads, vias, parts, track segments. |
| 3D quality | **Done.** See `docs/evidence/pcb-designer/3d-before.png` and `3d-after*.png`. |
| Schematic editing in the app (21 December 2026) | **Done.** The Schematic tab is now an editor with the schematic tools (parts, power ports, wires, buses, bus entries, junctions, no-connects, labels, text, lines; move, rotate, flip, copy, paste, delete, undo; properties, annotation). It edits the `.kicad_sch` directly; KiCad's editor stays available as "Full editor". |
| G5 Check navigation | **Schematic: done** (ERC markers on the editor's sheet; clicking a finding selects the item and zooms to it). Board drawing markers not done. |
| G8 other EDA imports | **Done** for boards (Start page → Board from another tool: Altium, Eagle, PADS, CADSTAR, P-CAD, Fabmaster). Schematics from other tools are not imported (no CLI for it). |
| G9 exports | **Done.** IPC-D-356 in the wizard's package; ODB++ and IPC-2581 in the Export tab. |
| G6 Orders, G7 Design service | Not started. |

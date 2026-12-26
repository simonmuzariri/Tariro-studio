# PCB Designer: feature status against the EDA toolkit requirements

21 December 2026. Each item of the "Complete PCB design and electronics engineering toolkit"
requirements, marked as it stands in Tariro Studio's PCB Designer. Internal document: it names KiCad.

**Legend**

- **Built**: works inside Tariro Studio's own screens, with Tariro's own code doing the work.
- **Built (engine)**: works from Tariro Studio's own screens, and the PCB engine (KiCad 10, run as a
  separate program with no window) does the computing: ERC, the full DRC, zone filling,
  manufacturing files, the 3D model.
- **Partial**: some of it works; what is missing is said.
- **Full editor only**: not in Tariro's screens, only in the full KiCad editor the app can open.
  Per the agreed rule, these do not count as done.
- **Planned**: not built.

## How it is put together

| Part | Where | Tests |
|---|---|---|
| Board model: reads and edits `.kicad_pcb` directly, keeping everything it does not understand | `core/src/pcb/layout/board.ts` | `core/test/pcb-layout.test.ts` |
| Geometry: shapes, exact distances, grid index, indexed zone polygons | `core/src/pcb/layout/geometry.ts` | same |
| Connectivity: copper contacts, islands, shorts, ratsnest (minimum spanning tree) | `core/src/pcb/layout/connectivity.ts` | same, plus KiCad's demo boards |
| Design rule check on the real geometry | `core/src/pcb/layout/drc.ts` | same |
| Router: A* walkaround, 45° tidying, arcs, vias, autorouter, meanders | `core/src/pcb/layout/router.ts` | same |
| Schematic to board sync, part arrangement | `core/src/pcb/layout/sync.ts` | same |
| Engineering calculators | `core/src/pcb/calc.ts` | `core/test/pcb-calc.test.ts` |
| Board editor screen | `app/src/renderer/src/pcb/BoardEditor.tsx`, `boardDraw.ts`, `board.css` | `app/e2e/pcb.spec.ts` "board editor" |
| Calculators screen | `app/src/renderer/src/pcb/Calculators.tsx` | |
| Schematic editor (earlier work) | `core/src/pcb/schematic.ts`, `pcb/SchematicEditor.tsx` | `core/test/pcb-schematic.test.ts` |

**Checked against KiCad itself (21 December 2026):**

- Connectivity agrees with KiCad 10's on seven of its demo boards (ecc83, pic_programmer, video,
  One-Air-Max, RoyalBlue54L-Feather, CM5_MINIMA, tinytapeout): no shorts, and the same unrouted
  count, 0 on six and 1 on tinytapeout, which KiCad's own Python reports too. Getting there needed
  chamfered pads, custom pad primitives, pads with unused layers removed, copper drawings that carry
  a net, touching zone fills of one net and the "unconnected-(…)" placeholder nets.
- A board edited by this code was loaded by KiCad's Python. The edits were flips about a part and
  about another point, turns of 90° and 45°, autorouted tracks, an arc track, a blind via, a zone, a
  keepout, every drawing kind, a group, a pasted copy, a lock and a four-layer stack. All 88 pads were
  where this model put them (0.0 mm difference), with the same side and angle.
- 115 KiCad demo schematics and all the demo boards read and write back unchanged.
- On the demo boards the connectivity takes 3 to 250 ms and the whole check 3 to 200 ms, so it runs
  after every edit.

**The engine itself:** on Linux (Flatpak, from Flathub) and Windows (KiCad's installer) Tariro Studio installs it by
itself the first time it opens, and updates an older one, so nobody downloads KiCad separately. macOS: not yet.

**Online (25 December 2026):** everything marked **Built** also works in the web app, on projects kept in the
person's account. Of what is **Built (engine)**, these are made in the page too: zone filling, Gerber and drill files,
the manufacturing package, the 3D view, layer SVGs, quick ERC and DRC, the BOM and positions. See "The PCB Designer online" in
`docs/PCB_DESIGNER.md`.

## 1. The workflow

| Step | Status |
|---|---|
| Schematic design | **Built** (schematic editor) |
| Symbol and footprint libraries | **Partial**: search and placement are built; library editors are full editor only |
| Connections and nets | **Built** |
| Circuit simulation | **Planned** (no SPICE yet; the workbench simulator is separate) |
| Schematic to PCB | **Built** ("Make the PCB" in the schematic, one press; "Update from schematic" on the board) |
| Layout and placement | **Built** |
| Manual and automatic routing | **Built** (walkaround and autorouter); push-and-shove is full editor only |
| Copper zones | **Built**; the pour is filled by the engine |
| ERC and DRC | **Built** (live DRC); **Built (engine)** (ERC, full DRC) |
| 2D and 3D | **Built** (2D); **Built (engine)** (3D model) |
| BOM | **Built (engine)** |
| Manufacturing files | **Built (engine)** |
| Fabrication and assembly preparation | **Partial** (readiness wizard, positions; no assembly drawings) |

## 2. Schematic

| Item | Status |
|---|---|
| Select, move, drag, rotate, mirror, delete, copy, paste, undo, redo, zoom, pan | **Built** |
| Drag a part from the Parts panel onto the sheet or the board | **Built** |
| Realistic parts: pictures in the lists, and a Real view of the board | **Built** (schematics keep standard symbols) |
| Wires, junctions, buses, bus entries, no-connects, net, global and hierarchical labels, power and ground | **Built** |
| Text, lines | **Built** |
| Rectangles and circles | **Partial**: shown and moved; no tool to draw them |
| Align, distribute, group in the schematic | **Planned** |
| Multi-select | **Built** |
| Parts of every listed kind | **Built** through the component libraries (search all symbols) and the starter set |
| Reference, value, footprint, datasheet, description, MPN and other fields | **Built** (fields are edited generally; MPN is a field) |
| Simulation model | **Partial**: only as a field; nothing simulates it |
| ERC, pin types, unconnected pins, power checks | **Built (engine)**, with markers on the sheet |
| Annotation, duplicate references | **Built** |
| Netlist | **Built (engine)** |
| Multi-sheet and hierarchy | **Partial**: sub-sheets open and edit; new sheets are drawn in the full editor |
| Reusable circuit blocks | **Planned** |
| Footprint association | **Built** (footprint field with a search of every footprint library) |
| Cross-probing with the board | **Built**: parts selected on the board are selected in the schematic and the other way round |
| Schematic to PCB sync | **Built**: on request ("Update from schematic"), not automatic |
| PDF, SVG, netlist, BOM, project files | **Built (engine)**; PNG **Planned** |

## 3. Libraries

| Item | Status |
|---|---|
| Symbol, footprint and component search | **Built** |
| Symbol editor, footprint editor, device editor, 3D model assignment, pin mapping | **Full editor only** (planned in-app) |
| Custom libraries | **Partial**: the project keeps its own `tariro` library for generated parts |
| Import and export of libraries, validation | **Planned** |
| Standard packages (DIP, SOIC, QFP, QFN, BGA, SOT, TO-220, 0402–1206, through-hole) | **Built** through KiCad's footprint libraries |

## 4. PCB editor

| Item | Status |
|---|---|
| Select, move, rotate, flip, delete, copy, paste, duplicate, undo, redo, zoom, pan | **Built** |
| Drag a part with its tracks following | **Built** (track ends on its pads stretch) |
| Grid (0.05 to 2.54 mm), snapping, coordinates, board origin (O) | **Built** |
| Measure distance and angle | **Built** |
| Align, distribute, group (Ctrl+G), lock (L) | **Built** |
| Properties of parts, tracks, vias, zones, drawings | **Built** |
| Tracks, vias, mounting holes | **Built** |
| Single pads on their own, slots | **Planned** |
| Outline: rectangle, polygon, circle; cutouts by drawing inside | **Built**; editing an outline's corners is **Planned** |
| Lines, arcs, circles, rectangles, polygons, text, dimensions on any layer | **Built** |
| Copper drawings (they conduct, as in KiCad) | **Built** |
| Keepout areas | **Built** |
| Place footprints from the libraries | **Built** |
| Arrange parts inside the outline | **Built** (packs them in rows, around locked parts) |
| Collision (courtyard overlap) | **Built** (live check) |
| Placement suggestions | **Planned** |
| Layers: visibility, colours, active layer, presets | **Built** |
| Copper layers 2 to 8, copper and dielectric thickness, εr, mask and silk colour | **Built** (Board panel) |
| Lock layers, new user layers | **Planned** |

## 5. Routing

| Item | Status |
|---|---|
| Single and multi-segment tracks, 45° and 90° postures, free angle | **Built** |
| Arc (rounded) corners | **Built** (fillets checked against obstacles) |
| Width per track, editing, deleting, net highlight, ratsnest, "every connection routed" | **Built** |
| Walkaround with obstacle avoidance and clearance | **Built**: A* over an 8-direction grid, sized so every move keeps the clearance, then corners tidied with exact geometry |
| Highlight-collisions mode | **Built** |
| Push-and-shove | **Full editor only** |
| Width from the net class | **Partial**: the Default class only |
| Vias while routing (V) | **Built** |
| Differential pair routing, multi-track and bus routing | **Full editor only** |
| Length tuning (meander) | **Built** for a straight track; length and skew checks in the engine; no UI to set length groups yet |
| Controlled impedance routing | **Partial**: the impedance calculator gives widths; the router does not take a target |
| Blind and buried vias | **Built** (span per via) |
| Micro vias, tenting, via stitching, via arrays | **Planned** |
| Autorouter | **Built**, in-app: shortest connections first, both layers with vias, keeps clearances by construction, reports what it could not route, one undo step; nets with a zone are left to the zone. Freerouting stays available as the engine autorouter |

## 6. Zones

| Item | Status |
|---|---|
| Zones on any net and layer, ground and power planes | **Built** |
| Pour and refill | **Built (engine)**: the engine's zone filler on the current board |
| Thermal relief, solid, clearance, priority, minimum width | **Built** |
| Island removal setting | **Partial**: kept from the file, not offered in the panel |
| Ground-plane continuity | **Built**: isolated pieces of a zone are reported |
| Via stitching | **Planned** |

## 7. Checks

The live check (Checks panel, markers on the board, click to go there) finds: track width,
clearance between any copper of different nets, shorts, copper to edge, outline not closed, copper
outside the board, unrouted connections, dangling tracks and vias, hole size, annular ring, hole to
hole, courtyard overlap, missing courtyards, silkscreen on pads, unfilled zones, isolated copper,
length-group and differential-pair skew (engine side; no UI yet). Severity per check is supported
by the engine (no UI yet). The full engine DRC (Checks tab) adds solder-mask bridges, custom rules
and net classes by pattern.

Rules are set in the Rules tab (minimums and the Default net class). Net-specific, component-specific
and impedance rules are **Planned**.

## 8. Simulation and calculators

| Item | Status |
|---|---|
| SPICE (operating point, transient, AC, DC sweep, parameter sweep), waveform viewer, model editor | **Planned** |
| Track width and current (IPC-2221), temperature rise, copper resistance, voltage drop | **Built** |
| IPC-2152 | **Planned**: not reproduced; the screen says IPC-2221 is conservative for inner layers |
| Via current and resistance | **Built** |
| Microstrip (Hammerstad–Jensen with thickness, IPC-2141A), stripline (Cohn, IPC-2141A), differential | **Built**, with width, height and gap solvers |
| Conductor spacing (IPC-2221B table 6-1) | **Built** |
| Resistor colour code both ways, E6–E96 values, LED resistor, divider, RC and LC, units | **Built** |

Every calculator shows its method, its assumptions and warnings for out-of-range inputs.

## 9. 3D

| Item | Status |
|---|---|
| Board, parts' models, thickness, copper, mask, silkscreen, holes, top, bottom and angled views, rotate, zoom | **Built (engine)** model, drawn by Tariro (three.js) |
| Updates after layout changes | **Built**: when the board is saved (leaving the layout tab saves) |
| STEP | **Built (engine)** |
| STL, collision checking in 3D, model assignment | **Planned** |

## 10–12. Manufacturing, BOM, assembly

| Item | Status |
|---|---|
| Gerber RS-274X with X2 attributes, Excellon drill and map, IPC-D-356, ODB++, IPC-2581, SVG, PDF, STEP, positions | **Built (engine)** |
| DXF | **Planned** |
| Readiness wizard: never "ready" unless every required check passes | **Built** |
| Board size, layers, smallest track and hole | **Built (engine)** |
| Gerber and drill viewer | **Built**: Export, for the package or any files |
| BOM: generation, grouping, quantities, CSV | **Built (engine)** |
| Supplier part numbers, prices, stock | **Planned**: needs a real supplier connection; nothing is invented |
| Editable BOM, substitutions, duplicate detection | **Planned** |
| Pick-and-place, top and bottom, rotation | **Built (engine)** |
| Paste layers | **Built (engine)** in the Gerbers |
| Assembly drawings, polarity and reference inspection | **Planned** |

## 13. Panelization

**Planned** (none of it is built).

## 14. Projects

| Item | Status |
|---|---|
| New projects, 5 templates, folders, open, import | **Built** |
| Undo, snapshots of every save (history), restore | **Built** |
| Autosave | **Built** online (3 s after a change); **Partial** on the desktop: the editors save when you leave their tab |
| KiCad projects | **Built** (native) |
| Boards from Altium, Eagle, PADS, CADSTAR, P-CAD, Fabmaster | **Built (engine)**; their schematics **Planned** |
| Project-wide search, design comparison | **Planned** |

## 15. Interface

Built: project manager, schematic editor, board editor, 3D view, checks, export wizard,
calculators; left tool palette, top command bar, right panel with Properties, Layers, Nets, Checks
and Board tabs; layer selector, status bar, keyboard shortcuts, configurable grid, the app's light and
dark themes (the board canvas stays dark), messages for every failure.

Planned: context menus, dockable panels, customizable toolbars, a simulation workspace.

## 18. The acceptance test

| Step | Status |
|---|---|
| 1. New project | Built |
| 2–3. Schematic with microcontroller, resistors, capacitors, LEDs, connectors, regulator; wires | Built |
| 4. Footprints for every part | Built |
| 5. ERC | Built (engine) |
| 6. Schematic to PCB | Built (Update from schematic) |
| 7. Board outline | Built |
| 8. Place parts | Built |
| 9. Multilayer stack | Built |
| 10. Route everything | Built (by hand and autorouter) |
| 11. Ground plane | Built (zone; engine fill) |
| 12. DRC | Built (live) and Built (engine) |
| 13. 3D | Built (engine) |
| 14. BOM | Built (engine) |
| 15. Gerber and drill | Built (engine) |
| 16. Look at them in a Gerber viewer | **Built** |
| 17. Pick-and-place and assembly documents | Partial (positions yes, assembly drawings no) |

Not yet done: one Electron test that runs all seventeen steps in a row. Today's tests cover steps
1–6 and 13–15 (earlier tests) and 7–12 (the board editor test).

## Next, in order

0. Optional: the engine on Omorfo's server, for STEP, ODB++, IPC-2581 and its full checks online. The rest no longer needs it.
1. A first real order made from the online Gerber files, to prove them with a manufacturer.
2. SPICE simulation: the netlist exists; ngspice (BSD) as a separate program, like the engine.
3. Differential pairs and push-and-shove in the in-app router.
4. Footprint and symbol editors in the app.
5. Panelization, assembly drawings, supplier data (from a real supplier connection only).

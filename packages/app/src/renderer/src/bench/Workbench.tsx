import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Box,
  Cable,
  CircleDot,
  Gauge,
  Lightbulb,
  TrafficLight,
  CharDisplay,
  Sprout,
  Droplet,
  Swatches,
  MousePointer2,
  Play,
  RotateCw,
  Square,
  SquareDot,
  ToggleLeft,
  Trash2,
  TriangleAlert,
  Volume2,
  Wand2,
  type IconType,
  Cog,
  Bot,
  RotateCcw,
  CircuitBoard,
  Palette,
  Sun,
  ScanEye,
  Radar,
  Activity,
  Zap,
  PanelLeftOpen,
  Undo2,
  Redo2,
  X,
  Minus,
  Check,
  ZoomIn,
  ZoomOut,
  LocateFixed,
  Maximize,
  Minimize,
  Component,
  Ruler,
  StickyNote,
  Shield,
  ShieldOff,
  ShoppingCart,
  Eye,
  Camera,
} from '../ui/icons';
import { BurntBanner, NotesPanel, RoomPanel, SchematicPanel, ShoppingDialog } from './BenchExtras';
import {
  type Obstacle,
  type Fixture,
  type ArmJointName,
  DEFAULT_ARM_JOINTS,
  PCA_ARM_JOINTS,
  ARM_PARTS,
  boardOnCar,
  CAR_PART_HOW,
  CAR_PART_NAMES,
  carFitted,
  carMissing,
  carMotorOn,
  carMotorSlots,
  carMotorsFor,
  carPartNeeds,
  carSideOf,
  carSteps,
  type CarPart,
  ARM_PART_NAMES,
  ARM_PART_NEEDS,
  ARM_PART_STEPS,
  JOINT_SERVO,
  armParts,
  canFitArmPart,
  canRemoveArmPart,
  FIXTURE_PIN_NAMES,
  customControl,
  customPartOf,
  fixturePinName,
  fixturePins,
  PART_CATEGORY_NAMES,
  BEHAVIOUR_NAMES,
  boardPartId,
  compareVersions,
  MAX_PROJECT_PARTS_CHARS,
  occupiedHoles,
  plugHoles,
  freePlugHoles,
  CAR_MOUNTS,
  partsSize,
  type CustomPart,
  type InstrumentSettings,
  fixtureConn,
  parseFixtureConn,
  leadPin,
  withLeadPin,
  parseChannelPlug,
  channelPlug,
  plugBoard,
  ARM_PLUG_LETTER,
  kitLeads,
  type LeadName,
  type ArmPart,
  OBSTACLE_SIZE,
  CHASSIS,
  ON_TABLE,
  boardSpan,
  breadboardFootprint,
  breadboardPlacement,
  freeBoardColumn,
  nearestBoardColumn,
  plugsIntoBreadboard,
  separateBoard,
  turnAboutMiddle,
  SAMPLE_COLOURS,
  nextTurn,
  type PartTurn,
  COLUMNS,
  columnsOf,
  parseHole,
  boardPinOrder,
  boardInUse,
  breadboardInUse,
  showsBoard,
  showsBreadboard,
  canonicalPin,
  isMotorTerminal,
  motorTerminalName,
  motorTerminals,
  canPlace,
  emptyLayout,
  firstFreeSpot,
  formatOhms,
  freeHoleInStrip,
  legHoles,
  PART_KINDS,
  pinLabel,
  ROWS,
  WIRE_COLOURS,
  type BoardDefinition,
  type CircuitLayout,
  type PlaceableKind,
  type PlacedPart,
} from '@tariro-studio/core';
import { buildFromProgram, type BenchSource } from '@tariro-studio/extensions';
import type { Simulation } from '../sim/useSimulation';
import type { ThemeName } from '../ui/theme';
import { BenchScene, BOARD_ID, BREADBOARD_ID, type BenchMode, type BenchQuality, type Probe, type ViewPreset, obstaclesOf } from './scene';
import { Instruments, type ProbeSlot } from './Instruments';
import { CarMotorFit, CarWheelFit } from './CarFit';
import { isPhoneLayout } from '../ui/phone';
import { GRIPPER_CLOSED_DEG, GRIPPER_OPEN_DEG } from './fixtureModels';
import PartCreator from '../parts/PartCreator';
import { listParts, onLibraryChange, type LibraryEntry } from '../parts/partLibrary';
import { builtinThumb, CATALOGUE, catalogueDef, catalogueThumb, type CatalogueEntry } from './catalogue';
import { PartsDrawer, type PartTile } from './PartsDrawer';
import { boardPicture } from '../hardware/BoardButton';
import { BEEP_HZ, benchSound, BUZZER_HZ } from './buzzerSound';
import { InstrumentControls } from './InstrumentControls';

interface Props {
  board: BoardDefinition;
  /** Boards the learner can put on the bench (choosing one changes the project's board). */
  boards: readonly BoardDefinition[];
  onBoard(id: string): void;
  /** The project's program (its blocks, or its typed code): what the circuit is built from. */
  source: BenchSource;
  /** Changes when another project is opened: the view then frames that project's circuit. */
  projectKey: number;
  theme: ThemeName;
  layout: CircuitLayout | undefined;
  onChange(layout: CircuitLayout): void;
  simulation: Simulation;
  /** Why the program cannot be run now (live mode is using the board). */
  blocked?: string | undefined;
  /** A part to put on the bench now (a board made in the PCB Designer); `onInserted` says it is done. */
  insert?: CustomPart | null | undefined;
  onInserted?: (() => void) | undefined;
}

/** The parts, in groups a learner scans: what lights and switches, what senses, what moves, the robot car. */
const PALETTE_GROUPS: Array<[string, Array<[PlaceableKind, IconType, string]>]> = [
  [
    'Basics',
    [
      ['led', Lightbulb, 'LED'],
      ['resistor', SquareDot, 'Resistor'],
      ['button', CircleDot, 'Push button'],
      ['switch', ToggleLeft, 'Slide switch'],
      ['potentiometer', RotateCw, 'Potentiometer'],
      ['buzzer', Volume2, 'Buzzer'],
      ['rgb-led', Palette, 'RGB LED'],
      ['traffic-light', TrafficLight, 'Traffic light'],
      ['lcd', CharDisplay, 'LCD 16×2 (I²C)'],
      ['battery', Zap, '9 V battery'],
    ],
  ],
  [
    'Sensors',
    [
      ['ldr', Sun, 'Light sensor'],
      ['ir-obstacle', ScanEye, 'IR obstacle sensor'],
      ['ultrasonic', Radar, 'Ultrasonic sensor'],
      ['speed-sensor', Activity, 'Slot speed sensor'],
      ['soil-moisture', Sprout, 'Soil moisture sensor'],
      ['colour-sensor', Swatches, 'Colour sensor'],
    ],
  ],
  [
    'Motion',
    [
      ['dc-motor', Cog, 'DC motor'],
      ['servo', Gauge, 'Servo'],
      ['water-pump', Droplet, 'Water pump'],
    ],
  ],
];
/** What a robot car can meet on the table. */
const OBSTACLE_KINDS: Array<[Obstacle['kind'], IconType, string]> = [
  ['wall', Minus, 'Wall'],
  ['box', Box, 'Box'],
  ['cone', CircleDot, 'Cone'],
  ['can', Square, 'Can'],
  ['barrier', SquareDot, 'Barrier'],
];
/** The catalogue's parts as they go on the bench now (a project made with an older one is offered this). */
const CATALOGUE_DEFS = CATALOGUE.map(catalogueDef);
/** Catalogue models that are also boards in the board list (shown once, as the board). */
const BOARD_MODELS = new Set(['nodemcu', 'esp32-devkit', 'esp32-s3-mini', 'xiao-c3', 'esp32-cam']);
/** The parts list's sections, in the order a learner scans them. */
const DRAWER_ORDER = ['Boards', 'Breadboards', 'Basics', 'Sensors', 'Displays', 'Motion', 'Switching', 'Robot cars', 'Power & tools', 'Kits'];
/** Catalogue parts that come in colours: one tile each, with a swatch per colour (key prefix → the tile's name). */
const FAMILIES: Array<{ prefix: string; name: string; colours: Record<string, [string, string]> }> = [
  {
    prefix: 'tactile-',
    name: 'Tactile button 12 mm',
    colours: { black: ['Black', '#1d1d1f'], blue: ['Blue', '#2f6fd6'], green: ['Green', '#2e9d4a'], red: ['Red', '#d93a32'], white: ['White', '#f4f4f2'], yellow: ['Yellow', '#e4a600'] },
  },
  {
    prefix: 'led-',
    name: 'LED 5 mm, more kinds',
    colours: {
      red: ['Red', '#d93a32'],
      green: ['Green', '#2e9d4a'],
      blue: ['Blue', '#2f6fd6'],
      yellow: ['Yellow', '#e4a600'],
      white: ['White', '#f4f4f2'],
      warm: ['Warm white', '#f6d9a6'],
      bicolour: ['Red and green', 'linear-gradient(90deg, #d93a32 50%, #2e9d4a 50%)'],
      ir: ['Infrared', '#3b3340'],
      uv: ['Ultraviolet', '#7a3fd0'],
    },
  },
];
/** The catalogue as tiles: one per part, the colour families folded into one tile each. */
function catalogueTiles(add: (e: CatalogueEntry) => void): PartTile[] {
  const out: PartTile[] = [];
  const families = new Map<string, PartTile>();
  // Parts the bench has built in (LEDs, the RGB LED, the LDR) are not listed twice.
  for (const e of CATALOGUE.filter((c) => !c.hidden)) {
    const fam = FAMILIES.find((f) => e.key.startsWith(f.prefix) && f.colours[e.key.slice(f.prefix.length)]);
    if (fam) {
      const [label, colour] = fam.colours[e.key.slice(fam.prefix.length)]!;
      let tile = families.get(fam.prefix);
      if (!tile) {
        tile = { key: fam.prefix.replace(/-$/, ''), name: fam.name, group: e.group, keywords: [...e.keywords], pic: catalogueThumb(e), tip: `${fam.name}: put it on the bench`, testId: '', disabled: false, onAdd: () => add(e), variants: [] };
        families.set(fam.prefix, tile);
        out.push(tile);
      }
      tile.keywords = [...new Set([...(tile.keywords ?? []), ...e.keywords])];
      tile.variants!.push({ key: e.key, label, colour, testId: `bench-add-cat-${e.key}`, onAdd: () => add(e) });
      continue;
    }
    out.push({ key: e.key, name: e.name, group: e.group, keywords: e.keywords, pic: catalogueThumb(e), tip: `${e.description || e.name}: put it on the bench`, testId: `bench-add-cat-${e.key}`, disabled: false, onAdd: () => add(e) });
  }
  // Each family in its own colour order, its picture the first colour's.
  for (const [prefix, tile] of families) {
    const order = Object.keys(FAMILIES.find((f) => f.prefix === prefix)!.colours);
    tile.variants!.sort((a, b) => order.indexOf(a.key.slice(prefix.length)) - order.indexOf(b.key.slice(prefix.length)));
    const first = CATALOGUE.find((e) => e.key === tile.variants![0]!.key);
    if (first) tile.pic = catalogueThumb(first);
    tile.onAdd = tile.variants![0]!.onAdd;
  }
  return out;
}
const OBSTACLE_NAMES = Object.fromEntries(OBSTACLE_KINDS.map(([k, , n]) => [k, n])) as Record<Obstacle['kind'], string>;
/** Kits that stand on the table beside the breadboard. */
const KITS: Array<[Fixture['kind'], IconType, string]> = [
  ['servo-arm', Bot, 'Servo arm'],
  ['pca9685', CircuitBoard, 'PCA9685 driver'],
  ['battery-pack', Zap, 'Battery pack (4 × AA)'],
  ['block', Box, 'Block to pick up'],
];
const KIT_TIPS: Record<Fixture['kind'], string> = {
  'servo-arm': 'Add the Servo Mini Arm already built (its servos not plugged in yet)',
  pca9685: 'Add a PCA9685 16-channel servo driver board, to wire to the board with the Wire tool',
  'battery-pack': 'Add a 4 × AA battery pack (6 V), to wire to the PCA9685’s V+ screw terminal',
  servo: 'Add a servo (MG90S): drag its plug onto a PCA9685, or wire its plug to the board',
  block: 'Add a 20 mm block: the servo arm can pick it up with its gripper and put it down',
  custom: 'A part you made in the Part Creator',
};
/** A servo arm with nothing plugged in yet, every joint at 90°. */
const UNPLUGGED: NonNullable<Fixture['joints']> = { base: { pin: '', angle: 90 }, shoulder: { pin: '', angle: 90 }, elbow: { pin: '', angle: 90 }, gripper: { pin: '', angle: 90 } };
const KIT_NAMES = { ...Object.fromEntries(KITS.map(([k, , n]) => [k, n])), servo: 'Servo' } as Record<Fixture['kind'], string>;
/** The arm's parts in the parts list: servos, and the printed pieces. */
const ARM_PART_ICONS: Record<ArmPart, IconType> = {
  'base-attach': Box,
  'base-servo': Gauge,
  'shoulder-servo': Gauge,
  base: CircleDot,
  'first-arm': SquareDot,
  'second-arm': SquareDot,
  'elbow-servo': Gauge,
  'gripper-servo': Gauge,
  gripper: Cog,
};
const JOINT_NAMES: Array<[ArmJointName, string]> = [
  ['base', 'Base'],
  ['shoulder', 'Shoulder'],
  ['elbow', 'Elbow'],
  ['gripper', 'Gripper'],
];
const JOINT_LABEL = { ...(Object.fromEntries(JOINT_NAMES) as Record<ArmJointName, string>), servo: 'The' } as Record<LeadName, string>;
/** "Base servo", or "Servo" for a servo on its own. */
const leadLabel = (lead: LeadName) => (lead === 'servo' ? 'Servo' : `${JOINT_LABEL[lead]} servo`);
/** The views the view buttons give. */
const VIEWS: Array<[ViewPreset, string, string]> = [
  ['front', 'Front', 'Look at it from the front'],
  ['top', 'Top', 'Look down from above'],
  ['side', 'Side', 'Look from the right-hand side'],
  ['angle', '3D', 'Look from above at an angle'],
];
const PALETTE_W = 272;
const PROPS_W = 240;
/** The column of view buttons beside it. */
const VIEW_W = 68;
const OHMS = [100, 220, 330, 470, 1000, 2200, 4700, 10_000, 47_000, 100_000];
const POT_OHMS = [1000, 10_000, 100_000];
const COLOURS = ['red', 'yellow', 'green', 'blue', 'white'] as const;
const WIRE_NAMES: Record<string, string> = { '#e53935': 'red', '#212121': 'black', '#1e88e5': 'blue', '#43a047': 'green', '#fdd835': 'yellow', '#fb8c00': 'orange', '#8e24aa': 'purple', '#f5f5f5': 'white' };

/**
 * Pins for the sensing robot car: the wheel encoders on the board's first two interrupt pins (they
 * count pulses in interrupts), the ultrasonic sensor's TRIG and ECHO on 12 and 13 (as the "drive until
 * an obstacle" block expects). Undefined when the board does not have them.
 */
export function carSensorPins(board: BoardDefinition): {
  encoders?: { left: string; right: string; slots: number };
  sonar?: { trig: string; echo: string };
} {
  const irq = board.pins.interruptPins ?? board.pins.digital;
  const out: ReturnType<typeof carSensorPins> = {};
  if (irq.length >= 2) out.encoders = { left: String(irq[0]), right: String(irq[1]), slots: 20 };
  if (board.pins.digital.includes(12) && board.pins.digital.includes(13)) out.sonar = { trig: '12', echo: '13' };
  return out;
}

/**
 * The colour a wire to a kit's pin usually has: black for GND, red for power (VCC, V+, a battery's +,
 * a servo's red), blue for SDA, yellow for SCL, orange for a servo's signal, white for OE. Undefined
 * when neither end is a kit's pin (the learner's chosen colour is used).
 */
export function kitWireColour(from: string, to: string): string | undefined {
  const kit = [from, to].map(parseFixtureConn).find((k) => k);
  if (!kit) return undefined;
  const pin = kit.pin;
  // An instrument's test leads: black from COM and −, red from V/Ω, A and +.
  if (pin === 'COM' || pin === 'NEG') return '#212121';
  if (pin === 'VOHM' || pin === 'POS') return '#e53935';
  if (pin === 'GND' || pin === 'TG' || pin === 'N' || pin === 'G' || /^[BHER]G$/.test(pin)) return '#212121';
  if (pin === 'VCC' || pin === 'VP' || pin === 'TV' || pin === 'P' || pin === 'V' || /^[BHER]V$/.test(pin)) return '#e53935';
  if (pin === 'SDA') return '#1e88e5';
  if (pin === 'SCL') return '#fdd835';
  if (pin === 'S' || /^[BHER]S$/.test(pin)) return '#fb8c00';
  if (pin === 'OE') return '#f5f5f5';
  return undefined;
}

let counter = 0;
/** The catalogue's TT gear motor and 65 mm wheel: they fit onto the robot car from their details. */
const CATALOGUE_TT_MOTOR = 'tariro-tt-motor';
const CATALOGUE_WHEEL = 'tariro-wheel-65';
/** Where the bench instruments stand: the multimeter left of the breadboard, the supply to its right. */
const BENCH_SPOTS: Record<string, { x: number; z: number }> = { 'tariro-multimeter': { x: -210, z: 10 }, 'tariro-bench-psu': { x: 260, z: -40 } };
const newId = (kind: string) => `${kind}-${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A readable name for a simulator node: "pin 13", "GND", "5V" or "nothing on the board". */
function nodeName(board: BoardDefinition, node: string | undefined, links = 0): string {
  if (!node) return 'not connected to anything';
  if (node.startsWith('net:')) return links > 1 ? 'joined to other parts, not straight to a board pin' : 'not connected to anything';
  if (node === 'GND' || node === '5V') return node;
  if (isMotorTerminal(node)) return motorTerminalName(node);
  return `pin ${pinLabel(board, node)}`;
}

/**
 * The 3D workbench: build a circuit on a breadboard next to the board, then run the blocks on it.
 * Parts are added from the palette at the first free place and dragged to move; wires are drawn
 * by clicking two connection points, or added from the properties panel with a pin picker.
 */
export default function Workbench({ board, boards, onBoard, source, projectKey, theme, layout: stored, onChange, simulation: sim, blocked, insert, onInserted }: Props) {
  const layout = useMemo(() => stored ?? emptyLayout(), [stored]);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<BenchScene | null>(null);
  /** The view's display quality (the scene picks Low by itself on software graphics). */
  const [quality, setQuality] = useState<BenchQuality>('high');
  const [failed, setFailed] = useState<string | null>(null);
  const [mode, setMode] = useState<BenchMode>({ kind: 'select' });
  const [wireColour, setWireColour] = useState<string>(WIRE_COLOURS[2]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [instrumentsOpen, setInstrumentsOpen] = useState(false);
  // Full screen: the bench fills the screen (the browser's full screen), or the whole window where
  // full screen is not allowed (a phone's web view). Esc, F or the button gives the room back.
  const benchRoot = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  // Tools from other benches: X-ray, the schematic beside the bench, measuring, notes, the room, parts to buy.
  const [xray, setXray] = useState(false);
  const [schematicOpen, setSchematicOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [measurePts, setMeasurePts] = useState<Array<{ x: number; y: number; z: number }>>([]);
  const [notePending, setNotePending] = useState<{ x: number; y: number; z: number } | null>(null);
  const toggleFullScreen = useCallback(() => {
    if (fullScreen || document.fullscreenElement) {
      setFullScreen(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      return;
    }
    setFullScreen(true);
    benchRoot.current?.requestFullscreen?.().catch(() => undefined);
  }, [fullScreen]);
  useEffect(() => {
    // Leaving the browser's full screen (its own Esc) leaves ours too.
    const left = () => {
      if (!document.fullscreenElement) setFullScreen(false);
    };
    document.addEventListener('fullscreenchange', left);
    return () => document.removeEventListener('fullscreenchange', left);
  }, []);
  const [probeSlot, setProbeSlot] = useState<ProbeSlot | null>(null);
  const probeHandler = useRef<((conn: string | undefined, partId: string | undefined) => void) | null>(null);
  /** An arm part clicked in 3D (set once the panel state below exists). */
  const armPartPicked = useRef<((part: ArmPart | undefined, armId: string) => void) | null>(null);
  /** A servo's plug pushed onto a channel in 3D (set once the layout helpers below exist). */
  const plugRef = useRef<(armId: string, joint: LeadName, pin: string) => void>(() => undefined);
  /** A servo's lead clicked in 3D (set once the panel state below exists). */
  const leadPicked = useRef<((kitId: string, lead: LeadName) => void) | null>(null);
  const showProbes = useCallback((probes: Probe[]) => scene.current?.setProbes(probes), []);
  const registerProbe = useCallback((fn: ((conn: string | undefined, partId: string | undefined) => void) | null) => {
    probeHandler.current = fn;
  }, []);
  const live = useRef({ layout, onChange, sim, board });
  const wireColourRef = useRef(wireColour);
  useEffect(() => {
    live.current = { layout, onChange, sim, board };
    wireColourRef.current = wireColour;
  });

  // Undo and redo: every change made on the bench is remembered (up to 100). A change from outside
  // (another project opened, the board changed in the toolbar) starts the history again.
  type History = { past: CircuitLayout[]; future: CircuitLayout[]; own: string };
  const [history, setHistory] = useState<History>({ past: [], future: [], own: '' });
  const historyRef = useRef(history);
  useEffect(() => {
    historyRef.current = history;
  });
  const remember = useCallback((h: History, next: CircuitLayout) => {
    historyRef.current = h;
    setHistory(h);
    live.current.onChange(next);
  }, []);
  const update = useCallback(
    (wanted: CircuitLayout, forBoard?: BoardDefinition) => {
      // The board never ends up on the breadboard: a turn, a bigger breadboard or a bigger board moves it aside, in the same step.
      const next = separateBoard(wanted, forBoard ?? live.current.board);
      if (next !== wanted) setNotice('The board would have sat on the breadboard, so it was moved aside.');
      const h = historyRef.current;
      const now = live.current.layout;
      const fresh = JSON.stringify(now) === h.own;
      remember({ past: [...(fresh ? h.past : []), now].slice(-100), future: [], own: JSON.stringify(next) }, next);
    },
    [remember],
  );
  const undo = useCallback(() => {
    const h = historyRef.current;
    const now = live.current.layout;
    const prev = h.past.at(-1);
    if (!prev || JSON.stringify(now) !== h.own) return;
    remember({ past: h.past.slice(0, -1), future: [...h.future, now], own: JSON.stringify(prev) }, prev);
  }, [remember]);
  const redo = useCallback(() => {
    const h = historyRef.current;
    const now = live.current.layout;
    const next = h.future.at(-1);
    if (!next || JSON.stringify(now) !== h.own) return;
    remember({ past: [...h.past, now], future: h.future.slice(0, -1), own: JSON.stringify(next) }, next);
  }, [remember]);

  // Create the scene once; it reports what the learner does through these callbacks.
  useEffect(() => {
    if (!host.current) return;
    try {
      scene.current = new BenchScene(
        host.current,
        live.current.board,
        {
          select: (id) => setSelected(id),
          place: (kind, row, col, rotation) => {
            const l = live.current.layout;
            const id = newId(kind);
            update({ ...l, parts: [...l.parts, { id, kind, row, col, rotation, ...(kind === 'led' ? { colour: 'red' as const } : {}), ...(kind === 'resistor' ? { ohms: 220 } : {}) }] });
            setSelected(id);
          },
          move: (id, row, col) => {
            const l = live.current.layout;
            update({ ...l, parts: l.parts.map((p) => (p.id === id ? { ...p, row, col } : p)) });
          },
          wire: (from, to) => {
            const l = live.current.layout;
            const id = newId('wire');
            // A wire to a kit's pin takes that pin's usual colour (GND black, power red, SDA blue, SCL yellow, servo signal orange).
            update({ ...l, wires: [...l.wires, { id, from, to, colour: kitWireColour(from, to) ?? wireColourRef.current }] });
          },
          operate: (partId, value) => live.current.sim.sim.setInput(partId, value),
          probe: (conn, partId) => probeHandler.current?.(conn, partId),
          hover: setHover,
          canPlace: (p, except) => canPlace(live.current.layout, p, except),
          describe: (id) => {
            const node = live.current.sim.nodeAt(id);
            return nodeName(live.current.board, node, node ? live.current.sim.linksOn(node) : 0);
          },
          moveBoard: (at) => {
            const l = live.current.layout;
            const b = live.current.board;
            // Dropped on the breadboard, a Nano, Pico or DevKitC plugs in at the nearest free columns (or slides along to them).
            const f = breadboardFootprint(breadboardPlacement(l));
            const over = showsBreadboard(l) && Math.abs(at.x - f.x) <= f.w / 2 && Math.abs(at.z - f.z) <= f.d / 2;
            const col = over && plugsIntoBreadboard(b) ? nearestBoardColumn(l, b, at) : undefined;
            if (col !== undefined) {
              update({ ...l, breadboard: true, boardInBreadboard: { col } });
              setNotice(`${b.name.replace(/\s*\(.*\)$/, '')} plugged into the breadboard: each pin now joins the holes of its column on its side.`);
              return;
            }
            if (l.boardInBreadboard) {
              // Dropped off the breadboard: pulled out, onto the table.
              const { boardInBreadboard: _in, ...rest } = l;
              void _in;
              update({ ...rest, boardAt: { x: at.x, z: at.z, turn: l.boardAt?.turn ?? 0 } });
              setNotice(`${b.name.replace(/\s*\(.*\)$/, '')} pulled out of the breadboard.`);
              return;
            }
            update({ ...l, boardAt: { x: at.x, z: at.z, turn: l.boardAt?.turn ?? 0 } });
          },
          obstacles: (list) => {
            const l = live.current.layout;
            update({ ...l, obstacles: list });
          },
          fixtures: (list) => {
            const l = live.current.layout;
            update({ ...l, fixtures: list });
          },
          pickArmPart: (id, part) => armPartPicked.current?.(part, id),
          plugServo: (armId, joint, pin) => plugRef.current(armId, joint, pin),
          pickLead: (kitId, lead) => leadPicked.current?.(kitId, lead),
          pointAt: (what, p) => {
            if (what === 'measure') setMeasurePts((pts) => (pts.length >= 2 ? [p] : [...pts, p]));
            else setNotePending(p);
          },
          endPlug: () => {
            setMode({ kind: 'select' });
            setNotice('Plug put down. Drag a servo onto the blue PCA9685 board to plug it in.');
          },
          moveBreadboard: (at) => {
            const l = live.current.layout;
            update({ ...l, breadboardAt: at });
          },
          moveCar: (at) => {
            const l = live.current.layout;
            update({ ...l, parts: l.parts.map((p) => (p.kind === 'chassis' ? { ...p, home: at } : p)) });
            setNotice('Robot car put down here. It starts from here when the program runs; Put the car back brings it here.');
          },
          removeWire: (id) => {
            const l = live.current.layout;
            update({ ...l, wires: l.wires.filter((w) => w.id !== id) });
            setSelected(null);
            setNotice('Test lead put back on the table.');
          },
          updateWire: (id, patch) => {
            const l = live.current.layout;
            update({
              ...l,
              wires: l.wires.map((w) => {
                if (w.id !== id) return w;
                const next = { ...w, ...patch };
                if (next.via && next.via.length === 0) delete next.via;
                return next;
              }),
            });
          },
        },
        theme,
      );
      // The palette (left) and the properties panel (right) float over the view.
      scene.current.setInsets(PALETTE_W + 16, PROPS_W + 16);
      setQuality(scene.current.getQuality());
      // Test hook: where a hole or pin is on screen, so automated tests can click it in 3D.
      (window as unknown as { __tariroBench?: unknown }).__tariroBench = {
        screenOf: (id: string) => scene.current?.screenOf(id),
        thumbnail: (id: string, size?: number) => scene.current?.thumbnail(id, size),
        lights: () => scene.current?.lightLevels(),
        screenOfBoard: () => scene.current?.screenOfBoard(),
        legMarkers: () => scene.current?.legMarkerHoles(),
        partLegs: () => scene.current?.partLegHoles(),
        screenOfBreadboard: () => scene.current?.screenOfBreadboard(),
        screenOfCar: () => scene.current?.screenOfCar(),
        screenOfWire: (id: string) => scene.current?.screenOfWire(id),
        screenOfConnection: (id: string) => scene.current?.screenOfConnection(id),
        layout: () => scene.current?.currentLayout(),
        armGrasp: (id: string) => scene.current?.armGrasp(id),
        armGraspAt: (id: string, pose: Record<'base' | 'shoulder' | 'elbow' | 'gripper', number>) => scene.current?.armGraspAt(id, pose),
        blockPosition: (id: string) => scene.current?.blockPosition(id),
        wheelTurns: (id: string) => scene.current?.wheelTurns(id),
        carPosition: () => scene.current?.carPosition(),
        carSonarCm: () => scene.current?.carSonarCm(),
        carIrCm: () => scene.current?.carIrCm(),
        obstacles: () => scene.current?.obstacleList(),
        screenOfObstacle: (id: string) => scene.current?.screenOfObstacle(id),
        fixtures: () => scene.current?.fixtureList(),
        /** What the simulator says a part is doing (a learner's part included). */
        simPart: (id: string) => live.current.sim.state.parts[id],
        /** Where a kit is shown (a part in the breadboard, or fastened to another, is not at its own x and z). */
        fixtureShown: (id: string) => scene.current?.fixtureWorld(id),
        screenOfFixture: (id: string) => scene.current?.screenOfFixture(id),
        armPose: (id: string) => scene.current?.armPose(id),
        screenOfChannel: (ch: number) => scene.current?.screenOfChannel(ch),
        screenOfServo: (armId: string, joint: ArmJointName) => scene.current?.screenOfServo(armId, joint),
        camera: () => scene.current?.cameraState(),
        screenOfParkedLead: (conn: string) => scene.current?.screenOfParkedLead(conn),
      };
    } catch (e) {
      // No WebGL (an old graphics driver): say so after this render instead of showing a blank area.
      const message = e instanceof Error ? e.message : String(e);
      queueMicrotask(() => setFailed(message));
    }
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
    // The scene is created once; later changes are pushed by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The Parts list and the properties panel can be closed to see the whole bench (a robot car driving).
  const [partsOpen, storePartsOpen] = useStoredOpen('tariro.bench.parts');
  /** On a narrow bench (a phone) the view tools fold into one button, to leave the bench room. */
  const [viewToolsOpen, setViewToolsOpen] = useState(false);
  const [propsOpen, storePropsOpen] = useStoredOpen('tariro.bench.props');
  // Searching the parts list: every word typed must be in a part's name (or a catalogue part's keywords).
  const [partQuery, setPartQuery] = useState('');
  const searching = partQuery.trim() !== '';
  const partMatches = (name: string) => partQuery.toLowerCase().split(/\s+/).filter(Boolean).every((w) => name.toLowerCase().includes(w));
  // A tap on the bench (not a drag to look around) folds the parts list away, on a phone and on a computer.
  const tapStart = useRef<{ x: number; y: number } | null>(null);
  const rightStart = useRef<{ x: number; y: number } | null>(null);
  const benchPointerDown = (e: ReactPointerEvent) => {
    tapStart.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    rightStart.current = e.button === 2 ? { x: e.clientX, y: e.clientY } : null;
  };
  const benchPointerUp = (e: ReactPointerEvent) => {
    // A right-click (not a right-drag, which slides the view) puts the tool in hand down: back to Select.
    const r = rightStart.current;
    rightStart.current = null;
    if (e.button === 2 && r && Math.hypot(e.clientX - r.x, e.clientY - r.y) <= 6) {
      if (mode.kind !== 'select') {
        setMode({ kind: 'select' });
        setNotice(mode.kind === 'wire' ? 'Jumper wire put down: click a part to select it.' : 'Back to Select: click a part to select it.');
      }
      return;
    }
    const s = tapStart.current;
    tapStart.current = null;
    if (!s || !partsOpen || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) return;
    storePartsOpen(false, false);
  };
  /**
   * A narrow bench: a phone, or a bench squeezed beside the code on a tablet or a small window (styles.css
   * folds its panels the same way, with a container query at 760 px).
   */
  const narrowBench = useCallback(() => narrowScreen() || (benchRoot.current?.clientWidth ?? Infinity) <= 760, []);
  // On a narrow bench one panel at a time: the parts list over the left, the details as a sheet at the bottom.
  const setPartsOpen = useCallback(
    (o: boolean) => {
      storePartsOpen(o);
      if (o && narrowBench()) storePropsOpen(false);
    },
    [storePartsOpen, storePropsOpen, narrowBench],
  );
  const setPropsOpen = useCallback(
    (o: boolean) => {
      storePropsOpen(o);
      if (o && narrowBench()) storePartsOpen(false);
    },
    [storePartsOpen, storePropsOpen, narrowBench],
  );
  // Opened on a narrow bench with both panels open (remembered from a wide screen): keep the parts list only.
  useEffect(() => {
    if (partsOpen && propsOpen && narrowBench()) storePropsOpen(false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the bench opens
  }, []);
  // The bench centres in the room the open panels leave (the instruments take the properties panel's place; a phone's sheet sits below).
  useEffect(() => {
    const narrow = narrowBench();
    scene.current?.setInsets(partsOpen && !narrow ? PALETTE_W + 16 : 8, narrow ? 8 : VIEW_W + (!instrumentsOpen && propsOpen ? PROPS_W + 16 : 8));
  }, [instrumentsOpen, partsOpen, propsOpen, narrowBench]);
  useEffect(() => scene.current?.setTheme(theme), [theme]);
  useEffect(() => scene.current?.setBoard(board), [board]);
  useEffect(() => scene.current?.setLayout(layout), [layout]);
  // Another project opened while the bench is up (an example, a file): all of its circuit in view, and nothing left over from the one before.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setNotice(null);
      setSelected(null);
      setMode({ kind: 'select' });
      scene.current?.resetCar();
      scene.current?.resetView(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [projectKey]);
  useEffect(() => scene.current?.setSelection(selected), [selected, layout]);
  // Placing a probe takes over the bench until the point is chosen.
  useEffect(() => scene.current?.setMode(probeSlot ? { kind: 'probe' } : mode), [mode, probeSlot]);
  // The measuring marks show only while the Measure tool is in use.
  const shownPts = useMemo(() => (mode.kind === 'measure' ? measurePts : []), [mode.kind, measurePts]);
  const measured = useMemo(() => (shownPts.length === 2 ? Math.hypot(shownPts[0]!.x - shownPts[1]!.x, shownPts[0]!.y - shownPts[1]!.y, shownPts[0]!.z - shownPts[1]!.z) : undefined), [shownPts]);
  useEffect(() => void scene.current?.setMeasure(shownPts), [shownPts]);
  useEffect(() => scene.current?.setNotes(layout?.notes ?? []), [layout?.notes]);
  useEffect(() => scene.current?.setXray(xray), [xray]);
  useEffect(() => scene.current?.setRoomLight(layout?.room?.light ?? 1), [layout?.room?.light]);
  useEffect(() => scene.current?.setSimulation(sim.state, sim.running));
  // A buzzer that is sounding is heard (an active buzzer: one note whenever it has power).
  const buzzing = sim.running && sim.sim.circuit.parts.some((p) => p.kind === 'buzzer' && (sim.state.parts[p.id]?.level ?? 0) > 0);
  // A multimeter on continuity beeps while its leads see under about 50 Ω, as a real one does.
  const beeping = sim.sim.circuit.parts.some((p) => p.kind === 'meter' && p.dial === 'cont' && (sim.state.parts[p.id]?.ohms ?? Infinity) < 50);
  useEffect(() => benchSound.set('buzzer', buzzing ? BUZZER_HZ : undefined), [buzzing]);
  useEffect(() => benchSound.set('continuity', beeping ? BEEP_HZ : undefined), [beeping]);
  useEffect(() => () => benchSound.stopAll(), []);

  // A project opened (or a board chosen in the toolbar) with the board on the breadboard: move it aside,
  // as part of what was opened, so undo does not bring the overlap back.
  useEffect(() => {
    const fixed = separateBoard(layout, board);
    if (fixed === layout) return;
    const h = historyRef.current;
    const fresh = JSON.stringify(layout) === h.own;
    remember({ past: fresh ? h.past : [], future: fresh ? h.future : [], own: JSON.stringify(fixed) }, fixed);
  }, [layout, board, remember]);
  const historyFresh = JSON.stringify(layout) === history.own;
  const canUndo = historyFresh && history.past.length > 0;
  const canRedo = historyFresh && history.future.length > 0;
  const part = layout.parts.find((p) => p.id === selected);
  const wire = layout.wires.find((w) => w.id === selected);

  /** The board's motor terminals with no motor on them yet. */
  const boardShown = showsBoard(layout);
  const freeTerminals = boardShown ? motorTerminals(board).filter((m) => !layout.parts.some((p) => p.terminal === m)) : [];
  const driverPins = (m: 'A' | 'B') => {
    const pins = board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
    return `${pins?.[`IN${m}`]} and ${pins?.[`EN${m}`]}`;
  };
  const breadboardShown = showsBreadboard(layout);
  /** Parts that plug into the breadboard (a motor can go on the board's terminals instead). */
  const needsBreadboard = (kind: PlaceableKind) => kind !== 'chassis' && !(kind === 'dc-motor' && freeTerminals.length > 0);
  const breadboardCols = columnsOf(layout);
  /** Half size (400 holes) or full size (830 holes); going smaller only when nothing is past column 30. */
  const setBreadboardSize = (size: 'half' | 'full') => {
    if (size === (layout.breadboardSize ?? 'half')) return;
    if (size === 'half') {
      const far = (id: string) => (parseHole(id)?.col ?? Number(/\d+$/.exec(id)?.[0] ?? 0)) > COLUMNS && id.startsWith('bb:');
      if (layout.parts.some((p) => (legHoles(p) ?? []).some(far)) || layout.wires.some((w) => far(w.from) || far(w.to)))
        return setNotice('Some parts or wires are past column 30. Move them to columns 1–30 first, then make the breadboard smaller.');
    }
    const { breadboardSize: _old, ...rest } = layout;
    void _old;
    update({ ...rest, breadboard: true, ...(size === 'full' ? { breadboardSize: 'full' as const } : {}) });
    setNotice(size === 'full' ? 'Full-size breadboard: 830 holes, 63 columns.' : 'Half-size breadboard: 400 holes, 30 columns.');
  };
  const setBreadboardTurn = (q: number) => {
    const at = layout.breadboardAt ?? { x: 0, z: 0 };
    update({ ...layout, breadboardAt: { ...at, turn: q % 4 } });
  };
  const toggleBreadboard = () => {
    if (breadboardShown && breadboardInUse(layout)) return setNotice('Take the parts and wires off the breadboard first, then put it away.');
    const car = layout.parts.some((p) => p.kind === 'chassis');
    if (breadboardShown) {
      // A board plugged into it comes out first, onto the table.
      const { boardInBreadboard: _in, ...rest } = layout;
      void _in;
      update({ ...rest, breadboard: false });
      return setNotice(layout.boardInBreadboard ? `${boardName} pulled out, and the breadboard put away.` : 'Breadboard put away.');
    }
    // A Nano, Pico or DevKitC on the bench goes into it, as it would on a real bench.
    const col = boardShown && !car && !layout.boardInBreadboard ? freeBoardColumn({ ...layout, breadboard: true }, board) : undefined;
    update({ ...layout, breadboard: true, ...(col !== undefined ? { boardInBreadboard: { col } } : {}) });
    setNotice(col !== undefined ? `Breadboard on the bench, with ${boardName} plugged into it. Drag the board off it to pull it out.` : 'Breadboard on the bench. Add parts to it from the list.');
  };
  const boardName = board.name.replace(/\s*\(.*\)$/, '');
  const toggleBoard = () => {
    if (boardShown && boardInUse(layout)) return setNotice('Take the wires and motors off the board first, then put it away.');
    const car = layout.parts.some((p) => p.kind === 'chassis');
    // Put on the robot car, the board gets the car's two motors on its terminals (left = Motor A, right = Motor B).
    const motors = boardShown ? [] : carMotorsFor(layout, motorTerminals(board)).map((m) => ({ ...m, id: newId('dc-motor') }));
    const wired = motors.map((m) => `the ${m.terminal === 'A' ? 'left' : 'right'} motor is wired to Motor ${m.terminal} (pins ${driverPins(m.terminal!)})`);
    // A Nano, Pico or DevKitC put on the bench goes into the breadboard (when there is one), as it would on a real bench.
    const col = !boardShown && !car && breadboardShown ? freeBoardColumn(layout, board) : undefined;
    const { boardInBreadboard: _in, ...unplugged } = layout;
    void _in;
    update({ ...(boardShown ? unplugged : layout), board: !boardShown, parts: [...layout.parts, ...motors], ...(col !== undefined ? { boardInBreadboard: { col } } : {}) });
    if (col !== undefined) return setNotice(`${boardName} plugged into the breadboard. Drag it off the breadboard to pull it out, or along it to move it.`);
    setNotice(
      boardShown
        ? `${boardName} put away.`
        : car && motors.length
          ? `${boardName} on the robot car: ${wired.join(' and ')}.`
          : `${boardName} on the bench${car ? ', on the robot car' : ''}. Change it with Board in the toolbar.`,
    );
  };
  /** Put another kind of board on the bench: the project is then for that board. */
  const chooseBoard = (id: string) => {
    if (id === board.id) return;
    const next = boards.find((b) => b.id === id);
    onBoard(id);
    // A board that cannot go into the breadboard comes out of it (onto the table).
    const { boardInBreadboard: _plugged, ...rest } = layout;
    void _plugged;
    // A Nano, Pico or DevKitC goes into the breadboard (where there is room), as on a real bench; another board onto the table.
    const col = next && breadboardShown && !layout.parts.some((p) => p.kind === 'chassis') ? freeBoardColumn(rest, next) : undefined;
    // A car built by hand gets its fitted motors' wires in the new board's motor terminals, when it has them.
    const motors = next && carPart?.fitted ? carMotorsFor(rest, motorTerminals(next)).map((m) => ({ ...m, id: newId('dc-motor') })) : [];
    update({ ...rest, board: true, parts: [...rest.parts, ...motors], ...(col !== undefined ? { boardInBreadboard: { col } } : {}) }, next);
    setSelected(BOARD_ID);
    setNotice(`${next?.name.replace(/\s*\(.*\)$/, '') ?? 'Board'} on the bench. Your program is now for this board; wires to pins it does not have are shown as problems.`);
  };
  const setBoardTurn = (q: number) => {
    const at = layout.boardAt ?? { x: ON_TABLE.x, z: ON_TABLE.z, turn: 0 };
    update({ ...layout, boardAt: { ...at, turn: q % 4 } });
  };
  // Obstacles for robot cars: walls, boxes and cones the learner puts anywhere on the table.
  const carPart = layout.parts.find((p) => p.kind === 'chassis');
  const hasCar = !!carPart;
  const obstacleCount = layout.obstacles?.length ?? (carPart?.sonar ? 1 : 0);
  const addObstacle = (kind: Obstacle['kind']) => {
    const list = obstaclesOf(layout);
    let n = list.length + 1;
    while (list.some((o) => o.id === `${kind}-${n}`)) n++;
    // In front of the car where it starts, spread left, right and ahead so they do not land on each other.
    const h = ((carPart?.rotation ?? 0) * Math.PI) / 180;
    const k = list.length % 3;
    const side = [-170, 170, 0][k]!;
    const ahead = 330 + 140 * Math.floor(list.length / 3) + (k === 2 ? 120 : 0);
    const rz = CHASSIS.z - 70 - ahead - CHASSIS.z; // ahead of the bumper, in the car's frame
    const at = { x: side * Math.cos(h) + rz * Math.sin(h), z: -side * Math.sin(h) + rz * Math.cos(h) + CHASSIS.z };
    update({ ...layout, obstacles: [...list, { id: `${kind}-${n}`, kind, x: Math.round(at.x), z: Math.round(at.z), turn: Math.round((h * 180) / Math.PI) }] });
    setNotice(`${OBSTACLE_NAMES[kind]} on the table. Drag it anywhere, even while the car drives.`);
  };
  /** The obstacles as they are now (a car with an ultrasonic sensor starts with a wall in front of it). */
  const obstacleNow = (): Obstacle[] => obstaclesOf(layout);
  const obstacle = obstacleNow().find((o) => o.id === selected);
  const turnObstacle = (id: string) => update({ ...live.current.layout, obstacles: obstacleNow().map((o) => (o.id === id ? { ...o, turn: ((o.turn + 45 + 180) % 360) - 180 } : o)) });
  const removeObstacle = (id: string) => {
    update({ ...live.current.layout, obstacles: obstacleNow().filter((o) => o.id !== id) });
    setSelected(null);
  };

  // Kits on the table: the Servo Mini Arm and PCA9685 servo driver boards.
  const fixtures = layout.fixtures ?? [];
  const fixture = fixtures.find((f) => f.id === selected);
  const addFixture = (kind: Fixture['kind'], parts?: ArmPart[]) => {
    if (fixtures.filter((f) => f.kind !== 'custom').length >= 8) return setNotice('There are 8 kits on the bench already. Remove one first.');
    const prefix = kind === 'servo-arm' ? 'arm' : kind === 'pca9685' ? 'pca' : kind === 'servo' ? 'servo' : 'bat';
    let n = 1;
    while (fixtures.some((f) => f.id === `${prefix}-${n}`)) n++;
    const same = fixtures.filter((f) => f.kind === kind).length;
    // To the right of the breadboard: the arm beside it, the driver board in front of the arm.
    const pca = fixtures.find((f) => f.kind === 'pca9685');
    const at =
      kind === 'servo-arm'
        ? { x: 260 + same * 230, z: -40 }
        : kind === 'pca9685'
          ? { x: 150 + same * 80, z: 130 }
          : kind === 'servo'
            ? { x: (pca?.x ?? 150) - 110 + same * 45, z: (pca?.z ?? 130) - 10 }
            : { x: (pca?.x ?? 150) + same * 70, z: (pca?.z ?? 130) + 100 };
    const id = `${prefix}-${n}`;
    // Everything comes as it does from the box: the servos not plugged in, nothing wired.
    // A second PCA9685 comes with its next address jumper closed, so the boards do not answer at the same address.
    const usedAddresses = new Set(fixtures.filter((f) => f.kind === 'pca9685').map((f) => f.address ?? 0x40));
    const address = Array.from({ length: 64 }, (_, i) => 0x40 + i).find((a) => !usedAddresses.has(a)) ?? 0x40;
    const extra =
      kind === 'servo-arm' ? { joints: UNPLUGGED, ...(parts ? { parts } : {}) } : kind === 'servo' ? { lead: '', angle: 90 } : kind === 'pca9685' && address !== 0x40 ? { address } : {};
    update({ ...layout, fixtures: [...fixtures, { id, kind, ...at, turn: 0, ...extra }] });
    setSelected(id);
    requestAnimationFrame(() => scene.current?.resetView());
    if (parts) return;
    const bus = board.pins.i2c;
    setNotice(
      kind === 'servo-arm'
        ? 'Servo arm on the bench. Drag each servo onto the blue PCA9685 board to plug its cable in.'
        : kind === 'servo'
          ? 'Servo on the bench. Drag its plug onto the blue PCA9685 board, or wire its plug to the board with the Wire tool (brown to GND, red to 5V, orange to a pin).'
        : kind === 'pca9685'
          ? `PCA9685 on the bench${address !== 0x40 ? ` at address 0x${address.toString(16)} (its address jumpers are set so it does not clash)` : ''}. With the Wire tool, wire its GND to GND, VCC to 5V${bus ? `, SDA to pin ${bus.sda} and SCL to pin ${bus.scl}` : ''}.`
          : 'Battery pack on the bench. With the Wire tool, run its red + to the PCA9685’s V+ screw terminal and its black − to the GND one.',
    );
  };
  const patchFixture = (id: string, patch: Partial<Fixture>) => update({ ...live.current.layout, fixtures: (live.current.layout.fixtures ?? []).map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  // Building the Servo Mini Arm part by part, as its assembly sheet does: the arm being built is the
  // selected one, or the last one not finished; a part that needs nothing starts a new arm.
  const armBeingBuilt = (fixture?.kind === 'servo-arm' && armParts(fixture).length < ARM_PARTS.length ? fixture : undefined) ?? fixtures.filter((f) => f.kind === 'servo-arm' && armParts(f).length < ARM_PARTS.length).at(-1);
  const armPartTip = (part: ArmPart): string => {
    const { step, how } = ARM_PART_STEPS[part];
    if (armBeingBuilt && armParts(armBeingBuilt).includes(part)) return `${ARM_PART_NAMES[part]} is fitted (assembly step ${step})`;
    const missing = ARM_PART_NEEDS[part].filter((p) => !armBeingBuilt || !armParts(armBeingBuilt).includes(p));
    return missing.length ? `Fit the ${missing.map((p) => ARM_PART_NAMES[p].toLowerCase()).join(' and ')} first` : `Step ${step}: ${how}`;
  };
  const canFitNow = (part: ArmPart) => (armBeingBuilt ? canFitArmPart(armBeingBuilt, part) : ARM_PART_NEEDS[part].length === 0);
  const fitArmPart = (part: ArmPart) => {
    if (!canFitNow(part)) return;
    if (!armBeingBuilt) addFixture('servo-arm', [part]);
    else {
      patchFixture(armBeingBuilt.id, { parts: [...armParts(armBeingBuilt), part] });
      setSelected(armBeingBuilt.id);
    }
    const done = (armBeingBuilt ? armParts(armBeingBuilt).length : 0) + 1;
    setNotice(`Step ${ARM_PART_STEPS[part].step}: ${ARM_PART_STEPS[part].how}${done === ARM_PARTS.length ? ' The arm is complete.' : ''}`);
  };
  // On a narrow bench (a phone, a tablet beside the code) what was just added or tapped shows its details
  // sheet at once (the parts list folds away for it): there is no room to have both open.
  useEffect(() => {
    if (selected && narrowBench()) setPropsOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the selection changes
  }, [selected]);
  /** The arm part clicked in 3D: its servo's lead choice is shown in Details. */
  const [focusPart, setFocusPart] = useState<ArmPart | undefined>();
  useEffect(() => {
    armPartPicked.current = (part) => {
      setFocusPart(part);
      if (part) setPropsOpen(true);
    };
    // A servo's cable clicked: that servo in Details, and its plug in the hand for the PCA9685.
    leadPicked.current = (kitId, lead) => {
      setFocusPart(lead === 'servo' ? undefined : JOINT_SERVO[lead]);
      setPropsOpen(true);
      if (!live.current.sim.running && live.current.layout.fixtures?.some((f) => f.kind === 'pca9685')) {
        setMode({ kind: 'plug', armId: kitId, joint: lead });
        setNotice(`${leadLabel(lead)}'s plug is in your hand: click the blue PCA9685 board to plug it in.`);
      }
    };
  }, [setPropsOpen]);
  useEffect(() => {
    if (focusPart) document.querySelector('.bench-joint.focus')?.scrollIntoView({ block: 'nearest' });
  }, [focusPart, selected]);
  /** Plug a servo's lead onto a PCA9685 channel (or a board pin): another plug on that channel comes off it. */
  const plugServo = useCallback(
    (kitId: string, lead: LeadName, pin: string) => {
      const l = live.current.layout;
      // One plug per channel: another servo's plug there comes off it.
      const taken: LeadName[] = [];
      // The same channel on the same board, however it is written ("ch3" is the first board's).
      const where1 = (p: string) => {
        const plug = parseChannelPlug(p);
        const board1 = plug && plugBoard(p, l.fixtures ?? []);
        return plug && board1 ? `${board1.id}:${plug.channel}` : p;
      };
      const fixturesNow = (l.fixtures ?? []).map((f) => {
        let next = f;
        for (const other of kitLeads(f))
          if (pin && where1(leadPin(f, other)) === where1(pin) && !(f.id === kitId && other === lead)) {
            next = withLeadPin(next, other, '');
            taken.push(other);
          }
        return f.id === kitId ? withLeadPin(next, lead, pin) : next;
      });
      update({ ...l, fixtures: fixturesNow });
      setMode({ kind: 'select' });
      const plug = parseChannelPlug(pin);
      const board1 = plug && plugBoard(pin, l.fixtures ?? []);
      const boards = (l.fixtures ?? []).filter((f) => f.kind === 'pca9685');
      const where = plug ? `channel ${plug.channel} of the PCA9685${boards.length > 1 && board1 ? ` at 0x${(board1.address ?? 0x40).toString(16)}` : ''}` : pin ? `pin ${pin}` : '';
      setNotice(
        pin
          ? `${leadLabel(lead)} plugged into ${where}.${taken.length ? ` ${taken.map(leadLabel).join(' and ')}: its plug came off it.` : ''}`
          : `${leadLabel(lead)} unplugged.`,
      );
    },
    [update],
  );
  useEffect(() => {
    plugRef.current = plugServo;
  }, [plugServo]);
  // Several PCA9685s: plugs and lists name the board by its address.
  const pcaBoards = fixtures.filter((f) => f.kind === 'pca9685');
  const pcaName = (f: Fixture) => `PCA9685 at 0x${(f.address ?? 0x40).toString(16)}`;
  /** Where a plug is, said plainly: "channel 3", or "channel 3 of the PCA9685 at 0x41" with several boards. */
  const plugText = (pin: string) => {
    const plug = parseChannelPlug(pin);
    if (!plug) return pin ? `pin ${pin}` : '';
    const board1 = plugBoard(pin, fixtures);
    return pcaBoards.length > 1 && board1 ? `channel ${plug.channel} of the ${pcaName(board1)}` : `channel ${plug.channel}`;
  };
  /** A plug as the lists write it (with several boards, always which board). */
  const plugValue = (pin: string) => {
    const plug = parseChannelPlug(pin);
    const board1 = plug && plugBoard(pin, fixtures);
    return plug && board1 ? channelPlug(plug.channel, pcaBoards.length > 1 ? board1.id : undefined) : pin;
  };
  const channelOptions = () =>
    pcaBoards.map((b) => (
      <optgroup key={b.id} label={pcaBoards.length > 1 ? pcaName(b) : 'PCA9685'}>
        {Array.from({ length: 16 }, (_, ch) => (
          <option key={ch} value={channelPlug(ch, pcaBoards.length > 1 ? b.id : undefined)}>
            Channel {ch}
          </option>
        ))}
      </optgroup>
    ));
  /** Wires that end on a kit's pin, as "SDA → pin A4". */
  const kitWiring = (f: Fixture) =>
    fixturePins(layout, f).map((pin) => {
      const id = fixtureConn(f.id, pin);
      const ends = layout.wires.filter((w) => w.from === id || w.to === id).map((w) => (w.from === id ? w.to : w.from));
      const name = (end: string) => {
        const kit = parseFixtureConn(end);
        const other = kit && fixtures.find((x) => x.id === kit.fixtureId);
        if (kit && other?.kind === 'custom') return `${customPartOf(layout, other)?.name ?? 'part'} ${fixturePinName(layout, other, kit.pin)}`;
        if (kit) return `${other?.kind === 'battery-pack' ? 'battery' : 'PCA9685'} ${FIXTURE_PIN_NAMES[kit.pin]}`;
        return end.startsWith('pin:') ? `pin ${canonicalPin(end.slice(4))}` : `hole ${end.slice(3)}`;
      };
      return { pin, label: fixturePinName(layout, f, pin), to: ends.map(name) };
    });
  /** The layout without a kit or part on the table, and without its wires. */
  const withoutFixture = (l: CircuitLayout, id: string): CircuitLayout => {
    const left = (l.fixtures ?? []).filter((f) => f.id !== id).map((f) => (f.attachedTo?.fixture === id ? (({ attachedTo: _a, ...rest }) => rest)(f) : f));
    const defs = (l.customParts ?? []).filter((d) => left.some((f) => f.kind === 'custom' && f.part === d.id));
    const rest = { ...l };
    delete rest.customParts;
    return { ...rest, ...(defs.length ? { customParts: defs } : {}), fixtures: left, wires: l.wires.filter((w) => !w.from.startsWith(`fx:${id}:`) && !w.to.startsWith(`fx:${id}:`)) };
  };
  const removeFixture = (id: string) => {
    // Its wires come off with it.
    const l = live.current.layout;
    const left = (l.fixtures ?? []).filter((f) => f.id !== id).map((f) => (f.attachedTo?.fixture === id ? (({ attachedTo: _a, ...rest }) => rest)(f) : f));
    // A part of the learner's that nothing on the bench uses any more leaves the project (it stays in their library).
    const defs = (l.customParts ?? []).filter((d) => left.some((f) => f.kind === 'custom' && f.part === d.id));
    const rest = { ...l };
    delete rest.customParts;
    update({ ...rest, ...(defs.length ? { customParts: defs } : {}), fixtures: left, wires: l.wires.filter((w) => !w.from.startsWith(`fx:${id}:`) && !w.to.startsWith(`fx:${id}:`)) });
    setSelected(null);
  };

  const removeFixtureRef = useRef(removeFixture);
  removeFixtureRef.current = removeFixture;

  // The learner's own parts (Part Creator): their library, and the window to make and change them.
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  useEffect(() => {
    const load = () => void listParts().then(setLibrary).catch(() => setLibrary([]));
    load();
    return onLibraryChange(load);
  }, []);
  const [creator, setCreator] = useState<{ initial?: CustomPart; editing?: boolean } | null>(null);
  /** The project's copy of a part: added, or replaced by the version given (every copy on the bench follows it). */
  const withDefinition = (l: CircuitLayout, def: CustomPart): CircuitLayout => ({ ...l, customParts: [...(l.customParts ?? []).filter((d) => d.id !== def.id), def] });
  const insertCustom = (def: CustomPart) => {
    const l = live.current.layout;
    const all = l.fixtures ?? [];
    if (all.length >= 24) return setNotice('The bench is full (24 kits and parts). Remove one first.');
    if (!(l.customParts ?? []).some((d) => d.id === def.id) && (l.customParts?.length ?? 0) >= 16) return setNotice('A project can use 16 different parts of your own. Remove one first.');
    if (partsSize(withDefinition(l, def).customParts ?? []) > MAX_PROJECT_PARTS_CHARS) return setNotice('Your parts in this project would make it too big to open again (their imported models are large). Remove a part, or use one with a simpler model.');
    let n = 1;
    while (all.some((f) => f.id === `part-${n}`)) n++;
    const id = `part-${n}`;
    const mine = all.filter((f) => f.kind === 'custom').length;
    // In front of the breadboard, left to right; the bench instruments stand beside it, their leads in front.
    const at = BENCH_SPOTS[def.id] ?? { x: -150 + (mine % 6) * 60, z: 150 + Math.floor(mine / 6) * 60 };
    // A part with breadboard legs goes straight into a free place on the breadboard, as the built-in parts do.
    const holes = def.plug && showsBreadboard(l) ? freePlugHoles(l, def, board) : undefined;
    update({ ...withDefinition(l, def), fixtures: [...all, { id, kind: 'custom', part: def.id, ...at, turn: 0, ...(holes ? { holes } : {}) }] });
    setSelected(id);
    setCreator(null);
    requestAnimationFrame(() => scene.current?.resetView());
    if (holes) setNotice(`${def.name} is in the breadboard: ${def.plug!.pins.map((p, i) => `${p} in ${holes[i]!.slice(3)}`).join(', ')}. Drag it to another place on the breadboard, or off it onto the table.`);
    else if (def.plug) setNotice(`${def.name} is on the bench. Drag it onto the breadboard to push its legs (${def.plug.pins.join(', ')}) in, or wire its pins with the Wire tool (W).`);
    else setNotice(def.pins.length ? `${def.name} is on the bench. Wire its pins with the Wire tool (W): ${def.pins.map((p) => p.id).join(', ')}.` : `${def.name} is on the bench.`);
  };
  // A board from the PCB Designer arrives: on the bench once, as any part from My parts.
  const takeRef = useRef((def: CustomPart) => (sim.running ? setNotice(`${def.name} is in My parts. Stop the program, then put it on the bench from there.`) : insertCustom(def)));
  takeRef.current = (def: CustomPart) => (sim.running ? setNotice(`${def.name} is in My parts. Stop the program, then put it on the bench from there.`) : insertCustom(def));
  useEffect(() => {
    if (!insert) return;
    takeRef.current(insert);
    onInserted?.();
  }, [insert, onInserted]);
  /** Push a learner's part's legs into the breadboard, its first leg in `first` (a hole such as "bb:e10"). */
  const plugCustom = (id: string, first: string) => {
    const l = live.current.layout;
    const f = (l.fixtures ?? []).find((x) => x.id === id);
    const def = f && customPartOf(l, f);
    if (!f || !def?.plug) return;
    const holes = plugHoles(def, first, columnsOf(l));
    if (!holes) return setNotice(`${def.name} has ${def.plug.pins.length} legs: from there the last would hang off the breadboard. Choose a column further left.`);
    const taken = occupiedHoles(l, id);
    const clash = holes.find((h) => taken.has(h));
    if (clash) return setNotice(`Hole ${clash.slice(3)} already has something in it. Choose another place.`);
    const rest = { ...f, holes };
    delete rest.attachedTo;
    update({ ...l, breadboard: true, fixtures: (l.fixtures ?? []).map((x) => (x.id === id ? rest : x)) });
    setNotice(`${def.name} is in the breadboard${def.plug.straddle ? ', across the centre channel' : ''}: ${def.plug.pins.map((p, i) => `${p} in ${holes[i]!.slice(3)}`).join(', ')}. Wire to those columns.`);
  };
  /** The other parts (and their attachment points) a part can be fastened to: not itself, and not one fastened to it. */
  const fastenTargets = (id: string) => {
    const l = live.current.layout;
    const all = l.fixtures ?? [];
    const leadsTo = (from: string, to: string): boolean => {
      for (let at = all.find((x) => x.id === from), n = 0; at?.attachedTo && n < 30; at = all.find((x) => x.id === at!.attachedTo!.fixture), n++) if (at.attachedTo.fixture === to) return true;
      return false;
    };
    // The robot car's own points: a part fastened there drives with the car.
    const car = l.parts.find((p) => p.kind === 'chassis');
    return [
      ...(car ? CAR_MOUNTS.map((m) => ({ fixture: car.id, mount: m.id, label: `Robot car: ${m.name}` })) : []),
      ...all
        .filter((f) => f.kind === 'custom' && f.id !== id && !leadsTo(f.id, id))
        .flatMap((f) => (customPartOf(l, f)?.mounts ?? []).map((m) => ({ fixture: f.id, mount: m.id, label: `${customPartOf(l, f)!.name} (${f.id}): ${m.name}` }))),
    ];
  };
  /** Take a part out of the breadboard, or unfasten it: it stays where it is shown. */
  const dropFixtureField = (id: string, field: 'holes' | 'attachedTo') => {
    const l = live.current.layout;
    const shown = scene.current?.fixtureShownAt(id);
    update({
      ...l,
      fixtures: (l.fixtures ?? []).map((x) => {
        if (x.id !== id) return x;
        const rest = { ...x, ...(shown ? { x: shown.x, z: shown.z } : {}) };
        delete rest[field];
        return rest;
      }),
    });
  };
  const fastenCustom = (id: string, to: { fixture: string; mount: string; own: string }) => {
    const l = live.current.layout;
    update({ ...l, fixtures: (l.fixtures ?? []).map((x) => (x.id === id ? (({ holes: _h, ...rest }) => ({ ...rest, attachedTo: to }))(x) : x)) });
    setNotice(l.parts.some((p) => p.kind === 'chassis' && p.id === to.fixture) ? 'Fastened to the robot car: it drives with the car. Drag it away to take it off.' : 'Fastened. It moves with the part it is fastened to; drag it away to take it off.');
  };
  /** A part changed in the Part Creator: the project takes the new version. */
  const updateCustom = (def: CustomPart) => {
    const l = live.current.layout;
    if (partsSize(withDefinition(l, def).customParts ?? []) > MAX_PROJECT_PARTS_CHARS) return setNotice('This version of the part would make the project too big to open again (its imported models are large). Use a simpler model.');
    // Wires to pins the new version no longer has come off.
    const pinsNow = new Set(def.pins.map((p) => p.id));
    const users = new Set((l.fixtures ?? []).filter((f) => f.kind === 'custom' && f.part === def.id).map((f) => f.id));
    const wires = l.wires.filter((w) => [w.from, w.to].every((end) => {
      const kit = parseFixtureConn(end);
      return !kit || !users.has(kit.fixtureId) || pinsNow.has(kit.pin);
    }));
    // Legs and attachment points the new version no longer has: pulled out, unfastened.
    const mountsOf = (fid: string): ReadonlyArray<{ id: string }> => {
      if (l.parts.some((p) => p.kind === 'chassis' && p.id === fid)) return CAR_MOUNTS;
      const x = (l.fixtures ?? []).find((q) => q.id === fid);
      return x?.part === def.id ? def.mounts : x && x.kind === 'custom' ? (customPartOf(l, x)?.mounts ?? []) : [];
    };
    const fixturesNow = (l.fixtures ?? []).map((f) => {
      const g = { ...f };
      if (users.has(f.id) && g.holes && g.holes.length !== (def.plug?.pins.length ?? 0)) delete g.holes;
      if (g.attachedTo && (!mountsOf(g.attachedTo.fixture).some((m) => m.id === g.attachedTo!.mount) || (users.has(f.id) && !def.mounts.some((m) => m.id === g.attachedTo!.own)))) delete g.attachedTo;
      return g;
    });
    update({ ...withDefinition(l, def), wires, fixtures: fixturesNow });
    setCreator(null);
    setNotice(`${def.name} on the bench is now version ${def.version}.${wires.length < l.wires.length ? ' Wires to pins it no longer has came off.' : ''}`);
  };
  /**
   * A motor for one side of the car: a new DC motor, its wires in that side's motor terminal when the board
   * has one free, else in free breadboard holes (to be wired to a motor driver), else nowhere yet.
   */
  const newCarMotor = (l: CircuitLayout, side: 'A' | 'B'): PlacedPart | undefined => {
    const id = newId('dc-motor');
    if (boardShown && motorTerminals(board).includes(side) && !l.parts.some((p) => p.terminal === side)) return { id, kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: side, onCar: side };
    const spot = showsBreadboard(l) ? firstFreeSpot(l, 'dc-motor') : undefined;
    return spot ? { id, kind: 'dc-motor', ...spot, onCar: side } : undefined;
  };
  /** Where a car motor's wires are, in words. */
  const motorWiresText = (m: PlacedPart | undefined): string =>
    !m ? 'its wires are not connected yet' : m.terminal ? `its wires are in the board's Motor ${m.terminal} terminal (pins ${driverPins(m.terminal)})` : `its wires are in holes ${ROWS[m.row]}${m.col} and ${ROWS[m.row]}${m.col + 1}: wire those to a motor driver (an L298N's OUT pins)`;
  /** The car's fitted parts with `part` added, in building order. */
  const fittedWith = (car: PlacedPart, part: CarPart): CarPart[] => carSteps(car.fourWheel).filter((x) => x === part || carFitted(car).includes(x));

  /** Fit a part to the robot car (it needs what holds it: a wheel its motor), or take it off again (with what it holds). */
  const toggleCarPart = (part: CarPart) => {
    if (!carPart) return;
    const have = carFitted(carPart);
    const sides = carMotorSlots(carPart.fourWheel).filter((m) => m.part === part).map((m) => m.side);
    if (have.includes(part)) {
      // Off with everything that hangs on it.
      const off = new Set<CarPart>([part]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const x of have) if (!off.has(x) && off.has(carPartNeeds(x)!)) grew = !!off.add(x);
      }
      // A motor taken off stays on the bench, where its wires are; it no longer drives the car.
      const offSides = carMotorSlots(carPart.fourWheel).filter((m) => off.has(m.part)).map((m) => m.side);
      update({
        ...layout,
        parts: layout.parts.map((p) => (p.id === carPart.id ? { ...p, fitted: have.filter((x) => !off.has(x)) } : p.onCar && offSides.includes(p.onCar) ? (({ onCar: _o, ...rest }) => rest)(p) : p)),
      });
      return setNotice(`${[...off].map((x) => CAR_PART_NAMES[x]).join(', ')} taken off the robot car.`);
    }
    const first = carPartNeeds(part);
    if (first && !have.includes(first)) return setNotice(`Fit the ${CAR_PART_NAMES[first].toLowerCase()} first: the ${CAR_PART_NAMES[part].toLowerCase()} goes on it.`);
    // A motor fitted from the list comes with its wires: into the board's motor terminal when it has one.
    let parts = layout.parts.map((p) => (p.id === carPart.id ? { ...p, fitted: fittedWith(carPart, part) } : p));
    const added: PlacedPart[] = [];
    for (const side of sides) {
      if (carMotorOn({ parts }, side)) continue;
      const m = newCarMotor({ ...layout, parts: [...parts, ...added] }, side);
      if (m) added.push(m);
    }
    parts = [...parts, ...added];
    update({ ...layout, parts });
    setSelected(carPart.id);
    const wires = sides.length ? ` ${sides.map((side) => `Motor ${side}: ${motorWiresText(carMotorOn({ parts }, side))}`).join('. ')}.` : '';
    setNotice(`${CAR_PART_NAMES[part]}: ${CAR_PART_HOW[part]}${wires}${carMissing({ ...carPart, fitted: fittedWith(carPart, part) }).length ? '' : ' The car is built: it can drive.'}`);
  };
  /** Fit a motor on the bench (a DC motor, or a TT gear motor from the catalogue) to one side of the car. */
  const fitMotorToCar = (from: { partId?: string; fixtureId?: string }, side: 'A' | 'B') => {
    if (!carPart) return setNotice('Put a robot car on the bench first (Robot cars, in the parts list).');
    const slot = carMotorSlots(carPart.fourWheel).find((m) => m.side === side)!;
    let l: CircuitLayout = layout;
    let motorId = from.partId;
    if (from.fixtureId) {
      // The catalogue's TT motor becomes the car's own motor: its model leaves the table.
      l = withoutFixture(l, from.fixtureId);
      const m = newCarMotor(l, side);
      if (!m) return setNotice(`There is nowhere for the motor's wires yet: choose a board with motor terminals (the Tariro Robotics board) or put a breadboard on the bench.`);
      l = { ...l, parts: [...l.parts, m] };
      motorId = m.id;
    }
    const parts = l.parts.map((p) => {
      if (p.id === carPart.id) return { ...p, fitted: fittedWith(p, slot.part) };
      if (p.id === motorId) return { ...p, onCar: side };
      // The motor that was on that side before comes off it.
      return p.onCar === side ? (({ onCar: _o, ...rest }) => rest)(p) : p;
    });
    update({ ...l, parts });
    setSelected(motorId ?? carPart.id);
    setMode({ kind: 'select' });
    setNotice(`${slot.name} fitted: ${CAR_PART_HOW[slot.part]} Now ${motorWiresText(parts.find((p) => p.id === motorId))}. Choose where they go under Wires go to.`);
  };
  /** Push a wheel from the catalogue onto one of the car's motors. */
  const fitWheelToCar = (fixtureId: string, part: CarPart) => {
    if (!carPart) return;
    const needs = carPartNeeds(part);
    if (needs && !carFitted(carPart).includes(needs)) return setNotice(`Fit the ${CAR_PART_NAMES[needs].toLowerCase()} first: the wheel goes on its shaft.`);
    const l = withoutFixture(layout, fixtureId);
    update({ ...l, parts: l.parts.map((p) => (p.id === carPart.id ? { ...p, fitted: fittedWith(p, part) } : p)) });
    setSelected(carPart.id);
    setNotice(`${CAR_PART_NAMES[part]}: ${CAR_PART_HOW[part]}${carMissing({ ...carPart, fitted: fittedWith(carPart, part) }).length ? '' : ' The car is built: it can drive.'}`);
  };
  const addPart = (kind: PlaceableKind, sensors = false, fourWheel = false) => {
    if (kind === 'chassis') {
      const existing = layout.parts.find((p) => p.kind === 'chassis');
      if (existing) {
        setSelected(existing.id);
        return setNotice('The robot car is already on the bench.');
      }
      // The bare chassis: its motors are fitted (and wired) as the learner builds it.
      const id = newId(kind);
      // The sensing car: wheel encoders on the two interrupt pins, the ultrasonic sensor on 12 and 13.
      const fitted = sensors ? carSensorPins(board) : undefined;
      update({
        ...layout,
        // Built from the ground up, as a real kit is: it starts as the bare chassis.
        parts: [...layout.parts, { id, kind, row: 0, col: 1, rotation: 0, fitted: ['chassis' as const], ...(fitted ?? {}), ...(fourWheel ? { fourWheel: true } : {}) }],
      });
      setSelected(id);
      setMode({ kind: 'select' });
      const sensing =
        sensors && fitted?.encoders && fitted.sonar
          ? ` It has wheel encoders on pins ${fitted.encoders.left} (left) and ${fitted.encoders.right} (right), and the ultrasonic sensor's TRIG on pin ${fitted.sonar.trig} and ECHO on pin ${fitted.sonar.echo}; a wall stands 50 cm ahead of it.`
          : sensors
            ? ' This board does not have the pins for its encoders and ultrasonic sensor: choose them in its settings.'
            : '';
      setNotice(`${fourWheel ? '4WD robot car' : 'Robot car'}: the bare chassis is on the bench. Add a DC motor or TT motor and fit it from its details (Fit to the robot car), then the wheels, or use the car's own details: ${carSteps(fourWheel).slice(1).map((x) => CAR_PART_NAMES[x].toLowerCase()).join(', ')}.${sensing}`);
      return;
    }
    // On a board with motor terminals a motor goes there first, as on the real robot.
    const terminal = kind === 'dc-motor' ? freeTerminals[0] : undefined;
    if (terminal) {
      const id = newId(kind);
      update({ ...layout, parts: [...layout.parts, { id, kind, row: 0, col: 1, rotation: 0, terminal }] });
      setSelected(id);
      setMode({ kind: 'select' });
      setNotice(`DC motor added to the Motor ${terminal} terminal. The board drives it from pins ${driverPins(terminal)}.`);
      return;
    }
    const spot = firstFreeSpot(layout, kind);
    if (!spot) return setNotice('The breadboard is full. Remove a part to make room.');
    const id = newId(kind);
    update({ ...layout, parts: [...layout.parts, { id, kind, ...spot, ...(kind === 'led' ? { colour: 'red' as const } : {}), ...(kind === 'resistor' ? { ohms: 220 } : {}), ...(kind === 'potentiometer' ? { ohms: 10_000 } : {}) }] });
    setSelected(id);
    setMode({ kind: 'select' });
    setNotice(`${PART_KINDS[kind].name} added. Drag it to move it.`);
  };
  /** Replace a part wholesale (to remove an optional field). */
  const patchWhole = (id: string, next: PlacedPart) => update({ ...layout, parts: layout.parts.map((p) => (p.id === id ? next : p)) });
  const patchPart = (id: string, patch: Partial<PlacedPart>) => update({ ...layout, parts: layout.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const remove = useCallback(() => {
    const l = live.current.layout;
    if (!selected) return;
    const obstacles = obstaclesOf(l);
    if (obstacles.some((o) => o.id === selected)) update({ ...l, obstacles: obstacles.filter((o) => o.id !== selected) });
    // A kit's wires come off with it, and parts fastened to it are unfastened (as with its Remove button).
    else if (l.fixtures?.some((f) => f.id === selected)) removeFixtureRef.current(selected);
    else
      update({
        ...l,
        parts: l.parts.filter((p) => p.id !== selected),
        wires: l.wires.filter((w) => w.id !== selected),
        // Parts fastened to the robot car stay where they were when the car goes.
        ...(l.fixtures ? { fixtures: l.fixtures.map((f) => (f.attachedTo?.fixture === selected ? (({ attachedTo: _a, ...rest }) => ({ ...rest, ...(scene.current?.fixtureShownAt(f.id) ?? {}) }))(f) : f)) } : {}),
      });
    setSelected(null);
  }, [selected, update]);
  /** Turn a part (or the robot car) to face another way; a part needs room for its legs there. */
  const setPartTurn = useCallback(
    (id: string, rotation: PartTurn) => {
      const l = live.current.layout;
      const p = l.parts.find((x) => x.id === id);
      if (!p || p.terminal || p.inTerminal) return;
      // Turned about its middle when there is room, else about its first leg.
      const spot = p.kind === 'chassis' ? { row: p.row, col: p.col } : [turnAboutMiddle(p, rotation), { row: p.row, col: p.col }].find((at) => at.row >= 0 && at.col >= 1 && canPlace(l, { ...p, ...at, rotation }, p.id));
      if (!spot) return setNotice('There is no room to turn it here. Move it first.');
      update({ ...l, parts: l.parts.map((x) => (x.id === id ? { ...x, ...spot, rotation } : x)) });
    },
    [update],
  );
  const rotate = useCallback(() => {
    const l = live.current.layout;
    const p = l.parts.find((x) => x.id === selected);
    const turn45 = (t: number) => ((t + 45 + 180) % 360) - 180;
    const obstacles = obstaclesOf(l);
    if (obstacles.some((o) => o.id === selected)) return update({ ...l, obstacles: obstacles.map((o) => (o.id === selected ? { ...o, turn: turn45(o.turn) } : o)) });
    if (l.fixtures?.some((f) => f.id === selected)) return update({ ...l, fixtures: l.fixtures.map((f) => (f.id === selected ? { ...f, turn: turn45(f.turn) } : f)) });
    if (!p) return;
    setPartTurn(p.id, nextTurn(p.rotation));
  }, [selected, setPartTurn, update]);
  const wireLegTo = (hole: string, pin: string) => {
    const from = freeHoleInStrip(layout, hole);
    if (!from) return setNotice('Every hole in that column is taken. Move the part to a column with a free hole.');
    update({ ...layout, wires: [...layout.wires, { id: newId('wire'), from, to: pin, colour: pin === 'pin:GND' ? WIRE_COLOURS[1] : pin === 'pin:5V' ? WIRE_COLOURS[0] : wireColour }] });
    setNotice(`Wire added from ${from.slice(3)} to ${pin === 'pin:GND' || pin === 'pin:5V' ? pin.slice(4) : `pin ${pin.slice(4)}`}.`);
  };
  /** The circuit the program needs, laid out and wired: from its blocks, or read out of the typed code. */
  const from = source.code ? 'code' : 'blocks';
  const buildFromBlocks = () => {
    const { layout: made, skipped } = buildFromProgram(source, board);
    const kits = made.fixtures ?? [];
    const not = skipped.length ? ` Not on the workbench: ${skipped.join('; ')}.` : '';
    if (made.parts.length === 0 && kits.length === 0)
      return setNotice(
        (from === 'code'
          ? 'No parts found in your code. It looks for pins in calls such as pinMode(13, OUTPUT), digitalRead, analogRead, tone and servo.attach.'
          : 'Your blocks do not use a part yet. Add one that does, such as an LED, a button or a sensor block, then build again.') + not,
      );
    // The room, the notes and Safety mode are the learner's, not the circuit's.
    const { notes, room, safety } = live.current.layout;
    const built: CircuitLayout = { ...made, ...(notes ? { notes } : {}), ...(room ? { room } : {}), ...(safety !== undefined ? { safety } : {}) };
    update(built);
    setSelected(null);
    requestAnimationFrame(() => scene.current?.resetView(true));
    const n = built.parts.length + kits.length;
    setNotice(`Built from your ${from}: ${n} ${n === 1 ? 'part' : 'parts'} and ${built.wires.length} ${built.wires.length === 1 ? 'wire' : 'wires'}, on the pins your ${from === 'code' ? 'code uses' : 'blocks use'}.${not}`);
  };

  // Keyboard: Delete removes, R turns, W wires, Escape cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        if (e.key === 'y' || e.key === 'Y' || e.shiftKey) redo();
        else undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else if (e.key === 'r' || e.key === 'R') rotate();
      else if (e.key === '+' || e.key === '=') scene.current?.zoom(0.8);
      else if (e.key === '-' || e.key === '_') scene.current?.zoom(1.25);
      else if (e.key === '0') scene.current?.resetView();
      else if (e.key === 'f' || e.key === 'F') toggleFullScreen();
      else if (e.key === 'Escape' && fullScreen) toggleFullScreen();
      else if (e.key === 'w' || e.key === 'W') setMode((m) => (m.kind === 'wire' ? { kind: 'select' } : { kind: 'wire', colour: wireColourRef.current }));
      else if (e.key === 'm' || e.key === 'M') {
        setMeasurePts([]);
        setMode((m) => (m.kind === 'measure' ? { kind: 'select' } : { kind: 'measure' }));
      }
      else if (e.key === 'x' || e.key === 'X') setXray((x) => !x);
      else if (e.key === 'Escape') {
        setProbeSlot(null);
        setMode({ kind: 'select' });
        setSelected(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [remove, rotate, undo, redo, toggleFullScreen, fullScreen]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const partState = (id: string) => sim.state.parts[id];
  const labelOf = (id: string) => {
    const kind = layout.parts.find((p) => p.id === id)?.kind;
    return sim.sim.circuit.parts.find((p) => p.id === id)?.label ?? (kind ? PART_KINDS[kind].name : id);
  };
  const pinOptions = boardPinOrder(board);
  // The layout's own checks, then what the simulator finds while it runs (a servo with no power, too much current).
  const benchProblems = [
    ...(sim.source === 'bench' ? sim.problems : sim.problems.filter((p) => p.severity === 'error' && !p.partId)),
    // A robot car still being built cannot drive: say what it still needs.
    ...(carPart && carMissing(carPart).length
      ? [{ message: `The robot car is not finished: fit its ${carMissing(carPart).map((x) => CAR_PART_NAMES[x].toLowerCase()).join(', ')} (select the car to see its building steps, or fit a motor or a wheel from its own details). It cannot drive until then.`, severity: 'warning' as const, partId: carPart.id }]
      : []),
    ...(sim.running && sim.source === 'bench' ? sim.state.problems.map((message) => ({ message, severity: 'warning' as const })) : []),
    // A gripper servo told to close past where the jaws meet presses them together: a real one strains and gets hot.
    ...(sim.running && sim.source === 'bench'
      ? (layout.fixtures ?? [])
          .filter((f) => f.kind === 'servo-arm' && armParts(f).includes('gripper') && (sim.state.parts[`${f.id}:gripper`]?.angle ?? 90) < GRIPPER_CLOSED_DEG - 2)
          .map(() => ({
            message: `The gripper servo is told to go below ${GRIPPER_CLOSED_DEG}°, where the jaws are already closed: a real servo would push against them, strain and get hot. Close the gripper at ${GRIPPER_CLOSED_DEG}° (open is ${GRIPPER_OPEN_DEG}°).`,
            severity: 'warning' as const,
          }))
      : []),
  ];

  // The parts list: every part as a tile with its picture, in the sections of DRAWER_ORDER.
  const partTiles: PartTile[] = [
    // Every board in one section: the one on the bench is pressed; tapping it again puts it away.
    ...boards.map((b): PartTile => {
      const on = boardShown && b.id === board.id;
      const name = b.name.replace(/\s*\(.*\)$/, '').replace(/^Arduino\s+/, '').replace(/\s+2560$/, '');
      return {
        key: `board-${b.id}`,
        name,
        group: 'Boards',
        keywords: ['board', 'microcontroller', b.vendor, b.name, b.family],
        pic: boardPicture(b.id),
        Icon: CircuitBoard,
        testId: `bench-board-${b.id}`,
        disabled: false,
        active: on,
        tip: on ? `Take the ${name} off the bench` : `Put the ${name} on the bench (your program is then for this board)`,
        onAdd: () => (on || b.id === board.id ? toggleBoard() : chooseBoard(b.id)),
      };
    }),
    ...(['half', 'full'] as const).map((size): PartTile => {
      const on = breadboardShown && (layout.breadboardSize ?? 'half') === size;
      const name = size === 'half' ? 'Breadboard 400 holes' : 'Breadboard 830 holes';
      return {
        key: `breadboard-${size}`,
        name,
        group: 'Breadboards',
        keywords: ['breadboard', size, size === 'half' ? 'half size 400' : 'full size 830'],
        pic: builtinThumb(`breadboard-${size}`),
        Icon: SquareDot,
        testId: `bench-breadboard-${size}`,
        disabled: false,
        active: on,
        tip: on ? 'Put the breadboard away' : `Put a ${size === 'half' ? 'half-size (30 columns)' : 'full-size (63 columns)'} breadboard on the bench`,
        onAdd: () => (on ? toggleBreadboard() : breadboardShown ? setBreadboardSize(size) : size === (layout.breadboardSize ?? 'half') ? toggleBreadboard() : setBreadboardSize(size)),
      };
    }),
    // Jumper wires (Dupont, from the tariro-workbench-parts skill): every wire on the bench is one. The tile takes up the Wire tool.
    {
      key: 'jumper-wires',
      name: 'Jumper wires',
      group: 'Breadboards',
      keywords: ['jumper', 'wire', 'dupont', 'cable', 'male', 'female', 'lead'],
      pic: builtinThumb('jumper-wires'),
      Icon: Cable,
      testId: 'bench-add-jumper-wires',
      disabled: sim.running,
      active: mode.kind === 'wire',
      tip: mode.kind === 'wire' ? 'Put the jumper wires down (Esc, or right-click the bench)' : 'Draw a jumper wire: click a hole or pin, then another (W)',
      onAdd: () => setMode(mode.kind === 'wire' ? { kind: 'select' } : { kind: 'wire', colour: wireColour }),
    },
    ...PALETTE_GROUPS.flatMap(([group, items]) =>
      items.map(([kind, Icon, name]): PartTile => {
        const noBoard = kind !== 'servo' && !breadboardShown && needsBreadboard(kind);
        return {
          key: kind,
          name,
          group,
          pic: builtinThumb(kind),
          Icon,
          testId: `bench-add-${kind}`,
          disabled: noBoard,
          tip: kind === 'servo' ? KIT_TIPS.servo : noBoard ? 'Put a breadboard on the bench first' : `Add a ${name.toLowerCase()} to the breadboard`,
          // A servo stands on the table with its own cable and plug, as a real one does (not in the breadboard).
          onAdd: () => (kind === 'servo' ? addFixture('servo') : addPart(kind)),
        };
      }),
    ),
    { key: 'chassis', name: 'Robot car', group: 'Robot cars', keywords: ['2wd', 'chassis', 'robot'], pic: builtinThumb('chassis'), Icon: Bot, testId: 'bench-add-chassis', disabled: false, tip: 'Add a robot car chassis: the board goes on its deck, with two motors', onAdd: () => addPart('chassis') },
    { key: 'sensor-car', name: 'Robot car with sensors', group: 'Robot cars', keywords: ['2wd', 'chassis', 'encoder', 'ultrasonic'], pic: builtinThumb('chassis-sensors'), Icon: Radar, testId: 'bench-add-sensor-car', disabled: false, tip: 'Add a robot car with wheel encoders and an ultrasonic sensor on its front, and a wall in front of it', onAdd: () => addPart('chassis', true) },
    { key: '4wd', name: '4WD robot car', group: 'Robot cars', keywords: ['4wd', 'four wheel', 'four-wheel', 'chassis', 'robot'], pic: builtinThumb('chassis-4wd'), Icon: Bot, testId: 'bench-add-4wd', disabled: false, tip: 'Add a 4WD robot car: four driven wheels, the left pair on Motor A and the right pair on Motor B', onAdd: () => addPart('chassis', false, true) },
    // Catalogue boards that are programmable boards now are in the Boards section above, as boards.
    ...catalogueTiles((e) => insertCustom(catalogueDef(e))).filter((t) => !BOARD_MODELS.has(t.key)),
    ...KITS.map(([kind, Icon, name]): PartTile => ({ key: `kit-${kind}`, name: kind === 'servo-arm' ? 'Servo arm (built)' : name, group: 'Kits', pic: builtinThumb(`kit-${kind}`), Icon, testId: `bench-add-kit-${kind}`, disabled: false, tip: KIT_TIPS[kind], onAdd: () => addFixture(kind) })),
  ];

  /** The robot car's building steps (each fits a part, or takes it off), with the board as the last one. */
  const carBuildSteps = carPart && (
    <>
    {carSteps(carPart.fourWheel).map((part, i) => {
      const fitted = carFitted(carPart).includes(part);
      return (
        <button
          key={part}
          type="button"
          className={`bench-tool${fitted ? ' active' : ''}`}
          onClick={() => toggleCarPart(part)}
          disabled={sim.running}
          aria-pressed={fitted}
          data-tip={fitted ? `Take the ${CAR_PART_NAMES[part].toLowerCase()} off` : CAR_PART_HOW[part]}
          data-testid={`bench-car-part-${part}`}
        >
          {part.startsWith('wheel') ? <CircleDot className="icon" aria-hidden="true" /> : part.startsWith('motor') ? <Cog className="icon" aria-hidden="true" /> : part === 'battery' ? <Zap className="icon" aria-hidden="true" /> : <Bot className="icon" aria-hidden="true" />}
          <span>{CAR_PART_NAMES[part]}</span>
          {fitted ? <Check className="icon bench-fitted" aria-label="fitted" /> : <span className="bench-step">{i + 1}</span>}
        </button>
      );
    })}
    <button
      type="button"
      className={`bench-tool${boardShown && boardOnCar(layout) ? ' active' : ''}`}
      onClick={() => (boardShown ? patchPart(carPart.id, { boardOff: carPart.boardOff ? undefined : true }) : toggleBoard())}
      disabled={sim.running}
      aria-pressed={boardShown && boardOnCar(layout)}
      data-tip={!boardShown ? 'Put the board on the car (the one chosen in Boards)' : boardOnCar(layout) ? 'Take the board off the car, onto the table' : 'Put the board back on the car’s deck'}
      data-testid="bench-car-board"
    >
      <CircuitBoard className="icon" aria-hidden="true" />
      <span>Board on the car</span>
      {boardShown && boardOnCar(layout) ? <Check className="icon bench-fitted" aria-label="on the car" /> : <span className="bench-step">{carSteps(carPart.fourWheel).length + 1}</span>}
    </button>
    </>
  );

  return (
    <div ref={benchRoot} className={`bench${instrumentsOpen ? ' inst-open' : ''}${fullScreen ? ' full' : ''}`} data-testid="workbench" data-full={fullScreen}>
      <div ref={host} className="bench-view" onPointerDown={benchPointerDown} onPointerUp={benchPointerUp} onPointerCancel={() => (tapStart.current = null)} />
      {failed && (
        <p className="bench-failed">
          <TriangleAlert className="icon" aria-hidden="true" />
          The 3D view could not start on this computer ({failed}). The Simulator tab still works.
        </p>
      )}

      {partsOpen ? (
      <aside className="bench-palette" aria-label="Parts">
        <span className="bench-heading bench-heading-row">
          Bench
          <button type="button" className="btn ghost icon-only small" onClick={() => setPartsOpen(false)} aria-label="Close the parts list" data-tip="Close the parts list to see more of the bench" data-testid="bench-parts-close">
            <X className="icon sm" />
          </button>
        </span>
        <input
          type="search"
          className="bench-search"
          value={partQuery}
          onChange={(e) => setPartQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setPartQuery('')}
          placeholder="Search parts…"
          aria-label="Search parts"
          data-testid="bench-part-search"
        />
        <PartsDrawer tiles={partTiles} groups={DRAWER_ORDER} query={partQuery} disabledAll={sim.running} />
        {!searching && carPart && (
          <>
            <span className="bench-heading">Build the robot car</span>
            {carBuildSteps}
          </>
        )}
        {!searching && (
        <>
        <span className="bench-heading">Build the Servo Mini Arm</span>
        {ARM_PARTS.map((part) => {
          const Icon = ARM_PART_ICONS[part];
          const fitted = !!armBeingBuilt && armParts(armBeingBuilt).includes(part);
          return (
            <button
              key={part}
              type="button"
              className={`bench-tool${fitted ? ' active' : ''}`}
              onClick={() => fitArmPart(part)}
              disabled={sim.running || !canFitNow(part)}
              aria-pressed={fitted}
              data-tip={armPartTip(part)}
              data-testid={`bench-arm-part-${part}`}
            >
              <Icon className="icon" aria-hidden="true" />
              <span>{ARM_PART_NAMES[part]}</span>
              {fitted ? <Check className="icon bench-fitted" aria-label="fitted" /> : <span className="bench-step">{ARM_PART_STEPS[part].step}</span>}
            </button>
          );
        })}
        </>
        )}
        <span className="bench-heading">My parts</span>
        <button type="button" className="bench-tool" onClick={() => setCreator({})} disabled={sim.running} data-tip="Make your own part: a sensor, a motor mount, a wheel, an enclosure…" data-testid="bench-part-creator">
          <Component className="icon" aria-hidden="true" />
          <span>Part Creator</span>
        </button>
        {library.filter(({ part: def }) => !searching || partMatches(def.name)).map(({ part: def }) => (
          <button key={def.id} type="button" className="bench-tool" onClick={() => insertCustom(def)} disabled={sim.running} data-tip={`${PART_CATEGORY_NAMES[def.category]}, version ${def.version}: put it on the bench`} data-testid="bench-add-custom">
            <Box className="icon" aria-hidden="true" />
            <span>{def.name}</span>
          </button>
        ))}
        <span className="bench-heading">Tools</span>
        <button
          type="button"
          className={`bench-tool ${instrumentsOpen ? 'active' : ''}`}
          onClick={() => {
            setInstrumentsOpen((o) => !o);
            setProbeSlot(null);
          }}
          aria-pressed={instrumentsOpen}
          data-tip="Multimeter, oscilloscope and logic view"
          data-testid="bench-tool-instruments"
        >
          <Gauge className="icon" aria-hidden="true" />
          <span>Instruments</span>
        </button>
        <button type="button" className={`bench-tool ${mode.kind === 'select' ? 'active' : ''}`} onClick={() => setMode({ kind: 'select' })} aria-pressed={mode.kind === 'select'} data-tip="Select and drag parts" data-keys="Esc" data-testid="bench-tool-select">
          <MousePointer2 className="icon" aria-hidden="true" />
          <span>Select</span>
        </button>
        <button
          type="button"
          className={`bench-tool ${mode.kind === 'wire' ? 'active' : ''}`}
          onClick={() => setMode(mode.kind === 'wire' ? { kind: 'select' } : { kind: 'wire', colour: wireColour })}
          aria-pressed={mode.kind === 'wire'}
          disabled={sim.running}
          data-tip="Draw a jumper wire: click a hole or pin, then another. Right-click the bench to put it down"
          data-keys="W"
          data-testid="bench-tool-wire"
        >
          <Cable className="icon" aria-hidden="true" />
          <span>Wire</span>
        </button>
        {mode.kind === 'wire' && (
          <div className="bench-swatches" role="radiogroup" aria-label="Wire colour">
            {WIRE_COLOURS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={c === wireColour} aria-label={WIRE_NAMES[c]} className={`swatch ${c === wireColour ? 'on' : ''}`} style={{ background: c }} onClick={() => setWireColour(c)} />
            ))}
          </div>
        )}
        <button
          type="button"
          className={`bench-tool ${mode.kind === 'measure' ? 'active' : ''}`}
          onClick={() => {
            setMeasurePts([]);
            setMode(mode.kind === 'measure' ? { kind: 'select' } : { kind: 'measure' });
          }}
          aria-pressed={mode.kind === 'measure'}
          data-tip="Measure: click two points on the bench to see how far apart they are"
          data-keys="M"
          data-testid="bench-tool-measure"
        >
          <Ruler className="icon" aria-hidden="true" />
          <span>Measure</span>
        </button>
        <button
          type="button"
          className={`bench-tool ${mode.kind === 'note' ? 'active' : ''}`}
          onClick={() => {
            setNotePending(null);
            setMode(mode.kind === 'note' ? { kind: 'select' } : { kind: 'note' });
          }}
          aria-pressed={mode.kind === 'note'}
          data-tip="Pin a note to the bench: a step, a hint, what goes where"
          data-testid="bench-tool-note"
        >
          <StickyNote className="icon" aria-hidden="true" />
          <span>Note</span>
        </button>
        <span className="bench-heading">This bench</span>
        <button type="button" className={`bench-tool ${roomOpen ? 'active' : ''}`} onClick={() => setRoomOpen((o) => !o)} aria-pressed={roomOpen} data-tip="The room: how bright it is and how wet the soil is, for every sensor" data-testid="bench-tool-room">
          <Sun className="icon" aria-hidden="true" />
          <span>Room</span>
        </button>
        <button
          type="button"
          className={`bench-tool ${layout.safety === false ? 'active warn' : ''}`}
          onClick={() => update({ ...live.current.layout, safety: live.current.layout.safety === false ? true : false })}
          aria-pressed={layout.safety === false}
          data-tip={layout.safety === false ? 'Safety mode is off: parts pushed too far burn out, as real ones do. Click to turn it on' : 'Safety mode is on: too much current is only a warning. Click to turn it off and let parts burn out'}
          data-testid="bench-tool-safety"
        >
          {layout.safety === false ? <ShieldOff className="icon" aria-hidden="true" /> : <Shield className="icon" aria-hidden="true" />}
          <span>{layout.safety === false ? 'Safety off' : 'Safety on'}</span>
        </button>
        <button type="button" className="bench-tool" onClick={() => setShopOpen(true)} data-tip="Build it for real: the parts on this bench, and the Tariro kits that have them" data-testid="bench-tool-shop">
          <ShoppingCart className="icon" aria-hidden="true" />
          <span>Build it for real</span>
        </button>
      </aside>
      ) : (
        <button type="button" className="btn small bench-reopen left" onClick={() => setPartsOpen(true)} aria-label="Parts" data-tip="Open the parts list" data-testid="bench-parts-open">
          <PanelLeftOpen className="icon sm" />
          <span className="bench-reopen-label">Parts</span>
        </button>
      )}

      <div className={`bench-top${partsOpen ? '' : ' shifted'}${propsOpen && !instrumentsOpen ? ' props-open' : ''}`} role="toolbar" aria-label="Bench">
        {sim.running ? (
          <button type="button" className="btn small primary bench-run" onClick={sim.stop} data-testid="bench-stop">
            <Square className="icon sm" fill="currentColor" />
            Stop
          </button>
        ) : (
          <button type="button" className="btn small primary bench-run" onClick={() => void sim.start()} disabled={!sim.canRun} data-tip={blocked ?? sim.problems.find((p) => p.severity === 'error' && !p.check)?.message ?? `Run the ${from} on this circuit`} data-testid="bench-run">
            <Play className="icon sm" fill="currentColor" />
            Run
          </button>
        )}
        <span className="tb-sep bench-run-sep" />
        <button type="button" className="btn small ghost icon-only" onClick={undo} disabled={sim.running || !canUndo} aria-label="Undo" data-tip="Undo" data-keys="Ctrl+Z" data-testid="bench-undo">
          <Undo2 className="icon sm" />
        </button>
        <button type="button" className="btn small ghost icon-only" onClick={redo} disabled={sim.running || !canRedo} aria-label="Redo" data-tip="Redo" data-keys="Ctrl+Y" data-testid="bench-redo">
          <Redo2 className="icon sm" />
        </button>
        <span className="tb-sep" />
        <button type="button" className="btn small ghost" onClick={buildFromBlocks} disabled={sim.running} data-tip={`Lay out the parts your ${from} ${from === 'code' ? 'uses' : 'use'}, with their wires`} data-testid="bench-build">
          <Wand2 className="icon sm" />
          <span className="bench-top-label">Build from {from}</span>
        </button>
        <select
          className="bench-quality"
          value={quality}
          onChange={(e) => {
            const q = e.target.value as BenchQuality;
            setQuality(q);
            scene.current?.setQuality(q);
          }}
          aria-label="Display quality"
          data-tip="Display quality: Low is quicker on slower computers (no shadows), High is sharpest"
          data-testid="bench-quality"
        >
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
        <button
          type="button"
          className="btn small ghost icon-only"
          onClick={() => {
            update(emptyLayout());
            setSelected(null);
          }}
          disabled={sim.running || (layout.parts.length === 0 && layout.wires.length === 0 && !layout.fixtures?.length)}
          aria-label="Clear the bench"
          data-tip="Clear the bench"
          data-testid="bench-clear"
        >
          <Trash2 className="icon sm" />
        </button>
      </div>

      {!instrumentsOpen && (
        <div className={`bench-view-tools${propsOpen ? ' props-open' : ''}${viewToolsOpen ? ' open' : ''}`} role="toolbar" aria-label="View" data-testid="bench-view-tools">
          <button
            type="button"
            className={`btn small ghost icon-only bench-view-toggle${viewToolsOpen ? ' on' : ''}`}
            onClick={() => setViewToolsOpen((o) => !o)}
            aria-expanded={viewToolsOpen}
            aria-label={viewToolsOpen ? 'Fold the view tools' : 'View tools: zoom, front, top, side, 3D, X-ray'}
            data-tip={viewToolsOpen ? 'Fold the view tools away' : 'View tools: zoom, front, top, side, 3D, X-ray, picture'}
            data-testid="bench-view-toggle"
          >
            {viewToolsOpen ? <X className="icon sm" /> : <Box className="icon sm" />}
          </button>
          <button
            type="button"
            className="btn small ghost icon-only"
            onClick={toggleFullScreen}
            aria-pressed={fullScreen}
            aria-label={fullScreen ? 'Leave full screen' : 'Full screen'}
            data-tip={fullScreen ? 'Leave full screen' : 'Full screen: the bench fills the screen'}
            data-keys="F"
            data-testid="bench-full-screen"
          >
            {fullScreen ? <Minimize className="icon sm" /> : <Maximize className="icon sm" />}
          </button>
          <span className="bench-view-sep" />
          <button type="button" className="btn small ghost icon-only" onClick={() => scene.current?.zoom(0.8)} aria-label="Zoom in" data-tip="Zoom in" data-keys="+" data-testid="bench-zoom-in">
            <ZoomIn className="icon sm" />
          </button>
          <button type="button" className="btn small ghost icon-only" onClick={() => scene.current?.zoom(1.25)} aria-label="Zoom out" data-tip="Zoom out" data-keys="−" data-testid="bench-zoom-out">
            <ZoomOut className="icon sm" />
          </button>
          <button type="button" className="btn small ghost icon-only" onClick={() => scene.current?.resetView()} aria-label="Fit the bench in view" data-tip="Fit everything in view" data-keys="0" data-testid="bench-view-fit">
            <LocateFixed className="icon sm" />
          </button>
          <span className="bench-view-sep" />
          {VIEWS.map(([v, label, tip]) => (
            <button key={v} type="button" className="btn small ghost bench-view-btn" onClick={() => scene.current?.setView(v)} data-tip={tip} data-testid={`bench-view-${v}`}>
              {label}
            </button>
          ))}
          <span className="bench-view-sep" />
          <button type="button" className={`btn small ghost icon-only${xray ? ' on' : ''}`} onClick={() => setXray((x) => !x)} aria-pressed={xray} aria-label="X-ray" data-tip="X-ray: see through parts and boards to the wires and holes behind them" data-keys="X" data-testid="bench-xray">
            <Eye className="icon sm" />
          </button>
          <button type="button" className={`btn small ghost icon-only${schematicOpen ? ' on' : ''}`} onClick={() => setSchematicOpen((o) => !o)} aria-pressed={schematicOpen} aria-label="Schematic" data-tip="The schematic of this bench, beside it" data-testid="bench-schematic-toggle">
            <CircuitBoard className="icon sm" />
          </button>
          <button
            type="button"
            className="btn small ghost icon-only"
            onClick={() => {
              const png = scene.current?.snapshot();
              if (png) void window.studio.media.save('workbench.png', png).then((r) => r && 'path' in r && setNotice(`Picture saved: ${r.path}`));
            }}
            aria-label="Save a picture of the bench"
            data-tip="Save a picture of the bench (PNG), for a worksheet or a report"
            data-testid="bench-snapshot"
          >
            <Camera className="icon sm" />
          </button>
        </div>
      )}

      {hasCar && (
        <div className={`bench-obstacles${partsOpen ? '' : ' shifted'}`} role="toolbar" aria-label="Obstacles" data-testid="bench-obstacles">
          <span className="bench-obstacles-label">Obstacles</span>
          {OBSTACLE_KINDS.map(([kind, Icon, name]) => (
            <button
              key={kind}
              type="button"
              className="btn small ghost"
              onClick={() => addObstacle(kind)}
              disabled={obstacleCount >= 20}
              aria-label={`Add a ${name.toLowerCase()}`}
              data-tip={`Put a ${name.toLowerCase()} in front of the car. Drag it anywhere, even while the car drives`}
              data-testid={`bench-add-obstacle-${kind}`}
            >
              <Icon className="icon sm" aria-hidden="true" />
              <span className="bench-obstacles-name">{name}</span>
            </button>
          ))}
          <button type="button" className="btn small ghost icon-only" onClick={() => update({ ...live.current.layout, obstacles: [] })} disabled={obstacleCount === 0} aria-label="Clear obstacles" data-tip="Take every obstacle off the table" data-testid="bench-clear-obstacles">
            <Trash2 className="icon sm" />
          </button>
        </div>
      )}

      {!propsOpen && !instrumentsOpen && (
        <button type="button" className="btn small bench-reopen right" onClick={() => setPropsOpen(true)} aria-label="Details" data-tip="Open the details panel" data-testid="bench-props-open">
          <PanelLeftOpen className="icon sm flip" />
          <span className="bench-reopen-label">Details</span>
        </button>
      )}
      <aside className="bench-props" aria-label="Properties" data-testid="bench-props" hidden={!propsOpen}>
        {propsOpen && <BurntBanner sim={sim} inline />}
        <button type="button" className="btn ghost icon-only small bench-props-close" onClick={() => setPropsOpen(false)} aria-label="Close the details panel" data-tip="Close the details panel to see more of the bench" data-testid="bench-props-close">
          <X className="icon sm" />
        </button>
        {part ? (
          <>
            <h3>{labelOf(part.id)}</h3>
            <p className="bench-muted">
              {part.kind === 'chassis' ? (
                'Carries the board on its deck. The left motor is Motor A and the right one Motor B; the ball caster is at the front.'
              ) : part.terminal ? (
                `${carSideOf(layout, part) ? `The car's ${carSideOf(layout, part) === 'A' ? 'left' : 'right'} motor. ` : ''}Wires in the Motor ${part.terminal} terminal, driven by pins ${driverPins(part.terminal)}`
              ) : (
                <>
                  First leg in hole {ROWS[part.row]}
                  {part.col}
                  {part.rotation ? `, turned ${part.rotation}°` : ''}
                </>
              )}
            </p>
            {part.kind === 'dc-motor' && motorTerminals(board).length > 0 && (
              <label className="bench-field">
                Wires go to
                <select
                  value={part.terminal ?? ''}
                  disabled={sim.running}
                  data-testid="bench-motor-terminal"
                  onChange={(e) => {
                    const t = e.target.value as 'A' | 'B' | '';
                    if (t) return patchPart(part.id, { terminal: t });
                    const spot = firstFreeSpot({ ...layout, parts: layout.parts.filter((p) => p.id !== part.id) }, 'dc-motor');
                    if (!spot) return setNotice('The breadboard is full. Remove a part to make room.');
                    update({ ...layout, parts: layout.parts.map((p) => (p.id === part.id ? { id: p.id, kind: p.kind, ...spot, ...(p.onCar ? { onCar: p.onCar } : {}) } : p)) });
                  }}
                >
                  {motorTerminals(board).map((m) => (
                    <option key={m} value={m} disabled={m !== part.terminal && !freeTerminals.includes(m)}>
                      Motor {m} terminal (pins {driverPins(m)})
                    </option>
                  ))}
                  <option value="">Breadboard holes</option>
                </select>
              </label>
            )}
            {part.kind === 'dc-motor' && carPart && (
              <CarMotorFit
                car={carPart}
                side={carSideOf(layout, part)}
                taken={(['A', 'B'] as const).filter((x) => !!carMotorOn(layout, x))}
                disabled={sim.running}
                onFit={(side) => fitMotorToCar({ partId: part.id }, side)}
                onTakeOff={() => {
                  const slot = carMotorSlots(carPart.fourWheel).find((m) => m.side === carSideOf(layout, part));
                  if (slot) toggleCarPart(slot.part);
                }}
              />
            )}
            {part.kind === 'chassis' && (
              <fieldset className="bench-joint" data-testid="bench-car-build">
                <legend>Build it</legend>
                {carBuildSteps}
              </fieldset>
            )}
            {part.kind === 'led' && (
              <label className="bench-field">
                Colour
                <select value={part.colour ?? 'red'} onChange={(e) => patchPart(part.id, { colour: e.target.value as (typeof COLOURS)[number] })} disabled={sim.running}>
                  {COLOURS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(part.kind === 'resistor' || part.kind === 'potentiometer') && (
              <label className="bench-field">
                Resistance
                <select value={part.ohms ?? (part.kind === 'resistor' ? 220 : 10_000)} onChange={(e) => patchPart(part.id, { ohms: Number(e.target.value) })} disabled={sim.running} data-testid="bench-ohms">
                  {(part.kind === 'resistor' ? OHMS : POT_OHMS).map((o) => (
                    <option key={o} value={o}>
                      {formatOhms(o)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {part.kind === 'ir-obstacle' && (
              <label className="bench-field">
                Range (its trimmer): {part.rangeCm ?? 15} cm
                <input type="range" min={2} max={30} value={part.rangeCm ?? 15} onChange={(e) => patchPart(part.id, { rangeCm: Number(e.target.value) })} disabled={sim.running} aria-label="Detection range" data-testid="bench-range" />
              </label>
            )}
            {part.kind === 'speed-sensor' && (
              <label className="bench-field">
                Slots in the disc
                <select value={part.slots ?? 20} onChange={(e) => patchPart(part.id, { slots: Number(e.target.value) })} disabled={sim.running} data-testid="bench-slots">
                  {[1, 10, 20, 30, 40].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Readings id={part.id} sim={sim} />
            {part.kind === 'chassis' && (
              <fieldset className="bench-encoders" data-testid="bench-encoders">
                <legend>Wheel encoders</legend>
                <p className="bench-muted">Slotted discs on the wheels with a light gate each. In the simulator they pulse as the wheels really turn; the board counts them when it runs the compiled program.</p>
                {(['left', 'right'] as const).map((side) => (
                  <label key={side} className="bench-field">
                    {side === 'left' ? 'Left wheel (Motor A) to pin' : 'Right wheel (Motor B) to pin'}
                    <select
                      value={part.encoders?.[side] ?? ''}
                      disabled={sim.running}
                      data-testid={`bench-enc-${side}`}
                      onChange={(e) => {
                        const now = part.encoders ?? { left: '', right: '', slots: 20 };
                        const next = { ...now, [side]: e.target.value };
                        const { encoders: _old, ...rest } = part;
                        void _old;
                        patchWhole(part.id, next.left || next.right ? { ...rest, encoders: next } : rest);
                      }}
                    >
                      <option value="">No encoder</option>
                      {board.pins.digital.map((pin) => (
                        <option key={pin} value={String(pin)}>
                          pin {pin}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {part.encoders && (
                  <label className="bench-field">
                    Slots in each disc
                    <input type="number" min={1} max={200} value={part.encoders.slots} disabled={sim.running} onChange={(e) => patchWhole(part.id, { ...part, encoders: { ...part.encoders!, slots: Math.min(200, Math.max(1, Math.round(Number(e.target.value) || 20))) } })} data-testid="bench-enc-slots" />
                  </label>
                )}
              </fieldset>
            )}
            {part.kind === 'chassis' && (
              <fieldset className="bench-encoders" data-testid="bench-sonar">
                <legend>Ultrasonic sensor on the front</legend>
                <p className="bench-muted">An HC-SR04 on the bumper, looking ahead. Its VCC and GND go to 5V and GND; with it, a wall stands 50 cm ahead of the car.</p>
                {(['trig', 'echo'] as const).map((leg) => (
                  <label key={leg} className="bench-field">
                    {leg === 'trig' ? 'TRIG to pin' : 'ECHO to pin'}
                    <select
                      value={part.sonar?.[leg] ?? ''}
                      disabled={sim.running}
                      data-testid={`bench-sonar-${leg}`}
                      onChange={(e) => {
                        const next = { ...(part.sonar ?? { trig: '', echo: '' }), [leg]: e.target.value };
                        const { sonar: _old, ...rest } = part;
                        void _old;
                        patchWhole(part.id, next.trig || next.echo ? { ...rest, sonar: next } : rest);
                      }}
                    >
                      <option value="">No sensor</option>
                      {board.pins.digital.map((pin) => (
                        <option key={pin} value={String(pin)}>
                          pin {pin}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </fieldset>
            )}
            {part.kind !== 'chassis' && (
              <details className="bench-teacher">
                <summary>For teachers: practice fault</summary>
                <label className="bench-field">
                  Fault
                  <select
                    value={part.fault ?? ''}
                    disabled={sim.running}
                    data-testid="bench-fault"
                    onChange={(e) => {
                      const { fault: _f, ...rest } = part;
                      void _f;
                      const v = e.target.value as '' | 'open' | 'short';
                      update({ ...layout, parts: layout.parts.map((p) => (p.id === part.id ? { ...rest, ...(v ? { fault: v } : {}) } : p)) });
                    }}
                  >
                    <option value="">None (works)</option>
                    <option value="open">Broken inside (no current flows)</option>
                    <option value="short">Shorted (its legs joined inside)</option>
                  </select>
                </label>
                <p className="bench-muted">It looks the same, and the circuit check says nothing: learners find it by measuring.</p>
              </details>
            )}
            {sim.running && <Operate part={part} sim={sim} />}
            <ul className="bench-legs">
              {PART_KINDS[part.kind].legs.map((leg, i) => {
                const hole = legHoles(part)?.[i];
                return (
                  <li key={leg.name}>
                    <span>
                      {hole?.startsWith('pin:') ? (
                        <>
                          <b>{leg.name}</b> in {motorTerminalName(hole.slice(4))}
                        </>
                      ) : (
                        <>
                          <b>{leg.name}</b> in {hole?.slice(3)}: {nodeName(board, hole ? sim.nodeAt(hole) : undefined, hole ? sim.linksOn(sim.nodeAt(hole) ?? '') : 0)}
                        </>
                      )}
                    </span>
                    {hole && !hole.startsWith('pin:') && !sim.running && boardShown && (
                      <select value="" onChange={(e) => e.target.value && wireLegTo(hole, e.target.value)} aria-label={`Wire ${leg.name} to a board pin`} data-testid={`bench-wire-leg-${i}`}>
                        <option value="">Wire to…</option>
                        {pinOptions.map((p) => (
                          <option key={p} value={`pin:${p}`}>
                            {p === '5V' || p === 'GND' ? p : `pin ${p}`}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="bench-actions">
              {part.kind === 'chassis' && (
                <button type="button" className="btn small" onClick={() => scene.current?.resetCar()} data-tip="Pick the car up and put it back where it started" data-testid="bench-car-reset">
                  <RotateCcw className="icon sm" />
                  Put the car back
                </button>
              )}
              {!part.terminal && (
                <Orientation turn={part.rotation / 90} onTurn={(q) => setPartTurn(part.id, ((q * 90) % 360) as PartTurn)} disabled={sim.running} turnTestId="bench-rotate" what={part.kind === 'chassis' ? 'car' : 'part'} />
              )}
              <button type="button" className="btn small" onClick={remove} disabled={sim.running} data-keys="Delete" data-tip="Remove it from the bench" data-testid="bench-delete">
                <Trash2 className="icon sm" />
                Remove
              </button>
            </div>
          </>
        ) : fixture ? (
          <>
            <h3>{fixture.kind === 'custom' ? (customPartOf(layout, fixture)?.name ?? 'Missing part') : KIT_NAMES[fixture.kind]}</h3>
            <p className="bench-muted" data-testid="bench-kit-help">
              {fixture.kind === 'custom'
                ? customHelp(customPartOf(layout, fixture))
                : fixture.kind === 'servo-arm'
                ? 'Four servos: base, shoulder, elbow and gripper. Drag a servo onto the blue PCA9685 board to plug its cable into the nearest channel; drag the cable off the board to unplug it. While your program runs each servo follows its channel.'
                : fixture.kind === 'pca9685'
                  ? `16-channel servo driver at I²C address 0x40. Wire GND to GND, VCC to 5V, SDA and SCL to ${boardName}'s SDA and SCL${board.pins.i2c ? ` (pins ${board.pins.i2c.sda} and ${board.pins.i2c.scl})` : ''}. The servos take their power from the V+ screw terminal: wire a battery pack there.`
                  : fixture.kind === 'servo'
                    ? 'An MG90S micro servo. Drag its plug onto the blue PCA9685 board, or with the Wire tool run jumper wires from its plug to the board: brown to GND, red to 5V, orange to a pin. While your program runs it turns where it is told, if it has power.'
                    : 'Four AA cells, 6 V. Wire its red + to the PCA9685’s V+ screw terminal and its black − to the GND one: the servos take their power from it, never from the board.'}
            </p>
            {fixture.kind === 'custom' && fixture.part === CATALOGUE_TT_MOTOR && (
              <CarMotorFit
                car={carPart}
                side={undefined}
                taken={(['A', 'B'] as const).filter((x) => !!carMotorOn(layout, x))}
                disabled={sim.running}
                onFit={(side) => fitMotorToCar({ fixtureId: fixture.id }, side)}
                onTakeOff={() => undefined}
              />
            )}
            {fixture.kind === 'custom' && fixture.part === CATALOGUE_TT_MOTOR && !carPart && <p className="bench-muted">Put a robot car on the bench to fit this motor to it.</p>}
            {fixture.kind === 'custom' && fixture.part === CATALOGUE_WHEEL && <CarWheelFit car={carPart} disabled={sim.running} onFit={(w) => fitWheelToCar(fixture.id, w)} />}
            {fixture.kind === 'servo' && (
              <fieldset className="bench-joint" data-testid="bench-joint-servo">
                <legend>Its plug</legend>
                <p className={`bench-plug-status${fixture.lead ? ' on' : ''}`} data-testid="bench-joint-servo-status">
                  {fixture.lead ? `Plugged into ${plugText(fixture.lead)}` : layout.wires.some((w) => w.from.startsWith(`fx:${fixture.id}:`) || w.to.startsWith(`fx:${fixture.id}:`)) ? 'Wired with jumper wires' : 'Not plugged in: drag it onto the blue board'}
                </p>
                {fixtures.some((f) => f.kind === 'pca9685') && (
                  <label className="bench-field inline">
                    Plugged into
                    <select value={plugValue(fixture.lead ?? '')} onChange={(e) => plugServo(fixture.id, 'servo', e.target.value)} disabled={sim.running} aria-label="Servo plugged into" data-testid="bench-joint-servo-lead">
                      <option value="">Not plugged in</option>
                      {channelOptions()}
                    </select>
                  </label>
                )}
                <div className="bench-actions">
                  {fixtures.some((f) => f.kind === 'pca9685') && (
                    <button type="button" className="btn small" onClick={() => {
                      setMode({ kind: 'plug', armId: fixture.id, joint: 'servo' });
                      setNotice('Servo\'s plug is in your hand: click the blue PCA9685 board to plug it in.');
                    }} disabled={sim.running} data-testid="bench-joint-servo-plug">
                      <Cable className="icon sm" />
                      {fixture.lead ? 'Move plug' : 'Pick up plug'}
                    </button>
                  )}
                  {fixture.lead && (
                    <button type="button" className="btn small ghost" onClick={() => plugServo(fixture.id, 'servo', '')} disabled={sim.running} data-testid="bench-joint-servo-unplug">
                      Unplug
                    </button>
                  )}
                </div>
                <label className="bench-field inline">
                  <input type="range" min={0} max={180} value={fixture.angle ?? 90} onChange={(e) => patchFixture(fixture.id, { angle: Number(e.target.value) })} aria-label="Servo angle" />
                  <span className="bench-num">{fixture.angle ?? 90}°</span>
                </label>
              </fieldset>
            )}
            {fixture.kind === 'custom' && customPartOf(layout, fixture) && (
              <CustomPartPanel
                def={customPartOf(layout, fixture)!}
                id={fixture.id}
                sim={sim}
                instrument={fixture.instrument}
                onInstrument={(next) => patchFixture(fixture.id, { instrument: next })}
                onEdit={() => setCreator({ initial: customPartOf(layout, fixture)!, editing: true })}
                newer={[...library.map((e) => e.part), ...CATALOGUE_DEFS].find((p) => p.id === fixture.part && compareVersions(p.version, customPartOf(layout, fixture)!.version) > 0)}
                onUpdate={updateCustom}
                plug={
                  customPartOf(layout, fixture)!.plug
                    ? {
                        holes: fixture.holes,
                        cols: breadboardCols,
                        breadboard: showsBreadboard(layout),
                        onPlug: (first) => plugCustom(fixture.id, first),
                        onUnplug: () => dropFixtureField(fixture.id, 'holes'),
                      }
                    : undefined
                }
                fasten={{
                  attachedTo: fixture.attachedTo,
                  targets: fastenTargets(fixture.id),
                  onFasten: (to) => fastenCustom(fixture.id, to),
                  onUnfasten: () => dropFixtureField(fixture.id, 'attachedTo'),
                }}
                disabled={sim.running}
              />
            )}
            {fixture.kind !== 'servo-arm' && !(fixture.kind === 'servo' && fixture.lead) && fixturePins(layout, fixture).length > 0 && (
              <fieldset className="bench-joint" data-testid="bench-kit-pins">
                <legend>Wiring</legend>
                <ul className="bench-arm-parts">
                  {kitWiring(fixture).map((w) => (
                    <li key={w.pin}>
                      <span>{w.label}</span>
                      <span className={w.to.length ? '' : 'bench-muted'}>{w.to.length ? `→ ${w.to.join(', ')}` : 'not wired'}</span>
                    </li>
                  ))}
                </ul>
                <p className="bench-muted">Use the Wire tool (W): click one of its pins, then where the wire goes.</p>
              </fieldset>
            )}
            {fixture.kind === 'pca9685' && (
              <fieldset className="bench-joint" data-testid="bench-kit-address">
                <legend>I²C address 0x{(fixture.address ?? 0x40).toString(16)}</legend>
                <div className="bench-jumpers">
                  {[0, 1, 2, 3, 4, 5].map((bit) => {
                    const bits = (fixture.address ?? 0x40) - 0x40;
                    return (
                      <label key={bit} className="check" data-tip={`Close the A${bit} solder jumper: adds ${1 << bit} to the address`}>
                        <input type="checkbox" checked={((bits >> bit) & 1) === 1} disabled={sim.running} onChange={() => patchFixture(fixture.id, { address: 0x40 + (bits ^ (1 << bit)) })} data-testid={`bench-kit-a${bit}`} />A{bit}
                      </label>
                    );
                  })}
                </div>
                <p className="bench-muted">Each PCA9685 needs its own address: 0x40 with no jumpers closed, A0 adds 1, A1 adds 2, A2 adds 4. Your blocks pick the board by its address.</p>
              </fieldset>
            )}
            {fixture.kind === 'pca9685' && (
              <>
                {fixtures.some((f) => f.kind === 'servo-arm') && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => update({ ...layout, fixtures: fixtures.map((f) => (f.kind === 'servo-arm' ? { ...f, joints: PCA_ARM_JOINTS } : f)) })}
                    disabled={sim.running || fixtures.every((f) => f.kind !== 'servo-arm' || JSON.stringify(f.joints) === JSON.stringify(PCA_ARM_JOINTS))}
                    data-testid="bench-kit-plug-arm"
                  >
                    <Cable className="icon sm" />
                    Plug the arm's servos into channels 0–3
                  </button>
                )}
              </>
            )}
            {fixture.kind === 'servo-arm' && (
              <fieldset className="bench-joint" data-testid="bench-arm-parts">
                <legend>
                  Parts fitted: {armParts(fixture).length} of {ARM_PARTS.length}
                </legend>
                <ul className="bench-arm-parts">
                  {ARM_PARTS.filter((p) => armParts(fixture).includes(p)).map((p) => (
                    <li key={p}>
                      <span>
                        <span className="bench-step">{ARM_PART_STEPS[p].step}</span> {ARM_PART_NAMES[p]}
                      </span>
                      {canRemoveArmPart(fixture, p) && (
                        <button type="button" className="btn small ghost" onClick={() => patchFixture(fixture.id, { parts: armParts(fixture).filter((q) => q !== p) })} disabled={sim.running} data-testid={`bench-arm-remove-${p}`}>
                          Take off
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {armParts(fixture).length < ARM_PARTS.length && <p className="bench-muted">Fit the rest from Build the Servo Mini Arm in the parts list, in the order of the assembly sheet.</p>}
              </fieldset>
            )}
            {fixture.kind === 'servo-arm' && !JOINT_NAMES.some(([name]) => armParts(fixture).includes(JOINT_SERVO[name])) && <p className="bench-muted">Fit a servo to choose where its lead goes.</p>}
            {fixture.kind === 'servo-arm' &&
              JOINT_NAMES.filter(([name]) => armParts(fixture).includes(JOINT_SERVO[name])).map(([name, label]) => {
                const j = (fixture.joints ?? DEFAULT_ARM_JOINTS)[name];
                const setJoint = (patch: Partial<typeof j>) => patchFixture(fixture.id, { joints: { ...(fixture.joints ?? DEFAULT_ARM_JOINTS), [name]: { ...j, ...patch } } });
                return (
                  <fieldset key={name} className={`bench-joint${focusPart === JOINT_SERVO[name] ? ' focus' : ''}`} data-testid={`bench-joint-${name}`}>
                    <legend>{label} servo</legend>
                    <p className={`bench-plug-status${j.pin ? ' on' : ''}`} data-testid={`bench-joint-${name}-status`}>
                      {parseChannelPlug(j.pin)
                        ? `Plugged into ${plugText(j.pin)}`
                        : j.pin
                          ? `Plugged into pin ${j.pin}`
                          : layout.wires.some((w) => [w.from, w.to].some((end) => end.startsWith(`fx:${fixture.id}:${ARM_PLUG_LETTER[name]}`)))
                            ? 'Wired with jumper wires'
                            : 'Not plugged in: drag it onto the blue board, or wire its plug'}
                    </p>
                    <label className="bench-field inline">
                      Plugged into
                      <select value={plugValue(j.pin)} onChange={(e) => plugServo(fixture.id, name, e.target.value)} disabled={sim.running} aria-label={`${label} servo lead`} data-testid={`bench-joint-${name}-lead`}>
                        <option value="">Not plugged in</option>
                        {channelOptions()}
                        {/^\d|^A/.test(j.pin) && <option value={j.pin}>Pin {j.pin} (from an older project)</option>}
                      </select>
                    </label>
                    <div className="bench-actions">
                      {fixtures.some((f) => f.kind === 'pca9685') && (
                        <button type="button" className="btn small" onClick={() => {
                          setMode({ kind: 'plug', armId: fixture.id, joint: name });
                          setNotice(`${label} servo's plug in your hand: click a channel on the PCA9685 to push it on (Esc puts it down).`);
                        }} disabled={sim.running} data-testid={`bench-joint-${name}-plug`}>
                          <Cable className="icon sm" />
                          {j.pin ? 'Move plug' : 'Pick up plug'}
                        </button>
                      )}
                      {j.pin && (
                        <button type="button" className="btn small ghost" onClick={() => plugServo(fixture.id, name, '')} disabled={sim.running} data-testid={`bench-joint-${name}-unplug`}>
                          Unplug
                        </button>
                      )}
                    </div>
                    <label className="bench-field inline">
                      <input type="range" min={0} max={180} value={j.angle} onChange={(e) => setJoint({ angle: Number(e.target.value) })} aria-label={`${label} angle`} />
                      <span className="bench-num">{j.angle}°</span>
                    </label>
                  </fieldset>
                );
              })}
            <div className="bench-actions">
              <button type="button" className="btn small" onClick={() => patchFixture(fixture.id, { turn: ((fixture.turn + 45 + 180) % 360) - 180 })} disabled={!!fixture.holes?.length} data-tip={fixture.holes?.length ? 'In the breadboard it lies along its row: pull it out to turn it' : undefined} data-keys="R" data-testid="bench-kit-turn">
                <RotateCw className="icon sm" />
                Turn 45°
              </button>
              <button type="button" className="btn small" onClick={() => removeFixture(fixture.id)} disabled={sim.running} data-keys="Delete" data-testid="bench-kit-remove">
                <Trash2 className="icon sm" />
                Remove
              </button>
            </div>
          </>
        ) : obstacle ? (
          <>
            <h3>{OBSTACLE_NAMES[obstacle.kind]}</h3>
            <p className="bench-muted" data-testid="bench-obstacle-help">
              {OBSTACLE_SIZE[obstacle.kind].w / 10} × {OBSTACLE_SIZE[obstacle.kind].d / 10} cm, {OBSTACLE_SIZE[obstacle.kind].h / 10} cm tall. Drag it anywhere on the table, even while the car drives: the car's sensors see it at once.
            </p>
            <div className="bench-actions">
              <button type="button" className="btn small" onClick={() => turnObstacle(obstacle.id)} data-keys="R" data-testid="bench-obstacle-turn">
                <RotateCw className="icon sm" />
                Turn 45°
              </button>
              <button type="button" className="btn small" onClick={() => removeObstacle(obstacle.id)} data-keys="Delete" data-testid="bench-obstacle-remove">
                <Trash2 className="icon sm" />
                Remove
              </button>
            </div>
          </>
        ) : wire ? (
          <>
            <h3>Wire</h3>
            <p className="bench-muted">
              From {wire.from.startsWith('pin:') ? `pin ${canonicalPin(wire.from.slice(4))}` : wire.from.slice(3)} to {wire.to.startsWith('pin:') ? `pin ${canonicalPin(wire.to.slice(4))}` : wire.to.slice(3)}
            </p>
            <p className="bench-muted" data-testid="bench-wire-help">
              Drag the wire to bend it, drag a white end to another hole or pin, and double-click a yellow bend to take it out.
            </p>
            <details className="bench-teacher">
              <summary>For teachers: practice fault</summary>
              <label className="check">
                <input
                  type="checkbox"
                  checked={wire.fault === 'loose'}
                  disabled={sim.running}
                  onChange={(e) => update({ ...layout, wires: layout.wires.map((w) => (w.id === wire.id ? (e.target.checked ? { ...w, fault: 'loose' as const } : { id: w.id, from: w.from, to: w.to, colour: w.colour, ...(w.via ? { via: w.via } : {}) }) : w)) })}
                  data-testid="bench-wire-loose"
                />
                Loose: looks plugged in, but does not connect
              </label>
            </details>
            <div className="bench-swatches" role="radiogroup" aria-label="Wire colour">
              {WIRE_COLOURS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={c === wire.colour} aria-label={WIRE_NAMES[c]} className={`swatch ${c === wire.colour ? 'on' : ''}`} style={{ background: c }} onClick={() => update({ ...layout, wires: layout.wires.map((w) => (w.id === wire.id ? { ...w, colour: c } : w)) })} />
              ))}
            </div>
            <div className="bench-actions">
              {wire.via && (
                <button type="button" className="btn small" onClick={() => update({ ...layout, wires: layout.wires.map((w) => (w.id === wire.id ? { id: w.id, from: w.from, to: w.to, colour: w.colour } : w)) })} disabled={sim.running} data-testid="bench-wire-straighten">
                  <RotateCcw className="icon sm" />
                  Straighten
                </button>
              )}
              <button type="button" className="btn small" onClick={remove} disabled={sim.running} data-testid="bench-delete">
                <Trash2 className="icon sm" />
                Remove
              </button>
            </div>
          </>
        ) : selected === BOARD_ID && boardShown ? (
          <>
            <h3>{boardName}</h3>
            <p className="bench-muted" data-testid="bench-board-help">
              {layout.parts.some((p) => p.kind === 'chassis')
                ? 'It rides on the robot car’s deck. Take the car away to move the board around the bench.'
                : layout.boardInBreadboard
                  ? 'It is plugged into the breadboard. Drag it along to move it, or drag it off the breadboard to pull it out.'
                  : 'Drag it to move it anywhere on the bench, and turn it to put its pins where you want them. Wires stay plugged in.'}
            </p>
            <label className="bench-field">
              Board
              <select value={board.id} onChange={(e) => chooseBoard(e.target.value)} disabled={sim.running} data-testid="bench-board-select">
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            {plugsIntoBreadboard(board) && breadboardShown && !layout.parts.some((p) => p.kind === 'chassis') && (
              <fieldset className="bench-plug" data-testid="bench-board-plug-set">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!layout.boardInBreadboard}
                    disabled={sim.running}
                    data-testid="bench-board-plug"
                    onChange={(e) => {
                      if (e.target.checked) {
                        // Centred along the breadboard, its pins across the centre gap.
                        const col = Math.max(1, Math.floor((columnsOf(layout) - boardSpan(board)) / 2) + 1);
                        update({ ...layout, breadboard: true, boardInBreadboard: { col } });
                      } else {
                        const { boardInBreadboard: _in, ...rest } = layout;
                        void _in;
                        update(rest);
                      }
                    }}
                  />{' '}
                  Plugged into the breadboard
                </label>
                {layout.boardInBreadboard && (
                  <>
                    <p className="bench-muted">Its pins straddle the centre gap, as on a real breadboard: each pin joins the holes of its column on its side. Wire to those holes, or to the pins.</p>
                    <div className="bench-actions">
                      <button type="button" className="btn small" disabled={sim.running || layout.boardInBreadboard.col <= 1} onClick={() => update({ ...layout, boardInBreadboard: { col: layout.boardInBreadboard!.col - 1 } })} data-testid="bench-board-left" aria-label="Move it one column left">
                        ◀
                      </button>
                      <span data-testid="bench-board-col">
                        columns {layout.boardInBreadboard.col}–{layout.boardInBreadboard.col + boardSpan(board) - 1}
                      </span>
                      <button type="button" className="btn small" disabled={sim.running || layout.boardInBreadboard.col + boardSpan(board) - 1 >= columnsOf(layout)} onClick={() => update({ ...layout, boardInBreadboard: { col: layout.boardInBreadboard!.col + 1 } })} data-testid="bench-board-right" aria-label="Move it one column right">
                        ▶
                      </button>
                    </div>
                  </>
                )}
              </fieldset>
            )}
            <div className="bench-actions">
              {!layout.parts.some((p) => p.kind === 'chassis') && !layout.boardInBreadboard && <Orientation turn={layout.boardAt?.turn ?? 0} onTurn={(q) => setBoardTurn(q)} disabled={sim.running} turnTestId="bench-board-turn" what="board" />}
              {layout.boardAt && (
                <button type="button" className="btn small" onClick={() => update({ ...layout, boardAt: undefined })} disabled={sim.running} data-tip="Put it back where it started" data-testid="bench-board-reset">
                  <RotateCcw className="icon sm" />
                  Back to its place
                </button>
              )}
            </div>
          </>
        ) : selected === BREADBOARD_ID && breadboardShown ? (
          <>
            <h3>Breadboard</h3>
            <p className="bench-muted">
              {breadboardCols === COLUMNS ? 'Half size: 400 holes, 30 columns.' : 'Full size: 830 holes, 63 columns.'} Drag it to move it, with everything plugged into it, and turn it. Holes in a column of five are joined; the centre gap and the rows are not.
            </p>
            <div className="bench-actions">
              <Orientation turn={layout.breadboardAt?.turn ?? 0} onTurn={(q) => setBreadboardTurn(q)} disabled={sim.running} turnTestId="bench-breadboard-turn" what="breadboard" />
              {layout.breadboardAt && (
                <button type="button" className="btn small" onClick={() => update({ ...layout, breadboardAt: undefined })} disabled={sim.running} data-testid="bench-breadboard-reset">
                  <RotateCcw className="icon sm" />
                  Back to its place
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <h3>On the bench</h3>
            {layout.parts.length === 0 && fixtures.length > 0 ? null : layout.parts.length === 0 ? (
              <p className="bench-muted" data-testid="bench-empty">
                {boardShown || breadboardShown
                  ? `Add parts from the left, or press “Build from ${from}”. Drag to move, and draw wires with the Wire tool.`
                  : `The bench is empty. Choose a board and a breadboard in the parts list, add a robot car or a kit, or press “Build from ${from}”.`}
              </p>
            ) : (
              <ul className="bench-list" data-testid="bench-list">
                {layout.parts.map((p) => (
                  <li key={p.id} data-testid={`bench-item-${p.kind}`} data-id={p.id} data-level={(partState(p.id)?.level ?? 0).toFixed(2)}>
                    <button type="button" className="link" onClick={() => setSelected(p.id)}>
                      {labelOf(p.id)}
                    </button>
                    <span className="bench-muted">{reading(partState(p.id), p.kind)}</span>
                  </li>
                ))}
              </ul>
            )}
            {fixtures.length > 0 && (
              <ul className="bench-list" data-testid="bench-kits">
                {fixtures.map((f) => (
                  <li key={f.id}>
                    <button type="button" className="link" onClick={() => setSelected(f.id)}>
                      {f.kind === 'custom' ? (customPartOf(layout, f)?.name ?? 'Missing part') : KIT_NAMES[f.kind]}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="bench-muted">
              {layout.wires.length} wire{layout.wires.length === 1 ? '' : 's'}
            </p>
          </>
        )}
        {benchProblems.map((p) => (
          <p key={p.message} className={`sim-problem ${p.severity}`} data-testid="bench-problem">
            <TriangleAlert className="icon sm" aria-hidden="true" />
            <span>{p.message}</span>
          </p>
        ))}
      </aside>

      {instrumentsOpen && (
        <Instruments
          board={board}
          layout={layout}
          sim={sim}
          slot={probeSlot}
          onSlot={setProbeSlot}
          registerProbe={registerProbe}
          onProbes={showProbes}
          onClose={() => {
            setInstrumentsOpen(false);
            setProbeSlot(null);
          }}
        />
      )}
      {!propsOpen && <BurntBanner sim={sim} />}
      {roomOpen && (
        <RoomPanel
          room={layout.room}
          onChange={(room) => {
            const { room: _old, ...rest } = live.current.layout;
            void _old;
            update(room ? { ...rest, room } : rest);
          }}
          onClose={() => setRoomOpen(false)}
        />
      )}
      {mode.kind === 'note' && (
        <NotesPanel
          notes={layout.notes ?? []}
          pending={notePending}
          onAdd={(text) => {
            if (!notePending) return;
            const l = live.current.layout;
            const used = new Set((l.notes ?? []).map((n) => n.id));
            let n = 1;
            while (used.has(`note${n}`)) n++;
            update({ ...l, notes: [...(l.notes ?? []), { id: `note${n}`, ...notePending, text }] });
            setNotePending(null);
          }}
          onRemove={(id) => {
            const l = live.current.layout;
            update({ ...l, notes: (l.notes ?? []).filter((x) => x.id !== id) });
          }}
          onClose={() => setMode({ kind: 'select' })}
        />
      )}
      {schematicOpen && <SchematicPanel sim={sim} board={board} onClose={() => setSchematicOpen(false)} />}
      {shopOpen && <ShoppingDialog layout={layout} board={board} onClose={() => setShopOpen(false)} />}
      <p className="bench-hint" role="status" data-testid="bench-hint">
        {notice ??
          hover ??
          (sim.running
            ? hasCar
              ? 'Running. Drag obstacles into the car’s way, or add more from the Obstacles bar.'
              : 'Running. Click a button to press it, or a switch to flip it.'
            : mode.kind === 'plug'
              ? `Click the blue PCA9685 board to push the ${leadLabel(mode.joint).toLowerCase()}'s plug on. Esc puts it down.`
            : probeSlot
              ? 'Click the point to probe. Drag to look around; Esc cancels.'
              : mode.kind === 'wire'
              ? (touchScreen() ? 'Press on a hole or pin and slide to where the wire ends (or tap one, then the other). Tap Select to put the wire tool down.' : 'Drag from a hole or pin to where the wire ends (or click one, then the other). Right-click the bench (or Esc) to put the wire tool down.')
            : mode.kind === 'measure'
              ? measured !== undefined
                ? `${measured.toFixed(1)} mm between the two points (${(measured / 10).toFixed(1)} cm). Click again to measure something else.`
                : 'Measure: click a point, then another. Esc stops measuring.'
            : mode.kind === 'note'
              ? 'Note: click the bench where the note goes, then write it.'
              : touchScreen()
                ? 'One finger looks around; pinch to zoom, two fingers to slide. Drag a wire’s plug to move it; the Wire tool draws new ones.'
                : 'Drag from an empty hole to run a wire; drag a wire’s plug to move it. Drag the table to look around, right button to slide, wheel to zoom.')}
      </p>
      {creator && (
        <PartCreator
          theme={theme}
          initial={creator.initial}
          onInsert={creator.editing ? updateCustom : insertCustom}
          insertLabel={creator.editing ? 'Update on bench' : 'Put on bench'}
          onClose={() => setCreator(null)}
        />
      )}
    </div>
  );
}

/** What a learner's part is, for the details panel. */
function customHelp(def: CustomPart | undefined): string {
  if (!def) return 'This part was made in the Part Creator, but the project no longer has it. Remove it, or put it on the bench again from your library.';
  const what = def.description?.trim() || `${PART_CATEGORY_NAMES[def.category]}, made in the Part Creator`;
  if (def.behaviour.model === 'circuit') return `A circuit board you designed in the PCB Designer. Wire its connector pins; its own parts work in the simulator.`;
  return `${what}. ${def.behaviour.model === 'none' ? 'It has no electronics.' : `In the simulator it works as a ${BEHAVIOUR_NAMES[def.behaviour.model].toLowerCase()}.`}`;
}

/** A learner's part on the bench: work its input while the program runs, its readings, its properties, and editing it. */
interface PlugProps {
  holes: string[] | undefined;
  cols: number;
  breadboard: boolean;
  onPlug(first: string): void;
  onUnplug(): void;
}
interface FastenProps {
  attachedTo: { fixture: string; mount: string; own: string } | undefined;
  targets: Array<{ fixture: string; mount: string; label: string }>;
  onFasten(to: { fixture: string; mount: string; own: string }): void;
  onUnfasten(): void;
}

function CustomPartPanel({ def, id, sim, onEdit, newer, onUpdate, plug, fasten, disabled, instrument, onInstrument }: { def: CustomPart; id: string; sim: Simulation; onEdit(): void; newer: CustomPart | undefined; onUpdate(def: CustomPart): void; plug: PlugProps | undefined; fasten: FastenProps; disabled: boolean; instrument: InstrumentSettings | undefined; onInstrument(next: InstrumentSettings): void }) {
  const model = def.behaviour.model;
  if (model === 'bench-supply' || model === 'meter')
    return (
      <fieldset className="bench-joint" data-testid="bench-custom">
        <legend>{model === 'meter' ? 'Multimeter' : 'Bench power supply · 0–30 V, 0–5 A'}</legend>
        <InstrumentControls model={model} settings={instrument} reading={sim.state.parts[id]} onChange={onInstrument} />
      </fieldset>
    );
  if (model === 'circuit') return <BoardPanel def={def} id={id} sim={sim} onEdit={onEdit} newer={newer} onUpdate={onUpdate} plug={plug} fasten={fasten} disabled={disabled} />;
  const control = customControl(def);
  const input = sim.state.parts[id]?.input ?? (control === 'detect' ? 1 : control === 'level' ? 0.5 : 0);
  const what = 'what' in def.behaviour && def.behaviour.what ? def.behaviour.what : undefined;
  const props = Object.entries(def.properties ?? {});
  return (
    <fieldset className="bench-joint" data-testid="bench-custom">
      <legend>
        Version {def.version} · {def.dimensions.map((d) => Math.round(d)).join(' × ')} mm
      </legend>
      {control && (
        <div className="bench-field" data-testid="bench-custom-control">
          {control === 'press' ? (
            <button
              type="button"
              className={`btn small ${input >= 0.5 ? 'primary' : ''}`}
              onPointerDown={() => sim.sim.setInput(id, 1)}
              onPointerUp={() => sim.sim.setInput(id, 0)}
              onPointerLeave={() => sim.sim.setInput(id, 0)}
              disabled={!sim.running}
              data-testid="bench-custom-press"
            >
              Hold to press
            </button>
          ) : control === 'toggle' ? (
            <label className="check">
              <input type="checkbox" checked={input >= 0.5} disabled={!sim.running} onChange={(e) => sim.sim.setInput(id, e.target.checked ? 1 : 0)} data-testid="bench-custom-toggle" /> on
            </label>
          ) : control === 'detect' ? (
            <label className="check">
              <input type="checkbox" checked={input < 0.5} disabled={!sim.running} onChange={(e) => sim.sim.setInput(id, e.target.checked ? 0 : 1)} data-testid="bench-custom-detect" /> {what ?? 'It detects something'}
            </label>
          ) : (
            <label className="bench-field inline">
              {what ?? 'Reading'}
              <input type="range" min={0} max={100} value={Math.round(input * 100)} disabled={!sim.running} onChange={(e) => sim.sim.setInput(id, Number(e.target.value) / 100)} aria-label={what ?? 'Reading'} data-testid="bench-custom-level" />
            </label>
          )}
          {!sim.running && <span className="bench-muted">Run the program to work it.</span>}
        </div>
      )}
      {sim.running && def.behaviour.model !== 'none' && <Readings id={id} sim={sim} />}
      {props.length > 0 && (
        <ul className="bench-arm-parts">
          {props.map(([k, v]) => (
            <li key={k}>
              <span>{k}</span>
              <span>{String(v)}</span>
            </li>
          ))}
        </ul>
      )}
      {plug && <PlugControl def={def} plug={plug} disabled={disabled} />}
      {def.mounts.length > 0 && <FastenControl def={def} fasten={fasten} disabled={disabled} />}
      <div className="bench-actions">
        <button type="button" className="btn small" onClick={onEdit} disabled={sim.running} data-tip="Change it in the Part Creator: every copy on this bench follows" data-testid="bench-custom-edit">
          Edit part
        </button>
        {newer && (
          <button type="button" className="btn small" onClick={() => onUpdate(newer)} disabled={sim.running} data-tip={newer.plug && !def.plug ? `Version ${newer.version} has legs that push into the breadboard` : `Your library has version ${newer.version}`} data-testid="bench-custom-update">
            Use version {newer.version}
          </button>
        )}
      </div>
    </fieldset>
  );
}

/**
 * A board from the PCB Designer on the bench: its buttons to hold, switches to flip and knobs to turn
 * while the program runs, what each LED, buzzer and motor on it is doing, and what is not simulated.
 */
function BoardPanel({ def, id, sim, onEdit, newer, onUpdate, plug, fasten, disabled }: { def: CustomPart; id: string; sim: Simulation; onEdit(): void; newer: CustomPart | undefined; onUpdate(def: CustomPart): void; plug: PlugProps | undefined; fasten: FastenProps; disabled: boolean }) {
  const b = def.behaviour;
  if (b.model !== 'circuit') return null;
  const st = (ref: string) => sim.state.parts[boardPartId(id, ref)];
  const controls = b.parts.filter((p) => p.kind === 'button' || p.kind === 'switch' || p.kind === 'potentiometer');
  const shows = b.parts.filter((p) => p.kind === 'led' || p.kind === 'buzzer' || p.kind === 'motor');
  return (
    <fieldset className="bench-joint" data-testid="bench-custom">
      <legend>
        Circuit board · version {def.version} · {def.dimensions[0].toFixed(0)} × {def.dimensions[2].toFixed(0)} mm
      </legend>
      {controls.length > 0 && (
        <div className="bench-field" data-testid="bench-board-controls">
          {controls.map((p) => {
            const pid = boardPartId(id, p.ref);
            const input = st(p.ref)?.input ?? (p.kind === 'potentiometer' ? 0.5 : 0);
            return p.kind === 'button' ? (
              <button key={p.ref} type="button" className={`btn small ${input >= 0.5 ? 'primary' : ''}`} onPointerDown={() => sim.sim.setInput(pid, 1)} onPointerUp={() => sim.sim.setInput(pid, 0)} onPointerLeave={() => sim.sim.setInput(pid, 0)} disabled={!sim.running} data-testid={`bench-board-press-${p.ref}`}>
                Hold {p.ref}
              </button>
            ) : p.kind === 'switch' ? (
              <label key={p.ref} className="check">
                <input type="checkbox" checked={input >= 0.5} disabled={!sim.running} onChange={(e) => sim.sim.setInput(pid, e.target.checked ? 1 : 0)} /> {p.ref} on
              </label>
            ) : (
              <label key={p.ref} className="bench-field inline">
                {p.ref}
                <input type="range" min={0} max={100} value={Math.round(input * 100)} disabled={!sim.running} onChange={(e) => sim.sim.setInput(pid, Number(e.target.value) / 100)} aria-label={`Turn ${p.ref}`} />
              </label>
            );
          })}
          {!sim.running && <span className="bench-muted">Run the program to work them.</span>}
        </div>
      )}
      {sim.running && shows.length > 0 && (
        <ul className="bench-arm-parts" data-testid="bench-board-readings">
          {shows.map((p) => {
            const s = st(p.ref);
            const ma = s?.milliamps;
            return (
              <li key={p.ref}>
                <span>
                  {p.ref} {p.kind === 'led' ? `(${p.colour} LED)` : p.kind}
                </span>
                <span>{s?.burnt ? 'burnt out' : Math.abs(s?.level ?? 0) > 0.02 ? `${p.kind === 'led' ? 'lit' : 'on'}${ma !== undefined ? ` · ${ma.toFixed(1)} mA` : ''}` : 'off'}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="bench-muted">{def.description}</p>
      {plug && <PlugControl def={def} plug={plug} disabled={disabled} />}
      {def.mounts.length > 0 && <FastenControl def={def} fasten={fasten} disabled={disabled} />}
      <div className="bench-actions">
        <button type="button" className="btn small" onClick={onEdit} disabled={sim.running} data-tip="Change it in the Part Creator: every copy on this bench follows" data-testid="bench-custom-edit">
          Edit part
        </button>
        {newer && (
          <button type="button" className="btn small" onClick={() => onUpdate(newer)} disabled={sim.running} data-tip={`Your library has version ${newer.version} (made again in the PCB Designer)`} data-testid="bench-custom-update">
            Use version {newer.version}
          </button>
        )}
      </div>
    </fieldset>
  );
}

/** A phone-width screen: the bench's side panels would cover the whole 3D view there. */
const narrowScreen = isPhoneLayout;
/** A touch screen without a mouse. */
const touchScreen = () => window.matchMedia?.('(pointer: coarse)').matches === true;

/** A panel's open or closed state, remembered on this computer (open unless closed before; closed to begin with on a phone). */
function useStoredOpen(key: string): [boolean, (open: boolean, remember?: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored === null ? !narrowScreen() : stored !== 'closed';
    } catch {
      return true;
    }
  });
  const set = useCallback(
    (o: boolean, remember = true) => {
      setOpen(o);
      if (!remember) return;
      try {
        localStorage.setItem(key, o ? 'open' : 'closed');
      } catch {
        /* storage unavailable: the choice lasts until the app closes */
      }
    },
    [key],
  );
  return [open, set];
}

function reading(
  s:
    | {
        volts: number;
        milliamps: number;
        level: number;
        input?: number;
        amount?: number;
      }
    | undefined,
  kind: PlaceableKind,
): string {
  if (!s) return '';
  if (kind === 'ir-obstacle') return s.volts < 3 ? 'no power' : s.level > 0 ? `sees something · OUT LOW` : 'nothing in range · OUT HIGH';
  if (kind === 'ultrasonic') return s.volts < 4.5 ? 'needs 5 V' : `${(s.amount ?? 0).toFixed(0)} cm away`;
  if (kind === 'speed-sensor') return s.volts < 3 ? 'no power' : (s.amount ?? 0) > 0 ? `disc at ${Math.round(s.amount ?? 0)} RPM` : s.level > 0 ? 'slot blocked · OUT HIGH' : 'slot open · OUT LOW';
  if (kind === 'battery') return `${s.volts.toFixed(2)} V · ${Math.abs(s.milliamps).toFixed(0)} mA`;
  if (kind === 'traffic-light') return s.level > 0.01 ? `lit · ${s.milliamps.toFixed(1)} mA` : 'all off';
  if (kind === 'lcd') return s.volts < 4 ? (s.volts > 2.5 ? 'too little voltage to show' : 'no power') : s.level > 0 ? 'backlight on' : 'waiting for the program';
  if (kind === 'soil-moisture') return s.volts < 3 ? 'no power' : `soil ${s.amount ?? 0} % wet · DO ${s.level > 0 ? 'LOW (wet)' : 'HIGH (dry)'}`;
  if (kind === 'water-pump') return s.level === 0 ? 'stopped' : `${s.amount ?? 0} L/h · ${Math.abs(s.milliamps).toFixed(0)} mA`;
  if (kind === 'colour-sensor') return s.volts < 2.7 ? 'no power' : (s.amount ?? 0) > 0 ? `OUT ${((s.amount ?? 0) / 1000).toFixed(1)} kHz` : 'OUT off (S0 and S1 LOW, or OE HIGH)';
  if (kind === 'led') return s.level > 0.01 ? `on · ${s.milliamps.toFixed(1)} mA` : 'off';
  if (kind === 'buzzer') return s.level > 0 ? 'sounding' : 'silent';
  if (kind === 'dc-motor') return s.level === 0 ? 'stopped' : `${s.level > 0 ? 'forward' : 'backwards'} · ${Math.round(Math.abs(s.level) * 100)} % · ${Math.abs(s.milliamps).toFixed(0)} mA`;
  if (kind === 'button' || kind === 'switch') return (s.input ?? 0) >= 0.5 ? 'closed' : 'open';
  if (kind === 'potentiometer') return `${Math.round((s.input ?? 0.5) * 100)} % · ${s.volts.toFixed(2)} V`;
  return `${s.milliamps.toFixed(2)} mA`;
}

function Readings({ id, sim }: { id: string; sim: Simulation }) {
  const s = sim.state.parts[id];
  if (!s) return null;
  return (
    <div className="sim-meters">
      <div className="sim-meter">
        <span>Voltage across</span>
        <b>{s.volts.toFixed(2)} V</b>
      </div>
      <div className="sim-meter">
        <span>Current</span>
        <b>{s.milliamps.toFixed(2)} mA</b>
      </div>
    </div>
  );
}

function Operate({ part, sim }: { part: PlacedPart; sim: Simulation }) {
  const input = sim.state.parts[part.id]?.input ?? 0;
  if (part.kind === 'button')
    return (
      <button
        type="button"
        className={`btn small ${input >= 0.5 ? 'primary' : ''}`}
        onPointerDown={() => sim.sim.setInput(part.id, 1)}
        onPointerUp={() => sim.sim.setInput(part.id, 0)}
        onPointerLeave={() => sim.sim.setInput(part.id, 0)}
        data-testid="bench-press"
      >
        Hold to press
      </button>
    );
  if (part.kind === 'switch')
    return (
      <label className="check">
        <input type="checkbox" checked={input >= 0.5} onChange={(e) => sim.sim.setInput(part.id, e.target.checked ? 1 : 0)} /> on
      </label>
    );
  if (part.kind === 'potentiometer')
    return <input type="range" min={0} max={100} value={Math.round(input * 100)} onChange={(e) => sim.sim.setInput(part.id, Number(e.target.value) / 100)} aria-label="Knob position" data-testid="bench-knob" />;
  if (part.kind === 'ir-obstacle' || part.kind === 'ultrasonic') {
    const span = part.kind === 'ir-obstacle' ? 60 : 400;
    const cm = Math.round(input * span);
    return (
      <label className="bench-field">
        Something {cm} cm in front of it
        <input type="range" min={0} max={span} value={cm} onChange={(e) => sim.sim.setInput(part.id, Number(e.target.value) / span)} aria-label="Distance to the nearest thing" data-testid="bench-distance" />
      </label>
    );
  }
  if (part.kind === 'speed-sensor') {
    const rpm = Math.round(input * 600);
    return (
      <>
        <label className="bench-field">
          Disc speed: {rpm} RPM
          <input type="range" min={0} max={600} step={10} value={rpm} onChange={(e) => sim.sim.setInput(part.id, Number(e.target.value) / 600)} aria-label="Disc speed" data-testid="bench-rpm" />
        </label>
        <label className="check">
          <input type="checkbox" checked={(sim.state.parts[part.id]?.level ?? 0) > 0 && rpm === 0} disabled={rpm > 0} onChange={(e) => sim.sim.setSlotBlocked(part.id, e.target.checked)} data-testid="bench-slot-block" /> something in the slot
        </label>
      </>
    );
  }
  if (part.kind === 'soil-moisture')
    return (
      <label className="bench-field">
        How wet the soil is: {Math.round(input * 100)} %
        <input type="range" min={0} max={100} value={Math.round(input * 100)} onChange={(e) => sim.sim.setInput(part.id, Number(e.target.value) / 100)} aria-label="How wet the soil is" data-testid="bench-moisture" />
      </label>
    );
  if (part.kind === 'water-pump')
    return (
      <label className="check">
        <input type="checkbox" checked={input >= 0.5} onChange={(e) => sim.sim.setInput(part.id, e.target.checked ? 1 : 0)} data-testid="bench-pump-wet" /> under water
      </label>
    );
  if (part.kind === 'colour-sensor') {
    const now = sim.state.parts[part.id]?.rgb;
    return (
      <div className="bench-swatches" role="radiogroup" aria-label="What is in front of the sensor" data-testid="bench-colour">
        {Object.entries(SAMPLE_COLOURS).map(([name, rgb]) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={!!now && now.every((c, i) => c === rgb[i])}
            className="bench-swatch"
            style={{ background: `rgb(${rgb.map((c) => Math.round(c * 255)).join(',')})` }}
            onClick={() => sim.sim.setColour(part.id, rgb)}
            data-tip={`A ${name} card in front of it`}
            data-testid={`bench-colour-${name}`}
          >
            <span className="sr-only">{name}</span>
          </button>
        ))}
      </div>
    );
  }
  if (part.kind === 'lcd') {
    const lcd = sim.state.parts[part.id]?.lcd;
    const lit = (sim.state.parts[part.id]?.level ?? 0) > 0;
    const boxes = !!lcd && !lcd.ready && (sim.state.parts[part.id]?.volts ?? 0) >= 4;
    const lines = boxes ? ['█'.repeat(16), ' '.repeat(16)] : lcd && lcd.displayOn ? lcd.lines : [' '.repeat(16), ' '.repeat(16)];
    return (
      <pre className={`bench-lcd${lit ? ' lit' : ''}`} aria-label={`The LCD shows: ${lines.join(' / ').trim() || 'nothing'}`} data-testid="bench-lcd-text">
        {lines.join('\n')}
      </pre>
    );
  }
  if (part.kind === 'ldr')
    return (
      <label className="bench-field">
        Light on the sensor: {Math.round(input * 100)} %
        <input type="range" min={0} max={100} value={Math.round(input * 100)} onChange={(e) => sim.sim.setInput(part.id, Number(e.target.value) / 100)} aria-label="Light on the sensor" data-testid="bench-light" />
      </label>
    );
  return null;
}

/**
 * Which way a component lies: horizontal or vertical, and a quarter turn at a time all the way round
 * (so a part can also be turned end for end). `turn` is in quarter turns.
 */
function Orientation({ turn, onTurn, disabled, turnTestId, what }: { turn: number; onTurn(q: number): void; disabled: boolean; turnTestId: string; what: 'part' | 'board' | 'breadboard' | 'car' }) {
  const vertical = turn % 2 === 1;
  const facing = ['away from you', 'to the left', 'towards you', 'to the right'][turn % 4];
  return (
    <div className="bench-orient" role="group" aria-label="Which way it lies" data-testid={`bench-orient-${what}`}>
      <div className="bench-orient-row">
        <button type="button" className={`btn small ${!vertical ? 'primary' : ''}`} aria-pressed={!vertical} onClick={() => vertical && onTurn(turn + 1)} disabled={disabled} data-testid={`bench-${what}-horizontal`}>
          Horizontal
        </button>
        <button type="button" className={`btn small ${vertical ? 'primary' : ''}`} aria-pressed={vertical} onClick={() => !vertical && onTurn(turn + 1)} disabled={disabled} data-testid={`bench-${what}-vertical`}>
          Vertical
        </button>
        <button type="button" className="btn small" onClick={() => onTurn(turn + 1)} disabled={disabled} data-keys={what === 'part' ? 'R' : undefined} data-tip="Turn it a quarter turn" data-testid={turnTestId}>
          <RotateCw className="icon sm" />
          Turn
        </button>
      </div>
      <span className="bench-muted">{what === 'car' ? `Faces ${facing}` : `Turned ${(turn % 4) * 90}°`}</span>
    </div>
  );
}


/** A part with breadboard legs: push it in at a row and column, or pull it out. */
function PlugControl({ def, plug, disabled }: { def: CustomPart; plug: PlugProps; disabled: boolean }) {
  const legs = def.plug?.pins.length ?? 0;
  const [row, setRow] = useState(plug.holes?.[0]?.[3] ?? 'e');
  const [col, setCol] = useState(Number(plug.holes?.[0]?.slice(4) ?? 10));
  if (plug.holes?.length)
    return (
      <div className="bench-field" data-testid="bench-custom-plugged">
        <span>
          In the breadboard, {plug.holes[0]!.slice(3)} to {plug.holes.at(-1)!.slice(3)}
        </span>
        <button type="button" className="btn small" onClick={plug.onUnplug} disabled={disabled} data-testid="bench-custom-unplug">
          Pull it out
        </button>
      </div>
    );
  return (
    <div className="bench-field" data-testid="bench-custom-plug">
      <span>
        {legs} leg{legs === 1 ? '' : 's'} for the breadboard{def.plug?.straddle ? ', across the centre channel (rows e and f)' : ''} ({def.plug!.pins.join(', ')})
      </span>
      <div className="bench-plug-row">
        <label hidden={!!def.plug?.straddle}>
          Row
          <select value={row} onChange={(e) => setRow(e.target.value)} disabled={disabled} data-testid="bench-custom-plug-row">
            {'abcdefghij'.split('').map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label>
          Column
          <input type="number" min={1} max={Math.max(1, plug.cols - (def.plug?.straddle ? legs / 2 : legs) + 1)} value={col} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setCol(Math.round(e.target.valueAsNumber))} disabled={disabled} data-testid="bench-custom-plug-col" />
        </label>
        <button type="button" className="btn small" onClick={() => plug.onPlug(`bb:${row}${col}`)} disabled={disabled} data-tip={plug.breadboard ? 'Push its legs into the breadboard there' : 'Puts the breadboard on the bench too'} data-testid="bench-custom-plug-in">
          Push in
        </button>
      </div>
    </div>
  );
}

/** Fasten a part to another by their attachment points, or take it off. */
function FastenControl({ def, fasten, disabled }: { def: CustomPart; fasten: FastenProps; disabled: boolean }) {
  const [target, setTarget] = useState('');
  const [own, setOwn] = useState(def.mounts[0]!.id);
  if (fasten.attachedTo) {
    const t = fasten.targets.find((x) => x.fixture === fasten.attachedTo!.fixture && x.mount === fasten.attachedTo!.mount);
    return (
      <div className="bench-field" data-testid="bench-custom-fastened">
        <span>
          Its {def.mounts.find((m) => m.id === fasten.attachedTo!.own)?.name ?? 'point'} is fastened to {t?.label ?? 'another part'}
        </span>
        <button type="button" className="btn small" onClick={fasten.onUnfasten} disabled={disabled} data-testid="bench-custom-unfasten">
          Unfasten
        </button>
      </div>
    );
  }
  if (!fasten.targets.length) return <p className="bench-muted">Put another part with attachment points on the bench to fasten this one to it.</p>;
  return (
    <div className="bench-field" data-testid="bench-custom-fasten">
      <span>Fasten it to another part</span>
      <label>
        Its point
        <select value={own} onChange={(e) => setOwn(e.target.value)} disabled={disabled} data-testid="bench-custom-fasten-own">
          {def.mounts.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        To
        <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={disabled} data-testid="bench-custom-fasten-target">
          <option value="">Choose a point</option>
          {fasten.targets.map((t) => (
            <option key={`${t.fixture}/${t.mount}`} value={`${t.fixture}/${t.mount}`}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn small"
        disabled={disabled || !target}
        onClick={() => {
          const [fixture, mount] = target.split('/') as [string, string];
          fasten.onFasten({ fixture, mount, own });
        }}
        data-testid="bench-custom-fasten-go"
      >
        Fasten
      </button>
    </div>
  );
}


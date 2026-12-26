/**
 * The 3D workbench scene (three.js). Everything is modelled in millimetres from the shared
 * breadboard geometry in `@tariro-studio/core`, so a hole in the picture is exactly the hole the
 * connectivity rules use. Models are drawn from primitives, except the boards with a real model:
 * the Malkon SMRS (smrsModel.ts, with its board photo) and the Malkon One (malkonOneModel.ts, glTF).
 *
 * The scene owns the pointer interaction (orbit, pick, drag, place, wire) and reports what the
 * learner did through `BenchEvents`; the React component turns those into layout edits.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  boardOnCar,
  carFitted,
  carSideOf,
  carMissing,
  OBSTACLE_SIZE,
  type Obstacle,
  type ArmJointName,
  type LeadName,
  leadPin,
  parseChannelPlug,
  channelPlug,
  plugBoard,
  kitLeads,
  type Fixture,
  DEFAULT_ARM_JOINTS,
  customPartOf,
  boardPartId,
  occupiedHoles,
  plugHoles,
  CAR_MOUNTS,
  fixturePinName,
  fixturePins,
  JOINT_SERVO,
  armParts,
  parseFixtureConn,
  ARM_PLUG_LETTER,
  FIXTURE_PIN_NAMES,
  fixtureConn,
  type ArmPart,
  allHoles,
  benchConnectors,
  benchModel,
  BOARD_Z,
  boardFootprint,
  tableThings,
  boardPlacement,
  showsBoard,
  showsBreadboard,
  CHASSIS,
  smrsMm,
  ON_TABLE,
  type BoardPlacement,
  boardPinOrder,
  canonicalPin,
  isMotorTerminal,
  motorTerminalName,
  BREADBOARD_HOME,
  benchOverlap,
  breadboardCentreX,
  breadboardPlacement,
  connectionPosition,
  fromBreadboard,
  placeOnBreadboard,
  type BreadboardPlacement,
  holePosition,
  type ArduinoModel,
  type PartTurn,
  legHoles,
  nearestHole,
  parseHole,
  PART_KINDS,
  PITCH,
  pinPosition,
  RAILS,
  ROWS,
  type BoardDefinition,
  type CircuitLayout,
  type PartState,
  type PlaceableKind,
  type PlacedPart,
  type SimState,
  plugsIntoBreadboard,
  breadboardFootprint,
  nearestBoardColumn,
  COLUMNS,
  carIrId,
  carSonarId,
} from '@tariro-studio/core';
import { carOdometer } from '../sim/odometer';
import { loadGlb } from './glb';
import breadboardHalfUrl from '@workbench-parts/bench/bench-breadboard-half.glb?url';
import breadboardFullUrl from '@workbench-parts/bench/bench-breadboard-full.glb?url';
import { buildChassis, WHEEL_DIAMETER, WHEEL_TRACK, WHEEL_TURNS_PER_SECOND, type ChassisView } from './chassisModel';
import { buildMalkonOneBoard } from './malkonOneModel';
import { buildMalkonEsp32Board } from './malkonEsp32Model';
import { buildMotor } from './motorModel';
import { buildServoModel } from './servoModel';
import { buildBattery, buildCarBattery, buildModule, encoderDisc } from './moduleModels';
import { BASIC_MODELS, loadBasic, resistorBandTexture } from './basicModels';
import { buildColourSensor, buildLcd, buildPump, buildSoilPot, type PumpModule } from './tableModels';
import { buildBoardModel } from './boardModels';
import { buildArduinoBoard } from './arduinoModel';
import { buildSmrsBoard } from './smrsModel';
import { armPartOf, BLOCK_GRIP_DEG, BLOCK_SIZE, buildFixture, KIT_PINS, PCA_GEOMETRY, type FixtureView } from './fixtureModels';
import { buildPartObject, type PartObject } from './customPartModel';
import { fastenRotation } from './fasten';
import { buildWorkbench } from './workbenchModel';

export type BenchMode = { kind: 'select' } | { kind: 'place'; part: PlaceableKind } | { kind: 'wire'; colour: string } | { kind: 'probe' } | { kind: 'plug'; armId: string; joint: LeadName } | { kind: 'measure' } | { kind: 'note' };

/** An instrument probe touching a connection point. */
export interface Probe {
  conn: string;
  colour: number;
}

export type BenchQuality = 'low' | 'medium' | 'high';
const QUALITY_KEY = 'tariro.benchQuality';
function loadQuality(): BenchQuality | null {
  try {
    const q = localStorage.getItem(QUALITY_KEY);
    return q === 'low' || q === 'medium' || q === 'high' ? q : null;
  } catch {
    return null;
  }
}
function saveQuality(q: BenchQuality) {
  try {
    localStorage.setItem(QUALITY_KEY, q);
  } catch {
    /* chosen again next time */
  }
}
/** Graphics drawn by the processor (no GPU driver): start on Low so the bench stays usable. */
function softwareRenderer(r: THREE.WebGLRenderer): boolean {
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|software|softpipe/i.test(name);
  } catch {
    return false;
  }
}

export interface BenchEvents {
  select(id: string | null): void;
  place(kind: PlaceableKind, row: number, col: number, rotation: PartTurn): void;
  move(id: string, row: number, col: number): void;
  wire(from: string, to: string): void;
  /** While running: a button pressed or released, a switch flipped. */
  operate(partId: string, value: number): void;
  /** Probe mode: the learner clicked a connection point, or a part (for the ammeter). */
  probe(conn: string | undefined, partId: string | undefined): void;
  /** Text describing what the pointer is over (null when nothing). */
  hover(text: string | null): void;
  /** Can this part go here? (checked by the owner, which knows the layout) */
  canPlace(part: Pick<PlacedPart, 'kind' | 'row' | 'col' | 'rotation'>, except?: string): boolean;
  /** Which pin or rail a connection point is joined to, for the hover text. */
  describe(id: string): string;
  /** The board was dragged to a new place (its centre, mm). */
  moveBoard(at: { x: number; z: number }): void;
  /** The breadboard was dragged (offset of its centre, mm). */
  moveBreadboard(at: { x: number; z: number }): void;
  /** The robot car was dragged to another place on the table (millimetres from its usual place). */
  moveCar(at: { x: number; z: number }): void;
  /** A wire's end moved to another connection, or its bends changed. */
  updateWire(id: string, patch: { from?: string; to?: string; via?: Array<{ x: number; z: number }> }): void;
  /** A test lead's probe or clip was put back on the table: its wire comes off. */
  removeWire?(id: string): void;
  /** The obstacles were moved, turned, added or removed (all of them, as they are now). */
  obstacles(list: Obstacle[]): void;
  /** A kit on the table (the servo arm, a PCA9685) was moved (all of them, as they are now). */
  fixtures(list: Fixture[]): void;
  /** One of the arm's parts was clicked (a servo: to choose where its lead goes). */
  pickArmPart?(fixtureId: string, part: ArmPart | undefined): void;
  /** Plug mode: the servo's lead was pushed onto a PCA9685 channel ("ch3"). */
  plugServo?(armId: string, joint: LeadName, pin: string): void;
  /** A servo's lead was clicked (not dragged): its servo in Details, its plug in the hand. */
  pickLead?(fixtureId: string, lead: LeadName): void;
  /** Plug mode: the learner clicked away from the PCA9685, putting the plug down. */
  endPlug?(): void;
  /** Measure or note mode: the point on the bench the learner clicked (mm; y is the height of what is there). */
  pointAt?(mode: 'measure' | 'note', p: { x: number; y: number; z: number }): void;
}

/** Which of the arm blocks' joints drives each of the Servo Mini Arm's servos (it has no wrist, joint 3). */
const ARM_JOINT_INDEX: Record<ArmJointName, number> = { base: 0, shoulder: 1, elbow: 2, gripper: 4 };

/** The Servo Mini Arm's base plate: its radius (mm), where its cables leave it for the table. */
const ARM_BASE_R = 72;
/** Where an unplugged arm servo's plug rests, in the arm's frame: in front of the base (z), one lane (x) per servo. */
const ARM_PLUG_Z = ARM_BASE_R + 22;
const ARM_PLUG_LANES: Record<ArmJointName, number> = { base: -24, shoulder: -8, elbow: 8, gripper: 24 };
/** The three sockets in the end of a resting arm plug (GND, V+, signal), across its lane. */
const ARM_SOCKETS: Record<string, number> = { G: -2.54, V: 0, S: 2.54 };

/** How near the pointer (screen pixels) a kit's pin counts as meant by the Wire tool. */
const KIT_PIN_REACH_PX = 12;

/** A named camera angle for the view buttons. */
export type ViewPreset = 'fit' | 'front' | 'top' | 'side' | 'angle';

/** What the board and breadboard are called when selected (the props panel shows them). */
export const BOARD_ID = 'board';
export const BREADBOARD_ID = 'breadboard';

const BB_D = 55;
const BB_H = 8.5;
/** Dupont jumper ends (as in the tariro-workbench-parts skill's jumper wires): housing size and cable radius, mm. */
const DUPONT_W = 2.54;
const DUPONT_L = 14;
/**
 * The test leads an instrument comes with, plugged into its jacks: the multimeter's probes (black in COM,
 * red in V/Ω) and the bench supply's crocodile clips (red on +, black on −). Until a lead is put on a point
 * it lies on the table in front of its instrument, ready to pick up.
 */
const TEST_LEADS: Record<string, Array<{ pin: string; colour: number; tip: 'probe' | 'clip'; parked: boolean }>> = {
  'tariro-multimeter': [
    { pin: 'COM', colour: 0x1d1d1f, tip: 'probe', parked: true },
    { pin: 'VOHM', colour: 0xd32f2f, tip: 'probe', parked: true },
    { pin: 'A', colour: 0xd32f2f, tip: 'probe', parked: false },
  ],
  'tariro-bench-psu': [
    { pin: 'POS', colour: 0xd32f2f, tip: 'clip', parked: true },
    { pin: 'NEG', colour: 0x1d1d1f, tip: 'clip', parked: true },
    { pin: 'GND', colour: 0x2e7d32, tip: 'clip', parked: false },
  ],
};
const LEAD_R = 1.1;
const LEAD_METAL = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 0.9, roughness: 0.3 });
const DUPONT_CABLE_R = 0.75;
const DUPONT_MAT = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.55 });
const DUPONT_DARK = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 });
const DUPONT_METAL = new THREE.MeshStandardMaterial({ color: 0xc8c6be, metalness: 1, roughness: 0.35 });
const PCB_Y = 4;
const PCB_T = 1.6;
const HEADER_H = 8.5;
/** Top of the board headers (the Malkon SMRS model uses the same height: SMRS_HEADER_TOP). */
const PIN_TOP = PCB_Y + PCB_T + HEADER_H;
/** How far the robot car may drive from its start (the table is 2.4 m across). */
const TABLE_REACH = 1000;
/** The car's front bumper, in its own frame (mm; the front is towards −z). */
const CAR_FRONT = -70;
/** The car's IR distance sensors: how far out from the middle they sit (mm), how far they turn out (degrees) and their reach (mm). */
const IR_SENSOR_X = 45;
const IR_SENSOR_TURN = 30;
const IR_RANGE = 800;
/**
 * A Sharp GP2Y0A21-type IR distance sensor's output, as a fraction of 5 V, for an obstacle `mm` away:
 * about 25 / (cm + 1) volts (2.3 V at 10 cm, 1.2 V at 20 cm, 0.6 V at 40 cm), and about 0.3 V with
 * nothing in range. Closer than 10 cm it reads as 10 cm.
 */
export function irLevel(mm: number | undefined): number {
  const cm = mm === undefined ? 80 : Math.min(80, Math.max(10, mm / 10));
  return Math.round((25 / (cm + 1) / 5) * 1000) / 1000;
}
/** How far ahead of a car with an ultrasonic sensor its wall stands (mm). */
const WALL_GAP = 500;
const LED_COLOURS: Record<string, number> = {
  red: 0xff2a1f,
  yellow: 0xffd000,
  green: 0x22dd55,
  blue: 0x2a7bff,
  white: 0xf0f4ff,
};
const BAND = [0x111111, 0x7a3b12, 0xd81b1b, 0xff7a00, 0xffd400, 0x1f9d3a, 0x1f5fd6, 0x8a33c9, 0x8c8c8c, 0xf2f2f2];

/** Resistor colour code: two digits, then the multiplier, then gold for ±5 %. */
export function resistorBands(ohms: number): number[] {
  const exp = Math.max(0, Math.floor(Math.log10(Math.max(ohms, 10))) - 1);
  const digits = Math.round(ohms / 10 ** exp);
  return [BAND[Math.floor(digits / 10) % 10]!, BAND[digits % 10]!, BAND[Math.min(exp, 9)]!, 0xc9a227];
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, px: number) => void, pxPerMm: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = Math.round(w * pxPerMm);
  c.height = Math.round(h * pxPerMm);
  const g = c.getContext('2d')!;
  draw(g, pxPerMm);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

interface PartView {
  group: THREE.Group;
  /** Materials tinted while selected. */
  materials: THREE.MeshStandardMaterial[];
  update(state: PartState | undefined, running: boolean): void;
  /** Called every frame while the bench animates (a turning motor), `dt` in seconds. */
  tick?(dt: number): void;
  /** A motor: how far its wheel has turned, in turns. */
  turns?(): number;
}

export class BenchScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 1, 3000);
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly bench: ReturnType<typeof buildWorkbench>;
  private readonly partsRoot = new THREE.Group();
  private readonly wiresRoot = new THREE.Group();
  private readonly marker: THREE.Mesh;
  /** Rings on the holes a part's legs will go into, while it is placed or dragged. */
  private readonly legMarkers: THREE.Mesh[] = [];
  private keyLight: THREE.DirectionalLight | null = null;
  private skyLight: THREE.HemisphereLight | null = null;
  /** Measure tool: its marks, line and label. */
  private readonly measureRoot = new THREE.Group();
  /** Notes pinned to the bench. */
  private readonly notesRoot = new THREE.Group();
  private xray = false;
  private markDown: { x: number; y: number; mode: 'measure' | 'note' } | null = null;
  private quality: BenchQuality = 'high';
  private readonly startMarker: THREE.Mesh;
  private readonly probesRoot = new THREE.Group();
  private ghost: THREE.Group | undefined;
  /** The board's pivot: at its centre where the learner put it, turned as they turned it. */
  private readonly boardPivot = new THREE.Group();
  private boardRoot = new THREE.Group();
  /** Where the breadboard has been moved to (offset of its centre, mm). */
  private bb: BreadboardPlacement = BREADBOARD_HOME;
  /** The breadboard's pivot (at its centre, turned as the learner turned it); the board drawing hangs inside it. */
  private breadboardGroup = new THREE.Group();
  /** The car's pivot (at its centre, moved and turned as it drives) and what rides on it. */
  private readonly carPivot = new THREE.Group();
  private readonly carInner = new THREE.Group();
  private readonly carParts = new THREE.Group();
  /** Where the car has driven to from its starting place: millimetres, and its turn (radians, + = left). */
  private carPose = { x: 0, z: 0, heading: 0 };
  /** The car has driven away from where it was put (Put the car back returns it there). */
  private carDriven = false;
  /** The car being dragged across the table (by the learner, with it selected). */
  private carDrag: { startX: number; startY: number; moved: boolean; grab: { dx: number; dz: number } } | null = null;
  /** The wheel turns of the simulated chip the car has already moved by. */
  private odo = { A: 0, B: 0, run: -1 };
  /** Obstacles on the table (walls, boxes, cones) and their models: the car's ultrasonic sensor sees them and the car stops against them. */
  private obstacles: Array<{ o: Obstacle; mesh: THREE.Object3D }> = [];
  /** Kits standing on the table (the servo arm, PCA9685 boards), kept across layout changes so their models do not reload. */
  private fixtures = new Map<string, { f: Fixture; view: FixtureView; custom?: { key: string; part: PartObject } }>();
  /** When the learner's parts last showed what the simulator says (for a spinning motor's pace). */
  private customShownAt = 0;
  private readonly fixturesRoot = new THREE.Group();
  /** The PCA9685's jumper wires to the board and the arm's servo cables. */
  private readonly fixtureWires = new THREE.Group();
  /** The arm servos' cables to the PCA9685 (drawn again as the arm moves). */
  private readonly armCables = new THREE.Group();
  /** A servo's cable being dragged to a channel (or off the board). */
  private cableDrag: { armId: string; joint: LeadName; startX: number; startY: number; moved: boolean; channel?: number | undefined; pin?: string | undefined } | null = null;
  private readonly heldCable = new THREE.Group();
  private readonly channelNumbers = new THREE.Group();
  private readonly armPoses = new Map<string, Record<ArmJointName, number>>();
  /** The first layout has been drawn in full (until then every change draws everything). */
  private built = false;
  /** An obstacle or a kit being dragged (it can move while the program runs). */
  private obDrag: { what: 'obstacle' | 'fixture'; id: string; part?: ArmPart | undefined; startX: number; startY: number; moved: boolean; grab: { dx: number; dz: number }; plug?: { holes: string[]; ok: boolean } | undefined } | null = null;
  /** What the car's ultrasonic sensor last reported (cm), so it is only reported when it changes. */
  private sonarCm = -1;
  /** What the car's IR distance sensors last told the simulator (0…1 of 5 V; −1: not yet). */
  private irSent = { left: -1, right: -1 };
  private place: BoardPlacement = ON_TABLE;
  /** The robot car, when there is one: motors on the board's terminals are its motors. */
  private chassis: ChassisView | undefined;
  /** Water pumps on the bench, and the plant pots their hoses can water. */
  private readonly pumps = new Map<string, PumpModule>();
  /** Blocks the arm can pick up: where each is now, which arm holds it, and each gripper's last state. */
  private readonly blockAt = new Map<string, THREE.Vector3>();
  private readonly blockHeld = new Map<string, string>();
  private readonly lastGrasp = new Map<string, { at: THREE.Vector3; closed: boolean }>();
  private readonly soilPots = new Map<string, THREE.Object3D>();
  private modelFailed = false;
  private views = new Map<string, PartView>();
  private wireMeshes = new Map<string, THREE.Mesh>();
  private layout: CircuitLayout = { version: 1, parts: [], wires: [] };
  private state: SimState | undefined;
  private running = false;
  private mode: BenchMode = { kind: 'select' };
  private selected: string | null = null;
  private wireStart: string | null = null;
  /** A new wire being pulled from a hole or pin (press, drag, let go on another), and its preview. */
  private newWire: { from: string; startX: number; startY: number; moved: boolean; target?: string | undefined } | null = null;
  private rubber: THREE.Object3D | undefined;
  /** Test leads lying ready on the table (a meter's probes, a supply's clips): drag one onto a point to use it. */
  private parkedLeads: Array<{ obj: THREE.Object3D; conn: string }> = [];
  private readonly coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private rotation: PartTurn = 0;
  private drag: { id: string; startX: number; startY: number; moved: boolean; target?: { row: number; col: number } } | null = null;
  private pressed: string | null = null;
  /** Handles on the selected wire: its two ends and its bends. */
  private readonly handlesRoot = new THREE.Group();
  /** A wire being reshaped: a bend moved (or just pulled out of the wire) or an end moved to another connection. */
  private wireDrag: {
    wireId: string;
    kind: 'via' | 'from' | 'to';
    index: number;
    via: Array<{ x: number; z: number }>;
    /** Pressed on the wire itself: a new bend goes in at `index` once the pointer moves. */
    pending: boolean;
    startX: number;
    startY: number;
    moved: boolean;
    target?: string | undefined;
  } | null = null;
  /** The board or the breadboard being dragged across the table. */
  private objDrag: { what: 'board' | 'breadboard'; startX: number; startY: number; moved: boolean; grab: { dx: number; dz: number }; at: { x: number; z: number }; ok: boolean } | null = null;
  private frame = 0;
  private lastFrame = 0;
  private animating = false;
  private disposed = false;
  private readonly resize: ResizeObserver;
  /** Space covered by side panels, in CSS px: the bench is centred in what is left. */
  private insets = { left: 0, right: 0 };

  constructor(
    private readonly host: HTMLElement,
    private board: BoardDefinition,
    private readonly events: BenchEvents,
    theme: 'dark' | 'light',
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bench-canvas';
    this.renderer.domElement.setAttribute('data-testid', 'bench-canvas');
    host.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 50;
    this.controls.maxDistance = 520;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
    this.controls.screenSpacePanning = true;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.addEventListener('change', () => this.requestRender());

    // Reflections: a neutral studio room for metal to mirror, so tinned header pins, nickel USB shells,
    // screw terminals and gold contacts look like metal (with nothing to reflect, metal renders nearly black).
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.6;
    pmrem.dispose();

    // Light: soft sky fill and one key light with shadows, like a desk lamp.
    const sky = new THREE.HemisphereLight(0xffffff, 0x404858, 1.2);
    this.scene.add(sky);
    this.skyLight = sky;
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-80, 220, 140);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -180, right: 180, top: 180, bottom: -180, near: 10, far: 600 });
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    this.keyLight = key;

    // A real workbench: a wooden top (its surface at y = 0) with a cutting mat, legs, a pegboard wall and the floor.
    this.bench = buildWorkbench(theme);
    this.scene.add(this.bench.group);
    this.setTheme(theme);

    // The robot car (board, chassis and its motors) can drive: they hang from a pivot at the car's centre.
    this.carPivot.position.set(0, 0, CHASSIS.z);
    this.carInner.position.set(0, 0, -CHASSIS.z);
    this.boardRoot.position.set(0, 0, -BOARD_Z);
    this.boardPivot.position.set(0, 0, BOARD_Z);
    this.boardPivot.add(this.boardRoot);
    this.carInner.add(this.boardPivot, this.carParts);
    this.carPivot.add(this.carInner);
    this.rebuildBreadboard();
    this.scene.add(this.breadboardGroup, this.carPivot, this.partsRoot, this.wiresRoot, this.handlesRoot, this.fixturesRoot, this.fixtureWires, this.armCables, this.heldCable, this.channelNumbers, this.measureRoot, this.notesRoot);
    this.rebuildBoard();

    const ring = (colour: number) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.55, 24), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.9, depthTest: false }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 10;
      m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.marker = ring(0x3fb950);
    this.startMarker = ring(0xffd166);
    for (let i = 0; i < 8; i++) this.legMarkers.push(ring(0x3fb950));
    this.setQuality(loadQuality() ?? (softwareRenderer(this.renderer) ? 'low' : 'high'));
    this.scene.add(this.probesRoot);

    this.resetView();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('dblclick', this.onDoubleClick);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        (mat as THREE.MeshStandardMaterial).map?.dispose();
        mat.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ───────────────────────── public controls ─────────────────────────

  setTheme(theme: 'dark' | 'light'): void {
    this.scene.background = new THREE.Color(theme === 'dark' ? 0x17181b : 0xd8d4cc);
    this.bench.setTheme(theme);
    this.requestRender();
  }

  setBoard(board: BoardDefinition): void {
    this.board = board;
    this.rebuildBoard();
    this.rebuildWires();
  }

  setInsets(left: number, right: number): void {
    this.insets = { left, right };
    this.fit();
  }

  setMode(mode: BenchMode): void {
    this.mode = mode;
    this.wireStart = null;
    this.showRubber(null);
    this.marker.scale.setScalar(1);
    this.showChannelNumbers(mode.kind === 'plug');
    this.startMarker.visible = false;
    this.removeGhost();
    if (mode.kind === 'place') {
      this.ghost = this.makePart({ id: 'ghost', kind: mode.part, row: 0, col: 1, rotation: this.rotation, colour: 'red', ohms: 220 }).group;
      this.ghost.visible = false;
      this.ghost.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat) {
          mat.transparent = true;
          mat.opacity = 0.55;
          mat.depthWrite = false;
        }
      });
      this.scene.add(this.ghost);
    }
    this.renderer.domElement.style.cursor = mode.kind === 'select' ? '' : 'crosshair';
    this.requestRender();
  }

  /** Rotation for the next part placed (R key while placing). */
  setPlacementRotation(rotation: PartTurn): void {
    this.rotation = rotation;
    if (this.mode.kind === 'place') this.setMode(this.mode);
  }

  /** A motor or a servo stands in front of the breadboard: the view takes it in. */
  private hasMotor(layout = this.layout): boolean {
    return layout.parts.some((p) => p.kind === 'dc-motor' || p.kind === 'servo' || p.kind === 'battery');
  }

  setLayout(layout: CircuitLayout, force = false): void {
    // Only the obstacles or the kits changed (one was dragged, added or removed): move them, nothing else is rebuilt.
    // Notes, the room and Safety mode are not shown by the models: changing only them rebuilds nothing.
    const { obstacles: _now, fixtures: _fNow, notes: _nNow, room: _rNow, safety: _sNow, ...restNow } = layout;
    const { obstacles: _before, fixtures: _fBefore, notes: _nBefore, room: _rBefore, safety: _sBefore, ...restBefore } = this.layout;
    void [_nNow, _rNow, _sNow, _nBefore, _rBefore, _sBefore];
    const same = JSON.stringify(restNow) === JSON.stringify(restBefore);
    if (!force && this.built && same && JSON.stringify([_now, _fNow]) === JSON.stringify([_before, _fBefore])) {
      this.layout = layout;
      return;
    }
    const onlyThose = same && JSON.stringify([_now, _fNow]) !== JSON.stringify([_before, _fBefore]);
    if (!force && this.built && onlyThose) {
      this.layout = layout;
      for (const { mesh } of this.obstacles) this.partsRoot.remove(mesh);
      this.buildObstacles();
      this.syncFixtures();
      this.applySelection();
      if (this.xray) this.applyXray();
      return;
    }
    this.built = true;
    if (force) this.place = { ...this.place, x: Number.NaN };
    // A motor stands outside the usual view (in front of the breadboard, or beside the board on
    // its screw terminals): when the first one appears there, widen the view to show it.
    // Kits and parts on the table (a catalogue sensor, a servo) stand in front of it too: the first ones widen it as well.
    const frame = (l: CircuitLayout) => (l.parts.some((p) => p.kind === 'chassis') ? 3 : l.parts.some((p) => p.terminal) ? 2 : this.hasMotor(l) ? 1 : 0) + (l.breadboardSize === 'full' ? 0.5 : 0) + (l.fixtures?.length ? 4 : 0);
    const wider = frame(layout) > frame(this.layout);
    this.layout = layout;
    // The board stands on the table, on the robot car's deck when there is a chassis, or in the breadboard.
    const place = boardPlacement(layout, this.board);
    const bb = breadboardPlacement(layout);
    if (bb.cols !== this.bb.cols) {
      this.bb = bb;
      this.rebuildBreadboard();
    }
    if (force || place.x !== this.place.x || place.z !== this.place.z || place.lift !== this.place.lift || place.turn !== this.place.turn || bb.x !== this.bb.x || bb.z !== this.bb.z || bb.turn !== this.bb.turn) {
      this.place = place;
      this.bb = bb;
      this.boardPivot.position.set(place.x, place.lift, place.z);
      this.boardPivot.rotation.y = (place.turn * Math.PI) / 2;
      this.placeBreadboard();
      this.rebuildWires();
    }
    if (wider) this.resetView();
    // The learner chooses what is on the bench: it starts empty.
    this.breadboardGroup.visible = showsBreadboard(layout);
    this.boardRoot.visible = showsBoard(layout);
    if (!layout.parts.some((p) => p.kind === 'chassis')) this.resetCar();
    // A car standing where it started (or moved there) stands where it was put, facing the way it was turned to.
    else if (this.carAtHome() || this.carPose.heading !== this.homeHeading()) this.resetCar();
    // The board rides on the car's deck, or stands on the table once it is taken off the car.
    const rides = boardOnCar(layout);
    if (rides && this.boardPivot.parent !== this.carInner) this.carInner.add(this.boardPivot);
    else if (!rides && this.boardPivot.parent !== this.scene) this.scene.add(this.boardPivot);
    for (const v of this.views.values()) this.disposeGroup(v.group);
    this.views.clear();
    this.pumps.clear();
    this.soilPots.clear();
    this.partsRoot.clear();
    this.carParts.clear();
    // The chassis first: the motors on its terminals are drawn as its own motors.
    this.chassis = undefined;
    for (const p of [...layout.parts].sort((a, b) => (a.kind === 'chassis' ? 0 : 1) - (b.kind === 'chassis' ? 0 : 1))) {
      const view = this.makePart(p);
      this.views.set(p.id, view);
      // The chassis and the motors it carries ride on the car; everything else stays on the table.
      // A car motor wired to the breadboard stays on the table's frame: its leads reach the holes there.
      const rides = p.kind === 'chassis' || (!!this.chassis && !!carSideOf(layout, p) && !!p.terminal);
      (rides ? this.carParts : this.partsRoot).add(view.group);
    }
    this.aimPumps();
    this.buildObstacles();
    this.syncFixtures();
    this.rebuildWires();
    this.applySelection();
    this.updateParts();
    if (this.xray) this.applyXray();
  }

  /** A pump's hose runs to the plant pot on the bench (the first one), to water its soil. */
  private aimPumps(): void {
    const pot = [...this.soilPots.values()][0];
    if (!pot) return;
    this.partsRoot.updateMatrixWorld(true);
    // The soil's surface in the pot's frame, a little to the side of the probe.
    const soil = pot.localToWorld(new THREE.Vector3(8, 36, 4));
    for (const pump of this.pumps.values()) pump.aimAt(pump.group.worldToLocal(soil.clone()));
  }

  /** The kits on the table: new ones built, gone ones removed, every one moved to where it is now. */
  private syncFixtures(): void {
    const list = this.layout.fixtures ?? [];
    // A learner's part is built from its definition, and built again when that changes (a new version).
    const customKey = (f: Fixture) => {
      const def = customPartOf(this.layout, f);
      return def ? `${def.id}@${def.version}@${def.updatedAt}` : 'missing';
    };
    for (const [id, x] of this.fixtures)
      if (!list.some((f) => f.id === id && f.kind === x.f.kind && (f.kind !== 'custom' || customKey(f) === x.custom?.key))) {
        if (x.custom) x.custom.part.dispose();
        else this.disposeGroup(x.view.group);
        x.view.group.removeFromParent();
        this.fixtures.delete(id);
      }
    for (const f of list) {
      let x = this.fixtures.get(f.id);
      if (!x && f.kind === 'custom') {
        const def = customPartOf(this.layout, f);
        const group = new THREE.Group();
        group.userData['fixtureId'] = f.id;
        let custom: { key: string; part: PartObject } | undefined;
        if (def) {
          const part = buildPartObject(def, { pinRadius: 1.3 });
          group.add(part.group);
          // Its model loads after the part is drawn: an outline drawn round it before then is redrawn round the model.
          // What it shows (a supply's screen, a dial) was set before the model came, so it is set again.
          void part.ready.then(() => {
            this.showCustomParts();
            if (this.selected === f.id) this.applySelection();
            else this.requestRender();
          });
          custom = { key: customKey(f), part };
        } else {
          // Its definition is gone from the project: a grey box where it stood, to remove.
          group.add(new THREE.Mesh(new THREE.BoxGeometry(40, 20, 40).translate(0, 10, 0), new THREE.MeshStandardMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.5 })));
          custom = { key: 'missing', part: { group: new THREE.Group(), shapes: new Map(), pins: new Map(), mounts: new Map(), setActivity: () => {}, ready: Promise.resolve(), dispose: () => this.disposeGroup(group) } };
        }
        this.fixturesRoot.add(group);
        x = { f, view: { group }, custom };
        this.fixtures.set(f.id, x);
      }
      if (!x) {
        const view = buildFixture(
          f.kind,
          () => {
            this.rebuildFixtureWires();
            this.applySelection();
            this.requestRender();
          },
          (err: unknown) => console.warn(`The ${f.kind} model could not load`, err),
        );
        view.group.userData['fixtureId'] = f.id;
        this.fixturesRoot.add(view.group);
        x = { f, view };
        this.fixtures.set(f.id, x);
      }
      x.f = { ...f };
      x.view.setParts?.(armParts(f));
      this.showLooseLeads(x);
    }
    this.placeFixtures();
    this.poseArms();
  }

  /** A servo whose lead is not plugged onto a PCA9685 channel shows its own lead and plug (not the one in the hand). */
  private showLooseLeads(x: { f: Fixture; view: FixtureView }, held?: ArmJointName): void {
    const hasPca = [...this.fixtures.values()].some((q) => q.f.kind === 'pca9685');
    // The bench draws every cable itself (a loose one rests its plug on the table), so the model's own leads stay hidden.
    void hasPca;
    void held;
    x.view.setLooseLeads?.({});
  }

  private placeFixtures(): void {
    for (const { f, view } of this.fixtures.values()) {
      // A part no longer fastened to the robot car comes back onto the table.
      if (!f.attachedTo && view.group.parent !== this.fixturesRoot) this.fixturesRoot.add(view.group);
      if (f.kind === 'block' && this.running && this.blockAt.has(f.id)) view.group.position.copy(this.blockAt.get(f.id)!);
      else view.group.position.set(f.x, 0, f.z);
      view.group.rotation.y = (f.turn * Math.PI) / 180;
      // A learner's part pushed into the breadboard: on the breadboard's top, along the row its legs are in.
      // Across the centre channel (as a chip), its first half of legs lies along row e.
      const plug = f.holes?.length ? customPartOf(this.layout, f)?.plug : undefined;
      const straddle = !!plug?.straddle;
      const along = f.holes?.length ? (straddle ? f.holes.slice(0, f.holes.length / 2) : f.holes) : [];
      const a = along.length ? this.hole(along[0]!) : undefined;
      const b = along.length ? this.hole(along.at(-1)!) : undefined;
      const all = (f.holes ?? []).map((h) => this.hole(h)).filter((p): p is { x: number; z: number } => !!p);
      if (a && b && all.length) {
        // Its legs go `depth` into the holes, so it sits that much lower (a module's header down to its plastic).
        view.group.position.set(all.reduce((n, p) => n + p.x, 0) / all.length, BB_H - (plug?.depth ?? 0), all.reduce((n, p) => n + p.z, 0) / all.length);
        view.group.rotation.set(0, along.length > 1 ? Math.atan2(-(b.z - a.z), b.x - a.x) : (this.bb.turn * Math.PI) / 2, 0);
      }
    }
    this.fastenParts();
    this.rebuildFixtureWires();
    this.requestRender();
  }

  /**
   * Parts fastened to another by their attachment points (or to the robot car): each is turned so its
   * point faces the other's (at any angle: a part with a sideways point on an upward one tips onto its
   * side), as upright as that allows, plus its own turn about the joint; and moved so the two points
   * meet. A part fastened to the car (or to a part on it) hangs from the car's pivot, so it drives with
   * the car. Chains of parts follow in order.
   */
  private fastenParts(): void {
    const done = new Set<string>();
    const car = this.layout.parts.find((p) => p.kind === 'chassis');
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const { f, view } of this.fixtures.values()) {
        const at = f.attachedTo;
        if (!at || done.has(f.id)) continue;
        const own = customPartOf(this.layout, f)?.mounts.find((m) => m.id === at.own);
        // The part it is fastened to: the car, or another part (placed first, if it is fastened too).
        let container: THREE.Object3D;
        let mount: { position: readonly number[]; normal: readonly number[] } | undefined;
        let base = new THREE.Quaternion();
        let origin = new THREE.Vector3();
        if (car && at.fixture === car.id) {
          container = this.carPivot;
          mount = CAR_MOUNTS.find((m) => m.id === at.mount);
        } else {
          const target = this.fixtures.get(at.fixture);
          if (target?.f.attachedTo && !done.has(target.f.id)) continue;
          if (!target) {
            done.add(f.id);
            continue;
          }
          container = target.view.group.parent ?? this.fixturesRoot;
          mount = customPartOf(this.layout, target.f)?.mounts.find((m) => m.id === at.mount);
          base = target.view.group.quaternion.clone();
          origin = target.view.group.position.clone();
        }
        done.add(f.id);
        moved = true;
        if (!mount || !own) continue;
        if (view.group.parent !== container) container.add(view.group);
        const point = new THREE.Vector3(...(mount.position as [number, number, number])).applyQuaternion(base).add(origin);
        const towards = new THREE.Vector3(...(mount.normal as [number, number, number])).applyQuaternion(base).normalize().negate();
        const q = fastenRotation(new THREE.Vector3(...own.normal), towards, base, (f.turn * Math.PI) / 180);
        view.group.quaternion.copy(q);
        view.group.position.copy(point.sub(new THREE.Vector3(...own.position).applyQuaternion(q)));
      }
      if (!moved) break;
    }
  }

  /** What follows the kits: the learner's wires to their pins, and the arm servos' cables. */
  private rebuildFixtureWires(): void {
    this.rebuildWires(false);
    this.rebuildArmCables();
  }

  /**
   * Each arm servo's cable (brown GND, red V+, orange PWM side by side), from where its lead leaves
   * the servo's case, down the arm to the edge of the base facing the PCA9685, across the table, and
   * into a 3-pin plug pushed onto its channel's pins. Drawn again whenever the arm moves.
   */
  private rebuildArmCables(holding?: { armId: string; joint: LeadName }): void {
    this.disposeGroup(this.armCables);
    this.armCables.clear();
    const pca = [...this.fixtures.values()].find((x) => x.f.kind === 'pca9685');
    this.scene.updateMatrixWorld(true);
    const G = PCA_GEOMETRY;
    const onPca = (x: number, y: number, z: number) => (pca ? pca.view.group.localToWorld(new THREE.Vector3(x, y, z)) : new THREE.Vector3(x, y, z));
    const plugBottom = 6;
    const plugTop = 20;
    const plugMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.6 });
    const WIRES = [
      ['gnd', 0x6d4c41, -1.15],
      ['vplus', 0xd32f2f, 0],
      ['pwm', 0xfb8c00, 1.15],
    ] as const;
    for (const { f, view } of this.fixtures.values()) {
      if (f.kind !== 'servo-arm') continue;
      const exits = view.leadExits?.();
      if (!exits) continue;
      const joints = f.joints ?? DEFAULT_ARM_JOINTS;
      const centre = view.group.getWorldPosition(new THREE.Vector3());
      // Towards the PCA9685 (or, with none on the bench, the front of the table).
      const toPca = pca ? onPca(0, 0, 0).sub(centre).setY(0).normalize() : new THREE.Vector3(0, 0, 1);
      const across = new THREE.Vector3(-toPca.z, 0, toPca.x);
      (['base', 'shoulder', 'elbow', 'gripper'] as const).forEach((name, k) => {
        if (!armParts(f).includes(JOINT_SERVO[name])) return;
        if (holding && holding.armId === f.id && holding.joint === name) return; // in the hand
        const plug1 = parseChannelPlug(joints[name].pin);
        const board1 = plug1 ? plugBoard(joints[name].pin, [...this.fixtures.values()].map((q) => q.f)) : undefined;
        const boardView = board1 && this.fixtures.get(board1.id)?.view;
        const ch = plug1 && boardView ? [joints[name].pin, String(plug1.channel)] : null;
        if (!ch || !boardView) {
          // Not plugged in: its cable runs down to the base, and its plug rests on the table in front
          // of the arm (always the same spot, so jumper wires to its sockets stay put), the four side by side.
          if (joints[name].pin && !ch) return; // on a board pin (projects from before plugs)
          const exit = exits[name];
          if (!exit) return;
          const local = (x: number, y: number, z: number) => view.group.localToWorld(new THREE.Vector3(x, y, z));
          const lane = ARM_PLUG_LANES[name];
          const turn = view.group.getWorldQuaternion(new THREE.Quaternion());
          const loosePlug = new THREE.Mesh(new THREE.BoxGeometry(7.8, 4.6, 14), plugMat);
          loosePlug.position.copy(local(lane, 2.6, ARM_PLUG_Z));
          loosePlug.quaternion.copy(turn);
          loosePlug.castShadow = true;
          loosePlug.userData['cable'] = { armId: f.id, joint: name };
          this.armCables.add(loosePlug);
          const forward = local(0, 0, 1).sub(local(0, 0, 0)).normalize();
          for (const [, colour, off] of WIRES) {
            const start = exit.at.clone().add(local(off, 0, 0).sub(local(0, 0, 0)));
            const onPlate = local(lane + off, 5.6, ARM_BASE_R - 10);
            const end = local(lane + off, 2.4, ARM_PLUG_Z - 7);
            const path = new THREE.CurvePath<THREE.Vector3>();
            path.add(new THREE.CubicBezierCurve3(start, start.clone().add(exit.dir.clone().multiplyScalar(12)), onPlate.clone().add(new THREE.Vector3(0, Math.max(18, (start.y - onPlate.y) * 0.6), 0)), onPlate));
            path.add(new THREE.CubicBezierCurve3(onPlate, onPlate.clone().add(forward.clone().multiplyScalar(8)), end.clone().sub(forward.clone().multiplyScalar(8)).add(new THREE.Vector3(0, 3, 0)), end));
            const m = new THREE.Mesh(new THREE.TubeGeometry(path, 80, 0.5, 6), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
            m.castShadow = true;
            m.userData['cable'] = { armId: f.id, joint: name };
            this.armCables.add(m);
          }
          return;
        }
        const x = G.channelX[Number(ch[1])] ?? 0;
        // That board's frame (with several PCA9685s each plug goes to its own).
        const onPca = (px: number, py: number, pz: number) => boardView.group.localToWorld(new THREE.Vector3(px, py, pz));
        const pcaTurn = boardView.group.getWorldQuaternion(new THREE.Quaternion());
        // The plug on the channel's three pins (GND, V+, PWM rows).
        const plug = new THREE.Mesh(new THREE.BoxGeometry(2.5, plugTop - plugBottom, 7.8), plugMat);
        plug.position.copy(onPca(x, (plugTop + plugBottom) / 2, G.rows.vplus));
        plug.quaternion.copy(pcaTurn);
        plug.castShadow = true;
        plug.userData['cable'] = { armId: f.id, joint: name };
        this.armCables.add(plug);
        const exit = exits[name];
        if (!exit) return;
        const lane = (k - 1.5) * 4.5; // the four cables lie side by side on the table
        // From the arm towards this channel's plug, on the table.
        const plugAt = onPca(x, 0, G.rows.vplus);
        const flat = plugAt.clone().sub(centre).setY(0);
        const dist = flat.length();
        const u = flat.normalize();
        const n = new THREE.Vector3(-u.z, 0, u.x);
        const up = (h: number) => new THREE.Vector3(0, h, 0);
        for (const [row, colour, off] of WIRES) {
          const end = onPca(x, plugTop, G.rows[row]);
          const start = exit.at.clone().add(across.clone().multiplyScalar(off));
          const out = start.clone().add(exit.dir.clone().multiplyScalar(12));
          const path = new THREE.CurvePath<THREE.Vector3>();
          if (dist < ARM_BASE_R + 40) {
            // The PCA9685 right by the arm: one hanging curve from the servo into the plug.
            path.add(new THREE.CubicBezierCurve3(start, out, end.clone().add(up(28)), end.clone().add(up(-1))));
          } else {
            const side = n.clone().multiplyScalar(lane + off);
            // Down onto the base plate at its edge facing the plug, over the edge, flat across the
            // table, and up and down into the plug: separate pieces, so nothing sags or loops.
            const onPlate = centre.clone().add(u.clone().multiplyScalar(ARM_BASE_R - 10)).add(side).setY(5.6);
            const onTable = centre.clone().add(u.clone().multiplyScalar(ARM_BASE_R + 14)).add(side).setY(1.4);
            const nearPlug = plugAt.clone().sub(u.clone().multiplyScalar(22)).add(n.clone().multiplyScalar(off)).setY(1.4);
            const drop = Math.max(18, (start.y - onPlate.y) * 0.6);
            path.add(new THREE.CubicBezierCurve3(start, out, onPlate.clone().add(up(drop)), onPlate));
            path.add(new THREE.CubicBezierCurve3(onPlate, onPlate.clone().add(u.clone().multiplyScalar(8)), onTable.clone().sub(u.clone().multiplyScalar(8)).add(up(3)), onTable));
            path.add(new THREE.LineCurve3(onTable, nearPlug));
            path.add(new THREE.CubicBezierCurve3(nearPlug, nearPlug.clone().add(u.clone().multiplyScalar(12)), end.clone().add(up(16)), end.clone().add(up(-1))));
          }
          const m = new THREE.Mesh(new THREE.TubeGeometry(path, 120, 0.5, 6), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
          m.castShadow = true;
          m.userData['cable'] = { armId: f.id, joint: name };
          this.armCables.add(m);
        }
      });
    }
    // Servos on their own: the plug resting in front of the servo, or pushed onto its PCA9685 channel.
    for (const { f, view } of this.fixtures.values()) {
      if (f.kind !== 'servo' || (holding && holding.armId === f.id)) continue;
      const exit = view.leadExits?.()?.servo;
      if (!exit) continue;
      const tag = { armId: f.id, joint: 'servo' as const };
      const plug1 = parseChannelPlug(f.lead ?? '');
      const board1 = plug1 ? plugBoard(f.lead ?? '', [...this.fixtures.values()].map((q) => q.f)) : undefined;
      const boardView = board1 && this.fixtures.get(board1.id)?.view;
      const up = (h: number) => new THREE.Vector3(0, h, 0);
      if (!plug1 || !boardView) {
        const turn = view.group.getWorldQuaternion(new THREE.Quaternion());
        const loosePlug = new THREE.Mesh(new THREE.BoxGeometry(14, 4.6, 7.8), plugMat);
        loosePlug.position.copy(exit.plug);
        loosePlug.quaternion.copy(turn);
        loosePlug.castShadow = true;
        loosePlug.userData['cable'] = tag;
        this.armCables.add(loosePlug);
        const back = exit.plug.clone().sub(exit.dir.clone().multiplyScalar(-7)); // the plug's end towards the servo
        const across = new THREE.Vector3(-exit.dir.z, 0, exit.dir.x);
        for (const [, colour, off] of WIRES) {
          const o = across.clone().multiplyScalar(off);
          const start = exit.at.clone().add(o);
          const end = back.clone().add(o).setY(2.4);
          const curve = new THREE.CubicBezierCurve3(start, start.clone().add(exit.dir.clone().multiplyScalar(8)), end.clone().sub(exit.dir.clone().multiplyScalar(8)).add(up(2)), end);
          const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 30, 0.5, 6), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
          m.castShadow = true;
          m.userData['cable'] = tag;
          this.armCables.add(m);
        }
        continue;
      }
      const x = G.channelX[plug1.channel] ?? 0;
      const onPca = (px: number, py: number, pz: number) => boardView.group.localToWorld(new THREE.Vector3(px, py, pz));
      const pcaTurn = boardView.group.getWorldQuaternion(new THREE.Quaternion());
      const plug = new THREE.Mesh(new THREE.BoxGeometry(2.5, plugTop - plugBottom, 7.8), plugMat);
      plug.position.copy(onPca(x, (plugTop + plugBottom) / 2, G.rows.vplus));
      plug.quaternion.copy(pcaTurn);
      plug.castShadow = true;
      plug.userData['cable'] = tag;
      this.armCables.add(plug);
      const plugAt = onPca(x, 0, G.rows.vplus);
      const flat = plugAt.clone().sub(exit.at).setY(0);
      const dist = flat.length();
      const u = flat.normalize();
      const n = new THREE.Vector3(-u.z, 0, u.x);
      for (const [row, colour, off] of WIRES) {
        const end = onPca(x, plugTop, G.rows[row]);
        const start = exit.at.clone().add(n.clone().multiplyScalar(off));
        const out = start.clone().add(exit.dir.clone().multiplyScalar(10));
        const path = new THREE.CurvePath<THREE.Vector3>();
        if (dist < 60) path.add(new THREE.CubicBezierCurve3(start, out, end.clone().add(up(24)), end.clone().add(up(-1))));
        else {
          // Down to the table beside the servo, flat across it, and up and down into the plug.
          const onTable = start.clone().add(u.clone().multiplyScalar(14)).setY(1.4);
          const nearPlug = plugAt.clone().sub(u.clone().multiplyScalar(22)).add(n.clone().multiplyScalar(off)).setY(1.4);
          path.add(new THREE.CubicBezierCurve3(start, out, onTable.clone().add(up(4)), onTable));
          path.add(new THREE.LineCurve3(onTable, nearPlug));
          path.add(new THREE.CubicBezierCurve3(nearPlug, nearPlug.clone().add(u.clone().multiplyScalar(12)), end.clone().add(up(16)), end.clone().add(up(-1))));
        }
        const m = new THREE.Mesh(new THREE.TubeGeometry(path, 100, 0.5, 6), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
        m.castShadow = true;
        m.userData['cable'] = tag;
        this.armCables.add(m);
      }
    }
  }

  /**
   * Point each arm's servos: while the program runs, at the angle the program drives each joint's pin
   * to (a servo pulse: 0.544 ms for 0° to 2.4 ms for 180° in a 20 ms frame); otherwise where the
   * learner set them. A pin the program does not drive keeps its joint where it was.
   */
  private poseArms(): void {
    let moved = false;
    // A servo on its own: its horn where the program drives it (with power), else where the learner set it.
    for (const { f, view } of this.fixtures.values())
      if (f.kind === 'servo') view.setAngle?.(Math.round((this.running ? this.state?.parts[f.id]?.angle : undefined) ?? f.angle ?? 90));
    for (const { f, view } of this.fixtures.values()) {
      if (!view.setPose) continue;
      const joints = f.joints ?? DEFAULT_ARM_JOINTS;
      const pose = {} as Record<ArmJointName, number>;
      for (const name of ['base', 'shoulder', 'elbow', 'gripper'] as const) {
        // While the program runs: the simulator's servo on that joint's pin or PCA9685 channel (it turns
        // only with power), or the arm blocks' own joint (0 base, 1 shoulder, 2 elbow, 4 gripper).
        const sim = this.running ? (this.state?.parts[`${f.id}:${name}`]?.angle ?? this.state?.parts[`arm:${ARM_JOINT_INDEX[name]}`]?.angle) : undefined;
        pose[name] = Math.round(sim ?? joints[name].angle);
      }
      if (JSON.stringify(this.armPoses.get(f.id)) !== JSON.stringify(pose)) moved = true;
      this.armPoses.set(f.id, pose);
      view.setPose(pose);
    }
    this.moveBlocks();
    if (moved) this.rebuildArmCables();
  }

  /**
   * Blocks on the table and the arm's gripper: while the program runs, a gripper that closes with a
   * block between its jaws picks it up and carries it; when it opens, the block drops onto the table
   * where it is. When the program stops, every block goes back to where it was put.
   */
  private moveBlocks(): void {
    const blocks = [...this.fixtures.values()].filter((x) => x.f.kind === 'block');
    if (!blocks.length) return;
    const arms = [...this.fixtures.values()].filter((x) => x.view.grasp);
    this.fixturesRoot.updateMatrixWorld(true);
    const grasps = new Map<string, { at: THREE.Vector3; closed: boolean }>();
    for (const a of arms) {
      const g = a.view.grasp!();
      if (g) grasps.set(a.f.id, { at: this.fixturesRoot.worldToLocal(g.at.clone()), closed: g.closed });
    }
    for (const b of blocks) {
      const home = new THREE.Vector3(b.f.x, 0, b.f.z);
      if (!this.running) {
        this.blockHeld.delete(b.f.id);
        this.blockAt.set(b.f.id, home);
        b.view.group.position.copy(home);
        continue;
      }
      const at = this.blockAt.get(b.f.id) ?? home;
      const by = this.blockHeld.get(b.f.id);
      if (by) {
        const g = grasps.get(by);
        if (g?.closed) at.set(g.at.x, Math.max(g.at.y - BLOCK_SIZE / 2, 0), g.at.z);
        else {
          // Let go: it drops straight down onto the table, under the jaws.
          this.blockHeld.delete(b.f.id);
          if (g) at.set(g.at.x, 0, g.at.z);
          else at.y = 0;
        }
      } else
        for (const [armId, g] of grasps) {
          const before = this.lastGrasp.get(armId);
          const centre = at.clone().add(new THREE.Vector3(0, BLOCK_SIZE / 2, 0));
          // Closed since the last update, with the block between its jaws then or now (updates can
          // be far apart while the computer is busy: the arm may already be lifting).
          const near = [g.at, ...(before ? [before.at] : [])].some((p) => p.distanceTo(centre) < BLOCK_SIZE * 1.4);
          if (g.closed && !(before?.closed ?? false) && near) {
            this.blockHeld.set(b.f.id, armId);
            at.set(g.at.x, Math.max(g.at.y - BLOCK_SIZE / 2, 0), g.at.z);
            break;
          }
        }
      this.blockAt.set(b.f.id, at);
      b.view.group.position.copy(at);
    }
    for (const [armId, g] of grasps) this.lastGrasp.set(armId, g);
    // A held block keeps the jaws from closing further than its sides.
    for (const a of arms) a.view.setGripStop?.([...this.blockHeld.values()].includes(a.f.id) ? BLOCK_GRIP_DEG : undefined);
  }

  /** Where an arm's gripper is now, on the table (mm), and whether it is closed (for tests and tuning). */
  armGrasp(id: string): { x: number; y: number; z: number; closed: boolean } | undefined {
    const a = this.fixtures.get(id);
    const g = a?.view.grasp?.();
    if (!g) return undefined;
    this.fixturesRoot.updateMatrixWorld(true);
    const p = this.fixturesRoot.worldToLocal(g.at.clone());
    return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10, closed: g.closed };
  }

  /** Where an arm's gripper would be with its servos at `pose` (for tests and tuning); the arm goes back afterwards. */
  armGraspAt(id: string, pose: Record<ArmJointName, number>): { x: number; y: number; z: number } | undefined {
    const a = this.fixtures.get(id);
    if (!a?.view.setPose || !a.view.grasp) return undefined;
    a.view.setPose(pose);
    this.fixturesRoot.updateMatrixWorld(true);
    const g = a.view.grasp();
    const back = this.armPoses.get(id);
    if (back) a.view.setPose(back);
    if (!g) return undefined;
    const p = this.fixturesRoot.worldToLocal(g.at.clone());
    return { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) };
  }

  /** Where a block is now (for tests). */
  blockPosition(id: string): { x: number; y: number; z: number; held: boolean } | undefined {
    const p = this.blockAt.get(id) ?? (this.fixtures.get(id) ? new THREE.Vector3(this.fixtures.get(id)!.f.x, 0, this.fixtures.get(id)!.f.z) : undefined);
    return p ? { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), held: this.blockHeld.has(id) } : undefined;
  }

  /** Where each arm's servos point now (for tests). */
  armPose(id: string): Record<ArmJointName, number> | undefined {
    return this.armPoses.get(id);
  }

  /** Where a servo's body is on screen, just inside its case from where its lead leaves (for tests). */
  screenOfServo(armId: string, joint: LeadName): { x: number; y: number } | undefined {
    const arm = this.fixtures.get(armId);
    const exit = arm?.view.leadExits?.()?.[joint];
    if (!arm || !exit) return undefined;
    // Its plug (resting on the table, or on its channel), where a child would grab it.
    const plug = this.armCables.children.find((m) => (m as THREE.Mesh).geometry?.type === 'BoxGeometry' && (m.userData['cable'] as { armId?: string; joint?: string } | undefined)?.armId === armId && (m.userData['cable'] as { joint?: string }).joint === joint);
    const p = this.screenOfPoint(plug ? plug.position.clone() : exit.at.clone().sub(exit.dir.clone().multiplyScalar(8)));
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }

  /** Where a PCA9685 channel's header column is on screen (for tests). */
  screenOfChannel(channel: number): { x: number; y: number } | undefined {
    const pca = [...this.fixtures.values()].find((x) => x.f.kind === 'pca9685');
    if (!pca) return undefined;
    pca.view.group.updateWorldMatrix(true, false);
    const p = this.screenOfPoint(pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[channel]!, PCA_GEOMETRY.pinTop, PCA_GEOMETRY.rows.vplus)));
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }

  /** The kits on the table (for tests). */
  /** Where a kit is shown on the table now (a part in the breadboard, or fastened to another, is not at its own x and z). */
  fixtureShownAt(id: string): { x: number; z: number } | undefined {
    const g = this.fixtures.get(id)?.view.group;
    const p = g?.getWorldPosition(new THREE.Vector3());
    return p ? { x: Math.round(p.x), z: Math.round(p.z) } : undefined;
  }

  /** For tests: a kit's position (mm) and heading (degrees) as shown. */
  fixtureWorld(id: string): { x: number; y: number; z: number; yaw: number; tilt: number } | undefined {
    const g = this.fixtures.get(id)?.view.group;
    if (!g) return undefined;
    g.updateWorldMatrix(true, false);
    const p = g.getWorldPosition(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
    const e = new THREE.Euler().setFromQuaternion(g.getWorldQuaternion(new THREE.Quaternion()), 'YXZ');
    return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10, yaw: Math.round((e.y * 180) / Math.PI), tilt: Math.round((Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI) };
  }

  fixtureList(): Fixture[] {
    return [...this.fixtures.values()].map((x) => ({ ...x.f }));
  }

  /** Where a kit is on screen (for tests). */
  screenOfFixture(id: string): { x: number; y: number } | undefined {
    const x = this.fixtures.get(id);
    if (!x) return undefined;
    const p = this.screenOfPoint(new THREE.Vector3(x.f.x, 20, x.f.z));
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }

  /** Draw instrument probes: a coloured tip on each point, with its lead rising out of the bench. */
  setProbes(probes: Probe[]): void {
    this.disposeGroup(this.probesRoot);
    this.probesRoot.clear();
    for (const p of probes) {
      const at = this.pos(p.conn);
      if (!at) continue;
      const y = this.connY(p.conn);
      const mat = new THREE.MeshStandardMaterial({ color: p.colour, roughness: 0.35, emissive: p.colour, emissiveIntensity: 0.25 });
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.7, 3, 16).rotateX(Math.PI), new THREE.MeshStandardMaterial({ color: 0xd0d0d0, metalness: 0.9, roughness: 0.25 }));
      tip.position.set(at.x, y + 1.5, at.z);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.1, 12, 20), mat);
      handle.position.set(at.x, y + 9, at.z);
      const lead = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(at.x, y + 15, at.z), new THREE.Vector3(at.x, y + 30, at.z + 10), new THREE.Vector3(at.x * 0.5, y + 45, at.z + 40)]), 24, 0.6, 8),
        mat,
      );
      for (const m of [tip, handle, lead]) {
        m.castShadow = true;
        this.probesRoot.add(m);
      }
    }
    this.requestRender();
  }

  setSelection(id: string | null): void {
    this.selected = id;
    this.applySelection();
  }

  setSimulation(state: SimState, running: boolean): void {
    this.state = state;
    this.running = running;
    // The simulator starts afresh (a new run, a new circuit): tell it again what the car's sensor hears.
    const car = this.layout.parts.find((q) => q.kind === 'chassis');
    const heard = car?.sonar ? state.parts[carSonarId(car.id)]?.input : undefined;
    if (heard !== undefined && this.sonarCm >= 0 && Math.abs(heard - this.sonarCm / 400) > 0.002) {
      this.sonarCm = -1;
      this.reportSonar();
    }
    if (car?.irPair)
      for (const side of ['left', 'right'] as const) {
        const got = state.parts[carIrId(car.id, side)]?.input;
        if (got !== undefined && this.irSent[side] >= 0 && Math.abs(got - this.irSent[side]) > 0.002) this.irSent = { left: -1, right: -1 };
      }
    this.reportIr();
    this.updateParts();
    this.showCustomParts();
  }

  /** The learner's parts show what the simulator says they do: a light lights, a motor spins, a servo turns. */
  private showCustomParts(): void {
    const now = performance.now();
    const dt = Math.min((now - (this.customShownAt || now)) / 1000, 0.25);
    this.customShownAt = now;
    let any = false;
    for (const { f, custom } of this.fixtures.values()) {
      if (!custom) continue;
      // An instrument works whether or not the program runs (a supply that is on, a meter on its dial).
      const st = this.running || f.instrument ? this.state?.parts[f.id] : undefined;
      // A circuit board's own parts (its LEDs) each light by what the simulator says of them.
      const def = f.kind === 'custom' ? customPartOf(this.layout, f) : undefined;
      const board = def?.behaviour.model === 'circuit' ? Object.fromEntries(def.behaviour.parts.map((p) => [p.ref, this.running ? (this.state?.parts[boardPartId(f.id, p.ref)]?.level ?? 0) : 0])) : undefined;
      custom.part.setActivity({ level: st?.level ?? 0, angle: st?.angle, rgb: st?.rgb, oled: st?.oled, volts: st?.volts, milliamps: st?.milliamps, ohms: st?.ohms, cc: st?.cc, instrument: f.instrument, board }, dt);
      any = true;
    }
    if (any) this.requestRender();
  }

  /** Everything on the bench in view, between the side panels: what stands on the table too, not only the breadboard. */
  private frameAll(obstacles: ReadonlyArray<{ x: number; z: number; r: number }>): void {
    const l = this.layout;
    const car = l.parts.some((p) => p.kind === 'chassis');
    const rects = [
      ...tableThings(l),
      ...obstacles.map((o) => ({ x: o.x, z: o.z, w: o.r * 2, d: o.r * 2 })),
      ...(showsBreadboard(l) ? [breadboardFootprint(this.bb)] : []),
      ...(car ? [{ x: this.carHome().x, z: CHASSIS.z + this.carHome().z, w: 160, d: 215 }] : showsBoard(l) ? [boardFootprint(this.board, boardPlacement(l, this.board))] : []),
      // Beside the board: motors and a battery on its screw terminals.
      ...(!car && l.parts.some((p) => p.terminal) ? [{ x: 100, z: BOARD_Z, w: 90, d: 60 }] : []),
      ...(l.parts.some((p) => p.inTerminal) ? [{ x: -80, z: BOARD_Z - 10, w: 60, d: 60 }] : []),
    ];
    const box = new THREE.Box3();
    for (const r of rects) box.expandByPoint(new THREE.Vector3(r.x - r.w / 2, 0, r.z - r.d / 2)).expandByPoint(new THREE.Vector3(r.x + r.w / 2, car ? 80 : 40, r.z + r.d / 2));
    const target = box.getCenter(new THREE.Vector3()).setY(10);
    const corners = [box.min.x, box.max.x].flatMap((x) => [0, box.max.y].flatMap((y) => [box.min.z, box.max.z].map((z) => new THREE.Vector3(x, y, z))));
    // The part of the picture between the panels, less a margin (0 to 1 from the middle, each way).
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const across = Math.max(0.3, (w - this.insets.left - this.insets.right) / w) * 0.94;
    const up = Math.max(0.4, (h - 110) / h) * 0.96;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const back = new THREE.Vector3(0, 0.8, 0.6);
    const forward = back.clone().negate();
    const upward = new THREE.Vector3(0, 0.6, -0.8);
    let dist = 260;
    const fits = () =>
      corners.every((c) => {
        const v = c.clone().sub(target).addScaledVector(back, -dist);
        const depth = v.dot(forward);
        return depth > 10 && Math.abs(v.x) <= depth * tan * (w / h) * across && Math.abs(v.dot(upward)) <= depth * tan * up;
      });
    while (dist < 2300 && !fits()) dist *= 1.04;
    this.controls.maxDistance = Math.max(this.controls.maxDistance, dist * 1.5);
    this.camera.position.copy(target).addScaledVector(back, dist);
    this.controls.target.copy(target);
  }

  /** Everything in view; `circuit`: the car or circuit close up, without walls and boxes standing far off. */
  resetView(circuit = false): void {
    // Frames the breadboard and the whole board behind it; with a motor, also the motor in front.
    // A robot car drives far across the table: the view may pull back to follow it and its obstacles.
    this.controls.maxDistance = this.layout.parts.some((p) => p.kind === 'chassis') ? 2400 : 1200;
    const car = this.layout.parts.some((p) => p.kind === 'chassis');
    // Each thing's corners: its centre and half its size (a kit is as wide as its footprint).
    const half = (w: number, d: number) => Math.max(w, d) / 2;
    const obstacles = [
      ...(car && !circuit ? this.obstacleList().map((o) => ({ x: o.x, z: o.z, r: half(OBSTACLE_SIZE[o.kind].w, OBSTACLE_SIZE[o.kind].d) })) : []),
    ];
    if (tableThings(this.layout).length || obstacles.length || (car && showsBreadboard(this.layout))) this.frameAll(obstacles);
    else if (this.layout.parts.some((p) => p.kind === 'chassis')) {
      // The robot car behind the breadboard, with the board on its deck; the 4WD car is bigger and taller.
      const big = this.layout.parts.some((p) => p.kind === 'chassis' && p.fourWheel);
      this.camera.position.set(0, big ? 500 : 400, big ? 300 : 215);
      this.controls.target.set(0, big ? 40 : 20, -75);
    } else if (this.layout.parts.some((p) => p.terminal)) {
      // Motors beside the board, on its screw terminals.
      this.camera.position.set(62, 390, 245);
      this.controls.target.set(62, 0, -42);
    } else {
      // Centred on the breadboard, further back for a full-size one; a board plugged into it needs no room behind.
      const f = breadboardFootprint(this.bb);
      const wide = this.bb.cols > COLUMNS ? 1.75 : 1;
      const behind = this.layout.boardInBreadboard ? 25 : 0;
      if (this.hasMotor()) {
        this.camera.position.set(f.x * (wide > 1 ? 1 : 0), 260 * wide, 235 * wide);
        this.controls.target.set(f.x * (wide > 1 ? 1 : 0), 0, 5);
      } else {
        this.camera.position.set(f.x * (wide > 1 ? 1 : 0), 205 * wide, 165 * wide + behind);
        this.controls.target.set(f.x * (wide > 1 ? 1 : 0), 0, -30 + behind);
      }
    }
    this.controls.update();
    this.requestRender();
  }

  /** Where the camera is and how far from what it looks at (for tests). */
  cameraState(): { distance: number; y: number; x: number; z: number } {
    const p = this.camera.position;
    return { distance: Math.round(p.distanceTo(this.controls.target)), x: Math.round(p.x - this.controls.target.x), y: Math.round(p.y - this.controls.target.y), z: Math.round(p.z - this.controls.target.z) };
  }

  topView(): void {
    this.setView('top');
  }

  /** Move closer (factor < 1) or further away (factor > 1), towards what the view is centred on. */
  zoom(factor: number): void {
    const off = this.camera.position.clone().sub(this.controls.target);
    const len = Math.min(Math.max(off.length() * factor, this.controls.minDistance), this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).add(off.setLength(len));
    this.controls.update();
    this.requestRender();
  }

  /** Look at what the view is centred on from the front, from above, from the side or at an angle; 'fit' frames the bench again. */
  setView(preset: ViewPreset): void {
    if (preset === 'fit') return this.resetView();
    const dirs: Record<Exclude<ViewPreset, 'fit'>, THREE.Vector3> = {
      front: new THREE.Vector3(0, 0.32, 1),
      top: new THREE.Vector3(0, 1, 0.02),
      side: new THREE.Vector3(1, 0.36, 0),
      angle: new THREE.Vector3(0.75, 0.95, 0.85),
    };
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.position.copy(this.controls.target).add(dirs[preset].normalize().multiplyScalar(dist));
    this.controls.update();
    this.requestRender();
  }

  // ───────────────────────── measure, notes, X-ray, room, picture ─────────────────────────

  /** The point on what is under the pointer (a part, the board, a kit), or on the table. */
  private benchPoint(cx: number, cy: number): THREE.Vector3 | undefined {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    const roots = [this.partsRoot, this.carPivot, this.breadboardGroup, this.fixturesRoot, this.wiresRoot].filter((o) => o.visible);
    const hit = this.raycaster.intersectObjects(roots, true).find((h) => (h.object as THREE.Mesh).isMesh);
    if (hit) return hit.point.clone();
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : undefined;
  }

  /** A text label that always faces the camera, `height` mm tall. */
  private label(text: string, opts: { height?: number; bg?: string; fg?: string } = {}): THREE.Sprite {
    const font = 'bold 44px "Nunito Variable", system-ui, sans-serif';
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.font = font;
    const lines = text.split('\n').slice(0, 4);
    const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + 36;
    const lineH = 54;
    c.width = Math.min(w, 1400);
    c.height = lines.length * lineH + 22;
    ctx.font = font;
    ctx.fillStyle = opts.bg ?? '#15181e';
    ctx.beginPath();
    ctx.roundRect(0, 0, c.width, c.height, 14);
    ctx.fill();
    ctx.fillStyle = opts.fg ?? '#ffffff';
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, 18, 14 + i * lineH));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const h = opts.height ?? 9;
    sprite.scale.set((h * c.width) / c.height, h, 1);
    sprite.renderOrder = 10;
    return sprite;
  }

  private clearGroup(g: THREE.Group): void {
    g.traverse((o) => {
      const m = o as THREE.Mesh & THREE.Sprite;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material & { map?: THREE.Texture };
      mat?.map?.dispose();
      mat?.dispose?.();
    });
    g.clear();
  }

  /** Measure tool: marks on the points clicked; between two, a line and its length in mm. */
  setMeasure(points: Array<{ x: number; y: number; z: number }>): number | undefined {
    this.clearGroup(this.measureRoot);
    const red = new THREE.MeshBasicMaterial({ color: 0xe50914, depthTest: false });
    for (const p of points) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 12), red);
      dot.position.set(p.x, p.y, p.z);
      dot.renderOrder = 9;
      this.measureRoot.add(dot);
    }
    let mm: number | undefined;
    if (points.length === 2) {
      const [a, b] = points.map((p) => new THREE.Vector3(p.x, p.y, p.z)) as [THREE.Vector3, THREE.Vector3];
      mm = a.distanceTo(b);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xe50914, depthTest: false }));
      line.renderOrder = 9;
      this.measureRoot.add(line);
      const tag = this.label(`${mm.toFixed(1)} mm`, { bg: '#e50914' });
      tag.position.copy(a.clone().add(b).multiplyScalar(0.5)).add(new THREE.Vector3(0, 8, 0));
      this.measureRoot.add(tag);
    }
    this.requestRender();
    return mm;
  }

  /** Notes pinned to the bench: a label on a thin post above its point. */
  setNotes(notes: Array<{ id: string; x: number; y?: number; z: number; text: string }>, selected?: string | null): void {
    this.clearGroup(this.notesRoot);
    for (const n of notes) {
      const y = n.y ?? 0;
      const post = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(n.x, y, n.z), new THREE.Vector3(n.x, y + 26, n.z)]), new THREE.LineBasicMaterial({ color: 0x15181e, depthTest: false }));
      post.renderOrder = 9;
      const tag = this.label(n.text, n.id === selected ? { bg: '#e50914' } : { bg: '#fff7d6', fg: '#1d1a16' });
      tag.center.set(0.5, 0);
      tag.position.set(n.x, y + 26, n.z);
      tag.userData['noteId'] = n.id;
      this.notesRoot.add(post, tag);
    }
    this.requestRender();
  }

  /** X-ray: parts, the board and kits see-through, so wires and holes behind them show. */
  setXray(on: boolean): void {
    this.xray = on;
    this.applyXray();
    this.requestRender();
  }
  private applyXray(): void {
    const roots = [this.partsRoot, this.carParts, this.boardRoot, this.fixturesRoot];
    for (const root of roots)
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const own = m.userData['xrayOrig'] as THREE.Material | THREE.Material[] | undefined;
        if (this.xray && !own) {
          m.userData['xrayOrig'] = m.material;
          const see = (mat: THREE.Material) => {
            const c = mat.clone();
            c.transparent = true;
            c.opacity = 0.22;
            c.depthWrite = false;
            return c;
          };
          m.material = Array.isArray(m.material) ? m.material.map(see) : see(m.material);
        } else if (!this.xray && own) {
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
          m.material = own;
          delete m.userData['xrayOrig'];
        }
      });
    this.wiresRoot.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.renderOrder = this.xray ? 5 : 0;
    });
  }
  getXray(): boolean {
    return this.xray;
  }

  /** The room's light (0 dark … 1 full): the lamps dim with it, as the light sensors read it. */
  setRoomLight(light: number): void {
    const l = Math.min(Math.max(light, 0), 1);
    if (this.skyLight) this.skyLight.intensity = 0.08 + 1.12 * l;
    if (this.keyLight) this.keyLight.intensity = 0.1 + 2.1 * l;
    this.scene.environmentIntensity = 0.05 + 0.55 * l;
    // Much of the bench (printed and textured surfaces) is not lit by the lamps: the view dims with the room too.
    this.renderer.domElement.style.filter = l < 0.999 ? `brightness(${(0.3 + 0.7 * l).toFixed(2)})` : '';
    this.requestRender();
  }

  /** The lamps' brightness now (for tests). */
  lightLevels(): { sky: number; key: number; environment: number } {
    return { sky: this.skyLight?.intensity ?? 0, key: this.keyLight?.intensity ?? 0, environment: this.scene.environmentIntensity };
  }

  /** A picture of the bench as it is now (PNG bytes). */
  /**
   * A picture of one thing on the bench on its own (for the parts list's pictures): a part, a kit or the
   * board, framed from the front at an angle on a clear background, as a PNG data URL.
   */
  thumbnail(id: string, size = 256): string | undefined {
    const target = id === BOARD_ID ? this.boardPivot : id === BREADBOARD_ID ? this.breadboardGroup : (this.views.get(id)?.group ?? this.fixtures.get(id)?.view.group);
    if (!target) return undefined;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    try {
      r.setSize(size, size);
      r.setClearColor(0x000000, 0);
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.outputColorSpace = THREE.SRGBColorSpace;
      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(r);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.position.set(0.5, 1, 0.7);
      scene.add(sun);
      // Borrow the part for one render, where it is, then put it back.
      const parent = target.parent;
      target.updateWorldMatrix(true, true);
      const world = target.matrixWorld.clone();
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.matrix.copy(world);
      const local = { p: target.position.clone(), q: target.quaternion.clone(), s: target.scale.clone() };
      target.position.set(0, 0, 0);
      target.quaternion.identity();
      target.scale.set(1, 1, 1);
      holder.add(target);
      scene.add(holder);
      scene.updateMatrixWorld(true);
      // Framed on the solid parts only: see-through helpers (a sensor's beam, a range) would make it tiny.
      const box = new THREE.Box3();
      holder.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o.userData['helper']) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        if (mats.every((x) => x.transparent && x.opacity < 0.35)) return;
        box.expandByObject(m, true);
      });
      if (box.isEmpty()) box.setFromObject(holder);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const cam = new THREE.PerspectiveCamera(26, 1, sphere.radius / 50, sphere.radius * 20);
      const dir = new THREE.Vector3(0.55, 0.75, 1).normalize();
      cam.position.copy(sphere.center).addScaledVector(dir, (sphere.radius / Math.sin(THREE.MathUtils.degToRad(13))) * 1.02);
      cam.lookAt(sphere.center);
      r.render(scene, cam);
      const url = r.domElement.toDataURL('image/png');
      holder.remove(target);
      target.position.copy(local.p);
      target.quaternion.copy(local.q);
      target.scale.copy(local.s);
      parent?.add(target);
      pmrem.dispose();
      return url;
    } finally {
      r.dispose();
      this.requestRender();
    }
  }

  snapshot(): Uint8Array {
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** Burnt parts look charred (Safety mode off). Materials are copied first: other parts share them. */
  private showBurnt(v: PartView, burnt: boolean): void {
    v.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const orig = m.userData['burnOrig'] as THREE.Material | undefined;
      if (burnt && !orig && !Array.isArray(m.material)) {
        m.userData['burnOrig'] = m.material;
        const c = (m.material as THREE.MeshStandardMaterial).clone();
        if (c.color) c.color.multiplyScalar(0.18).add(new THREE.Color(0x1a120c));
        if (c.emissive) c.emissive.set(0x000000);
        m.material = c;
      } else if (!burnt && orig) {
        (m.material as THREE.Material).dispose();
        m.material = orig;
        delete m.userData['burnOrig'];
      }
    });
    let smoke = v.group.getObjectByName('burnt-smoke');
    if (burnt && !smoke) {
      smoke = new THREE.Group();
      smoke.name = 'burnt-smoke';
      const grey = new THREE.MeshBasicMaterial({ color: 0x6b6b6b, transparent: true, opacity: 0.35, depthWrite: false });
      [
        [0, 9, 0, 2.6],
        [1.6, 13, 0.6, 3.2],
        [-0.8, 17, -0.4, 3.8],
      ].forEach(([x, y, z, r]) => {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r!, 12, 10), grey);
        puff.position.set(x!, y!, z!);
        smoke!.add(puff);
      });
      v.group.add(smoke);
    } else if (!burnt && smoke) {
      v.group.remove(smoke);
      this.disposeGroup(smoke);
    }
  }

  /** A breadboard hole where the breadboard is now. */
  private hole(id: string): { x: number; z: number } | undefined {
    const h = holePosition(id);
    return h && placeOnBreadboard(this.bb, h.x, h.z);
  }

  /** Height of a connection point: the breadboard's top, a header's top, or a screw terminal's wire entry. */
  /** A connection's name for the hover text: a hole, a board pin, or a kit's pin. */
  private connName(conn: string): string {
    const kit = parseFixtureConn(conn);
    if (kit) {
      const f = this.fixtures.get(kit.fixtureId)?.f;
      if (f?.kind === 'custom') return `${customPartOf(this.layout, f)?.name ?? 'Part'} ${fixturePinName(this.layout, f, kit.pin)}`;
      const kitName = f?.kind === 'battery-pack' ? 'Battery pack' : f?.kind === 'servo' ? 'Servo plug' : f?.kind === 'servo-arm' ? 'Arm' : 'PCA9685';
      return `${kitName} ${FIXTURE_PIN_NAMES[kit.pin] ?? kit.pin}`;
    }
    return conn.startsWith('pin:') ? (isMotorTerminal(conn.slice(4)) ? motorTerminalName(conn.slice(4)) : `Pin ${canonicalPin(conn.slice(4))}`) : describeHole(conn);
  }

  /** Where a kit's pin is now (a jumper wire's end goes there), or undefined while the kit is not on the bench. */
  private kitPinPos(id: string): { x: number; y: number; z: number } | undefined {
    const at = parseFixtureConn(id);
    const kit = at && this.fixtures.get(at.fixtureId);
    if (kit && at && kit.f.kind === 'servo-arm') {
      // A resting servo plug's socket: only while that servo is fitted and not on the PCA9685.
      const joint = (Object.keys(ARM_PLUG_LETTER) as ArmJointName[]).find((j) => ARM_PLUG_LETTER[j] === at.pin[0]);
      const pin = joint ? (kit.f.joints ?? DEFAULT_ARM_JOINTS)[joint].pin : 'x';
      if (!joint || pin || !armParts(kit.f).includes(JOINT_SERVO[joint])) return undefined;
      kit.view.group.updateWorldMatrix(true, false);
      const p = kit.view.group.localToWorld(new THREE.Vector3(ARM_PLUG_LANES[joint] + (ARM_SOCKETS[at.pin[1]!] ?? 0), 2.6, ARM_PLUG_Z + 7.2));
      return { x: p.x, y: p.y, z: p.z };
    }
    const local = kit && (kit.f.kind === 'custom' ? customPartOf(this.layout, kit.f)?.pins.find((p) => p.id === at.pin)?.position : KIT_PINS[kit.f.kind]?.[at.pin]);
    if (!kit || !local) return undefined;
    kit.view.group.updateWorldMatrix(true, false);
    const p = kit.view.group.localToWorld(new THREE.Vector3(...local));
    return { x: p.x, y: p.y, z: p.z };
  }

  private connY(id: string): number {
    if (id.startsWith('fx:')) return this.kitPinPos(id)?.y ?? BB_H;
    if (!id.startsWith('pin:')) return BB_H;
    const y = pinPosition(this.board, id, this.place)?.y;
    return (y === undefined ? PIN_TOP : PCB_Y + PCB_T + y) + this.place.lift;
  }

  /**
   * Where a connection is now: a breadboard hole, or a board pin where the board is (on the table,
   * or on the robot car, wherever it has driven to).
   */
  private pos(id: string): { x: number; z: number; y?: number } | undefined {
    if (id.startsWith('fx:')) return this.kitPinPos(id);
    const p = connectionPosition(this.board, id, this.place, this.bb);
    return p && id.startsWith('pin:') && boardOnCar(this.layout) ? { ...p, ...this.onCar(p.x, p.z) } : p;
  }
  private pinPos(id: string): { x: number; z: number; y?: number } | undefined {
    const p = pinPosition(this.board, id, this.place);
    return p && boardOnCar(this.layout) ? { ...p, ...this.onCar(p.x, p.z) } : p;
  }
  /** A connection's place before the car moved (what the car's own drawings use). */
  private basePos(id: string): { x: number; z: number; y?: number } | undefined {
    return connectionPosition(this.board, id, this.place, this.bb);
  }
  /** A point on the car's deck (in its starting place) to where the car is now. */
  private onCar(x: number, z: number): { x: number; z: number } {
    const { x: dx, z: dz, heading: h } = this.carPose;
    if (!dx && !dz && !h) return { x, z };
    const rz = z - CHASSIS.z;
    return { x: x * Math.cos(h) + rz * Math.sin(h) + dx, z: -x * Math.sin(h) + rz * Math.cos(h) + CHASSIS.z + dz };
  }

  /** Put the robot car back where it started (and the view with it, if it had followed the car away). */
  /** Which way the car faces before it drives: the chassis' turn (radians, + = to the left). */
  private homeHeading(): number {
    const car = this.layout.parts.find((p) => p.kind === 'chassis');
    return car ? (car.rotation * Math.PI) / 180 : 0;
  }

  /** Where the car was put on the table before it drives (millimetres from its usual place). */
  private carHome(): { x: number; z: number } {
    return this.layout.parts.find((p) => p.kind === 'chassis')?.home ?? { x: 0, z: 0 };
  }
  /** Has the car not driven since it was put down (it stands where it was put, or where it last was)? */
  private carAtHome(): boolean {
    return !this.carDriven;
  }

  resetCar(): void {
    const home = this.homeHeading();
    const at = this.carHome();
    const away = this.carPose.x !== at.x || this.carPose.z !== at.z || this.carPose.heading !== home;
    this.carPose = { x: at.x, z: at.z, heading: home };
    this.carDriven = false;
    this.applyCarPose();
    this.sonarCm = -1;
    this.irSent = { left: -1, right: -1 };
    this.reportSonar();
    if (away && this.layout.parts.some((p) => p.kind === 'chassis')) this.resetView();
  }

  /** Where the car is, for tests: millimetres from its start, and its turn in degrees (+ = left). */
  carPosition(): { x: number; z: number; heading: number } {
    return {
      x: this.carPose.x,
      z: this.carPose.z,
      heading: (this.carPose.heading * 180) / Math.PI,
    };
  }

  private applyCarPose(): void {
    this.carPivot.position.set(this.carPose.x, 0, CHASSIS.z + this.carPose.z);
    this.carPivot.rotation.y = this.carPose.heading;
    // Wires from the table to the board stretch as the car moves.
    if (this.layout.wires.some((w) => w.from.startsWith('pin:') || w.to.startsWith('pin:'))) this.rebuildWires(false);
    this.requestRender();
  }

  /**
   * Drive the car for `dt` seconds from its wheel speeds, as a two-wheeled car moves: equal speeds go
   * straight, a faster right wheel turns it left, opposite speeds spin it on the spot. Its front is −z.
   */
  private driveCar(car: ChassisView, dt: number): void {
    // How far each wheel rolled (mm): on the simulated chip, the turns it counted in its own time (so the
    // car goes exactly as far as its encoders say); otherwise from the motors' speed over the frame.
    let left: number;
    let right: number;
    if (carOdometer.active) {
      if (this.odo.run !== carOdometer.run) this.odo = { A: 0, B: 0, run: carOdometer.run };
      left = (carOdometer.A - this.odo.A) * Math.PI * WHEEL_DIAMETER;
      right = (carOdometer.B - this.odo.B) * Math.PI * WHEEL_DIAMETER;
      this.odo = { A: carOdometer.A, B: carOdometer.B, run: carOdometer.run };
    } else {
      this.odo = { A: 0, B: 0, run: -1 };
      const surface = (side: 'A' | 'B') => car.speed(side) * WHEEL_TURNS_PER_SECOND * Math.PI * WHEEL_DIAMETER * dt;
      left = surface('A');
      right = surface('B');
    }
    if (!left && !right) return;
    this.carDriven = true;
    // In small steps (about 2 mm), so a slow frame still curves, and stops at the wall, where it should.
    const steps = Math.min(400, Math.max(1, Math.ceil(Math.max(Math.abs(left), Math.abs(right)) / 2)));
    for (let i = 0; i < steps; i++) this.rollCar(left / steps, right / steps);
    const p = this.carPose;
    p.x = Math.min(Math.max(p.x, -TABLE_REACH), TABLE_REACH);
    p.z = Math.min(Math.max(p.z, -TABLE_REACH), TABLE_REACH);
    // The view follows the car (keeping the learner's angle), as eyes follow a real one across the floor.
    const moved = new THREE.Vector3(p.x - this.carPivot.position.x, 0, CHASSIS.z + p.z - this.carPivot.position.z);
    this.camera.position.add(moved);
    this.controls.target.add(moved);
    this.applyCarPose();
    this.reportSonar();
  }

  /** Roll the wheels `left` and `right` mm, as a two-wheeled car moves; it does not drive through obstacles. */
  private rollCar(left: number, right: number): void {
    const p = this.carPose;
    const before = { ...p };
    // Already touching one (an obstacle dropped on the car): it may drive out.
    const wasIn = this.carTouches();
    p.heading += (right - left) / WHEEL_TRACK;
    const d = (left + right) / 2;
    p.x += -Math.sin(p.heading) * d;
    p.z += -Math.cos(p.heading) * d;
    // Against an obstacle it stops (but may back or turn away).
    if (!wasIn && this.carTouches()) Object.assign(p, before);
  }

  /** Is a corner or the middle of the car's bumpers inside an obstacle? */
  private carTouches(): boolean {
    if (!this.obstacles.length) return false;
    const points = [-48, 0, 48].flatMap((x) => [this.onCar(x, CHASSIS.z + CAR_FRONT), this.onCar(x, CHASSIS.z - CAR_FRONT)]);
    return this.obstacles.some(({ o }) => points.some((q) => obstacleContains(o, q)));
  }

  /** The obstacles on the table: the layout's, or (a car with an ultrasonic sensor, none chosen yet) a wall 50 cm in front of it. */
  obstacleList(): Obstacle[] {
    return obstaclesOf(this.layout);
  }

  private buildObstacles(): void {
    this.obstacles = this.obstacleList().map((o) => {
      const mesh = buildObstacle(o.kind);
      mesh.userData['obstacleId'] = o.id;
      this.partsRoot.add(mesh);
      return { o, mesh };
    });
    this.placeObstacles();
    this.sonarCm = -1;
    this.irSent = { left: -1, right: -1 };
    this.reportSonar();
  }

  private placeObstacles(): void {
    for (const { o, mesh } of this.obstacles) {
      mesh.position.set(o.x, 0, o.z);
      mesh.rotation.y = (o.turn * Math.PI) / 180;
    }
  }

  /**
   * How far the car's ultrasonic sensor is from the nearest obstacle in its beam, in mm (undefined:
   * nothing within 4 m). The beam is about 15° wide, as an HC-SR04's is: three rays, the nearest wins.
   */
  private sonarGap(): number | undefined {
    if (!this.obstacles.length) return undefined;
    const front = this.onCar(0, CHASSIS.z + CAR_FRONT);
    let best: number | undefined;
    for (const spread of [-7.5, 0, 7.5]) {
      const a = this.carPose.heading + (spread * Math.PI) / 180;
      const dir = { x: -Math.sin(a), z: -Math.cos(a) };
      for (const { o } of this.obstacles) {
        const t = obstacleRay(o, front, dir);
        if (t !== undefined && t <= 4000 && (best === undefined || t < best)) best = t;
      }
    }
    return best;
  }

  /** Tell the simulator what the car's ultrasonic sensor hears: the distance to the nearest obstacle ahead, or nothing within 4 m. */
  private reportSonar(): void {
    this.reportIr();
    const car = this.layout.parts.find((q) => q.kind === 'chassis');
    if (!car?.sonar) return;
    const gap = this.sonarGap();
    const cm = gap === undefined ? 400 : Math.min(400, Math.max(2, gap / 10));
    if (Math.abs(cm - this.sonarCm) < 0.5) return;
    this.sonarCm = cm;
    this.events.operate(carSonarId(car.id), cm / 400);
  }

  /**
   * How far each IR distance sensor on the car's bumper is from the nearest obstacle in its beam, mm
   * (undefined: nothing within 80 cm). They sit on the bumper's front corners, turned 30° out.
   */
  private irGaps(): { left: number | undefined; right: number | undefined } {
    const gap = (side: 'left' | 'right') => {
      if (!this.obstacles.length) return undefined;
      const sx = side === 'left' ? -IR_SENSOR_X : IR_SENSOR_X;
      const from = this.onCar(sx, CHASSIS.z + CAR_FRONT);
      let best: number | undefined;
      for (const spread of [-4, 0, 4]) {
        const a = this.carPose.heading + ((side === 'left' ? IR_SENSOR_TURN : -IR_SENSOR_TURN) + spread) * (Math.PI / 180);
        const dir = { x: -Math.sin(a), z: -Math.cos(a) };
        for (const { o } of this.obstacles) {
          const t = obstacleRay(o, from, dir);
          if (t !== undefined && t <= IR_RANGE && (best === undefined || t < best)) best = t;
        }
      }
      return best;
    };
    return { left: gap('left'), right: gap('right') };
  }

  /** Tell the simulator what the car's IR distance sensors read: a voltage that rises as a wall comes closer. */
  private reportIr(): void {
    const car = this.layout.parts.find((q) => q.kind === 'chassis');
    if (!car?.irPair) return;
    const gaps = this.irGaps();
    for (const side of ['left', 'right'] as const) {
      const level = irLevel(gaps[side]);
      if (Math.abs(level - this.irSent[side]) < 0.002) continue;
      this.irSent[side] = level;
      this.events.operate(carIrId(car.id, side), level);
    }
  }

  /** What the car's IR distance sensors see (for tests): cm to the nearest obstacle on each side, undefined beyond 80 cm. */
  carIrCm(): { left: number | undefined; right: number | undefined } | undefined {
    if (!this.layout.parts.find((q) => q.kind === 'chassis')?.irPair) return undefined;
    const g = this.irGaps();
    return { left: g.left === undefined ? undefined : g.left / 10, right: g.right === undefined ? undefined : g.right / 10 };
  }

  /** Where the car is (for tests): how far its ultrasonic sensor is from the nearest obstacle ahead, cm. */
  carSonarCm(): number | undefined {
    if (!this.layout.parts.find((q) => q.kind === 'chassis')?.sonar) return undefined;
    const gap = this.sonarGap();
    return gap === undefined ? undefined : gap / 10;
  }

  /** Where an obstacle is on screen (for tests). */
  screenOfObstacle(id: string): { x: number; y: number } | undefined {
    const ob = this.obstacles.find((x) => x.o.id === id);
    if (!ob) return undefined;
    const v = new THREE.Vector3(ob.o.x, OBSTACLE_SIZE[ob.o.kind].h / 2, ob.o.z).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /** How far a motor's wheel has turned on the bench, in turns (negative = backwards); for tests. */
  wheelTurns(partId: string): number | undefined {
    return this.views.get(partId)?.turns?.();
  }

  /** Screen position (CSS px, relative to the canvas) of a connection point; for tests and hints. */
  screenOf(id: string): { x: number; y: number } | undefined {
    const p = this.pos(id);
    if (!p) return undefined;
    const v = new THREE.Vector3(p.x, this.connY(id), p.z).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
  }

  private screenOfPoint(v: THREE.Vector3): { x: number; y: number } {
    const p = v.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width, y: ((1 - p.y) / 2) * r.height };
  }

  /** Test hooks: the middle of the board, of the breadboard's centre gap, and of a wire, on screen; the layout the view shows. */
  screenOfBoard(): { x: number; y: number } {
    this.scene.updateMatrixWorld(true);
    const c = new THREE.Box3().setFromObject(this.boardPivot).getCenter(new THREE.Vector3());
    return this.screenOfPoint(c.setY(PCB_Y + PCB_T + this.place.lift));
  }
  /** A point on the robot car's deck (its rear, clear of the board), on screen; for tests. */
  screenOfCar(): { x: number; y: number } {
    const p = this.onCar(0, CHASSIS.z + 45);
    return this.screenOfPoint(new THREE.Vector3(p.x, CHASSIS.deckHeight, p.z));
  }
  screenOfBreadboard(): { x: number; y: number } {
    const p = placeOnBreadboard(this.bb, holePosition('bb:e5')!.x, 0);
    return this.screenOfPoint(new THREE.Vector3(p.x, BB_H, p.z));
  }
  /** Tests: a connection point (a hole, a board pin, a part's pin) on the screen. */
  screenOfConnection(id: string): { x: number; y: number } | undefined {
    const p = this.pos(id);
    return p ? this.screenOfPoint(new THREE.Vector3(p.x, this.connY(id), p.z)) : undefined;
  }
  screenOfWire(id: string): { x: number; y: number } | undefined {
    const mesh = this.wireMeshes.get(id);
    const path = (mesh?.geometry as THREE.TubeGeometry | undefined)?.parameters.path;
    return path ? this.screenOfPoint(path.getPointAt(0.5)) : undefined;
  }
  currentLayout(): CircuitLayout {
    return this.layout;
  }

  // ───────────────────────── rendering ─────────────────────────

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    // Shift the picture so its centre sits between the side panels instead of under one of them.
    const shift = (this.insets.left - this.insets.right) / 2;
    if (shift) this.camera.setViewOffset(w, h, -shift, 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private requestRender(): void {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      // Slow frames (a weak graphics card) keep the real time, so the car goes as far as its wheels turned
      // on the simulated chip; a long pause (the window was hidden) is not caught up.
      const dt = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, 1) : 0;
      this.lastFrame = this.animating ? now : 0;
      if (this.animating) for (const v of this.views.values()) v.tick?.(dt);
      const moving = this.controls.update();
      this.renderer.render(this.scene, this.camera);
      if (moving || this.animating) this.requestRender();
    });
  }

  // ───────────────────────── models ─────────────────────────

  /** Redraw the breadboard (its size changed), keeping where it is. */
  private rebuildBreadboard(): void {
    const visible = this.breadboardGroup.visible;
    this.disposeGroup(this.breadboardGroup);
    this.breadboardGroup.clear();
    const inner = this.makeBreadboard(this.bb.cols);
    inner.position.x = -breadboardCentreX(this.bb.cols);
    this.breadboardGroup.add(inner);
    this.breadboardGroup.visible = visible;
    this.placeBreadboard();
  }

  private placeBreadboard(at: { x: number; z: number } = this.bb): void {
    this.breadboardGroup.position.set(at.x + breadboardCentreX(this.bb.cols), 0, at.z);
    this.breadboardGroup.rotation.y = (this.bb.turn * Math.PI) / 2;
  }

  private makeBreadboard(cols: number): THREE.Group {
    const g = new THREE.Group();
    const BB_W = cols * PITCH + 8;
    const cx = breadboardCentreX(cols);
    const top = canvasTexture(
      BB_W,
      BB_D,
      (c, px) => {
        c.fillStyle = '#f3f1ea';
        c.fillRect(0, 0, BB_W * px, BB_D * px);
        const at = (x: number, z: number) => [(x - cx + BB_W / 2) * px, (z + BB_D / 2) * px] as const;
        // Centre channel.
        c.fillStyle = '#dedad0';
        const [, gz] = at(0, -1.2);
        c.fillRect(0, gz, BB_W * px, 2.4 * px);
        // Rail stripes: red for +, blue for −.
        for (const rail of RAILS) {
          const p = holePosition(`${'bb:'}${rail}1`)!;
          const stripe = rail.endsWith('+') ? '#d32f2f' : '#1e63c4';
          const dz = (rail.startsWith('top') ? -1 : 1) * (rail.endsWith('+') ? 1.6 : -1.6);
          c.fillStyle = stripe;
          const [x0, z0] = at(holePosition('bb:a1')!.x - 2, p.z + dz);
          c.fillRect(x0, z0 - 0.18 * px, (cols * PITCH) * px, 0.36 * px);
          c.font = `bold ${2.4 * px}px Inter Variable, sans-serif`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          const [lx, lz] = at(cx - BB_W / 2 + 2, p.z);
          c.fillText(rail.endsWith('+') ? '+' : '−', lx, lz);
        }
        // Holes.
        c.fillStyle = '#2a2a2a';
        const s = 1.0 * px;
        for (const id of allHoles(cols)) {
          const p = holePosition(id)!;
          const [x, z] = at(p.x, p.z);
          c.fillRect(x - s / 2, z - s / 2, s, s);
        }
        // Row letters at both ends, column numbers every 5.
        c.fillStyle = '#6b6f78';
        c.font = `${1.7 * px}px Inter Variable, sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        for (const [i, r] of [...ROWS].entries()) {
          const p = holePosition(`bb:${r}1`)!;
          for (const x of [cx - BB_W / 2 + 2, cx + BB_W / 2 - 2]) {
            const [lx, lz] = at(x, p.z);
            c.fillText(r, lx, lz);
          }
          void i;
        }
        for (let col = 1; col <= cols; col += col === 1 ? 4 : 5) {
          for (const r of ['a', 'j']) {
            const p = holePosition(`bb:${r}${col}`)!;
            const [lx, lz] = at(p.x, p.z + (r === 'a' ? -2.4 : 2.4));
            c.fillText(String(col), lx, lz);
          }
        }
      },
      26,
    );
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(BB_W, BB_H, BB_D),
      // White ABS plastic: a soft sheen from the room, no more.
      [
        new THREE.MeshStandardMaterial({ color: 0xe9e6dd, roughness: 0.7, envMapIntensity: 0.35 }),
        new THREE.MeshStandardMaterial({ color: 0xe9e6dd, roughness: 0.7, envMapIntensity: 0.35 }),
        new THREE.MeshStandardMaterial({ map: top, roughness: 0.65, envMapIntensity: 0.35 }),
        new THREE.MeshStandardMaterial({ color: 0xe9e6dd, envMapIntensity: 0.35 }),
        new THREE.MeshStandardMaterial({ color: 0xe9e6dd, roughness: 0.7, envMapIntensity: 0.35 }),
        new THREE.MeshStandardMaterial({ color: 0xe9e6dd, roughness: 0.7, envMapIntensity: 0.35 }),
      ],
    );
    body.position.set(cx, BB_H / 2, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    // The real breadboard (from the tariro-workbench-parts skill, on this grid): holes with their funnels,
    // spring clips and print. The drawn one shows until it has loaded, and stays if it cannot load.
    loadGlb(cols > COLUMNS ? breadboardFullUrl : breadboardHalfUrl)
      .then((scene) => {
        if (!g.parent) return;
        const model = scene.clone(true);
        model.scale.setScalar(1000);
        model.position.set(cx, 0, 0);
        g.add(model);
        body.visible = false;
        this.requestRender();
      })
      .catch((e: unknown) => console.warn('The breadboard model did not load:', e));
    return g;
  }

  /** A generic microcontroller board: original artwork, with the selected board's pin labels. */
  private rebuildBoard(): void {
    this.disposeGroup(this.boardRoot);
    this.boardRoot.clear();
    if (benchModel(this.board) === 'smrs') {
      const model = buildSmrsBoard(() => this.requestRender());
      model.position.set(0, PCB_Y, BOARD_Z);
      this.boardRoot.add(model);
      this.requestRender();
      return;
    }
    const model = benchModel(this.board);
    if (model === 'uno' || model === 'nano' || model === 'mega') {
      // The drawn board shows at once; Omorfo Tech Labs' model replaces it once it has loaded.
      const m = buildArduinoBoard(model as ArduinoModel, this.board.name);
      m.position.set(0, PCB_Y, BOARD_Z);
      this.boardRoot.add(m);
      if (!this.modelFailed) {
        const glb = buildBoardModel(
          model,
          (root) => {
            root.traverse((o) => (o.userData['label'] = o.userData['label'] ?? this.board.name));
            m.visible = false;
            this.requestRender();
          },
          (e) => {
            console.warn(`The ${this.board.name} model did not load:`, e);
            this.modelFailed = true;
          },
        );
        glb.position.set(0, PCB_Y, BOARD_Z);
        this.boardRoot.add(glb);
      }
      this.requestRender();
      return;
    }
    if ((model === 'pico' || model === 'devkitc' || model === 'esp32-devkit-v1' || model === 'nodemcu' || model === 's3-supermini' || model === 'xiao-c3' || model === 'esp32-cam') && !this.modelFailed) {
      const glb = buildBoardModel(
        model,
        () => this.requestRender(),
        (e) => {
          // Without the model file the generic board still shows the pins in the right places.
          console.warn(`The ${this.board.name} model did not load:`, e);
          this.modelFailed = true;
          this.rebuildBoard();
        },
      );
      glb.position.set(0, PCB_Y, BOARD_Z);
      this.boardRoot.add(glb);
      return;
    }
    if ((model === 'malkon-one' || model === 'malkon-esp32') && !this.modelFailed) {
      const build = model === 'malkon-one' ? buildMalkonOneBoard : buildMalkonEsp32Board;
      const glb = build(
        () => this.requestRender(),
        (e) => {
          // Without the model file the generic board still shows the pins in the right places.
          console.warn(`The ${this.board.name} model did not load:`, e);
          this.modelFailed = true;
          this.rebuildBoard();
        },
      );
      glb.position.set(0, PCB_Y, BOARD_Z);
      this.boardRoot.add(glb);
      return;
    }
    const order = boardPinOrder(this.board);
    const xs = order.map((p) => pinPosition(this.board, `pin:${p}`)!.x);
    const w = Math.max(68.6, Math.max(...xs) - Math.min(...xs) + 16);
    const d = 53.3;
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const tex = canvasTexture(
      w,
      d,
      (c, px) => {
        c.fillStyle = '#0b5e58';
        c.fillRect(0, 0, w * px, d * px);
        c.strokeStyle = '#0f7a71';
        c.lineWidth = 0.5 * px;
        for (let i = 0; i < 6; i++) {
          c.beginPath();
          c.moveTo((8 + i * 4) * px, 6 * px);
          c.lineTo((8 + i * 4) * px, (d - 20) * px);
          c.lineTo((w - 30 + i * 2) * px, (d - 20) * px);
          c.stroke();
        }
        c.fillStyle = '#e8f3f1';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = `bold ${4 * px}px Inter Variable, sans-serif`;
        c.fillText(this.board.name.replace(/\s*\(.*\)$/, ''), (w / 2) * px, (d / 2 - 4) * px);
        // Pin labels just behind the header (the header row is near the front edge).
        c.font = `bold ${1.55 * px}px Inter Variable, sans-serif`;
        for (const p of order) {
          const pos = pinPosition(this.board, `pin:${p}`)!;
          c.fillStyle = p === '5V' ? '#ff8a80' : p === 'GND' ? '#b0bec5' : '#ffffff';
          c.fillText(p, (pos.x - cx + w / 2) * px, (pos.z - BOARD_Z + d / 2 - 3.6) * px);
        }
      },
      22,
    );
    const pcb = new THREE.Mesh(
      new THREE.BoxGeometry(w, PCB_T, d),
      [0, 0, 0, 0, 0, 0].map((_, i) => new THREE.MeshStandardMaterial(i === 2 ? { map: tex, roughness: 0.55 } : { color: 0x0a4c47, roughness: 0.6 })),
    );
    pcb.position.set(cx, PCB_Y + PCB_T / 2, BOARD_Z);
    pcb.castShadow = true;
    pcb.receiveShadow = true;
    this.boardRoot.add(pcb);
    // Standoffs, chip, USB socket, power jack.
    const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, color: number, metal = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: metal ? 0.35 : 0.6 }));
      m.position.set(x, y, z);
      m.castShadow = true;
      this.boardRoot.add(m);
      return m;
    };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(3, PCB_Y, 3, cx + sx * (w / 2 - 4), PCB_Y / 2, BOARD_Z + sz * (d / 2 - 4), 0xbbbbbb, 0.6);
    box(34, 3.2, 8.5, cx + 6, PCB_Y + PCB_T + 1.6, BOARD_Z + 6, 0x161616);
    box(12, 11, 16, cx - w / 2 + 5, PCB_Y + PCB_T + 5.5, BOARD_Z - d / 2 + 9, 0xc8ccd2, 0.85);
    box(9, 11, 13, cx - w / 2 + 5, PCB_Y + PCB_T + 5.5, BOARD_Z + d / 2 - 12, 0x1a1a1a);
    // Header strips with tinned pins (one strip per group of pins).
    const gold = new THREE.MeshStandardMaterial({ color: 0xd6d7d3, metalness: 1, roughness: 0.22 });
    const pinGeo = new THREE.BoxGeometry(0.64, 0.4, 0.64);
    for (const p of order) {
      const pos = pinPosition(this.board, `pin:${p}`)!;
      const housing = box(PITCH, HEADER_H, PITCH * 0.95, pos.x, PCB_Y + PCB_T + HEADER_H / 2, pos.z, 0x111111);
      housing.userData['pin'] = p;
      const g = new THREE.Mesh(pinGeo, gold);
      g.position.set(pos.x, PIN_TOP - 0.15, pos.z);
      this.boardRoot.add(g);
    }
    this.requestRender();
  }

  // Component legs: tinned copper wire.
  private legMaterial = new THREE.MeshStandardMaterial({ color: 0xd2d3cf, metalness: 1, roughness: 0.25 });

  private makePart(p: PlacedPart): PartView {
    const group = new THREE.Group();
    const materials: THREE.MeshStandardMaterial[] = [];
    const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...extra });
      materials.push(m);
      return m;
    };
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.userData['partId'] = p.id;
      group.add(mesh);
      return mesh;
    };
    const legs = PART_KINDS[p.kind].legs.map((l) => l.offset * PITCH);
    const span = legs[legs.length - 1]!;
    let update: PartView['update'] = () => {};
    let tick: PartView['tick'];
    /** A loaded model: tagged as this part (for picking), see-through as the placement preview. */
    const tagModel = (root: THREE.Object3D) => {
      root.traverse((o) => {
        o.userData['partId'] = p.id;
        const m = o as THREE.Mesh;
        if (p.id === 'ghost' && m.isMesh) {
          m.material = (m.material as THREE.MeshStandardMaterial).clone();
          Object.assign(m.material, { transparent: true, opacity: 0.55, depthWrite: false });
        }
      });
      this.applySelection();
      this.requestRender();
    };

    switch (p.kind) {
      case 'led': {
        // The 5 mm LED model: its lens and die light up, with a soft glow round it.
        const colour = LED_COLOURS[p.colour ?? 'red'] ?? 0xff2a1f;
        const cx = span / 2;
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: colour, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
        glow.position.set(cx, BB_H + 8, 0);
        glow.scale.setScalar(22);
        group.add(glow);
        let lit: { lens?: THREE.MeshStandardMaterial; die?: THREE.MeshStandardMaterial; core?: THREE.MeshStandardMaterial } = {};
        let level = 0;
        const show = () => {
          glow.material.opacity = level * 0.85;
          glow.scale.setScalar(14 + level * 16);
          for (const [m, k] of [[lit.lens, 0.9], [lit.die, 12], [lit.core, 3]] as const) {
            if (!m) continue;
            m.emissive.setHex(colour);
            m.emissiveIntensity = level * k;
          }
        };
        loadBasic(BASIC_MODELS.led[p.colour ?? 'red'] ?? BASIC_MODELS.led['red']!, group, BB_H, (m) => {
          const std = (n: string) => m.node(n)?.material as THREE.MeshStandardMaterial | undefined;
          lit = { lens: std('lens'), die: std('die'), core: std('glow') };
          show();
          tagModel(m.root);
        }, (e) => console.warn('The LED model did not load:', e));
        update = (s) => {
          level = s?.level ?? 0;
          show();
        };
        break;
      }
      case 'resistor': {
        // The resistor model, its colour bands painted for its value.
        const bands = resistorBandTexture(resistorBands(p.ohms ?? 220));
        loadBasic(BASIC_MODELS.resistor, group, BB_H, (m) => {
          const body = m.node('resistor_body')?.material as THREE.MeshStandardMaterial | undefined;
          if (body) {
            body.map = bands;
            body.needsUpdate = true;
          }
          tagModel(m.root);
        }, (e) => console.warn('The resistor model did not load:', e));
        break;
      }
      case 'button': {
        // The 6 × 6 mm tactile switch: its plunger goes down while it is pressed.
        let plunger: THREE.Object3D | undefined;
        let rest = 0;
        let pressed = false;
        const show = () => {
          if (plunger) plunger.position.y = rest - (pressed ? 0.0006 : 0);
        };
        loadBasic(BASIC_MODELS.button, group, BB_H, (m) => {
          plunger = m.node('plunger');
          rest = plunger?.position.y ?? 0;
          show();
          tagModel(m.root);
        }, (e) => console.warn('The button model did not load:', e));
        update = (s) => {
          pressed = (s?.input ?? 0) >= 0.5;
          show();
        };
        break;
      }
      case 'switch': {
        // The slide switch: its lever slides towards leg 1 while it is on.
        let lever: THREE.Object3D | undefined;
        let rest = 0;
        let on = false;
        const show = () => {
          if (lever) lever.position.x = rest + (on ? -0.0012 : 0.0012);
        };
        loadBasic(BASIC_MODELS.switch, group, BB_H, (m) => {
          lever = m.node('lever');
          rest = lever?.position.x ?? 0;
          show();
          tagModel(m.root);
        }, (e) => console.warn('The switch model did not load:', e));
        update = (s) => {
          on = (s?.input ?? 0) >= 0.5;
          show();
        };
        break;
      }
      case 'potentiometer': {
        // The trimmer with its knob, which turns with the position (270° end to end).
        let knob: THREE.Group | undefined;
        let input = 0.5;
        const show = () => {
          if (knob) knob.rotation.y = THREE.MathUtils.degToRad(135 - input * 270);
        };
        loadBasic(BASIC_MODELS.potentiometer, group, BB_H, (m) => {
          knob = m.pivot('knob_axis', ['knob', 'knob_pointer']);
          show();
          tagModel(m.root);
        }, (e) => console.warn('The potentiometer model did not load:', e));
        update = (s) => {
          input = s?.input ?? 0.5;
          show();
        };
        break;
      }
      case 'rgb-led': {
        // The clear 4-lead RGB LED: its glow body takes the mixed colour, and tints the lens.
        const cx = span / 2;
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, opacity: 0, depthWrite: false }));
        halo.position.set(cx, BB_H + 9, 0);
        halo.scale.set(16, 16, 1);
        group.add(halo);
        let mats: { glow?: THREE.MeshStandardMaterial; lens?: THREE.MeshStandardMaterial } = {};
        let rgbNow: [number, number, number] = [0, 0, 0];
        const show = () => {
          const [r, g, b] = rgbNow;
          const lit = Math.max(r, g, b);
          const colour = new THREE.Color(r, g, b);
          if (mats.glow) {
            mats.glow.emissive.copy(colour);
            mats.glow.emissiveIntensity = lit > 0 ? 4 : 0;
            mats.glow.opacity = 0.18 + lit * 0.6;
          }
          if (mats.lens) {
            mats.lens.emissive.copy(colour);
            mats.lens.emissiveIntensity = lit * 0.5;
          }
          halo.material.color.copy(lit > 0 ? colour : new THREE.Color(0xffffff));
          halo.material.opacity = lit * 0.8;
        };
        loadBasic(BASIC_MODELS['rgb-led'], group, BB_H, (m) => {
          mats = { glow: m.node('led_glow')?.material as THREE.MeshStandardMaterial | undefined, lens: m.node('led_lens')?.material as THREE.MeshStandardMaterial | undefined };
          show();
          tagModel(m.root);
        }, (e) => console.warn('The RGB LED model did not load:', e));
        update = (st) => {
          rgbNow = st?.rgb ?? [0, 0, 0];
          show();
        };
        break;
      }
      case 'servo': {
        // A 3-pin plug in the breadboard, a short flat cable, and the servo lying in front of it.
        add(new THREE.BoxGeometry(span + 2.5, 5, 2.6), mat(0x111111), span / 2, BB_H + 2.5, 0);
        legs.forEach((x, i) => add(new THREE.BoxGeometry(0.8, 2, 0.8), mat([0xff8a00, 0xd32f2f, 0x6d4c41][i]!), x, BB_H + 5.5, 1.3));
        // The servo itself stands on the table in front of the breadboard (the board is behind it).
        const holeZ = holePosition(`bb:${ROWS[p.row]}1`)?.z ?? 0;
        const edgeZ = BB_D / 2 + 13;
        let dz = edgeZ - holeZ;
        if (p.rotation === 180) dz = -dz;
        else if (p.rotation === 90 || p.rotation === 270) dz = 19.5;
        const sz = Math.sign(dz) || 1;
        const cableLen = Math.max(Math.abs(dz) - 6, 2);
        add(new THREE.BoxGeometry(span + 1.5, 0.8, cableLen), mat(0x6d4c41), span / 2, BB_H + 1.2, sz * (1.3 + cableLen / 2));
        const bodyY = Math.abs(dz) > 15 ? 11 - BB_H : 11; // off the breadboard it stands on the table
        // A plain servo shape until the MG90S model has loaded (and if it cannot).
        const plain = [
          add(new THREE.BoxGeometry(22.5, 22, 12), mat(0x2f6fd6, { roughness: 0.45 }), span / 2, BB_H + bodyY, dz),
          add(new THREE.BoxGeometry(32, 2.4, 12), mat(0x2f6fd6, { roughness: 0.45 }), span / 2, BB_H + bodyY + 7, dz),
          add(new THREE.CylinderGeometry(2.4, 2.4, 3, 20), mat(0xf5f5f5), span / 2 + 5.5, BB_H + bodyY + 12.5, dz),
        ];
        const horn = new THREE.Group();
        horn.position.set(span / 2 + 5.5, BB_H + bodyY + 14.4, dz);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(16, 1.4, 3.2), mat(0xfafafa));
        arm.position.x = 6;
        arm.castShadow = true;
        arm.userData['partId'] = p.id;
        horn.add(arm);
        group.add(horn);
        // The MG90S, its lead end towards the plug, standing where the plain shape's bottom is.
        const servo = buildServoModel(
          (root) => {
            root.traverse((o) => (o.userData['partId'] = p.id));
            if (p.id === 'ghost')
              root.traverse((o) => {
                const m = o as THREE.Mesh;
                if (m.isMesh) m.material = Object.assign((m.material as THREE.Material).clone(), { transparent: true, opacity: 0.55, depthWrite: false });
              });
            for (const o of [...plain, horn]) o.visible = false;
            this.applySelection();
            this.requestRender();
          },
          (e) => console.warn('The servo model did not load:', e),
        );
        servo.group.rotation.y = (-sz * Math.PI) / 2;
        servo.group.position.set(span / 2, BB_H + bodyY - 11, sz * (Math.abs(dz) + 7.7));
        group.add(servo.group);
        update = (st) => {
          // 0° points one way, 180° the other; 90° straight out from the servo.
          const angle = st?.angle ?? 90;
          horn.rotation.y = THREE.MathUtils.degToRad(angle - 90) + Math.PI / 2;
          servo.setAngle(angle);
        };
        break;
      }
      case 'traffic-light': {
        const view = buildModule('traffic-light', BB_H, tagModel, (e) => console.warn('The traffic light model did not load:', e));
        group.add(view.group);
        update = (s) => view.setLights?.(s?.lights ?? [0, 0, 0]);
        break;
      }
      case 'soil-moisture': {
        const view = buildModule('soil-moisture', BB_H, tagModel, (e) => console.warn('The soil sensor model did not load:', e));
        group.add(view.group);
        // Its probe stands in a pot of soil in front of the breadboard; two jumper wires join it to the board.
        const pot = buildSoilPot(new THREE.Vector3(span / 2, 0, 72), tagModel, (e) => console.warn('The soil probe model did not load:', e));
        pot.group.traverse((o) => (o.userData['partId'] = p.id));
        group.add(pot.group);
        this.soilPots.set(p.id, pot.group);
        [20.73, 23.27].forEach((z, i) => {
          const from = view.toGroup(new THREE.Vector3(-3, 2.87, z));
          const to = pot.pins[i]!;
          const pts = [from, from.clone().add(new THREE.Vector3(0, 10, 0)), new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, to.y) + 16, (from.z + to.z) / 2), to.clone().add(new THREE.Vector3(0, 10, 0)), to];
          add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 40, 0.6, 8, false), mat(i ? 0xd8c7a0 : 0xd32f2f, { roughness: 0.45 }), 0, 0, 0);
        });
        update = (s) => {
          const on = (s?.volts ?? 0) >= 3;
          view.setLeds(on, on && (s?.level ?? 0) > 0);
          pot.setMoisture(s?.input ?? 0.3);
        };
        break;
      }
      case 'ir-obstacle':
      case 'ultrasonic':
      case 'speed-sensor': {
        const kind = p.kind;
        const view = buildModule(kind, BB_H, tagModel, (e) => console.warn(`The ${kind} model did not load:`, e));
        group.add(view.group);
        const minVolts = kind === 'ultrasonic' ? 4.5 : 3;
        // What the sensor sees, at the distance set: a card above the IR sensor's eyes, in front of the ultrasonic one.
        const card =
          kind === 'speed-sensor'
            ? undefined
            : add(new THREE.BoxGeometry(kind === 'ultrasonic' ? 46 : 30, kind === 'ultrasonic' ? 30 : 1, kind === 'ultrasonic' ? 1 : 22), mat(0xf3efe6, { transparent: true, opacity: 0.85 }), 0, 0, 0);
        const disc = kind === 'speed-sensor' ? encoderDisc(p.slots ?? 20) : undefined;
        if (disc && view.slotCentre) {
          // The disc's slotted rim passes through the light gate; its centre is 10.5 mm out of the slot, towards the learner.
          disc.position.copy(view.slotCentre).add(new THREE.Vector3(0, 0, 10.5));
          disc.traverse((o) => (o.userData['partId'] = p.id));
          group.add(disc);
        }
        let rpm = 0;
        update = (s) => {
          const on = (s?.volts ?? 0) >= minVolts;
          view.setLeds(on, kind === 'ir-obstacle' && (s?.level ?? 0) > 0);
          const cm = s?.amount ?? (kind === 'ultrasonic' ? 100 : 60);
          if (card) {
            card.visible = cm * 10 <= 300; // nearer than 30 cm: on the bench; further: out of view
            if (kind === 'ultrasonic') card.position.set(3.81, BB_H + 13.3, 11 + cm * 10);
            else card.position.set(span / 2, BB_H + 41 + cm * 10, 3);
          }
          rpm = s?.amount ?? 0;
        };
        if (disc) tick = (dt) => (disc.rotation.x += ((rpm / 60) * Math.PI * 2 * dt) % (Math.PI * 2));
        break;
      }
      case 'ldr': {
        // The GL5528 light sensor, its face catching the room's light.
        loadBasic(BASIC_MODELS.ldr, group, BB_H, (m) => tagModel(m.root), (e) => console.warn('The light sensor model did not load:', e));
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffe082, transparent: true, opacity: 0, depthWrite: false }));
        glow.position.set(span / 2, BB_H + 8, 0);
        glow.scale.set(12, 12, 1);
        group.add(glow);
        update = (st) => {
          glow.material.opacity = (st?.input ?? 0.5) * 0.6;
        };
        break;
      }
      case 'buzzer': {
        // The 12 mm active buzzer: rings pulse out of its sound hole while it sounds.
        loadBasic(BASIC_MODELS.buzzer, group, BB_H, (m) => tagModel(m.root), (e) => console.warn('The buzzer model did not load:', e));
        const ring = new THREE.Mesh(new THREE.RingGeometry(6.5, 7.3, 40), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(span / 2, BB_H + 9.7, 0);
        group.add(ring);
        update = (s) => {
          ring.material.opacity = (s?.level ?? 0) > 0 ? 0.8 : 0;
        };
        break;
      }
    }
    let turns: PartView['turns'];
    if (p.kind === 'battery') {
      // The battery stands on the table in front of the breadboard; its snap's leads go to the two holes.
      const legs = legHoles(p) ?? [`bb:${ROWS[p.row]}${p.col}`, `bb:${ROWS[p.row]}${p.col + 1}`];
      // In the board's battery terminal: it stands on the table beside the board, its leads going
      // into the front of the screw terminal block. On the breadboard: in front of it, leads in two holes.
      const inTerminal = !!p.inTerminal && legs.every((h) => this.basePos(h));
      const ends = legs.map((h) => {
        const at = this.basePos(h) ?? { x: 0, z: 0 };
        return new THREE.Vector3(at.x, inTerminal ? this.connY(h) : BB_H, at.z);
      });
      const first = inTerminal ? new THREE.Vector3() : new THREE.Vector3(ends[0]!.x, 0, ends[0]!.z);
      const rel = ends.map((e) => e.clone().sub(first));
      group.position.copy(first);
      const bat = inTerminal
        ? buildBattery(rel[0]!.x - 52, rel[0]!.z + 30, tagModel, (e) => console.warn('The battery model did not load:', e))
        : buildBattery(rel[0]!.x - 22, BB_D / 2 + 40 + this.bb.z - first.z, tagModel, (e) => console.warn('The battery model did not load:', e));
      group.add(bat.group);
      const lead = (dz: number, to: THREE.Vector3, colour: number) => {
        const from = bat.leadStart.clone().add(new THREE.Vector3(0, 0, dz));
        const pts = inTerminal
          ? [from, new THREE.Vector3(from.x + 6, from.y + 3, from.z), new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, to.y) + 14, (from.z + to.z) / 2 + 8), new THREE.Vector3(to.x, to.y + 1, to.z + 9), new THREE.Vector3(to.x, to.y, to.z + 0.5)]
          : [from, new THREE.Vector3(from.x + 6, from.y + 3, from.z), new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, BB_H) + 10, (from.z + to.z) / 2), new THREE.Vector3(to.x, BB_H + 6, to.z), new THREE.Vector3(to.x, BB_H - 1.5, to.z)];
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 40, 0.6, 8, false), mat(colour, { roughness: 0.45 }), 0, 0, 0);
      };
      lead(-1.2, rel[0]!, 0xd32f2f);
      lead(1.2, rel[1]!, 0x222222);
    } else if (p.kind === 'dc-motor') {
      // On the breadboard: the motor lies in front of it and its wires run to the two holes, drawn
      // relative to the first hole so dragging the part moves it like any other. On a screw
      // terminal: it lies beside the board, its wires going into the side of the terminal block.
      const legs = legHoles(p) ?? [`bb:${ROWS[p.row]}${p.col}`, `bb:${ROWS[p.row]}${p.col + 1}`];
      const onTerminal = !!p.terminal && legs.every((h) => this.basePos(h));
      const ends = legs.map((h) => {
        const at = this.basePos(h) ?? { x: 0, z: 0 };
        return new THREE.Vector3(at.x, onTerminal ? this.connY(h) : BB_H, at.z);
      });
      const first = onTerminal ? new THREE.Vector3() : new THREE.Vector3(ends[0]!.x, 0, ends[0]!.z);
      const rel = ends.map((e) => e.clone().sub(first));
      const midX = (rel[0]!.x + rel[1]!.x) / 2;
      const midZ = (rel[0]!.z + rel[1]!.z) / 2;
      group.position.copy(first);
      const onModel = (root: THREE.Object3D) => {
        root.traverse((o) => {
          o.userData['partId'] = p.id;
          // The placement preview is see-through.
          const m = o as THREE.Mesh;
          if (p.id === 'ghost' && m.isMesh) {
            m.material = (m.material as THREE.MeshStandardMaterial).clone();
            Object.assign(m.material, { transparent: true, opacity: 0.55, depthWrite: false });
          }
        });
        this.applySelection();
      };
      // A motor fitted to the robot car is the car's own motor on that side (and on a car put down built,
      // the motor on the board's terminal). Wired to the breadboard, its leads run from the car to the holes.
      const carSide = p.id !== 'ghost' ? carSideOf(this.layout, p) : undefined;
      const car = carSide ? this.chassis : undefined;
      const side = carSide ?? p.terminal ?? 'A';
      const toTable = (v: THREE.Vector3) => {
        if (onTerminal) return v;
        this.carInner.updateMatrixWorld(true);
        return this.carParts.localToWorld(v.clone()).sub(first);
      };
      const motor = car
        ? {
            red: toTable(car.terminals(side).red),
            black: toTable(car.terminals(side).black),
            setSpeed: (v: number) => car.setSpeed(side, v),
            spin: (v: number, dt: number) => car.spin(side, v, dt),
            turns: () => car.turns(side),
          }
        : onTerminal
          ? // Beside the board: Motor A towards the breadboard, Motor B behind it, wheels outwards.
            buildMotor(midX + 14, midZ + (p.terminal === 'A' ? 30 : -30), 1, onModel)
          : buildMotor(midX, BB_D / 2 + 36 + this.bb.z - first.z, first.x + midX > 0 ? -1 : 1, onModel);
      if ('group' in motor) group.add(motor.group);
      const lead = (from: THREE.Vector3, to: THREE.Vector3, colour: number) => {
        // Into a breadboard hole from above, or into the side of a screw terminal. On the car the
        // wires come up from the motor under the deck, beside the board, into the terminal.
        const pts = car && onTerminal
          ? [from, new THREE.Vector3(from.x * 0.9, CHASSIS.deckHeight - 3, from.z), new THREE.Vector3(42, to.y + 3, (from.z + to.z) / 2), new THREE.Vector3(to.x + 3, to.y, to.z), new THREE.Vector3(to.x - 1, to.y, to.z)]
          : onTerminal
          ? [from, new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, to.y) + 4, (from.z + to.z) / 2), new THREE.Vector3(to.x + 3, to.y, to.z), new THREE.Vector3(to.x - 1, to.y, to.z)]
          : [
              from,
              new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, BB_H) + 8, (from.z + to.z) / 2),
              new THREE.Vector3(to.x, BB_H + 6, to.z),
              new THREE.Vector3(to.x, BB_H - 1.5, to.z),
            ];
        const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
        add(new THREE.TubeGeometry(curve, 40, 0.55, 8, false), mat(colour, { roughness: 0.45 }), 0, 0, 0);
      };
      lead(motor.red, rel[0]!, 0xd32f2f);
      lead(motor.black, rel[1]!, 0x222222);
      let speed = 0;
      update = (s) => {
        speed = s?.level ?? 0;
        motor.setSpeed(speed);
      };
      tick = (dt) => motor.spin(speed, dt);
      turns = () => motor.turns();
    } else if (p.kind === 'lcd' || p.kind === 'water-pump' || p.kind === 'colour-sensor') {
      // On the table in front of the breadboard; jumper wires from its pins to the holes its legs are in.
      const kind = p.kind;
      const holes = legHoles(p) ?? PART_KINDS[kind].legs.map((_, i) => `bb:${ROWS[p.row]}${p.col + i}`);
      const ends = holes.map((h) => {
        const at = this.basePos(h) ?? { x: 0, z: 0 };
        return new THREE.Vector3(at.x, BB_H, at.z);
      });
      const first = new THREE.Vector3(ends[0]!.x, 0, ends[0]!.z);
      const rel = ends.map((e) => e.clone().sub(first));
      group.position.copy(first);
      const midX = (rel[0]!.x + rel[rel.length - 1]!.x) / 2;
      const front = BB_D / 2 + this.bb.z - first.z;
      const warn = (e: unknown) => console.warn(`The ${kind} model did not load:`, e);
      const mod =
        kind === 'lcd'
          ? buildLcd(new THREE.Vector3(midX + 44, 0, front + 28), tagModel, warn)
          : kind === 'water-pump'
            ? buildPump(new THREE.Vector3(midX + 40, 0, front + 44), tagModel, warn)
            : buildColourSensor(new THREE.Vector3(midX, 0, front + 30), tagModel, warn);
      mod.group.traverse((o) => (o.userData['partId'] = p.id));
      group.add(mod.group);
      if (kind === 'water-pump' && 'aimAt' in mod) this.pumps.set(p.id, mod as PumpModule);
      const colours: Record<typeof kind, number[]> = {
        lcd: [0x222222, 0xd32f2f, 0x1e88e5, 0xfdd835],
        'water-pump': [0xd32f2f, 0x222222],
        'colour-sensor': [0xfb8c00, 0xfdd835, 0x8d6e63, 0x222222, 0x8e24aa, 0x1e88e5, 0x43a047, 0xd32f2f],
      };
      mod.leads.forEach((lead, i) => {
        const to = rel[i];
        if (!to) return;
        const from = lead.from;
        const pts = [
          from,
          ...(lead.via ? [lead.via] : [from.clone().add(new THREE.Vector3(kind === 'lcd' ? -6 : 0, kind === 'lcd' ? 0 : -1, kind === 'lcd' ? 0 : -4))]),
          new THREE.Vector3((from.x + to.x) / 2, Math.max(from.y, BB_H) + 14, (from.z + to.z) / 2),
          new THREE.Vector3(to.x, BB_H + 6, to.z),
          new THREE.Vector3(to.x, BB_H - 1.5, to.z),
        ];
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 40, 0.6, 8, false), mat(colours[kind][i] ?? 0x888888, { roughness: 0.45 }), 0, 0, 0);
      });
      update = (s) => mod.update(s);
      if (mod.tick) tick = (dt) => void mod.tick!(dt);
    } else if (p.kind === 'chassis') {
      const car = buildChassis((root) => {
        root.traverse((o) => (o.userData['partId'] = p.id));
        this.applySelection();
        this.requestRender();
      }, !!p.fourWheel);
      group.add(car.group);
      // Its battery on the deck behind the board. On the Tariro board its leads go into the board's
      // battery input (3.7–12 V), a screw terminal on the board's back edge, entered from behind.
      const smrs = benchModel(this.board) === 'smrs';
      const input = (px: number) => {
        const at = smrsMm(px, 697);
        return new THREE.Vector3(at.x, PCB_Y + 1.6 + 5, CHASSIS.boardZ - CHASSIS.z + at.z + 1);
      };
      // The 4WD kit carries its own 4 × AA holder between its plates.
      if (!p.fourWheel) {
        const battery = buildCarBattery(
          (root) => {
            root.traverse((o) => (o.userData['partId'] = p.id));
            this.applySelection();
            this.requestRender();
          },
          (e) => console.warn('The car battery model did not load:', e),
          smrs ? [input(450), input(508)] : undefined,
        );
        // Only once it has been put on the car (a car being built).
        battery.visible = carFitted(p).includes('battery');
        car.group.add(battery);
      }
      // The ultrasonic sensor on the front bumper, its transducers looking ahead (−z).
      if (p.sonar) {
        const sonar = buildModule(
          'ultrasonic',
          0,
          (root) => {
            root.traverse((o) => (o.userData['partId'] = p.id));
            this.applySelection();
            this.requestRender();
          },
          (e) => console.warn('The ultrasonic model did not load:', e),
        );
        sonar.group.rotation.y = Math.PI;
        sonar.group.position.set(1.5 * PITCH, 0, CAR_FRONT + 6);
        sonar.setLeds(true, false);
        car.group.add(sonar.group);
      }
      // The IR distance sensors on the bumper's front corners, turned out to look ahead-left and ahead-right.
      if (p.irPair) {
        for (const side of [-1, 1]) {
          const ir = buildIrDistanceSensor();
          ir.traverse((o) => (o.userData['partId'] = p.id));
          ir.rotation.y = (-side * IR_SENSOR_TURN * Math.PI) / 180;
          ir.position.set(side * IR_SENSOR_X, 2, CAR_FRONT + 10);
          car.group.add(ir);
        }
      }
      // A car being built shows only what is fitted; it drives once its motors and wheels are on.
      car.setFitted(carFitted(p));
      const ready = carMissing(p).length === 0;
      if (p.id !== 'ghost') {
        this.chassis = car;
        tick = (dt) => (ready ? this.driveCar(car, dt) : undefined);
      }
    } else {
      const first = this.hole(legHoles(p)?.[0] ?? `bb:${ROWS[p.row]}${p.col}`) ?? { x: 0, z: 0 };
      group.position.set(first.x, 0, first.z);
      // Turned with the breadboard it sits in.
      group.rotation.y = (-p.rotation * Math.PI) / 180 + (this.bb.turn * Math.PI) / 2;
    }
    group.userData['partId'] = p.id;
    return { group, materials, update, ...(tick ? { tick } : {}), ...(turns ? { turns } : {}) };
  }

  private rebuildWires(select = true): void {
    for (const m of this.wireMeshes.values()) this.disposeGroup(m);
    this.wireMeshes.clear();
    this.wiresRoot.clear();
    for (const w of this.layout.wires) {
      const mesh = this.makeWire(w.from, w.to, w.colour, w.via);
      if (!mesh) continue;
      mesh.userData['wireId'] = w.id;
      this.wireMeshes.set(w.id, mesh);
      this.wiresRoot.add(mesh);
    }
    this.layParkedLeads();
    if (select) this.applySelection();
  }

  /** An instrument jack's test lead, if `conn` is one ("fx:meter-1:COM"). */
  private testLeadOf(conn: string): (typeof TEST_LEADS)[string][number] | undefined {
    const at = parseFixtureConn(conn);
    const f = at && this.fixtures.get(at.fixtureId)?.f;
    return f?.kind === 'custom' && f.part ? TEST_LEADS[f.part]?.find((l) => l.pin === at?.pin) : undefined;
  }

  /**
   * A probe's or a crocodile clip's end, its point at `at` and its body running along `dir` (up when it
   * touches a point, along the table when it lies there). Returns where the cable leaves its back.
   */
  private testLeadTip(into: THREE.Object3D, tip: 'probe' | 'clip', colour: number, at: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    const piece = (geo: THREE.BufferGeometry, material: THREE.Material, from: number) => {
      const m = new THREE.Mesh(geo, material);
      geo.computeBoundingBox();
      const h = geo.boundingBox!.max.y - geo.boundingBox!.min.y;
      m.quaternion.copy(q);
      m.position.copy(at).addScaledVector(dir, from + h / 2);
      m.castShadow = true;
      into.add(m);
      return from + h;
    };
    const body = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 });
    if (tip === 'probe') {
      // A needle, the finger guard, the grip, and the boot the cable comes out of.
      let y = piece(new THREE.CylinderGeometry(0.35, 0.15, 7, 10), LEAD_METAL, 0);
      y = piece(new THREE.CylinderGeometry(3.2, 3.2, 1.4, 20), body, y);
      y = piece(new THREE.CylinderGeometry(2.2, 2.4, 26, 18), body, y);
      y = piece(new THREE.CylinderGeometry(1.4, 2.2, 6, 14), body, y);
      return at.clone().addScaledVector(dir, y);
    }
    // A crocodile clip: its metal jaws, then the soft sheath over them.
    let y = piece(new THREE.BoxGeometry(2.4, 6, 1.6), LEAD_METAL, 0);
    y = piece(new THREE.BoxGeometry(5, 16, 4), body, y - 1);
    y = piece(new THREE.CylinderGeometry(1.4, 2.2, 4, 12), body, y);
    return at.clone().addScaledVector(dir, y);
  }

  /** The banana plug in an instrument's jack; returns where its cable leaves it. */
  private bananaPlug(into: THREE.Object3D, colour: number, at: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    const m = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 12, 18), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
    m.quaternion.copy(q);
    m.position.copy(at).addScaledVector(dir, 6);
    m.castShadow = true;
    into.add(m);
    return at.clone().addScaledVector(dir, 12);
  }

  /** A test lead from an instrument's jack to a point (a probe touching it, or a clip on it). */
  private makeTestLead(jack: string, other: string, lead: (typeof TEST_LEADS)[string][number]): THREE.Mesh | undefined {
    const a = this.pos(jack);
    const b = this.pos(other);
    if (!a || !b) return undefined;
    const ends = new THREE.Group();
    const ja = new THREE.Vector3(a.x, this.connY(jack), a.z);
    const out = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize().multiplyScalar(0.6).add(new THREE.Vector3(0, 0.8, 0)).normalize();
    const from = this.bananaPlug(ends, lead.colour, ja, out);
    const to = this.testLeadTip(ends, lead.tip, lead.colour, new THREE.Vector3(b.x, this.connY(other), b.z), new THREE.Vector3(0, 1, 0));
    return this.leadCable(from, to, out, lead.colour, ends);
  }

  /** The soft cable of a test lead, sagging between its two ends. */
  private leadCable(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector3, colour: number, ends: THREE.Object3D, toDir = new THREE.Vector3(0, 1, 0)): THREE.Mesh {
    const span = from.distanceTo(to);
    const pts = [from, from.clone().addScaledVector(out, Math.min(20, span * 0.25)), from.clone().lerp(to, 0.5).setY(Math.max(Math.min(from.y, to.y) - span * 0.1, 3)), to.clone().addScaledVector(toDir, Math.min(20, span * 0.25)), to];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, LEAD_R, 10, false), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.55 }));
    mesh.castShadow = true;
    mesh.add(ends);
    return mesh;
  }

  /** The instruments' test leads that are not on a point yet, lying on the table in front of them. */
  private layParkedLeads(): void {
    this.parkedLeads = [];
    for (const { f, view } of this.fixtures.values()) {
      const leads = f.kind === 'custom' && f.part ? TEST_LEADS[f.part]?.filter((l) => l.parked) : undefined;
      if (!leads) continue;
      view.group.updateWorldMatrix(true, false);
      const centre = new THREE.Box3().setFromObject(view.group).getCenter(new THREE.Vector3());
      const front = new THREE.Box3().setFromObject(view.group).max.z;
      leads.forEach((lead, i) => {
        const conn = fixtureConn(f.id, lead.pin);
        if (this.layout.wires.some((w) => w.from === conn || w.to === conn)) return;
        const a = this.pos(conn);
        if (!a) return;
        const g = new THREE.Group();
        // Side by side in front of the instrument, pointing away from it, black on the left.
        const at = new THREE.Vector3(centre.x + (i - (leads.length - 1) / 2) * 14, 2.4, front + 62);
        const back = this.testLeadTip(g, lead.tip, lead.colour, at, new THREE.Vector3(0, 0, -1));
        const ja = new THREE.Vector3(a.x, this.connY(conn), a.z);
        const out = new THREE.Vector3(0, 0.8, 0.6).normalize();
        const from = this.bananaPlug(g, lead.colour, ja, out);
        const cable = this.leadCable(from, back, out, lead.colour, new THREE.Group(), new THREE.Vector3(0, 0, -1));
        g.add(cable);
        g.userData['parkedLead'] = conn;
        this.wiresRoot.add(g);
        this.parkedLeads.push({ obj: g, conn });
      });
    }
  }

  /** Tests: the middle of a test lead's probe or clip lying on the table, on screen. */
  screenOfParkedLead(conn: string): { x: number; y: number } | undefined {
    const g = this.parkedLeads.find((x) => x.conn === conn)?.obj;
    const tip = g?.children[1];
    return tip ? this.screenOfPoint(tip.getWorldPosition(new THREE.Vector3())) : undefined;
  }

  /** Is this end of a wire the probe or clip of a test lead (not the plug in the instrument)? */
  private isTestLeadTip(wireId: string, end: 'from' | 'to'): boolean {
    const w = this.layout.wires.find((x) => x.id === wireId);
    return !!w && !this.testLeadOf(w[end]) && !!this.testLeadOf(end === 'from' ? w.to : w.from);
  }

  /** A test lead lying on the table under the pointer: its jack's connection. */
  private parkedLeadAt(e: PointerEvent): string | undefined {
    if (!this.parkedLeads.length) return undefined;
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = this.raycaster.intersectObjects(this.parkedLeads.map((x) => x.obj), true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData['parkedLead']) o = o.parent;
    return o?.userData['parkedLead'] as string | undefined;
  }

  /** Height of a wire's bends: just above the higher of its two ends' housings. */
  private bendY(from: string, to: string): number {
    return Math.max(this.connY(from), this.connY(to)) + DUPONT_L + 6;
  }

  /**
   * A jumper wire's end, as the tariro-workbench-parts skill's Dupont jumpers are: a black 2.54 × 2.54 × 14 mm
   * housing with its latch window, standing on the hole or header it is plugged into (a male pin, hidden in
   * the hole), or pushed over a module's pin (a female socket, its mouth at the pin). Returns where the cable
   * leaves its top.
   */
  private dupontEnd(into: THREE.Object3D, id: string, x: number, y: number, z: number): number {
    const female = id.startsWith('fx:');
    const y0 = female ? y - 1 : y;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(DUPONT_W, DUPONT_L, DUPONT_W), DUPONT_MAT);
    housing.position.set(x, y0 + DUPONT_L / 2, z);
    housing.castShadow = true;
    // The latch window on its front, and the crimp's metal showing in the top where the cable enters.
    const latch = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3.2, 0.08), DUPONT_DARK);
    latch.position.set(x, y0 + DUPONT_L * 0.62, z + DUPONT_W / 2 + 0.02);
    const crimp = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 1.5), DUPONT_METAL);
    crimp.position.set(x, y0 + DUPONT_L + 0.04, z);
    into.add(housing, latch, crimp);
    if (female) {
      // The socket's mouth at the bottom, where the pin goes in.
      const mouth = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 1.0), DUPONT_DARK);
      mouth.position.set(x, y0 - 0.03, z);
      into.add(mouth);
    }
    return y0 + DUPONT_L;
  }

  /**
   * The wire in the hand: from where it starts to the hole or pin under the pointer (drawn as it will lie),
   * or, between holes, a cable following the pointer. It is never hit by the pointer itself.
   */
  private showRubber(from: string | null, e?: PointerEvent, to?: string): void {
    if (this.rubber) {
      this.disposeGroup(this.rubber);
      this.rubber.removeFromParent();
      this.rubber = undefined;
    }
    if (!from || !e) return this.requestRender();
    const colour = this.mode.kind === 'wire' ? this.mode.colour : '#e53935';
    let mesh: THREE.Object3D | undefined = to && to !== from ? this.makeWire(from, to, colour) : undefined;
    if (!mesh) {
      const a = this.pos(from);
      if (!a) return;
      const y0 = this.connY(from) + DUPONT_L;
      const b = this.tablePoint(e, BB_H + 6) ?? new THREE.Vector3(a.x, y0, a.z);
      const lift = Math.min(4 + Math.hypot(b.x - a.x, b.z - a.z) * 0.28, 32);
      const curve = new THREE.CatmullRomCurve3(
        [new THREE.Vector3(a.x, y0, a.z), new THREE.Vector3(a.x, y0 + lift * 0.5, a.z), new THREE.Vector3((a.x + b.x) / 2, Math.max(y0, b.y) + lift, (a.z + b.z) / 2), new THREE.Vector3(b.x, b.y, b.z)],
        false,
        'centripetal',
      );
      mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, DUPONT_CABLE_R, 8, false), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.45, transparent: true, opacity: 0.75 }));
    }
    mesh.traverse((o) => {
      o.raycast = () => undefined;
    });
    this.rubber = mesh;
    this.scene.add(mesh);
    this.requestRender();
  }

  /** The end of a wire within a fingertip of the pointer on screen (to drag it straight off to another hole). */
  private wireEndAt(e: PointerEvent, wireId?: string): { wireId: string; kind: 'from' | 'to' } | undefined {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const reach = e.pointerType === 'touch' ? 24 : 12;
    let best: { wireId: string; kind: 'from' | 'to' } | undefined;
    let bestD = reach;
    for (const w of this.layout.wires.filter((x) => !wireId || x.id === wireId))
    for (const kind of ['from', 'to'] as const) {
      const p = this.pos(w[kind]);
      if (!p) continue;
      // Anywhere along its plug, from the hole up to where the cable leaves it.
      const y = this.connY(w[kind]);
      const s0 = this.screenOfPoint(new THREE.Vector3(p.x, y, p.z));
      const s1 = this.screenOfPoint(new THREE.Vector3(p.x, y + DUPONT_L, p.z));
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const len2 = (s1.x - s0.x) ** 2 + (s1.y - s0.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((px - s0.x) * (s1.x - s0.x) + (py - s0.y) * (s1.y - s0.y)) / len2));
      const d = Math.hypot(s0.x + (s1.x - s0.x) * t - px, s0.y + (s1.y - s0.y) * t - py);
      if (d < bestD) {
        bestD = d;
        best = { wireId: w.id, kind };
      }
    }
    return best;
  }

  private makeWire(from: string, to: string, colour: string, via?: Array<{ x: number; z: number }>): THREE.Mesh | undefined {
    // From an instrument's jack: its test lead (a probe or a crocodile clip), not a jumper wire.
    const leadA = this.testLeadOf(from);
    const leadB = leadA ? undefined : this.testLeadOf(to);
    if (leadA || leadB) return this.makeTestLead(leadA ? from : to, leadA ? to : from, (leadA ?? leadB)!);
    const a = this.pos(from);
    const b = this.pos(to);
    if (!a || !b) return undefined;
    // Each end is a Dupont housing; the cable runs from the top of one to the top of the other.
    const ends = new THREE.Group();
    const ya = this.dupontEnd(ends, from, a.x, this.connY(from), a.z) - 1;
    const yb = this.dupontEnd(ends, to, b.x, this.connY(to), b.z) - 1;
    const withEnds = (mesh: THREE.Mesh): THREE.Mesh => {
      mesh.castShadow = true;
      mesh.add(ends);
      return mesh;
    };
    if (via?.length) {
      // Up out of each end, then through the bends the learner pulled, lying just above the parts.
      const h = this.bendY(from, to);
      const pts = [
        new THREE.Vector3(a.x, ya, a.z),
        new THREE.Vector3(a.x, ya + 4, a.z),
        ...via.map((v) => new THREE.Vector3(v.x, h, v.z)),
        new THREE.Vector3(b.x, yb + 4, b.z),
        new THREE.Vector3(b.x, yb, b.z),
      ];
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      return withEnds(new THREE.Mesh(new THREE.TubeGeometry(curve, 24 + via.length * 16, DUPONT_CABLE_R, 10, false), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.45 })));
    }
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const lift = Math.min(4 + dist * 0.28, 32);
    // Straight up out of each hole, then a smooth arc between them, as a jumper wire lies.
    const pts = [
      new THREE.Vector3(a.x, ya, a.z),
      new THREE.Vector3(a.x, ya + lift * 0.5, a.z),
      new THREE.Vector3(a.x + (b.x - a.x) * 0.5, Math.max(ya, yb) + lift, a.z + (b.z - a.z) * 0.5),
      new THREE.Vector3(b.x, yb + lift * 0.5, b.z),
      new THREE.Vector3(b.x, yb, b.z),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    return withEnds(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, DUPONT_CABLE_R, 10, false), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.45 })));
  }

  private selectionBox: THREE.LineSegments | undefined;

  /** A red outline around the selected part; a selected wire glows. */
  private applySelection(): void {
    if (this.selectionBox) {
      this.selectionBox.removeFromParent();
      this.selectionBox.geometry.dispose();
      this.selectionBox = undefined;
    }
    const view = this.selected ? this.views.get(this.selected) : undefined;
    const whole =
      this.selected === BOARD_ID && this.boardRoot.visible
        ? this.boardPivot
        : this.selected === BREADBOARD_ID && this.breadboardGroup.visible
          ? this.breadboardGroup
          : this.selected
            ? (this.fixtures.get(this.selected)?.view.group ?? this.obstacles.find((x) => x.o.id === this.selected)?.mesh)
            : undefined;
    if (whole) {
      this.scene.updateMatrixWorld(true);
      // Only what is drawn: a part may carry hidden pieces (a meter's spare leads, a supply's unplugged mains lead).
      const box = new THREE.Box3();
      whole.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.geometry) return;
        m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
      });
      if (box.isEmpty()) box.setFromObject(whole);
      box.expandByScalar(1.5);
      const size = box.getSize(new THREE.Vector3());
      this.selectionBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)), new THREE.LineBasicMaterial({ color: 0xe50914 }));
      this.selectionBox.position.copy(box.getCenter(new THREE.Vector3()));
      this.scene.add(this.selectionBox);
    }
    if (view) {
      // Measured in the frame the part lives in, so the outline of a part on the car rides along with it.
      const frame = view.group.parent === this.carParts ? this.carInner : this.scene;
      frame.updateWorldMatrix(true, true);
      const toFrame = frame.matrixWorld.clone().invert();
      // Only what is drawn: a model may carry hidden pieces (the motor's own loose leads).
      const box = new THREE.Box3();
      view.group.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox!.clone().applyMatrix4(toFrame.clone().multiply(m.matrixWorld)));
      });
      if (!box.isEmpty()) {
        box.expandByScalar(0.8);
        const size = box.getSize(new THREE.Vector3());
        this.selectionBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)), new THREE.LineBasicMaterial({ color: 0xe50914 }));
        this.selectionBox.position.copy(box.getCenter(new THREE.Vector3()));
        frame.add(this.selectionBox);
      }
    }
    for (const [id, mesh] of this.wireMeshes) (mesh.material as THREE.MeshStandardMaterial).emissive.setHex(id === this.selected ? 0x666666 : 0x000000);
    this.rebuildHandles();
    this.updateParts();
  }

  /** Round handles on the selected wire: drag an end to another hole or pin, drag a bend, double-click a bend to remove it. */
  private rebuildHandles(via?: Array<{ x: number; z: number }>): void {
    this.disposeGroup(this.handlesRoot);
    this.handlesRoot.clear();
    const w = this.layout.wires.find((x) => x.id === this.selected);
    if (!w || this.running) return;
    const ball = (x: number, y: number, z: number, colour: number, r: number, handle: { kind: 'via' | 'from' | 'to'; index: number }) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.4, emissive: colour, emissiveIntensity: 0.25 }));
      m.position.set(x, y, z);
      m.userData['handle'] = { wireId: w.id, ...handle };
      this.handlesRoot.add(m);
    };
    for (const kind of ['from', 'to'] as const) {
      const p = this.pos(w[kind]);
      // Big enough to take with a finger: the end's handle sits on top of its plug.
      if (p) ball(p.x, this.connY(w[kind]) + DUPONT_L + 1.5, p.z, 0xffffff, this.coarse ? 2.6 : 1.9, { kind, index: 0 });
    }
    const h = this.bendY(w.from, w.to);
    (via ?? w.via ?? []).forEach((v, i) => ball(v.x, h, v.z, 0xffd400, this.coarse ? 2.4 : 1.6, { kind: 'via', index: i }));
    this.requestRender();
  }

  /** Redraw one wire while it is being reshaped. */
  private previewWire(id: string, from: string, to: string, via: Array<{ x: number; z: number }>): void {
    const w = this.layout.wires.find((x) => x.id === id);
    const old = this.wireMeshes.get(id);
    if (!w) return;
    const mesh = this.makeWire(from, to, w.colour, via);
    if (old) {
      this.disposeGroup(old);
      old.removeFromParent();
    }
    if (!mesh) return;
    mesh.userData['wireId'] = id;
    (mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x666666);
    this.wireMeshes.set(id, mesh);
    this.wiresRoot.add(mesh);
  }

  /** Where the pointer meets a level plane at height `y`. */
  private tablePoint(e: PointerEvent, y = 0): THREE.Vector3 | undefined {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : undefined;
  }

  /** Is the board or the breadboard under the pointer? */
  private wholeAt(e: PointerEvent): 'board' | 'breadboard' | undefined {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    if (this.boardRoot.visible && this.raycaster.intersectObject(this.boardPivot, true).length) return 'board';
    if (this.breadboardGroup.visible && this.raycaster.intersectObject(this.breadboardGroup, true).length) return 'breadboard';
    return undefined;
  }

  /** The bends' place in the wire nearest a point: the index a new bend goes in at. */
  private bendIndexNear(wireId: string, x: number, z: number): number {
    const w = this.layout.wires.find((q) => q.id === wireId)!;
    const a = this.pos(w.from)!;
    const b = this.pos(w.to)!;
    const pts = [a, ...(w.via ?? []), b];
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const [p, q] = [pts[i]!, pts[i + 1]!];
      const [dx, dz] = [q.x - p.x, q.z - p.z];
      const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(p.x + t * dx - x, p.z + t * dz - z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private updateParts(): void {
    this.poseArms();
    let anim = false;
    for (const [id, v] of this.views) {
      const s = this.state?.parts[id];
      v.update(s, this.running);
      this.showBurnt(v, !!s?.burnt);
      const kind = this.layout.parts.find((p) => p.id === id)?.kind;
      if ((kind === 'buzzer' || kind === 'dc-motor') && (s?.level ?? 0) !== 0) anim = true;
      if (kind === 'speed-sensor' && (s?.amount ?? 0) > 0) anim = true; // the disc turns
      if (kind === 'water-pump' && (s?.amount ?? 0) > 0) anim = true; // water pours from its tube
    }
    // A car on the simulated chip keeps up with its wheels' last turns, also just after its motors stop.
    if (carOdometer.active && this.chassis) anim = true;
    this.animating = anim;
    this.requestRender();
  }

  private removeGhost(): void {
    if (!this.ghost) return;
    this.scene.remove(this.ghost);
    this.disposeGroup(this.ghost);
    this.ghost = undefined;
  }

  private disposeGroup(g: THREE.Object3D): void {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }

  // ───────────────────────── pointer interaction ─────────────────────────

  private ndc(e: PointerEvent): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** The connection point under the pointer: a board pin, or the nearest breadboard hole. */
  private connectionAt(e: PointerEvent): string | undefined {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = (y: number) => {
      const p = new THREE.Vector3();
      return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : undefined;
    };
    // A kit's pins (the PCA9685's header and screw terminal, the battery pack's leads, servo plugs'
    // sockets): the nearest on screen, within a fingertip, so small sockets are easy at any zoom.
    {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      let best: string | undefined;
      let bestD = KIT_PIN_REACH_PX;
      for (const { f } of this.fixtures.values())
        for (const pin of fixturePins(this.layout, f)) {
          const id = fixtureConn(f.id, pin);
          const p = this.kitPinPos(id);
          if (!p) continue;
          const sp = this.screenOfPoint(new THREE.Vector3(p.x, p.y, p.z));
          const d = Math.hypot(sp.x - px, sp.y - py);
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
      if (best) return best;
    }
    const atPins = this.boardRoot.visible ? hit(PIN_TOP + this.place.lift) : undefined;
    if (atPins) {
      // The nearest pin, close enough to be meant (headers with two rows have pins on both sides).
      let best: string | undefined;
      let bestD = Infinity;
      for (const pin of benchConnectors(this.board)) {
        const pos = this.pinPos(`pin:${pin}`)!;
        const dx = Math.abs(pos.x - atPins.x);
        const dz = Math.abs(pos.z - atPins.z);
        if (dx < PITCH * 0.55 && dz < PITCH * 0.9 && dx + dz < bestD) {
          bestD = dx + dz;
          best = `pin:${pin}`;
        }
      }
      if (best) return best;
    }
    const atBoard = this.breadboardGroup.visible ? hit(BB_H) : undefined;
    if (!atBoard) return undefined;
    const local = fromBreadboard(this.bb, atBoard.x, atBoard.z);
    return nearestHole(local.x, local.z, undefined, this.bb.cols);
  }

  /** The obstacle or kit under the pointer, if any. */
  private tableObjectAt(e: PointerEvent): { what: 'obstacle' | 'fixture'; id: string; part?: ArmPart | undefined } | undefined {
    if (!this.obstacles.length && !this.fixtures.size) return undefined;
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    // Only what is drawn: the arm carries hidden pieces (the other servo version, its own leads, parts not fitted yet).
    const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
    const onCar = [...this.fixtures.values()].filter((x) => x.view.group.parent === this.carPivot).map((x) => x.view.group);
    const hit = this.raycaster.intersectObjects([...this.obstacles.map((x) => x.mesh), this.fixturesRoot, ...onCar], true).find((h) => shown(h.object));
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o) {
      if (o.userData['obstacleId']) return { what: 'obstacle', id: o.userData['obstacleId'] as string };
      if (o.userData['fixtureId']) return { what: 'fixture', id: o.userData['fixtureId'] as string, part: armPartOf(hit!.object) };
      o = o.parent;
    }
    return undefined;
  }

  private objectAt(e: PointerEvent): { partId?: string; wireId?: string; handle?: { wireId: string; kind: 'via' | 'from' | 'to'; index: number } } {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const handle = this.raycaster.intersectObject(this.handlesRoot, true)[0];
    if (handle) return { handle: handle.object.userData['handle'] as { wireId: string; kind: 'via' | 'from' | 'to'; index: number } };
    const hits = this.raycaster.intersectObjects([this.partsRoot, this.carParts, this.wiresRoot], true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o) {
        if (o.userData['partId']) return { partId: o.userData['partId'] as string };
        if (o.userData['wireId']) return { wireId: o.userData['wireId'] as string };
        o = o.parent;
      }
    }
    return {};
  }

  /** The name of the board part under the pointer (chips, terminals, headers), if any. */
  private boardPartAt(e: PointerEvent): string | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = this.raycaster.intersectObject(this.boardRoot, true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData['label']) o = o.parent;
    return (o?.userData['label'] as string | undefined) ?? null;
  }

  private partAtHole(hole: string | undefined): string | undefined {
    if (!hole) return undefined;
    return this.layout.parts.find((p) => legHoles(p)?.includes(hole))?.id;
  }

  /** Where a part would go if its first leg were in this hole. */
  private spotFor(hole: string | undefined): { row: number; col: number } | undefined {
    return hole ? parseHole(hole) : undefined;
  }

  /** Rings on the breadboard holes the part's legs will go into: green when it fits, red when not. */
  private showLegHoles(part: Parameters<typeof legHoles>[0] | undefined, ok: boolean): void {
    let holes: string[] = [];
    try {
      holes = part ? (legHoles(part) ?? []) : [];
    } catch {
      holes = [];
    }
    this.legMarkers.forEach((m, i) => {
      const id = holes[i];
      const p = id ? this.pos(id) : undefined;
      m.visible = !!p;
      if (!p || !id) return;
      m.position.set(p.x, this.connY(id) + 0.06, p.z);
      (m.material as THREE.MeshBasicMaterial).color.setHex(ok ? 0x3fb950 : 0xff5252);
    });
  }

  /**
   * How much the view draws (CRUMB-style display quality): Low is for slow or software graphics
   * (no shadows, one pixel per pixel); High is sharp with soft shadows. The parts are the same.
   */
  setQuality(q: BenchQuality): void {
    this.quality = q;
    saveQuality(q);
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'low' ? 1 : q === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2));
    const shadows = q !== 'low';
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      // Materials are compiled for shadows on or off.
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        for (const x of Array.isArray(m) ? m : m ? [m] : []) x.needsUpdate = true;
      });
    }
    if (this.keyLight) {
      const size = q === 'high' ? 2048 : 1024;
      if (this.keyLight.shadow.mapSize.x !== size) {
        this.keyLight.shadow.mapSize.set(size, size);
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    this.scene.environmentIntensity = q === 'low' ? 0.45 : 0.6;
    this.fit();
    this.requestRender();
  }
  getQuality(): BenchQuality {
    return this.quality;
  }
  /** Tests: the holes each part's legs are in. */
  partLegHoles(): string[][] {
    return this.layout.parts.map((p) => {
      try {
        return legHoles(p) ?? [];
      } catch {
        return [];
      }
    });
  }
  /** Tests: how many hole rings show now, and their colour ('ok' or 'no'). */
  legMarkerHoles(): { count: number; ok: boolean; pixelRatio: number; shadows: boolean } {
    const on = this.legMarkers.filter((m) => m.visible);
    return { count: on.length, ok: on.every((m) => (m.material as THREE.MeshBasicMaterial).color.getHex() === 0x3fb950), pixelRatio: this.renderer.getPixelRatio(), shadows: this.renderer.shadowMap.enabled };
  }

  /**
   * Where a part with breadboard legs would go if it were let go now: its legs' row centred where the
   * part is, in the nearest breadboard row. `ok` when every leg finds a free hole. Undefined when it is
   * not over the breadboard (or has no legs).
   */
  private plugSpot(f: Fixture): { holes: string[]; ok: boolean } | undefined {
    const def = f.kind === 'custom' ? customPartOf(this.layout, f) : undefined;
    const g = this.fixtures.get(f.id)?.view.group;
    if (!def?.plug || !g || !this.breadboardGroup.visible) return undefined;
    const at = g.getWorldPosition(new THREE.Vector3());
    const local = fromBreadboard(this.bb, at.x, at.z);
    const n = def.plug.straddle ? def.plug.pins.length / 2 : def.plug.pins.length;
    const first = nearestHole(local.x - ((n - 1) / 2) * PITCH, local.z, PITCH * 1.6, this.bb.cols);
    const p = first ? parseHole(first) : undefined;
    if (!first || !p) return undefined;
    const holes = plugHoles(def, def.plug.straddle ? `bb:e${p.col}` : first, this.bb.cols);
    if (!holes) return { holes: [], ok: false };
    const taken = occupiedHoles(this.layout, f.id);
    return { holes, ok: !holes.some((h) => taken.has(h)) };
  }

  /** Rings on these breadboard holes: green when a part fits there, red when not. */
  private showHoles(holes: readonly string[], ok: boolean): void {
    this.legMarkers.forEach((m, i) => {
      const id = holes[i];
      const p = id ? this.pos(id) : undefined;
      m.visible = !!p;
      if (!p || !id) return;
      m.position.set(p.x, this.connY(id) + 0.06, p.z);
      (m.material as THREE.MeshBasicMaterial).color.setHex(ok ? 0x3fb950 : 0xff5252);
    });
    this.requestRender();
  }

  private showMarker(id: string | undefined, ok: boolean): void {
    if (!id) {
      this.marker.visible = false;
      return;
    }
    const p = this.pos(id)!;
    this.marker.position.set(p.x, this.connY(id) + 0.05, p.z);
    (this.marker.material as THREE.MeshBasicMaterial).color.setHex(ok ? 0x3fb950 : 0xff5252);
    this.marker.visible = true;
  }

  /** Plug mode: the PCA9685 channel whose header column is under the pointer. */
  /**
   * The channel a plug dropped here goes on. Anywhere over the board counts. Zoomed in far enough to
   * aim at a column, the column under the pointer; otherwise the first free channel (0, 1, 2…), so a
   * plug never lands on another by accident. `holding`: the servo whose plug is in the hand.
   */
  private channelAt(e: PointerEvent, holding?: { armId: string; joint: LeadName }): { channel: number; at: THREE.Vector3; pcaId: string; pin: string } | undefined {
    const boards = [...this.fixtures.values()].filter((x) => x.f.kind === 'pca9685');
    if (!boards.length) return undefined;
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    // The board under the pointer (the nearest, when they are close together).
    let pca: (typeof boards)[number] | undefined;
    let local = new THREE.Vector3();
    let nearest = Infinity;
    for (const b of boards) {
      b.view.group.updateWorldMatrix(true, false);
      const top = b.view.group.localToWorld(new THREE.Vector3(0, PCA_GEOMETRY.pinTop, 0)).y;
      const p = new THREE.Vector3();
      if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -top), p)) continue;
      const l = b.view.group.worldToLocal(p.clone());
      // Anywhere over the board (and a little around it) counts.
      if (Math.abs(l.x) > 48 || l.z < -32 || l.z > 24) continue;
      const d = Math.hypot(l.x, l.z);
      if (d < nearest) {
        nearest = d;
        pca = b;
        local = l;
      }
    }
    if (!pca) return undefined;
    const kits = [...this.fixtures.values()].map((x) => x.f);
    const pinFor = (ch: number) => channelPlug(ch, boards.length > 1 ? pca.f.id : undefined);
    let channel = 0;
    let best = Infinity;
    PCA_GEOMETRY.channelX.forEach((x, ch) => {
      const d = Math.abs(local.x - x);
      if (d < best) {
        best = d;
        channel = ch;
      }
    });
    // How far apart two neighbouring columns are on screen: too close to aim, that board's first free channel.
    const onScreen = (ch: number) => this.screenOfPoint(pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[ch]!, PCA_GEOMETRY.pinTop, PCA_GEOMETRY.rows.vplus)));
    const a = onScreen(0);
    const b = onScreen(1);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 12) {
      const used = new Set<number>();
      let mine: number | undefined;
      for (const f of kits)
        for (const j of kitLeads(f)) {
          const pin = leadPin(f, j);
          const plug = parseChannelPlug(pin);
          if (!plug || plugBoard(pin, kits)?.id !== pca.f.id) continue;
          if (holding && f.id === holding.armId && j === holding.joint) mine = plug.channel;
          else used.add(plug.channel);
        }
      channel = mine ?? Array.from({ length: 16 }, (_, i) => i).find((i) => !used.has(i)) ?? channel;
    }
    return { channel, pcaId: pca.f.id, pin: pinFor(channel), at: pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[channel]!, PCA_GEOMETRY.pinTop + 0.2, PCA_GEOMETRY.rows.vplus)) };
  }

  private pcaCount(): number {
    return [...this.fixtures.values()].filter((x) => x.f.kind === 'pca9685').length;
  }

  /** A servo's cable under the pointer (plugged in: its drawn cable or plug; or the servo itself). */
  private cableAt(e: PointerEvent): { armId: string; joint: LeadName } | undefined {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = this.raycaster.intersectObject(this.armCables, true)[0];
    const c = hit?.object.userData['cable'] as { armId: string; joint: LeadName } | undefined;
    if (c) return c;
    const at = this.tableObjectAt(e);
    const joint = at?.what === 'fixture' && at.part ? (Object.keys(JOINT_SERVO) as ArmJointName[]).find((j) => JOINT_SERVO[j] === at.part) : undefined;
    return at && joint ? { armId: at.id, joint } : undefined;
  }

  /** The PCA9685's channel numbers, shown over its header while a cable is in the hand. */
  private showChannelNumbers(on: boolean, lit?: number, pcaId?: string): void {
    const pca = (pcaId && this.fixtures.get(pcaId)) || [...this.fixtures.values()].find((x) => x.f.kind === 'pca9685');
    if (!on || !pca) {
      this.channelNumbers.visible = false;
      this.requestRender();
      return;
    }
    if (this.channelNumbers.children.length !== 16) {
      this.disposeGroup(this.channelNumbers);
      this.channelNumbers.clear();
      for (let ch = 0; ch < 16; ch++) {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d')!;
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(32, 32, 30, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#1c2333';
        g.font = '600 34px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(ch), 32, 34);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        // The same size on screen at any zoom, so the numbers can always be read.
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
        sprite.renderOrder = 20;
        sprite.userData['channel'] = ch;
        this.channelNumbers.add(sprite);
      }
    }
    pca.view.group.updateWorldMatrix(true, false);
    // Too close together to read side by side: only the number the plug is going to.
    const first = this.screenOfPoint(pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[0]!, PCA_GEOMETRY.pinTop, 0)));
    const second = this.screenOfPoint(pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[1]!, PCA_GEOMETRY.pinTop, 0)));
    const crowded = Math.hypot(first.x - second.x, first.y - second.y) < 22;
    this.channelNumbers.children.forEach((sprite, ch) => {
      sprite.position.copy(pca.view.group.localToWorld(new THREE.Vector3(PCA_GEOMETRY.channelX[ch]!, PCA_GEOMETRY.pinTop + 9, PCA_GEOMETRY.rows.gnd - 4)));
      sprite.visible = !crowded || ch === lit;
      const big = ch === lit;
      sprite.scale.setScalar(big ? 0.05 : 0.032);
      (sprite as THREE.Sprite).material.color.setHex(big ? 0x3fb950 : 0xffffff);
    });
    this.channelNumbers.visible = true;
    this.requestRender();
  }

  /** The cable in the hand: from the servo's lead to the channel it would go on, or to the pointer. */
  private drawHeldCable(armId: string, joint: LeadName, end: THREE.Vector3, plugged: boolean): void {
    this.disposeGroup(this.heldCable);
    this.heldCable.clear();
    const exit = this.fixtures.get(armId)?.view.leadExits?.()?.[joint];
    if (!exit) return;
    const flat = end.clone().sub(exit.at).setY(0);
    const across = new THREE.Vector3(-flat.z, 0, flat.x).normalize();
    for (const [colour, off] of [
      [0x6d4c41, -1.15],
      [0xd32f2f, 0],
      [0xfb8c00, 1.15],
    ] as const) {
      const a = exit.at.clone().add(across.clone().multiplyScalar(off));
      const b = end.clone().add(across.clone().multiplyScalar(off));
      const lift = Math.max(a.y, b.y) + 20;
      const curve = new THREE.CubicBezierCurve3(a, a.clone().add(exit.dir.clone().multiplyScalar(14)), b.clone().setY(lift), b);
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.55, 6), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
      this.heldCable.add(m);
    }
    // The plug in the hand (black, the size of a servo plug), green-edged when it would go on.
    const plug = new THREE.Mesh(new THREE.BoxGeometry(3.4, 8, 8.4), new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.6, emissive: plugged ? 0x1f7a3a : 0x000000, emissiveIntensity: plugged ? 0.6 : 0 }));
    plug.position.copy(end).add(new THREE.Vector3(0, 4, 0));
    this.heldCable.add(plug);
    this.requestRender();
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (this.mode.kind === 'measure' || this.mode.kind === 'note') {
      // Decided on release, so dragging to look around does not drop a mark.
      this.markDown = { x: e.clientX, y: e.clientY, mode: this.mode.kind };
      return;
    }
    if (this.mode.kind === 'plug') {
      // Push the servo's plug onto the channel clicked (a click elsewhere leaves it in the hand).
      const mode = this.mode;
      const ch = this.channelAt(e, mode);
      this.marker.visible = false;
      if (ch) this.events.plugServo?.(mode.armId, mode.joint, ch.pin);
      else this.events.endPlug?.();
      return;
    }
    // A test lead lying by its instrument: pick it up and put its probe or clip on a point.
    const parked = (this.mode.kind === 'select' || this.mode.kind === 'wire') ? this.parkedLeadAt(e) : undefined;
    if (parked) {
      this.newWire = { from: parked, startX: e.clientX, startY: e.clientY, moved: false };
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.events.hover('Test lead: drag its end onto a hole, a pin or a part’s leg');
      return;
    }
    // A servo or its cable: pick the cable up, to drag its plug onto a channel of the PCA9685 (or off it).
    const cable = this.mode.kind === 'select' ? this.cableAt(e) : undefined;
    if (cable) {
      this.cableDrag = { ...cable, startX: e.clientX, startY: e.clientY, moved: false };
      this.renderer.domElement.style.cursor = 'grabbing';
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    // An obstacle or a kit: drag it anywhere on the table (even while the program runs), or click to pick it.
    const at = this.mode.kind === 'select' ? this.tableObjectAt(e) : undefined;
    if (at) {
      const now = at.what === 'obstacle' ? this.obstacles.find((x) => x.o.id === at.id)?.o : this.fixtures.get(at.id)?.f;
      const p = this.tablePoint(e);
      if (now && p) {
        // A part in the breadboard or fastened to another stands somewhere other than its own x and z: grab it where it is.
        const shownAt = at.what === 'fixture' ? this.fixtures.get(at.id)?.view.group.getWorldPosition(new THREE.Vector3()) : undefined;
        const from = shownAt ?? now;
        this.obDrag = { what: at.what, id: at.id, part: at.part, startX: e.clientX, startY: e.clientY, moved: false, grab: { dx: p.x - from.x, dz: p.z - from.z } };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        this.events.hover(at.what === 'obstacle' ? 'Obstacle: drag it anywhere on the table, even while the car drives.' : 'Drag it anywhere on the table.');
        return;
      }
    }
    const hit = this.objectAt(e);
    // A small part is easy to miss: the holes its legs sit in pick it too.
    const partId = hit.partId ?? (hit.wireId ? undefined : this.partAtHole(this.connectionAt(e)));
    const wireId = hit.wireId;
    // The Wire tool: press on a hole or pin and drag to another to run a wire there (a click, then a
    // second click, still works too).
    if (this.mode.kind === 'wire') {
      const conn = this.connectionAt(e);
      if (conn) {
        this.newWire = { from: this.wireStart ?? conn, startX: e.clientX, startY: e.clientY, moved: false };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (this.mode.kind === 'probe') {
      // Decided on release, so dragging to look around does not place a probe.
      this.downAt = { x: e.clientX, y: e.clientY, partId, wireId };
      return;
    }
    if (this.running && partId) {
      const kind = this.layout.parts.find((p) => p.id === partId)?.kind;
      if (kind === 'button') {
        this.pressed = partId;
        this.events.operate(partId, 1);
        this.controls.enabled = false;
        return;
      }
      if (kind === 'switch') {
        this.events.operate(partId, (this.state?.parts[partId]?.input ?? 0) >= 0.5 ? 0 : 1);
        return;
      }
    }
    // A wire's plug near the pointer (on top of a part's leg too): take that end out, to put it in another hole.
    // Not when a part itself is pressed: an LED with a plug beside or behind it is still picked up by its dome.
    const onPart = !!hit.partId && !wireId && this.layout.parts.find((p) => p.id === hit.partId)?.kind !== 'chassis';
    const plugEnd = this.mode.kind === 'select' && !this.running && !hit.handle && !onPart ? this.wireEndAt(e, wireId) : undefined;
    if (this.mode.kind === 'select' && !this.running && (hit.handle || wireId || plugEnd)) {
      // Reshape a wire: drag a handle, or pull a new bend out of the wire itself.
      const id = hit.handle?.wireId ?? plugEnd?.wireId ?? wireId!;
      const w = this.layout.wires.find((x) => x.id === id);
      if (w) {
        // Grabbed by its plug: that end comes out and goes where it is dropped. Anywhere else on the cable pulls a bend.
        const end = hit.handle ? undefined : plugEnd?.kind;
        const at = hit.handle || end ? undefined : this.tablePoint(e, this.bendY(w.from, w.to));
        this.wireDrag = {
          wireId: id,
          kind: hit.handle?.kind ?? end ?? 'via',
          index: hit.handle ? hit.handle.index : at ? this.bendIndexNear(id, at.x, at.z) : 0,
          via: [...(w.via ?? [])],
          pending: !hit.handle && !end,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
        };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        if (this.selected !== id) this.events.select(id);
        return;
      }
    }
    const whole = !partId && !wireId && this.mode.kind === 'select' && !this.running ? this.wholeAt(e) : undefined;
    // The robot car, once selected, is picked up and moved about the table (a first click selects it);
    // grabbing the board on its deck picks up the whole car too.
    const car = this.layout.parts.find((p) => p.kind === 'chassis');
    const grabsCar = !!car && (this.layout.parts.find((p) => p.id === partId)?.kind === 'chassis' || (whole === 'board' && boardOnCar(this.layout)));
    if (this.mode.kind === 'select' && grabsCar && !this.running && (this.selected === car.id || this.selected === BOARD_ID)) {
      const p = this.tablePoint(e);
      if (p) {
        this.carDrag = { startX: e.clientX, startY: e.clientY, moved: false, grab: { dx: p.x - this.carPose.x, dz: p.z - CHASSIS.z - this.carPose.z } };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
    }
    // The board and the breadboard move once selected (a first click selects), so looking around over them stays easy.
    const onCar = boardOnCar(this.layout);
    if (whole && this.selected === (whole === 'board' ? BOARD_ID : BREADBOARD_ID) && !(whole === 'board' && onCar)) {
      const p = this.tablePoint(e);
      if (p) {
        const at = whole === 'board' ? { x: this.place.x, z: this.place.z } : { x: this.bb.x, z: this.bb.z };
        this.objDrag = { what: whole, startX: e.clientX, startY: e.clientY, moved: false, grab: { dx: p.x - at.x, dz: p.z - at.z }, at, ok: true };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
    }
    const held = this.layout.parts.find((p) => p.id === partId);
    const onTerminal = !!held?.terminal || !!held?.inTerminal;
    if (this.mode.kind === 'select' && partId && !this.running && !onTerminal) {
      // Start a possible drag; a click without movement just selects.
      this.drag = { id: partId, startX: e.clientX, startY: e.clientY, moved: false };
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.events.select(partId);
      return;
    }
    if (this.mode.kind === 'select') {
      // Selection happens on release, so orbiting does not lose the current selection.
      this.downAt = { x: e.clientX, y: e.clientY, partId, wireId, whole };
      // With a mouse or pen, dragging from an empty hole or pin runs a jumper wire from it, as on a real
      // breadboard (a finger's drag still turns the view; the Wire tool does it by touch).
      const conn = !this.running && !partId && !wireId && e.pointerType !== 'touch' ? this.connectionAt(e) : undefined;
      if (conn && !this.layout.wires.some((w) => w.from === conn || w.to === conn)) {
        this.newWire = { from: conn, startX: e.clientX, startY: e.clientY, moved: false };
        this.controls.enabled = false;
        this.renderer.domElement.setPointerCapture(e.pointerId);
      }
    }
  };

  private downAt: { x: number; y: number; partId?: string | undefined; wireId?: string | undefined; whole?: 'board' | 'breadboard' | undefined } | null = null;

  /**
   * Pointer moves are handled once a frame (the last one in it): a mouse or pen reports far more moves
   * than the screen shows, and each can move a part, raycast the bench and redraw its wires. Dragging
   * then keeps up with the pointer, also with heavy models and on phones.
   */
  private pendingMove: PointerEvent | undefined;
  private moveFrame = 0;
  private onMove = (e: PointerEvent): void => {
    this.pendingMove = e;
    if (!this.moveFrame) this.moveFrame = requestAnimationFrame(() => this.flushMove());
  };
  private flushMove(): void {
    if (this.moveFrame) cancelAnimationFrame(this.moveFrame);
    this.moveFrame = 0;
    const e = this.pendingMove;
    this.pendingMove = undefined;
    if (e) this.handleMove(e);
  }
  private handleMove(e: PointerEvent): void {
    if (this.mode.kind === 'select' && !(e.buttons & 1) && !this.cableDrag && !this.obDrag && !this.drag && !this.objDrag && !this.wireDrag) {
      const over = this.fixtures.size ? this.cableAt(e) : undefined;
      const canvas = this.renderer.domElement;
      if (over) {
        const kit = this.fixtures.get(over.armId);
        const plugged = !!kit && !!parseChannelPlug(leadPin(kit.f, over.joint));
        const name = over.joint === 'servo' ? 'Servo' : `${over.joint[0]!.toUpperCase()}${over.joint.slice(1)} servo`;
        canvas.style.cursor = 'grab';
        this.events.hover(plugged ? `${name}: drag its cable to another place on the blue board, or off it to unplug.` : `${name}: drag it onto the blue PCA9685 board to plug its cable in.`);
        return;
      }
      if (canvas.style.cursor === 'grab') {
        canvas.style.cursor = '';
        this.events.hover(null);
      }
    }
    if (this.cableDrag) {
      const d = this.cableDrag;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      if (!d.moved) return;
      if (this.running) {
        this.events.hover('Stop the program first, then plug the cable in.');
        return;
      }
      const ch = this.channelAt(e, d);
      d.channel = ch?.channel;
      d.pin = ch?.pin;
      // Its own cable leaves its resting place (or its channel) while it is in the hand.
      if (!this.heldCable.children.length) this.rebuildArmCables(d);
      const end = ch ? ch.at.clone().setY(ch.at.y + 6) : this.tablePoint(e, 8);
      if (end) this.drawHeldCable(d.armId, d.joint, end, !!ch);
      this.showChannelNumbers(true, ch?.channel, ch?.pcaId);
      this.events.hover(ch ? `Let go to plug it into channel ${ch.channel}${this.pcaCount() > 1 ? ` of the PCA9685 at 0x${(this.fixtures.get(ch.pcaId)?.f.address ?? 0x40).toString(16)}` : ''}.` : 'Drag the plug onto a PCA9685 (a blue board) and let go.');
      return;
    }
    if (this.mode.kind === 'plug' && !(e.buttons & 1)) {
      const ch = this.channelAt(e, this.mode);
      this.showChannelNumbers(true, ch?.channel, ch?.pcaId);
      if (ch) {
        this.marker.position.copy(ch.at);
        (this.marker.material as THREE.MeshBasicMaterial).color.setHex(0x3fb950);
        this.marker.scale.setScalar(2.2);
        this.marker.visible = true;
        this.events.hover(`PCA9685 channel ${ch.channel}: click to push the plug on here (brown to GND, red to V+, orange to PWM).`);
      } else {
        this.marker.visible = false;
        this.marker.scale.setScalar(1);
        this.events.hover(null);
      }
      this.requestRender();
      return;
    }
    if (this.obDrag) {
      const d = this.obDrag;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      if (!d.moved) return;
      const p = this.tablePoint(e);
      const now = d.what === 'obstacle' ? this.obstacles.find((x) => x.o.id === d.id)?.o : this.fixtures.get(d.id)?.f;
      if (!p || !now) return;
      // Dragging a part pulls it out of the breadboard, or off the part it was fastened to.
      if (d.what === 'fixture') {
        const kit = now as Fixture;
        if (kit.holes || kit.attachedTo) {
          // Where it was shown is where the drag carries it from.
          const shown = this.fixtureShownAt(d.id);
          if (shown) [kit.x, kit.z] = [shown.x, shown.z];
          delete kit.holes;
          delete kit.attachedTo;
        }
      }
      now.x = Math.round(Math.min(Math.max(p.x - d.grab.dx, -1350), 1350));
      now.z = Math.round(Math.min(Math.max(p.z - d.grab.dz, -1200), 1100));
      if (d.what === 'obstacle') {
        this.placeObstacles();
        // The sensor hears it move at once.
        this.reportSonar();
      } else {
        this.placeFixtures();
        // A part with breadboard legs over the breadboard: rings on the holes they would go into.
        d.plug = this.plugSpot(now as Fixture);
        this.showHoles(d.plug?.holes ?? [], !!d.plug?.ok);
      }
      if (this.selected === d.id) this.applySelection();
      this.requestRender();
      return;
    }
    if (this.newWire) {
      const d = this.newWire;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5) d.moved = true;
      if (!d.moved) return;
      const conn = this.connectionAt(e);
      const ok = !!conn && conn !== d.from;
      d.target = ok ? conn : undefined;
      this.showMarker(conn, ok);
      this.showRubber(d.from, e, d.target);
      this.events.hover(ok ? `To ${this.connName(conn!)} · let go to connect` : `From ${this.connName(d.from)}: drag to a hole or pin`);
      return;
    }
    if (this.wireDrag) {
      const d = this.wireDrag;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      if (!d.moved) return;
      const w = this.layout.wires.find((x) => x.id === d.wireId)!;
      if (d.kind === 'via') {
        const p = this.tablePoint(e, this.bendY(w.from, w.to));
        if (!p) return;
        const at = { x: Math.round(p.x * 2) / 2, z: Math.round(p.z * 2) / 2 };
        if (d.pending) {
          d.via.splice(d.index, 0, at);
          d.pending = false;
        } else d.via[d.index] = at;
        this.previewWire(w.id, w.from, w.to, d.via);
        this.rebuildHandles(d.via);
      } else {
        const conn = this.connectionAt(e);
        const other = d.kind === 'from' ? w.to : w.from;
        const ok = !!conn && conn !== other;
        d.target = ok ? conn : undefined;
        this.showMarker(conn, ok);
        if (ok) this.previewWire(w.id, d.kind === 'from' ? conn! : w.from, d.kind === 'to' ? conn! : w.to, d.via);
      }
      this.requestRender();
      return;
    }
    if (this.carDrag) {
      const d = this.carDrag;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      if (!d.moved) return;
      const p = this.tablePoint(e);
      if (!p) return;
      this.carPose.x = Math.min(Math.max(Math.round(p.x - d.grab.dx), -TABLE_REACH + 100), TABLE_REACH - 100);
      this.carPose.z = Math.min(Math.max(Math.round(p.z - CHASSIS.z - d.grab.dz), -TABLE_REACH + 100), TABLE_REACH - 100);
      this.applyCarPose();
      return;
    }
    if (this.objDrag) {
      const d = this.objDrag;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      if (!d.moved) return;
      const p = this.tablePoint(e);
      if (!p) return;
      const at = { x: Math.round((p.x - d.grab.dx) * 2) / 2, z: Math.round((p.z - d.grab.dz) * 2) / 2 };
      const before = d.what === 'board' ? this.boardPivot.position.clone() : this.breadboardGroup.position.clone();
      if (d.what === 'board') this.boardPivot.position.set(at.x, this.place.lift, at.z);
      else this.placeBreadboard(at);
      // Parts and wires catch up on release; the outline moves with it now.
      const shift = (d.what === 'board' ? this.boardPivot.position : this.breadboardGroup.position).clone().sub(before);
      if (d.what === 'breadboard') this.partsRoot.position.add(shift);
      this.wiresRoot.visible = false;
      this.selectionBox?.position.add(shift);
      d.at = at;
      // A board with its pins underneath (Nano, Pico, DevKitC) plugs into the breadboard where it is dropped on it.
      const plugs = d.what === 'board' && plugsIntoBreadboard(this.board) && !boardOnCar(this.layout);
      const f = breadboardFootprint(breadboardPlacement(this.layout));
      const overBreadboard = showsBreadboard(this.layout) && Math.abs(at.x - f.x) <= f.w / 2 && Math.abs(at.z - f.z) <= f.d / 2;
      const plugIn = plugs && overBreadboard && nearestBoardColumn(this.layout, this.board, at) !== undefined;
      // Otherwise the rule the workbench keeps to: the board never sits on the breadboard.
      d.ok = plugIn || (!(plugs && overBreadboard) && !benchOverlap(d.what === 'board' ? { ...this.layout, boardInBreadboard: undefined, boardAt: { x: at.x, z: at.z, turn: this.place.turn } } : { ...this.layout, breadboardAt: { ...this.layout.breadboardAt, x: at.x, z: at.z } }, this.board));
      (this.selectionBox?.material as THREE.LineBasicMaterial | undefined)?.color.setHex(d.ok ? 0xe50914 : 0xff9800);
      this.events.hover(
        plugIn
          ? 'Let go to plug it into the breadboard here.'
          : d.ok
            ? this.layout.boardInBreadboard && d.what === 'board'
              ? 'Let go to pull it out of the breadboard and put it here.'
              : 'Let go to put it here.'
            : plugs && overBreadboard
              ? 'There is no room for its pins here: parts or wires are in the way.'
              : 'The board and the breadboard would overlap here.',
      );
      this.requestRender();
      return;
    }
    if (this.drag) {
      if (Math.hypot(e.clientX - this.drag.startX, e.clientY - this.drag.startY) > 4) this.drag.moved = true;
      if (!this.drag.moved) return;
      const part = this.layout.parts.find((p) => p.id === this.drag!.id);
      const spot = this.spotFor(this.connectionAt(e));
      const view = this.views.get(this.drag.id);
      if (!part || !view) return;
      if (spot) {
        const ok = this.events.canPlace({ kind: part.kind, row: spot.row, col: spot.col, rotation: part.rotation }, part.id);
        const pos = this.hole(`bb:${ROWS[spot.row]}${spot.col}`)!;
        view.group.position.set(pos.x, ok ? 2 : 3, pos.z);
        this.drag.target = ok ? spot : undefined;
        this.showMarker(`bb:${ROWS[spot.row]}${spot.col}`, ok);
        this.showLegHoles({ ...part, row: spot.row, col: spot.col }, ok);
      }
      this.requestRender();
      return;
    }
    const conn = this.connectionAt(e);
    if (this.mode.kind === 'place' && this.ghost) {
      const spot = this.spotFor(conn);
      if (spot) {
        const ok = this.events.canPlace({ kind: this.mode.part, ...spot, rotation: this.rotation });
        const pos = this.hole(`bb:${ROWS[spot.row]}${spot.col}`)!;
        this.ghost.position.set(pos.x, 0, pos.z);
        this.ghost.rotation.y = (-this.rotation * Math.PI) / 180 + (this.bb.turn * Math.PI) / 2;
        this.ghost.visible = true;
        this.showMarker(conn, ok);
        this.showLegHoles({ kind: this.mode.part, ...spot, rotation: this.rotation }, ok);
      } else {
        this.ghost.visible = false;
        this.showMarker(undefined, false);
        this.showLegHoles(undefined, false);
      }
    } else if (this.mode.kind === 'wire') {
      this.showMarker(conn, !!conn && conn !== this.wireStart);
      // After the first click the wire follows the pointer to where it will go.
      if (this.wireStart) this.showRubber(this.wireStart, e, conn);
    } else if (this.mode.kind === 'probe') {
      this.showMarker(conn, !!conn);
    } else {
      this.marker.visible = false;
    }
    this.events.hover(conn ? `${this.connName(conn)} · ${this.events.describe(conn)}` : this.boardPartAt(e));
    this.requestRender();
  };

  private onUp = (e: PointerEvent): void => {
    // The last move first, so a part is put down where the pointer let go.
    if (this.pendingMove) this.flushMove();
    this.controls.enabled = true;
    if (this.newWire) {
      const d = this.newWire;
      this.newWire = null;
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      this.showRubber(null);
      if (d.moved) {
        this.marker.visible = false;
        this.wireStart = null;
        this.startMarker.visible = false;
        this.downAt = null;
        this.events.hover(null);
        if (d.target) this.events.wire(d.from, d.target);
        this.requestRender();
        return;
      }
      // Not dragged: a click, as before (the Wire tool's first or second point, or a selection).
    }
    if (this.markDown) {
      const d = this.markDown;
      this.markDown = null;
      // A click (not a drag to look around) drops a measuring mark or a note there.
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) {
        const p = this.benchPoint(e.clientX, e.clientY);
        if (p) this.events.pointAt?.(d.mode, { x: Math.round(p.x * 10) / 10, y: Math.round(Math.max(p.y, 0) * 10) / 10, z: Math.round(p.z * 10) / 10 });
      }
      return;
    }
    if (this.cableDrag) {
      const d = this.cableDrag;
      this.cableDrag = null;
      this.renderer.domElement.style.cursor = '';
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      this.disposeGroup(this.heldCable);
      this.heldCable.clear();
      this.showChannelNumbers(false);
      this.events.hover(null);
      this.rebuildArmCables();
      if (!d.moved) {
        // A click: that servo in Details, its plug in the hand (to click onto a channel).
        this.events.select(d.armId);
        this.events.pickLead?.(d.armId, d.joint);
        return;
      }
      if (this.running) return;
      const kit = this.fixtures.get(d.armId);
      const plugged = !!kit && !!parseChannelPlug(leadPin(kit.f, d.joint));
      if (d.pin) this.events.plugServo?.(d.armId, d.joint, d.pin);
      else if (plugged) this.events.plugServo?.(d.armId, d.joint, ''); // dropped on the table: unplugged
      this.requestRender();
      return;
    }
    this.showLegHoles(undefined, false);
    if (this.obDrag) {
      const d = this.obDrag;
      this.obDrag = null;
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      this.events.hover(null);
      // A click picks it (its details show its turn and remove buttons); a drag puts it down.
      if (!d.moved) {
        this.events.select(d.id);
        if (d.what === 'fixture') this.events.pickArmPart?.(d.id, d.part);
        return;
      }
      if (d.what === 'obstacle') {
        this.placeObstacles();
        this.reportSonar();
        this.events.obstacles(this.obstacles.map((x) => ({ ...x.o })));
      } else {
        // Dropped over the breadboard where its legs fit: pushed in.
        const kit = this.fixtures.get(d.id)?.f;
        if (kit && d.plug?.ok) {
          kit.holes = d.plug.holes;
          this.placeFixtures();
        }
        this.showHoles([], true);
        this.events.fixtures(this.fixtureList());
      }
      // What was moved is what the learner is working with: its details show (to turn or remove it).
      this.events.select(d.id);
      this.requestRender();
      return;
    }
    if (this.wireDrag) {
      const d = this.wireDrag;
      this.wireDrag = null;
      this.marker.visible = false;
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      if (d.moved && d.kind === 'via' && !d.pending) this.events.updateWire(d.wireId, { via: d.via });
      else if (d.moved && d.kind !== 'via' && d.target) this.events.updateWire(d.wireId, { [d.kind]: d.target });
      else if (d.moved && d.kind !== 'via' && this.isTestLeadTip(d.wireId, d.kind)) this.events.removeWire?.(d.wireId);
      else this.rebuildWires(); // nothing changed: snap back
      return;
    }
    if (this.carDrag) {
      const d = this.carDrag;
      this.carDrag = null;
      this.controls.enabled = true;
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      if (d.moved) {
        // Put down here: this is where it starts from now.
        this.carDriven = false;
        this.events.moveCar({ x: Math.max(-900, Math.min(900, this.carPose.x)), z: Math.max(-900, Math.min(900, this.carPose.z)) });
      }
      return;
    }
    if (this.objDrag) {
      const d = this.objDrag;
      this.objDrag = null;
      this.wiresRoot.visible = true;
      this.partsRoot.position.set(0, 0, 0);
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      this.events.hover(null);
      if (d.moved && d.ok) {
        if (d.what === 'board') this.events.moveBoard(d.at);
        else this.events.moveBreadboard(d.at);
      } else this.setLayout(this.layout, true); // back where it was
      return;
    }
    if (this.pressed) {
      this.events.operate(this.pressed, 0);
      this.pressed = null;
      return;
    }
    if (this.drag) {
      const { id, moved, target } = this.drag;
      this.drag = null;
      this.marker.visible = false;
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) this.renderer.domElement.releasePointerCapture(e.pointerId);
      if (moved && target) this.events.move(id, target.row, target.col);
      else this.setLayout(this.layout); // snap back
      return;
    }
    const conn = this.connectionAt(e);
    if (this.mode.kind === 'place') {
      const spot = this.spotFor(conn);
      if (spot && this.events.canPlace({ kind: this.mode.part, ...spot, rotation: this.rotation })) this.events.place(this.mode.part, spot.row, spot.col, this.rotation);
      return;
    }
    if (this.mode.kind === 'probe') {
      const down = this.downAt;
      this.downAt = null;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) this.events.probe(conn, down.partId);
      return;
    }
    if (this.mode.kind === 'wire') {
      if (!conn) return;
      if (!this.wireStart) {
        this.wireStart = conn;
        const p = this.pos(conn)!;
        this.startMarker.position.set(p.x, this.connY(conn) + 0.06, p.z);
        this.startMarker.visible = true;
      } else if (conn !== this.wireStart) {
        this.events.wire(this.wireStart, conn);
        this.wireStart = null;
        this.startMarker.visible = false;
        this.showRubber(null);
      }
      this.requestRender();
      return;
    }
    const down = this.downAt;
    this.downAt = null;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4)
      this.events.select(down.partId ?? down.wireId ?? (down.whole === 'board' ? BOARD_ID : down.whole === 'breadboard' ? BREADBOARD_ID : null));
  };

  /** Double-click a bend to take it out of the wire. */
  private onDoubleClick = (e: MouseEvent): void => {
    if (this.mode.kind !== 'select' || this.running) return;
    const hit = this.objectAt(e as PointerEvent);
    if (hit.handle?.kind !== 'via') return;
    const w = this.layout.wires.find((x) => x.id === hit.handle!.wireId);
    if (!w?.via) return;
    this.events.updateWire(w.id, { via: w.via.filter((_, i) => i !== hit.handle!.index) });
  };

  private onLeave = (): void => {
    this.marker.visible = false;
    this.showLegHoles(undefined, false);
    if (this.ghost) this.ghost.visible = false;
    this.events.hover(null);
    this.requestRender();
  };
}

function describeHole(id: string): string {
  const term = parseHole(id);
  if (term) return `Hole ${ROWS[term.row]}${term.col}`;
  const rail = /^bb:(top|bot)([+-])/.exec(id);
  return rail ? `${rail[1] === 'top' ? 'Top' : 'Bottom'} ${rail[2] === '+' ? '+' : '−'} rail` : id;
}

let glow: THREE.Texture | undefined;
function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glow = new THREE.CanvasTexture(c);
  return glow;
}

/** An obstacle's axes on the table (its own x and z after its turn) and half sizes. */
function obstacleFrame(o: Obstacle) {
  const a = (o.turn * Math.PI) / 180;
  const size = OBSTACLE_SIZE[o.kind];
  return { u: { x: Math.cos(a), z: -Math.sin(a) }, v: { x: Math.sin(a), z: Math.cos(a) }, hw: size.w / 2, hd: size.d / 2 };
}

/** Is the point (on the table) inside the obstacle's footprint? */
export function obstacleContains(o: Obstacle, p: { x: number; z: number }): boolean {
  const { u, v, hw, hd } = obstacleFrame(o);
  const rx = p.x - o.x;
  const rz = p.z - o.z;
  return Math.abs(rx * u.x + rz * u.z) <= hw && Math.abs(rx * v.x + rz * v.z) <= hd;
}

/** How far along the ray from `p` (unit direction `d`) it meets the obstacle's footprint, mm (undefined: it misses). */
export function obstacleRay(o: Obstacle, p: { x: number; z: number }, d: { x: number; z: number }): number | undefined {
  const { u, v, hw, hd } = obstacleFrame(o);
  const rx = p.x - o.x;
  const rz = p.z - o.z;
  const axes: Array<[number, number, number]> = [
    [rx * u.x + rz * u.z, d.x * u.x + d.z * u.z, hw],
    [rx * v.x + rz * v.z, d.x * v.x + d.z * v.z, hd],
  ];
  let near = -Infinity;
  let far = Infinity;
  for (const [o0, dd, h] of axes) {
    if (Math.abs(dd) < 1e-9) {
      if (Math.abs(o0) > h) return undefined;
      continue;
    }
    let a = (-h - o0) / dd;
    let b = (h - o0) / dd;
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
  }
  if (near > far || far < 0) return undefined;
  return Math.max(0, near);
}

/** The model of an obstacle, standing on the table at its centre. */
function buildObstacle(kind: Obstacle['kind']): THREE.Group {
  const g = new THREE.Group();
  const size = OBSTACLE_SIZE[kind];
  const shadow = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  if (kind === 'wall') {
    const m = shadow(new THREE.Mesh(new THREE.BoxGeometry(size.w, size.h, size.d), new THREE.MeshStandardMaterial({ color: 0xd9c7a3, roughness: 0.85 })));
    m.position.y = size.h / 2;
    g.add(m);
  } else if (kind === 'box') {
    const m = shadow(new THREE.Mesh(new THREE.BoxGeometry(size.w, size.h, size.d), new THREE.MeshStandardMaterial({ color: 0xc8955a, roughness: 0.9 })));
    m.position.y = size.h / 2;
    const tape = new THREE.Mesh(new THREE.BoxGeometry(size.w + 0.6, 2, 34), new THREE.MeshStandardMaterial({ color: 0xe9d9b8, roughness: 0.6 }));
    tape.position.y = size.h + 0.2;
    g.add(m, tape);
  } else if (kind === 'can') {
    // A drinks can: a painted aluminium body, bare metal rims.
    const body = shadow(new THREE.Mesh(new THREE.CylinderGeometry(size.w / 2, size.w / 2, size.h - 12, 32), new THREE.MeshStandardMaterial({ color: 0xc62828, metalness: 0.6, roughness: 0.35 })));
    body.position.y = size.h / 2;
    const rim = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 1, roughness: 0.3 });
    const top = shadow(new THREE.Mesh(new THREE.CylinderGeometry(size.w / 2 - 6, size.w / 2, 6, 32), rim));
    top.position.y = size.h - 3;
    const bottom = shadow(new THREE.Mesh(new THREE.CylinderGeometry(size.w / 2, size.w / 2 - 6, 6, 32), rim));
    bottom.position.y = 3;
    g.add(body, top, bottom);
  } else if (kind === 'barrier') {
    // A low road barrier: a striped board on two feet.
    const stripes = document.createElement('canvas');
    stripes.width = 256;
    stripes.height = 64;
    const c = stripes.getContext('2d')!;
    c.fillStyle = '#f5f5f5';
    c.fillRect(0, 0, 256, 64);
    c.fillStyle = '#d32f2f';
    for (let x = -64; x < 256; x += 64) {
      c.beginPath();
      c.moveTo(x, 64);
      c.lineTo(x + 32, 0);
      c.lineTo(x + 64, 0);
      c.lineTo(x + 32, 64);
      c.fill();
    }
    const tex = new THREE.CanvasTexture(stripes);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = shadow(new THREE.Mesh(new THREE.BoxGeometry(size.w, size.h - 20, 10), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 })));
    board.position.y = 20 + (size.h - 20) / 2;
    g.add(board);
    for (const x of [-size.w / 2 + 25, size.w / 2 - 25]) {
      const foot = shadow(new THREE.Mesh(new THREE.BoxGeometry(18, 20, size.d), new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.8 })));
      foot.position.set(x, 10, 0);
      g.add(foot);
    }
  } else {
    const base = shadow(new THREE.Mesh(new THREE.BoxGeometry(size.w, 6, size.d), new THREE.MeshStandardMaterial({ color: 0xff6a10, roughness: 0.7 })));
    base.position.y = 3;
    const cone = shadow(new THREE.Mesh(new THREE.ConeGeometry(size.w * 0.42, size.h - 6, 32), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.55 })));
    cone.position.y = 6 + (size.h - 6) / 2;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(size.w * 0.24, size.w * 0.29, 18, 32, 1, true), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }));
    band.position.y = 6 + (size.h - 6) * 0.42;
    g.add(base, cone, band);
  }
  return g;
}

/**
 * A Sharp GP2Y0A21-type IR distance sensor, as it sits on a car's bumper: a black case (45 × 14 × 13 mm)
 * with its emitter and receiver lenses looking ahead (−z), its mounting tabs on the sides and a JST lead behind.
 */
function buildIrDistanceSensor(): THREE.Group {
  const g = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.55 });
  const lens = new THREE.MeshStandardMaterial({ color: 0x2a1535, roughness: 0.15, metalness: 0.1 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(30, 13, 14), black);
  body.position.y = 6.5;
  g.add(body);
  for (const sx of [-1, 1]) {
    const tab = new THREE.Mesh(new THREE.BoxGeometry(8, 2.5, 8), black);
    tab.position.set(sx * 19, 1.25, 0);
    g.add(tab);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 4, 24), black);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(sx * 7.5, 7, -8);
    g.add(ring);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(4.2, 24), lens);
    glass.rotation.y = Math.PI;
    glass.position.set(sx * 7.5, 7, -10.05);
    g.add(glass);
  }
  const plug = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 4), new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.6 }));
  plug.position.set(0, 6, 9);
  g.add(plug);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return g;
}

/** The obstacles on the table: the layout's, or (a car with an ultrasonic sensor, none chosen yet) a wall 50 cm in front of it. */
export function obstaclesOf(layout: CircuitLayout): Obstacle[] {
  if (layout.obstacles) return layout.obstacles.map((o) => ({ ...o }));
  const car = layout.parts.find((q) => q.kind === 'chassis');
  if (!car?.sonar) return [];
  const h = (car.rotation * Math.PI) / 180;
  const ahead = CAR_FRONT - WALL_GAP - OBSTACLE_SIZE.wall.d / 2; // the wall's middle, in the car's frame at its start (−z is ahead)
  return [{ id: 'wall', kind: 'wall', x: Math.round(ahead * Math.sin(h)), z: Math.round(ahead * Math.cos(h) + CHASSIS.z), turn: Math.round((h * 180) / Math.PI) }];
}

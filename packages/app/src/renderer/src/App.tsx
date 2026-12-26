import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { SendToBoard } from './hardware/SendToBoard';
import { Blocks, Box, Brain, ScanEye, Camera, ChevronDown, Drone, Home, Menu, Mic, Play, CircleX, Code, Copy, FileCode2, GraduationCap, Languages, Minus, Moon, Octagon, Palette, Pencil, Square, Sun, Upload, TriangleAlert, Usb, X, Zap } from './ui/icons';
import {
  BOARDS,
  blockForLine,
  checkLive,
  EXPERIENCE_LEVELS,
  LEVEL_INFO,
  generateArduino,
  generateMicroPython,
  getBoard,
  type AppInfo,
  type Diagnostic,
  type ExperienceLevel,
  PYTHON_STARTER,
  defaultStage,
  type CircuitSimulator,
  parseHex,
  wiringGuide,
  runsOnAvrSim,
  type GeneratedProgram, type CustomPart, DEFAULT_BOARD_ID } from '@tariro-studio/core';
import { BlockWorkspace, type BlockWorkspaceHandle } from './blockly/BlockWorkspace';
import { CodePane } from './code/CodePane';
import { BuildBar } from './hardware/BuildBar';
import { BoardButton } from './hardware/BoardButton';
import { ConnectButton } from './hardware/ConnectButton';
import { Dock, type DockTab, type Problem } from './hardware/Dock';
import { SerialMonitor } from './hardware/SerialMonitor';
import { useSerial, useToolchain } from './hardware/useHardware';
import { useLive } from './hardware/useLive';
import { registry } from './registry';
import { buildFromProgram, mlContext, needsFromBlocks, pinNotes, type BenchSource } from '@tariro-studio/extensions';
import logo from './assets/logo.png';
import pcbIcon from './assets/pcb/pcb-designer.png';
import { SimulatorPane } from './sim/SimulatorPane';
import { useSimulation } from './sim/useSimulation';

// The 3D workbench (and three.js) loads only when it is first opened.
const Workbench = lazy(() => import('./bench/Workbench'));
// The Python environment (and its worker) loads only when it is first opened.
const PythonWorkspace = lazy(() => import('./python/PythonWorkspace'));
const CreativeStudio = lazy(() => import('./creative/CreativeStudio'));
const DroneStudio = lazy(() => import('./drone/DroneStudio'));
// The AI panel (and TensorFlow.js) loads only when it is first opened.
const ClassifierPanel = lazy(() => import('./ai/ClassifierPanel'));
const Playground = lazy(() => import('./ai/Playground'));
const DataModelPanel = lazy(() => import('./ai/DataModelPanel'));
const RlPanel = lazy(() => import('./ai/RlPanel'));
const TariroVision = lazy(() => import('./vision/TariroVision'));
const PcbDesigner = lazy(() => import('./pcb/PcbDesigner'));
import type { RightView } from './ui/PaneTabs';
import { Splitter } from './ui/Splitter';
import { TooltipLayer } from './ui/Tooltip';
import { useLevel, useStoredChoice, useStoredNumber, useTheme } from './ui/theme';
import { usePython } from './python/usePython';
import { camera, useCamera } from './ai/camera';
import PhoneCamera from './ai/PhoneCamera';
import CameraSettings from './ai/CameraSettings';
import { vision } from './vision/engine';
import { microphone, useMicrophone } from './ai/microphone';
import { FileMenu } from './project/FileMenu';
import { ChoiceDialog, ConfirmDialog, RecoveryDialog, Toast } from './project/Dialogs';
import { Plotter } from './hardware/Plotter';
import { DebugPanel } from './debug/DebugPanel';
import { LearnPanel } from './learn/LearnPanel';
import { learning, useLearning } from './learn/learning';
import { ReportDialog } from './learn/ReportDialog';
import { HistoryDialog } from './project/HistoryDialog';
import { installBackHandler } from './platform/back';
import { StartScreen, type StartCard, type StartChoice } from './StartScreen';
import { DiagnoseDialog } from './debug/Diagnose';
import { debug } from './debug/debugger';
import { t } from './i18n';
import { useProject } from './project/useProject';
import { ProjectsDialog } from './project/ProjectsDialog';
import { onMobilePlatform, usePhoneLayout } from './ui/phone';
import { ExtensionLibrary } from './project/ExtensionLibrary';
import { OnlineButton } from './online/OnlinePanel';
import { lesson } from './online/lesson';
import { linkClassCode, online, takeArrived } from './online/api';

// Tariro Online's screens load only when the web app is served by a Tariro server and they are opened.
const OnlinePanel = lazy(() => import('./online/OnlinePanel').then((m) => ({ default: m.OnlinePanel })));
const AgentPanel = lazy(() => import('./online/AgentPanel').then((m) => ({ default: m.AgentPanel })));
const LiveLayer = lazy(() => import('./online/LiveBar').then((m) => ({ default: m.LiveLayer })));

const EMPTY_WORKSPACE = {};

/** Workspace rectangle (CSS px) captured by main as the project thumbnail. */
function workspaceArea() {
  // Code-mode projects have no block workspace; use the code editor for their thumbnail.
  const r = (document.querySelector('[data-testid=block-workspace]') ?? document.querySelector('[data-testid=code-view]'))?.getBoundingClientRect();
  if (!r || r.width < 1 || r.height < 1) return null;
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
}

/** Window size, so stored panel sizes never push the workspace off a smaller screen. */
function useWindowSize() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

export function App() {
  const [theme, toggleTheme] = useTheme();
  const [level, setLevel] = useLevel();
  const win = useWindowSize();
  // The block workspace is the hero: the code column starts at about a third of the window.
  // Compact pass: a narrower code panel and a lower dock by default (new keys, so the new
  // defaults apply once; resizing is still remembered).
  const [rightW, setRightW] = useStoredNumber('tariro.layout.codeWidth.v2', Math.round(Math.min(460, Math.max(320, window.innerWidth * 0.28))));
  const [dockH, setDockH] = useStoredNumber('tariro.layout.dockHeight.v2', 190);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  /** On a phone one panel shows at a time: the main view (blocks, bench, stage…) or the code and output. */
  const [phonePane, setPhonePane] = useState<'main' | 'side'>('main');
  /** On a phone the toolbar is a sheet that "More" opens. */
  const [moreOpen, setMoreOpen] = useState(false);
  /** The phone's "Send to board" window (USB-OTG cable or Bluetooth). */
  const [sendOpen, setSendOpen] = useState(false);
  useEffect(() => {
    // Blockly, Monaco and the 3D bench size themselves to their box: tell them it changed.
    window.dispatchEvent(new Event('resize'));
  }, [phonePane]);
  const [maximized, setMaximized] = useState(false);
  const [rightView, setRightView] = useState<RightView>('code');
  /**
   * Coding mode, as in other block-based studios: Stage (sprites and the board together, run from
   * this computer), Upload (the program goes onto the board) or Python (on this computer).
   */
  const [storedMode, setMode] = useStoredChoice<'stage' | 'upload' | 'python' | 'drone'>('tariro.mode', ['stage', 'upload', 'python', 'drone'], 'upload');
  /**
   * The environment chosen on the start page: each shows only its own modes. Blocks: Stage and
   * Upload; C++: the code for the board (Upload); Python and Drones: their own studio.
   */
  const [env, setEnv] = useStoredChoice<StartChoice>('tariro.env', ['blocks', 'cpp', 'python', 'drone'], 'blocks');
  const ENV_MODES: Record<StartChoice, Array<'stage' | 'upload' | 'python' | 'drone'>> = { blocks: ['stage', 'upload'], cpp: ['upload'], python: ['python'], drone: ['drone'] };
  const mode = ENV_MODES[env].includes(storedMode) ? storedMode : ENV_MODES[env][0]!;
  /** The start page opened again from Home. */
  const [homeOpen, setHomeOpen] = useState(false);
  const [bench, setBench] = useState(false);
  useEffect(() => window.studio.window.onState((s) => setMaximized(s.maximized)), []);
  const proj = useProject(__APP_VERSION__, workspaceArea);
  const { project } = proj;
  /** The project the app opened with: the start screen shows only for it. */
  const [startProjectId] = useState(project.id);
  const boardId = project.board;
  const setBoardId = proj.setBoard;
  const workspace = project.workspace ?? EMPTY_WORKSPACE;
  const [selected, setSelected] = useState<string | null>(null);
  const [revealLine, setRevealLine] = useState<number | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** The port chosen with Connect, remembered on this computer (used again when that board is plugged in). */
  const [chosenPort, setPort] = useState(() => {
    try {
      return localStorage.getItem('tariro.port') ?? '';
    } catch {
      return '';
    }
  });
  const connectPort = useCallback((path: string) => {
    setPort(path);
    try {
      localStorage.setItem('tariro.port', path);
    } catch {
      /* not remembered */
    }
  }, []);
  const [tab, setTab] = useState<DockTab>('problems');
  const [showExtensions, setShowExtensions] = useState(false);
  const [showAi, setShowAi] = useState(false);
  /** The Machine learning panel (models trained on the sensors' readings). */
  const [showMl, setShowMl] = useState(false);
  const [showRl, setShowRl] = useState(false);
  /** Tariro Vision (OpenCV on the camera's picture). */
  const [showVision, setShowVision] = useState(false);
  /** The PCB Designer (KiCad projects). */
  const [showPcb, setShowPcb] = useState(false);
  /** A board from the PCB Designer to put on the workbench (the bench takes it, then clears it). */
  const [benchInsert, setBenchInsert] = useState<CustomPart | null>(null);
  /** The gesture or sound trainer (4f), when open. */
  const [trainer, setTrainer] = useState<'gesture' | 'sound' | 'playground' | null>(null);
  const cam = useCamera();
  const mic = useMicrophone();
  /** The microphone question waiting for an answer. */
  const [micAsk, setMicAsk] = useState<((yes: boolean) => void) | null>(null);
  useEffect(() => {
    microphone.askConsent = () => new Promise<boolean>((resolve) => setMicAsk(() => resolve));
  }, []);
  /** The camera question waiting for an answer (the AI tools ask before the camera first turns on). */
  const [cameraAsk, setCameraAsk] = useState<((yes: boolean) => void) | null>(null);
  useEffect(() => {
    camera.askConsent = () => new Promise<boolean>((resolve) => setCameraAsk(() => resolve));
  }, []);
  const [askConvert, setAskConvert] = useState(false);
  /** The start screen, shown when the app opens (not when it was opened with a project file). */
  const [showStart, setShowStart] = useState(true);
  /** The lessons panel (9a) and the report dialog (9c). */
  const learn = useLearning();
  const [reporting, setReporting] = useState(false);
  /** Project history (9d), when open. */
  const [historyOpen, setHistoryOpen] = useState(false);
  /** The projects kept inside the app (Android and browser): open or delete them. */
  const [projectsOpen, setProjectsOpen] = useState(false);
  /** Tariro Online: its panel (opened by a class link too), and the code agent beside the editor. */
  const liveRole = useSyncExternalStore(lesson.subscribe, () => lesson.get().role);
  const [onlineOpen, setOnlineOpen] = useState(() => !!linkClassCode);
  // Just signed in (or sent here from the site's account page): their home page first, once.
  useEffect(() => {
    const look = () => void (online.get().me && takeArrived() && setOnlineOpen(true));
    queueMicrotask(look);
    const stop = online.subscribe(look);
    return () => void stop();
  }, []);
  const [agentOpen, setAgentOpen] = useState(false);
  const [reportNote, setReportNote] = useState<{ message: string; ok: boolean } | null>(null);
  /** "Why isn't it working?" (8d), when open. */
  const [diagnosing, setDiagnosing] = useState(false);
  // When the debugger stops a program, open its tab so the learner sees where and why.
  useEffect(() => {
    let was: string | undefined;
    return debug.subscribe(() => {
      const at = debug.getSnapshot().paused?.blockId;
      if (at && at !== was) {
        learning.record('paused');
        setTab('debug');
        setDockCollapsed(false);
      }
      was = at;
    });
  }, []);
  const codeMode = project.mode === 'code';
  const centre: 'blocks' | 'bench' | 'python' | 'creative' | 'drone' = mode === 'stage' ? 'creative' : mode === 'python' ? 'python' : mode === 'drone' ? 'drone' : bench ? 'bench' : 'blocks';
  /** Modes that fill the editor themselves (no code panel beside them). */
  const fullWidth = centre === 'python' || centre === 'creative' || centre === 'drone';
  /** The phone layout, and its bar along the bottom (Blocks, Code, Upload, Run) when this screen has it. */
  const phoneLayout = usePhoneLayout();
  const phoneTabs = !(fullWidth || (codeMode && centre !== 'bench'));
  /** The Android app (or a browser): a program goes to the board over a USB-OTG cable or Bluetooth. */
  const mobilePlatform = onMobilePlatform();
  /** Compiler diagnostics and the exact code they belong to (stale once the blocks change). */
  const [built, setBuilt] = useState<{ code: string; diagnostics: Diagnostic[] } | null>(null);
  const blocks = useRef<BlockWorkspaceHandle>(null);
  const board = useMemo(() => getBoard(boardId), [boardId]);
  const toolchain = useToolchain(board.fqbn);
  const serial = useSerial();
  const highlightBlock = useCallback((id: string | null) => blocks.current?.highlight(id), []);
  /** The simulated circuit, mirrored from the real board in live mode (9e). */
  const twinRef = useRef<CircuitSimulator | null>(null);
  const live = useLive({ log: toolchain.appendLog, onBlock: highlightBlock, mirror: () => twinRef.current });
  // Typed C++ on an ATmega328P board runs in the simulator too (7h): compiled, then emulated.
  const typedSim = codeMode && project.language !== 'micropython' && runsOnAvrSim(board.fqbn);
  const firmwareRef = useRef<() => Promise<Uint16Array | { error: string }>>(async () => ({ error: 'Not ready.' }));
  const typedOption = useMemo(() => (typedSim ? { firmware: () => firmwareRef.current() } : undefined), [typedSim]);
  // Blocks on these boards can fall back to the compiled program in the simulator (7g).
  const compiledOption = useMemo(() => (!codeMode && runsOnAvrSim(board.fqbn) ? { firmware: () => firmwareRef.current() } : undefined), [codeMode, board.fqbn]);
  const simulation = useSimulation({
    cannotRun: codeMode && !typedSim ? `Typed ${project.language === 'micropython' ? 'MicroPython' : 'code'} for ${board.name} cannot run in the simulator. Build the circuit here, then upload the program to a real board; or choose an Uno-type board and Arduino C++ to run it on the bench.` : undefined,
    typed: typedOption,
    compiled: compiledOption,
    workspace,
    board,
    layout: project.circuit,
    log: toolchain.appendLog,
    onBlock: highlightBlock,
    blocked: live.phase !== 'idle' ? 'Stop live mode first.' : undefined,
  });

  useEffect(() => {
    twinRef.current = simulation.sim;
  }, [simulation.sim]);

  // MicroPython only where the board supports it; anything else falls back to Arduino C++.
  // The project's language if the board has it, else the board's own (the Pico is MicroPython only).
  const language = board.languages.includes(project.language === 'micropython' ? 'micropython' : 'arduino') ? (project.language === 'micropython' ? 'micropython' : 'arduino') : board.languages[0]!;
  // The project's machine-learning models: for the blocks' dropdowns, the block runner and the code.
  const dataModels = project.dataModels;
  useLayoutEffect(() => {
    mlContext.models = dataModels ?? [];
  }, [dataModels]);
  // Tariro Vision can run the project's camera model on its picture (and models opened from files).
  const imageModel = project.ai;
  useEffect(() => {
    if (imageModel) vision.addModel({ name: 'This project’s camera model', model: imageModel });
  }, [imageModel]);
  const program: GeneratedProgram = useMemo(
    () => (language === 'micropython' ? generateMicroPython : generateArduino)(workspace, board, registry, { serialBaud: project.serial.baud, ...(dataModels ? { dataModels } : {}) }),
    [language, workspace, board, project.serial.baud, dataModels],
  );

  /** What the bench builds the circuit from: the blocks (and the Stage's), or the typed code. */
  const benchSource = useMemo<BenchSource>(
    () => ({
      workspace,
      stage: project.stage,
      dataModels,
      ...(codeMode ? { code: { text: project.code ?? '', language: project.language === 'micropython' ? ('micropython' as const) : ('arduino' as const) } } : {}),
    }),
    [workspace, project.stage, dataModels, codeMode, project.code, project.language],
  );

  const chooseStart = (card: StartCard) => {
    setShowStart(false);
    setHomeOpen(false);
    // The PCB Designer opens over whatever environment was in use.
    if (card === 'pcb') return setShowPcb(true);
    // Stage is Blocks, straight into Stage mode.
    const choice: StartChoice = card === 'stage' ? 'blocks' : card;
    setEnv(choice);
    if (card === 'stage') {
      if (codeMode) proj.actions.newProject();
      return setMode('stage');
    }
    if (choice === 'python') return setMode('python');
    if (choice === 'drone') return setMode('drone');
    setMode('upload');
    setBench(false);
    // Blocks on a project written as code: a fresh project with blocks (the code project stays as it was saved).
    if (choice === 'blocks' && codeMode) proj.actions.newProject();
    if (choice === 'cpp' && !codeMode)
      // A fresh project in Arduino C++ (on a board that has it), starting from the code an empty program makes.
      proj.actions.newCodeProject((fresh) => {
        const b = getBoard(fresh.board).languages.includes('arduino') ? getBoard(fresh.board) : getBoard(DEFAULT_BOARD_ID);
        const g = generateArduino(fresh.workspace ?? {}, b, registry, { serialBaud: fresh.serial.baud });
        return { board: b.id, code: g.code.replace(/^ \* Edit the blocks:.*$/m, ' * Write your program here.'), extensions: g.extensions };
      });
  };
  // Shown when the app opens; not once a project has been opened (a .tsp file opened with the app, a recent one, or
  // work recovered after a crash). Work to recover is offered first: the start screen waits until that is answered.
  const startVisible = showStart && project.id === startProjectId && !proj.path && proj.recoveryChecked && proj.recoverable.length === 0 && !proj.confirm;
  // The phone's Back button: close what is on top, then step back to the previous screen; on the
  // start page, Back leaves the app (platform/back.ts and the Android MainActivity).
  const backStep = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    backStep.current = () => {
      if (moreOpen) return setMoreOpen(false), true;
      if (agentOpen) return setAgentOpen(false), true;
      if (phonePane === 'side') return setPhonePane('main'), true;
      if (bench && centre === 'bench') return setBench(false), true;
      if (!startVisible && !homeOpen) return setHomeOpen(true), true;
      return false;
    };
  });
  useEffect(() => installBackHandler(() => backStep.current()), []);
  // A loaded project may use blocks from an extension it did not list; keep those in the toolbox too.
  const activeExtensions = useMemo(
    () => [...new Set([...project.extensions, ...program.extensions])].sort(),
    [project.extensions, program.extensions],
  );
  /** What gets compiled: the learner's own text in code mode, the generated sketch otherwise. */
  const code = codeMode ? (project.code ?? '') : program.code;
  const libraries = useMemo(
    () => (codeMode ? registry.librariesForExtensions(project.extensions, board) : program.libraries),
    [codeMode, project.extensions, board, program.libraries],
  );
  useEffect(() => {
    firmwareRef.current = async () => {
      const r = await toolchain.compile(code, project.id, libraries);
      setBuilt({ code, diagnostics: r.diagnostics });
      if (!r.ok) return { error: r.diagnostics.some((d) => d.severity === 'error') ? 'The program does not compile. See Problems.' : r.message };
      const hex = await window.studio.toolchain.firmware(project.id);
      if (!hex) return { error: 'The compiled program was not found. Try Verify, then Run again.' };
      try {
        return parseHex(hex);
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    };
  });
  const diagnostics = useMemo(() => (built && built.code === code ? built.diagnostics : []), [built, code]);
  // Teaching live: the project and what is open go to the class as they change.
  useEffect(() => {
    if (liveRole === 'teach') lesson.publish(project, { env, mode, bench });
  }, [liveRole, project, env, mode, bench]);

  /** After a refused live start: what still stops this program from running live. */
  const liveRefusals = useMemo(() => (live.refused && !codeMode ? checkLive(workspace, board, registry) : []), [live.refused, codeMode, workspace, board]);

  // Lessons and achievements (9a–9b) notice what happens: a run in the simulator, an LED lit, live mode, a model trained.
  useEffect(() => {
    if (simulation.running) learning.record('simulated');
  }, [simulation.running]);
  useEffect(() => {
    if (!simulation.running) return;
    const lit = simulation.sim.circuit.parts.some((p) => p.kind === 'led' && (simulation.state.parts[p.id]?.level ?? 0) > 0.3);
    if (!lit) return;
    learning.record('ledLit');
    if (simulation.source === 'bench') learning.record('benchLit');
  }, [simulation.running, simulation.state, simulation.sim, simulation.source]);
  useEffect(() => {
    if (live.phase === 'running') learning.record('live');
  }, [live.phase]);
  useEffect(() => {
    if (project.ai?.trained || project.gesture?.trained || project.sound?.trained) learning.record('trained');
  }, [project.ai?.trained, project.gesture?.trained, project.sound?.trained]);
  // The wiring guide for the workbench circuit (7i).
  const guide = useMemo(() => (project.circuit?.parts.length ? wiringGuide(project.circuit, board) : undefined), [project.circuit, board]);
  const lessonState = useMemo(
    () => ({
      board,
      workspace,
      pins: program.pins ?? [],
      layout: project.circuit,
      wiring: simulation.problems.filter((p) => p.check).map((p) => ({ message: p.message, severity: p.severity, ...(p.partId ? { partId: p.partId } : {}), ...(p.blockId ? { blockId: p.blockId } : {}) })),
    }),
    [board, workspace, program.pins, project.circuit, simulation.problems],
  );

  const problems: Problem[] = useMemo(
    () => [
      ...diagnostics.map((d) => {
        const blockId = codeMode ? undefined : blockForLine(program.sourceMap, d.line);
        return { severity: d.severity, source: 'compiler' as const, message: d.message, line: d.line, ...(blockId ? { blockId } : {}) };
      }),
      ...(codeMode ? [] : program.warnings).map((w) => ({ severity: 'warning' as const, source: 'blocks' as const, message: w.message, ...(w.blockId ? { blockId: w.blockId } : {}) })),
      ...[...liveRefusals, ...live.problems].map((w) => ({ severity: 'error' as const, source: 'live' as const, message: w.message, ...(w.blockId ? { blockId: w.blockId } : {}) })),
      // The circuit check (8a): the program against the workbench wiring.
      ...(codeMode ? [] : simulation.problems.filter((p) => p.check)).map((p) => ({ severity: p.severity, source: 'circuit' as const, message: p.message, ...(p.blockId ? { blockId: p.blockId } : {}) })),
    ],
    [diagnostics, program, codeMode, live.problems, liveRefusals, simulation.problems],
  );

  // Show every problem on its block too.
  useEffect(() => {
    blocks.current?.showWarnings(
      problems.filter((p) => p.blockId).map((p) => ({ blockId: p.blockId!, message: p.source === 'compiler' ? `Compiler: ${p.message}` : p.message })),
    );
  }, [problems]);

  useEffect(() => {
    document.title = `${project.name}${proj.dirty ? ' ●' : ''} — Tariro Studio`;
  }, [project.name, proj.dirty]);

  useEffect(() => {
    window.studio.app.info().then(setInfo, () => setInfo(null));
  }, []);

  // The board is used only after Connect; a remembered port counts once that board is plugged in.
  const port = serial.ports.some((p) => p.path === chosenPort) ? chosenPort : '';

  const python = usePython({ port });
  const stageOrDefault = useMemo(() => project.stage ?? defaultStage(), [project.stage]);
  const pythonBusy = python.phase !== 'idle';

  // Live-mode problems describe the blocks as they were; any edit makes them stale.
  const { clearProblems: clearLiveProblems, stop: stopLive } = live;
  useEffect(() => clearLiveProblems(), [workspace, boardId, clearLiveProblems]);
  // Opening another project ends a live run.
  useEffect(() => stopLive, [proj.key, stopLive]);
  const liveAvailable = !codeMode && language === 'arduino' && board.family === 'avr';
  // Opening another project ends a simulation run, like a live run.
  const { stop: stopSim } = simulation;
  useEffect(() => stopSim, [proj.key, stopSim]);
  // ───────── safety (Phase 5a): heartbeat, settings, emergency stop ─────────
  /** True while a program drives the board over the live link (live mode, Stage mode, Python). */
  const [boardLinked, setBoardLinked] = useState(false);
  const [estop, setEstop] = useState(false);
  const [motorLimit, setMotorLimit] = useStoredNumber('tariro.safety.motorLimit', 100);
  useEffect(() => {
    // Twice a second: "the app is alive". If it stops (the app froze), the board is switched off.
    const t = setInterval(() => void window.studio.live.heartbeat(), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    void window.studio.live.setSafety({ boardId: board.id, motorSpeedLimit: Math.min(Math.max(Math.round(motorLimit), 10), 100) });
  }, [board.id, motorLimit]);
  const { appendLog } = toolchain;
  useEffect(
    () =>
      window.studio.live.onState((s) => {
        setBoardLinked(s.connected);
        if (s.estop !== undefined) setEstop(s.estop);
      }),
    [],
  );
  useEffect(
    () =>
      window.studio.live.onSafety((e) => {
        appendLog(e.message, e.kind === 'limited' ? 'info' : 'stderr');
      }),
    [appendLog],
  );
  const emergencyStop = useCallback(() => {
    void window.studio.live.emergencyStop();
    python.stop();
  }, [python]);
  // Esc is the emergency stop whenever a program is driving the board.
  useEffect(() => {
    if (!boardLinked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') emergencyStop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boardLinked, emergencyStop]);

  const startLive = () => {
    if (pythonBusy) {
      // One program at a time uses the board link.
      setTab('output');
      toolchain.appendLog('Stop the Python program first: it is using the board.', 'stderr');
      return;
    }
    simulation.stop(); // one program at a time drives the block highlight
    setTab('output');
    void live.start(workspace, board, port).then((hasProblems) => hasProblems && setTab('problems'));
  };

  const focusProblem = useCallback((p: Problem) => {
    if (p.blockId) blocks.current?.focusBlock(p.blockId);
    setRevealLine(p.line ?? null);
  }, []);

  /** On a computer in the phone layout, the bar's Upload does what the toolbar's does, when it can. */
  const phoneCanUpload = !!port && (language === 'micropython' || toolchain.status?.ready === true) && toolchain.busy === false && live.phase === 'idle' && !pythonBusy;
  const build = async (kind: 'verify' | 'upload') => {
    setTab('output');
    const r =
      language === 'micropython'
        ? await toolchain.uploadMicroPython(code, port)
        : kind === 'verify'
          ? await toolchain.compile(code, project.id, libraries)
          : await toolchain.upload(code, project.id, port, libraries);
    setBuilt({ code, diagnostics: r.diagnostics });
    // Lessons and achievements (9a–9b).
    if (r.ok) learning.record(kind === 'verify' && language !== 'micropython' ? 'verified' : 'uploaded');
    if (r.diagnostics.some((d) => d.severity === 'error')) setTab('problems');
  };

  // Keyboard shortcuts (File shortcuts live in the File menu): Verify, Upload, toolbox, panel.
  const shortcuts = useRef<Record<string, () => void>>({});
  useLayoutEffect(() => {
    const idle = toolchain.busy === false && live.phase === 'idle';
    shortcuts.current = {
      r: () => idle && language === 'arduino' && toolchain.status?.ready && void build('verify'),
      u: () => idle && port && (language === 'micropython' || toolchain.status?.ready) && void build('upload'),
      f: () => blocks.current?.focusSearch(),
      j: () => setDockCollapsed((c) => !c),
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const act = shortcuts.current[e.key.toLowerCase()];
      if (!act) return;
      e.preventDefault();
      act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const showProblems = () => {
    setTab('problems');
    setDockCollapsed(false);
  };
  const errorCount = problems.filter((p) => p.severity === 'error').length;
  const isMac = info?.platform === 'darwin';
  // The workbench gets the room: the code column narrows while it is open.
  const codeWidth = Math.max(300, Math.min(rightW, win.w - 420, centre === 'bench' ? (codeMode ? 400 : 340) : Infinity));
  const panelHeight = Math.max(120, Math.min(dockH, win.h - 320));

  return (
    <div className="shell">
      <header className="titlebar" style={isMac ? { paddingLeft: 84 } : undefined}>
        <span className="brand" data-testid="brand">
          <img src={logo} alt="Tariro Studio" draggable={false} />
        </span>
        <label className="project-name" data-tip={proj.path ?? 'Not saved yet. Click to rename the project.'}>
          <input value={project.name} onChange={(e) => proj.setName(e.target.value)} aria-label="Project name" maxLength={120} spellCheck={false} size={Math.min(Math.max(project.name.length, 8), 40)} data-testid="project-name" />
          <Pencil className="icon sm" aria-hidden="true" />
          {proj.dirty && <span className="dirty" role="img" aria-label="Unsaved changes" data-tip="Unsaved changes" data-testid="dirty" />}
        </label>
        <div className="title-actions">
          <button type="button" className="title-btn phone-only" onClick={() => setHomeOpen(true)} aria-label="Home" data-testid="phone-home">
            <Home className="icon" />
          </button>
          <button type="button" className={`title-btn phone-only${moreOpen ? ' on' : ''}`} onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} aria-label="More: file, board, connect and modes" data-testid="phone-more">
            <Menu className="icon" />
          </button>
          <OnlineButton onOpen={() => setOnlineOpen(true)} onAgent={() => setAgentOpen((o) => !o)} agentOpen={agentOpen} />
          <button type="button" className="title-btn" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'} data-tip={theme === 'dark' ? 'Light theme' : 'Dark theme'} data-testid="theme-toggle">
            {theme === 'dark' ? <Sun className="icon" /> : <Moon className="icon" />}
          </button>
          {!isMac && (
            <>
              <button type="button" className="title-btn" onClick={() => void window.studio.window.minimize()} aria-label="Minimise" data-testid="win-minimize">
                <Minus className="icon" />
              </button>
              <button type="button" className="title-btn" onClick={() => void window.studio.window.toggleMaximize().then(setMaximized)} aria-label={maximized ? 'Restore' : 'Maximise'} data-testid="win-maximize">
                {maximized ? <Copy className="icon sm" /> : <Square className="icon sm" />}
              </button>
              <button type="button" className="title-btn close" onClick={() => void window.studio.window.close()} aria-label="Close" data-testid="win-close">
                <X className="icon" />
              </button>
            </>
          )}
        </div>
      </header>
      {moreOpen && <div className="sheet-backdrop" onClick={() => setMoreOpen(false)} aria-hidden="true" />}
      <div
        className={`toolbar${moreOpen ? ' open' : ''}`}
        role="toolbar"
        aria-label="Project"
        // On a phone this is the menu sheet: opening a tool from it puts it away.
        onClick={(e) => (e.target as HTMLElement).closest('.bench-toggle') && setMoreOpen(false)}
      >
        <button type="button" className="btn tb-btn home-btn" onClick={() => setHomeOpen(true)} data-tip="Home: choose Blocks, C++, Python or Drones" aria-label="Home" data-testid="home-button">
          <Home className="icon" aria-hidden="true" />
        </button>
        <FileMenu
          recent={proj.recent}
          onNew={proj.actions.newProject}
          onOpen={proj.actions.open}
          onOpenRecent={proj.actions.openPath}
          onExample={(ex) => {
            proj.actions.openExample(ex, () => {
              setEnv('blocks'); // examples are block projects
              // On the workbench, where its circuit is; the ones that use the Stage open there (their circuit is on the bench too).
              setBench(!ex.opensIn);
              setMode(ex.opensIn ?? 'upload');
            });
          }}
          onSave={proj.actions.save}
          onSaveAs={proj.actions.saveAs}
          onExport={() => void proj.actions.exportSketch(code, language === 'micropython' ? 'py' : 'ino')}
          onHistory={() => setHistoryOpen(true)}
          onManage={window.studio.project.stored ? () => setProjectsOpen(true) : undefined}
        />
        <span className="tb-sep" />
        <BoardButton boards={BOARDS} board={board} onChoose={setBoardId} disabled={toolchain.busy !== false || live.phase !== 'idle'} />
        <ConnectButton
          ports={serial.ports}
          port={port}
          onConnect={connectPort}
          onDisconnect={() => connectPort('')}
          disabled={toolchain.busy !== false || live.phase !== 'idle' || pythonBusy}
          motorLimit={motorLimit}
          onMotorLimit={setMotorLimit}
        />
        {!codeMode && mode !== 'python' && (
          <label className="picker narrow" data-tip={`Experience level: ${LEVEL_INFO[level].description}`}>
            <GraduationCap className="icon" aria-hidden="true" />
            <span className="sr-only">Experience level</span>
            <select value={level} onChange={(e) => setLevel(e.target.value as ExperienceLevel)} data-testid="level-select">
              {EXPERIENCE_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_INFO[l].name}
                </option>
              ))}
            </select>
            <ChevronDown className="icon sm chev" aria-hidden="true" />
          </label>
        )}
        {board.languages.length > 1 && mode === 'upload' && (
          <label className="picker narrow" data-tip={codeMode ? 'The language is fixed once a project is edited as code' : 'Language the blocks are turned into'}>
            <Languages className="icon" aria-hidden="true" />
            <span className="sr-only">Language</span>
            <select
              value={language}
              onChange={(e) => proj.setLanguage(e.target.value === 'micropython' ? 'micropython' : 'arduino')}
              data-testid="language-select"
              disabled={toolchain.busy !== false || codeMode}
            >
              <option value="arduino">Arduino C++</option>
              <option value="micropython">MicroPython</option>
            </select>
            <ChevronDown className="icon sm chev" aria-hidden="true" />
          </label>
        )}
        {mode === 'upload' && (
          <button type="button" className={`btn plain bench-toggle${bench ? ' on' : ''}`} aria-pressed={bench} onClick={() => setBench((v) => !v)} data-tip="Build and test the circuit on a 3D breadboard" data-testid="bench-toggle">
            <Box className="icon" aria-hidden="true" />
            Workbench
          </button>
        )}
        <button type="button" className={`btn plain bench-toggle${showVision ? ' on' : ''}`} aria-pressed={showVision} onClick={() => setShowVision(true)} data-tip="Tariro Vision: computer vision with OpenCV on a camera or a phone" data-testid="vision-toggle">
          <ScanEye className="icon" aria-hidden="true" />
          Vision
        </button>
        <button type="button" className={`btn plain bench-toggle${showPcb ? ' on' : ''}`} aria-pressed={showPcb} onClick={() => setShowPcb(true)} data-tip="PCB Designer: schematics, board layout, 3D and manufacturing files" data-testid="pcb-toggle">
          <img className="icon app-icon" src={pcbIcon} alt="" aria-hidden="true" />
          PCB
        </button>
        {mode === 'upload' && !codeMode && (
          <button type="button" className={`btn plain bench-toggle${showMl ? ' on' : ''}`} aria-pressed={showMl} onClick={() => setShowMl(true)} data-tip="Machine learning: teach a model from your sensors' readings" data-testid="ml-toggle">
            <Brain className="icon" aria-hidden="true" />
            ML
          </button>
        )}
        {mode === 'upload' && !codeMode && (
          <button type="button" className={`btn plain bench-toggle${learn.shown ? ' on' : ''}`} aria-pressed={learn.shown} onClick={() => learning.show(!learn.shown)} data-tip="Lessons, achievements and your report" data-testid="learn-toggle">
            <GraduationCap className="icon" aria-hidden="true" />
            Learn
          </button>
        )}
        <BuildBar
          board={board}
          language={language}
          ports={serial.ports}
          port={port}
          onSwitchBoard={setBoardId}
          status={toolchain.status}
          busy={toolchain.busy}
          progress={toolchain.progress}
          result={toolchain.result}
          canBuild
          portOnly={mode !== 'upload'}
          onVerify={() => void build('verify')}
          onUpload={() => void build('upload')}
          phoneUpload={
            // One Upload on a screen: on a phone it is the one in the bar along the bottom.
            phoneLayout && phoneTabs
              ? 'hidden'
              : mobilePlatform
                ? { onClick: () => setSendOpen(true), tip: `Upload the program to ${board.name} over a USB-OTG cable or Bluetooth` }
                : undefined
          }
          onCancel={() => void toolchain.cancel()}
          onInstallPlatform={() => {
            setTab('output');
            void toolchain.installPlatform();
          }}
          {...(liveAvailable ? { live: { phase: live.phase, status: live.status, onStart: startLive, onStop: live.stop } } : {})}
        />
        {boardLinked && (
          <button type="button" className="btn estop" onClick={emergencyStop} data-tip="Emergency stop: switch every pin off now and keep the board off until Reset" data-keys="Esc" aria-label="Emergency stop" data-testid="estop">
            <Octagon className="icon" aria-hidden="true" />
            E-STOP
          </button>
        )}
        <span className="tb-sep" />
        {ENV_MODES[env].length > 1 ? (
        <div className="segmented mode-switch" role="tablist" aria-label="Coding mode">
          <span className="mode-label">Mode</span>
          <button type="button" role="tab" aria-selected={mode === 'stage'} className={mode === 'stage' ? 'on stage' : ''} onClick={() => setMode('stage')} data-tip="Stage: sprites, sounds and the board together, run from this computer" data-testid="mode-stage">
            <Palette className="icon" aria-hidden="true" />
            Stage
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'upload'}
            className={mode === 'upload' ? 'on' : ''}
            onClick={() => {
              setMode('upload');
              setBench(false);
            }}
            data-tip={codeMode ? 'Upload: edit the code for the board' : 'Upload: program the board with blocks and put the program on it'}
            data-testid="mode-upload"
          >
            <Upload className="icon" aria-hidden="true" />
            Upload
          </button>
        </div>
        ) : (
          <span className="env-badge" data-testid="env-badge" data-env={env}>
            {env === 'cpp' ? <Code className="icon" aria-hidden="true" /> : env === 'python' ? <FileCode2 className="icon" aria-hidden="true" /> : <Drone className="icon" aria-hidden="true" />}
            {env === 'cpp' ? 'C++' : env === 'python' ? 'Python' : 'Drones'}
          </span>
        )}
      </div>
      {estop && (
        <div className="estop-banner" role="alert" data-testid="estop-banner">
          <Octagon className="icon" aria-hidden="true" />
          <span>Emergency stop: the board is switched off and will not move until you reset.</span>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              void window.studio.live.resetEmergencyStop();
              setEstop(false);
            }}
            data-testid="estop-reset"
          >
            Reset
          </button>
        </div>
      )}
      <main className={`editor${codeMode && centre !== 'bench' ? ' code-mode' : ''}${fullWidth ? ' python-mode' : ''}`} data-pane={fullWidth ? 'main' : codeMode && centre !== 'bench' ? 'side' : phonePane} style={{ '--right-w': `${codeWidth}px` } as CSSProperties}>
        {centre === 'creative' && (
          <Suspense fallback={<div className="bench-loading">Loading Creative Studio…</div>}>
            <CreativeStudio
              key={proj.key}
              stage={stageOrDefault}
              onChange={proj.setStage}
              theme={theme}
              board={board}
              extensions={activeExtensions}
              level={level}
              port={port}
              onAddExtension={() => setShowExtensions(true)}
              ai={project.ai}
              onOpenAi={() => setShowAi(true)}
              onOpenVision={() => setShowVision(true)}
              gesture={project.gesture}
              sound={project.sound}
              onOpenTrainer={setTrainer}
              blocked={live.phase !== 'idle' ? 'Stop live mode first: the stage uses the same board link.' : pythonBusy ? 'Stop the Python program first: it is using the board.' : undefined}
            />
          </Suspense>
        )}
        {centre === 'drone' && (
          <Suspense fallback={<div className="bench-loading">Loading Drone Studio…</div>}>
            <DroneStudio key={proj.key} drone={project.drone} onChange={proj.setDrone} theme={theme} level={level} board={board} />
          </Suspense>
        )}
        {centre === 'python' && (
          <Suspense fallback={<div className="bench-loading">Loading Python…</div>}>
            <PythonWorkspace
              key={proj.key}
              code={project.python ?? PYTHON_STARTER}
              onChange={proj.setPython}
              theme={theme}
              python={python}
              blocked={live.phase !== 'idle' ? 'Stop live mode first: Python uses the same board link.' : undefined}
            />
          </Suspense>
        )}
        {centre === 'bench' && (
          <Suspense fallback={<div className="bench-loading">Loading the workbench…</div>}>
            <Workbench
              board={board}
              boards={BOARDS}
              onBoard={setBoardId}
              source={benchSource}
              projectKey={proj.key}
              theme={theme}
              layout={project.circuit}
              onChange={proj.setCircuit}
              simulation={simulation}
              blocked={live.phase !== 'idle' ? 'Stop live mode first.' : undefined}
              insert={benchInsert}
              onInserted={() => setBenchInsert(null)}
            />
          </Suspense>
        )}
        {!codeMode && (
          <BlockWorkspace
            hidden={centre !== 'blocks'}
            onAddExtension={() => setShowExtensions(true)}
            key={proj.key}
            ref={blocks}
            board={board}
            extensions={activeExtensions}
            level={level}
            initial={workspace}
            theme={theme}
            onChange={proj.setWorkspace}
            onSelect={(id) => {
              setSelected(id);
              setRevealLine(null);
            }}
          />
        )}
        {(!codeMode || centre === 'bench') && !fullWidth && <Splitter direction="col" size={codeWidth} min={320} max={win.w - 420} onResize={setRightW} label="Resize the code panel" />}
        <div className={`code-column ${dockCollapsed ? 'dock-collapsed' : ''}`} hidden={fullWidth} style={{ '--dock-h': `${panelHeight}px` } as CSSProperties}>
          <CodePane
            key={codeMode ? `code-${proj.key}` : 'blocks'}
            program={program}
            boardName={board.name}
            language={language}
            theme={theme}
            highlightBlockId={codeMode ? null : selected}
            revealLine={revealLine}
            diagnostics={diagnostics}
            {...(codeMode ? { editable: { code, onChange: proj.setCode }, ...(typedSim ? { views: { view: rightView, onView: setRightView } } : {}) } : { onEditAsCode: () => setAskConvert(true), views: { view: rightView, onView: setRightView } })}
          />
          {(!codeMode || typedSim) && (
            <SimulatorPane
              simulation={simulation}
              board={board}
              view={rightView}
              onView={setRightView}
              codeLabel={`${language === 'micropython' ? 'MicroPython' : 'Arduino C++'} · ${board.name}`}
              blocked={live.phase !== 'idle' ? 'Stop live mode first.' : undefined}
              mirroring={live.phase === 'running'}
              guide={guide}
              projectName={project.name}
              onOpenBench={() => {
                // An empty bench: build the circuit the program needs on it first, wired as it says,
                // so the learner starts from the real thing (and can pull any wire out).
                const now = project.circuit;
                if (!now || (now.parts.length === 0 && !now.fixtures?.length)) {
                  const { layout } = buildFromProgram(benchSource, board);
                  if (layout.parts.length || layout.fixtures?.length) proj.setCircuit(layout);
                }
                setMode('upload');
                setBench(true);
              }}
            />
          )}
          <Splitter direction="row" size={panelHeight} min={120} max={win.h - 320} onResize={setDockH} label="Resize the bottom panel" />
          <Dock
            tab={tab}
            onTab={setTab}
            problems={problems}
            onProblemClick={focusProblem}
            log={toolchain.log}
            onClearLog={toolchain.clearLog}
            activity={
              toolchain.busy !== false
                ? { state: 'busy', label: toolchain.busy === 'install' ? 'Installing…' : toolchain.progress.phase === 'uploading' ? 'Uploading…' : 'Compiling…' }
                : live.phase !== 'idle'
                  ? { state: 'busy', label: live.phase === 'running' ? 'Running live' : 'Connecting…' }
                  : (toolchain.result && !toolchain.result.ok) || (live.status && !live.status.ok)
                    ? { state: 'failed', label: 'Failed' }
                    : { state: 'ready', label: 'Ready' }
            }
            collapsed={dockCollapsed}
            onToggleCollapsed={() => setDockCollapsed((c) => !c)}
            debugger={<DebugPanel board={board} onFocusBlock={(id) => blocks.current?.focusBlock(id)} onDiagnose={() => setDiagnosing(true)} />}
            onDiagnose={() => setDiagnosing(true)}
            serial={
              <SerialMonitor
                port={port}
                state={serial.state}
                text={serial.text}
                defaultBaud={project.serial.baud}
                onOpen={(p, b) => void serial.open(p, b)}
                onClose={() => void serial.close()}
                onSend={(d) => void serial.write(d)}
                onClear={serial.clear}
              />
            }
            plotter={<Plotter text={serial.text} onClear={serial.clear} />}
          />
        </div>
      </main>
      {/* Phones only (hidden by CSS on wider screens): switch between the main view and the code. */}
      <nav className="phone-tabs" aria-label="Panels" hidden={!phoneTabs}>
        <button type="button" className={phonePane === 'main' ? 'on' : ''} aria-pressed={phonePane === 'main'} onClick={() => setPhonePane('main')} data-testid="phone-main">
          {centre === 'bench' ? <Box className="icon" aria-hidden="true" /> : centre === 'creative' ? <Palette className="icon" aria-hidden="true" /> : centre === 'drone' ? <Drone className="icon" aria-hidden="true" /> : <Blocks className="icon" aria-hidden="true" />}
          <span className="phone-tab-label">{centre === 'bench' ? 'Workbench' : centre === 'creative' ? 'Stage' : centre === 'drone' ? 'Drone' : codeMode ? 'Program' : 'Blocks'}</span>
        </button>
        <button type="button" className={phonePane === 'side' ? 'on' : ''} aria-pressed={phonePane === 'side'} onClick={() => setPhonePane('side')} data-testid="phone-side">
          <Code className="icon" aria-hidden="true" />
          <span className="phone-tab-label">{codeMode ? 'Output' : 'Code'}</span>
        </button>
        {/* Upload: from the Android app over a USB-OTG cable or Bluetooth; in Tariro Studio on a computer, with its toolchain. */}
        <button
          type="button"
          className="phone-send"
          onClick={() => (mobilePlatform ? setSendOpen(true) : void build('upload'))}
          disabled={!mobilePlatform && !phoneCanUpload}
          aria-label={`Upload the program to ${board.name}`}
          data-tip={mobilePlatform || phoneCanUpload ? `Upload the program to ${board.name}` : port ? (toolchain.status?.problem ?? 'Checking the Arduino toolchain…') : 'Connect a board and choose its port (More → Connect)'}
          data-testid="phone-upload"
        >
          <Upload className="icon" aria-hidden="true" />
          {toolchain.busy === 'upload' ? 'Uploading…' : 'Upload'}
        </button>
        {/* The one action, under the thumb: run the program on the simulator. */}
        <button
          type="button"
          className={`phone-run${simulation.running ? ' running' : ''}`}
          onClick={() => (simulation.running ? simulation.stop() : void simulation.start())}
          disabled={!simulation.running && !simulation.canRun}
          aria-label={simulation.running ? 'Stop the program' : 'Run the program on the simulator'}
          data-testid="phone-run"
        >
          {simulation.running ? <Square className="icon" aria-hidden="true" /> : <Play className="icon" aria-hidden="true" />}
          {simulation.running ? 'Stop' : 'Run'}
        </button>
      </nav>
      {/* Phones: upload the program to a board over a USB-OTG cable or Bluetooth. (Loaded with the app: as
          a separate chunk it changed how the shared code was bundled and the Stage's AI window froze.) */}
      {sendOpen && <SendToBoard board={board} workspace={workspace} micropython={language === 'micropython' ? code : null} typedCpp={codeMode && language !== 'micropython'} onClose={() => setSendOpen(false)} />}
      <footer className="statusbar">
        <span className={`status-item ${port ? 'connected' : ''}`} data-tip={port ? 'A board is plugged in on the selected port' : 'Plug the board in with a USB cable'} data-testid="status-connection">
          <i className="dot" aria-hidden="true" />
          <span>{port ? `Board: ${board.name}` : 'No board connected'}</span>
        </span>
        {port && (
          <span className="status-item" data-tip="The USB port in use">
            <Usb className="icon" aria-hidden="true" />
            <span>Port: {port}</span>
          </span>
        )}
        {cam.on && (
          <span className="status-item camera-on" data-tip="The camera is on. Pictures stay on this computer." data-testid="camera-indicator">
            <Camera className="icon" aria-hidden="true" />
            <span>Camera on</span>
          </span>
        )}
        {mic.on && (
          <span className="status-item camera-on" data-tip="The microphone is on. Sound stays on this computer." data-testid="microphone-indicator">
            <Mic className="icon" aria-hidden="true" />
            <span>Microphone on</span>
          </span>
        )}
        {live.phase === 'running' && (
          <span className="status-item live">
            <Zap className="icon" aria-hidden="true" />
            <span>LIVE</span>
          </span>
        )}
        {board.notes?.map((note) => (
          <span key={note} className="status-item warn board-note" data-tip={note}>
            <TriangleAlert className="icon" aria-hidden="true" />
            <span>pins unconfirmed</span>
          </span>
        ))}
        <span className="grow" />
        <button type="button" className="status-item" onClick={showProblems} data-tip="Show the problems" data-testid="status-problems">
          <CircleX className="icon" aria-hidden="true" />
          <span>{errorCount}</span>
          <TriangleAlert className="icon" aria-hidden="true" />
          <span>{problems.length - errorCount}</span>
        </button>
        <span className="status-item">
          <Code className="icon" aria-hidden="true" />
          <span>
            {language === 'micropython' ? 'MicroPython' : 'Arduino C++'} · {codeMode ? 'code' : 'blocks'}
          </span>
        </span>
        {info && (
          <span className="status-item version" data-testid="app-version" data-tip={`Electron ${info.versions.electron}`}>
            v{info.version}
          </span>
        )}
      </footer>
      {showAi && (
        <Suspense fallback={null}>
          <ClassifierPanel model={project.ai} onChange={proj.setAi} onClose={() => setShowAi(false)} />
        </Suspense>
      )}
      {showMl && (
        <Suspense fallback={null}>
          <DataModelPanel
            models={project.dataModels ?? []}
            onChange={proj.setDataModels}
            board={board}
            simulator={simulation.sim}
            port={port || null}
            boardBusy={live.phase !== 'idle' ? 'Stop live mode first: it is using the board.' : pythonBusy ? 'Stop the Python program first: it is using the board.' : undefined}
            others={{ image: project.ai, sound: project.sound, gesture: project.gesture }}
            onImportOther={(kind, m) => (kind === 'image' ? proj.setAi(m) : kind === 'sound' ? proj.setSound(m) : proj.setGesture(m))}
            onOpenRl={() => {
              setShowMl(false);
              setShowRl(true);
            }}
            onClose={() => setShowMl(false)}
          />
        </Suspense>
      )}
      {showVision && (
        <Suspense fallback={null}>
          <TariroVision dataset={project.dataset} onDatasetChange={proj.setDataset} onTrained={proj.setAi} onClose={() => setShowVision(false)} />
        </Suspense>
      )}
      {showPcb && (
        <Suspense fallback={null}>
          <PcbDesigner
            theme={theme}
            onClose={() => setShowPcb(false)}
            onUseOnBench={(part) => {
              setShowPcb(false);
              // The workbench is part of the circuit view (blocks or C++): come back to it from Python, Stage or Drone.
              if (mode === 'python' || mode === 'stage' || mode === 'drone') setMode('upload');
              setBench(true);
              setBenchInsert(part);
            }}
          />
        </Suspense>
      )}
      {showRl && (
        <Suspense fallback={null}>
          <RlPanel models={project.dataModels ?? []} onChange={proj.setDataModels} onClose={() => setShowRl(false)} />
        </Suspense>
      )}
      {trainer === 'playground' && (
        <Suspense fallback={null}>
          <Playground ai={project.ai} gesture={project.gesture} sound={project.sound} onClose={() => setTrainer(null)} />
        </Suspense>
      )}
      {(trainer === 'gesture' || trainer === 'sound') && (
        <Suspense fallback={null}>
          <ClassifierPanel
            key={trainer}
            kind={trainer}
            model={trainer === 'sound' ? project.sound : project.gesture}
            onChange={trainer === 'sound' ? proj.setSound : proj.setGesture}
            onClose={() => {
              setTrainer(null);
              if (trainer === 'sound') microphone.stop();
            }}
          />
        </Suspense>
      )}
      {/* After the panels that offer it (Vision, ML, the AI trainers), so it opens over them. */}
      <PhoneCamera />
      <CameraSettings />
      {mode === 'upload' && !codeMode && <LearnPanel state={lessonState} onReport={() => setReporting(true)} />}
      {reporting && (
        <ReportDialog
          project={{
            name: project.name,
            board: board.name,
            blocks: JSON.stringify(workspace).match(/"type":/g)?.length ?? 0,
            parts: (project.circuit?.parts.length ? simulation.sim.circuit.parts : []).filter((p) => p.kind !== 'h-bridge').map((p) => p.label),
            wires: project.circuit?.wires.length ?? 0,
            problems: [...program.warnings.map((w) => w.message), ...simulation.problems.filter((p) => p.check).map((p) => p.message)],
            code,
            language: language === 'micropython' ? 'MicroPython' : 'Arduino C++',
          }}
          board={board}
          circuit={simulation.sim.circuit.parts}
          onClose={() => setReporting(false)}
          onSaved={(message, ok) => setReportNote({ message, ok })}
        />
      )}
      {(startVisible || homeOpen) && (
        <StartScreen
          onChoose={chooseStart}
          fromHome={homeOpen}
          onContinue={() => {
            // Just opened, on a fresh untouched project: carry on with the project worked on last.
            const last = !homeOpen && project.id === startProjectId && !proj.path && !proj.dirty ? proj.recent[0] : undefined;
            setShowStart(false);
            setHomeOpen(false);
            if (last) proj.actions.openPath(last.path);
          }}
          onOpen={() => {
            setShowStart(false);
            setHomeOpen(false);
            proj.actions.open();
          }}
        />
      )}
      {(onlineOpen || agentOpen) && (
        <Suspense fallback={null}>
          {onlineOpen && <OnlinePanel project={project} onOpen={(p) => {
            setShowStart(false);
            setHomeOpen(false);
            proj.actions.openProject(p);
            setOnlineOpen(false);
          }} onClose={() => setOnlineOpen(false)} onNew={() => {
            setOnlineOpen(false);
            chooseStart('blocks');
            if (!codeMode) proj.actions.newProject();
          }} onLesson={(id) => {
            setOnlineOpen(false);
            // Lessons are done in blocks, in the editor.
            chooseStart('blocks');
            learning.open(id);
          }} />}
          {agentOpen && (
            <AgentPanel
              project={project}
              board={board}
              code={code}
              problems={diagnostics.map((d) => `${d.severity} on line ${d.line}: ${d.message}`)}
              onApply={proj.actions.applyChange}
              onClose={() => setAgentOpen(false)}
            />
          )}
        </Suspense>
      )}
      {liveRole && (
        <Suspense fallback={null}>
          <LiveLayer theme={theme} onCopy={(p) => proj.actions.openProject(p, true)} />
        </Suspense>
      )}
      {projectsOpen && <ProjectsDialog openPath={proj.path} onOpen={(path) => proj.actions.openPath(path)} onClose={() => setProjectsOpen(false)} />}
      {historyOpen && <HistoryDialog projectId={project.id} projectName={project.name} dirty={proj.dirty} onRestore={(at) => void proj.actions.restoreVersion(at)} onClose={() => setHistoryOpen(false)} />}
      {diagnosing && (
        <DiagnoseDialog
          evidence={{
            board,
            workspace,
            pins: program.pins ?? [],
            warnings: program.warnings,
            layout: project.circuit,
            wiring: simulation.problems.filter((p) => p.check).map((p) => ({ message: p.message, severity: p.severity, ...(p.partId ? { partId: p.partId } : {}), ...(p.blockId ? { blockId: p.blockId } : {}) })),
            port,
            lastBuild: toolchain.result ? { ok: toolchain.result.ok, message: toolchain.result.message, diagnostics: toolchain.result.diagnostics.length } : null,
            estop,
            motorLimit,
          }}
          onClose={() => setDiagnosing(false)}
          onFocusBlock={(id) => blocks.current?.focusBlock(id)}
        />
      )}
      {micAsk && (
        <div className="modal-backdrop">
          <div className="modal" role="alertdialog" aria-label="Use the microphone?" data-testid="microphone-consent">
            <h2>
              <Mic className="icon" aria-hidden="true" />
              Use the microphone?
            </h2>
            <p>Tariro Studio would like to use your microphone to teach and run your sound model. Only a fingerprint of the sound is used, it stays on this computer, and nothing is recorded or sent anywhere. You can turn the microphone off at any time.</p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  micAsk(false);
                  setMicAsk(null);
                }}
                data-testid="microphone-deny"
              >
                Not now
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  micAsk(true);
                  setMicAsk(null);
                }}
                data-testid="microphone-allow"
              >
                Use the microphone
              </button>
            </div>
          </div>
        </div>
      )}
      {cameraAsk && (
        <div className="modal-backdrop">
          <div className="modal" role="alertdialog" aria-label="Use the camera?" data-testid="camera-consent">
            <h2>
              <Camera className="icon" aria-hidden="true" />
              Use the camera?
            </h2>
            <p>Tariro Studio would like to use your camera to teach and run your AI model. The pictures stay on this computer and are not sent anywhere. You can turn the camera off at any time.</p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  cameraAsk(false);
                  setCameraAsk(null);
                }}
                data-testid="camera-deny"
              >
                Not now
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  cameraAsk(true);
                  setCameraAsk(null);
                }}
                data-testid="camera-allow"
              >
                Use the camera
              </button>
            </div>
          </div>
        </div>
      )}
      {showExtensions && (
        <ExtensionLibrary
          board={board}
          enabled={project.extensions}
          inUse={codeMode ? [] : program.extensions}
          onChange={proj.setExtensions}
          onClose={() => setShowExtensions(false)}
        />
      )}
      {askConvert && (
        <ChoiceDialog
          title={t('code.convert.title')}
          message={t('code.convert.message')}
          confirmLabel={t('code.convert.confirm')}
          onCancel={() => setAskConvert(false)}
          onConfirm={() => {
            setAskConvert(false);
            setSelected(null);
            // The generated header tells learners to edit the blocks; that no longer applies.
            // Nor would the code alone say what is on a pin it only reads: the header lists it, and "Build from code" reads it.
            const notes = pinNotes(needsFromBlocks(workspace, board, benchSource));
            const head = (line: string) => ['Converted from blocks. This code is now edited by hand.', ...(notes.length ? ['What is on each pin ("Build from code" on the workbench reads this too):', ...notes.map((n) => `  ${n}`)] : [])].map((l) => `${line}${l}`).join('\n');
            proj.convertToCode(
              program.code.replace(/^ \* Edit the blocks:.*$/m, () => head(' * ')).replace(/^# Edit the blocks:.*$/m, () => head('# ')),
              program.extensions,
            );
          }}
        />
      )}
      {live.needsFirmware && (
        <ChoiceDialog
          title={t('live.firmware.title')}
          message={t('live.firmware.message')}
          confirmLabel={t('live.firmware.confirm')}
          onCancel={live.dismissFirmware}
          onConfirm={() => {
            const target = live.needsFirmware!;
            live.dismissFirmware();
            setTab('output');
            void toolchain.installLiveFirmware(target).then((r) => {
              if (r.ok) void live.start(workspace, board, target);
            });
          }}
        />
      )}
      {proj.confirm && <ConfirmDialog confirm={proj.confirm} onCancel={proj.cancelConfirm} />}
      {proj.recoverable.length > 0 && !proj.confirm && (
        <RecoveryDialog items={proj.recoverable} onRecover={(id) => void proj.actions.recover(id)} onDismiss={proj.actions.dismissRecovery} />
      )}
      <TooltipLayer />
      <div className="toasts">
        {proj.error && <Toast kind="error" message={proj.error} onClose={proj.clearError} />}
        {proj.notice && <Toast kind="info" message={proj.notice} onClose={proj.clearNotice} />}
        {reportNote && <Toast kind={reportNote.ok ? 'info' : 'error'} message={reportNote.message} onClose={() => setReportNote(null)} />}
      </div>
    </div>
  );
}

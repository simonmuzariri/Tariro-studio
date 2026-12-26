/**
 * Tariro Studio's own icon set: filled, two-tone, rounded shapes on a 24-unit grid. The main
 * shape uses the text colour; the second tone is the same colour at 35 % (class "d2"), so every
 * icon works on light, dark and coloured grounds. Small interface glyphs (close, chevrons, check)
 * are bold rounded strokes. Drawn for Tariro Studio, except Python, Agent, Stage, UploadMode, Online, Profile, Assistant and Drone (Tabler Icons, MIT) and Pcb (SVG Repo).
 */
import type { ComponentType, ReactNode, SVGProps } from 'react';

export type IconType = ComponentType<SVGProps<SVGSVGElement>>;

function icon(name: string, body: ReactNode, stroke = false): IconType {
  const C = ({ className, ...rest }: SVGProps<SVGSVGElement>) => (
    <svg
      viewBox="0 0 24 24"
      width={16}
      height={16}
      fill={stroke ? 'none' : 'currentColor'}
      stroke={stroke ? 'currentColor' : 'none'}
      strokeWidth={stroke ? 2.6 : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`ti ti-${name}${className ? ` ${className}` : ''}`}
      {...rest}
    >
      {body}
    </svg>
  );
  C.displayName = name;
  return C;
}

const D2 = 'd2'; // second tone

// ───────── glyphs (strokes) ─────────
export const X = icon('x', <path d="M6 6l12 12M18 6L6 18" />, true);
export const Minus = icon('minus', <path d="M5 12h14" />, true);
export const Plus = icon('plus', <path d="M12 5v14M5 12h14" />, true);
export const Check = icon('check', <path d="M5 12.5l4.5 4.5L19 7.5" />, true);
export const ChevronDown = icon('chevron-down', <path d="M6.5 9.5L12 15l5.5-5.5" />, true);
export const Menu = icon('menu', <path d="M4 7h16M4 12h16M4 17h16" />, true);
export const ArrowLeft = icon('arrow-left', <path d="M19 12H5M11 6l-6 6 6 6" />, true);
export const ArrowLeftRight = icon('arrow-left-right', <path d="M8 4L4 8l4 4M4 8h15M16 12l4 4-4 4M20 16H5" />, true);
export const Square = icon('square', <rect x="5" y="5" width="14" height="14" rx="2" />, true);
export const Copy = icon('copy', <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M5 15V6a1 1 0 011-1h9" /></>, true);
export const LoaderCircle = icon('loader', <path d="M12 3a9 9 0 109 9" />, true);
export const Loader2 = LoaderCircle;
export const Undo2 = icon('undo', <path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" />, true);
export const Redo2 = icon('redo', <path d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" />, true);
export const RotateCcw = icon('rotate', <path d="M4 4v6h6M5 15a8 8 0 102-8.3L4 10" />, true);
export const ZoomIn = icon('zoom-in', <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.8-4.8M10.5 7.5v6M7.5 10.5h6" /></>, true);
export const ZoomOut = icon('zoom-out', <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.8-4.8M7.5 10.5h6" /></>, true);
export const Search = icon('search', <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.8-4.8" /></>, true);
export const ChartLine = icon('chart', <path d="M4 4v16h16M7 15l4-5 3 3 5-6" />, true);
export const Activity = icon('activity', <path d="M3 12h4l3-8 4 16 3-8h4" />, true);
export const Waves = icon('waves', <path d="M3 8c3-3 6 3 9 0s6 3 9 0M3 16c3-3 6 3 9 0s6 3 9 0" />, true);
export const SendHorizontal = icon('send', <path d="M4 12h12M11 6l6 6-6 6M20 5v14" />, true);
export const Crosshair = icon('crosshair', <><circle cx="12" cy="12" r="7.5" /><path d="M12 2v5M12 17v5M2 12h5M17 12h5" /></>, true);
export const AppWindow = icon('app-window', <><rect x="3" y="8" width="12" height="12" rx="2" /><path d="M10 14L20 4M14 4h6v6" /></>, true);
export const PictureInPicture2 = icon('window-back', <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M8 8l5 5M13 9v4H9" /></>, true);
export const Maximize = icon('maximize', <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />, true);
export const Minimize = icon('minimize', <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />, true);
export const LocateFixed = icon('locate', <><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>, true);

// ───────── status ─────────
export const CircleCheck = icon('circle-check', <><circle className={D2} cx="12" cy="12" r="10" /><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></>);
export const CircleX = icon('circle-x', <><circle className={D2} cx="12" cy="12" r="10" /><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></>);
export const CircleAlert = icon('circle-alert', <><circle className={D2} cx="12" cy="12" r="10" /><rect x="10.7" y="6.5" width="2.6" height="7.5" rx="1.3" /><circle cx="12" cy="17" r="1.5" /></>);
export const Info = icon('info', <><circle className={D2} cx="12" cy="12" r="10" /><rect x="10.7" y="10" width="2.6" height="7.5" rx="1.3" /><circle cx="12" cy="7" r="1.5" /></>);
export const CircleHelp = icon('help', <><circle className={D2} cx="12" cy="12" r="10" /><path d="M9.3 9.2a2.8 2.8 0 015.4 1c0 2-2.7 2.3-2.7 4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /><circle cx="12" cy="17.6" r="1.4" /></>);
export const TriangleAlert = icon('triangle-alert', <><path className={D2} d="M10.3 3.6a2 2 0 013.4 0l8 14A2 2 0 0120 20.6H4a2 2 0 01-1.7-3z" /><rect x="10.8" y="8.5" width="2.4" height="6.5" rx="1.2" /><circle cx="12" cy="17.4" r="1.4" /></>);
export const Octagon = icon('octagon', <path d="M8.2 2.5h7.6l5.7 5.7v7.6l-5.7 5.7H8.2l-5.7-5.7V8.2z" />);

// ───────── run and build ─────────
export const Bug = icon(
  'bug',
  <>
    <path className="d2" d="M3 8.5h4M3 13h4M3.5 17.5l3.5-1.5M21 8.5h-4M21 13h-4M20.5 17.5L17 16M9 3.5l1.5 2M15 3.5l-1.5 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
    <path d="M12 5.5c2.5 0 4 1.6 4 3.5H8c0-1.9 1.5-3.5 4-3.5zM7 10.5h10v3.5a5 5 0 01-10 0z" />
  </>,
);
/** Run one block, then stop again (the debugger's Step). */
export const StepForward = icon('step-forward', <><path d="M5 5.5a1.5 1.5 0 012.3-1.2l9 6.5a1.5 1.5 0 010 2.4l-9 6.5A1.5 1.5 0 015 18.5z" /><rect x="17.5" y="4" width="3" height="16" rx="1.5" /></>);
export const Play = icon('play', <path d="M7 4.5a1.5 1.5 0 012.3-1.3l11 7.5a1.5 1.5 0 010 2.6l-11 7.5A1.5 1.5 0 017 19.5z" />);
export const Pause = icon('pause', <><rect x="5.5" y="4" width="4.5" height="16" rx="1.5" /><rect x="14" y="4" width="4.5" height="16" rx="1.5" /></>);
export const Flag = icon('flag', <><path className={D2} d="M6 4h11.5a1 1 0 01.8 1.6L16 9l2.3 3.4a1 1 0 01-.8 1.6H6z" /><rect x="4" y="2.5" width="2.6" height="19" rx="1.3" /></>);
export const Zap = icon('zap', <path d="M13.5 2L4.5 13.5h6.5L9.5 22l10-12.5H13z" />);
export const Upload = icon('upload', <><rect className={D2} x="3" y="14" width="18" height="7" rx="2" /><path d="M12 2.5l5.5 5.5h-3.6v7.5h-3.8V8H6.5z" /></>);
/** Upload mode: always its own red (outline artwork from Tabler Icons, MIT). Not for red buttons: those use Upload. */
export const UploadMode = icon('upload-mode', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2" /><path d="M7 9l5 -5l5 5" /><path d="M12 4l0 12" /></g>);
export const Download = icon('download', <><rect className={D2} x="3" y="14" width="18" height="7" rx="2" /><path d="M12 17.5L6.5 12h3.6V3.5h3.8V12h3.6z" /></>);
export const Gauge = icon('gauge', <><path className={D2} d="M12 3a10 10 0 00-8.7 15h17.4A10 10 0 0012 3z" /><path d="M11 13.5l5.5-6 .8.7-4.6 6.6a1.6 1.6 0 11-1.7-1.3z" /></>);

// ───────── files ─────────
export const FilePlus = icon('file-plus', <><path className={D2} d="M6 2h8l6 6v12a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z" /><path d="M14 2l6 6h-4.5A1.5 1.5 0 0114 6.5z" /><path d="M12 11v7M8.5 14.5h7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></>);
export const FolderOpen = icon('folder-open', <><path className={D2} d="M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v2H3z" /><path d="M2.4 10.8A1.5 1.5 0 013.8 9h17.4a1.5 1.5 0 011.4 1.9l-2.2 8A2 2 0 0118.5 20h-13a2 2 0 01-1.9-1.4z" /></>);
export const FolderClock = icon('folder-clock', <><path className={D2} d="M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><circle cx="15.5" cy="14" r="5" /><path d="M15.5 11.5V14l1.6 1" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" fill="none" /></>);
export const Save = icon('save', <><path className={D2} d="M5 3h11l5 5v11a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z" /><rect x="7" y="3" width="8" height="5.5" rx="1" /><rect x="6.5" y="13" width="11" height="8" rx="1.5" /></>);
export const SaveAll = icon('save-all', <><path className={D2} d="M3 7a2 2 0 012-2v14h12a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><path d="M8 2h9l4 4v9a2 2 0 01-2 2H8a2 2 0 01-2-2V4a2 2 0 012-2z" /></>);
export const FileOutput = icon('file-output', <><path className={D2} d="M6 2h8l6 6v12a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z" /><path d="M8 13h6.5l-2-2 1.4-1.4 4.4 4.4-4.4 4.4-1.4-1.4 2-2H8z" /></>);
export const FileCode2 = icon('file-code', <><path className={D2} d="M6 2h8l6 6v12a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z" /><path d="M10 11.5L7.5 14l2.5 2.5M14 11.5l2.5 2.5-2.5 2.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></>);
/** Python: always its own red, on every ground (outline artwork from Tabler Icons, MIT). */
export const Python = icon('python', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M12 9h-7a2 2 0 0 0 -2 2v4a2 2 0 0 0 2 2h3" /><path d="M12 15h7a2 2 0 0 0 2 -2v-4a2 2 0 0 0 -2 -2h-3" /><path d="M8 9v-4a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-4a2 2 0 0 0 -2 2v5a2 2 0 0 0 2 2h4a2 2 0 0 0 2 -2v-4" /><path d="M11 6l0 .01" /><path d="M13 18l0 .01" /></g>);
export const ScrollText = icon('scroll', <><rect className={D2} x="4" y="3" width="16" height="18" rx="2.5" /><rect x="7.5" y="7" width="9" height="2.2" rx="1.1" /><rect x="7.5" y="11" width="9" height="2.2" rx="1.1" /><rect x="7.5" y="15" width="6" height="2.2" rx="1.1" /></>);
export const History = icon('history', <><circle className={D2} cx="12" cy="12" r="10" /><path d="M12 6.5V12l3.8 2.3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></>);
export const BookOpen = icon('book', <><path className={D2} d="M12 6.5C10 4.8 7 4 3 4v15c4 0 7 .8 9 2.5z" /><path d="M12 6.5C14 4.8 17 4 21 4v15c-4 0-7 .8-9 2.5z" /></>);
export const Lock = icon('lock', <><path className={D2} d="M7 10V7.5a5 5 0 0110 0V10h-2.6V7.5a2.4 2.4 0 00-4.8 0V10z" /><rect x="4.5" y="10" width="15" height="11" rx="2.5" /></>);
export const Pencil = icon('pencil', <><path className={D2} d="M3 21l1.2-5L15.5 4.7a2.4 2.4 0 013.4 0l.4.4a2.4 2.4 0 010 3.4L8 19.8z" /><path d="M14 6.2l3.8 3.8L8 19.8 3 21l1.2-5z" /></>);
export const PencilLine = Pencil;
export const Eraser = icon('eraser', <><path className={D2} d="M3.6 14.6l9.9-9.9a2 2 0 012.8 0l4 4a2 2 0 010 2.8l-7.6 7.6h-5z" /><path d="M3.6 14.6l5 5h4.1l2-2-6-6z" /><rect x="11" y="18.5" width="10" height="2.5" rx="1.25" /></>);
export const Trash2 = icon('trash', <><path className={D2} d="M5.5 7h13l-1 13a2 2 0 01-2 1.8h-7a2 2 0 01-2-1.8z" /><rect x="3" y="4.5" width="18" height="3" rx="1.5" /><rect x="9" y="2" width="6" height="3" rx="1.2" /><rect x="9.2" y="10" width="2" height="8" rx="1" /><rect x="12.8" y="10" width="2" height="8" rx="1" /></>);
export const ImagePlus = icon('image-plus', <><rect className={D2} x="2.5" y="4" width="16" height="15" rx="2.5" /><path d="M2.5 16l4.5-4.5 3 3 2.5-2.5 6 6v.5a.5.5 0 01-.5.5H5a2.5 2.5 0 01-2.5-2.5z" /><circle cx="7.5" cy="8.5" r="1.8" /><path d="M19.5 1.5v6M16.5 4.5h6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></>);

// ───────── app ─────────
export const Puzzle = icon('puzzle', <><path className={D2} d="M4 8a2 2 0 012-2h3a2.5 2.5 0 015 0h3a2 2 0 012 2v3a2.5 2.5 0 010 5v3a2 2 0 01-2 2H6a2 2 0 01-2-2z" /><path d="M14 6h3a2 2 0 012 2v3a2.5 2.5 0 010 5v3a2 2 0 01-2 2h-5V6.2A2.5 2.5 0 0014 6z" /></>);
export const Blocks = icon('blocks', <><path className={D2} d="M3 13h7a1 1 0 011 1v6a1 1 0 01-1 1H4a1 1 0 01-1-1z" /><path d="M3 4a1 1 0 011-1h5l1 1.5h3L14 3h6a1 1 0 011 1v5a1 1 0 01-1 1h-6l-1 1.5h-3L9 10H4a1 1 0 01-1-1z" /><rect x="13" y="13" width="8" height="8" rx="1.5" /></>);
export const Box = icon('box', <><path className={D2} d="M12 2.5l9 4.5v10l-9 4.5-9-4.5V7z" /><path d="M12 12l9-5v10l-9 4.5zM3 7l9 5v9.5L3 17z" opacity={0.55} /><path d="M12 12v9.5" stroke="currentColor" strokeWidth="1.2" /></>);
export const Palette = icon('palette', <><path className={D2} d="M12 2.5a9.5 9.5 0 000 19c1.6 0 2.4-1 2.4-2.2 0-1.6-1.4-2-1.4-3.3 0-1 .8-1.9 2.1-1.9h2.4a4 4 0 004-4.2C21.5 5.9 17.3 2.5 12 2.5z" /><circle cx="7.5" cy="11" r="1.8" /><circle cx="10" cy="6.8" r="1.8" /><circle cx="15" cy="6.8" r="1.8" /></>);
/** The Stage: always its own red, on every ground (outline artwork from Tabler Icons, MIT). */
export const Stage = icon('stage', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M4 20h16" /><path d="M20 16v-10a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v10l4 -6c2.667 1.333 5.333 1.333 8 0l4 6" /></g>);
export const Code = icon('code', <path d="M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16" />, true);
export const Terminal = icon('terminal', <><rect className={D2} x="2" y="3.5" width="20" height="17" rx="3" /><path d="M6.5 9l3.5 3-3.5 3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /><rect x="12" y="14" width="6" height="2.4" rx="1.2" /></>);
/**
 * A microcontroller board (the Board menu): its outline with mounting holes, the USB socket on the
 * left, a row of pin holes along each edge, the chip with a code mark in the middle, and a red LED.
 */
export const DevBoard = icon(
  'devboard',
  <>
    <rect x="4.2" y="5.2" width="18.6" height="13.6" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <rect x="1.2" y="9.3" width="5.2" height="5.4" rx="1" />
    {[8.6, 11, 13.4, 15.8].map((x) => (
      <g key={x}>
        <circle cx={x} cy="7.6" r="0.85" />
        <circle cx={x} cy="16.4" r="0.85" />
      </g>
    ))}
    <rect x="10.1" y="9.4" width="6.4" height="5.2" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M12.2 11l-1 1 1 1M14.4 11l1 1-1 1" fill="none" stroke="currentColor" strokeWidth="0.9" />
    <rect className={D2} x="18.2" y="7.2" width="1.6" height="1.2" rx="0.4" />
    <rect x="19" y="10.6" width="1.9" height="2.8" rx="0.45" fill="#e50914" />
  </>,
);
/** Home: a house (back to the start page). */
export const Home = icon('home', <><path className={D2} d="M4 10.5L12 4l8 6.5V20a1 1 0 01-1 1h-4.5v-6h-5v6H5a1 1 0 01-1-1z" /><path d="M2 11.2L12 3l10 8.2-1.4 1.6L12 5.6l-8.6 7.2z" /><rect x="9.6" y="15" width="4.8" height="6" rx="0.8" /></>);
export const Cpu = icon('cpu', <><rect className={D2} x="4" y="4" width="16" height="16" rx="3" /><rect x="8" y="8" width="8" height="8" rx="1.5" /><path d="M9 1.5v3M15 1.5v3M9 19.5v3M15 19.5v3M1.5 9h3M1.5 15h3M19.5 9h3M19.5 15h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>);
export const CircuitBoard = icon('circuit', <><rect className={D2} x="2.5" y="2.5" width="19" height="19" rx="3" /><path d="M7 7h4v4h6M7 17h3l3-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx="7" cy="7" r="2" /><circle cx="17" cy="11" r="2" /><circle cx="7" cy="17" r="2" /></>);
/** The PCB Designer: always its own red, on every ground (artwork "Printed circuit" from SVG Repo, svgrepo.com/svg/102026). Drawn on a 31.841 grid, scaled to 24 with a small margin. */
export const Pcb = icon('pcb', <path fill="#d13b2e" transform="translate(1.5 1.5) scale(0.6595)" d="M25.039,7.684c1.04,0,1.905,0.705,2.168,1.664h4.632V6.417L23.733,0H0.001v5.624h12.247V9.38 c0.84,0.309,1.443,1.109,1.443,2.056c0,1.214-0.984,2.199-2.199,2.199c-1.214,0-2.198-0.985-2.198-2.199 c0-1.007,0.683-1.847,1.607-2.107V6.892h-10.9v2.444h5.697l0.007,1.802c0.945,0.221,1.651,1.065,1.651,2.077 c0,1.182-0.958,2.141-2.14,2.141s-2.141-0.958-2.141-2.141c0-0.923,0.59-1.705,1.412-2.002v-0.795H0.001v10.374h14.441l1.787-2.105 c-0.191-0.325-0.308-0.698-0.308-1.104c0-1.214,0.983-2.198,2.198-2.198c1.214,0,2.198,0.983,2.198,2.198s-0.984,2.198-2.198,2.198 c-0.332,0-0.644-0.079-0.924-0.209l-2.204,2.595l-0.079-0.069H0.001v9.743H31.84v-5.644h-4.437c-0.26,0.923-1.1,1.605-2.106,1.605 c-1.214,0-2.197-0.985-2.197-2.198c0-1.215,0.983-2.2,2.197-2.2c1.051,0,1.926,0.738,2.143,1.724h4.4V10.614h-4.658 c-0.288,0.916-1.132,1.584-2.143,1.584c-1.246,0-2.257-1.011-2.257-2.258S23.793,7.684,25.039,7.684z" />);
export const Usb = icon('usb', <><rect className={D2} x="7" y="2" width="10" height="9" rx="1.5" /><rect x="9.2" y="4.5" width="1.8" height="2" rx=".5" /><rect x="13" y="4.5" width="1.8" height="2" rx=".5" /><path d="M5.5 11h13v4.5a6.5 6.5 0 01-13 0z" /><rect x="10.7" y="18" width="2.6" height="4.5" rx="1.3" /></>);
export const Plug = icon('plug', <><rect x="7.5" y="2" width="2.6" height="6" rx="1.3" /><rect x="13.9" y="2" width="2.6" height="6" rx="1.3" /><path d="M5 8h14v3a7 7 0 01-14 0z" /><rect className={D2} x="10.7" y="16" width="2.6" height="6" rx="1.3" /></>);
export const PlugZap = icon('plug-zap', <><path d="M5 8h14v3a7 7 0 01-14 0z" /><rect x="7.5" y="2" width="2.6" height="6" rx="1.3" /><rect x="13.9" y="2" width="2.6" height="6" rx="1.3" /><path className={D2} d="M13 13l-3 4h2.5l-1 4 3.5-5h-2.5z" /></>);
export const Unplug = icon('unplug', <><path className={D2} d="M4 4l16 16" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /><path d="M5 8h9l5 5a7 7 0 01-14-2z" /><rect x="7.5" y="2" width="2.6" height="6" rx="1.3" /></>);
export const Languages = icon('languages', <><path className={D2} d="M3 4h10a1 1 0 011 1v7a1 1 0 01-1 1H8l-3 3v-3H3a1 1 0 01-1-1V5a1 1 0 011-1z" /><path d="M11 11h10a1 1 0 011 1v7a1 1 0 01-1 1h-2v3l-3-3h-5a1 1 0 01-1-1v-7a1 1 0 011-1z" /></>);
export const GraduationCap = icon('graduation', <><path className={D2} d="M6 11.5v4c0 1.7 2.7 3.5 6 3.5s6-1.8 6-3.5v-4l-6 3z" /><path d="M12 3.5l11 5.5-11 5.5L1 9z" /><rect x="20.2" y="9" width="1.8" height="7" rx=".9" /></>);
export const Sun = icon('sun', <><circle cx="12" cy="12" r="5" /><path className={D2} d="M12 1.5l1.8 3.2h-3.6zM12 22.5l-1.8-3.2h3.6zM1.5 12l3.2-1.8v3.6zM22.5 12l-3.2 1.8v-3.6zM4.6 4.6l3.5 1-2.5 2.5zM19.4 19.4l-3.5-1 2.5-2.5zM4.6 19.4l1-3.5 2.5 2.5zM19.4 4.6l-1 3.5-2.5-2.5z" /></>);
export const Moon = icon('moon', <><path d="M20.5 14.5A8.5 8.5 0 019.5 3.5a8.5 8.5 0 1011 11z" /><circle className={D2} cx="17" cy="6" r="1.5" /><circle className={D2} cx="20.5" cy="9.5" r="1" /></>);
export const Monitor = icon('monitor', <><rect className={D2} x="2" y="3" width="20" height="14" rx="2.5" /><rect x="4.5" y="5.5" width="15" height="9" rx="1" /><rect x="8" y="19" width="8" height="2.5" rx="1.25" /></>);
export const PanelLeftClose = icon('panel-left', <><rect className={D2} x="3" y="3" width="18" height="18" rx="3" /><rect x="3" y="3" width="7" height="18" rx="2" /></>);
export const PanelLeftOpen = PanelLeftClose;
export const PanelBottomClose = icon('panel-bottom', <><rect className={D2} x="3" y="3" width="18" height="18" rx="3" /><rect x="3" y="14" width="18" height="7" rx="2" /></>);
export const PanelBottomOpen = PanelBottomClose;

// ───────── toolbox categories ─────────
export const Repeat = icon('repeat', <><path d="M4 11V9a4 4 0 014-4h9V2l4.5 4.5L17 11V8H8a1 1 0 00-1 1v2z" /><path className={D2} d="M20 13v2a4 4 0 01-4 4H7v3l-4.5-4.5L7 13v3h9a1 1 0 001-1v-2z" /></>);
export const Calculator = icon('calculator', <><rect className={D2} x="4" y="2" width="16" height="20" rx="3" /><rect x="7" y="5" width="10" height="4" rx="1" /><circle cx="8.5" cy="13" r="1.4" /><circle cx="12" cy="13" r="1.4" /><circle cx="15.5" cy="13" r="1.4" /><circle cx="8.5" cy="17.2" r="1.4" /><circle cx="12" cy="17.2" r="1.4" /><circle cx="15.5" cy="17.2" r="1.4" /></>);
export const Variable = icon('variable', <><rect className={D2} x="2" y="5" width="20" height="14" rx="7" /><path d="M7.5 9l4 6M11.5 9l-4 6M14.5 9l2 3 2-3M16.5 12v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></>);
export const Type = icon('type', <><rect className={D2} x="2.5" y="2.5" width="19" height="19" rx="4" /><path d="M7 6.5h10v3h-2.2V8.7h-1.5v8.1h1.6V19H9.1v-2.2h1.6V8.7H9.2v.8H7z" /></>);
/** A person without a profile picture: always its own red (outline artwork from Tabler Icons, MIT). */
export const Profile = icon('profile', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /><path d="M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /><path d="M6.168 18.849a4 4 0 0 1 3.832 -2.849h4a4 4 0 0 1 3.834 2.855" /></g>);
/** Tariro Online: a cloud with an arrow up, always its own red (outline artwork from Tabler Icons, MIT); CloudOff when there is no network. */
export const Online = icon('online', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-1" /><path d="M9 15l3 -3l3 3" /><path d="M12 12l0 9" /></g>);
export const CloudOff = icon('cloud-off', <><path className={D2} d="M7 19a5 5 0 01-.6-9.96A6.5 6.5 0 0118.8 8.1 4.5 4.5 0 0118 19z" /><path d="M3.3 4.7l1.4-1.4 16 16-1.4 1.4z" /></>);
/** Workbench tools: measure, notes, Safety mode, parts to buy. */
export const Ruler = icon('ruler', <><rect className={D2} x="2" y="7" width="20" height="10" rx="2" /><path d="M6 7v4M10 7v6M14 7v4M18 7v6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></>);
export const StickyNote = icon('sticky-note', <><path className={D2} d="M4 4h16v11l-5 5H4z" /><path d="M15 20v-5h5z" /><path d="M7.5 8.5h9M7.5 12h6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></>);
export const MessageCircle = icon('forum', <><path className={D2} d="M4 4h16a2 2 0 012 2v9a2 2 0 01-2 2h-8l-5 4v-4H4a2 2 0 01-2-2V6a2 2 0 012-2z" /><rect x="6" y="8" width="12" height="1.8" rx=".9" /><rect x="6" y="11.6" width="8" height="1.8" rx=".9" /></>);
export const School = icon('school', <><path className={D2} d="M4 10h16v11H4z" /><path d="M12 2.5L1.8 9 3 10.8l9-5.7 9 5.7L22.2 9z" /><rect x="10" y="15" width="4" height="6" rx="0.6" /><rect x="6" y="12.5" width="2.4" height="2.8" rx=".5" /><rect x="15.6" y="12.5" width="2.4" height="2.8" rx=".5" /></>);
export const Shield = icon('shield', <><path className={D2} d="M12 2l8 3v6c0 5-3.4 9.2-8 11-4.6-1.8-8-6-8-11V5z" /><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></>);
export const ShieldOff = icon('shield-off', <><path className={D2} d="M12 2l8 3v6c0 5-3.4 9.2-8 11-4.6-1.8-8-6-8-11V5z" /><path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>);
export const ShoppingCart = icon('cart', <><path className={D2} d="M5 6h16l-2 8H7z" /><path d="M2 3h3l3 13h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="9" cy="20" r="1.8" /><circle cx="17" cy="20" r="1.8" /></>);

/** A raised hand (live classes). */
export const Hand = icon('hand', <><path className={D2} d="M7 11V5.5a1.5 1.5 0 013 0V10h.5V3.5a1.5 1.5 0 013 0V10h.5V4.5a1.5 1.5 0 013 0V11h.5V7.5a1.5 1.5 0 013 0V14a8 8 0 01-8 8h-.6a7 7 0 01-5.6-2.8L3.4 15a1.6 1.6 0 012.5-2z" /><path d="M10 10V5.5M13.5 10V3.5M17 11V4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></>);
export const Bot = icon('bot', <><rect x="10.8" y="1.5" width="2.4" height="4" rx="1.2" /><circle cx="12" cy="2.5" r="1.8" /><rect className={D2} x="3" y="6" width="18" height="14" rx="5" /><rect x="6" y="9" width="12" height="7" rx="3.5" /><circle cx="9.5" cy="12.5" r="1.4" fill="#fff" /><circle cx="14.5" cy="12.5" r="1.4" fill="#fff" /></>);
/** The code agent: always its own red, on every ground (outline artwork from Tabler Icons, MIT). */
export const Agent = icon('agent', <g fill="none" stroke="#d13b2e" strokeWidth="2"><path d="M11 14a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M6 14a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M16 14a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M11 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M13.5 9.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M8.5 9.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M13.5 18.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M8.5 18.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M3.5 18.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M18.5 18.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /></g>);
/** The PCB Designer's Electronics Assistant: always its own red (filled artwork from Tabler Icons, MIT). */
export const Assistant = icon('assistant', <path fill="#d13b2e" d="M18 3a4 4 0 0 1 4 4v8a4 4 0 0 1 -4 4h-4.724l-4.762 2.857a1 1 0 0 1 -1.508 -.743l-.006 -.114v-2h-1a4 4 0 0 1 -3.995 -3.8l-.005 -.2v-8a4 4 0 0 1 4 -4zm-2.8 9.286a1 1 0 0 0 -1.414 .014a2.5 2.5 0 0 1 -3.572 0a1 1 0 0 0 -1.428 1.4a4.5 4.5 0 0 0 6.428 0a1 1 0 0 0 -.014 -1.414m-5.69 -4.286h-.01a1 1 0 1 0 0 2h.01a1 1 0 0 0 0 -2m5 0h-.01a1 1 0 0 0 0 2h.01a1 1 0 0 0 0 -2" />);
export const Component = icon('component', <><circle className={D2} cx="12" cy="12" r="10" /><rect x="8" y="5" width="8" height="11" rx="4" /><rect x="9" y="15.5" width="2" height="5" rx="1" /><rect x="13" y="15.5" width="2" height="6" rx="1" /></>);
export const Radar = icon('radar', <><circle className={D2} cx="12" cy="12" r="10" /><path d="M12 12L19 5.5A9.5 9.5 0 0121.5 12z" /><circle cx="12" cy="12" r="2.2" /><circle cx="8" cy="9" r="1.2" /></>);
/** A microphone. */
export const Mic = icon('mic', <><rect x="8.5" y="2" width="7" height="12" rx="3.5" /><path className={D2} d="M5 10.5a7 7 0 0014 0h-2.4a4.6 4.6 0 01-9.2 0z" /><rect x="10.8" y="17" width="2.4" height="4.5" rx="1.2" /><rect x="7.5" y="20" width="9" height="2.2" rx="1.1" /></>);
/** A small quadcopter seen from above: four propellers on crossed arms. */
/** A drone (outline artwork from Tabler Icons, MIT): in the text colour for the block categories' discs, and in its own red for drone programming. */
const DRONE = <><path d="M10 10h4v4h-4l0 -4" /><path d="M10 10l-3.5 -3.5" /><path d="M9.96 6a3.5 3.5 0 1 0 -3.96 3.96" /><path d="M14 10l3.5 -3.5" /><path d="M18 9.96a3.5 3.5 0 1 0 -3.96 -3.96" /><path d="M14 14l3.5 3.5" /><path d="M14.04 18a3.5 3.5 0 1 0 3.96 -3.96" /><path d="M10 14l-3.5 3.5" /><path d="M6 14.04a3.5 3.5 0 1 0 3.96 3.96" /></>;
export const Drone = icon('drone', <g fill="none" stroke="currentColor" strokeWidth="2">{DRONE}</g>);
export const DroneMode = icon('drone-mode', <g fill="none" stroke="#d13b2e" strokeWidth="2">{DRONE}</g>);
export const Cog = icon('cog', <><path className={D2} d="M10.2 2h3.6l.6 2.8 2 .9 2.4-1.6 2.5 2.5-1.6 2.4.9 2 2.8.6v3.6l-2.8.6-.9 2 1.6 2.4-2.5 2.5-2.4-1.6-2 .9-.6 2.8h-3.6l-.6-2.8-2-.9-2.4 1.6-2.5-2.5 1.6-2.4-.9-2L2 13.8v-3.6l2.8-.6.9-2-1.6-2.4 2.5-2.5 2.4 1.6 2-.9z" /><circle cx="12" cy="12" r="4" /></>);
export const Bluetooth = icon('bluetooth', <><rect className={D2} x="4" y="1.5" width="16" height="21" rx="8" /><path d="M8 8l8 8-4 3.5v-15l4 3.5-8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></>);
export const Wifi = icon('wifi', <><path className={D2} d="M2 9.5a14.5 14.5 0 0120 0l-2.2 2.3a11.4 11.4 0 00-15.6 0z" /><path d="M5.6 13.2a9.3 9.3 0 0112.8 0l-2.2 2.3a6.2 6.2 0 00-8.4 0z" /><circle cx="12" cy="19" r="2.3" /></>);
export const Move = icon('move', <><circle className={D2} cx="12" cy="12" r="4.5" /><path d="M12 1.5l3.5 4h-7zM12 22.5l-3.5-4h7zM1.5 12l4-3.5v7zM22.5 12l-4 3.5v-7z" /></>);
export const Eye = icon('eye', <><path className={D2} d="M12 4.5c5.5 0 9.3 4.4 10.5 7.5-1.2 3.1-5 7.5-10.5 7.5S2.7 15.1 1.5 12C2.7 8.9 6.5 4.5 12 4.5z" /><circle cx="12" cy="12" r="4" /></>);
export const ScanEye = icon('scan-eye', <><path className={D2} d="M12 7c3.6 0 6 2.8 6.8 5-.8 2.2-3.2 5-6.8 5s-6-2.8-6.8-5C6 9.8 8.4 7 12 7z" /><circle cx="12" cy="12" r="2.4" /><path d="M2 7V4a2 2 0 012-2h3M17 2h3a2 2 0 012 2v3M22 17v3a2 2 0 01-2 2h-3M7 22H4a2 2 0 01-2-2v-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></>);
export const Music = icon('music', <><path className={D2} d="M9 6l11-3v4L9 10z" /><path d="M9 6l11-3v12.5a3 3 0 11-2.4-2.9V7.6L11.4 9.4v8.1A3 3 0 119 14.6z" /></>);
export const Volume2 = icon('volume', <><path d="M3 9h4l5-4.5v15L7 15H3z" /><path className={D2} d="M15 8.5a5 5 0 010 7l-1.4-1.4a3 3 0 000-4.2zM17.8 5.7a9 9 0 010 12.6l-1.4-1.4a7 7 0 000-9.8z" /></>);
export const VolumeX = icon('volume-x', <><path d="M3 9h4l5-4.5v15L7 15H3z" /><path className={D2} d="M15 9l6 6M21 9l-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></>);

// ───────── workbench ─────────
export const RotateCw = icon('rotate-cw', <path d="M20 4v6h-6M19 15a8 8 0 11-2-8.3l3 3.3" />, true);
export const MousePointer2 = icon('pointer', <path d="M4.5 3.5l15 6.5-6.2 2.1-2.1 6.2z" />);
export const Wand2 = icon('wand', <><rect x="2" y="13.5" width="15" height="3.4" rx="1.7" transform="rotate(-45 9.5 15.2)" /><path className={D2} d="M16 2l.9 2.1L19 5l-2.1.9L16 8l-.9-2.1L13 5l2.1-.9zM20.5 9l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" /></>);
export const Cable = icon('cable', <><path d="M6 4v6a6 6 0 006 6h0a6 6 0 016 6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /><rect className={D2} x="3" y="1.5" width="6" height="5" rx="1.5" /><circle cx="18" cy="21" r="2" /></>);
export const Lightbulb = icon('led', <><path className={D2} d="M12 2a7 7 0 00-4 12.7V17h8v-2.3A7 7 0 0012 2z" /><rect x="8.5" y="18" width="7" height="2.4" rx="1.2" /><rect x="10" y="21" width="4" height="1.8" rx=".9" /></>);
export const CircleDot = icon('circle-dot', <><circle className={D2} cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="4.5" /></>);
export const SquareDot = icon('square-dot', <><rect className={D2} x="3" y="3" width="18" height="18" rx="4" /><circle cx="12" cy="12" r="4" /></>);
export const ToggleLeft = icon('toggle', <><rect className={D2} x="2" y="6" width="20" height="12" rx="6" /><circle cx="8" cy="12" r="4" /></>);
/** A traffic light: a tall housing with three lamps. */
export const TrafficLight = icon('traffic-light', <><rect className={D2} x="7" y="1.5" width="10" height="21" rx="3.5" /><circle cx="12" cy="6" r="2.2" /><circle cx="12" cy="12" r="2.2" /><circle cx="12" cy="18" r="2.2" /></>);
/** A character LCD: a screen with two lines of text in a frame. */
export const CharDisplay = icon('char-display', <><rect className={D2} x="1.5" y="5" width="21" height="14" rx="2.5" /><rect x="4" y="8" width="10" height="2.6" rx="1" /><rect x="4" y="13.4" width="14" height="2.6" rx="1" /></>);
/** A seedling: soil moisture. */
export const Sprout = icon('sprout', <><path className={D2} d="M3 19.5h18a1.5 1.5 0 010 3H3a1.5 1.5 0 010-3z" /><path d="M11 20V12C6 12 3 9 3 4c5 0 8 3 8 7 0-4 3-7 9-7 0 5-3 8-7 8v8z" /></>);
/** A water drop: the pump. */
export const Droplet = icon('droplet', <><path className={D2} d="M12 2c3 4.2 7 8.4 7 12.6a7 7 0 01-14 0C5 10.4 9 6.2 12 2z" /><path d="M8.6 14.5a3.4 3.4 0 003.4 3.4v2.2a5.6 5.6 0 01-5.6-5.6z" /></>);
/** Three colour swatches: the colour sensor. */
export const Swatches = icon('swatches', <><rect className={D2} x="2" y="6" width="7" height="14" rx="2" /><rect x="8.5" y="4" width="7" height="16" rx="2" /><rect className={D2} x="15" y="6" width="7" height="14" rx="2" /><circle cx="12" cy="16" r="1.6" fill="none" /></>);

// ───────── AI ─────────
export const Camera = icon('camera', <><path className={D2} d="M3 8a2 2 0 012-2h2.5l1.6-2.2A2 2 0 0110.7 3h2.6a2 2 0 011.6.8L16.5 6H19a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><circle cx="12" cy="12.5" r="4.2" /></>);
export const Brain = icon('brain', <><path className={D2} d="M9 3a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 001 5 3 3 0 004 3h3V3z" /><path d="M15 3a3 3 0 013 3 3 3 0 012 5 3 3 0 01-1 5 3 3 0 01-4 3h-3V3z" /></>);

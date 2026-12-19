/**
 * Small schematic symbols for the starter parts, drawn the way a schematic shows them, so a part is
 * recognised by its symbol in the Parts panel. Line art in the text colour, one stroke width.
 */
import type { ReactNode } from 'react';

const lead = (x1: number, x2: number, y = 16) => <path d={`M${x1} ${y}H${x2}`} />;

const GLYPHS: Record<string, ReactNode> = {
  resistor: (
    <>
      {lead(2, 12)}
      <rect x={12} y={11} width={24} height={10} rx={1} />
      {lead(36, 46)}
    </>
  ),
  capacitor: (
    <>
      {lead(2, 21)}
      <path d="M21 7V25M27 7V25" />
      {lead(27, 46)}
    </>
  ),
  'capacitor-polarised': (
    <>
      {lead(2, 21)}
      <path d="M21 7V25" />
      <path d="M29 7Q25 16 29 25" />
      {lead(27, 46)}
      <path d="M14 9H18M16 7V11" />
    </>
  ),
  led: (
    <>
      {lead(2, 18)}
      <path d="M18 8L30 16L18 24Z" />
      <path d="M30 8V24" />
      {lead(30, 46)}
      <path d="M27 6L32 1M31 1H32V2M32 9L37 4M36 4H37V5" />
    </>
  ),
  diode: (
    <>
      {lead(2, 18)}
      <path d="M18 8L30 16L18 24Z" />
      <path d="M30 8V24" />
      {lead(30, 46)}
    </>
  ),
  npn: (
    <>
      <circle cx={26} cy={16} r={12} />
      {lead(2, 20)}
      <path d="M20 8V24" />
      <path d="M20 12L30 5V1M20 20L30 27V31" />
      <path d="M26 26L30 27L28 23" />
    </>
  ),
  nmos: (
    <>
      {lead(2, 16)}
      <path d="M16 8V24M20 7V11M20 14V18M20 21V25" />
      <path d="M20 9H30V1M20 23H30V31M20 16H30V23" />
      <path d="M23 14L20 16L23 18" />
    </>
  ),
  'ams1117-3v3': (
    <>
      <rect x={14} y={6} width={20} height={16} rx={1} />
      {lead(2, 14, 12)}
      {lead(34, 46, 12)}
      <path d="M24 22V30" />
    </>
  ),
  'esp32-devkitc': (
    <>
      <rect x={12} y={2} width={24} height={28} rx={1} />
      <path d="M6 7H12M6 12H12M6 17H12M6 22H12M6 27H12M36 7H42M36 12H42M36 17H42M36 22H42M36 27H42" />
      <path d="M17 7H31" strokeDasharray="2 2" />
    </>
  ),
  'oled-ssd1306': (
    <>
      <rect x={8} y={4} width={32} height={20} rx={1} />
      <rect x={12} y={8} width={24} height={12} rx={0.5} />
      <path d="M16 24V30M21 24V30M26 24V30M31 24V30" />
    </>
  ),
  ds18b20: (
    <>
      <path d="M16 6H32V24A8 8 0 0 1 16 24Z" />
      <path d="M20 31V26M24 31V26M28 31V26" />
      <path d="M24 10V19" />
      <circle cx={24} cy={21} r={2} />
    </>
  ),
  'i2c-sensor-module': (
    <>
      <rect x={10} y={4} width={28} height={20} rx={1} />
      <rect x={20} y={10} width={8} height={8} />
      <path d="M16 24V30M21 24V30M26 24V30M31 24V30" />
    </>
  ),
  button: (
    <>
      {lead(2, 14, 22)}
      {lead(34, 46, 22)}
      <circle cx={15} cy={22} r={1.5} />
      <circle cx={33} cy={22} r={1.5} />
      <path d="M14 16H34M24 16V8M20 8H28" />
    </>
  ),
  buzzer: (
    <>
      <path d="M14 6H24V22H14Z" />
      <path d="M24 6L32 2V26L24 22" />
      <path d="M17 22V30M21 22V30" />
      <path d="M36 10Q39 14 36 18M39 7Q44 14 39 21" />
    </>
  ),
  'header-2': (
    <>
      <rect x={18} y={6} width={12} height={20} rx={1} />
      <circle cx={24} cy={11} r={2} />
      <circle cx={24} cy={21} r={2} />
    </>
  ),
  'header-3': (
    <>
      <rect x={18} y={2} width={12} height={28} rx={1} />
      <circle cx={24} cy={8} r={2} />
      <circle cx={24} cy={16} r={2} />
      <circle cx={24} cy={24} r={2} />
    </>
  ),
  'header-4': (
    <>
      <rect x={14} y={2} width={20} height={28} rx={1} />
      <circle cx={24} cy={6.5} r={1.8} />
      <circle cx={24} cy={12.5} r={1.8} />
      <circle cx={24} cy={18.5} r={1.8} />
      <circle cx={24} cy={24.5} r={1.8} />
    </>
  ),
  'screw-terminal-2': (
    <>
      <rect x={10} y={6} width={28} height={20} rx={1} />
      <circle cx={18} cy={16} r={4} />
      <circle cx={30} cy={16} r={4} />
      <path d="M15 19L21 13M27 19L33 13" />
    </>
  ),
  'mounting-hole': (
    <>
      <circle cx={24} cy={16} r={11} />
      <circle cx={24} cy={16} r={5} />
    </>
  ),
};

export default function PartGlyph({ part }: { part: string }) {
  return (
    <svg className="pcb-glyph" viewBox="0 0 48 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {GLYPHS[part] ?? <rect x={12} y={6} width={24} height={20} rx={1} />}
    </svg>
  );
}

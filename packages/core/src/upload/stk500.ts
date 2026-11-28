/**
 * Flashing an ATmega328P board through its bootloader (Optiboot: the STK500 v1 protocol that
 * avrdude's "arduino" programmer speaks), over a USB cable from a phone. Used to put the Tariro
 * runner on a board once; after that, programs go to the runner without touching the bootloader.
 *
 * Steps: reset the board (DTR/RTS), get in sync while the bootloader waits (about a second), check
 * the chip's signature, write the flash 128 bytes a page, read it back to compare, leave.
 */
import type { Received, SerialLink } from './link.js';

const STK = {
  OK: 0x10,
  INSYNC: 0x14,
  CRC_EOP: 0x20,
  GET_SYNC: 0x30,
  ENTER_PROGMODE: 0x50,
  LEAVE_PROGMODE: 0x51,
  LOAD_ADDRESS: 0x55,
  PROG_PAGE: 0x64,
  READ_PAGE: 0x74,
  READ_SIGN: 0x75,
} as const;
/** The bootloaders' speed on Uno-type boards (Optiboot), as arduino-cli's upload uses. */
export const OPTIBOOT_BAUD = 115_200;
const PAGE = 128;
/** ATmega328P (0x1E 0x95 0x0F) and ATmega328 (0x1E 0x95 0x14). */
const SIGNATURES = ['1e950f', '1e9514'];

export interface FlashProgress {
  phase: 'connecting' | 'writing' | 'verifying' | 'done';
  /** 0…1 */
  done: number;
}

export class FlashError extends Error {}

/** Intel HEX → the bytes to write, from address 0 (the application area). */
export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(0x8000);
  let top = 0;
  let base = 0;
  for (const raw of hex.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith(':')) continue;
    const b = line
      .slice(1)
      .match(/../g)!
      .map((x) => parseInt(x, 16));
    const [len, hi, lo, type] = b as [number, number, number, number];
    if ((b.reduce((s, x) => s + x, 0) & 0xff) !== 0) throw new FlashError('The firmware file is damaged (a checksum does not match).');
    if (type === 0) {
      const at = base + ((hi << 8) | lo);
      out.set(b.slice(4, 4 + len), at);
      top = Math.max(top, at + len);
    } else if (type === 2) base = ((b[4]! << 8) | b[5]!) << 4;
    else if (type === 4) base = ((b[4]! << 8) | b[5]!) << 16;
    else if (type === 1) break;
  }
  return out.slice(0, top);
}

export interface FlashOptions {
  sleep(ms: number): Promise<void>;
  onProgress?(p: FlashProgress): void;
}

/**
 * Write `image` (from address 0) through the bootloader on `link`. `received` is fed with the
 * bytes the link receives. Resolves when the flash is written and read back the same.
 */
export async function flashOptiboot(link: SerialLink, received: Received, image: Uint8Array, opts: FlashOptions): Promise<void> {
  const { sleep } = opts;
  const send = (...bytes: number[]) => link.write(new Uint8Array(bytes));
  /** A command; the bootloader answers INSYNC, `extra` bytes, OK. */
  const ask = async (bytes: number[], extra = 0, ms = 500): Promise<number[]> => {
    await send(...bytes, STK.CRC_EOP);
    const r = await received.take(2 + extra, ms, sleep);
    if (r[0] !== STK.INSYNC || r[1 + extra] !== STK.OK) throw new FlashError(`The board's bootloader did not answer as expected (got ${r.map((x) => x.toString(16).padStart(2, '0')).join(' ') || 'nothing'}).`);
    return r.slice(1, 1 + extra);
  };

  opts.onProgress?.({ phase: 'connecting', done: 0 });
  await link.setBaud?.(OPTIBOOT_BAUD);
  let synced = false;
  for (let attempt = 0; attempt < 3 && !synced; attempt++) {
    received.clear();
    await link.reset?.();
    // The bootloader starts about 100 ms after reset and waits about a second: sync a few times.
    for (let i = 0; i < 8 && !synced; i++) {
      await send(STK.GET_SYNC, STK.CRC_EOP);
      const r = await received.take(2, 120, sleep);
      synced = r[0] === STK.INSYNC && r[1] === STK.OK;
    }
  }
  if (!synced) throw new FlashError('The board did not answer. Check the USB cable (a data cable, not a charge-only one) and that the board is a Tariro, Malkon One, Uno or Nano.');
  received.clear();
  const sig = (await ask([STK.READ_SIGN], 3)).map((x) => x.toString(16).padStart(2, '0')).join('');
  if (!SIGNATURES.includes(sig)) throw new FlashError(`This board's chip (signature ${sig}) is not an ATmega328P: the Tariro runner is for Tariro, Malkon One, Uno and Nano boards.`);
  await ask([STK.ENTER_PROGMODE]);

  const pages = Math.ceil(image.length / PAGE);
  const load = (byteAddress: number) => ask([STK.LOAD_ADDRESS, (byteAddress >> 1) & 0xff, byteAddress >> 9]);
  for (let p = 0; p < pages; p++) {
    const at = p * PAGE;
    const data = new Uint8Array(PAGE).fill(0xff);
    data.set(image.slice(at, at + PAGE));
    await load(at);
    await ask([STK.PROG_PAGE, PAGE >> 8, PAGE & 0xff, 0x46, ...data], 0, 1000);
    opts.onProgress?.({ phase: 'writing', done: (p + 1) / pages });
  }
  for (let p = 0; p < pages; p++) {
    const at = p * PAGE;
    await load(at);
    const back = await ask([STK.READ_PAGE, PAGE >> 8, PAGE & 0xff, 0x46], PAGE, 1000);
    const want = image.slice(at, at + PAGE);
    for (let i = 0; i < want.length; i++) if (back[i] !== want[i]) throw new FlashError(`The board's flash does not match what was written (at byte ${at + i}). Try again.`);
    opts.onProgress?.({ phase: 'verifying', done: (p + 1) / pages });
  }
  await ask([STK.LEAVE_PROGMODE]);
  opts.onProgress?.({ phase: 'done', done: 1 });
}

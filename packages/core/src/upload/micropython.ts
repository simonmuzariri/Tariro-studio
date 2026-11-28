/**
 * Putting a Python program on a MicroPython board (Malkon ESP32, ESP32-S3) from a phone, over a USB
 * cable or Bluetooth LE: MicroPython's raw REPL writes the file in chunks, then a soft reset runs
 * it. No compiler is needed. The same as the desktop's MicroPython upload, without mpremote.
 *
 * Raw REPL: Ctrl-A enters it ("raw REPL; CTRL-B to exit\r\n>"); code then Ctrl-D runs it and the
 * board answers "OK", the output, \x04, any error, \x04 and ">". Ctrl-B leaves; Ctrl-D in the
 * normal REPL soft-resets, which runs main.py.
 */
import type { Received, SerialLink } from './link.js';

export const MICROPYTHON_BAUD = 115_200;
const CTRL_A = 0x01;
const CTRL_B = 0x02;
const CTRL_C = 0x03;
const CTRL_D = 0x04;
const CHUNK = 256;

export class MicroPythonError extends Error {}

const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0) & 0xff));
/** Python source for a string literal: JSON's escapes are valid Python ones (\n, \", \uXXXX). */
const literal = (s: string) => JSON.stringify(s);

/**
 * Bluetooth LE sends at most about 20 bytes a write: big writes go in pieces, with a pause so the
 * board's REPL keeps up.
 */
async function writeSlowly(link: SerialLink, bytes: Uint8Array, piece: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  for (let i = 0; i < bytes.length; i += piece) {
    await link.write(bytes.slice(i, i + piece));
    if (piece < bytes.length) await sleep(10);
  }
}

export interface MicroPythonOptions {
  sleep(ms: number): Promise<void>;
  /** The link's largest write (BLE: 20). */
  maxWrite?: number;
  onProgress?(done: number): void;
}

/** Write `code` to `fileName` on the board (main.py runs at start-up) and restart it to run it. */
export async function uploadMicroPython(link: SerialLink, received: Received, code: string, opts: MicroPythonOptions, fileName = 'main.py'): Promise<void> {
  const { sleep } = opts;
  const piece = opts.maxWrite ?? 4096;
  await link.setBaud?.(MICROPYTHON_BAUD);
  // Stop whatever runs, then the raw REPL.
  received.clear();
  await link.write(new Uint8Array([CTRL_C, CTRL_C]));
  await sleep(100);
  received.clear();
  await link.write(new Uint8Array([CTRL_A]));
  if (!(await received.line(/raw REPL; CTRL-B to exit/, 2000, sleep))) throw new MicroPythonError('The board did not answer as MicroPython does. Is MicroPython on it? (Flash MicroPython once from a computer.)');
  await received.take(1, 500, sleep); // the ">" prompt

  /** Run one piece of Python in the raw REPL; throw what it raised. */
  const run = async (source: string) => {
    await writeSlowly(link, ascii(source), piece, sleep);
    await link.write(new Uint8Array([CTRL_D]));
    const ok = await received.take(2, 3000, sleep);
    if (String.fromCharCode(...ok) !== 'OK') throw new MicroPythonError('The board did not take the program (no "OK" from its raw REPL).');
    // Output up to \x04, then the error (if any) up to \x04, then ">".
    let out = '';
    let ends = 0;
    for (let waited = 0; ends < 2 && waited < 10_000; ) {
      const b = await received.take(1, 500, sleep);
      if (!b.length) {
        waited += 500;
        continue;
      }
      if (b[0] === CTRL_D) ends++;
      else if (ends === 1) out += String.fromCharCode(b[0]!);
    }
    await received.take(1, 500, sleep);
    if (out.trim()) throw new MicroPythonError(`The board reported: ${out.trim().split('\n').at(-1)}`);
  };

  const ascii7 = [...code].map((c) => (c.charCodeAt(0) < 128 ? c : '?')).join('');
  await run(`f=open(${literal(fileName)},'w')\nf.close()`);
  for (let at = 0; at < ascii7.length; at += CHUNK) {
    await run(`f=open(${literal(fileName)},'a')\nf.write(${literal(ascii7.slice(at, at + CHUNK))})\nf.close()`);
    opts.onProgress?.(Math.min(1, (at + CHUNK) / ascii7.length));
  }
  // Leave the raw REPL and soft-reset: main.py runs.
  await link.write(new Uint8Array([CTRL_B]));
  await sleep(100);
  await link.write(new Uint8Array([CTRL_D]));
  opts.onProgress?.(1);
}

/**
 * boot.py for Bluetooth: a Nordic UART service named "Tariro-…" whose data goes to and from the
 * REPL, so programs can be sent over Bluetooth LE afterwards. Installed once over a USB cable.
 */
export const MICROPYTHON_BLE_BOOT = `# Tariro Studio: the REPL over Bluetooth LE (Nordic UART service), so the
# phone app can send programs without a cable. Installed once over USB.
import bluetooth, io, os, machine
from micropython import const

_IRQ_CONNECT = const(1)
_IRQ_DISCONNECT = const(2)
_IRQ_WRITE = const(3)
_UART = bluetooth.UUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
_TX = (bluetooth.UUID("6E400003-B5A3-F393-E0A9-E50E24DCCA9E"), bluetooth.FLAG_NOTIFY)
_RX = (bluetooth.UUID("6E400002-B5A3-F393-E0A9-E50E24DCCA9E"), bluetooth.FLAG_WRITE | bluetooth.FLAG_WRITE_NO_RESPONSE)


class _BleRepl(io.IOBase):
    def __init__(self):
        self._ble = bluetooth.BLE()
        self._ble.active(True)
        self._ble.irq(self._irq)
        ((self._tx, self._rx),) = self._ble.gatts_register_services(((_UART, (_TX, _RX)),))
        self._ble.gatts_set_buffer(self._rx, 256, True)
        self._conn = None
        self._in = bytearray()
        name = "Tariro-" + "".join("%02X" % b for b in machine.unique_id()[-2:])
        self._adv = b"\\x02\\x01\\x06" + bytes((len(name) + 1, 9)) + name.encode()
        self._ble.gap_advertise(100000, self._adv)

    def _irq(self, event, data):
        if event == _IRQ_CONNECT:
            self._conn = data[0]
        elif event == _IRQ_DISCONNECT:
            self._conn = None
            self._ble.gap_advertise(100000, self._adv)
        elif event == _IRQ_WRITE:
            self._in += self._ble.gatts_read(self._rx)
            if hasattr(os, "dupterm_notify"):
                os.dupterm_notify(None)

    def readinto(self, buf):
        n = min(len(buf), len(self._in))
        if not n:
            return None
        buf[:n] = self._in[:n]
        self._in = self._in[n:]
        return n

    def write(self, buf):
        if self._conn is None:
            return len(buf)
        for i in range(0, len(buf), 20):
            try:
                self._ble.gatts_notify(self._conn, self._tx, buf[i : i + 20])
            except OSError:
                pass
        return len(buf)


os.dupterm(_BleRepl())
`;

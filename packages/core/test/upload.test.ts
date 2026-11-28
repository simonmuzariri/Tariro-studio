/** The MicroPython uploader against a stand-in for MicroPython's raw REPL (as on an ESP32). */
import { describe, expect, it } from 'vitest';
import { MicroPythonError, Received, uploadMicroPython, type SerialLink } from '../src/index.js';

/** A tiny MicroPython: Ctrl-A raw REPL, runs open/write/close on an in-memory file system, Ctrl-D soft reset. */
function fakeBoard(opts: { failWrites?: boolean; maxWrite?: number } = {}) {
  const files = new Map<string, string>();
  const received = new Received();
  let raw = false;
  let code = '';
  let resets = 0;
  const out = (s: string) => received.push([...s].map((c) => c.charCodeAt(0)));
  const exec = (src: string) => {
    for (const line of src.split('\n')) {
      let m = /^f=open\(("(?:[^"\\]|\\.)*"),'([wa])'\)$/.exec(line);
      if (m) {
        const name = JSON.parse(m[1]!) as string;
        if (m[2] === 'w') files.set(name, '');
        (exec as { file?: string }).file = name;
        continue;
      }
      m = /^f\.write\((".*")\)$/.exec(line);
      if (m) {
        if (opts.failWrites) throw new Error('OSError: [Errno 28] ENOSPC');
        const name = (exec as { file?: string }).file!;
        files.set(name, (files.get(name) ?? '') + (JSON.parse(m[1]!) as string));
      }
    }
  };
  const link: SerialLink = {
    write: async (bytes) => {
      if (opts.maxWrite) expect(bytes.length).toBeLessThanOrEqual(opts.maxWrite);
      for (const b of bytes) {
        if (b === 0x03) continue;
        if (b === 0x01) {
          raw = true;
          out('raw REPL; CTRL-B to exit\r\n>');
        } else if (b === 0x02) raw = false;
        else if (b === 0x04) {
          if (!raw) resets++;
          else {
            try {
              exec(code);
              out('OK\x04\x04>');
            } catch (e) {
              out(`OK\x04${(e as Error).message}\r\n\x04>`);
            }
            code = '';
          }
        } else if (raw) code += String.fromCharCode(b);
      }
    },
  };
  return { link, received, files, resets: () => resets };
}

const sleep = async () => {};

describe('MicroPython upload (raw REPL)', () => {
  it('writes main.py in chunks, then soft-resets so it runs', async () => {
    const b = fakeBoard();
    const code = 'from machine import Pin\nimport time\n' + 'led = Pin(2, Pin.OUT)\n'.repeat(40) + 'print("héllo")\n';
    let done = 0;
    await uploadMicroPython(b.link, b.received, code, { sleep, onProgress: (d) => (done = d) });
    expect(b.files.get('main.py')).toBe(code.replace('é', '?'));
    expect(b.resets()).toBe(1);
    expect(done).toBe(1);
  });

  it('keeps each write within Bluetooth LE’s 20 bytes', async () => {
    const b = fakeBoard({ maxWrite: 20 });
    await uploadMicroPython(b.link, b.received, 'print(1)\n', { sleep, maxWrite: 20 });
    expect(b.files.get('main.py')).toBe('print(1)\n');
  });

  it('reports what the board raised', async () => {
    const b = fakeBoard({ failWrites: true });
    await expect(uploadMicroPython(b.link, b.received, 'print(1)\n', { sleep })).rejects.toThrow(MicroPythonError);
  });
});

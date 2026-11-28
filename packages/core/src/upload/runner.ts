/**
 * Talking to the Tariro runner over any link (USB cable, HC-05, HM-10): ask what it is, and send it
 * a program frame by frame, each answered "@TV OK" before the next.
 */
import { CMD, frame, programFrames, REPLY_PREFIX, VM_BAUD } from '../vm/format.js';
import type { Received, SerialLink } from './link.js';

export class RunnerError extends Error {}

const replyLine = new RegExp(`^${REPLY_PREFIX}(OK|ERR)`);

async function exchange(link: SerialLink, received: Received, f: Uint8Array, sleep: (ms: number) => Promise<void>, ms: number): Promise<string> {
  await link.write(f);
  const line = await received.line(replyLine, ms, sleep);
  if (!line) throw new RunnerError('The board did not answer. Is the Tariro runner on it? (Install it once over a USB cable.) On Bluetooth, check the module is paired and on the board’s RX and TX.');
  if (line.startsWith(`${REPLY_PREFIX}ERR`)) throw new RunnerError(`The board said: ${line.slice(REPLY_PREFIX.length + 4)}`);
  return line.slice(REPLY_PREFIX.length + 3);
}

/** What the runner reports, e.g. "tariro-runner 1 format 1 bytes 1024 program running"; undefined if nothing answers. */
export async function runnerInfo(link: SerialLink, received: Received, sleep: (ms: number) => Promise<void>): Promise<string | undefined> {
  await link.setBaud?.(VM_BAUD);
  received.clear();
  try {
    return await exchange(link, received, frame(CMD.INFO), sleep, 1500);
  } catch {
    return undefined;
  }
}

/** Put a packed program on the runner and start it. Progress is 0…1. */
export async function sendToRunner(link: SerialLink, received: Received, program: Uint8Array, sleep: (ms: number) => Promise<void>, onProgress?: (done: number) => void): Promise<void> {
  await link.setBaud?.(VM_BAUD);
  received.clear();
  const frames = programFrames(program);
  for (const [i, f] of frames.entries()) {
    // A chunk takes about 0.1 s to write to EEPROM, more on Bluetooth.
    await exchange(link, received, f, sleep, 4000);
    onProgress?.((i + 1) / frames.length);
  }
}

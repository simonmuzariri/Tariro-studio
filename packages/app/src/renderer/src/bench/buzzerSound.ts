/**
 * The workbench's sounds: a buzzer that is sounding, a multimeter beeping on continuity. The bench's
 * buzzer is an active buzzer, with its own oscillator, so a real one gives one shrill note (about
 * 2.7 kHz) whenever it has power, whatever the pin does. Each sound is one note, quieter than the real
 * thing.
 */
let ctx: AudioContext | null = null;
const playing = new Map<string, { osc: OscillatorNode; gain: GainNode }>();

/** Loud enough to hear, soft enough for a classroom of computers. */
const VOLUME = 0.06;

function start(key: string, hz: number): void {
  const now = playing.get(key);
  if (now) {
    now.osc.frequency.value = hz;
    return;
  }
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const osc = ctx.createOscillator();
    // A piezo's note is close to a square wave; a low-pass takes the harshest edge off it.
    osc.type = 'square';
    osc.frequency.value = hz;
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 5000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(VOLUME, ctx.currentTime + 0.01);
    osc.connect(soft).connect(gain).connect(ctx.destination);
    osc.start();
    playing.set(key, { osc, gain });
  } catch {
    // No audio on this computer (or the browser blocked it): the bench still shows the part sounding.
  }
}

function stop(key: string): void {
  const now = playing.get(key);
  if (!now || !ctx) return;
  playing.delete(key);
  now.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.005);
  now.osc.stop(ctx.currentTime + 0.05);
}

export const benchSound = {
  /** Play a note (Hz) for `key`, or stop it (undefined). */
  set(key: string, hz: number | undefined): void {
    if (hz) start(key, hz);
    else stop(key);
  },
  stopAll(): void {
    for (const key of [...playing.keys()]) stop(key);
  },
};

/** An active buzzer's note, Hz. */
export const BUZZER_HZ = 2700;
/** A multimeter's continuity beep, Hz. */
export const BEEP_HZ = 4000;

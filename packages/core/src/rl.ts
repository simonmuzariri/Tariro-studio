/**
 * Reinforcement learning on a simulated Tariro robot: a top-down arena with walls, a two-wheeled
 * car with three distance sensors at the front, and Q-learning. The car is not told how to drive; it
 * tries moves, is rewarded for driving on and punished for hitting walls, and learns which move is
 * best for what its sensors read. Pure TypeScript (no DOM), so it trains the same in tests.
 *
 * What it learns (a move for what its sensors read) can become a machine-learning model
 * (`policyToDataModel`) that the Machine learning blocks run on the real car.
 */
import type { DataModel } from './ml.js';

/** Sizes in centimetres, angles in radians, time in seconds. */
export const ARENA_W = 300;
export const ARENA_H = 200;
export const CAR_RADIUS = 8;
/** How far the sensors see. */
export const SENSOR_RANGE = 60;
/** Where the three sensors look: left, straight ahead, right (negative is left: y grows downwards). */
export const SENSOR_ANGLES = [-Math.PI / 4, 0, Math.PI / 4] as const;
export const SENSOR_NAMES = ['left sensor', 'front sensor', 'right sensor'] as const;
export const RL_STEP = 0.1;
const SPEED = 30; // cm/s
const TURN = 2.2; // rad/s

export const RL_ACTIONS = ['forward', 'turn left', 'turn right'] as const;
export type RlAction = (typeof RL_ACTIONS)[number];

/** A wall or box: an axis-aligned rectangle. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Car {
  x: number;
  y: number;
  heading: number;
}

/** The arena's obstacles (the outer walls are always there). */
export const DEFAULT_OBSTACLES: Box[] = [
  { x: 90, y: 0, w: 14, h: 90 },
  { x: 190, y: 110, w: 14, h: 90 },
  { x: 130, y: 140, w: 30, h: 30 },
  { x: 240, y: 30, w: 30, h: 30 },
];

/** Distance from (x, y) along a direction to the nearest wall or box, capped at the sensor range. */
export function rayDistance(obstacles: readonly Box[], x: number, y: number, angle: number): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let best = SENSOR_RANGE;
  // The outer walls.
  if (dx > 1e-9) best = Math.min(best, (ARENA_W - x) / dx);
  if (dx < -1e-9) best = Math.min(best, -x / dx);
  if (dy > 1e-9) best = Math.min(best, (ARENA_H - y) / dy);
  if (dy < -1e-9) best = Math.min(best, -y / dy);
  // Boxes (slab method).
  for (const b of obstacles) {
    let t0 = 0;
    let t1 = best;
    for (const [o, d, lo, hi] of [
      [x, dx, b.x, b.x + b.w],
      [y, dy, b.y, b.y + b.h],
    ] as const) {
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) t0 = Infinity;
      } else {
        let a = (lo - o) / d;
        let c = (hi - o) / d;
        if (a > c) [a, c] = [c, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, c);
      }
    }
    if (t0 <= t1 && t0 < best) best = t0;
  }
  return Math.max(0, best);
}

/** The car's sensors as the blocks read a sensor: 0 (nothing near) to 1 (touching); left, front, right. */
export function sensorReadings(obstacles: readonly Box[], car: Car): number[] {
  return SENSOR_ANGLES.map((a) => 1 - rayDistance(obstacles, car.x, car.y, car.heading + a) / SENSOR_RANGE);
}

export function collides(obstacles: readonly Box[], car: Car): boolean {
  const r = CAR_RADIUS;
  if (car.x < r || car.y < r || car.x > ARENA_W - r || car.y > ARENA_H - r) return true;
  return obstacles.some((b) => {
    const cx = Math.max(b.x, Math.min(car.x, b.x + b.w));
    const cy = Math.max(b.y, Math.min(car.y, b.y + b.h));
    return (car.x - cx) ** 2 + (car.y - cy) ** 2 < r * r;
  });
}

/** One time step of a move. */
export function moveCar(car: Car, action: RlAction): Car {
  // Turning drives one wheel slower (as the Tariro "turn" blocks do), so the car still creeps on.
  const v = action === 'forward' ? SPEED : SPEED * 0.25;
  const w = action === 'turn left' ? -TURN : action === 'turn right' ? TURN : 0;
  const heading = car.heading + w * RL_STEP;
  return { x: car.x + Math.cos(heading) * v * RL_STEP, y: car.y + Math.sin(heading) * v * RL_STEP, heading };
}

/** How finely each sensor's reading is split into states. */
export const RL_BINS = 4;
export const binOf = (reading: number) => Math.min(RL_BINS - 1, Math.max(0, Math.floor(reading * RL_BINS)));
export const stateOf = (x: readonly number[]) => x.reduce((s, v) => s * RL_BINS + binOf(v), 0);
export const RL_STATES = RL_BINS ** SENSOR_ANGLES.length;

export interface RlSettings {
  /** How much each new experience changes what it believed (0–1). */
  learningRate: number;
  /** How much it cares about rewards later on (0–1). */
  discount: number;
  /** How often it tries a random move instead of the best it knows, at the start (0–1); it falls as it learns. */
  exploration: number;
  /** Reward for each step driven forward, and the punishment for a crash. */
  forwardReward: number;
  crashPenalty: number;
}

/** Settings that learn reliably in about 400 tries (checked over many random starts). */
export const DEFAULT_RL: RlSettings = { learningRate: 0.1, discount: 0.95, exploration: 0.3, forwardReward: 1, crashPenalty: 100 };

export interface RlEpisode {
  steps: number;
  reward: number;
  crashed: boolean;
}

/** Seeded random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The learner: a table of how good each move is in each state, and the car it is driving. */
export class QLearner {
  readonly q: number[][] = Array.from({ length: RL_STATES }, () => RL_ACTIONS.map(() => 0));
  /** How often it has been in each state (a state it never met has nothing learned). */
  readonly visits: number[] = Array.from({ length: RL_STATES }, () => 0);
  car: Car;
  episodes: RlEpisode[] = [];
  private episode: RlEpisode = { steps: 0, reward: 0, crashed: false };
  private random: () => number;
  /** Steps an episode may last before the car is put back (a lap without crashing is a success). */
  maxSteps = 600;

  constructor(
    readonly obstacles: readonly Box[] = DEFAULT_OBSTACLES,
    public settings: RlSettings = DEFAULT_RL,
    seed = Date.now(),
  ) {
    this.random = rng(seed);
    this.car = this.start();
  }

  /** A start in free space, facing any way. */
  private start(): Car {
    for (;;) {
      const car = { x: CAR_RADIUS + this.random() * (ARENA_W - 2 * CAR_RADIUS), y: CAR_RADIUS + this.random() * (ARENA_H - 2 * CAR_RADIUS), heading: this.random() * Math.PI * 2 };
      if (!collides(this.obstacles, car) && Math.max(...sensorReadings(this.obstacles, car)) < 0.5) return car;
    }
  }

  /** The exploration rate now: it falls as episodes go by. */
  get epsilon(): number {
    return this.settings.exploration / (1 + this.episodes.length / 20);
  }

  best(state: number): number {
    const row = this.q[state]!;
    let a = 0;
    for (let i = 1; i < row.length; i++) if (row[i]! > row[a]!) a = i;
    return a;
  }

  /** One step: choose, move, learn. Returns what happened, for drawing. */
  step(learn = true): { action: RlAction; reward: number; crashed: boolean; ended: boolean } {
    const s = stateOf(sensorReadings(this.obstacles, this.car));
    const a = learn && this.random() < this.epsilon ? Math.floor(this.random() * RL_ACTIONS.length) : this.best(s);
    const action = RL_ACTIONS[a]!;
    const next = moveCar(this.car, action);
    const crashed = collides(this.obstacles, next);
    const reward = crashed ? -this.settings.crashPenalty : action === 'forward' ? this.settings.forwardReward : 0;
    if (learn) {
      this.visits[s]!++;
      const s2 = stateOf(sensorReadings(this.obstacles, next));
      const target = crashed ? reward : reward + this.settings.discount * Math.max(...this.q[s2]!);
      this.q[s]![a]! += this.settings.learningRate * (target - this.q[s]![a]!);
    }
    this.episode.steps++;
    this.episode.reward += reward;
    const ended = crashed || this.episode.steps >= this.maxSteps;
    if (ended) {
      this.episode.crashed = crashed;
      this.episodes.push(this.episode);
      this.episode = { steps: 0, reward: 0, crashed: false };
      this.car = this.start();
    } else this.car = next;
    return { action, reward, crashed, ended };
  }

  /** Train for a number of episodes without drawing (fast). */
  train(episodes: number): void {
    const target = this.episodes.length + episodes;
    while (this.episodes.length < target) this.step();
  }

  /** Share of the last episodes that ended without a crash. */
  successRate(last = 20): number {
    const recent = this.episodes.slice(-last);
    return recent.length ? recent.filter((e) => !e.crashed).length / recent.length : 0;
  }
}

/**
 * What the car learned, as a machine-learning model for the real car: for readings across every
 * state, the move it found best, as labelled readings (left sensor on A0, front on A1, right on A2, as 0–1 of
 * full scale like the blocks read them). Train it in Machine learning; the "class from" block then
 * names the move. Real sensors read differently from the simulated ones, so record a few real
 * readings into it too before relying on it.
 */
export function policyToDataModel(learner: QLearner, id: string, name = 'Driver'): DataModel {
  const rows: DataModel['rows'] = [];
  // Readings spread evenly over each sensor's range (7 levels each), labelled with the move it found best.
  const values = Array.from({ length: 7 }, (_, i) => (i + 0.5) / 7);
  // Readings it never met are left out: it learned nothing there.
  for (const l of values)
    for (const f of values)
      for (const r of values) {
        const s = stateOf([l, f, r]);
        if (learner.visits[s]! >= 5) rows.push({ x: [l, f, r], y: RL_ACTIONS[learner.best(s)]! });
      }
  // Only moves it actually uses become classes (a model needs at least two).
  const used = RL_ACTIONS.filter((c) => rows.some((r) => r.y === c));
  const classes: string[] = used.length >= 2 ? [...used] : [...RL_ACTIONS];
  return {
    id,
    name,
    kind: 'classify',
    inputs: SENSOR_NAMES.map((n, i) => ({ name: n, pin: `A${i}` })),
    classes,
    rows,
  };
}

import { describe, expect, it } from 'vitest';
import { ARENA_W, collides, DataModelSchema, policyToDataModel, QLearner, rayDistance, RL_ACTIONS, sensorReadings, SENSOR_RANGE } from '../src/index.js';

describe('reinforcement learning arena', () => {
  it('measures distances to walls and boxes', () => {
    // Facing the right-hand wall from 20 cm away.
    expect(rayDistance([], ARENA_W - 20, 100, 0)).toBeCloseTo(20);
    // Nothing within range.
    expect(rayDistance([], 150, 100, 0)).toBe(SENSOR_RANGE);
    // A box 30 cm ahead.
    expect(rayDistance([{ x: 130, y: 90, w: 10, h: 20 }], 100, 100, 0)).toBeCloseTo(30);
    expect(collides([], { x: 2, y: 100, heading: 0 })).toBe(true);
    const [l, f, r] = sensorReadings([], { x: ARENA_W - 20, y: 100, heading: 0 });
    expect(f).toBeCloseTo(1 - 20 / SENSOR_RANGE);
    expect(l).toBeGreaterThan(0.3);
    expect(r).toBeCloseTo(l!);
  });

  it('learns to drive without crashing, and its driving becomes a model for the real car', () => {
    const learner = new QLearner(undefined, undefined, 7);
    learner.train(400);
    // Judge the learned driving with no random moves.
    let crashes = 0;
    let episodes = 0;
    while (episodes < 20) {
      const r = learner.step(false);
      if (r.ended) {
        episodes++;
        if (r.crashed) crashes++;
      }
    }
    expect(crashes).toBeLessThanOrEqual(4);
    const m = policyToDataModel(learner, 'model-1');
    expect(DataModelSchema.safeParse(m).success).toBe(true);
    expect(m.rows.length).toBeGreaterThan(100);
    expect(m.inputs.map((i) => i.pin)).toEqual(['A0', 'A1', 'A2']);
    // A wall within 15 cm ahead and a way out to one side: it learned to turn, not to keep going.
    const wallAhead = m.rows.filter((r) => r.x[1]! > 0.75 && Math.min(r.x[0]!, r.x[2]!) < 0.5).map((r) => r.y);
    expect(wallAhead.length).toBeGreaterThan(5);
    expect(wallAhead.every((y) => y !== 'forward')).toBe(true);
    // Nothing near: drive on.
    const clear = m.rows.filter((r) => r.x.every((v) => v < 0.3)).map((r) => r.y);
    expect(clear.every((y) => y === 'forward')).toBe(true);
    expect(RL_ACTIONS).toContain(m.rows[0]!.y);
  });
});

/**
 * How far the robot car's wheels have turned on the simulated chip (turns; negative = backwards),
 * counted in the chip's own time, millisecond by millisecond. The 3D car moves by these turns, so it
 * goes exactly as far as its wheel encoders say, however slowly the 3D view draws.
 */
export const carOdometer = {
  /** True while a compiled program drives the car on the simulated chip. */
  active: false,
  /** Which run this is (each run starts again from 0 turns). */
  run: 0,
  A: 0,
  B: 0,
  reset(active: boolean): void {
    this.active = active;
    if (active) this.run++;
    this.A = 0;
    this.B = 0;
  },
};

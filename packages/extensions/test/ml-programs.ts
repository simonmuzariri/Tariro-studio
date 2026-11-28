/** A trained soil model and a program using it, shared by the ML tests. */
import type { DataModel, WorkspaceJson } from '@tariro-studio/core';
import { block, forever, program, wait, workspace } from '../src/build.js';

/** "Is the soil dry?" from AO on A0 (as a share of full scale): a hand-made network that splits at 0.6. */
export const soilModel: DataModel = {
  id: 'soil',
  name: 'Soil',
  kind: 'classify',
  inputs: [{ name: 'soil', pin: 'A0' }],
  classes: ['wet', 'dry'],
  rows: [],
  trained: {
    kind: 'classify',
    classes: ['wet', 'dry'],
    mean: [0.6],
    scale: [0.2],
    // hidden 0 = relu(x), hidden 1 = relu(-x); the rest unused.
    w1: [1, -1, 0, 0, 0, 0, 0, 0],
    b1: [0, 0, 0, 0, 0, 0, 0, 0],
    w2: [-4, 4, 4, -4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    b2: [0, 0],
    accuracy: null,
    trainedAt: '2026-11-28T00:00:00Z',
  },
};

/** Brightness = 255 − 200 × light (a straight line). */
export const lightModel: DataModel = {
  id: 'light',
  name: 'Brightness',
  kind: 'predict',
  inputs: [{ name: 'light', pin: 'A1' }],
  degree: 1,
  rows: [],
  trained: { kind: 'predict', degree: 1, coefficients: [255, -200], r2: 1, trainedAt: '2026-11-28T00:00:00Z' },
};

export const mlWorkspace = (): WorkspaceJson =>
  workspace([
    program(
      forever(
        block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: block('ml_class', { fields: { MODEL: 'soil' } }) } }),
        block('controls_if', { inputs: { IF0: block('ml_class_is', { fields: { MODEL: 'soil', CLASS: 'dry' } }) }, do: { DO0: [block('io_digital_write', { fields: { PIN: '13', STATE: 'HIGH' } })] } }),
        block('io_pwm_write', { fields: { PIN: '9' }, inputs: { VALUE: block('ml_predict', { fields: { MODEL: 'light' } }) } }),
        wait(1),
      ),
    ),
  ]);

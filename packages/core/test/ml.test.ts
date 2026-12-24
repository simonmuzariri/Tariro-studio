/** Machine learning from board readings: a small classifier and a fitted curve. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
// Registers the gradients training needs (as the app's TensorFlow.js set-up does).
import '@tensorflow/tfjs-core/dist/register_all_gradients';
import { dataModelCpp, dataTrainingProblem, DataModelSchema, newDataModel, predictData, trainDataModel, type DataModel } from '../src/index.js';

beforeAll(async () => {
  await tf.setBackend('cpu');
});

/** Soil readings (AO, as a share of full scale) and a light reading, with what they meant. */
function soilModel(): DataModel {
  const m = newDataModel('classify', 1);
  m.name = 'plant';
  m.inputs = [
    { name: 'soil', pin: 'A0' },
    { name: 'light', pin: 'A1' },
  ];
  m.classes = ['wet', 'ok', 'dry'];
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.08;
  for (let i = 0; i < 15; i++) {
    m.rows.push({ x: [0.3 + r(), 0.5 + r() * 5], y: 'wet' });
    m.rows.push({ x: [0.6 + r(), 0.5 + r() * 5], y: 'ok' });
    m.rows.push({ x: [0.9 + r(), 0.5 + r() * 5], y: 'dry' });
  }
  return m;
}

describe('data models', () => {
  it('say what is missing before training', () => {
    const m = newDataModel('classify', 1);
    expect(dataTrainingProblem(m)).toMatch(/at least 3 readings for "Class 1"/);
    const p = newDataModel('predict', 2);
    expect(dataTrainingProblem(p)).toMatch(/at least 3 readings/);
  });

  it('classify: learns three soil states from two readings, and names new readings', async () => {
    const m = soilModel();
    m.trained = await trainDataModel(tf, m, { seed: 1 });
    expect(DataModelSchema.parse(m)).toBeTruthy(); // saved with the project as it is
    expect(m.trained.kind).toBe('classify');
    if (m.trained.kind === 'classify') expect(m.trained.accuracy).toBeGreaterThanOrEqual(0.8);
    expect(predictData(m.trained, [0.32, 0.4]).label).toBe('wet');
    expect(predictData(m.trained, [0.88, 0.6]).label).toBe('dry');
    expect(predictData(m.trained, [0.6, 0.5]).label).toBe('ok');
  }, 60_000);

  it('predict: fits a straight line exactly, and a curve when asked', async () => {
    const line = newDataModel('predict', 1);
    line.rows = [0, 0.25, 0.5, 0.75, 1].map((x) => ({ x: [x], y: 255 - 200 * x }));
    line.trained = await trainDataModel(tf, line);
    expect(predictData(line.trained, [0.4]).value).toBeCloseTo(175, 3);
    if (line.trained.kind === 'predict') expect(line.trained.r2).toBeCloseTo(1, 6);
    const curve = { ...newDataModel('predict', 2), degree: 2 };
    curve.rows = [0, 0.2, 0.4, 0.6, 0.8, 1].map((x) => ({ x: [x], y: 100 * x * x + 5 }));
    curve.trained = await trainDataModel(tf, curve);
    expect(predictData(curve.trained, [0.5]).value).toBeCloseTo(30, 3);
  });

  it('turns a trained model into C++ that reads its own pins', async () => {
    const m = soilModel();
    m.trained = await trainDataModel(tf, m, { seed: 1, epochs: 50 });
    const cpp = dataModelCpp(m, 1023);
    expect(cpp).toContain('int tml_plant_class()');
    expect(cpp).toContain('analogRead(A0) / 1023.0');
    expect(cpp).toContain('const char *tml_plant_names[3] = {"wet", "ok", "dry"};');
  }, 60_000);
});

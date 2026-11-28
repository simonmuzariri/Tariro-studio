/**
 * Machine learning from the board's own readings ("data models"): the learner records rows of
 * sensor readings, each with what it means, and trains a model that a block then uses on the board.
 *
 * - classify: "is the plant dry, OK or wet?" A small neural network (inputs → 8 hidden → classes)
 *   trained with TensorFlow.js on this computer.
 * - predict: "what brightness for this light level?" A line or a curve (a polynomial of degree 1–3
 *   in each input), fitted exactly by least squares, so the learner sees the fit on a chart.
 *
 * A model names its inputs as board pins; the blocks read those pins themselves. Analog readings
 * are kept as a share of the board's full scale (0–1), so a model taught on an Uno (0–1023) works on
 * an ESP32 (0–4095). The trained numbers go into the generated C++ and MicroPython, so the model
 * runs on the board without the computer.
 */
import { z } from 'zod';
import type * as TF from '@tensorflow/tfjs-core';

export const MAX_DATA_MODELS = 8;
export const MAX_DATA_INPUTS = 6;
export const MAX_DATA_ROWS = 500;
export const DATA_HIDDEN = 8;

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
/** A name usable in generated code and in a dropdown. */
const ModelName = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9 _-]{0,29}$/, 'Start with a letter; letters, numbers and spaces only (up to 30).');

export const DataInputSchema = z.object({
  /** What it measures, e.g. "light". */
  name: z.string().trim().min(1).max(30),
  /** The pin as in pin fields: "A0" (read as 0–1 of full scale) or "7" (read as 0 or 1). */
  pin: z.string().regex(/^(A\d{1,2}|\d{1,2})$/),
});
export type DataInput = z.infer<typeof DataInputSchema>;

export const DataRowSchema = z.object({
  x: z.array(z.number().finite()).min(1).max(MAX_DATA_INPUTS),
  /** classify: the class name; predict: the number. */
  y: z.union([z.string().trim().min(1).max(30), z.number().finite()]),
});
export type DataRow = z.infer<typeof DataRowSchema>;

const Floats = z.array(z.number().finite());
export const TrainedDataSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('classify'),
    classes: z.array(z.string()).min(2).max(8),
    mean: Floats,
    scale: Floats,
    /** [inputs × hidden], [hidden], [hidden × classes], [classes], row-major. */
    w1: Floats,
    b1: Floats,
    w2: Floats,
    b2: Floats,
    /** Share of held-back rows named correctly; null when there were too few to hold back. */
    accuracy: z.number().min(0).max(1).nullable(),
    trainedAt: z.string(),
  }),
  z.object({
    kind: z.literal('predict'),
    degree: z.number().int().min(1).max(3),
    /** bias, then for each input its x, x², … up to the degree. */
    coefficients: Floats,
    /** How much of the spread the fit explains (R², 0–1). */
    r2: z.number(),
    trainedAt: z.string(),
  }),
]);
export type TrainedData = z.infer<typeof TrainedDataSchema>;

export const DataModelSchema = z.object({
  id: Id,
  name: ModelName,
  kind: z.enum(['classify', 'predict']),
  inputs: z.array(DataInputSchema).min(1).max(MAX_DATA_INPUTS),
  /** classify: the classes the learner made (in order). */
  classes: z.array(z.string().trim().min(1).max(30)).max(8).optional(),
  /** predict: the curve's degree (1 = a straight line). */
  degree: z.number().int().min(1).max(3).optional(),
  rows: z.array(DataRowSchema).max(MAX_DATA_ROWS),
  trained: TrainedDataSchema.optional(),
});
export type DataModel = z.infer<typeof DataModelSchema>;

/** A model as a file, to reuse in another project: a data model or one of the camera/microphone models. */
export const ModelFileSchema = z.object({
  tariroModel: z.literal(1),
  kind: z.enum(['data', 'image', 'sound', 'gesture']),
  name: z.string().max(60),
  model: z.unknown(),
});
export type ModelFile = z.infer<typeof ModelFileSchema>;

export function newDataModel(kind: 'classify' | 'predict', n: number): DataModel {
  return kind === 'classify'
    ? { id: `model-${n}`, name: `Model ${n}`, kind, inputs: [{ name: 'reading', pin: 'A0' }], classes: ['Class 1', 'Class 2'], rows: [] }
    : { id: `model-${n}`, name: `Model ${n}`, kind, inputs: [{ name: 'reading', pin: 'A0' }], degree: 1, rows: [] };
}

/** Why a model cannot be trained yet (null when it can). */
export function dataTrainingProblem(m: DataModel): string | null {
  if (m.kind === 'classify') {
    const classes = m.classes ?? [];
    if (classes.length < 2) return 'Make at least two classes.';
    for (const c of classes) {
      const n = m.rows.filter((r) => r.y === c).length;
      if (n < 3) return `Record at least 3 readings for "${c}" (it has ${n}).`;
    }
    return null;
  }
  const n = m.rows.filter((r) => typeof r.y === 'number').length;
  const need = m.inputs.length * (m.degree ?? 1) + 2;
  if (n < need) return `Record at least ${need} readings with their numbers (it has ${n}).`;
  return null;
}

// ───────── classify: a small neural network ─────────

/** Seeded random numbers (mulberry32), for repeatable training in tests. */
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

export interface DataTrainOptions {
  epochs?: number;
  seed?: number;
  onEpoch?(progress: number, loss: number): void | Promise<void>;
}

/** Train a classify model (TensorFlow.js passed in) or fit a predict model (plain least squares). */
export async function trainDataModel(tf: typeof TF, m: DataModel, opts: DataTrainOptions = {}): Promise<TrainedData> {
  const problem = dataTrainingProblem(m);
  if (problem) throw new Error(problem);
  return m.kind === 'predict' ? fitPolynomial(m) : trainClassifier(tf, m, opts);
}

async function trainClassifier(tf: typeof TF, m: DataModel, opts: DataTrainOptions): Promise<TrainedData> {
  const classes = m.classes!;
  const d = m.inputs.length;
  const k = classes.length;
  const random = rng(opts.seed ?? Date.now());
  const rows = m.rows.filter((r) => typeof r.y === 'string' && classes.includes(r.y));
  // Standardise each input (readings in different ranges should count alike).
  const mean = Array.from({ length: d }, (_, i) => rows.reduce((s, r) => s + r.x[i]!, 0) / rows.length);
  const scale = Array.from({ length: d }, (_, i) => Math.sqrt(rows.reduce((s, r) => s + (r.x[i]! - mean[i]!) ** 2, 0) / rows.length) || 1);
  const norm = (x: number[]) => x.map((v, i) => (v - mean[i]!) / scale[i]!);
  // A fifth of each class held back (when it has 10 or more) to measure accuracy on unseen readings.
  const split = classes.flatMap((c, y) => {
    const mine = rows.filter((r) => r.y === c).sort(() => random() - 0.5);
    const hold = mine.length >= 10 ? Math.round(mine.length / 5) : 0;
    return mine.map((r, n) => ({ x: norm(r.x), y, test: n < hold }));
  });
  const epochs = opts.epochs ?? 300;
  const fit = async (data: typeof split, report: boolean) => {
    const x = tf.tensor2d(data.flatMap((r) => r.x), [data.length, d]);
    const y = tf.oneHot(tf.tensor1d(data.map((r) => r.y), 'int32'), k);
    const w1 = tf.variable(tf.randomNormal([d, DATA_HIDDEN], 0, Math.sqrt(2 / d), 'float32', Math.floor(random() * 1e9)));
    const b1 = tf.variable(tf.zeros([DATA_HIDDEN]));
    const w2 = tf.variable(tf.randomNormal([DATA_HIDDEN, k], 0, Math.sqrt(2 / DATA_HIDDEN), 'float32', Math.floor(random() * 1e9)));
    const b2 = tf.variable(tf.zeros([k]));
    const optimizer = tf.train.adam(0.03);
    for (let e = 0; e < epochs; e++) {
      const loss = optimizer.minimize(() => tf.losses.softmaxCrossEntropy(y, tf.add(tf.matMul(tf.relu(tf.add(tf.matMul(x, w1), b1)), w2), b2)) as TF.Scalar, true);
      if (report && opts.onEpoch && e % 10 === 9) await opts.onEpoch((e + 1) / epochs, loss ? (await loss.data())[0]! : 0);
      loss?.dispose();
    }
    const out = { w1: [...(await w1.data())], b1: [...(await b1.data())], w2: [...(await w2.data())], b2: [...(await b2.data())] };
    tf.dispose([x, y, w1, b1, w2, b2]);
    optimizer.dispose();
    return out;
  };
  let accuracy: number | null = null;
  const tests = split.filter((r) => r.test);
  if (tests.length && classes.every((_, y) => tests.some((t) => t.y === y))) {
    const trial = await fit(
      split.filter((r) => !r.test),
      false,
    );
    const right = tests.filter((t) => argmax(forward(trial, d, k, t.x)) === t.y).length;
    accuracy = right / tests.length;
  }
  const net = await fit(split, true);
  return { kind: 'classify', classes, mean, scale, ...net, accuracy, trainedAt: new Date().toISOString() };
}

function forward(n: { w1: number[]; b1: number[]; w2: number[]; b2: number[] }, d: number, k: number, x: number[]): number[] {
  const h = Array.from({ length: DATA_HIDDEN }, (_, j) => Math.max(0, x.reduce((s, v, i) => s + v * n.w1[i * DATA_HIDDEN + j]!, n.b1[j]!)));
  return Array.from({ length: k }, (_, c) => h.reduce((s, v, j) => s + v * n.w2[j * k + c]!, n.b2[c]!));
}
const argmax = (xs: number[]) => xs.reduce((best, v, i) => (v > xs[best]! ? i : best), 0);

// ───────── predict: least squares ─────────

/** bias, then x, x², … for each input. */
const terms = (x: number[], degree: number) => [1, ...x.flatMap((v) => Array.from({ length: degree }, (_, p) => v ** (p + 1)))];

function fitPolynomial(m: DataModel): TrainedData {
  const degree = m.degree ?? 1;
  const rows = m.rows.filter((r): r is { x: number[]; y: number } => typeof r.y === 'number');
  const A = rows.map((r) => terms(r.x, degree));
  const n = A[0]!.length;
  // Normal equations with a tiny ridge, so a curve through few points stays steady: (AᵀA + λI) c = Aᵀy.
  const M = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => A.reduce((s, a) => s + a[i]! * a[j]!, 0) + (i === j && i > 0 ? 1e-9 : 0)));
  const v = Array.from({ length: n }, (_, i) => A.reduce((s, a, r) => s + a[i]! * rows[r]!.y, 0));
  const coefficients = solve(M, v);
  const mean = rows.reduce((s, r) => s + r.y, 0) / rows.length;
  const ssTot = rows.reduce((s, r) => s + (r.y - mean) ** 2, 0);
  const ssRes = rows.reduce((s, r, i) => s + (r.y - dot(coefficients, A[i]!)) ** 2, 0);
  return { kind: 'predict', degree, coefficients, r2: ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1, trainedAt: new Date().toISOString() };
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);

/** Gaussian elimination with partial pivoting. */
function solve(M: number[][], v: number[]): number[] {
  const n = v.length;
  const a = M.map((row, i) => [...row, v[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    const pivot = a[c]![c]!;
    if (Math.abs(pivot) < 1e-12) throw new Error('These readings cannot make a curve: record readings at more different values.');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / pivot;
      for (let j = c; j <= n; j++) a[r]![j]! -= f * a[c]![j]!;
    }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}

// ───────── using a trained model ─────────

export interface DataPrediction {
  /** classify: the class; predict: undefined. */
  label?: string;
  /** classify: its confidence (0–1); predict: the number. */
  value: number;
}

/** What a trained model says for these readings (as the blocks read them: analog 0–1, digital 0/1). */
export function predictData(t: TrainedData, x: number[]): DataPrediction {
  if (t.kind === 'predict') return { value: dot(t.coefficients, terms(x, t.degree)) };
  const k = t.classes.length;
  const logits = forward(t, x.length, k, x.map((v, i) => (v - t.mean[i]!) / t.scale[i]!));
  const top = argmax(logits);
  const mx = Math.max(...logits);
  const ex = logits.map((l) => Math.exp(l - mx));
  return { label: t.classes[top]!, value: ex[top]! / ex.reduce((s, e) => s + e, 0) };
}

// ───────── code for the board ─────────

/** The identifier a model has in generated code. */
export const dataModelIdent = (m: Pick<DataModel, 'name'>) => `tml_${m.name.trim().replace(/[^A-Za-z0-9]+/g, '_').toLowerCase()}`;
const f = (v: number) => {
  const s = Number(v.toPrecision(7)).toString();
  return /[.e]/.test(s) ? s : `${s}.0`;
};

/** C++ for a trained model: its numbers, and a function that reads its pins and answers. */
export function dataModelCpp(m: DataModel, adcMax: number): string {
  const t = m.trained!;
  const id = dataModelIdent(m);
  const read = m.inputs.map((inp) => (/^A/.test(inp.pin) ? `analogRead(${inp.pin}) / ${f(adcMax)}` : `(digitalRead(${inp.pin}) == HIGH ? 1.0 : 0.0)`));
  const arr = (name: string, xs: number[]) => `const float ${id}_${name}[${xs.length}] = {${xs.map(f).join(', ')}};`;
  if (t.kind === 'predict')
    return [
      `// Machine learning: "${m.name}" predicts a number from ${m.inputs.map((i) => `${i.name} (${i.pin})`).join(', ')} (a curve of degree ${t.degree}).`,
      arr('c', t.coefficients),
      `float ${id}_predict() {`,
      `  float x[${m.inputs.length}] = {${read.join(', ')}};`,
      `  float y = ${id}_c[0];`,
      `  int k = 1;`,
      `  for (int i = 0; i < ${m.inputs.length}; i++) { float p = 1; for (int d = 0; d < ${t.degree}; d++) { p *= x[i]; y += ${id}_c[k++] * p; } }`,
      `  return y;`,
      `}`,
    ].join('\n');
  const d = m.inputs.length;
  const k = t.classes.length;
  return [
    `// Machine learning: "${m.name}" names what ${m.inputs.map((i) => `${i.name} (${i.pin})`).join(', ')} read${d === 1 ? 's' : ''}: ${t.classes.join(', ')}.`,
    arr('mean', t.mean),
    arr('scale', t.scale),
    arr('w1', t.w1),
    arr('b1', t.b1),
    arr('w2', t.w2),
    arr('b2', t.b2),
    `const char *${id}_names[${k}] = {${t.classes.map((c) => JSON.stringify(c)).join(', ')}};`,
    `int ${id}_class() {`,
    `  float x[${d}] = {${read.join(', ')}};`,
    `  float h[${DATA_HIDDEN}];`,
    `  for (int j = 0; j < ${DATA_HIDDEN}; j++) { float s = ${id}_b1[j]; for (int i = 0; i < ${d}; i++) s += (x[i] - ${id}_mean[i]) / ${id}_scale[i] * ${id}_w1[i * ${DATA_HIDDEN} + j]; h[j] = s > 0 ? s : 0; }`,
    `  int best = 0; float top = -1e30;`,
    `  for (int c = 0; c < ${k}; c++) { float s = ${id}_b2[c]; for (int j = 0; j < ${DATA_HIDDEN}; j++) s += h[j] * ${id}_w2[j * ${k} + c]; if (s > top) { top = s; best = c; } }`,
    `  return best;`,
    `}`,
  ].join('\n');
}

/** The same in MicroPython (pins as `Pin`/`ADC` objects the generated program already makes). */
export function dataModelPython(m: DataModel, readers: string[]): string {
  const t = m.trained!;
  const id = dataModelIdent(m);
  const list = (xs: number[]) => `[${xs.map(f).join(', ')}]`;
  if (t.kind === 'predict')
    return [
      `# Machine learning: "${m.name}" predicts a number (a curve of degree ${t.degree}).`,
      `${id}_c = ${list(t.coefficients)}`,
      `def ${id}_predict():`,
      `    x = [${readers.join(', ')}]`,
      `    y = ${id}_c[0]`,
      `    k = 1`,
      `    for v in x:`,
      `        p = 1.0`,
      `        for _ in range(${t.degree}):`,
      `            p *= v`,
      `            y += ${id}_c[k] * p`,
      `            k += 1`,
      `    return y`,
    ].join('\n');
  const d = m.inputs.length;
  const k = t.classes.length;
  return [
    `# Machine learning: "${m.name}" names what its inputs read: ${t.classes.join(', ')}.`,
    `${id}_mean = ${list(t.mean)}`,
    `${id}_scale = ${list(t.scale)}`,
    `${id}_w1 = ${list(t.w1)}`,
    `${id}_b1 = ${list(t.b1)}`,
    `${id}_w2 = ${list(t.w2)}`,
    `${id}_b2 = ${list(t.b2)}`,
    `${id}_names = ${JSON.stringify(t.classes)}`,
    `def ${id}_class():`,
    `    x = [${readers.join(', ')}]`,
    `    h = []`,
    `    for j in range(${DATA_HIDDEN}):`,
    `        s = ${id}_b1[j]`,
    `        for i in range(${d}):`,
    `            s += (x[i] - ${id}_mean[i]) / ${id}_scale[i] * ${id}_w1[i * ${DATA_HIDDEN} + j]`,
    `        h.append(s if s > 0 else 0)`,
    `    best, top = 0, -1e30`,
    `    for c in range(${k}):`,
    `        s = ${id}_b2[c]`,
    `        for j in range(${DATA_HIDDEN}):`,
    `            s += h[j] * ${id}_w2[j * ${k} + c]`,
    `        if s > top:`,
    `            best, top = c, s`,
    `    return best`,
  ].join('\n');
}

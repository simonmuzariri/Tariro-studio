/**
 * Machine learning blocks: use a model the learner trained on the board's own readings (the ML
 * panel). Each block reads the model's pins itself, so it works in the simulator, in live mode and
 * in the uploaded program (the trained numbers are written into the C++ or MicroPython).
 */
import { dataModelCpp, dataModelIdent, dataModelPython, nodeOfPinField, ORDER, predictData, PY, type DataModel, type EmitContext, type Emitter, type ExtensionManifest, type LiveContext, type LiveHandler } from '@tariro-studio/core';
import { imp } from './micropython.js';

const STYLE = 'ml_blocks';

/** The models the open project has, for the blocks' dropdowns (the app keeps this up to date). */
export const mlContext: { models: readonly DataModel[] } = { models: [] };

const modelField = (kind: DataModel['kind']) => ({ type: 'field_tariro_model', name: 'MODEL', modelKind: kind });

const blocks: ExtensionManifest['blocks'] = [
  {
    type: 'ml_class_is',
    json: {
      type: 'ml_class_is',
      message0: '%1 sees %2 ?',
      args0: [modelField('classify'), { type: 'field_tariro_model_class', name: 'CLASS' }],
      output: 'Boolean',
      style: STYLE,
      tooltip: 'True when the model names what its sensors read as this class.',
    },
  },
  {
    type: 'ml_class',
    json: {
      type: 'ml_class',
      message0: 'class from %1',
      args0: [modelField('classify')],
      output: 'String',
      style: STYLE,
      tooltip: 'The class the model names for what its sensors read now.',
    },
  },
  {
    type: 'ml_predict',
    json: {
      type: 'ml_predict',
      message0: 'prediction from %1',
      args0: [modelField('predict')],
      output: 'Number',
      style: STYLE,
      tooltip: 'The number the model predicts from what its sensors read now.',
    },
  },
];

/** The trained model a block names, or a warning and nothing. */
function trainedModel(ctx: EmitContext, kind: DataModel['kind']): DataModel | undefined {
  const m = ctx.options.dataModels?.find((x) => x.id === ctx.field('MODEL'));
  if (!m || m.kind !== kind) ctx.warn('Choose a model in this block (make one in Machine learning).');
  else if (!m.trained) ctx.warn(`The model "${m.name}" is not trained yet: train it in Machine learning.`);
  else return m;
  return undefined;
}

const adcMax = (ctx: EmitContext) => (ctx.board.family === 'avr' || ctx.board.family === 'esp8266' ? 1023 : 4095);

/** C++: the model's function, once. */
function cppModel(ctx: EmitContext, m: DataModel): string {
  ctx.contribute({ section: 'functions', key: `ml:${m.id}`, code: dataModelCpp(m, adcMax(ctx)), priority: 20 });
  return dataModelIdent(m);
}

const emitters: Record<string, Emitter> = {
  ml_class_is: {
    kind: 'value',
    type: 'boolean',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'classify');
      if (!m) return ['false', ORDER.ATOMIC];
      const index = (m.trained as { classes: string[] }).classes.indexOf(ctx.field('CLASS'));
      return [`(${cppModel(ctx, m)}_class() == ${index})`, ORDER.ATOMIC];
    },
  },
  ml_class: {
    kind: 'value',
    type: 'string',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'classify');
      if (!m) return ['String("")', ORDER.ATOMIC];
      const id = cppModel(ctx, m);
      return [`String(${id}_names[${id}_class()])`, ORDER.ATOMIC];
    },
  },
  ml_predict: {
    kind: 'value',
    type: 'number',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'predict');
      if (!m) return ['0', ORDER.ATOMIC];
      return [`${cppModel(ctx, m)}_predict()`, ORDER.ATOMIC];
    },
  },
};

/** MicroPython: each input read as the model was taught (analog 0–1 of full scale, digital 0/1). */
function pyModel(ctx: EmitContext, m: DataModel): string {
  imp(ctx, 'from machine import ADC, Pin');
  const readers = m.inputs.map((inp) => {
    const node = nodeOfPinField(ctx.board, inp.pin) ?? 'D0';
    const gpio = node.slice(1);
    return /^A/.test(inp.pin) ? `ADC(Pin(${gpio})).read_u16() / 65535` : `Pin(${gpio}, Pin.IN).value()`;
  });
  ctx.contribute({ section: 'functions', key: `ml:${m.id}`, code: dataModelPython(m, readers), priority: 20 });
  return dataModelIdent(m);
}

const pyEmitters: Record<string, Emitter> = {
  ml_class_is: {
    kind: 'value',
    type: 'boolean',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'classify');
      if (!m) return ['False', PY.ATOMIC];
      const index = (m.trained as { classes: string[] }).classes.indexOf(ctx.field('CLASS'));
      return [`(${pyModel(ctx, m)}_class() == ${index})`, PY.ATOMIC];
    },
  },
  ml_class: {
    kind: 'value',
    type: 'string',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'classify');
      if (!m) return ['""', PY.ATOMIC];
      const id = pyModel(ctx, m);
      return [`${id}_names[${id}_class()]`, PY.ATOMIC];
    },
  },
  ml_predict: {
    kind: 'value',
    type: 'number',
    emit: (ctx) => {
      const m = trainedModel(ctx, 'predict');
      if (!m) return ['0', PY.ATOMIC];
      return [`${pyModel(ctx, m)}_predict()`, PY.ATOMIC];
    },
  },
};

// ───────── the simulator and live mode ─────────

async function liveModel(ctx: LiveContext, kind: DataModel['kind']): Promise<{ m: DataModel; x: number[] }> {
  const m = ctx.dataModels.find((x) => x.id === ctx.field('MODEL'));
  if (!m || m.kind !== kind) ctx.fail('Choose a model in this block (make one in Machine learning).');
  if (!m.trained) ctx.fail(`The model "${m.name}" is not trained yet: train it in Machine learning.`);
  const full = ctx.board.family === 'avr' || ctx.board.family === 'esp8266' ? 1023 : 4095;
  const x: number[] = [];
  for (const inp of m.inputs) {
    const a = /^A(\d+)$/.exec(inp.pin);
    if (a) x.push((await ctx.io.analogRead(Number(a[1]))) / full);
    else x.push((await ctx.io.digitalRead(Number(inp.pin), false)) ? 1 : 0);
  }
  return { m, x };
}

const value = (run: (ctx: LiveContext) => Promise<boolean | number | string>): LiveHandler => ({ kind: 'value', run });

export const mlLive: Record<string, LiveHandler> = {
  ml_class_is: value(async (ctx) => {
    const { m, x } = await liveModel(ctx, 'classify');
    return predictData(m.trained!, x).label === ctx.field('CLASS');
  }),
  ml_class: value(async (ctx) => {
    const { m, x } = await liveModel(ctx, 'classify');
    return predictData(m.trained!, x).label ?? '';
  }),
  ml_predict: value(async (ctx) => {
    const { m, x } = await liveModel(ctx, 'predict');
    return predictData(m.trained!, x).value;
  }),
};

export const mlExtension: ExtensionManifest = {
  id: 'ml',
  name: 'Machine learning',
  version: '0.1.0',
  category: 'ml',
  kits: ['Starter', 'Robotics', 'IoT'],
  description: 'Teach a model from your sensors’ readings, then let your program name what it senses or predict a number.',
  boards: '*',
  blocks,
  emitters: { arduino: emitters, micropython: pyEmitters },
  live: mlLive,
  toolbox: [
    {
      id: 'ml',
      name: 'Machine learning',
      style: 'ml_category',
      contents: [
        { kind: 'label', text: 'Train models in Machine learning (the ML button)' },
        { kind: 'block', type: 'ml_class_is' },
        { kind: 'block', type: 'ml_class' },
        { kind: 'block', type: 'ml_predict' },
      ],
    },
  ],
};

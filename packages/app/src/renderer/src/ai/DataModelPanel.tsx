import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DataModelSchema,
  dataTrainingProblem,
  ImageModelSchema,
  MAX_DATA_INPUTS,
  MAX_DATA_MODELS,
  MAX_DATA_ROWS,
  ModelFileSchema,
  newDataModel,
  predictData,
  trainDataModel,
  type BoardDefinition,
  type DataModel,
  type ImageModel,
  type LiveBoard,
  type ModelFile,
} from '@tariro-studio/core';
import { Brain, Camera, Download, LoaderCircle, Plus, Trash2, Upload, X, Zap } from '../ui/icons';
import { remoteBoard } from '../hardware/useLive';
import { phoneLink } from './phoneLink';
import { loadTf } from './tf';

/** Camera and microphone models, to save and reuse in another project too. */
type OtherKind = 'image' | 'sound' | 'gesture';

interface Props {
  models: DataModel[];
  onChange(models: DataModel[]): void;
  board: BoardDefinition;
  /** The simulated board (the workbench circuit), always there. */
  simulator: LiveBoard;
  /** The port of the board on USB, if one is chosen. */
  port: string | null;
  /** Why the board cannot be read now (live mode or Stage mode using the link). */
  boardBusy?: string | undefined;
  others: Partial<Record<OtherKind, ImageModel | undefined>>;
  onImportOther(kind: OtherKind, model: ImageModel): void;
  /** Open reinforcement learning (a simulated car that learns by trial and error). */
  onOpenRl(): void;
  onClose(): void;
}

/** How often the readings are taken (and recorded while a button is held). */
const READ_MS = 150;
const OTHER_NAMES: Record<OtherKind, string> = { image: 'camera model', sound: 'sound model', gesture: 'gesture model' };
const stamp = () => new Date().toISOString().slice(0, 10);

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

/** A model's readings as the blocks read them: analog as 0–1 of full scale, digital as 0 or 1. */
async function readInputs(io: LiveBoard, board: BoardDefinition, m: DataModel): Promise<number[]> {
  const full = board.family === 'avr' || board.family === 'esp8266' ? 1023 : 4095;
  const x: number[] = [];
  for (const inp of m.inputs) {
    const a = /^A(\d+)$/.exec(inp.pin);
    if (a) x.push((await io.analogRead(Number(a[1]))) / full);
    else x.push((await io.digitalRead(Number(inp.pin), false)) ? 1 : 0);
  }
  return x;
}

async function saveFile(file: ModelFile): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  const name = `${file.name.replace(/[^A-Za-z0-9 _-]+/g, '').trim() || 'model'}-${stamp()}.tariromodel`;
  const r = await window.studio.media.save(name, bytes);
  if (!r) return '';
  return 'error' in r ? `Not saved: ${r.error}` : `Saved ${r.path}`;
}

/**
 * Machine learning on the board's own sensors: models that name what the sensors read (classify)
 * or predict a number from them (predict). Readings come from the simulator's workbench or the
 * real board over USB; the learner labels them, trains on this computer, and the blocks then use
 * the trained model in the simulator, live mode and the uploaded program. Models (these and the
 * camera/microphone ones) can be saved to a .tariromodel file and opened in another project.
 */
export default function DataModelPanel({ models, onChange, board, simulator, port, boardBusy, others, onImportOther, onOpenRl, onClose }: Props) {
  const [selected, setSelected] = useState<string | null>(models[0]?.id ?? null);
  const model = models.find((m) => m.id === selected) ?? models[0];
  const [source, setSource] = useState<'sim' | 'board'>('sim');
  const [note, setNote] = useState('');
  const [reading, setReading] = useState<number[] | null>(null);
  const [recording, setRecording] = useState<string | number | null>(null);
  const [target, setTarget] = useState('0');
  const [training, setTraining] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef({ models, onChange, model });
  useLayoutEffect(() => {
    latest.current = { models, onChange, model };
  });

  const update = (m: DataModel) => onChange(models.map((x) => (x.id === m.id ? m : x)));
  /** Any change to what the model learns from makes the trained numbers stale. */
  const edit = (m: DataModel) => {
    const { trained: _old, ...rest } = m;
    void _old;
    update(rest);
  };

  // The real board: the live-mode link, held while the panel reads from it. Its state is worked
  // out from which port the link is for, so switching away and back starts afresh.
  const wanted = source === 'board' && port && !boardBusy ? port : null;
  const [linked, setLinked] = useState<{ port: string; ok: boolean } | null>(null);
  const boardLink: 'off' | 'connecting' | 'on' = !wanted ? 'off' : linked?.port !== wanted ? 'connecting' : linked.ok ? 'on' : 'off';
  useEffect(() => {
    if (!wanted) return;
    let open = true;
    void window.studio.live.connect(wanted).then((r) => {
      if (!open) return;
      setLinked({ port: wanted, ok: r.ok });
      if (!r.ok) setNote(r.message);
    });
    return () => {
      open = false;
      void window.studio.live.disconnect(true);
      setLinked(null);
    };
  }, [wanted]);

  const recordingRef = useRef({ recording });
  useLayoutEffect(() => {
    recordingRef.current = { recording };
  });
  // Read the model's inputs a few times a second; while a record button is held, keep each reading.
  const io = source === 'sim' ? simulator : boardLink === 'on' ? remoteBoard : null;
  useEffect(() => {
    if (!model || !io) return;
    let busy = false;
    const t = setInterval(() => {
      if (busy) return;
      busy = true;
      void readInputs(io, board, model)
        .then((x) => {
          setReading(x);
          const { recording: label } = recordingRef.current;
          const cur = latest.current.model;
          if (label === null || !cur || cur.id !== model.id || cur.rows.length >= MAX_DATA_ROWS) return;
          const { trained: _old, ...rest } = cur;
          void _old;
          const next = { ...rest, rows: [...cur.rows, { x, y: label }] };
          latest.current.model = next;
          latest.current.onChange(latest.current.models.map((m) => (m.id === next.id ? next : m)));
        })
        .catch((e: unknown) => setNote(e instanceof Error ? e.message : String(e)))
        .finally(() => (busy = false));
    }, READ_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads restart when the inputs change, not on every row
  }, [io, board, model?.id, JSON.stringify(model?.inputs)]);

  useEffect(() => {
    if (recording === null) return;
    const stop = () => setRecording(null);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [recording]);

  const add = (kind: 'classify' | 'predict') => {
    let n = 1;
    while (models.some((m) => m.id === `model-${n}` || m.name === `Model ${n}`)) n++;
    const m = newDataModel(kind, n);
    onChange([...models, m]);
    setSelected(m.id);
  };

  const train = async () => {
    if (!model) return;
    setTraining(true);
    setTrainError(null);
    try {
      const tf = await loadTf();
      const trained = await trainDataModel(tf, model);
      const cur = latest.current.models.find((m) => m.id === model.id);
      if (cur) latest.current.onChange(latest.current.models.map((m) => (m.id === model.id ? { ...cur, trained } : m)));
    } catch (e) {
      setTrainError(e instanceof Error ? e.message : String(e));
    } finally {
      setTraining(false);
    }
  };

  const importFile = async (file: File) => {
    try {
      const parsed = ModelFileSchema.parse(JSON.parse(await file.text()));
      if (parsed.kind === 'data') {
        const m = DataModelSchema.parse(parsed.model);
        if (models.length >= MAX_DATA_MODELS) throw new Error(`A project has at most ${MAX_DATA_MODELS} models.`);
        // A new id (and name, if taken), so it never replaces a model the project has.
        let n = 1;
        while (models.some((x) => x.id === `model-${n}`)) n++;
        let name = m.name;
        for (let i = 2; models.some((x) => x.name === name); i++) name = `${m.name.slice(0, 26)} ${i}`;
        const added = { ...m, id: `model-${n}`, name };
        onChange([...models, added]);
        setSelected(added.id);
        setNote(`Opened the model "${name}".`);
      } else {
        onImportOther(parsed.kind, ImageModelSchema.parse(parsed.model));
        setNote(`Opened the ${OTHER_NAMES[parsed.kind]} "${parsed.name}" (it replaces this project's ${OTHER_NAMES[parsed.kind]}).`);
      }
    } catch (e) {
      setNote(`That file is not a Tariro model: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
  };

  const problem = model ? dataTrainingProblem(model) : null;
  const trained = model?.trained;
  const shownReading = io ? reading : null;
  const now = trained && shownReading && shownReading.length === model!.inputs.length ? predictData(trained, shownReading) : null;
  const pins = [...board.pins.analog, ...board.pins.digital.map(String)];
  const sourceNote =
    source === 'board'
      ? !port
        ? 'Choose the board’s port (the USB button) to read its sensors.'
        : boardBusy
          ? boardBusy
          : boardLink === 'connecting'
            ? 'Connecting to the board…'
            : boardLink === 'off'
              ? 'The board is not connected.'
              : ''
      : 'Readings come from the parts on the workbench (move a slider or a light level there, or an obstacle in front of a robot car’s sensors).';

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal ai-panel ml-panel" role="dialog" aria-label="Machine learning" data-testid="ml-panel">
        <header className="ai-head">
          <h2>
            <Brain className="icon" aria-hidden="true" />
            Machine learning
          </h2>
          <p>Teach a model from your sensors’ readings. Your program’s Machine learning blocks then use it, in the simulator, live and on the board.</p>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close" data-testid="ml-close">
            <X className="icon" />
          </button>
        </header>
        <div className="ai-body ml-body">
          <nav className="ml-models" aria-label="Models">
            {models.map((m) => (
              <button key={m.id} type="button" className={`ml-model${m.id === model?.id ? ' on' : ''}`} onClick={() => setSelected(m.id)} data-testid={`ml-model-${m.id}`}>
                <b>{m.name}</b>
                <span>
                  {m.kind === 'classify' ? 'names a class' : 'predicts a number'} · {m.trained ? 'trained' : 'not trained'}
                </span>
              </button>
            ))}
            {models.length < MAX_DATA_MODELS && (
              <>
                <button type="button" className="btn plain ai-add" onClick={() => add('classify')} data-testid="ml-add-classify">
                  <Plus className="icon sm" aria-hidden="true" />
                  Name what sensors read
                </button>
                <button type="button" className="btn plain ai-add" onClick={() => add('predict')} data-testid="ml-add-predict">
                  <Plus className="icon sm" aria-hidden="true" />
                  Predict a number
                </button>
              </>
            )}
            <button type="button" className="btn small ml-rl" onClick={onOpenRl} data-tip="A simulated Tariro car learns to drive by trial and error" data-testid="ml-open-rl">
              <Zap className="icon sm" aria-hidden="true" />
              Reinforcement learning
            </button>
            <button type="button" className="btn small ml-rl" onClick={() => phoneLink.show(true)} data-tip="Link a phone's camera to this computer (Wi-Fi, hotspot or the internet)" data-testid="ml-open-phone">
              <Camera className="icon sm" aria-hidden="true" />
              Phone camera
            </button>
            <div className="ml-files">
              <button type="button" className="btn small" onClick={() => fileInput.current?.click()} data-testid="ml-import">
                <Upload className="icon sm" aria-hidden="true" />
                Open a model file
              </button>
              {(Object.keys(OTHER_NAMES) as OtherKind[]).map(
                (k) =>
                  others[k]?.trained && (
                    <button key={k} type="button" className="btn small ghost" onClick={() => void saveFile({ tariroModel: 1, kind: k, name: `${OTHER_NAMES[k]}`, model: others[k] }).then(setNote)} data-testid={`ml-export-${k}`}>
                      <Download className="icon sm" aria-hidden="true" />
                      Save the {OTHER_NAMES[k]}
                    </button>
                  ),
              )}
              <input
                ref={fileInput}
                type="file"
                accept=".tariromodel,application/json"
                hidden
                data-testid="ml-import-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importFile(f);
                }}
              />
            </div>
          </nav>

          {model ? (
            <div className="ml-edit" data-testid="ml-edit">
              <div className="ml-row">
                <label>
                  Name
                  <input
                    value={model.name}
                    maxLength={30}
                    onChange={(e) => DataModelSchema.shape.name.safeParse(e.target.value).success && update({ ...model, name: e.target.value })}
                    data-testid="ml-name"
                  />
                </label>
                {model.kind === 'predict' && (
                  <label>
                    Curve
                    <select value={model.degree ?? 1} onChange={(e) => edit({ ...model, degree: Number(e.target.value) })} data-testid="ml-degree">
                      <option value={1}>straight line</option>
                      <option value={2}>curve (x²)</option>
                      <option value={3}>curve (x³)</option>
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="btn small ghost icon-only"
                  onClick={() => {
                    onChange(models.filter((m) => m.id !== model.id));
                    setSelected(null);
                  }}
                  aria-label={`Delete ${model.name}`}
                  data-tip="Delete this model"
                  data-testid="ml-delete"
                >
                  <Trash2 className="icon sm" />
                </button>
              </div>

              <h3>Sensors it learns from</h3>
              <ul className="ml-inputs">
                {model.inputs.map((inp, i) => (
                  <li key={i}>
                    <input
                      value={inp.name}
                      maxLength={30}
                      aria-label="What it measures"
                      onChange={(e) => e.target.value.trim() && update({ ...model, inputs: model.inputs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                      data-testid={`ml-input-name-${i}`}
                    />
                    <select
                      value={inp.pin}
                      aria-label="Pin"
                      onChange={(e) => edit({ ...model, inputs: model.inputs.map((x, j) => (j === i ? { ...x, pin: e.target.value } : x)), rows: [] })}
                      data-testid={`ml-input-pin-${i}`}
                    >
                      {pins.map((p) => (
                        <option key={p} value={p}>
                          {/^A/.test(p) ? `${p} (analog)` : `pin ${board.pins.labels?.[p] ?? p} (on/off)`}
                        </option>
                      ))}
                    </select>
                    <output data-testid={`ml-reading-${i}`}>{shownReading?.[i] !== undefined ? fmt(shownReading[i]!) : '–'}</output>
                    {model.inputs.length > 1 && (
                      <button type="button" className="btn ghost icon-only small" aria-label={`Remove ${inp.name}`} onClick={() => edit({ ...model, inputs: model.inputs.filter((_, j) => j !== i), rows: [] })}>
                        <X className="icon sm" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {model.inputs.length < MAX_DATA_INPUTS && (
                <button
                  type="button"
                  className="btn plain small"
                  onClick={() => edit({ ...model, inputs: [...model.inputs, { name: `reading ${model.inputs.length + 1}`, pin: board.pins.analog[model.inputs.length] ?? 'A0' }], rows: [] })}
                  data-testid="ml-add-input"
                >
                  <Plus className="icon sm" aria-hidden="true" />
                  Add a sensor
                </button>
              )}
              {model.rows.length > 0 && <p className="ai-note">Changing a sensor’s pin clears the readings.</p>}

              <h3>Readings from</h3>
              <div className="ml-source seg" role="radiogroup" aria-label="Readings from">
                <button type="button" role="radio" aria-checked={source === 'sim'} className={source === 'sim' ? 'on' : ''} onClick={() => setSource('sim')} data-testid="ml-source-sim">
                  Simulator
                </button>
                <button type="button" role="radio" aria-checked={source === 'board'} className={source === 'board' ? 'on' : ''} onClick={() => setSource('board')} data-testid="ml-source-board">
                  Board on USB
                </button>
              </div>
              {sourceNote && <p className="ai-note">{sourceNote}</p>}

              <h3>{model.kind === 'classify' ? 'Classes' : 'Teach it numbers'}</h3>
              {model.kind === 'classify' ? (
                <ul className="ml-classes">
                  {(model.classes ?? []).map((c, i) => (
                    <li key={i} className={recording === c ? 'recording' : ''}>
                      <input
                        value={c}
                        maxLength={30}
                        aria-label="Class name"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (!v.trim() || model.classes!.some((x, j) => j !== i && x === v)) return;
                          edit({ ...model, classes: model.classes!.map((x, j) => (j === i ? v : x)), rows: model.rows.map((r) => (r.y === c ? { ...r, y: v } : r)) });
                        }}
                        data-testid={`ml-class-${i}`}
                      />
                      <span className="ai-count" data-testid={`ml-count-${i}`}>
                        {model.rows.filter((r) => r.y === c).length} readings
                      </span>
                      <button type="button" className="btn small record" disabled={!shownReading} onPointerDown={() => setRecording(c)} data-tip="Hold down while the sensors read this class" data-testid={`ml-record-${i}`}>
                        {recording === c ? 'Recording…' : 'Hold to record'}
                      </button>
                      {model.classes!.length > 2 && (
                        <button type="button" className="btn ghost icon-only small" aria-label={`Delete ${c}`} onClick={() => edit({ ...model, classes: model.classes!.filter((x) => x !== c), rows: model.rows.filter((r) => r.y !== c) })}>
                          <Trash2 className="icon sm" />
                        </button>
                      )}
                    </li>
                  ))}
                  {(model.classes ?? []).length < 8 && (
                    <li>
                      <button
                        type="button"
                        className="btn plain small"
                        onClick={() => {
                          let i = (model.classes ?? []).length + 1;
                          while (model.classes!.includes(`Class ${i}`)) i++;
                          edit({ ...model, classes: [...(model.classes ?? []), `Class ${i}`] });
                        }}
                        data-testid="ml-add-class"
                      >
                        <Plus className="icon sm" aria-hidden="true" />
                        Add a class
                      </button>
                    </li>
                  )}
                </ul>
              ) : (
                <div className="ml-number">
                  <label>
                    The right answer now
                    <input type="number" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="ml-target" />
                  </label>
                  <button
                    type="button"
                    className="btn small record"
                    disabled={!shownReading || !Number.isFinite(Number(target)) || target.trim() === ''}
                    onPointerDown={() => setRecording(Number(target))}
                    data-tip="Hold down to record the readings with this number"
                    data-testid="ml-record-number"
                  >
                    {recording !== null ? 'Recording…' : 'Hold to record'}
                  </button>
                  <span className="ai-count">{model.rows.length} readings</span>
                </div>
              )}
              {model.rows.length > 0 && (
                <details className="ml-rows">
                  <summary>
                    All {model.rows.length} readings{' '}
                    <button type="button" className="btn small ghost" onClick={() => edit({ ...model, rows: [] })} data-testid="ml-clear">
                      Clear all
                    </button>
                  </summary>
                  <table>
                    <thead>
                      <tr>
                        {model.inputs.map((inp, i) => (
                          <th key={i}>{inp.name}</th>
                        ))}
                        <th>{model.kind === 'classify' ? 'class' : 'number'}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {model.rows.map((r, i) => (
                        <tr key={i}>
                          {r.x.map((v, j) => (
                            <td key={j}>{fmt(v)}</td>
                          ))}
                          <td>{String(r.y)}</td>
                          <td>
                            <button type="button" className="btn ghost icon-only small" aria-label="Delete this reading" onClick={() => edit({ ...model, rows: model.rows.filter((_, j) => j !== i) })}>
                              <X className="icon sm" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </div>
          ) : (
            <div className="ml-edit ml-empty">
              <p>Make a model: one that names what the sensors read (wet or dry soil, a wall ahead or not, which way to steer), or one that predicts a number from them (a distance, a temperature).</p>
            </div>
          )}

          <div className="ai-train ml-train">
            {model && (
              <>
                <button type="button" className="btn primary" onClick={() => void train()} disabled={!!problem || training} data-tip={problem ?? 'Train the model on this computer'} data-testid="ml-train">
                  {training ? <LoaderCircle className="icon spin" aria-hidden="true" /> : <Zap className="icon" aria-hidden="true" />}
                  {training ? 'Training…' : trained ? 'Train again' : 'Train model'}
                </button>
                <p className="ai-note" data-testid="ml-train-note">
                  {trainError ??
                    (training
                      ? 'Learning from your readings…'
                      : trained
                        ? trained.kind === 'classify'
                          ? trained.accuracy === null
                            ? `Trained on ${model.rows.length} readings. Record 10 or more for each class and it also tests itself on readings it has not seen.`
                            : `Trained. On readings it had not seen, it was right ${Math.round(trained.accuracy * 100)} % of the time.`
                          : `Trained. The ${trained.degree === 1 ? 'line' : 'curve'} explains ${Math.round(Math.max(0, trained.r2) * 100)} % of how the numbers vary.`
                        : (problem ?? 'Ready to train.'))}
                </p>
                {trained && (
                  <div className="ml-now" data-testid="ml-prediction">
                    <span>Now it says</span>
                    <b>{now ? (now.label !== undefined ? `${now.label} (${Math.round(now.value * 100)} %)` : fmt(now.value)) : '–'}</b>
                  </div>
                )}
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void saveFile({ tariroModel: 1, kind: 'data', name: model.name, model }).then(setNote)}
                  data-tip="Save this model to a file, to use it in another project"
                  data-testid="ml-export"
                >
                  <Download className="icon sm" aria-hidden="true" />
                  Save to a file
                </button>
              </>
            )}
            {note && (
              <p className="ai-note" role="status" data-testid="ml-note">
                {note}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}


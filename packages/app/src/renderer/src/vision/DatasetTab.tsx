import { useEffect, useRef, useState } from 'react';
import {
  DATASET_IMAGE_SIZE,
  datasetProblem,
  datasetToYoloZip,
  emptyDataset,
  encodeEmbedding,
  loadClassifier,
  MAX_DATASET_CLASSES,
  MAX_DATASET_IMAGES,
  MAX_SAMPLES_PER_CLASS,
  splitFor,
  trainImageModel,
  type Dataset,
  type DatasetBox,
  type DatasetImage,
  type ImageModel,
} from '@tariro-studio/core';
import { Camera, LoaderCircle, Plus, Trash2, Upload, X, Zap } from '../ui/icons';
import { camera, useCamera } from '../ai/camera';
import { loadVision, thumbnail } from '../ai/vision';

interface Props {
  dataset: Dataset | undefined;
  onChange(d: Dataset): void;
  /** The trained camera model (the project's), from this dataset. */
  onTrained(model: ImageModel): void;
}

let nextId = Date.now();
const newId = () => `img-${(nextId++).toString(36)}`;

/** A picture (camera, file) as a JPEG data URL no bigger than DATASET_IMAGE_SIZE on its longer side. */
function toJpeg(src: CanvasImageSource, w: number, h: number): { src: string; width: number; height: number } {
  const s = Math.min(1, DATASET_IMAGE_SIZE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return { src: c.toDataURL('image/jpeg', 0.82), width: c.width, height: c.height };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be read.'));
    img.src = src;
  });

/** A square canvas of the picture or of one box in it (what the image model looks at). */
async function cropOf(img: DatasetImage, box?: DatasetBox): Promise<HTMLCanvasElement> {
  const el = await loadImage(img.src);
  const c = document.createElement('canvas');
  c.width = c.height = 224;
  const g = c.getContext('2d')!;
  if (box) {
    const bx = box.x * el.width;
    const by = box.y * el.height;
    const side = Math.max(box.w * el.width, box.h * el.height) * 1.1;
    g.drawImage(el, bx + (box.w * el.width) / 2 - side / 2, by + (box.h * el.height) / 2 - side / 2, side, side, 0, 0, 224, 224);
  } else g.drawImage(el, 0, 0, 224, 224);
  return c;
}

/** The examples a picture gives a class: each box of that class, or the whole picture. */
const examplesOf = (img: DatasetImage, cls: string): Array<DatasetBox | undefined> => (img.boxes.length ? img.boxes.filter((b) => b.label === cls) : img.label === cls ? [undefined] : []);

/**
 * Tariro Vision's dataset: capture pictures from the camera (one, or several a second while held),
 * add them from files or the phone's gallery, label each, draw boxes round objects, keep some for
 * testing; then train the project's camera model from it, or export it for YOLO.
 */
export default function DatasetTab({ dataset: given, onChange, onTrained }: Props) {
  const d = given ?? emptyDataset();
  const cam = useCamera();
  const [cls, setCls] = useState(d.classes[0] ?? '');
  const [filter, setFilter] = useState<'all' | 'unlabelled' | string>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const latest = useRef({ d, onChange });
  useEffect(() => {
    latest.current = { d, onChange };
  });

  const add = (pics: Array<{ src: string; width: number; height: number }>) => {
    const cur = latest.current.d;
    const room = MAX_DATASET_IMAGES - cur.images.length;
    if (room <= 0) {
      setNote(`A dataset holds at most ${MAX_DATASET_IMAGES} pictures.`);
      return;
    }
    const images = pics.slice(0, room).map((p, i): DatasetImage => ({ id: newId(), ...p, label: cls || null, boxes: [], split: splitFor(cur.images.length + i) }));
    latest.current.onChange({ ...cur, images: [...cur.images, ...images] });
  };

  const capture = () => {
    if (!camera.ready) return;
    const src = camera.source;
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
    const h = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
    add([toJpeg(src, w, h)]);
  };

  // Hold to capture: four pictures a second.
  useEffect(() => {
    if (!holding) return;
    const t = setInterval(capture, 250);
    const stop = () => setHolding(false);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      clearInterval(t);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- capture reads the latest dataset through a ref
  }, [holding]);

  const upload = async (list: FileList) => {
    const pics: Array<{ src: string; width: number; height: number }> = [];
    for (const f of [...list].filter((x) => x.type.startsWith('image/'))) {
      try {
        const bmp = await createImageBitmap(f);
        pics.push(toJpeg(bmp, bmp.width, bmp.height));
        bmp.close();
      } catch {
        setNote(`${f.name} could not be read as a picture.`);
      }
    }
    add(pics);
    if (pics.length) setNote(`Added ${pics.length} picture${pics.length > 1 ? 's' : ''}${cls ? ` to "${cls}"` : ''}.`);
  };

  const update = (img: DatasetImage) => onChange({ ...d, images: d.images.map((x) => (x.id === img.id ? img : x)) });
  const setClasses = (classes: string[], rename?: [string, string]) =>
    onChange({
      classes,
      images: d.images.map((img) =>
        rename
          ? { ...img, label: img.label === rename[0] ? rename[1] : img.label, boxes: img.boxes.map((b) => (b.label === rename[0] ? { ...b, label: rename[1] } : b)) }
          : { ...img, label: img.label && classes.includes(img.label) ? img.label : null, boxes: img.boxes.filter((b) => classes.includes(b.label)) },
      ),
    });

  const train = async () => {
    setBusy('Reading the pictures…');
    setNote('');
    try {
      const engine = await loadVision();
      const model: ImageModel = { classes: [] };
      for (const [i, name] of d.classes.entries()) {
        const samples: string[] = [];
        const thumbs: string[] = [];
        for (const img of d.images.filter((x) => x.split === 'train'))
          for (const box of examplesOf(img, name)) {
            if (samples.length >= MAX_SAMPLES_PER_CLASS) break;
            const c = await cropOf(img, box);
            samples.push(encodeEmbedding(engine.embed(c)));
            if (thumbs.length < 6) thumbs.push(thumbnail(c));
          }
        model.classes.push({ id: `class-${i + 1}`, name, samples, thumbs });
      }
      setBusy('Training…');
      const trained = await trainImageModel(engine.tf, model, { onEpoch: (p) => setBusy(`Training… ${Math.round(p * 100)} %`) });
      // Test it on the pictures kept for testing (it has not seen them).
      const classify = loadClassifier(trained);
      let right = 0;
      let total = 0;
      for (const img of d.images.filter((x) => x.split === 'test'))
        for (const name of d.classes)
          for (const box of examplesOf(img, name)) {
            total++;
            if (classify(engine.embed(await cropOf(img, box))).label === name) right++;
          }
      onTrained({ ...model, trained });
      setNote(total ? `Trained. On the ${total} test pictures (not used for training) it was right ${Math.round((right / total) * 100)} % of the time. Vision now runs it (Model tab).` : 'Trained. Add test pictures (every fifth picture is kept for testing) to see how well it does. Vision now runs it (Model tab).');
    } catch (e) {
      setNote(`Training failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const exportYolo = async () => {
    const r = await window.studio.media.save(`tariro-dataset-${new Date().toISOString().slice(0, 10)}.zip`, datasetToYoloZip(d));
    if (r) setNote('error' in r ? `Not saved: ${r.error}` : `Saved ${r.path} (YOLO format: images/, labels/, data.yaml).`);
  };

  const shown = d.images.filter((i) => (filter === 'all' ? true : filter === 'unlabelled' ? !i.label && !i.boxes.length : i.label === filter || i.boxes.some((b) => b.label === filter)));
  const problem = datasetProblem(d);
  const edit = d.images.find((i) => i.id === editing);
  const trainCount = d.images.filter((i) => i.split === 'train').length;

  if (edit) return <BoxEditor img={edit} classes={d.classes} cls={cls} onChange={update} onDelete={() => (onChange({ ...d, images: d.images.filter((i) => i.id !== edit.id) }), setEditing(null))} onClose={() => setEditing(null)} />;

  return (
    <div className="vision-pane dataset" data-testid="dataset">
      <h3>Classes</h3>
      <ul className="dataset-classes">
        {d.classes.map((c, i) => (
          <li key={i} className={c === cls ? 'on' : ''}>
            <input type="radio" name="dataset-class" checked={c === cls} onChange={() => setCls(c)} aria-label={`Add pictures to ${c}`} data-testid={`dataset-pick-${i}`} />
            <input
              value={c}
              maxLength={30}
              aria-label="Class name"
              onChange={(e) => {
                const v = e.target.value;
                if (!v.trim() || d.classes.some((x, j) => j !== i && x === v)) return;
                if (cls === c) setCls(v);
                setClasses(
                  d.classes.map((x, j) => (j === i ? v : x)),
                  [c, v],
                );
              }}
              data-testid={`dataset-class-${i}`}
            />
            <span className="ai-count">{d.images.filter((img) => img.label === c || img.boxes.some((b) => b.label === c)).length}</span>
            {d.classes.length > 2 && (
              <button type="button" className="btn ghost icon-only small" aria-label={`Delete ${c}`} onClick={() => setClasses(d.classes.filter((x) => x !== c))}>
                <Trash2 className="icon sm" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {d.classes.length < MAX_DATASET_CLASSES && (
        <button
          type="button"
          className="btn plain small"
          onClick={() => {
            let n = d.classes.length + 1;
            while (d.classes.includes(`Class ${n}`)) n++;
            setClasses([...d.classes, `Class ${n}`]);
          }}
          data-testid="dataset-add-class"
        >
          <Plus className="icon sm" aria-hidden="true" />
          Add a class
        </button>
      )}

      <h3>Add pictures{cls ? ` of “${cls}”` : ''}</h3>
      <div className="vision-presets">
        <button type="button" className="btn small" onClick={capture} disabled={!cam.on} data-testid="dataset-capture">
          <Camera className="icon sm" aria-hidden="true" />
          Capture
        </button>
        <button type="button" className={`btn small${holding ? ' primary' : ''}`} disabled={!cam.on} onPointerDown={() => setHolding(true)} data-tip="Hold to take four pictures a second" data-testid="dataset-hold">
          {holding ? 'Capturing…' : 'Hold to capture'}
        </button>
        <button type="button" className="btn small" onClick={() => files.current?.click()} data-testid="dataset-upload">
          <Upload className="icon sm" aria-hidden="true" />
          From files / gallery
        </button>
        <input
          ref={files}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="dataset-files"
          onChange={(e) => {
            if (e.target.files?.length) void upload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {!cam.on && <p className="ai-note">Start Vision (or the camera) to capture pictures.</p>}

      <div className="dataset-filter">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
          <option value="all">All {d.images.length} pictures</option>
          <option value="unlabelled">Not labelled</option>
          {d.classes.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <span className="ai-count" data-testid="dataset-count">
          {trainCount} training · {d.images.length - trainCount} testing
        </span>
      </div>
      <div className="dataset-grid" data-testid="dataset-grid">
        {shown.map((img) => (
          <button key={img.id} type="button" className={`dataset-thumb${img.split === 'test' ? ' test' : ''}`} onClick={() => setEditing(img.id)} data-tip={`${img.label ?? 'not labelled'}${img.boxes.length ? ` · ${img.boxes.length} box${img.boxes.length > 1 ? 'es' : ''}` : ''}${img.split === 'test' ? ' · testing' : ''}`}>
            <img src={img.src} alt={img.label ?? 'not labelled'} />
            {img.boxes.length > 0 && <span>{img.boxes.length}</span>}
          </button>
        ))}
      </div>

      <div className="vision-presets">
        <button type="button" className="btn primary small" onClick={() => void train()} disabled={!!problem || !!busy} data-tip={problem ?? 'Train the project’s camera model from these pictures'} data-testid="dataset-train">
          {busy ? <LoaderCircle className="icon sm spin" aria-hidden="true" /> : <Zap className="icon sm" aria-hidden="true" />}
          {busy ?? 'Train camera model'}
        </button>
        <button type="button" className="btn small" onClick={() => void exportYolo()} disabled={!d.images.length} data-testid="dataset-export">
          Export (YOLO .zip)
        </button>
      </div>
      <p className="ai-note" data-testid="dataset-note">
        {note || problem || 'Ready to train.'}
      </p>
    </div>
  );
}

/** One picture: its class, testing or training, and boxes drawn by dragging across it. */
function BoxEditor({ img, classes, cls, onChange, onDelete, onClose }: { img: DatasetImage; classes: string[]; cls: string; onChange(i: DatasetImage): void; onDelete(): void; onClose(): void }) {
  const area = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // New boxes are of the picture's own class, if it has one.
  const [boxLabel, setBoxLabel] = useState(img.label ?? (cls || classes[0] || ''));
  const at = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const pct = (v: number) => `${v * 100}%`;
  return (
    <div className="vision-pane dataset" data-testid="dataset-editor">
      <div className="vision-presets">
        <button type="button" className="btn small ghost" onClick={onClose} data-testid="dataset-editor-close">
          <X className="icon sm" aria-hidden="true" />
          Back
        </button>
        <label className="vision-field">
          Picture shows
          <select value={img.label ?? ''} onChange={(e) => onChange({ ...img, label: e.target.value || null })} data-testid="dataset-label">
            <option value="">(not labelled)</option>
            {classes.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="vision-check">
          <input type="checkbox" checked={img.split === 'test'} onChange={(e) => onChange({ ...img, split: e.target.checked ? 'test' : 'train' })} data-testid="dataset-test" />
          Keep for testing
        </label>
      </div>
      <label className="vision-field">
        New boxes are
        <select value={boxLabel} onChange={(e) => setBoxLabel(e.target.value)} data-testid="dataset-box-label">
          {classes.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <p className="ai-note">Drag across the picture to draw a box round an object.</p>
      <div
        ref={area}
        className="dataset-editor-area"
        style={{ aspectRatio: `${img.width} / ${img.height}` }}
        data-testid="dataset-editor-area"
        onPointerDown={(e) => {
          const p = at(e);
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, x1: at(e).x, y1: at(e).y })}
        onPointerUp={() => {
          if (drag && Math.abs(drag.x1 - drag.x0) > 0.02 && Math.abs(drag.y1 - drag.y0) > 0.02 && boxLabel) {
            const box = { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0), label: boxLabel };
            onChange({ ...img, boxes: [...img.boxes, box].slice(0, 20), label: img.label ?? boxLabel });
          }
          setDrag(null);
        }}
      >
        <img src={img.src} alt="" draggable={false} />
        {img.boxes.map((b, i) => (
          <div key={i} className="dataset-box" style={{ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) }} data-testid="dataset-box">
            <span>{b.label}</span>
            <button type="button" aria-label="Delete this box" onPointerDown={(e) => e.stopPropagation()} onClick={() => onChange({ ...img, boxes: img.boxes.filter((_, j) => j !== i) })}>
              ×
            </button>
          </div>
        ))}
        {drag && <div className="dataset-box drawing" style={{ left: pct(Math.min(drag.x0, drag.x1)), top: pct(Math.min(drag.y0, drag.y1)), width: pct(Math.abs(drag.x1 - drag.x0)), height: pct(Math.abs(drag.y1 - drag.y0)) }} />}
      </div>
      <button type="button" className="btn small ghost" onClick={onDelete} data-testid="dataset-delete">
        <Trash2 className="icon sm" aria-hidden="true" />
        Delete this picture
      </button>
    </div>
  );
}

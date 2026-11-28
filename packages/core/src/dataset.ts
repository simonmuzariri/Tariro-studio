/**
 * Image datasets for Tariro Vision: pictures (captured or uploaded), each with a class and,
 * optionally, boxes round the objects in it; split into training and testing pictures. A dataset
 * trains the project's camera model here, or exports in YOLO format to train a detector elsewhere.
 */
import { strToU8, zipSync } from 'fflate';
import { z } from 'zod';

export const MAX_DATASET_IMAGES = 200;
export const MAX_DATASET_CLASSES = 8;
/** Pictures are kept at most this size on their longer side (small enough to keep in a project). */
export const DATASET_IMAGE_SIZE = 320;

const Fraction = z.number().min(0).max(1);
export const DatasetBoxSchema = z.object({
  /** Left, top, width, height as fractions of the picture (0–1). */
  x: Fraction,
  y: Fraction,
  w: Fraction,
  h: Fraction,
  label: z.string().trim().min(1).max(30),
});
export type DatasetBox = z.infer<typeof DatasetBoxSchema>;

export const DatasetImageSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  /** The picture: a JPEG data URL. */
  src: z.string().startsWith('data:image/jpeg;base64,').max(120_000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** The class of the whole picture (null: not labelled yet). */
  label: z.string().trim().min(1).max(30).nullable(),
  boxes: z.array(DatasetBoxSchema).max(20),
  split: z.enum(['train', 'test']),
});
export type DatasetImage = z.infer<typeof DatasetImageSchema>;

export const DatasetSchema = z.object({
  classes: z.array(z.string().trim().min(1).max(30)).max(MAX_DATASET_CLASSES),
  images: z.array(DatasetImageSchema).max(MAX_DATASET_IMAGES),
});
export type Dataset = z.infer<typeof DatasetSchema>;

export const emptyDataset = (): Dataset => ({ classes: ['Class 1', 'Class 2'], images: [] });

/** Every fifth picture is kept for testing, so the model is checked on pictures it did not learn from. */
export const splitFor = (index: number): 'train' | 'test' => (index % 5 === 4 ? 'test' : 'train');

/** A box's YOLO label line: class number, centre x, centre y, width, height (fractions). */
export function yoloLine(box: DatasetBox, classIndex: number): string {
  const f = (v: number) => Math.min(1, Math.max(0, v)).toFixed(6);
  return `${classIndex} ${f(box.x + box.w / 2)} ${f(box.y + box.h / 2)} ${f(box.w)} ${f(box.h)}`;
}

/**
 * The dataset as a YOLO dataset (zip): images/{train,val}/*.jpg, labels/{train,val}/*.txt (one box a
 * line), data.yaml with the class names. A picture without boxes but with a class is labelled as one
 * box covering the whole picture, so classification pictures still count.
 */
export function datasetToYoloZip(d: Dataset): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const b64 = (s: string) => base64Bytes(s.slice(s.indexOf(',') + 1));
  for (const img of d.images) {
    const dir = img.split === 'test' ? 'val' : 'train';
    const boxes = img.boxes.length ? img.boxes : img.label ? [{ x: 0, y: 0, w: 1, h: 1, label: img.label }] : [];
    const lines = boxes.map((b) => [b, d.classes.indexOf(b.label)] as const).filter(([, i]) => i >= 0).map(([b, i]) => yoloLine(b, i));
    files[`images/${dir}/${img.id}.jpg`] = b64(img.src);
    files[`labels/${dir}/${img.id}.txt`] = strToU8(lines.join('\n') + (lines.length ? '\n' : ''));
  }
  const yaml = ['# Made with Tariro Studio (Tariro Vision → Dataset)', 'path: .', 'train: images/train', 'val: images/val', `nc: ${d.classes.length}`, `names: [${d.classes.map((c) => JSON.stringify(c)).join(', ')}]`, ''].join('\n');
  files['data.yaml'] = strToU8(yaml);
  return zipSync(files, { level: 0 });
}

/** Base64 to bytes (the core runs without the DOM's atob). */
function base64Bytes(text: string): Uint8Array {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (A.indexOf(clean[i]!) << 18) | (A.indexOf(clean[i + 1] ?? 'A') << 12) | (Math.max(0, A.indexOf(clean[i + 2] ?? 'A')) << 6) | Math.max(0, A.indexOf(clean[i + 3] ?? 'A'));
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** What the dataset still needs before it can train a model (null when it can). */
export function datasetProblem(d: Dataset): string | null {
  if (d.classes.length < 2) return 'Make at least two classes.';
  for (const c of d.classes) {
    const n = d.images.filter((i) => i.split === 'train' && (i.label === c || i.boxes.some((b) => b.label === c))).length;
    // As the camera model's training needs (trainingProblem in ai.ts).
    if (n < 5) return `Add at least 5 training pictures of "${c}" (it has ${n}).`;
  }
  return null;
}

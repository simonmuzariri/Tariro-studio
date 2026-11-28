import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { datasetProblem, datasetToYoloZip, DatasetSchema, emptyDataset, ProjectSchema, splitFor, yoloLine, type Dataset } from '../src/index.js';

// A 1 × 1 JPEG.
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

const ds = (): Dataset => ({
  classes: ['ball', 'cube'],
  images: [
    { id: 'a', src: JPEG, width: 320, height: 240, label: 'ball', boxes: [{ x: 0.25, y: 0.5, w: 0.25, h: 0.25, label: 'ball' }], split: 'train' },
    { id: 'b', src: JPEG, width: 320, height: 240, label: 'cube', boxes: [], split: 'test' },
  ],
});

describe('Tariro Vision datasets', () => {
  it('writes YOLO labels: class, centre and size as fractions', () => {
    expect(yoloLine({ x: 0.25, y: 0.5, w: 0.25, h: 0.25, label: 'ball' }, 0)).toBe('0 0.375000 0.625000 0.250000 0.250000');
    expect([0, 1, 2, 3, 4, 5, 9].map(splitFor)).toEqual(['train', 'train', 'train', 'train', 'test', 'train', 'test']);
  });

  it('exports a YOLO dataset zip that a YOLO trainer reads', () => {
    const files = unzipSync(datasetToYoloZip(ds()));
    expect(Object.keys(files).sort()).toEqual(['data.yaml', 'images/train/a.jpg', 'images/val/b.jpg', 'labels/train/a.txt', 'labels/val/b.txt']);
    expect(strFromU8(files['labels/train/a.txt']!)).toBe('0 0.375000 0.625000 0.250000 0.250000\n');
    // A labelled picture without boxes: one box over the whole picture.
    expect(strFromU8(files['labels/val/b.txt']!)).toBe('1 0.500000 0.500000 1.000000 1.000000\n');
    expect(strFromU8(files['data.yaml']!)).toContain('names: ["ball", "cube"]');
    expect([...files['images/train/a.jpg']!]).toEqual([...Buffer.from(JPEG.split(',')[1]!, 'base64')]);
  });

  it('says what a dataset still needs, and is saved in projects', () => {
    expect(datasetProblem(emptyDataset())).toContain('at least 5');
    expect(datasetProblem(ds())).toContain('"ball"');
    expect(DatasetSchema.safeParse(ds()).success).toBe(true);
    expect(DatasetSchema.safeParse({ ...ds(), images: [{ ...ds().images[0]!, src: 'data:text/html,hi' }] }).success).toBe(false);
    expect(ProjectSchema.shape.dataset).toBeDefined();
  });
});

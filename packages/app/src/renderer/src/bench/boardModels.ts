/**
 * Boards on the workbench from Omorfo Tech Labs' 3D models (glTF in metres, parts named): the
 * Arduino Uno R3, Nano V3 and Mega 2560 R3, the Raspberry Pi Pico H and the ESP32-S3-DevKitC-1; and the
 * ESP boards of the part catalogue (ESP32 DevKit V1, NodeMCU, ESP32-S3 Super Mini, XIAO ESP32-C3, ESP32-CAM).
 *
 * The workbench draws a board centred, its PCB's underside at y = 0, x along it and z towards the
 * learner; wires plug in at the top of its sockets (or pins), 8.5 mm above the PCB. Each model is
 * moved to fit, as measured in the files (millimetres):
 * - Uno, Mega: origin at the PCB's corner, x along it, z across with the digital header at z 50.8
 *   (the back). Their headers sit 1.52 mm further along x than the published outline the wiring
 *   uses, so the model is moved back by that much; the Mega's double header differs again (0.25 mm
 *   along, half a pitch across) and is moved on its own to sit on the pins the wiring uses.
 * - Nano, Pico, DevKitC: centred, male pins pointing down; lifted so the pins' tops are at the
 *   wiring height. The Nano's pins are 0.48 mm further along x than its outline.
 */
import * as THREE from 'three';
import unoUrl from '../assets/boards/arduino-uno.glb?url';
import nanoUrl from '../assets/boards/arduino-nano.glb?url';
import megaUrl from '../assets/boards/arduino-mega.glb?url';
import picoUrl from '../assets/boards/pico.glb?url';
import devkitUrl from '../assets/boards/esp32-s3-devkitc.glb?url';
import devkitV1Url from '@workbench-parts/catalogue/esp32-devkit-v1.glb?url';
import nodemcuUrl from '@workbench-parts/catalogue/esp8266-nodemcu-v2.glb?url';
import s3MiniUrl from '@workbench-parts/catalogue/esp32-s3-supermini.glb?url';
import xiaoUrl from '@workbench-parts/catalogue/xiao-esp32c3.glb?url';
import camUrl from '@workbench-parts/catalogue/esp32-cam.glb?url';
import { loadGlb } from './glb';

const T = 1.6;
const HEADER = 8.5;

export type BoardModelId = 'uno' | 'nano' | 'mega' | 'pico' | 'devkitc' | 'esp32-devkit-v1' | 'nodemcu' | 's3-supermini' | 'xiao-c3' | 'esp32-cam';

interface Fit {
  url: string;
  /** Where the model's origin goes (bench millimetres, the PCB's underside at y = 0). */
  at: [number, number, number];
  /** Parts moved on their own (name pattern → offset, mm). */
  parts?: Array<[RegExp, [number, number, number]]>;
  /** A turn about the vertical axis (radians), for a model drawn along z. */
  turn?: number;
}

/** Male pins that point down, their tops 1.25 mm above the PCB: lift the PCB so the tops are at the wiring height. */
const PINS_DOWN = T + HEADER - 1.25;

const FITS: Record<BoardModelId, Fit> = {
  uno: { url: unoUrl, at: [-1.52 - 68.58 / 2, T, -53.34 / 2] },
  mega: { url: megaUrl, at: [-1.52 - 101.6 / 2, T, -53.34 / 2], parts: [[/^Header_double_col/, [0.25, 0, 1.27]]] },
  nano: { url: nanoUrl, at: [-0.48, PINS_DOWN, 0] },
  pico: { url: picoUrl, at: [0, PINS_DOWN, 0] },
  devkitc: { url: devkitUrl, at: [0, PINS_DOWN, 0] },
  // The catalogue ESP boards: their origin is the PCB's top, so it goes T higher than the DevKitC's underside.
  'esp32-devkit-v1': { url: devkitV1Url, at: [0, PINS_DOWN + T, 0] },
  nodemcu: { url: nodemcuUrl, at: [0, PINS_DOWN + T, 0] },
  's3-supermini': { url: s3MiniUrl, at: [0, PINS_DOWN + T, 0] },
  'xiao-c3': { url: xiaoUrl, at: [0, PINS_DOWN + T, 0] },
  'esp32-cam': { url: camUrl, at: [0, PINS_DOWN + T, 0] },
};

/** A group, in the workbench's board frame, that fills with the board's model once it has loaded. */
export function buildBoardModel(id: BoardModelId, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): THREE.Group {
  const fit = FITS[id];
  const group = new THREE.Group();
  loadGlb(fit.url).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // metres → millimetres
      const holder = new THREE.Group();
      holder.add(copy);
      holder.position.set(...fit.at);
      if (fit.turn) holder.rotation.y = fit.turn;
      for (const [name, [dx, dy, dz]] of fit.parts ?? [])
        copy.traverse((o) => {
          // Offsets are in millimetres; the copy's children are in the file's metres.
          if (name.test(o.name)) o.position.add(new THREE.Vector3(dx / 1000, dy / 1000, dz / 1000));
        });
      group.add(holder);
      onReady(group);
    },
    (e: unknown) => onError(e),
  );
  return group;
}

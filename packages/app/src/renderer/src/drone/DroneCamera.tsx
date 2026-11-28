import { useEffect, useRef, useState } from 'react';
import { AnnexBFramer, avcCodecOf, TELLO_VIDEO_CODEC, TELLO_VIDEO_HEIGHT, TELLO_VIDEO_WIDTH } from '@tariro-studio/core';
import { Camera, Square, X } from '../ui/icons';
import type { DroneScene } from './droneScene';

interface Props {
  /** The simulated drone (its nose camera in the 3D scene) or a real Tello (its video over Wi-Fi). */
  source: 'sim' | 'tello';
  scene: DroneScene | null;
  /** A real Tello is connected (its camera can start). */
  connected: boolean;
  onClose(): void;
}

/** The recording format: MP4 where the browser engine can write it (plays everywhere), else WebM. */
const RECORDING = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

async function save(name: string, blob: Blob): Promise<string> {
  const r = await window.studio.media.save(name, new Uint8Array(await blob.arrayBuffer()));
  if (!r) return '';
  return 'error' in r ? `Not saved: ${r.error}` : `Saved ${r.path}`;
}

/**
 * What the drone sees: the simulated drone's nose camera, or a real Tello's video (H.264 over
 * Wi-Fi, decoded here). Photo saves a PNG; Record saves a video of what the panel shows.
 */
export function DroneCamera({ source, scene, connected, onClose }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [note, setNote] = useState('');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const width = source === 'tello' ? TELLO_VIDEO_WIDTH : 640;
  const height = source === 'tello' ? TELLO_VIDEO_HEIGHT : 480;

  // The simulator: the scene draws its nose camera into the canvas on every frame.
  useEffect(() => {
    if (source !== 'sim' || !scene || !canvas.current) return;
    scene.attachCamera(canvas.current);
    return () => scene.attachCamera(null);
  }, [source, scene]);

  // A real Tello: "streamon", then decode its H.264 frame by frame into the canvas.
  useEffect(() => {
    if (source !== 'tello' || !connected || !canvas.current) return;
    const g = canvas.current.getContext('2d')!;
    const framer = new AnnexBFramer();
    let started = false;
    let timestamp = 0;
    const decoder = new VideoDecoder({
      output: (frame) => {
        g.drawImage(frame, 0, 0, g.canvas.width, g.canvas.height);
        frame.close();
      },
      error: (e) => setNote(`The video could not be decoded: ${e.message}`),
    });
    const feed = (bytes: Uint8Array) => {
      for (const f of framer.push(bytes)) {
        // Decoding starts at a key frame; until then there is nothing to draw from. The decoder is
        // set up from that frame's SPS (the stream's own profile and level).
        if (!started && !f.key) continue;
        // In software: a Tello's 960 × 720 is light work for any processor, and graphics drivers'
        // video decoding is often broken on school computers (it fails here with a libva error).
        if (!started) decoder.configure({ codec: avcCodecOf(f.data) ?? TELLO_VIDEO_CODEC, optimizeForLatency: true, hardwareAcceleration: 'prefer-software' });
        started = true;
        if (decoder.decodeQueueSize > 30) continue; // fall behind rather than lag ever further
        decoder.decode(new EncodedVideoChunk({ type: f.key ? 'key' : 'delta', timestamp: (timestamp += 33_333), data: f.data }));
      }
    };
    // Tests (and the pretend Tello) can feed the decoder directly.
    (window as { __tariroDroneVideo?: { feed(b: Uint8Array): void } }).__tariroDroneVideo = { feed };
    const off = window.studio.drone.onVideo((e) => feed(e.data));
    setNote('Starting the drone’s camera…');
    void window.studio.drone.videoStart().then((r) => setNote(r.ok ? '' : r.message));
    return () => {
      off();
      delete (window as { __tariroDroneVideo?: unknown }).__tariroDroneVideo;
      void window.studio.drone.videoStop();
      if (decoder.state !== 'closed') decoder.close();
    };
  }, [source, connected]);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  // Leaving with a recording running saves what was recorded.
  useEffect(() => () => recorder.current?.stop(), []);

  const photo = () =>
    canvas.current?.toBlob(async (blob) => {
      if (blob) setNote(await save(`drone-photo-${stamp()}.png`, blob));
    }, 'image/png');

  const record = () => {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    const stream = canvas.current!.captureStream(30);
    const r = new MediaRecorder(stream, { mimeType: RECORDING, videoBitsPerSecond: 4_000_000 });
    const parts: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = async () => {
      setRecording(false);
      recorder.current = null;
      const blob = new Blob(parts, { type: RECORDING });
      setNote(await save(`drone-video-${stamp()}.${RECORDING.startsWith('video/mp4') ? 'mp4' : 'webm'}`, blob));
    };
    r.start(1000);
    recorder.current = r;
    setSeconds(0);
    setRecording(true);
    setNote('');
  };

  const waiting = source === 'tello' && !connected;
  return (
    <section className="drone-camera" aria-label="Drone camera" data-testid="drone-camera">
      <header>
        <b>{source === 'tello' ? 'Tello camera' : 'Drone camera'}</b>
        {recording && (
          <span className="drone-camera-rec" data-testid="drone-camera-rec">
            REC {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        )}
        <button type="button" className="btn small ghost icon-only" onClick={onClose} aria-label="Close the camera" disabled={recording}>
          <X className="icon sm" />
        </button>
      </header>
      <canvas ref={canvas} width={width} height={height} data-testid="drone-camera-canvas" />
      {waiting && <p className="drone-camera-note">Connect to the Tello to see its camera.</p>}
      <div className="drone-camera-tools">
        <button type="button" className="btn small" onClick={photo} disabled={waiting} data-testid="drone-camera-photo">
          <Camera className="icon sm" aria-hidden="true" />
          Photo
        </button>
        <button type="button" className={`btn small${recording ? ' primary' : ''}`} onClick={record} disabled={waiting} data-testid="drone-camera-record">
          {recording ? <Square className="icon sm" aria-hidden="true" /> : <span className="rec-dot" aria-hidden="true" />}
          {recording ? 'Stop' : 'Record'}
        </button>
      </div>
      {note && (
        <p className="drone-camera-note" role="status" data-testid="drone-camera-note">
          {note}
        </p>
      )}
    </section>
  );
}

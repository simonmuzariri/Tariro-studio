import { useEffect, useRef, useState } from 'react';
import { findQrCode, qrMatrix } from '@tariro-studio/core';
import { Camera, Square, Wifi, X } from '../ui/icons';
import { camera, useCamera } from './camera';
import { phoneLink, usePhoneLink } from './phoneLink';

const onPhone = () => document.documentElement.dataset['platform'] === 'mobile';
const RECORDING = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
const RELAY_KEY = 'tariro.cameraRelay';

async function save(name: string, blob: Blob): Promise<string> {
  const r = await window.studio.media.save(name, new Uint8Array(await blob.arrayBuffer()));
  if (!r) return '';
  return 'error' in r ? `Not saved: ${r.error}` : `Saved ${r.path}`;
}

/** A QR code as an SVG (the phone scans it to link). */
function Qr({ text }: { text: string }) {
  if (new TextEncoder().encode(text).length > 78) return null;
  const m = qrMatrix(text);
  const n = m.length;
  const path = m.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return (
    <svg className="phone-qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label="QR code to scan with the phone" data-testid="phone-qr" data-text={text}>
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** The computer: show how to link, then the phone's pictures, with photo, video and "use as the camera". */
function Receiver() {
  const s = usePhoneLink();
  const view = useRef<HTMLCanvasElement>(null);
  const [where, setWhere] = useState<'lan' | 'internet'>('lan');
  const [how, setHow] = useState<'browser' | 'app'>('browser');
  const [relay, setRelay] = useState(() => {
    try {
      return localStorage.getItem(RELAY_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [note, setNote] = useState('');
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    if (where === 'lan' && s.mode !== 'lan') void phoneLink.startLan();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per choice
  }, [where]);

  // Mirror the link's canvas into the panel.
  useEffect(() => {
    let frame = 0;
    const g = view.current?.getContext('2d');
    const loop = () => {
      if (g && s.receiving) g.drawImage(phoneLink.canvas, 0, 0, g.canvas.width, g.canvas.height);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [s.receiving]);

  useEffect(() => () => recorder.current?.stop(), []);

  const photo = () =>
    phoneLink.canvas.toBlob(async (blob) => {
      if (blob) setNote(await save(`phone-photo-${stamp()}.png`, blob));
    }, 'image/png');

  const record = () => {
    if (recording) return recorder.current?.stop();
    const r = new MediaRecorder(phoneLink.canvas.captureStream(15), { mimeType: RECORDING, videoBitsPerSecond: 3_000_000 });
    const parts: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = async () => {
      setRecording(false);
      recorder.current = null;
      setNote(await save(`phone-video-${stamp()}.${RECORDING.startsWith('video/mp4') ? 'mp4' : 'webm'}`, new Blob(parts, { type: RECORDING })));
    };
    r.start(1000);
    recorder.current = r;
    setRecording(true);
    setNote('');
  };

  return (
    <>
      <div className="phone-where seg ml-source" role="radiogroup" aria-label="How the phone connects">
        <button type="button" role="radio" aria-checked={where === 'lan'} className={where === 'lan' ? 'on' : ''} onClick={() => setWhere('lan')} data-testid="phone-lan">
          Same Wi-Fi or hotspot
        </button>
        <button type="button" role="radio" aria-checked={where === 'internet'} className={where === 'internet' ? 'on' : ''} onClick={() => setWhere('internet')} data-testid="phone-internet">
          Over the internet
        </button>
      </div>
      <div className="phone-body">
        <div className="phone-pair">
          {where === 'internet' && s.mode !== 'relay' && (
            <form
              className="phone-relay"
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  localStorage.setItem(RELAY_KEY, relay);
                } catch {
                  /* typed again next time */
                }
                void phoneLink.startRelay(relay);
              }}
            >
              <label>
                Relay server
                <input type="url" required placeholder="https://relay.example.org" value={relay} onChange={(e) => setRelay(e.target.value)} data-testid="phone-relay-url" />
              </label>
              <button type="submit" className="btn small primary" data-testid="phone-relay-start">
                Connect
              </button>
              <p className="ai-note">A relay passes the pictures on when the phone and computer are on different networks. Your school or club hosts it (scripts/camera-relay.mjs in Tariro Studio’s source).</p>
            </form>
          )}
          {where === 'lan' && s.mode === 'lan' && s.browserLink && (
            <div className="phone-how seg ml-source" role="radiogroup" aria-label="On the phone">
              <button type="button" role="radio" aria-checked={how === 'browser'} className={how === 'browser' ? 'on' : ''} onClick={() => setHow('browser')} data-testid="phone-how-browser">
                Phone’s web browser
              </button>
              <button type="button" role="radio" aria-checked={how === 'app'} className={how === 'app' ? 'on' : ''} onClick={() => setHow('app')} data-testid="phone-how-app">
                Tariro app
              </button>
            </div>
          )}
          {where === 'lan' && s.mode === 'lan' && s.browserLink && how === 'browser' && (
            <>
              <p>Scan this code with the phone’s camera, or type the address in its browser (Chrome or Safari). The browser warns that this computer’s certificate is not trusted: choose “Advanced” then “Proceed”. Then allow the camera.</p>
              <Qr text={s.browserLink} />
              <code className="phone-link" data-testid="phone-browser-link">
                {s.browserLink}
              </code>
              {s.fingerprint && (
                <p className="ai-note" data-testid="phone-fingerprint">
                  Certificate fingerprint (SHA-256), to check it is this computer: {s.fingerprint.slice(0, 23)}…
                </p>
              )}
            </>
          )}
          {s.link && ((where === 'lan' && s.mode === 'lan' && (how === 'app' || !s.browserLink)) || (where === 'internet' && s.mode === 'relay')) && (
            <>
              <p>On the phone, open Tariro Studio → Phone camera, then scan this code or type:</p>
              <Qr text={s.link} />
              <code className="phone-link" data-testid="phone-link">
                {s.link}
              </code>
              {s.addresses.length > 1 && <p className="ai-note">On another network of this computer: {s.addresses.slice(1).map((a) => s.link!.replace(s.addresses[0]!, a)).join(', ')}</p>}
            </>
          )}
          {s.code && (
            <p className="ai-note">
              Pairing code <b data-testid="phone-code">{s.code}</b>
            </p>
          )}
          {s.message && (
            <p className="ai-note" role="status" data-testid="phone-status">
              {s.message}
            </p>
          )}
        </div>
        <div className="phone-view">
          <canvas ref={view} width={640} height={480} data-testid="phone-canvas" />
          {!s.receiving && <p className="phone-wait">No pictures yet</p>}
          <div className="drone-camera-tools">
            <button type="button" className="btn small" onClick={photo} disabled={!s.receiving} data-testid="phone-photo">
              <Camera className="icon sm" aria-hidden="true" />
              Photo
            </button>
            <button type="button" className={`btn small${recording ? ' primary' : ''}`} onClick={record} disabled={!s.receiving && !recording} data-testid="phone-record">
              {recording ? <Square className="icon sm" aria-hidden="true" /> : <span className="rec-dot" aria-hidden="true" />}
              {recording ? 'Stop' : 'Record'}
            </button>
            <label className="phone-as-camera" data-tip="Training AI models, the stage and its AI blocks then see what the phone sees">
              <input type="checkbox" checked={s.asCamera} onChange={(e) => phoneLink.useAsCamera(e.target.checked)} data-testid="phone-as-camera" />
              Use as this computer’s camera
            </label>
            <span className="ai-count" data-testid="phone-fps">
              {s.fps} {s.transport === 'video' ? 'frames/s (live video)' : 'pictures/s'}
            </span>
          </div>
          {note && (
            <p className="ai-note" role="status" data-testid="phone-note">
              {note}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

/** The phone: scan the computer's code (or type it), then send the camera. */
function Sender() {
  const s = usePhoneLink();
  const cam = useCamera();
  const [text, setText] = useState('');
  const [scanning, setScanning] = useState(false);
  const preview = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = preview.current;
    if (!host || !cam.on) return;
    host.prepend(camera.video);
    camera.video.className = 'cam-video phone-own';
    return () => camera.video.remove();
  }, [cam.on]);

  // Scan: look for the computer's QR code in the camera picture a few times a second.
  useEffect(() => {
    if (!scanning) return;
    camera.preferBack = true;
    if (!camera.snapshot.on) void camera.start();
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 360;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const t = setInterval(() => {
      if (!camera.ready) return;
      g.drawImage(camera.video, 0, 0, c.width, c.height);
      const found = findQrCode({ data: g.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height });
      if (found?.text) {
        setText(found.text);
        setScanning(false);
        void phoneLink.startSending(found.text);
      }
    }, 250);
    return () => clearInterval(t);
  }, [scanning]);

  return (
    <div className="phone-body phone-sender">
      <div className="phone-view" ref={preview}>
        {!cam.on && <p className="phone-wait">{cam.starting ? 'Starting the camera…' : (cam.error ?? 'The camera is off.')}</p>}
      </div>
      <div className="phone-pair">
        {s.sendingTo ? (
          <>
            <p data-testid="phone-sending">
              <Wifi className="icon sm" aria-hidden="true" /> Sending to {s.sendingTo.base.replace(/^https?:\/\//, '')} · {s.fps} pictures/s
            </p>
            <button type="button" className="btn primary" onClick={() => phoneLink.stopSending()} data-testid="phone-stop">
              Stop sending
            </button>
          </>
        ) : (
          <>
            <p>On the computer, open Tariro Studio → ML → Phone camera. Then scan the code it shows, or type the link under it.</p>
            <button type="button" className="btn" onClick={() => setScanning((v) => !v)} data-testid="phone-scan">
              <Camera className="icon sm" aria-hidden="true" />
              {scanning ? 'Looking for the code…' : 'Scan the code'}
            </button>
            <form
              className="phone-relay"
              onSubmit={(e) => {
                e.preventDefault();
                void phoneLink.startSending(text);
              }}
            >
              <label>
                Link
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="192.168.1.20:47820/K7QX4M" autoCapitalize="characters" data-testid="phone-target" />
              </label>
              <button type="submit" className="btn small primary" data-testid="phone-cam-send">
                Send the camera
              </button>
            </form>
          </>
        )}
        {s.message && (
          <p className="ai-note" role="status" data-testid="phone-status">
            {s.message}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Phone camera: link a phone's camera to Tariro Studio on a computer, over the same Wi-Fi or a
 * hotspot, or over the internet through a relay. On the computer it receives (photos, videos, and
 * the camera for AI); on a phone it sends.
 */
export default function PhoneCamera() {
  const s = usePhoneLink();
  if (!s.open) return null;
  const phone = onPhone();
  const close = () => {
    // On the computer the link stays while the pictures are the camera; otherwise it stops.
    if (!phone && !s.asCamera) phoneLink.stopReceiving();
    phoneLink.show(false);
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="modal ai-panel phone-panel" role="dialog" aria-label="Phone camera" data-testid="phone-panel">
        <header className="ai-head">
          <h2>
            <Camera className="icon" aria-hidden="true" />
            Phone camera
          </h2>
          <p>{phone ? 'Send this phone’s camera to Tariro Studio on a computer.' : 'Use a phone’s camera on this computer: photos, videos, and the camera for AI and the stage.'}</p>
          <button type="button" className="btn ghost icon-only" onClick={close} aria-label="Close" data-testid="phone-close">
            <X className="icon" />
          </button>
        </header>
        <div className="phone-content">
          {phone ? <Sender /> : <Receiver />}
          {!phone && s.mode !== 'off' && (
            <button type="button" className="btn small ghost" onClick={() => {
                phoneLink.stopReceiving();
                phoneLink.show(false);
              }}
              data-testid="phone-unlink">
              Unlink the phone
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

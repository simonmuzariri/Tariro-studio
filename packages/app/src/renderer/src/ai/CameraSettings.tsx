import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Camera, X } from '../ui/icons';
import { camera, onAndroid, useCamera, type CameraPermission } from './camera';

/** Who has the settings open (shared, so Vision, the AI trainer and the ML panel can all open it). */
const store = {
  open: false,
  listeners: new Set<() => void>(),
  show(open: boolean) {
    store.open = open;
    for (const fn of store.listeners) fn();
  },
};
export const cameraSettings = { show: (open: boolean) => store.show(open) };

const PERMISSION_TEXT: Record<CameraPermission, string> = {
  granted: 'Allowed',
  denied: 'Blocked',
  prompt: 'Not asked yet (you will be asked when the camera starts)',
  unknown: 'This device does not say (it asks when the camera starts)',
};

/**
 * Camera settings: whether the camera is allowed (by the operating system or browser, and by
 * Tariro's own question), which camera, its picture size, and a test picture. Every control acts on
 * the real permission or camera: Tariro cannot change the system's permission itself, so where it is
 * blocked the panel says exactly where to allow it.
 */
export default function CameraSettings() {
  const open = useSyncExternalStore(
    (fn) => {
      store.listeners.add(fn);
      return () => store.listeners.delete(fn);
    },
    () => store.open,
  );
  const cam = useCamera();
  const [permission, setPermission] = useState<CameraPermission>('unknown');
  const preview = useRef<HTMLVideoElement>(null);
  const phone = document.documentElement.dataset['platform'] === 'mobile';

  useEffect(() => {
    if (!open) return;
    let live = true;
    const check = () => void camera.permission().then((p) => live && setPermission(p));
    check();
    const t = setInterval(check, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [open, cam.on, cam.error]);

  // The test picture: the shared camera's stream in a video of its own (the camera's own video
  // element stays where other panels show it).
  useEffect(() => {
    const v = preview.current;
    if (!v) return;
    v.srcObject = open && cam.on && !cam.external ? camera.video.srcObject : null;
    if (v.srcObject) void v.play().catch(() => {});
  }, [open, cam.on, cam.external, cam.deviceId]);

  if (!open) return null;
  const close = () => store.show(false);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="modal ai-panel camera-settings" role="dialog" aria-label="Camera settings" data-testid="camera-settings">
        <header className="ai-head">
          <h2>
            <Camera className="icon" aria-hidden="true" />
            Camera settings
          </h2>
          <p>Tariro Studio uses the camera to train AI models, for Tariro Vision and on the stage. Pictures stay on this device unless you link it to a computer.</p>
          <button type="button" className="btn ghost icon-only" onClick={close} aria-label="Close" data-testid="camera-settings-close">
            <X className="icon" />
          </button>
        </header>
        <div className="phone-content">
          <dl className="camera-status">
            <dt>{phone && onAndroid() ? 'Android permission' : 'Browser / system permission'}</dt>
            <dd data-testid="camera-permission" data-state={permission}>
              {PERMISSION_TEXT[permission]}
            </dd>
            <dt>Tariro’s own question</dt>
            <dd>
              <label className="vision-check">
                <input type="checkbox" checked={camera.consentGiven} onChange={(e) => camera.setConsent(e.target.checked)} data-testid="camera-consent" />
                {camera.consentGiven ? 'Yes, Tariro Studio may use the camera' : 'Not allowed (Tariro asks before using it)'}
              </label>
            </dd>
            <dt>Camera</dt>
            <dd data-testid="camera-state">{cam.external ? `${cam.external} (linked)` : cam.on ? 'On' : cam.starting ? 'Starting…' : 'Off'}</dd>
          </dl>
          {permission === 'denied' && (
            <p className="ai-note bad" data-testid="camera-blocked-help">
              {phone && onAndroid()
                ? 'The camera is blocked for Tariro Studio. On the phone open Settings → Apps → Tariro Studio → Permissions → Camera and choose Allow, then press Try again.'
                : phone
                  ? 'The camera is blocked for this page. Tap the lock or settings icon next to the address, set Camera to Allow, then press Try again.'
                  : 'The camera is blocked. Allow Tariro Studio in the operating system’s privacy settings (Camera), then press Try again.'}
            </p>
          )}
          {cam.error && (
            <p className="ai-note bad" role="alert" data-testid="camera-error">
              {cam.error}
            </p>
          )}
          <div className="vision-source">
            {cam.on && !cam.external ? (
              <button type="button" className="btn small" onClick={() => camera.stop()} data-testid="camera-off">
                Turn the camera off
              </button>
            ) : (
              <button type="button" className="btn small primary" onClick={() => void camera.start()} disabled={cam.starting} data-testid="camera-test">
                {cam.error ? 'Try again' : 'Test the camera'}
              </button>
            )}
            {phone && (
              <select value={camera.preferBack ? 'back' : 'front'} onChange={(e) => void camera.setFacing(e.target.value === 'back')} aria-label="Front or back camera" data-testid="camera-facing">
                <option value="back">Back camera</option>
                <option value="front">Front camera</option>
              </select>
            )}
            {cam.devices.length > 1 && (
              <select value={cam.deviceId ?? ''} onChange={(e) => void camera.start(e.target.value)} aria-label="Camera" data-testid="camera-device">
                {cam.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            )}
            <select
              value={`${camera.resolution.width}x${camera.resolution.height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                void camera.setResolution(w!, h!);
              }}
              aria-label="Resolution"
              data-testid="camera-resolution"
            >
              <option value="320x240">320 × 240 (fastest)</option>
              <option value="640x480">640 × 480</option>
              <option value="1280x720">1280 × 720 (sharpest)</option>
            </select>
          </div>
          <div className="settings-preview">
            <video ref={preview} muted playsInline data-testid="camera-preview" />
            {!cam.on && <p className="phone-wait">No picture</p>}
          </div>
        </div>
      </section>
    </div>
  );
}

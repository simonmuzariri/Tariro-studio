import { useEffect, useRef, useState } from 'react';
import {
  flashOptiboot,
  hexToBytes,
  MICROPYTHON_BLE_BOOT,
  runnerInfo,
  sendToRunner,
  uploadMicroPython,
  VM_FORMAT,
  type BoardDefinition,
  type WorkspaceJson,
} from '@tariro-studio/core';
import { compileVm, runsTariroVm } from '@tariro-studio/extensions';
import runnerHex from '../assets/firmware/tariro-runner.uno.hex?raw';
import { linksAvailable, listPaired, listUsb, openBle, openBluetooth, openUsb, sleep, watchUsb, type BoardLink, type LinkKind } from '../platform/links';
import { Bluetooth, CircleCheck, CircleX, Usb, X } from '../ui/icons';

interface Props {
  board: BoardDefinition;
  workspace: WorkspaceJson;
  /** The project's MicroPython (for ESP32 and Pico boards in MicroPython). */
  micropython: string | null;
  /** The project is typed C++ (the runner takes blocks only). */
  typedCpp: boolean;
  onClose(): void;
}

/** The bytes an Intel HEX file programs (data records only, in address order). */
function hexBytes(hex: string): Uint8Array {
  const chunks: Array<[number, number[]]> = [];
  let base = 0;
  for (const line of hex.split(/\r?\n/)) {
    if (!line.startsWith(':')) continue;
    const b = (i: number) => parseInt(line.slice(1 + i * 2, 3 + i * 2), 16);
    const [len, type] = [b(0), b(3)];
    if (type === 4) base = ((b(4) << 8) | b(5)) << 16;
    if (type === 0) chunks.push([base + ((b(1) << 8) | b(2)), Array.from({ length: len }, (_, i) => b(4 + i))]);
  }
  chunks.sort((x, y) => x[0] - y[0]);
  return Uint8Array.from(chunks.flatMap(([, d]) => d));
}
/**
 * The newest program format the runner this app installs reads: 3 once its firmware is rebuilt with
 * the PCA9685 (it then says "tariro-runner 2"), 2 before that.
 */
const BUNDLED_RUNNER_FORMAT = (() => {
  const data = hexBytes(runnerHex);
  const marker = [...'tariro-runner 2'].map((c) => c.charCodeAt(0));
  for (let i = 0; i + marker.length <= data.length; i++) if (marker.every((m, k) => data[i + k] === m)) return VM_FORMAT;
  return 2;
})();

type Target = { kind: 'runner'; bytes: Uint8Array } | { kind: 'micropython'; code: string } | { kind: 'none'; why: string };

/** What can go to this board from a phone: block programs to the Tariro runner (ATmega328P), Python to MicroPython boards. */
function targetFor(p: Props): Target {
  if (runsTariroVm(p.board)) {
    if (p.typedCpp) return { kind: 'none', why: 'Typed C++ needs the Arduino compiler, which runs on a computer. Programs made with blocks go to the board from here.' };
    const r = compileVm(p.workspace, p.board);
    if (!r.bytes) return { kind: 'none', why: r.problems.map((x) => x.message).filter((m, i, a) => a.indexOf(m) === i).join(' ') };
    // A program for a newer runner than this app carries (its firmware not rebuilt yet): say so, rather than
    // offering an update that would install the same older runner again.
    if (r.bytes[2]! > BUNDLED_RUNNER_FORMAT) return { kind: 'none', why: 'This program uses the PCA9685, which needs a newer Tariro runner than this app has. Upload it from a computer instead.' };
    return { kind: 'runner', bytes: r.bytes };
  }
  if (p.board.family === 'esp32' || p.board.family === 'esp8266' || p.board.family === 'rp2040') {
    if (p.micropython) return { kind: 'micropython', code: p.micropython };
    return { kind: 'none', why: `Choose MicroPython as the language (More → Language) to upload programs to ${p.board.name} from a phone.` };
  }
  return { kind: 'none', why: `${p.board.name} cannot take programs from a phone yet. Upload from a computer.` };
}

type Device = { kind: LinkKind; id: string; name: string; detail?: string };

/** Upload the program to a board over a USB-OTG cable, classic Bluetooth (HC-05) or Bluetooth LE (HM-10, ESP32). */
export function SendToBoard(props: Props) {
  const { board, onClose } = props;
  const target = targetFor(props);
  const [via, setVia] = useState<LinkKind | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [offerRunner, setOfferRunner] = useState<Device | null>(null);
  const linkRef = useRef<BoardLink | null>(null);

  useEffect(() => () => void linkRef.current?.close().catch(() => undefined), []);
  // A board plugged in or out over USB-OTG: the list of USB boards follows it.
  useEffect(() => {
    if (via !== 'usb') return;
    let stop = () => {};
    let live = true;
    void watchUsb(() => {
      void listUsb()
        .then((list) => live && setDevices(list.map((d) => ({ kind: 'usb' as const, id: String(d.id), name: d.name, detail: d.chip }))))
        .catch(() => undefined);
    }).then((s) => (live ? (stop = s) : s()));
    return () => {
      live = false;
      stop();
    };
  }, [via]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [busy, onClose]);

  const fail = (e: unknown) => setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });

  const choose = async (kind: LinkKind) => {
    setVia(kind);
    setResult(null);
    setDevices(null);
    try {
      if (kind === 'usb') setDevices((await listUsb()).map((d) => ({ kind, id: String(d.id), name: d.name, detail: d.chip })));
      else if (kind === 'bluetooth') setDevices((await listPaired()).map((d) => ({ kind, id: d.address, name: d.name, detail: d.address })));
      else setDevices([{ kind, id: 'pick', name: 'Find a Bluetooth LE board…', detail: 'HM-10 module, or an ESP32 set up for Bluetooth' }]);
    } catch (e) {
      fail(e);
    }
  };

  const open = async (d: Device, baud: number): Promise<BoardLink> => {
    await linkRef.current?.close().catch(() => undefined);
    linkRef.current = d.kind === 'usb' ? await openUsb(Number(d.id), d.name, baud) : d.kind === 'bluetooth' ? await openBluetooth(d.id, d.name) : await openBle();
    return linkRef.current;
  };

  const send = async (d: Device) => {
    if (target.kind === 'none') return;
    setResult(null);
    setOfferRunner(null);
    setProgress(0);
    try {
      if (target.kind === 'runner') {
        setBusy('Connecting…');
        const l = await open(d, 9600);
        // A USB cable resets an Arduino-type board as it opens: give the runner time to start.
        if (l.kind === 'usb') await sleep(1800);
        const info = await runnerInfo(l.link, l.received, sleep);
        const format = Number(/format (\d+)/.exec(info ?? '')?.[1] ?? 0);
        // The runner must read the program's format (2, or 3 with the PCA9685).
        if (info && format < target.bytes[2]!) {
          if (l.kind === 'usb') setOfferRunner(d);
          setResult({ ok: false, text: l.kind === 'usb' ? 'This board has an older Tariro runner. Update it (about 20 seconds) to run this program.' : 'This board has an older Tariro runner. Update it once over a USB cable.' });
          return;
        }
        if (!info) {
          if (l.kind === 'usb') setOfferRunner(d);
          setResult({ ok: false, text: l.kind === 'usb' ? 'The Tariro runner is not on this board yet. Install it once (about 20 seconds); after that programs upload in a second or two, by cable or Bluetooth.' : 'The board did not answer. The Tariro runner must be installed once over a USB cable, and the module must be on the board’s RX and TX pins.' });
          return;
        }
        setBusy('Uploading the program…');
        await sendToRunner(l.link, l.received, target.bytes, sleep, setProgress);
        setResult({ ok: true, text: `The program is on ${board.name} and running. It stays there, and runs again whenever the board is switched on.` });
      } else {
        setBusy('Connecting…');
        const l = await open(d, 115_200);
        setBusy('Uploading main.py…');
        await uploadMicroPython(l.link, l.received, target.code, { sleep, ...(l.maxWrite ? { maxWrite: l.maxWrite } : {}), onProgress: setProgress });
        setResult({ ok: true, text: `main.py is on ${board.name}; the board restarted and is running it.` });
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  /** Install the runner through the board's bootloader (USB only), then send the program. */
  const installRunner = async (d: Device) => {
    setResult(null);
    setOfferRunner(null);
    try {
      setBusy('Installing the Tariro runner…');
      const l = await open(d, 115_200);
      await flashOptiboot(l.link, l.received, hexToBytes(runnerHex), { sleep, onProgress: (p) => setProgress(p.phase === 'writing' ? p.done * 0.5 : p.phase === 'verifying' ? 0.5 + p.done * 0.5 : p.done) });
      await l.link.setBaud?.(9600);
      await sleep(1500);
      setBusy(null);
      await send(d);
    } catch (e) {
      fail(e);
      setBusy(null);
    }
  };

  /** An ESP32 with MicroPython: install the Bluetooth set-up (boot.py) over USB, once. */
  const setUpBluetooth = async (d: Device) => {
    setResult(null);
    try {
      setBusy('Setting up Bluetooth on the board…');
      const l = await open(d, 115_200);
      await uploadMicroPython(l.link, l.received, MICROPYTHON_BLE_BOOT, { sleep, onProgress: setProgress }, 'boot.py');
      setResult({ ok: true, text: `${board.name} now shows up over Bluetooth LE as "Tariro-…". Next time choose Bluetooth LE.` });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <section className="modal send-board" role="dialog" aria-modal="true" aria-labelledby="send-title" data-testid="send-board">
        <header className="picker-head">
          <h2 id="send-title">Upload to {board.name}</h2>
          <button type="button" className="picker-close" onClick={onClose} disabled={!!busy} aria-label="Close">
            <X className="icon" />
          </button>
        </header>
        <div className="send-body">
          {target.kind === 'none' ? (
            <p className="send-note" data-testid="send-none">
              {target.why}
            </p>
          ) : !linksAvailable() ? (
            <p className="send-note">Uploading from here works in the Tariro Studio app on Android, with a USB-OTG cable or Bluetooth. On a computer, use Tariro Studio for the desktop.</p>
          ) : (
            <>
              <p className="send-lead">{target.kind === 'runner' ? `Your blocks become a ${target.bytes.length}-byte program for the Tariro runner on the board.` : 'Your program goes to the board as main.py, and runs when it starts.'}</p>
              <div className="send-ways" role="radiogroup" aria-label="How the board is connected">
                {(
                  [
                    ['usb', Usb, 'USB cable', 'OTG adapter'],
                    ...(target.kind === 'runner' ? ([['bluetooth', Bluetooth, 'Bluetooth', 'HC-05, paired']] as const) : []),
                    ['ble', Bluetooth, 'Bluetooth LE', target.kind === 'runner' ? 'HM-10' : 'ESP32'],
                  ] as const
                ).map(([kind, Icon, label, hint]) => (
                  <button key={kind} type="button" role="radio" aria-checked={via === kind} className={`send-way${via === kind ? ' on' : ''}`} onClick={() => void choose(kind)} disabled={!!busy} data-testid={`send-via-${kind}`}>
                    <Icon className="icon" aria-hidden="true" />
                    <b>{label}</b>
                    <small>{hint}</small>
                  </button>
                ))}
              </div>
              {devices && (
                <ul className="send-devices">
                  {devices.length === 0 && <li className="send-note">{via === 'usb' ? 'No board found. Plug it in with a USB-OTG adapter and a data cable.' : 'No paired module. Pair the HC-05 in the phone’s Bluetooth settings (PIN 1234 or 0000).'}</li>}
                  {devices.map((d) => (
                    <li key={d.id}>
                      <button type="button" className="send-device" onClick={() => void send(d)} disabled={!!busy}>
                        <span>
                          <b>{d.name}</b>
                          {d.detail && <small>{d.detail}</small>}
                        </span>
                        <span className="send-go">Upload</span>
                      </button>
                      {target.kind === 'micropython' && d.kind === 'usb' && (
                        <button type="button" className="btn ghost small" onClick={() => void setUpBluetooth(d)} disabled={!!busy}>
                          Set up Bluetooth on this board
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {busy && (
                <div className="send-busy" role="status">
                  <span>{busy}</span>
                  <progress max={1} value={progress} />
                </div>
              )}
              {result && (
                <p className={`send-result ${result.ok ? 'ok' : 'bad'}`} role="status" data-testid="send-result">
                  {result.ok ? <CircleCheck className="icon" aria-hidden="true" /> : <CircleX className="icon" aria-hidden="true" />}
                  {result.text}
                </p>
              )}
              {offerRunner && (
                <button type="button" className="btn primary" onClick={() => void installRunner(offerRunner)} disabled={!!busy} data-testid="send-install-runner">
                  Install (or update) the Tariro runner
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

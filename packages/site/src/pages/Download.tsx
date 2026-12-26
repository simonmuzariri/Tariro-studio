import { useEffect, useState, type ReactNode } from 'react';
import { formatBytes, useTitle } from '../lib';
import { Icons, Link, Pin } from '../ui';

interface FileInfo {
  file: string;
  kind: 'linux-appimage' | 'linux-deb' | 'windows-zip' | 'windows-exe' | 'android-apk';
  bytes: number;
  modified: string;
  sha256: string | null;
}

function Platform({ icon, title, text, files, missing, steps, action }: { icon: ReactNode; title: string; text: ReactNode; files: FileInfo[]; missing: string; steps: ReactNode; action?: ReactNode }) {
  return (
    <article className="dl" data-testid={`dl-${title.toLowerCase().replace(/\W+/g, '-')}`}>
      <span className="os">{icon}</span>
      <div>
        <h3>{title}</h3>
        <p>{text}</p>
        {files.map((f) => (
          <p key={f.file} className="file">
            {f.file} · {formatBytes(f.bytes)} · built {new Date(f.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
            {f.sha256 && (
              <>
                <br />
                SHA-256 {f.sha256}
              </>
            )}
          </p>
        ))}
        {!files.length && <p className="file">{missing}</p>}
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--text)' }}>How to install</summary>
          <div style={{ color: 'var(--text-2)', fontSize: 15, marginTop: 8 }}>{steps}</div>
        </details>
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {files.map((f, i) => (
          <a key={f.file} className={`btn small${i === 0 ? ' primary' : ''}`} href={`/downloads/${encodeURIComponent(f.file)}`} download data-testid={`dl-file-${f.kind}`}>
            Download {f.kind === 'linux-appimage' ? 'AppImage' : f.kind === 'linux-deb' ? '.deb' : f.kind === 'android-apk' ? 'APK' : f.kind === 'windows-zip' ? 'zip' : 'installer'}
          </a>
        ))}
        {action}
        {!files.length && !action && (
          <span className="btn small" aria-disabled="true" style={{ cursor: 'default', opacity: 0.6 }}>
            Not available yet
          </span>
        )}
      </div>
    </article>
  );
}

export function Download() {
  useTitle('Download');
  const [files, setFiles] = useState<FileInfo[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/downloads')
        .then((r) => (r.ok ? (r.json() as Promise<FileInfo[]>) : Promise.reject(new Error())))
        .then((f) => {
          if (!alive) return;
          setFiles(f);
          // Checksums of big files are worked out on the server the first time: ask again shortly.
          if (f.some((x) => !x.sha256)) setTimeout(load, 4000);
        })
        .catch(() => alive && setError(true));
    void load();
    return () => {
      alive = false;
    };
  }, []);
  const of = (...kinds: FileInfo['kind'][]) => (files ?? []).filter((f) => kinds.includes(f.kind));
  return (
    <main className="wrap" style={{ paddingBottom: 80 }}>
      <div className="page-head">
        <Pin code="USB">Download</Pin>
        <h1>Get Tariro Studio</h1>
        <p>Install it to upload programs to a board over USB and to work with no internet. Everything else also runs in the browser, with nothing to install.</p>
      </div>
      {error && <p className="note bad">The list of downloads could not be loaded. Try again in a moment.</p>}
      {files === null && !error && <p className="muted">Finding the downloads…</p>}
      {files !== null && (
        <>
          <Platform
            icon={<Icons.Linux size={24} />}
            title="Linux"
            text="64-bit Linux on x86-64. The AppImage runs on most distributions; the .deb installs on Ubuntu, Debian and Linux Mint."
            files={of('linux-appimage', 'linux-deb')}
            missing="No Linux build has been put on this server yet."
            steps={
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                <li>
                  AppImage: make it runnable with <code className="kbd">chmod +x Tariro-Studio-*.AppImage</code>, then open it. If nothing opens on Ubuntu, install what AppImages need once: <code className="kbd">sudo apt install libfuse2t64</code> (<code className="kbd">libfuse2</code> before Ubuntu 24.04).
                </li>
                <li>
                  .deb: <code className="kbd">sudo apt install ./tariro-studio_*_amd64.deb</code>, then find Tariro Studio among your apps.
                </li>
                <li>
                  To upload to a board, add yourself to the dialout group once: <code className="kbd">sudo usermod -aG dialout $USER</code>, then sign out and back in. Tariro Studio tells you if this is needed.
                </li>
              </ol>
            }
          />
          <Platform
            icon={<Icons.Windows size={24} />}
            title="Windows"
            text="Windows 10 and 11, 64-bit."
            files={of('windows-zip', 'windows-exe')}
            missing="The Windows version is not ready to download yet. Until then, use Tariro Studio in the browser."
            steps={
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                <li>Open the downloaded installer and follow its steps. It does not need an administrator password.</li>
                <li>Windows may say it protected your PC, because the installer is not signed yet. Check that the SHA-256 above matches your file, then choose More info and Run anyway.</li>
                <li>Boards with a CH340 USB chip (the Tariro board, Malkon One) need the CH340 driver on some versions of Windows. If the board does not appear under Connect, install it, then plug the board in again.</li>
              </ol>
            }
          />
          <Platform
            icon={<Icons.Phone size={24} />}
            title="Android"
            text="Android 7.0 or later. Build, simulate and save; upload over a USB-OTG cable, or over Bluetooth LE to ESP32 boards."
            files={of('android-apk')}
            missing="No Android build has been put on this server yet."
            steps={
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                <li>Download the APK on the phone and open it.</li>
                <li>When Android asks, allow your browser to install apps, then install.</li>
                <li>{of('android-apk').some((f) => /-test\.apk$/i.test(f.file)) ? 'This is a test build, not from the Play Store.' : 'It does not come from the Play Store.'} Android may warn about that before installing.</li>
                <li>To update, download the new APK and open it. Your projects stay.</li>
              </ol>
            }
          />
          <Platform
            icon={<Icons.Globe size={24} />}
            title="In the browser"
            text="Chrome, Edge or Firefox on a computer or a phone. Build, simulate and save; uploading to a board needs the desktop or Android app."
            files={[]}
            missing="Nothing to download."
            action={
              <a className="btn small primary" href="/app/" data-testid="dl-open-browser">
                Open in the browser
              </a>
            }
            steps={
              <p>
                <Link to="/account">Sign in</Link> and open <a href="/app/">Tariro Studio</a>. Projects are kept in the browser until you save them as a file or online.
              </p>
            }
          />
          <section style={{ marginTop: 64 }} aria-labelledby="req-title">
            <h2 id="req-title" className="group-title">
              System requirements
            </h2>
            <table className="cart-table" style={{ marginTop: 16 }}>
              <tbody>
                <tr>
                  <th scope="row">Computer</th>
                  <td>64-bit (x86-64); about 850 MB of disk for the installed app</td>
                </tr>
                <tr>
                  <th scope="row">Screen</th>
                  <td>1280 × 720 or larger; phones in portrait or landscape</td>
                </tr>
                <tr>
                  <th scope="row">3D workbench</th>
                  <td>A browser engine with WebGL 2 (the desktop app has one built in)</td>
                </tr>
                <tr>
                  <th scope="row">Boards</th>
                  <td>A USB data cable (not a charge-only one); a USB-OTG adapter for Android phones</td>
                </tr>
                <tr>
                  <th scope="row">Internet</th>
                  <td>Not needed once installed. Signing in, projects online and live classes need it.</td>
                </tr>
                <tr>
                  <th scope="row">PCB Designer</th>
                  <td>On Linux and Windows, Tariro Studio downloads its PCB engine by itself the first time it opens: 1 to 1.5 GB to download, and up to 10 GB of free disk. On Android and in the browser it needs no download, only signing in.</td>
                </tr>
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}

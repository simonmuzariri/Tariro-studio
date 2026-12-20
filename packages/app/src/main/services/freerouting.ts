/**
 * The autorouter: Freerouting (GPL-3, Java), run as a separate program, like the PCB engine.
 *
 * KiCad has no autorouter and its command line cannot write Specctra files, so the board goes
 * through KiCad's own Python (pcbnew.ExportSpecctraDSN / ImportSpecctraSES) on a copy:
 *   board copy → DSN → Freerouting → SES → imported into the copy → DRC → the user applies it or not.
 *
 * Nothing from the renderer is run: the Python program below is fixed, Freerouting gets file paths
 * this app made in its own cache folder, and both run without a shell and with time limits.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The Python side, run in KiCad's Python with `-c`. Commands:
 *   nets   BOARD                 → JSON: every net with its pad count, whether it has a pour, whether it has tracks
 *   export BOARD DSN             → JSON {ok}
 *   import BOARD SES OUT NETS    → JSON {ok, tracks, vias, lengthMm}: the routes merged into a copy of BOARD.
 *                                  NETS is a JSON list; [] keeps every new route, otherwise only routes on those nets.
 */
export const ROUTE_PY = String.raw`
import sys, json, pcbnew
op = sys.argv[1]
def out(v):
    sys.stdout.write('@@TARIRO@@' + json.dumps(v) + '\n')
b = pcbnew.LoadBoard(sys.argv[2])
if op == 'nets':
    pads = {}
    for fp in b.GetFootprints():
        for p in fp.Pads():
            n = p.GetNetname()
            if n: pads[n] = pads.get(n, 0) + 1
    pours = set(z.GetNetname() for z in b.Zones() if z.GetNetname() and not z.GetIsRuleArea())
    tracked = set(t.GetNetname() for t in b.GetTracks())
    out({'nets': [{'name': n, 'pads': c, 'pour': n in pours, 'routed': n in tracked} for n, c in sorted(pads.items())]})
elif op == 'export':
    out({'ok': bool(pcbnew.ExportSpecctraDSN(b, sys.argv[3]))})
elif op == 'import':
    ses, dest, nets = sys.argv[3], sys.argv[4], set(json.loads(sys.argv[5]))
    def key(t):
        if t.GetClass() == 'PCB_VIA':
            return ('v', t.GetPosition().x, t.GetPosition().y, t.GetNetname())
        s, e = (t.GetStart().x, t.GetStart().y), (t.GetEnd().x, t.GetEnd().y)
        return ('t', t.GetLayer(), min(s, e), max(s, e), t.GetNetname())
    before = set(key(t) for t in b.GetTracks())
    routed = pcbnew.LoadBoard(sys.argv[2])
    if not pcbnew.ImportSpecctraSES(routed, ses):
        out({'ok': False})
        sys.exit(0)
    new = [t for t in routed.GetTracks() if key(t) not in before and (not nets or t.GetNetname() in nets)]
    # Start again from the original board and add only the new routes, so nothing the user drew moves.
    for t in new:
        c = t.Duplicate()
        c.SetParent(b)
        b.Add(c)
        c.SetNet(b.FindNet(t.GetNetname()))
    vias = [t for t in new if t.GetClass() == 'PCB_VIA']
    length = sum(t.GetLength() for t in new if t.GetClass() != 'PCB_VIA') / 1e6
    pcbnew.SaveBoard(dest, b)
    out({'ok': True, 'tracks': len(new) - len(vias), 'vias': len(vias), 'lengthMm': round(length, 2)})
`;

/** The JSON line the Python program printed (KiCad may print warnings around it). */
export function pyResult<T>(stdout: string): T | undefined {
  const line = stdout.split('\n').find((l) => l.startsWith('@@TARIRO@@'));
  if (!line) return undefined;
  try {
    return JSON.parse(line.slice('@@TARIRO@@'.length)) as T;
  } catch {
    return undefined;
  }
}

/** Mark every existing wire and via in a DSN's wiring as protected, so Freerouting keeps them as they are. */
export function protectWiring(dsn: string): string {
  const at = dsn.indexOf('(wiring');
  if (at < 0) return dsn;
  return dsn.slice(0, at) + dsn.slice(at).replace(/\(type route\)/g, '(type protect)');
}

export interface FreeroutingInstall {
  java: string;
  jar: string;
  version: string;
}

function javaMajor(java: string): number | undefined {
  try {
    const r = spawnSync(java, ['-version'], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
    const m = /version "(\d+)(?:\.(\d+))?/.exec(`${r.stderr}${r.stdout}`);
    if (!m) return undefined;
    const major = Number(m[1]);
    return major === 1 ? Number(m[2]) : major;
  } catch {
    return undefined;
  }
}

/**
 * Find Java 21+ (TARIRO_JAVA, JAVA_HOME, PATH) and the Freerouting jar (TARIRO_FREEROUTING_JAR, the
 * app's resources, or a freerouting folder in the app's data folder). Undefined + why when missing.
 */
export function findFreerouting(resourcesDir: string, userData: string): FreeroutingInstall | { problem: string } {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const javas = [process.env['TARIRO_JAVA'], process.env['JAVA_HOME'] && join(process.env['JAVA_HOME'], 'bin', exe), exe].filter((j): j is string => !!j);
  const java = javas.find((j) => (javaMajor(j) ?? 0) >= 21);
  const dirs = [join(resourcesDir, 'freerouting'), join(userData, 'freerouting')];
  const fromEnv = process.env['TARIRO_FREEROUTING_JAR'];
  let jar = fromEnv && existsSync(fromEnv) ? fromEnv : undefined;
  for (const d of dirs) {
    if (jar || !existsSync(d)) continue;
    const j = readdirSync(d)
      .filter((f) => /^freerouting-[\d.]+\.jar$/.test(f))
      .sort()
      .pop();
    if (j) jar = join(d, j);
  }
  if (!jar) return { problem: `The autorouter (Freerouting) is not installed. Put freerouting-<version>.jar in ${dirs[1]}.` };
  if (!java) return { problem: 'The autorouter needs Java 21 or later, which was not found. Install a Java runtime (for example Eclipse Temurin 21).' };
  return { java, jar, version: /freerouting-([\d.]+)\.jar$/.exec(jar)?.[1] ?? '' };
}

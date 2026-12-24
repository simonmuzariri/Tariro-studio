/**
 * The PCB Designer's engineering tools on top of the project service: the autorouter, board facts,
 * design rules and the manufacturing wizard (checks → files → package → readiness report).
 *
 * Every result comes from the PCB engine's own data (DRC, board statistics, its Gerber writer);
 * the wizard never calls a board ready when a required check failed or could not run.
 */
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { zipSync } from 'fflate';
import {
  assessReadiness,
  designRuleProblems,
  isReady,
  parseBoardStats,
  readDesignRules,
  readinessText,
  writeDesignRules,
  type AutorouteOptions,
  type AutorouteResult,
  type AutorouterStatus,
  type BoardInfo,
  type CheckReport,
  type DesignRules,
  type ManufacturingCapabilities,
  type ReadinessReport,
} from '@tariro-studio/core';
import { findFreerouting, protectWiring, pyResult, ROUTE_PY, type FreeroutingInstall } from './freerouting.js';
import { runProcess, type KicadService } from './kicad.js';
import { copperLayers, PcbError, type PcbProjectService, type Resolved } from './pcb-projects.js';

type Net = { name: string; pads: number; pour: boolean; routed: boolean };

export class PcbStudio {
  private router: FreeroutingInstall | { problem: string } | undefined;
  /** Routed boards waiting for the user to apply or discard them: token → project id and file. */
  private readonly pending = new Map<string, { id: string; file: string }>();

  constructor(
    private readonly projects: PcbProjectService,
    private readonly kicad: KicadService,
    private readonly dirs: { resources: string; userData: string },
    private readonly log: (line: string) => void,
  ) {}

  // ───────────── autorouter ─────────────

  autorouterStatus(refresh = false): AutorouterStatus {
    if (refresh || !this.router) this.router = findFreerouting(this.dirs.resources, this.dirs.userData);
    const k = this.kicad.locate();
    if ('problem' in this.router) return { available: false, problem: this.router.problem, version: null };
    if (!k) return { available: false, problem: 'The PCB engine is not installed.', version: this.router.version };
    if (!k.python) return { available: false, problem: 'The PCB engine on this computer has no Python, which the autorouter needs to exchange the board.', version: this.router.version };
    return { available: true, version: this.router.version };
  }

  private async py<T>(args: string[], what: string, timeoutMs = 180_000): Promise<T> {
    const res = await this.kicad.python(ROUTE_PY, args, { timeoutMs });
    if (res.timedOut) throw new PcbError(`The PCB engine took too long to ${what}.`);
    const v = pyResult<T>(res.stdout);
    if (!v) {
      const msg = `${res.stderr}`.trim().split('\n').filter(Boolean).slice(-3).join(' ');
      throw new PcbError(`The PCB engine could not ${what}${msg ? `: ${msg}` : '.'}`);
    }
    return v;
  }

  /** A copy of the board (with the project file and library tables, so rules and parts resolve). */
  private boardCopy(r: Resolved, what: string): { dir: string; pcb: string } {
    const dir = this.projects.cacheDir(r, what);
    const pcb = join(dir, basename(r.pcb));
    cpSync(this.projects.need(r, 'pcb'), pcb);
    if (existsSync(r.pro)) cpSync(r.pro, join(dir, basename(r.pro).replace(/\.kicad_pro$/, '') + '.kicad_pro'));
    for (const f of ['fp-lib-table', 'sym-lib-table']) if (existsSync(join(r.dir, f))) cpSync(join(r.dir, f), join(dir, f));
    return { dir, pcb };
  }

  async autorouteNets(id: string): Promise<{ nets: Net[] }> {
    const r = this.projects.resolve(id);
    const v = await this.py<{ nets: Net[] }>(['nets', this.projects.need(r, 'pcb')], 'read the nets');
    return { nets: v.nets.filter((n) => n.pads >= 2) };
  }

  async autoroute(id: string, o: AutorouteOptions): Promise<AutorouteResult> {
    const status = this.autorouterStatus();
    if (!status.available) throw new PcbError(status.problem ?? 'The autorouter is not available.');
    const fr = this.router as FreeroutingInstall;
    const r = this.projects.resolve(id);
    const started = Date.now();
    const work = this.boardCopy(r, 'autoroute');
    this.log('autorouter: Reading the nets');

    // Which nets: the ones asked for (or all), minus the ones left to a copper pour.
    const all = (await this.autorouteNets(id)).nets;
    let nets = o.nets.length ? all.filter((n) => o.nets.includes(n.name)) : all;
    if (o.skipPourNets) nets = nets.filter((n) => !n.pour);
    if (!nets.length) throw new PcbError('There are no nets to route with these settings.');
    const keep = o.nets.length || o.skipPourNets ? nets.map((n) => n.name) : [];

    const dsn = join(work.dir, 'board.dsn');
    const ses = join(work.dir, 'board.ses');
    this.log('autorouter: Preparing the board for the router');
    const exp = await this.py<{ ok: boolean }>(['export', work.pcb, dsn], 'prepare the board for the autorouter');
    if (!exp.ok || !existsSync(dsn)) throw new PcbError('The board could not be prepared for the autorouter (Specctra export failed). Check that it has an outline.');
    if (o.keepExisting) writeFileSync(dsn, protectWiring(readFileSync(dsn, 'utf8')));

    this.log(`autorouter: ${nets.length} nets, ${o.passes} passes`);
    const lines: string[] = [];
    const args = ['-Xmx1024m', '-jar', fr.jar, '-de', dsn, '-do', ses, '-mp', String(o.passes), '--gui.enabled=false'];
    if (!o.optimize) args.push('--router.optimizer.enabled=false');
    const run = await runProcess({ cmd: fr.java, pre: [] }, args, {
      timeoutMs: 15 * 60_000,
      cwd: work.dir,
      stdoutLines: true,
      onLine: (l) => {
        const t = l.replace(/^\S+ \S+ +\w+ +(\[[^\]]*\] )?/, '');
        if (/unrouted|completed|pass #|score|Saving|error|fail/i.test(t)) {
          lines.push(t);
          this.log(`autorouter: ${t.slice(0, 300)}`);
        }
      },
    });
    if (run.timedOut) throw new PcbError('The autorouter took longer than 15 minutes and was stopped. Route fewer nets at a time, or route the hardest ones by hand first.');
    if (!existsSync(ses)) throw new PcbError(`The autorouter did not finish${lines.length ? `: ${lines.slice(-2).join(' ')}` : '.'}`);

    const routed = join(work.dir, 'routed', basename(r.pcb));
    mkdirSync(join(work.dir, 'routed'), { recursive: true });
    for (const f of readdirSync(work.dir)) if (/\.kicad_pro$|-lib-table$/.test(f)) cpSync(join(work.dir, f), join(work.dir, 'routed', f));
    this.log('autorouter: Bringing the routes back into the board');
    const imp = await this.py<{ ok: boolean; tracks: number; vias: number; lengthMm: number }>(['import', work.pcb, ses, routed, JSON.stringify(keep)], 'bring the routes back into the board');
    if (!imp.ok) throw new PcbError('The routes could not be read back into the board.');
    this.log('autorouter: Checking the routed board');
    const after = await this.drc(join(work.dir, 'routed'), routed);

    const token = randomBytes(8).toString('hex');
    this.pending.set(token, { id, file: routed });
    return {
      token,
      netsRouted: nets.length,
      added: { tracks: imp.tracks, vias: imp.vias, lengthMm: imp.lengthMm },
      after: { unconnected: after.unconnected, errors: after.ruleErrors, types: [...new Set(after.violations.filter((v) => v.severity === 'error' && v.type !== 'unconnected_items').map((v) => v.type))] },
      seconds: Math.round((Date.now() - started) / 100) / 10,
      log: lines.slice(-12),
    };
  }

  /** Put the routed board in place of the project's board (a snapshot of the old one is kept). */
  applyRoute(token: string): void {
    const p = this.pending.get(token);
    if (!p || !existsSync(p.file)) throw new PcbError('That routing result is no longer available. Run the autorouter again.');
    if (this.kicad.editing(p.id)) throw new PcbError('Close the project in the editor first, so it does not overwrite the routed board.');
    const r = this.projects.resolve(p.id);
    this.projects.snapshot(r);
    const tmp = `${r.pcb}.tariro-tmp`;
    cpSync(p.file, tmp);
    renameSync(tmp, r.pcb);
    this.pending.delete(token);
  }

  discardRoute(token: string): void {
    this.pending.delete(token);
  }

  private async drc(dir: string, pcb: string): Promise<CheckReport & { violations: CheckReport['violations'] }> {
    const { parseCheckReport } = await import('@tariro-studio/core');
    const file = join(dir, `drc-${randomBytes(3).toString('hex')}.json`);
    const args = ['pcb', 'drc', '--format', 'json', '--severity-error', '--units', 'mm', '--output', file];
    if ((this.kicad.locate()?.major ?? 8) >= 9) args.push('--refill-zones');
    await this.projects.run([...args, pcb], 'check the board', 420_000);
    return parseCheckReport('drc', readFileSync(file, 'utf8'));
  }

  // ───────────── board facts and rules ─────────────

  async boardInfo(id: string): Promise<BoardInfo> {
    const r = this.projects.resolve(id);
    const pcb = this.projects.need(r, 'pcb');
    if ((this.kicad.locate()?.major ?? 8) < 9) throw new PcbError('Board measurements need PCB engine version 9 or later.');
    const out = this.projects.cacheDir(r, 'stats');
    const file = join(out, 'stats.json');
    await this.projects.run(['pcb', 'export', 'stats', '--format', 'json', '--units', 'mm', '--output', file, pcb], 'measure the board');
    const text = readFileSync(pcb, 'utf8');
    const tracks = (text.match(/\n\s*\((segment|arc)\b/g) ?? []).length;
    return parseBoardStats(readFileSync(file, 'utf8'), copperLayers(pcb), tracks);
  }

  rules(id: string): DesignRules {
    const r = this.projects.resolve(id);
    if (!existsSync(r.pro)) throw new PcbError('This project has no .kicad_pro file.');
    return readDesignRules(readFileSync(r.pro, 'utf8'));
  }

  setRules(id: string, rules: DesignRules): void {
    const r = this.projects.resolve(id);
    const problems = designRuleProblems(rules);
    if (problems.length) throw new PcbError(problems.join(' '));
    if (this.kicad.editing(id)) throw new PcbError('Close the project in the editor first: it keeps its own copy of the rules and would overwrite these when it saves.');
    if (!existsSync(r.pro)) throw new PcbError('This project has no .kicad_pro file.');
    this.projects.snapshot(r);
    const next = writeDesignRules(readFileSync(r.pro, 'utf8'), rules);
    writeFileSync(`${r.pro}.tariro-tmp`, next);
    renameSync(`${r.pro}.tariro-tmp`, r.pro);
  }

  // ───────────── manufacturing wizard ─────────────

  /**
   * Check the board, make the Gerber, drill, BOM, position and IPC-D-356 files, package them with a
   * readiness report, and say plainly whether the board is ready to manufacture.
   */
  async manufacturing(id: string, capabilities: ManufacturingCapabilities | null, step: (s: string) => void = () => {}): Promise<ReadinessReport> {
    const r = this.projects.resolve(id);
    this.projects.need(r, 'pcb');
    const generatedAt = new Date().toISOString();

    step('Measuring the board');
    let board: BoardInfo | null = null;
    try {
      board = await this.boardInfo(id);
    } catch (e) {
      this.log(`board stats: ${(e as Error).message}`);
    }

    step('Running the design rules check');
    let drc: CheckReport | null = null;
    let drcError: string | undefined;
    try {
      drc = await this.projects.check(id, 'drc');
    } catch (e) {
      drcError = (e as Error).message;
      this.log(`drc: ${drcError}`);
    }

    let rules: DesignRules | null = null;
    try {
      rules = this.rules(id);
    } catch {
      /* no project file */
    }

    step('Making the Gerber and drill files');
    let outputs: string[] | null = null;
    let outputError: string | undefined;
    const fab = join(r.dir, 'fabrication');
    const pkg = join(fab, 'package');
    rmSync(pkg, { recursive: true, force: true });
    mkdirSync(pkg, { recursive: true });
    try {
      const made = await this.projects.exportFiles(id, 'gerbers');
      const gdir = join(r.dir, made.files[0] ? made.files[0].split('/').slice(0, -1).join('/') : 'fabrication/gerbers');
      outputs = existsSync(gdir) ? readdirSync(gdir) : [];
      for (const f of outputs) cpSync(join(gdir, f), join(pkg, f));
    } catch (e) {
      outputError = `The files could not be made: ${(e as Error).message}`;
    }

    const extras: string[] = [];
    step('Making the assembly files');
    const extra = async (what: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        this.log(`${what}: ${(e as Error).message}`);
      }
    };
    if (existsSync(r.sch)) {
      await extra('bom', async () => {
        const res = await this.projects.exportFiles(id, 'bom');
        for (const f of res.files) cpSync(join(r.dir, f), join(pkg, basename(f)));
        extras.push(...res.files.map((f) => basename(f)));
      });
    }
    await extra('positions', async () => {
      const res = await this.projects.exportFiles(id, 'pos');
      for (const f of res.files) cpSync(join(r.dir, f), join(pkg, basename(f)));
      extras.push(...res.files.map((f) => basename(f)));
    });
    await extra('ipc-d-356', async () => {
      const f = join(pkg, `${r.base}-netlist.ipc`);
      await this.projects.run(['pcb', 'export', 'ipcd356', '--output', f, r.pcb], 'export the IPC-D-356 netlist');
      if (existsSync(f)) extras.push(basename(f));
    });

    const checks = assessReadiness({
      board,
      drc: drc && {
        ruleErrors: drc.ruleErrors,
        unconnected: drc.unconnected,
        parity: drc.parity,
        outlineErrors: drc.violations.filter((v) => v.severity === 'error' && /outline|edge_cuts/i.test(v.type)).length,
        violationTypes: drc.violations.filter((v) => v.severity === 'error' && v.type !== 'unconnected_items').map((v) => v.type),
      },
      hasSchematic: existsSync(r.sch),
      rules,
      outputs,
      ...(outputError ? { outputError } : {}),
      ...(drcError ? { drcError } : {}),
      capabilities,
    });
    const ready = isReady(checks);

    step('Packaging');
    writeFileSync(join(pkg, 'READINESS-REPORT.txt'), readinessText(r.base, { ready, checks, board, generatedAt }));
    const zip: Record<string, Uint8Array> = {};
    for (const f of readdirSync(pkg)) zip[f] = new Uint8Array(readFileSync(join(pkg, f)));
    const zipFile = join(fab, `${r.base}-manufacturing${ready ? '' : '-NOT-READY'}.zip`);
    for (const f of readdirSync(fab)) if (/-manufacturing(-NOT-READY)?\.zip$/.test(f)) rmSync(join(fab, f));
    writeFileSync(zipFile, zipSync(zip, { level: 6 }));
    return { ready, checks, board, zip: relative(r.dir, zipFile), files: Object.keys(zip).sort(), generatedAt };
  }

  /** The manufacturing package's bytes (for an order upload); only the file the wizard made. */
  packageBytes(id: string): { name: string; bytes: Uint8Array; ready: boolean } {
    const r = this.projects.resolve(id);
    const fab = join(r.dir, 'fabrication');
    const f = existsSync(fab) ? readdirSync(fab).find((n) => /-manufacturing(-NOT-READY)?\.zip$/.test(n)) : undefined;
    if (!f) throw new PcbError('Make the manufacturing package first.');
    return { name: f, bytes: new Uint8Array(readFileSync(join(fab, f))), ready: !f.includes('-NOT-READY') };
  }
}

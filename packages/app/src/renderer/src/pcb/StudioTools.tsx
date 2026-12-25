/**
 * The PCB Designer's engineering tools: the autorouter, the board's facts and design rules, and the
 * manufacturing wizard. Every number shown comes from the PCB engine (its board statistics, DRC and
 * file writers); the wizard says "ready" only when every required check passed.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { designRuleProblems, type AutorouteResult, type AutorouterStatus, type BoardInfo, type DesignRules, type PcbProjectInfo, type ReadinessReport } from '@tariro-studio/core';
import { CircleAlert, CircleCheck, CircleDot, Download, Eye, FolderOpen, Info, LoaderCircle, Ruler, Search, Wand2 as Wand } from '../ui/icons';
import { Busy, Note, isError, usePcbHost } from './ui';
import type { GerberSource } from './GerberViewer';

const GerberViewer = lazy(() => import('./GerberViewer'));

type Net = { name: string; pads: number; pour: boolean; routed: boolean };
const n1 = (v: number | null | undefined, unit = 'mm') => (v === null || v === undefined ? 'unknown' : `${+v.toFixed(3)} ${unit}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ───────────────────────── autorouter ─────────────────────────

export function AutoroutePanel({ project, editing, log, onClose, onApplied }: { project: PcbProjectInfo; editing: boolean; log: string[]; onClose(): void; onApplied(): void }) {
  const [status, setStatus] = useState<AutorouterStatus | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; nets: Net[] | { error: string } } | null>(null);
  const nets = loaded && loaded.id === project.id ? loaded.nets : null;
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [keepExisting, setKeepExisting] = useState(true);
  const [skipPourNets, setSkipPourNets] = useState(true);
  const [passes, setPasses] = useState(20);
  const [optimize, setOptimize] = useState(true);
  const [run, setRun] = useState<AutorouteResult | { error: string } | 'busy' | null>(null);
  const [startLog, setStartLog] = useState(0);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  // The panel scrolls: bring the result (or the routing progress) into view when it appears.
  useEffect(() => resultRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), [run]);

  useEffect(() => {
    void window.studio.pcb.autorouter(false).then(setStatus);
  }, []);
  useEffect(() => {
    if (!status?.available) return;
    const id = project.id;
    void window.studio.pcb.autorouteNets(id).then((r) => setLoaded({ id, nets: isError(r) ? r : r.nets }));
  }, [status, project.id]);

  const list = nets && !isError(nets) ? nets : [];
  const pourNets = list.filter((n) => n.pour);
  const shown = list.filter((n) => n.name.toLowerCase().includes(query.trim().toLowerCase()));
  const toRoute = (scope === 'all' ? list : list.filter((n) => chosen.has(n.name))).filter((n) => !(skipPourNets && n.pour));

  const start = async () => {
    setApplied(null);
    setStartLog(log.length);
    setRun('busy');
    const r = await window.studio.pcb.autoroute(project.id, { nets: scope === 'all' ? [] : [...chosen], keepExisting, skipPourNets, passes, optimize });
    setRun(r);
  };
  const apply = async () => {
    if (!run || run === 'busy' || isError(run)) return;
    setApplying(true);
    const r = await window.studio.pcb.autorouteApply(run.token);
    setApplying(false);
    if (isError(r)) return setApplied(`error:${r.error}`);
    setApplied('ok');
    setRun(null);
    onApplied();
  };
  const discard = async () => {
    if (run && run !== 'busy' && !isError(run)) await window.studio.pcb.autorouteDiscard(run.token);
    setRun(null);
  };
  const progress = log
    .slice(startLog)
    .filter((l) => l.startsWith('autorouter:'))
    .map((l) => l.slice('autorouter:'.length).trim())
    .slice(-4);

  return (
    <aside className="pcb-tool" aria-label="Autorouter" data-testid="pcb-autorouter">
      <header>
        <h3>
          <Wand className="icon sm" aria-hidden="true" />
          Autorouter
        </h3>
        <button type="button" className="btn ghost small" onClick={onClose}>
          Close
        </button>
      </header>
      {status === null ? (
        <Busy text="Looking for the autorouter…" />
      ) : !status.available ? (
        <Note kind="warn">{status.problem}</Note>
      ) : (
        <>
          <p className="pcb-hint first">Routes a copy of the board, checks it with DRC, then lets you apply it. Tracks you have drawn stay where they are.</p>
          <fieldset className="pcb-fieldset">
            <legend>Nets</legend>
            <label className="pcb-radio">
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Every net
            </label>
            <label className="pcb-radio">
              <input type="radio" checked={scope === 'some'} onChange={() => setScope('some')} data-testid="pcb-route-some" /> Only the nets I choose
            </label>
            {scope === 'some' &&
              (nets === null ? (
                <Busy text="Reading the nets…" />
              ) : isError(nets) ? (
                <Note kind="error">{nets.error}</Note>
              ) : (
                <div className="pcb-netpick">
                  <div className="pcb-search">
                    <Search className="icon sm" aria-hidden="true" />
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a net" aria-label="Find a net" />
                  </div>
                  <ul>
                    {shown.map((n) => (
                      <li key={n.name}>
                        <label>
                          <input
                            type="checkbox"
                            checked={chosen.has(n.name)}
                            onChange={(e) =>
                              setChosen((s) => {
                                const next = new Set(s);
                                if (e.target.checked) next.add(n.name);
                                else next.delete(n.name);
                                return next;
                              })
                            }
                          />
                          <code>{n.name}</code>
                          <span className="muted">{n.pads} pads</span>
                          {n.pour && <span className="pcb-tag">pour</span>}
                          {n.routed && <span className="pcb-tag">has tracks</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </fieldset>
          <fieldset className="pcb-fieldset">
            <legend>Options</legend>
            <label className="pcb-check">
              <input type="checkbox" checked={keepExisting} onChange={(e) => setKeepExisting(e.target.checked)} /> Keep my tracks exactly as drawn
            </label>
            <label className="pcb-check">
              <input type="checkbox" checked={skipPourNets} onChange={(e) => setSkipPourNets(e.target.checked)} /> Leave nets with a copper pour to the pour{pourNets.length ? ` (${pourNets.map((n) => n.name).join(', ')})` : ''}
            </label>
            <label className="pcb-check">
              <input type="checkbox" checked={optimize} onChange={(e) => setOptimize(e.target.checked)} /> Tidy the routes afterwards (shorter tracks, fewer vias)
            </label>
            <label className="pcb-range">
              <span>
                Routing passes <strong>{passes}</strong>
              </span>
              <input type="range" min={5} max={100} step={5} value={passes} onChange={(e) => setPasses(Number(e.target.value))} />
              <span className="muted">More passes route difficult boards more completely, but take longer.</span>
            </label>
          </fieldset>
          <button type="button" className="btn primary" disabled={run === 'busy' || (scope === 'some' && toRoute.length === 0) || (nets !== null && !isError(nets) && toRoute.length === 0)} onClick={() => void start()} data-testid="pcb-autoroute-run">
            {run === 'busy' ? <LoaderCircle className="icon sm spin" aria-hidden="true" /> : <Wand className="icon sm" aria-hidden="true" />}
            {run === 'busy' ? 'Routing' : `Route ${nets && !isError(nets) ? plural(toRoute.length, 'net') : ''}`}
          </button>
          {run === 'busy' && (
            <div className="pcb-progress" role="status">
              {progress.length ? progress.map((l, i) => <p key={i}>{l}</p>) : <p>Preparing the board…</p>}
            </div>
          )}
          {run && run !== 'busy' && isError(run) && <Note kind="error">{run.error}</Note>}
          {run && run !== 'busy' && !isError(run) && (
            <section className="pcb-route-result" data-testid="pcb-autoroute-result" ref={resultRef}>
              <p className={`pcb-summary ${run.after.unconnected || run.after.errors ? 'bad' : 'good'}`}>
                {run.after.unconnected === 0 ? 'Every connection routed' : `${plural(run.after.unconnected, 'connection')} still unrouted`}
              </p>
              <dl className="pcb-facts compact">
                <dt>Nets routed</dt>
                <dd>{run.netsRouted}</dd>
                <dt>Tracks added</dt>
                <dd>{run.added.tracks}</dd>
                <dt>Vias added</dt>
                <dd>{run.added.vias}</dd>
                <dt>Track length</dt>
                <dd>{n1(run.added.lengthMm)}</dd>
                <dt>Still unrouted</dt>
                <dd>{run.after.unconnected}</dd>
                <dt>DRC errors</dt>
                <dd>{run.after.errors}</dd>
                <dt>Time</dt>
                <dd>{run.seconds} s</dd>
              </dl>
              {run.after.errors > 0 && <Note kind="warn">The routed board has {plural(run.after.errors, 'DRC error')} ({run.after.types.join(', ')}). You can apply it and fix them in the PCB editor, or discard it.</Note>}
              {editing && <Note kind="warn">Close the PCB editor first: it would overwrite the routed board when it saves.</Note>}
              <div className="pcb-row">
                <button type="button" className="btn primary small" disabled={editing || applying} onClick={() => void apply()} data-testid="pcb-autoroute-apply">
                  Apply to the board
                </button>
                <button type="button" className="btn small" onClick={() => void discard()}>
                  Discard
                </button>
              </div>
              <p className="pcb-hint">A snapshot of the board is kept first: History can bring it back.</p>
            </section>
          )}
          {applied === 'ok' && <Note kind="ok">The routes are on the board. Run DRC in Checks to confirm.</Note>}
          {applied?.startsWith('error:') && <Note kind="error">{applied.slice(6)}</Note>}
          <p className="pcb-hint">Autorouter: Freerouting {status.version}, run as a separate program.</p>
        </>
      )}
    </aside>
  );
}

// ───────────────────────── board facts and rules ─────────────────────────

function BoardFacts({ info }: { info: BoardInfo }) {
  const holes = info.drills.reduce((s, d) => s + d.count, 0);
  return (
    <dl className="pcb-facts" data-testid="pcb-board-facts">
      <dt>Size</dt>
      <dd>{info.widthMm !== null && info.heightMm !== null ? `${+info.widthMm.toFixed(2)} × ${+info.heightMm.toFixed(2)} mm` : info.hasOutline ? 'unknown' : 'No outline'}</dd>
      <dt>Thickness</dt>
      <dd>{n1(info.thicknessMm)}</dd>
      <dt>Copper layers</dt>
      <dd>
        {info.copperLayers.length} <span className="muted">({info.copperLayers.join(', ')})</span>
      </dd>
      <dt>Thinnest track</dt>
      <dd>{n1(info.minTrackMm)}</dd>
      <dt>Closest tracks</dt>
      <dd>{n1(info.minClearanceMm)}</dd>
      <dt>Smallest hole</dt>
      <dd>{n1(info.minDrillMm)}</dd>
      <dt>Holes</dt>
      <dd>
        {holes}
        {info.drills.some((d) => d.slot) ? ', with slots' : ''}
      </dd>
      <dt>Pads</dt>
      <dd>
        {info.pads.tht} through-hole, {info.pads.smd} SMD
      </dd>
      <dt>Vias</dt>
      <dd>
        {info.vias.through}
        {info.vias.blind + info.vias.buried + info.vias.micro ? `, ${info.vias.blind} blind, ${info.vias.buried} buried, ${info.vias.micro} micro` : ''}
      </dd>
      <dt>Parts</dt>
      <dd>
        {info.components.front} top, {info.components.back} bottom
      </dd>
      <dt>Track segments</dt>
      <dd>{info.tracks}</dd>
    </dl>
  );
}

const MIN_FIELDS: Array<[keyof Omit<DesignRules, 'netclass'>, string, string]> = [
  ['minTrackMm', 'Track width', 'The thinnest track allowed.'],
  ['minClearanceMm', 'Clearance', 'The smallest gap between copper of different nets.'],
  ['minViaDiameterMm', 'Via diameter', 'The smallest via, copper ring included.'],
  ['minViaAnnularMm', 'Via ring', 'The narrowest copper ring around a via hole.'],
  ['minHoleMm', 'Hole', 'The smallest drilled hole.'],
  ['minHoleToHoleMm', 'Hole to hole', 'The smallest distance between two holes.'],
  ['edgeClearanceMm', 'Copper to edge', 'How far copper stays from the board edge.'],
  ['silkClearanceMm', 'Silkscreen clearance', 'How far silkscreen stays from pads.'],
];
const CLASS_FIELDS: Array<[keyof DesignRules['netclass'], string]> = [
  ['trackMm', 'Track width'],
  ['clearanceMm', 'Clearance'],
  ['viaDiameterMm', 'Via diameter'],
  ['viaDrillMm', 'Via drill'],
  ['diffPairWidthMm', 'Differential pair width'],
  ['diffPairGapMm', 'Differential pair gap'],
];

function MmInput({ value, onChange, label, testId }: { value: number; onChange(v: number): void; label: string; testId?: string }) {
  const [typed, setText] = useState(String(value));
  // What was typed, while it still means this value (so "0." can be typed); otherwise the value.
  const text = typed === '' || Number(typed) === value ? typed : String(value);
  return (
    <span className="pcb-mm">
      <input
        type="number"
        min={0}
        step={0.01}
        value={text}
        aria-label={label}
        data-testid={testId}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(v)) onChange(v);
        }}
      />
      mm
    </span>
  );
}

export function RulesTab({ project, revision, kicadReady, editing, onEdit }: { project: PcbProjectInfo; revision: number; kicadReady: boolean; editing: boolean; onEdit(): void }) {
  const { online } = usePcbHost();
  const ready = kicadReady || online;
  const infoKey = `${project.id}|${revision}`;
  const [measured, setInfo] = useState<{ key: string; info: BoardInfo | { error: string } } | null>(null);
  const info = measured && measured.key === infoKey ? measured.info : null;
  const [saved, setSaved] = useState<DesignRules | { error: string } | null>(null);
  const [rules, setRules] = useState<DesignRules | null>(null);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!ready || !project.hasBoard) return;
    void window.studio.pcb.boardInfo(project.id).then((r) => setInfo({ key: infoKey, info: r }));
  }, [project.id, project.hasBoard, infoKey, ready]);
  useEffect(() => {
    void window.studio.pcb.rules(project.id).then((r) => {
      setSaved(r);
      setRules(isError(r) ? null : r);
    });
  }, [project.id, revision]);

  const problems = useMemo(() => (rules ? designRuleProblems(rules) : []), [rules]);
  const changed = !!rules && !!saved && !isError(saved) && JSON.stringify(rules) !== JSON.stringify(saved);
  const save = async () => {
    if (!rules) return;
    setSaving(true);
    const r = await window.studio.pcb.setRules(project.id, rules);
    setSaving(false);
    if (isError(r)) return setNote({ kind: 'error', text: r.error });
    setSaved(rules);
    setNote({ kind: 'ok', text: 'Rules saved in the project. DRC and the PCB editor use them from now on.' });
  };

  return (
    <div className="pcb-rules" data-testid="pcb-rules">
      <section className="pcb-card">
        <h3>
          <Ruler className="icon sm" aria-hidden="true" />
          The board
        </h3>
        {!ready ? <Note kind="warn">Install the PCB engine to measure the board.</Note> : !project.hasBoard ? <Note kind="info">There is no board yet.</Note> : info === null ? <Busy text="Measuring the board…" /> : isError(info) ? <Note kind="error">{info.error}</Note> : <BoardFacts info={info} />}
        {online ? <p className="pcb-hint">Measured from the saved board. To change the size, draw the outline in PCB layout; layers and materials are under Board there.</p> : (
        <p className="pcb-hint">
          Measured by the PCB engine from the saved board. To change the size, layers or stackup (copper and dielectric thickness, materials), use Board Setup in the PCB editor.{' '}
          <button type="button" className="btn ghost small" onClick={onEdit} disabled={!kicadReady || !project.hasBoard}>
            Open the PCB editor
          </button>
        </p>
        )}
      </section>
      <section className="pcb-card">
        <h3>Design rules</h3>
        {saved === null ? (
          <Busy text="Reading the rules…" />
        ) : isError(saved) ? (
          <Note kind="error">{saved.error}</Note>
        ) : rules ? (
          <>
            <p>DRC checks the board against these, and the PCB editor's router keeps to them. Set them from your manufacturer's capabilities before routing.</p>
            <div className="pcb-form">
              <h4>Smallest allowed</h4>
              {MIN_FIELDS.map(([k, label, help]) => (
                <label key={k} title={help}>
                  <span>{label}</span>
                  <MmInput value={rules[k]} label={label} testId={`pcb-rule-${k}`} onChange={(v) => setRules({ ...rules, [k]: v })} />
                </label>
              ))}
              <h4>Default net class (new tracks and vias)</h4>
              {CLASS_FIELDS.map(([k, label]) => (
                <label key={k}>
                  <span>{label}</span>
                  <MmInput value={rules.netclass[k]} label={`Default ${label.toLowerCase()}`} onChange={(v) => setRules({ ...rules, netclass: { ...rules.netclass, [k]: v } })} />
                </label>
              ))}
            </div>
            {problems.map((p) => (
              <Note key={p} kind="warn">
                {p}
              </Note>
            ))}
            {editing && <Note kind="warn">Close the PCB editor to save rules: it keeps its own copy and would overwrite them.</Note>}
            {note && <Note kind={note.kind}>{note.text}</Note>}
            <div className="pcb-row">
              <button type="button" className="btn primary small" disabled={!changed || problems.length > 0 || editing || saving} onClick={() => void save()} data-testid="pcb-rules-save">
                Save rules
              </button>
              <button type="button" className="btn small" disabled={!changed} onClick={() => !isError(saved) && setRules(saved)}>
                Undo changes
              </button>
            </div>
            <p className="pcb-hint">Net classes beyond Default, differential pair rules per net and custom rules are in the PCB editor's Board Setup.</p>
          </>
        ) : null}
      </section>
    </div>
  );
}

// ───────────────────────── manufacturing wizard ─────────────────────────

const STEPS = ['Measuring the board', 'Running the design rules check', 'Making the Gerber and drill files', 'Making the assembly files', 'Packaging'];

export function ManufacturingWizard({ project, kicadReady, editing, log, onGo }: { project: PcbProjectInfo; kicadReady: boolean; editing: boolean; log: string[]; onGo(tab: 'checks' | 'board' | 'rules'): void }) {
  const { online } = usePcbHost();
  const [report, setReport] = useState<ReadinessReport | { error: string } | 'busy' | null>(null);
  const [startLog, setStartLog] = useState(0);
  /** What the Gerber viewer shows: the package, null while it is fetched, or nothing yet (it asks for files). */
  const [viewing, setViewing] = useState<{ title: string; sources: GerberSource[] | null } | null>(null);
  const look = async () => {
    setViewing({ title: '', sources: null });
    const p = await window.studio.pcb.packageFile(project.id);
    if (isError(p)) {
      setViewing(null);
      return setReport(p);
    }
    setViewing({ title: p.name, sources: [p] });
  };
  const run = async () => {
    setStartLog(log.length);
    setReport('busy');
    setReport(await window.studio.pcb.manufacturing(project.id, null));
  };
  const download = async () => {
    const p = await window.studio.pcb.packageFile(project.id);
    if (isError(p)) return setReport(p);
    void window.studio.media.save(p.name, p.bytes);
  };
  const steps = log
    .slice(startLog)
    .filter((l) => l.startsWith('step: '))
    .map((l) => l.slice(6));
  const current = steps[steps.length - 1];
  const failed = report && report !== 'busy' && !isError(report) ? report.checks.filter((c) => c.required && c.status !== 'pass') : [];
  const fix: Record<string, { tab: 'checks' | 'board' | 'rules'; label: string }> = {
    drc: { tab: 'checks', label: 'See the errors' },
    unrouted: { tab: 'board', label: 'Route them' },
    parity: { tab: 'checks', label: 'See the differences' },
    drill: { tab: 'rules', label: 'Rules' },
    limits: { tab: 'rules', label: 'Rules' },
  };

  return (
    <section className="pcb-wizard" data-testid="pcb-wizard">
      <div className="pcb-fab">
        <div>
          <h3>Manufacturing package</h3>
          <p>Checks the board (outline, DRC, unrouted connections, layers, holes), writes the Gerber, drill, BOM{online ? ' and pick-and-place' : ', pick-and-place and IPC-D-356'} files, and packs them in one zip with a readiness report.</p>
        </div>
        <button type="button" className="btn primary" disabled={!(kicadReady || online) || !project.hasBoard || report === 'busy'} onClick={() => void run()} data-testid="pcb-wizard-run">
          {report === 'busy' ? 'Checking' : report ? 'Check and make again' : 'Check and make the package'}
        </button>
      </div>
      {editing && <Note kind="info">The PCB editor is open: save there first. The package is made from the saved board.</Note>}
      {report === 'busy' && (
        <ol className="pcb-steps" role="status">
          {STEPS.map((s) => {
            const at = steps.indexOf(s);
            const state = at < 0 ? 'todo' : s === current ? 'now' : 'done';
            return (
              <li key={s} className={state}>
                {state === 'done' ? <CircleCheck className="icon sm" aria-hidden="true" /> : state === 'now' ? <LoaderCircle className="icon sm spin" aria-hidden="true" /> : <CircleDot className="icon sm" aria-hidden="true" />}
                {s}
              </li>
            );
          })}
        </ol>
      )}
      {report && report !== 'busy' && isError(report) && <Note kind="error">{report.error}</Note>}
      {report && report !== 'busy' && !isError(report) && (
        <div data-testid="pcb-readiness">
          <div className={`pcb-ready ${report.ready ? 'yes' : 'no'}`} data-testid={report.ready ? 'pcb-ready-yes' : 'pcb-ready-no'}>
            {report.ready ? <CircleCheck className="icon" aria-hidden="true" /> : <CircleAlert className="icon" aria-hidden="true" />}
            <div>
              <strong>{report.ready ? 'Ready for manufacturing' : `Not ready: ${plural(failed.length, 'check')} failed`}</strong>
              <span>{report.ready ? 'Every required check passed. Look over the Gerbers before you order.' : 'Fix what failed and make the package again. The files below are marked NOT READY.'}</span>
            </div>
          </div>
          <ul className="pcb-checklist">
            {report.checks.map((c) => (
              <li key={c.id} className={c.status}>
                {c.status === 'pass' ? <CircleCheck className="icon sm" aria-hidden="true" /> : c.status === 'skip' ? <Info className="icon sm" aria-hidden="true" /> : <CircleAlert className="icon sm" aria-hidden="true" />}
                <div>
                  <strong>
                    {c.label}
                    {!c.required && <span className="muted"> (advisory)</span>}
                  </strong>
                  <span>{c.detail}</span>
                </div>
                {c.status === 'fail' && fix[c.id] && (
                  <button type="button" className="btn small" onClick={() => onGo(fix[c.id]!.tab)}>
                    {fix[c.id]!.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {report.zip && (
            <section className="pcb-card">
              <h3>The package</h3>
              <p>
                <code>{report.zip}</code>
              </p>
              <ul className="pcb-files">
                {report.files.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="pcb-row wrap">
                <button type="button" className="btn small primary" onClick={() => void download()} data-testid="pcb-package-download">
                  <Download className="icon sm" aria-hidden="true" />
                  {online ? 'Download the package' : 'Save a copy'}
                </button>
                <button type="button" className="btn small" onClick={() => void look()} data-testid="pcb-package-look">
                  <Eye className="icon sm" aria-hidden="true" />
                  Look at the Gerbers
                </button>
                {!online && (
                  <button type="button" className="btn small" onClick={() => void window.studio.pcb.reveal(project.id, 'fabrication')}>
                    <FolderOpen className="icon sm" aria-hidden="true" />
                    Open the fabrication folder
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      )}
      {(!report || report === 'busy' || isError(report)) && (
        <button type="button" className="pcb-link" onClick={() => setViewing({ title: '', sources: [] })} data-testid="pcb-gerber-any">
          Look at Gerber files you already have
        </button>
      )}
      {viewing && (
        <Suspense fallback={null}>
          <GerberViewer title={viewing.title} sources={viewing.sources} onClose={() => setViewing(null)} />
        </Suspense>
      )}
    </section>
  );
}

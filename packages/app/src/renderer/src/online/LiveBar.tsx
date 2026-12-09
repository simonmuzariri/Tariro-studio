import { useEffect, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { newProjectId, type Project } from '@tariro-studio/core';
import { blocklyTheme } from '../blockly/theme';
import { currentWorkspace } from '../blockly/BlockWorkspace';
import { Camera, Copy, Hand, Maximize, Mic, Minimize, Monitor, X } from '../ui/icons';
import type { ThemeName } from '../ui/theme';
import { lesson, useLesson, type Pointer } from './lesson';
import { Avatar } from './people';

/** The teacher's live-class bar: who is watching, raised hands, camera or screen, end. */
function TeacherBar() {
  const s = useLesson();
  const preview = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (preview.current) preview.current.srcObject = s.stream;
  }, [s.stream]);
  // The pointer: on the blocks, in workspace coordinates (so it lands on the same block for everyone).
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const ws = currentWorkspace();
      const svg = ws?.getParentSvg().getBoundingClientRect();
      let p: Pointer = { area: 'app', x: e.clientX / innerWidth, y: e.clientY / innerHeight };
      if (ws && svg && e.clientX >= svg.left && e.clientX <= svg.right && e.clientY >= svg.top && e.clientY <= svg.bottom) {
        const c = Blockly.utils.svgMath.screenToWsCoordinates(ws, new Blockly.utils.Coordinate(e.clientX, e.clientY));
        p = { area: 'blocks', x: c.x, y: c.y };
      }
      lesson.pointer(p);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const hands = s.roster.filter((r) => r.hand);
  const status = s.live ? 'Live' : s.connected ? 'Starting' : 'Connecting';
  return (
    <div className="live-bar" role="region" aria-label="Live class" data-testid="live-bar">
      <div className={`live-cam${s.stream ? ' on' : ''}`}>
        {s.stream ? <video ref={preview} className="live-preview" autoPlay muted playsInline /> : s.media === 'none' ? <Camera className="icon" aria-hidden="true" /> : null}
      </div>
      <div className="live-title" data-testid="live-status">
        <span className={`live-pill${s.live ? ' on' : ''}`}>
          <i aria-hidden="true" />
          {status}
        </span>
        <b>{s.className}</b>
      </div>
      <div className="live-sep" aria-hidden="true" />
      <div className="live-people" data-testid="live-watching" title={s.roster.map((r) => r.display).join(', ')}>
        <span className="live-faces" aria-hidden="true">
          {s.roster.slice(0, 4).map((r) => (
            <Avatar key={r.name} name={r.name} display={r.display} size={24} />
          ))}
        </span>
        <span>
          <span className="ol-num">{s.roster.length}</span> watching
        </span>
      </div>
      {hands.length > 0 && (
        <div className="live-hands" data-testid="live-hands" aria-label="Hands up">
          <Hand className="icon sm" aria-hidden="true" />
          {hands.map((h) => (
            <button key={h.name} type="button" className="live-hand-chip" onClick={() => lesson.lowerHand(h.name)} data-tip="Lower the hand">
              <Avatar name={h.name} display={h.display} size={20} />
              {h.display}
            </button>
          ))}
        </div>
      )}
      <span className="ol-spacer" />
      <div className="live-media" role="group" aria-label="Share with the class">
        <button type="button" className={s.media === 'camera' ? 'on' : ''} aria-pressed={s.media === 'camera'} onClick={() => void lesson.media(s.media === 'camera' ? 'none' : 'camera')} data-testid="live-camera">
          <Camera className="icon sm" aria-hidden="true" /> Camera
        </button>
        <button type="button" className={s.media === 'screen' ? 'on' : ''} aria-pressed={s.media === 'screen'} onClick={() => void lesson.media(s.media === 'screen' ? 'none' : 'screen')} data-testid="live-screen">
          <Monitor className="icon sm" aria-hidden="true" /> Screen
        </button>
      </div>
      <button type="button" className="live-end" onClick={() => lesson.leave()} data-testid="live-end">
        End class
      </button>
      {s.error && (
        <span className="live-error" role="alert">
          {s.error}
        </span>
      )}
    </div>
  );
}

/** A read-only view of the teacher's blocks, with their pointer. */
function BlocksMirror({ workspace, pointer, theme }: { workspace: unknown; pointer: Pointer | null; theme: ThemeName }) {
  const host = useRef<HTMLDivElement>(null);
  const ws = useRef<Blockly.WorkspaceSvg | null>(null);
  const failed = useRef<HTMLParagraphElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const w = Blockly.inject(host.current, { readOnly: true, renderer: 'zelos', theme: blocklyTheme(theme), media: './', zoom: { controls: false, wheel: true, pinch: true, startScale: 0.7 }, move: { scrollbars: true, drag: true, wheel: false } });
    ws.current = w;
    const resize = new ResizeObserver(() => Blockly.svgResize(w));
    resize.observe(host.current);
    return () => {
      resize.disconnect();
      w.dispose();
      ws.current = null;
    };
  }, [theme]);
  const json = JSON.stringify(workspace ?? {});
  useEffect(() => {
    const w = ws.current;
    if (!w) return;
    try {
      Blockly.Events.disable();
      Blockly.serialization.workspaces.load(JSON.parse(json) as Record<string, unknown>, w);
      if (failed.current) failed.current.hidden = true;
    } catch {
      if (failed.current) failed.current.hidden = false;
    } finally {
      Blockly.Events.enable();
    }
  }, [json, theme]);
  useEffect(() => {
    const w = ws.current;
    const el = dot.current;
    if (!el) return;
    el.hidden = !w || !host.current || pointer?.area !== 'blocks';
    if (el.hidden || !w || !host.current || !pointer) return;
    const c = Blockly.utils.svgMath.wsToScreenCoordinates(w, new Blockly.utils.Coordinate(pointer.x, pointer.y));
    const r = host.current.getBoundingClientRect();
    el.style.left = `${c.x - r.left}px`;
    el.style.top = `${c.y - r.top}px`;
  }, [pointer]);
  return (
    <div className="live-mirror-blocks">
      <div ref={host} className="live-mirror-host" data-testid="live-mirror-blocks" />
      <span ref={dot} className="live-pointer" hidden aria-hidden="true" data-testid="live-pointer" />
      <p ref={failed} className="pc-note" hidden>
        These blocks need the teacher’s board or packs to show here. Copy the project to see them.
      </p>
    </div>
  );
}

/** A student's view of the live class: the teacher's video and work, beside their own. */
function StudentView({ theme, onCopy }: { theme: ThemeName; onCopy: (p: Project) => void }) {
  const s = useLesson();
  const video = useRef<HTMLVideoElement>(null);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    if (video.current) video.current.srcObject = s.stream;
  }, [s.stream, small]);
  const p = s.project as (Partial<Project> & { python?: string }) | null;
  const env = s.view?.env ?? (p?.mode === 'code' ? 'cpp' : 'blocks');
  const text = env === 'python' ? p?.python : p?.mode === 'code' ? p?.code : undefined;
  const kind = env === 'blocks' ? 'Blocks' : env === 'python' ? 'Python' : env === 'drone' ? 'Drones' : 'C++';
  return (
    <aside className={`live-view${small ? ' small' : ''}`} aria-label="Live class" data-testid="live-view">
      <header className="live-view-head">
        <span className={`live-pill${s.live ? ' on' : ''}`}>
          <i aria-hidden="true" />
          {s.live ? 'Live' : s.connected ? 'Waiting' : 'Connecting'}
        </span>
        <div className="live-view-title">
          <b>{s.className}</b>
          {s.by && <small>{s.live ? `with ${s.by}` : 'The teacher has not started yet'}</small>}
        </div>
        <span className="ol-spacer" />
        <button type="button" className="btn small ghost icon-only" onClick={() => setSmall((v) => !v)} aria-label={small ? 'Show the teacher’s work' : 'Make smaller'} data-tip={small ? 'Show' : 'Smaller'}>
          {small ? <Maximize className="icon sm" /> : <Minimize className="icon sm" />}
        </button>
        <button type="button" className="btn small ghost icon-only" onClick={() => lesson.leave()} aria-label="Leave the live class" data-tip="Leave" data-testid="live-leave">
          <X className="icon sm" />
        </button>
      </header>
      {!small && (
        <div className="live-view-body">
          <div className="live-stage">
            {s.stream ? (
              <video ref={video} className="live-video" autoPlay playsInline data-testid="live-video" />
            ) : (
              <p className="live-novideo">
                <Mic className="icon sm" aria-hidden="true" /> {s.live ? 'No video from the teacher right now' : 'Video starts when the teacher shares it'}
              </p>
            )}
          </div>
          {p ? (
            <section className="live-work">
              <div className="live-what">
                <span className="live-work-title">
                  <b>{p.name}</b>
                  <small>
                    {kind}
                    {s.view?.bench ? ' · workbench open' : ''}
                  </small>
                </span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => onCopy({ ...(p as Project), id: newProjectId(), name: `${p.name ?? 'Project'} (from ${s.className})`, createdAt: new Date().toISOString(), modifiedAt: new Date().toISOString() })}
                  data-testid="live-copy"
                >
                  <Copy className="icon sm" aria-hidden="true" /> Copy to my work
                </button>
              </div>
              {text !== undefined ? (
                <pre className="live-code" data-testid="live-mirror-code">
                  {text}
                </pre>
              ) : (
                <BlocksMirror workspace={p.workspace} pointer={s.pointer} theme={theme} />
              )}
            </section>
          ) : (
            s.live && <p className="live-novideo">The teacher’s work appears here</p>
          )}
        </div>
      )}
      {s.error && (
        <p className="pc-note bad" role="alert">
          {s.error}
        </p>
      )}
      <footer className="live-view-foot">
        <button type="button" className={`live-raise${s.hand ? ' on' : ''}`} onClick={() => lesson.hand(!s.hand)} disabled={!s.live} aria-pressed={s.hand} data-testid="live-hand">
          <Hand className="icon sm" aria-hidden="true" /> {s.hand ? 'Hand up · tap to lower' : 'Raise hand'}
        </button>
      </footer>
    </aside>
  );
}

export function LiveLayer({ theme, onCopy }: { theme: ThemeName; onCopy: (p: Project) => void }) {
  const s = useLesson();
  if (s.role === 'teach') return <TeacherBar />;
  if (s.role === 'watch') return <StudentView theme={theme} onCopy={onCopy} />;
  return null;
}

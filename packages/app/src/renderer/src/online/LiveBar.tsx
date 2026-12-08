import { useEffect, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { newProjectId, type Project } from '@tariro-studio/core';
import { blocklyTheme } from '../blockly/theme';
import { currentWorkspace } from '../blockly/BlockWorkspace';
import { Camera, Copy, Mic, Monitor, X } from '../ui/icons';
import type { ThemeName } from '../ui/theme';
import { lesson, useLesson, type Pointer } from './lesson';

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
  return (
    <div className="live-bar" role="region" aria-label="Live class" data-testid="live-bar">
      <span className={`live-dot${s.live ? ' on' : ''}`} aria-hidden="true" />
      <b>{s.live ? `Live: ${s.className}` : s.connected ? 'Starting…' : 'Connecting…'}</b>
      <span data-testid="live-watching">
        {s.roster.length} watching
      </span>
      {hands.length > 0 && (
        <span className="live-hands" data-testid="live-hands">
          Hands up:{' '}
          {hands.map((h) => (
            <button key={h.name} type="button" className="btn small" onClick={() => lesson.lowerHand(h.name)} data-tip="Lower the hand">
              {h.display}
            </button>
          ))}
        </span>
      )}
      <span className="ol-spacer" />
      {s.stream && <video ref={preview} className="live-preview" autoPlay muted playsInline />}
      <button type="button" className={`btn small${s.media === 'camera' ? ' primary' : ''}`} onClick={() => void lesson.media(s.media === 'camera' ? 'none' : 'camera')} data-testid="live-camera">
        <Camera className="icon sm" aria-hidden="true" /> {s.media === 'camera' ? 'Camera on' : 'Camera and voice'}
      </button>
      <button type="button" className={`btn small${s.media === 'screen' ? ' primary' : ''}`} onClick={() => void lesson.media(s.media === 'screen' ? 'none' : 'screen')} data-testid="live-screen">
        <Monitor className="icon sm" aria-hidden="true" /> {s.media === 'screen' ? 'Sharing screen' : 'Screen and voice'}
      </button>
      <button type="button" className="btn small danger" onClick={() => lesson.leave()} data-testid="live-end">
        End live class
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
  return (
    <aside className={`live-view${small ? ' small' : ''}`} aria-label="Live class" data-testid="live-view">
      <header>
        <span className={`live-dot${s.live ? ' on' : ''}`} aria-hidden="true" />
        <b>{s.live ? `${s.className}: live` : s.connected ? `${s.className}: waiting for the teacher` : 'Connecting…'}</b>
        <span className="ol-spacer" />
        <button type="button" className={`btn small${s.hand ? ' primary' : ''}`} onClick={() => lesson.hand(!s.hand)} disabled={!s.live} data-testid="live-hand">
          {s.hand ? 'Hand up' : 'Raise hand'}
        </button>
        <button type="button" className="btn small ghost" onClick={() => setSmall((v) => !v)} aria-label={small ? 'Show the teacher’s work' : 'Make smaller'}>
          {small ? 'Show' : 'Smaller'}
        </button>
        <button type="button" className="btn small ghost icon-only" onClick={() => lesson.leave()} aria-label="Leave the live class" data-testid="live-leave">
          <X className="icon sm" />
        </button>
      </header>
      {!small && (
        <>
          {s.stream ? (
            <video ref={video} className="live-video" autoPlay playsInline data-testid="live-video" />
          ) : (
            s.live && (
              <p className="live-novideo">
                <Mic className="icon sm" aria-hidden="true" /> No video from the teacher right now.
              </p>
            )
          )}
          {p ? (
            <>
              <div className="live-what">
                {p.name} · {env === 'blocks' ? 'blocks' : env === 'python' ? 'Python' : env === 'drone' ? 'drones' : 'C++'}
                {s.view?.bench ? ' · workbench open' : ''}
                <span className="ol-spacer" />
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
            </>
          ) : (
            s.live && <p className="live-novideo">The teacher’s work appears here.</p>
          )}
        </>
      )}
      {s.error && (
        <p className="pc-note bad" role="alert">
          {s.error}
        </p>
      )}
    </aside>
  );
}

export function LiveLayer({ theme, onCopy }: { theme: ThemeName; onCopy: (p: Project) => void }) {
  const s = useLesson();
  if (s.role === 'teach') return <TeacherBar />;
  if (s.role === 'watch') return <StudentView theme={theme} onCopy={onCopy} />;
  return null;
}

/**
 * The start-up animation, once each time Tariro Studio opens: the pyramid rises, the divider
 * draws, the wordmark is revealed, the red dot on the "i" lights up like an LED, and the tagline
 * types out. Then the screen fades into the app.
 *
 * It never blocks the app: clicks pass through it (pointer-events: none), and it is not shown to
 * automated test runs. With "reduce motion" on, the logo and tagline simply appear and fade.
 */
import { useEffect, useState } from 'react';
import pyramid from './assets/brand-pyramid.png';
import wordmark from './assets/brand-wordmark.png';

export const TAGLINE = 'Hope Wired In Every Circuit';

/** How long each letter of the tagline takes, how long it stays once typed, and the fade (ms). */
const PER_CHAR = 38;
const HOLD = 700;
const FADE = 500;
/** If the logo's animation never reports its end (a hidden window, say), carry on after this. */
const FALLBACK = 4000;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Splash() {
  const [show] = useState(() => !(typeof navigator !== 'undefined' && navigator.webdriver));
  const calm = useState(reducedMotion)[0];
  // The tagline types once the red dot has lit up (its animation's end), not after a fixed time:
  // while the app itself is starting, a slow phone runs the logo's animation late.
  const [lit, setLit] = useState(calm);
  const [typed, setTyped] = useState(calm ? TAGLINE.length : 0);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(!show);

  useEffect(() => {
    if (!show || lit) return;
    const t = window.setTimeout(() => setLit(true), FALLBACK);
    return () => window.clearTimeout(t);
  }, [show, lit]);

  useEffect(() => {
    if (!show || !lit) return;
    const timers: number[] = [];
    let typing = 0;
    if (!calm)
      typing = window.setInterval(() => {
        setTyped((n) => {
          if (n + 1 >= TAGLINE.length) window.clearInterval(typing);
          return Math.min(TAGLINE.length, n + 1);
        });
      }, PER_CHAR);
    const typeEnd = calm ? 1200 : TAGLINE.length * PER_CHAR + HOLD;
    timers.push(window.setTimeout(() => setLeaving(true), typeEnd));
    timers.push(window.setTimeout(() => setGone(true), typeEnd + FADE));
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(typing);
    };
  }, [show, lit, calm]);

  if (gone) return null;
  const done = typed >= TAGLINE.length;
  return (
    <div className={`splash${leaving ? ' leaving' : ''}`} aria-hidden="true" data-testid="splash">
      <div className="splash-logo">
        <img className="splash-pyramid" src={pyramid} alt="" draggable={false} />
        <span className="splash-divider" />
        <img className="splash-wordmark" src={wordmark} alt="" draggable={false} />
        <span className="splash-dot" onAnimationEnd={() => setLit(true)} />
      </div>
      <p className="splash-tagline">
        {TAGLINE.slice(0, typed)}
        <span className={`splash-caret${done ? ' done' : ''}`} />
      </p>
    </div>
  );
}

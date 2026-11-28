import { useEffect, useRef, useState } from 'react';
import {
  ARENA_H,
  ARENA_W,
  CAR_RADIUS,
  DEFAULT_RL,
  MAX_DATA_MODELS,
  policyToDataModel,
  QLearner,
  SENSOR_ANGLES,
  SENSOR_RANGE,
  sensorReadings,
  trainDataModel,
  type DataModel,
  type RlSettings,
} from '@tariro-studio/core';
import { Brain, LoaderCircle, Play, Square, X, Zap } from '../ui/icons';
import { loadTf } from './tf';

interface Props {
  models: DataModel[];
  onChange(models: DataModel[]): void;
  onClose(): void;
}

const SCALE = 3; // canvas pixels per cm

function draw(g: CanvasRenderingContext2D, l: QLearner, last: string | null) {
  const css = getComputedStyle(g.canvas);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.save();
  g.scale(SCALE, SCALE);
  g.fillStyle = css.getPropertyValue('--surface-0') || '#fff';
  g.fillRect(0, 0, ARENA_W, ARENA_H);
  g.fillStyle = '#5b6470';
  for (const b of l.obstacles) g.fillRect(b.x, b.y, b.w, b.h);
  g.strokeStyle = '#5b6470';
  g.lineWidth = 2;
  g.strokeRect(1, 1, ARENA_W - 2, ARENA_H - 2);
  const c = l.car;
  // The sensors' rays: green when clear, red when something is close.
  const readings = sensorReadings(l.obstacles, c);
  SENSOR_ANGLES.forEach((a, i) => {
    const d = (1 - readings[i]!) * SENSOR_RANGE;
    g.strokeStyle = readings[i]! > 0.66 ? '#e53935' : readings[i]! > 0.33 ? '#fb8c00' : '#43a047';
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(c.x, c.y);
    g.lineTo(c.x + Math.cos(c.heading + a) * d, c.y + Math.sin(c.heading + a) * d);
    g.stroke();
  });
  g.translate(c.x, c.y);
  g.rotate(c.heading);
  g.fillStyle = '#00897b';
  g.beginPath();
  g.roundRect(-CAR_RADIUS, -CAR_RADIUS * 0.8, CAR_RADIUS * 2, CAR_RADIUS * 1.6, 3);
  g.fill();
  g.fillStyle = '#222';
  g.fillRect(-4, -CAR_RADIUS, 8, 2.5);
  g.fillRect(-4, CAR_RADIUS - 2.5, 8, 2.5);
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(CAR_RADIUS - 3, 0, 1.6, 0, Math.PI * 2);
  g.fill();
  g.restore();
  if (last) {
    g.fillStyle = css.getPropertyValue('--text') || '#222';
    g.font = '600 14px system-ui, sans-serif';
    g.fillText(last, 10, 20);
  }
}

/** Steps per episode, newest on the right: longer is better (the car drove on without crashing). */
function drawChart(g: CanvasRenderingContext2D, l: QLearner) {
  const { width: w, height: h } = g.canvas;
  g.clearRect(0, 0, w, h);
  const eps = l.episodes.slice(-120);
  if (!eps.length) return;
  const bw = w / 120;
  eps.forEach((e, i) => {
    const bh = (e.steps / l.maxSteps) * (h - 2);
    g.fillStyle = e.crashed ? '#e57373' : '#26a69a';
    g.fillRect(i * bw, h - bh, Math.max(1, bw - 1), bh);
  });
}

/**
 * Reinforcement learning: a simulated Tariro car learns to drive around an arena by trial and
 * error. Each step it reads its three sensors, picks a move, and is rewarded for driving on or
 * punished for crashing; Q-learning turns those rewards into what to do for each reading.
 * What it learned becomes a model for the real car's Machine learning blocks.
 */
export default function RlPanel({ models, onChange, onClose }: Props) {
  const [settings, setSettings] = useState<RlSettings>(DEFAULT_RL);
  const learner = useRef(new QLearner(undefined, settings));
  const [mode, setMode] = useState<'paused' | 'watch' | 'train'>('paused');
  /** What the panel shows about the learner (read from it as it trains). */
  const [stats, setStats] = useState({ episodes: 0, success: 0, epsilon: settings.exploration });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const arena = useRef<HTMLCanvasElement>(null);
  const chart = useRef<HTMLCanvasElement>(null);
  const last = useRef<string | null>(null);

  useEffect(() => {
    learner.current.settings = settings;
  }, [settings]);

  // Training fast: work in slices on its own timer (not the screen's refresh), leaving time to draw.
  useEffect(() => {
    if (mode !== 'train') return;
    last.current = null;
    let timer: ReturnType<typeof setTimeout>;
    const work = () => {
      const until = performance.now() + 25;
      while (performance.now() < until) learner.current.step();
      timer = setTimeout(work, 5);
    };
    timer = setTimeout(work, 0);
    return () => clearTimeout(timer);
  }, [mode]);

  useEffect(() => {
    let frame = 0;
    let shown = 0;
    const loop = () => {
      const l = learner.current;
      if (mode === 'watch') {
        const r = l.step();
        last.current = r.crashed ? 'Crash! (punished)' : r.action;
      }
      const g = arena.current?.getContext('2d');
      if (g) draw(g, l, last.current);
      const c = chart.current?.getContext('2d');
      if (c && l.episodes.length !== shown) {
        shown = l.episodes.length;
        drawChart(c, l);
        setStats({ episodes: l.episodes.length, success: l.successRate(), epsilon: l.epsilon });
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [mode]);

  const reset = () => {
    learner.current = new QLearner(undefined, settings);
    last.current = null;
    setMode('paused');
    setStats({ episodes: 0, success: 0, epsilon: settings.exploration });
    const c = chart.current?.getContext('2d');
    if (c) c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  };

  const toRealCar = async () => {
    setBusy(true);
    setNote('Training a model on what it learned…');
    try {
      let n = 1;
      while (models.some((m) => m.id === `model-${n}`)) n++;
      let name = 'Driver';
      for (let i = 2; models.some((m) => m.name === name); i++) name = `Driver ${i}`;
      const m = policyToDataModel(learner.current, `model-${n}`, name);
      // Readings made from the table are clean, so fewer passes are enough.
      const trained = await trainDataModel(await loadTf(), m, { epochs: 150 });
      onChange([...models, { ...m, trained }]);
      setNote(
        `Made the model "${name}" (sensors on A0 left, A1 front, A2 right). In your program, use "class from ${name}" to choose the Tariro drive move. Real sensors read differently from these simulated ones: open it in Machine learning and record some real readings too.`,
      );
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const slider = (key: keyof RlSettings, label: string, min: number, max: number, step: number, tip: string) => (
    <label className="rl-slider" data-tip={tip}>
      <span>
        {label} <b>{settings[key]}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })} data-testid={`rl-${key}`} />
    </label>
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal ai-panel rl-panel" role="dialog" aria-label="Reinforcement learning" data-testid="rl-panel">
        <header className="ai-head">
          <h2>
            <Brain className="icon" aria-hidden="true" />
            Reinforcement learning
          </h2>
          <p>Nobody tells the car how to drive. It tries moves, gets a reward for driving on and a punishment for crashing, and learns what to do for what its three sensors see.</p>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close" data-testid="rl-close">
            <X className="icon" />
          </button>
        </header>
        <div className="ai-body rl-body">
          <div className="rl-arena">
            <canvas ref={arena} width={ARENA_W * SCALE} height={ARENA_H * SCALE} data-testid="rl-arena" />
            <div className="rl-tools">
              <button type="button" className={`btn small${mode === 'watch' ? ' primary' : ''}`} onClick={() => setMode(mode === 'watch' ? 'paused' : 'watch')} data-testid="rl-watch">
                {mode === 'watch' ? <Square className="icon sm" aria-hidden="true" /> : <Play className="icon sm" aria-hidden="true" />}
                {mode === 'watch' ? 'Pause' : 'Watch it learn'}
              </button>
              <button type="button" className={`btn small${mode === 'train' ? ' primary' : ''}`} onClick={() => setMode(mode === 'train' ? 'paused' : 'train')} data-testid="rl-train">
                {mode === 'train' ? <Square className="icon sm" aria-hidden="true" /> : <Zap className="icon sm" aria-hidden="true" />}
                {mode === 'train' ? 'Pause' : 'Train fast'}
              </button>
              <button type="button" className="btn small ghost" onClick={reset} data-testid="rl-reset">
                Start again
              </button>
            </div>
          </div>
          <div className="rl-side">
            <div className="rl-stats" data-testid="rl-stats">
              <span>
                Tries <b data-testid="rl-episodes">{stats.episodes}</b>
              </span>
              <span>
                Without a crash (last 20) <b data-testid="rl-success">{Math.round(stats.success * 100)} %</b>
              </span>
              <span>
                Random moves <b>{Math.round(stats.epsilon * 100)} %</b>
              </span>
            </div>
            <canvas ref={chart} className="rl-chart" width={360} height={90} aria-label="How long each try lasted" />
            <p className="ai-note">Each bar is one try: how long the car drove (green: it drove the whole time, red: it crashed).</p>
            {slider('forwardReward', 'Reward for driving on', 0, 5, 0.5, 'Points each step the car drives forward')}
            {slider('crashPenalty', 'Punishment for a crash', 0, 50, 1, 'Points taken away when it hits a wall')}
            {slider('learningRate', 'Learning rate', 0.05, 1, 0.05, 'How much one experience changes what it believes')}
            {slider('discount', 'Looking ahead', 0, 0.99, 0.01, 'How much it cares about rewards later, not just now')}
            {slider('exploration', 'Curiosity', 0, 1, 0.05, 'How often it tries a random move at the start (it falls as it learns)')}
            <button type="button" className="btn primary" onClick={() => void toRealCar()} disabled={busy || stats.episodes < 20 || models.length >= MAX_DATA_MODELS} data-tip="Turn what it learned into a model the real car's Machine learning blocks use" data-testid="rl-to-car">
              {busy ? <LoaderCircle className="icon spin" aria-hidden="true" /> : <Zap className="icon" aria-hidden="true" />}
              Use it on the real car
            </button>
            {note && (
              <p className="ai-note" role="status" data-testid="rl-note">
                {note}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

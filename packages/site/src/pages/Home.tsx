import { useRef, useState } from 'react';
import examples from '../data/examples.json';
import { PRODUCTS, priceClass, priceText } from '../data/kits';
import { useTitle } from '../lib';
import { Link } from '../ui';
import { BOARD_NAMES, BoardArt } from './BoardArt';
import { KitArt } from './KitArt';

const kitCount = (kit: string) => examples.filter((e) => e.kit === kit).length;

/** A video that shows its poster and one play button; pressing it plays the video with its controls. */
function PlayVideo({ src, poster, label, length, className, width, height }: { src: string; poster: string; label: string; length: string; className?: string; width: number; height: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const play = () => {
    setPlaying(true);
    void ref.current?.play();
  };
  return (
    <div className={`play-video${playing ? ' playing' : ''}${className ? ` ${className}` : ''}`}>
      <video ref={ref} src={src} poster={poster} controls={playing} preload="none" playsInline width={width} height={height} aria-label={label} onPlay={() => setPlaying(true)} />
      {!playing && (
        <button type="button" className="play-btn" onClick={play} aria-label={`Play: ${label}`}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
          </svg>
          <span>Play</span>
          <span className="len">{length}</span>
        </button>
      )}
    </div>
  );
}

const DEMOS: Array<{ id: string; title: string; caption: string; length: string }> = [
  { id: 'arm', title: 'Robotic arm', caption: 'Four servos on a PCA9685 pick up a block and carry it across', length: '0:56' },
  { id: 'recycling', title: 'AI recycling sorter', caption: 'Teach AI learns plastic, paper and metal from your pictures', length: '0:54' },
  { id: 'irrigation', title: 'Automatic irrigation', caption: 'A soil sensor and a pump water the plant when it is dry', length: '1:01' },
  { id: 'traffic', title: 'Traffic light', caption: 'Green, yellow, red, then red and yellow, like a real junction', length: '0:51' },
];

/** Simple line drawings for the three promises (ink lines, one red detail). */
const Drawing = {
  free: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="14" y="14" width="92" height="56" rx="6" />
      <path d="M8 76h104" />
      <path d="M40 42l12 12 26-26" className="red" />
    </svg>
  ),
  learn: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="20" y="22" width="34" height="14" rx="4" />
      <rect x="20" y="40" width="50" height="14" rx="4" className="red" />
      <rect x="20" y="58" width="40" height="14" rx="4" />
      <circle cx="92" cy="40" r="12" />
      <path d="M92 52v16M84 60h16" />
    </svg>
  ),
  safe: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <path d="M60 10l34 12v22c0 18-14 30-34 36-20-6-34-18-34-36V22z" />
      <rect x="46" y="38" width="28" height="22" rx="3" className="red" />
      <path d="M52 38v-6a8 8 0 0116 0v6" />
    </svg>
  ),
};

const KITS = ['All', 'Starter', 'Robotics', 'IoT'] as const;

export function Home() {
  useTitle('');
  const kits = PRODUCTS.filter((p) => p.kind === 'kit');
  const [kit, setKit] = useState<(typeof KITS)[number]>('All');
  const shown = (kit === 'All' ? [...examples.filter((e) => e.kit === 'Starter').slice(0, 3), ...examples.filter((e) => e.kit === 'Robotics').slice(0, 3), ...examples.filter((e) => e.kit === 'IoT').slice(0, 2)] : examples.filter((e) => e.kit === kit)).slice(0, 8);
  const total = kit === 'All' ? examples.length : kitCount(kit);
  return (
    <main>
      {/* Dark, product first: one headline, then the real workbench. */}
      <section className="hero" aria-labelledby="hero-title">
        <div className="wrap hero-text enter">
          <h1 id="hero-title">Build it on screen, then make it real</h1>
          <p className="hero-sub">Snap blocks together or write code, wire the circuit on a 3D workbench and watch it run. When the board is plugged in, the same program goes onto it.</p>
          <div className="actions">
            <a className="btn primary" href="/app/" data-testid="hero-open-app">
              Open Tariro Studio
            </a>
            <Link to="/download" className="btn on-dark">
              Download
            </Link>
          </div>
          <p className="hero-note">Works without the internet · Linux, Android and any browser</p>
        </div>
        <div className="wrap">
          <picture className="hero-shot">
            <source media="(max-width: 700px)" srcSet="/hero-bench-phone.webp" />
            <img src="/hero-bench.webp" srcSet="/hero-bench-960.webp 960w, /hero-bench.webp 1920w" sizes="(max-width: 1240px) 100vw, 1200px" alt="The Servo Mini Arm wired to a PCA9685 servo driver on Tariro Studio’s 3D workbench" width={1920} height={720} fetchPriority="high" />
          </picture>
        </div>
      </section>

      {/* Facts in big numbers. */}
      <section className="stats" aria-label="Tariro Studio in numbers">
        <div className="wrap">
          <dl>
            <div>
              <dt className="num">{examples.length}</dt>
              <dd>example projects to start from</dd>
            </div>
            <div>
              <dt className="num">8</dt>
              <dd>boards, from the Malkon One to the Pico</dd>
            </div>
            <div>
              <dt className="num">4</dt>
              <dd>ways to code: blocks, C++, MicroPython, Python</dd>
            </div>
            <div>
              <dt className="num">3</dt>
              <dd>kits, with their parts already on the bench</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* The first lesson, on video. */}
      <section className="section" aria-labelledby="video-title">
        <div className="wrap split">
          <PlayVideo src="/media/demo-blink.mp4" poster="/media/demo-blink.webp" label="Demo: Tariro shows how to blink an LED, the first lesson" length="1:04" width={1280} height={720} />
          <div className="split-text">
            <p className="eyebrow">The first lesson</p>
            <h2 id="video-title">Blink an LED in a minute</h2>
            <p>Tariro walks through the first project: pick the board, snap three blocks together, press Run and watch the LED on the bench blink. The C++ the blocks make sits beside them, line for line.</p>
            <a className="btn primary" href="/app/">
              Try it in the browser
            </a>
          </div>
        </div>
      </section>

      {/* Start from a project. */}
      <section className="section tint" id="projects" aria-labelledby="projects-title">
        <div className="wrap">
          <div className="head-split">
            <h2 id="projects-title">Start from a project</h2>
            <p>Open a ready-made project, see how it is wired and change it. Every one runs on the bench before you plug anything in.</p>
          </div>
          <div className="filters" role="tablist" aria-label="Kits">
            {KITS.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={kit === k} onClick={() => setKit(k)} data-testid={`home-filter-${k.toLowerCase()}`}>
                {k}
              </button>
            ))}
          </div>
          <ul className="project-list" data-testid="home-projects">
            {shown.map((e) => (
              <li key={e.name}>
                <span className="project-thumb">
                  <BoardArt board={e.boards[0]!} />
                </span>
                <span className="project-main">
                  <b>{e.title}</b>
                  <span>{e.description}</span>
                </span>
                <span className="project-meta">
                  <span className={`kit-tag k-${e.kit.toLowerCase()}`}>{e.kit} kit</span>
                  <span>{BOARD_NAMES[e.boards[0]!] ?? e.boards[0]}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="list-foot">
            {total > shown.length ? `${total - shown.length} more ${kit === 'All' ? '' : `${kit} `}projects are in Tariro Studio, under File, Examples` : 'All of them are in Tariro Studio, under File, Examples'}
          </p>
        </div>
      </section>

      {/* The whole build, on dark: the app itself. */}
      <section className="section dark" id="features" aria-labelledby="features-title">
        <div className="wrap">
          <div className="head-split">
            <h2 id="features-title">One place for the whole build</h2>
            <p>Blocks and code, a 3D workbench, your own parts, games and drones. Real electronics without waiting for parts or worrying about breaking them.</p>
          </div>
          <figure className="app-shot">
            <img src="/shots/close-blocks.webp" alt="Blocks for a traffic light, and the Arduino C++ they make beside them" width={1600} height={1000} loading="lazy" decoding="async" />
          </figure>
          <div className="feature-grid">
            <article>
              <img src="/shots/close-bench.webp" alt="The 3D workbench: the Servo Mini Arm wired to a PCA9685 servo driver on a cutting mat" width={1600} height={1000} loading="lazy" decoding="async" />
              <h3>A 3D workbench</h3>
              <p>Put the board, a breadboard and parts on the bench, draw the wires and press Run. A multimeter, an oscilloscope and a logic view measure it.</p>
            </article>
            <article>
              <img src="/shots/close-part.webp" alt="The Part Creator editing a sensor housing: a box with a round window" width={1600} height={1000} loading="lazy" decoding="async" />
              <h3>Make your own parts</h3>
              <p>Build a part from boxes, cylinders and imported models, give it pins and a behaviour, and share it through the parts library.</p>
            </article>
            <article>
              <img src="/shots/close-stage.webp" alt="Stage mode: Tariro standing on a green hill, with blocks for the sprite" width={1600} height={1000} loading="lazy" decoding="async" />
              <h3>Games that talk to the board</h3>
              <p>Sprites, backdrops and sounds with the board’s blocks in the same toolbox: a button on the breadboard starts the game.</p>
            </article>
            <article>
              <img src="/shots/close-drone.webp" alt="Drone Studio: the drone flying through a gate in the 3D simulator" width={1600} height={1000} loading="lazy" decoding="async" />
              <h3>Drones, in the simulator first</h3>
              <p>Take off, fly and land through gates with a height limit, a fence and an emergency stop. A Tello tab is there for the real drone.</p>
            </article>
          </div>
          <ul className="also">
            <li>
              <b>AI vision and Teach AI</b>
              <span>Colours, lines and markers from a webcam; train a model on your own pictures and sounds</span>
            </li>
            <li>
              <b>Phones too</b>
              <span>The Android app builds, simulates and uploads over USB-OTG or Bluetooth LE</span>
            </li>
            <li>
              <b>Blocks to code</b>
              <span>Turn a project into C++ and keep going by hand, or write MicroPython on ESP32 and Pico</span>
            </li>
          </ul>
        </div>
      </section>

      {/* Three promises, Tinkercad-style. */}
      <section className="section" aria-label="Why Tariro Studio">
        <div className="wrap promises">
          <article>
            {Drawing.free}
            <h3>Works offline</h3>
            <p>Install it once and it works in a classroom with no internet. The installed app needs no account: one adds online projects and classes.</p>
          </article>
          <article>
            {Drawing.learn}
            <h3>Learn by doing</h3>
            <p>Start from a working project, change one thing, run it on the bench. Mistakes show under Problems, pointing at the block.</p>
          </article>
          <article>
            {Drawing.safe}
            <h3>Made for classes</h3>
            <p>Students under 13 join through their teacher’s class, with no email. The camera asks first and can be switched off.</p>
          </article>
        </div>
      </section>

      {/* Demos. */}
      <section className="section tint demos" aria-labelledby="demos-title">
        <div className="wrap">
          <div className="head-split">
            <h2 id="demos-title">Four projects, about a minute each</h2>
            <p>Every screen in these videos is the real app, from opening the example to the moment it runs on the bench.</p>
          </div>
          <div className="phones">
            {DEMOS.map((d) => (
              <figure key={d.id} className="phone">
                <PlayVideo src={`/media/demo-${d.id}.mp4`} poster={`/media/demo-${d.id}.webp`} label={`Demo: ${d.title}`} length={d.length} width={540} height={960} />
                <figcaption>
                  <b>{d.title}</b>
                  <span>{d.caption}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* Teachers. */}
      <section className="section" aria-labelledby="classes-title">
        <div className="wrap split">
          <div className="split-text">
            <p className="eyebrow">For teachers</p>
            <h2 id="classes-title">Classes, live lessons and your students’ work in one place</h2>
            <p>Create a class and give out its code. Students join from their own account, or with a seat you make for them. Go live and they follow your blocks as you work, with your video and voice, and raise a hand when they are stuck.</p>
          </div>
          <ul className="checks">
            <li>Projects saved online with their versions, which you can open</li>
            <li>A class gallery, and a forum for 13 and over</li>
            <li>Students under 13 join only through a class, with no email asked for</li>
            <li>Live lessons with your blocks, video and voice, and a raised hand</li>
          </ul>
        </div>
      </section>

      {/* Kits. */}
      <section className="section tint" aria-labelledby="kits-title">
        <div className="wrap">
          <div className="head-split">
            <h2 id="kits-title">The Tariro kits</h2>
            <p>Each kit’s parts are already in Tariro Studio, with example projects to start from.</p>
          </div>
          <div className="grid-3">
            {kits.map((k) => (
              <Link key={k.id} to={`/shop/${k.id}`} className="card" data-testid={`home-kit-${k.id}`}>
                <KitArt product={k} />
                <h3>{k.name}</h3>
                <p>{k.tagline}</p>
                <div className="meta">
                  <span>{kitCount(k.exampleKit!)} examples</span>
                  <span className={priceClass(k)}>{priceText(k)}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="join" id="account" aria-labelledby="account-title">
        <div className="wrap">
          <div>
            <h2 id="account-title">Keep your projects online and join a class</h2>
            <p>Tariro Studio in the browser needs an account. With one, your projects are saved online, you can join your teacher’s class and their live lessons, and share in the forum.</p>
          </div>
          <div className="actions">
            <Link to="/account" className="btn primary" data-testid="home-signup">
              Create a free account
            </Link>
            <Link to="/account" className="btn on-dark">
              Sign in
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

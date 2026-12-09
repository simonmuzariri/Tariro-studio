import { useRef, useState } from 'react';
import examples from '../data/examples.json';
import { PRODUCTS, priceClass, priceText } from '../data/kits';
import { useTitle } from '../lib';
import { Link, Pin } from '../ui';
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
          <span>Play video</span>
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

export function Home() {
  useTitle('');
  const kits = PRODUCTS.filter((p) => p.kind === 'kit');
  return (
    <main>
      <section className="scene" aria-labelledby="hero-title">
        <picture className="scene-img" aria-hidden="true">
          <source media="(max-width: 700px)" srcSet="/hero-bench-phone.webp" />
          <img src="/hero-bench.webp" srcSet="/hero-bench-960.webp 960w, /hero-bench.webp 1920w" sizes="100vw" alt="" width={1920} height={720} fetchPriority="high" />
        </picture>
        <div className="wrap scene-text enter">
          <Pin code="D1">For learners 8 to 18 and their teachers</Pin>
          <h1 id="hero-title">Program a robot, test it on a 3D bench, then send it to the real board</h1>
          <div className="actions">
            <a className="btn primary" href="/app/" data-testid="hero-open-app">
              Open Tariro Studio
            </a>
            <Link to="/download" className="btn">
              Download for desktop and Android
            </Link>
          </div>
        </div>
        <p className="scene-caption" aria-hidden="true">
          The Servo Mini Arm reaching for a block on Tariro Studio’s workbench
        </p>
      </section>

      <section className="feature-video" aria-labelledby="pitch-title">
        <div className="wrap">
          <PlayVideo src="/media/demo-blink.mp4" poster="/media/demo-blink.webp" label="Demo: Tariro shows how to blink an LED, the first lesson" length="1:04" className="wide" width={1280} height={720} />
          <h2 id="pitch-title" className="pitch">
            Build it on screen, then make it real
          </h2>
          <p className="band-sub">
            Tariro Studio is where you build with the Tariro kits: snap blocks together or write Arduino C++, wire the circuit on screen, watch it run, and upload the same program when the board is plugged in.
          </p>
          <ul className="band-facts">
            <li>Blocks, C++, MicroPython, Python</li>
            <li>{examples.length} example projects</li>
            <li>Works without the internet</li>
          </ul>
        </div>
      </section>

      <section className="section" id="features" aria-labelledby="features-title">
        <div className="wrap">
          <div className="section-head">
            <Pin code="D2">What is in it</Pin>
            <h2 id="features-title">One place for the whole build, from the first LED to a robot that sorts by colour</h2>
          </div>

          <div className="show">
            <article className="card-show wide">
              <img src="/shots/close-blocks.webp" alt="Blocks for a traffic light, and the Arduino C++ they make beside them" width={1600} height={1000} loading="lazy" decoding="async" />
              <div className="text">
                <span className="tag">Blocks and code</span>
                <h3>Blocks that show the code they make</h3>
                <p>Every block you add appears as Arduino C++ beside it, line for line. When you are ready, turn the project into code and keep going by hand, or write MicroPython on ESP32 and Pico boards.</p>
                <ul>
                  <li>Beginner, Intermediate and Advanced toolboxes</li>
                  <li>Mistakes listed under Problems, pointing at the block</li>
                  <li>
                    Example projects for each kit: {kitCount('Starter')} Starter, {kitCount('Robotics')} Robotics, {kitCount('IoT')} IoT
                  </li>
                </ul>
              </div>
            </article>
          </div>

          <div className="show two">
            <article className="card-show">
              <img src="/shots/close-bench.webp" alt="The 3D workbench: the Servo Mini Arm wired to a PCA9685 servo driver on a cutting mat" width={1600} height={1000} loading="lazy" decoding="async" />
              <div className="text">
                <span className="tag">3D workbench and kits</span>
                <h3>Wire it and run it before anything is plugged in</h3>
                <p>Put the board, a breadboard and parts on the bench, draw the wires, and press Run: LEDs light, motors turn and the arm moves as your program says. Build from blocks lays the circuit out for you.</p>
                <ul>
                  <li>The robot car with wheel encoders and an ultrasonic sensor, and walls to drive at</li>
                  <li>The Servo Mini Arm on a PCA9685 servo driver, with a block to pick up</li>
                  <li>A multimeter, an oscilloscope and a logic view</li>
                </ul>
              </div>
            </article>
            <article className="card-show">
              <img src="/shots/close-part.webp" alt="The Part Creator editing a sensor housing: a box with a round window" width={1600} height={1000} loading="lazy" decoding="async" />
              <div className="text">
                <span className="tag">Part Creator</span>
                <h3>Make the part that is not in the box</h3>
                <p>Build a part from boxes, cylinders and imported models, give it pins and a behaviour, and put it on the bench. Share it through a parts library, where a moderator checks each version before others see it.</p>
              </div>
            </article>
          </div>

          <div className="show two">
            <article className="card-show">
              <img src="/shots/close-stage.webp" alt="Stage mode: Tariro standing on a green hill, with blocks for the sprite" width={1600} height={1000} loading="lazy" decoding="async" />
              <div className="text">
                <span className="tag">Stage</span>
                <h3>Games and stories that talk to the board</h3>
                <p>Sprites, backdrops and sounds, with the board’s blocks in the same toolbox, so a button on the breadboard can start the game and the game can light an LED.</p>
              </div>
            </article>
            <article className="card-show">
              <img src="/shots/close-drone.webp" alt="Drone Studio: the drone flying through a gate in the 3D simulator" width={1600} height={1000} loading="lazy" decoding="async" />
              <div className="text">
                <span className="tag">Drones</span>
                <h3>Fly a drone with blocks, in the simulator first</h3>
                <p>Take off, fly, turn and land through gates in a 3D simulator, with a height limit, a fence and an emergency stop. Flights are recorded so you can play them back. A Tello tab is there for the real drone.</p>
              </div>
            </article>
          </div>

          <div className="feature ai">
            <div className="feature-text">
              <span className="tag">AI vision and Teach AI</span>
              <h3>Teach the computer to see, then let the robot act on it</h3>
              <p>Tariro Vision finds colours, lines, shapes and markers in a webcam’s or a phone’s picture. Teach AI trains a model on your own pictures, sounds, gestures or sensor readings, and blocks use what it decides.</p>
              <ul>
                <li>Camera use is asked for first and can be switched off</li>
                <li>Pictures stay on the device</li>
              </ul>
            </div>
            <div className="feature-text">
              <span className="tag">Phones and desktop</span>
              <h3>The same projects on a laptop, a phone or a browser</h3>
              <p>The desktop app uploads over USB. The Android app builds and simulates too, and uploads over USB-OTG, or over Bluetooth LE to ESP32 boards. In any browser you can build, simulate and save.</p>
              <ul>
                <li>One project file for blocks, code, the bench and the stage</li>
                <li>Autosave and recovery after a crash</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="section alt demos" aria-labelledby="demos-title">
        <div className="wrap">
          <div className="section-head">
            <Pin code="D3">Demos</Pin>
            <h2 id="demos-title">Tariro builds four projects, about a minute each</h2>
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

      <section className="section" aria-labelledby="classes-title">
        <div className="wrap feature">
          <div className="feature-text">
            <Pin code="D4">For teachers</Pin>
            <h2 id="classes-title" className="h2">
              Classes, live lessons and your students’ work in one place
            </h2>
            <p>Create a class and give out its code. Students join from their own account, or with a seat you make for them. Go live and they watch your blocks change as you work, with your video and voice, and raise a hand when they are stuck.</p>
          </div>
          <ul className="checks">
            <li>Projects saved online with their versions, which you can open</li>
            <li>A class gallery, and a forum for 13 and over</li>
            <li>Students under 13 join only through a class, with no email asked for</li>
            <li>Live lessons with your blocks, video and voice, and a raised hand</li>
          </ul>
        </div>
      </section>

      <section className="section alt" aria-labelledby="kits-title">
        <div className="wrap">
          <div className="section-head">
            <Pin code="D5">Kits</Pin>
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
            <h2 id="account-title">Sign up to keep projects online and join a class</h2>
            <p>Tariro Studio works without an account. With one, your projects are saved online, you can join your teacher’s class and their live lessons, and share in the forum.</p>
          </div>
          <div className="actions">
            <Link to="/account" className="btn primary" data-testid="home-signup">
              Create a free account
            </Link>
            <Link to="/account" className="btn">
              Sign in
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

import examples from '../data/examples.json';
import { PRODUCTS, priceText } from '../data/kits';
import { useTitle } from '../lib';
import { AccountForm, Link, Pin } from '../ui';
import { KitArt } from './KitArt';

const kitCount = (kit: string) => examples.filter((e) => e.kit === kit).length;

function Shot({ src, alt, label, width, height }: { src: string; alt: string; label: string; width: number; height: number }) {
  return (
    <figure className="frame" style={{ margin: 0 }}>
      <div className="bar" aria-hidden="true">
        <i />
        <i />
        <i />
        <span>{label}</span>
      </div>
      <img src={src} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
    </figure>
  );
}

export function Home() {
  useTitle('');
  const kits = PRODUCTS.filter((p) => p.kind === 'kit');
  return (
    <main>
      <section className="hero">
        <div className="wrap">
          <div className="enter">
            <Pin code="D1">For learners 8 to 18 and their teachers</Pin>
            <h1 style={{ marginTop: 16 }}>Program a robot, test it on a 3D bench, then send it to the real board</h1>
            <p className="lead">
              Tariro Studio is where you build with the Tariro kits: snap blocks together or write Arduino C++, wire the circuit on a breadboard on screen, watch it run, and upload the same program
              when the board is plugged in. It works without the internet.
            </p>
            <div className="actions">
              <a className="btn primary" href="/app/" data-testid="hero-open-app">
                Open Tariro Studio
              </a>
              <Link to="/download" className="btn">
                Download for desktop and Android
              </Link>
            </div>
            <div className="facts">
              <Pin code="A0">Blocks, C++, MicroPython, Python</Pin>
              <Pin code="A1">{examples.length} example projects</Pin>
            </div>
          </div>
          <Shot src="/shots/workbench-arm.webp" alt="The 3D workbench: a Malkon One board wired to a PCA9685 servo driver, a battery pack and the Servo Mini Arm, which is picking up an orange block" label="Servo Mini Arm on a PCA9685" width={1440} height={900} />
        </div>
      </section>

      <section className="section" id="features" aria-labelledby="features-title">
        <div className="wrap">
          <div className="section-head">
            <Pin code="D2">What is in it</Pin>
            <h2 id="features-title">One place for the whole build, from the first LED to a robot that sorts by colour</h2>
          </div>

          <div className="feature">
            <div className="feature-text">
              <Pin code="D3">Blocks and code</Pin>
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
            <Shot src="/shots/blocks-code.webp" alt="Blocks for a traffic light on the left and the Arduino C++ they make on the right" label="Traffic light" width={1440} height={900} />
          </div>

          <div className="feature flip">
            <div className="feature-text">
              <Pin code="D4">3D workbench and kits</Pin>
              <h3>Wire it and run it before anything is plugged in</h3>
              <p>Put the board, a breadboard and parts on the bench, draw the wires, and press Run: LEDs light, motors turn and the arm moves as your program says. Build from blocks lays the circuit out for you.</p>
              <ul>
                <li>The robot car with wheel encoders and an ultrasonic sensor, and walls to drive at</li>
                <li>The Servo Mini Arm on a PCA9685 servo driver</li>
                <li>A multimeter, an oscilloscope and a logic view</li>
              </ul>
            </div>
            <div className="video-solo" style={{ maxWidth: 360, justifySelf: 'center', width: '100%' }}>
              <video src="/media/demo-arm.mp4" poster="/media/demo-arm.webp" controls preload="none" playsInline style={{ borderRadius: 12, width: '100%', background: '#000' }} aria-label="Demo: making the robot arm move" />
            </div>
          </div>

          <div className="feature">
            <div className="feature-text">
              <Pin code="D5">Part Creator</Pin>
              <h3>Make the part that is not in the box</h3>
              <p>Build a part from boxes, cylinders and imported models, give it pins and a behaviour, and put it on the bench. Share it through a parts library, where a moderator checks each version before others see it.</p>
            </div>
            <Shot src="/shots/part-creator.webp" alt="The Part Creator editing a sensor housing: a box with a round window, sizes and colours on the right" label="Part Creator" width={1440} height={900} />
          </div>

          <div className="feature flip">
            <div className="feature-text">
              <Pin code="D6">Stage</Pin>
              <h3>Games and stories that talk to the board</h3>
              <p>Sprites, backdrops and sounds, with the board’s blocks in the same toolbox, so a button on the breadboard can start the game and the game can light an LED.</p>
            </div>
            <Shot src="/shots/stage.webp" alt="Stage mode: blocks for a sprite, and Tariro standing on a green hill" label="Stage" width={1440} height={900} />
          </div>

          <div className="feature">
            <div className="feature-text">
              <Pin code="D7">AI vision and Teach AI</Pin>
              <h3>Teach the computer to see, then let the robot act on it</h3>
              <p>Tariro Vision finds colours, lines, shapes and markers in a webcam’s or a phone’s picture. Teach AI trains a model on your own pictures, sounds, gestures or sensor readings, and blocks use what it decides.</p>
              <ul>
                <li>Camera use is asked for first and can be switched off</li>
                <li>Pictures stay on the device</li>
              </ul>
            </div>
            <div style={{ maxWidth: 360, justifySelf: 'center', width: '100%' }}>
              <video src="/media/demo-recycling.mp4" poster="/media/demo-recycling.webp" controls preload="none" playsInline style={{ borderRadius: 12, width: '100%', background: '#000' }} aria-label="Demo: an AI recycling sorter" />
            </div>
          </div>

          <div className="feature flip">
            <div className="feature-text">
              <Pin code="D8">Drones</Pin>
              <h3>Fly a drone with blocks, in the simulator first</h3>
              <p>Take off, fly, turn and land through gates in a 3D simulator, with a height limit, a fence and an emergency stop. Flights are recorded so you can play them back. A Tello tab is there for the real drone.</p>
            </div>
            <Shot src="/shots/drone.webp" alt="Drone Studio: blocks for a square flight and the drone flying through a gate in the simulator" label="Drones" width={1440} height={900} />
          </div>

          <div className="feature">
            <div className="feature-text">
              <Pin code="D9">Phones and desktop</Pin>
              <h3>The same projects on a laptop, a phone or a browser</h3>
              <p>The desktop app uploads over USB. The Android app builds and simulates too, and uploads over USB-OTG, or over Bluetooth LE to ESP32 boards. In any browser you can build, simulate and save.</p>
              <ul>
                <li>One project file for blocks, code, the bench and the stage</li>
                <li>Autosave and recovery after a crash</li>
              </ul>
            </div>
            <div className="phone-frame">
              <img src="/shots/phone-blocks.webp" alt="Tariro Studio on a phone: traffic light blocks with Blocks, Code, Upload and Run at the bottom" width={780} height={1688} loading="lazy" />
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="classes-title">
        <div className="wrap feature">
          <div className="feature-text">
            <Pin code="D10">For teachers</Pin>
            <h2 id="classes-title" style={{ marginTop: 12, fontSize: 32 }}>
              Classes, live lessons and your students’ work in one place
            </h2>
            <p>Create a class and give out its code. Students join from their own account, or with a seat you make for them. Go live and they watch your blocks change as you work, with your video and voice, and raise a hand when they are stuck.</p>
            <ul>
              <li>Projects saved online with their versions, which you can open</li>
              <li>A class gallery, and a forum for 13 and over</li>
              <li>Students under 13 join only through a class, with no email asked for</li>
            </ul>
          </div>
          <div style={{ maxWidth: 640, width: '100%' }}>
            <video src="/media/demo-blink.mp4" poster="/media/demo-blink.webp" controls preload="none" playsInline style={{ borderRadius: 12, width: '100%', background: '#000', boxShadow: '0 0 0 1px var(--hairline)' }} aria-label="Demo: blink an LED, the first lesson" />
            <p className="muted" style={{ fontSize: 14, marginTop: 8 }}>
              The first lesson: blink an LED
            </p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="kits-title">
        <div className="wrap">
          <div className="section-head">
            <Pin code="D11">Kits</Pin>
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
                  <span className="price tbd">{priceText(k)}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="section" id="account" aria-labelledby="account-title">
        <div className="wrap account">
          <div>
            <Pin code="D12">Your account</Pin>
            <h2 id="account-title" style={{ marginTop: 12, fontSize: 32 }}>
              Sign up to keep projects online and join a class
            </h2>
            <p style={{ marginTop: 12, color: 'var(--text-2)' }}>Tariro Studio works without an account. With one, your projects are saved online, you can join your teacher’s class and their live lessons, and share in the forum.</p>
            <p style={{ marginTop: 12, color: 'var(--text-2)' }}>The same account signs you in to Tariro Studio on this site.</p>
          </div>
          <div className="panel">
            <AccountForm />
          </div>
        </div>
      </section>
    </main>
  );
}

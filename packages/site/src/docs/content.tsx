import type { ReactNode } from 'react';
import boards from '../data/boards.json';
import examples from '../data/examples.json';
import { PRODUCTS } from '../data/kits';
import { Link } from '../ui';

export interface DocPage {
  slug: string;
  title: string;
  group: 'Start' | 'The app' | 'Hardware' | 'Help';
  summary: string;
  body: ReactNode;
}

const K = ({ children }: { children: ReactNode }) => <code>{children}</code>;
const kitExamples = (kit: string) => examples.filter((e) => e.kit === kit);

export const DOCS: DocPage[] = [
  {
    slug: 'getting-started',
    title: 'Getting started',
    group: 'Start',
    summary: 'Open Tariro Studio, pick what to make, and blink your first LED.',
    body: (
      <>
        <p className="lead">Tariro Studio runs in the browser, as a desktop app for Linux (Windows soon) and as an Android app. The browser is enough to build, simulate and save. To put a program on a real board you need the desktop or Android app.</p>
        <h2>1. Open it</h2>
        <p>
          Open <a href="/app/">Tariro Studio</a> in the browser and <Link to="/account">sign in</Link>, or <Link to="/download">install it</Link>. The browser version needs an account; the installed one does not. The first screen asks what you would like to make:
        </p>
        <table>
          <tbody>
            <tr>
              <th>Blocks</th>
              <td>Program the board, the robot and circuits on the workbench, then upload it.</td>
            </tr>
            <tr>
              <th>Stage</th>
              <td>Games and stories with sprites, sounds, AI vision and the board.</td>
            </tr>
            <tr>
              <th>C++</th>
              <td>Write Arduino C++ and try it in the simulator.</td>
            </tr>
            <tr>
              <th>Python</th>
              <td>Write and run Python on this device.</td>
            </tr>
            <tr>
              <th>Drones</th>
              <td>Program a drone with blocks and fly it in the simulator.</td>
            </tr>
          </tbody>
        </table>
        <p>You can come back to this screen at any time with the house button at the top left.</p>
        <h2>2. Choose your board</h2>
        <p>
          Press <b>Board</b> in the toolbar and choose the one in your kit: the Tariro board for the Robotics kit, the Malkon One for the Starter kit, or the Malkon ESP32 for the IoT kit. The blocks change to match the board. See <Link to="/docs/kits-and-boards">Kits and boards</Link>.
        </p>
        <h2>3. Blink an LED</h2>
        <ol>
          <li>
            Open <b>File → Examples</b> and choose <b>Blink</b>.
          </li>
          <li>Read the blocks: inside <i>forever</i>, the LED is switched on, the program waits, switches it off and waits again. The Arduino C++ they make is on the right.</li>
          <li>
            Open the <b>Simulator</b> tab on the right, or the <b>3D workbench</b> (the cube button), and press <b>Run</b>: the LED blinks on screen.
          </li>
          <li>
            Plug the board in, press <b>Connect</b> and choose its port, then press <b>Upload</b>. See <Link to="/docs/uploading">Uploading to a board</Link>.
          </li>
        </ol>
        <h2>4. Save your work</h2>
        <p>
          <b>File → Save</b> keeps the project as one <K>.tsp</K> file with its blocks, code, workbench and stage. Tariro Studio also saves as you go and offers to recover your work after a crash. Signed in, you can also keep projects online: see <Link to="/docs/classes">Classes and accounts</Link>.
        </p>
        <h2>Where next</h2>
        <ul>
          <li>
            <Link to="/docs/blocks-and-code">Blocks and code</Link>
          </li>
          <li>
            <Link to="/docs/workbench">The 3D workbench</Link>
          </li>
          <li>
            <Link to="/docs/wiring">Wiring</Link>
          </li>
        </ul>
      </>
    ),
  },
  {
    slug: 'blocks-and-code',
    title: 'Blocks and code',
    group: 'The app',
    summary: 'The blocks, the code they make, levels, editing as code, MicroPython and live mode.',
    body: (
      <>
        <p className="lead">Blocks snap together into a program. Every change shows at once as Arduino C++ beside them, so you can see what each block does in code.</p>
        <img src="/shots/blocks-code.webp" alt="Traffic light blocks with their Arduino C++" loading="lazy" width={1440} height={900} />
        <h2>The toolbox</h2>
        <p>
          The categories on the left hold the blocks: Start, Control, Operators, Variables, Text, My Blocks (your own functions), Pins, Serial, the board’s own blocks, and the kit packs (Basic Components, Actuators, Sensors and more). <b>Find</b> searches every block. <b>Add</b> adds more packs.
        </p>
        <p>
          The <b>level</b> picker in the toolbar sets how many blocks show: <i>Beginner</i> keeps the essentials, <i>Intermediate</i> adds timing, maths, text, serial, functions, encoders, drivers and the arm, and <i>Advanced</i> shows everything.
        </p>
        <h2>Problems</h2>
        <p>
          The <b>Problems</b> tab lists mistakes, such as two blocks using one pin for different jobs, and selects the block it is about. <b>Verify</b> compiles the program and lists compiler errors the same way. <b>Why isn’t it working?</b> runs a check of the program, the circuit and the connection: see{' '}
          <Link to="/docs/troubleshooting">Troubleshooting</Link>.
        </p>
        <h2>Editing as code</h2>
        <p>
          <b>Edit</b> above the code turns the project into an Arduino C++ project. From then on you write the code yourself; the blocks are not changed back. The same Verify, Upload and Simulator work on it.
        </p>
        <h2>MicroPython</h2>
        <p>On the Malkon ESP32, the ESP32-S3-DevKitC-1 and the Raspberry Pi Pico, the <b>language</b> picker turns the blocks into MicroPython instead of Arduino C++. Uploading then copies the program to the board as <K>main.py</K>.</p>
        <h2>Live mode</h2>
        <p>
          On the Tariro board, the Malkon One and the Arduino boards, <b>Run live</b> runs the blocks on the computer and drives the board over USB as they run, so changes show at once without uploading. A speed limit and the <span className="kbd">Esc</span> key keep the motors safe.
        </p>
        <h2>Examples</h2>
        <p>
          <b>File → Examples</b> has {examples.length} projects, each for a kit. They open as unsaved copies, so you can change them freely.
        </p>
      </>
    ),
  },
  {
    slug: 'workbench',
    title: 'The 3D workbench',
    group: 'The app',
    summary: 'Build the circuit on a breadboard, run it, and measure it, with the robot car and the arm.',
    body: (
      <>
        <p className="lead">The workbench is a table with your board and a breadboard. Put parts on it, draw the wires, and press Run: the program runs on the virtual circuit.</p>
        <img src="/shots/workbench-arm.webp" alt="The workbench with the Servo Mini Arm" loading="lazy" width={1440} height={900} />
        <h2>Opening it</h2>
        <p>Press the cube button in the toolbar. The parts are on the left (Basics, Sensors, Actuators, Kits, Tools); what is on the bench is listed on the right, with the selected part’s settings.</p>
        <h2>Building</h2>
        <ul>
          <li>Drag a part onto the breadboard. Its legs go into the holes under them.</li>
          <li>
            Choose the <b>Wire</b> tool and click from one hole or pin to another to draw a wire.
          </li>
          <li>
            <b>Build from blocks</b> lays the circuit out for you, as on a real bench, from the pins your blocks use.
          </li>
          <li>
            Writing C++ or MicroPython instead? The same button is <b>Build from code</b>: it finds the pins and parts your code uses. Write what is on a pin in a comment, such as <code>// pin 7: Motion sensor (PIR)</code>, when the code alone cannot say.
          </li>
          <li>Example projects open here with their circuit already built.</li>
          <li>Boards with pins underneath (the Nano, the Pico, the DevKitC) plug into the breadboard across its centre gap, as in real life.</li>
        </ul>
        <h2>Running</h2>
        <p>
          <b>Run</b> starts the program. LEDs light, motors and servos turn, displays show text. Click a button to press it, or a switch to flip it; drag a knob or a sensor’s slider to change what it reads. If the circuit is wired wrongly, the workbench says what and where.
        </p>
        <h2>Kits on the table</h2>
        <ul>
          <li>The robot car, with two motors, wheel encoders and an ultrasonic sensor. Walls, boxes and cones give it something to measure and drive around.</li>
          <li>The Servo Mini Arm on a PCA9685 servo driver, with a battery pack for the servos and a block to pick up.</li>
          <li>
            Parts you make yourself in the <Link to="/docs/part-creator">Part Creator</Link>.
          </li>
        </ul>
        <h2>Measuring</h2>
        <p>The instruments tool has a multimeter, an oscilloscope and a logic view, to see a pin’s voltage or a signal over time, as you would on a real bench.</p>
        <h2>Moving around</h2>
        <p>Drag with the left mouse button to look around, the right button to slide, and the wheel to zoom. Front, Top, Side and 3D set the view; the full-screen button gives the bench the whole window.</p>
      </>
    ),
  },
  {
    slug: 'part-creator',
    title: 'The Part Creator',
    group: 'The app',
    summary: 'Make your own parts, give them pins and a behaviour, and share them.',
    body: (
      <>
        <p className="lead">The Part Creator makes parts that are not in the box: a sensor housing, a motor mount, a wheel, an enclosure, or a sensor of your own design.</p>
        <img src="/shots/part-creator.webp" alt="The Part Creator with a sensor housing" loading="lazy" width={1440} height={900} />
        <h2>Making a part</h2>
        <ol>
          <li>
            On the workbench, open the <b>Part Creator</b>, then start from a template or an empty part.
          </li>
          <li>
            <b>Shape:</b> add boxes, cylinders, spheres, cones, rings, wedges and tubes, or import a model file. Move, turn and size them; group shapes to move them together. Pick colours, a material and how see-through each shape is.
          </li>
          <li>
            <b>Pins:</b> add the pins wires go to. Pins snap to the breadboard’s spacing, and legs can be long enough to go into the breadboard.
          </li>
          <li>
            <b>Behaviour:</b> choose what the part does in the simulator: an LED, a button, a sensor with a reading, a motor, and so on. A sensor can be active-high or active-low.
          </li>
          <li>
            <b>Put on bench</b> places it on the workbench. Fasten parts to each other, for example a sensor onto the robot car.
          </li>
        </ol>
        <h2>Versions and sharing</h2>
        <p>Each save is a version. Parts travel inside the project file, so a project with your part opens with it on another computer. A shared parts library, run on a Tariro server, lets others install your part after a moderator has checked it.</p>
      </>
    ),
  },
  {
    slug: 'stage',
    title: 'Stage',
    group: 'The app',
    summary: 'Sprites, backdrops and sounds, with the board’s blocks in the same toolbox.',
    body: (
      <>
        <p className="lead">Stage is for animations, games and stories. Sprites move, talk and play sounds, and the board’s blocks are in the same toolbox, so a button on the breadboard can start the game and the game can switch on an LED.</p>
        <img src="/shots/stage.webp" alt="Stage mode with Tariro on a green hill" loading="lazy" width={1440} height={900} />
        <ul>
          <li>Start with the green flag; stop with the red button.</li>
          <li>Each sprite has its own blocks, costumes and sounds. Add backdrops for scenes.</li>
          <li>
            AI blocks use the camera: see <Link to="/docs/ai">AI vision and Teach AI</Link>. The AI car drives on the stage from what it sees.
          </li>
          <li>Programs that use the board run from the computer over USB while the stage runs.</li>
        </ul>
      </>
    ),
  },
  {
    slug: 'ai',
    title: 'AI vision and Teach AI',
    group: 'The app',
    summary: 'Find colours, lines and markers in a camera picture, and train models on your own data.',
    body: (
      <>
        <p className="lead">Two tools make the camera and your data useful to a program: Tariro Vision finds things in a picture, and Teach AI trains a model you made yourself.</p>
        <h2>Tariro Vision</h2>
        <p>Open it with the eye button. It works on this computer’s camera or a phone’s camera linked to it, and can look for:</p>
        <ul>
          <li>colours and coloured balls, shapes, straight edges;</li>
          <li>a line to follow, or a white boundary;</li>
          <li>markers and tags (ArUco).</li>
        </ul>
        <p>Presets set it up for a competition: ball hunt, line follower, markers and tags, colours and shapes. Computer Vision blocks in Stage mode read what it finds, so the robot can steer by it.</p>
        <h2>Teach AI and machine learning</h2>
        <p>Teach a model with examples, then let the blocks use it:</p>
        <ul>
          <li>pictures (for example plastic, paper and metal for a recycling sorter), sounds and gestures from the camera or microphone;</li>
          <li>sensors’ readings, to name what they read (wet or dry soil, a wall ahead or not) or to predict a number;</li>
          <li>reinforcement learning, where the robot learns from trying.</li>
        </ul>
        <h2>Privacy</h2>
        <p>Tariro Studio asks before it first switches the camera on, shows when it is on, and has an off switch. Pictures and recordings stay on the device.</p>
        <h2>Examples</h2>
        <p>
          File → Examples has the AI projects: {examples.filter((e) => /^(ai|ml|cv)-/.test(e.name)).map((e) => e.title).join(', ')}.
        </p>
      </>
    ),
  },
  {
    slug: 'python',
    title: 'Python',
    group: 'The app',
    summary: 'Python 3 on the computer, with a module that drives the board.',
    body: (
      <>
        <p className="lead">The Python environment runs Python 3 on this device, with no internet needed. A <K>tariro</K> module drives the board over USB from your Python program.</p>
        <p>Choose Python on the start screen, write the program, run it and read its output. To program the board itself in Python, use MicroPython instead (see <Link to="/docs/blocks-and-code">Blocks and code</Link>).</p>
      </>
    ),
  },
  {
    slug: 'drones',
    title: 'Drones',
    group: 'The app',
    summary: 'Program a drone with blocks and fly it in the simulator.',
    body: (
      <>
        <p className="lead">Drone Studio programs a drone with blocks: take off, fly forward a distance, turn, repeat, land.</p>
        <img src="/shots/drone.webp" alt="Drone Studio with the simulator" loading="lazy" width={1440} height={900} />
        <ul>
          <li>
            <b>Fly</b> runs the program in the 3D simulator. The pilot pad flies it by hand.
          </li>
          <li>Safety limits: a height limit and a fence around the take-off pad. Land now and the emergency stop are always there.</li>
          <li>Flights are recorded; play them back under Flights.</li>
          <li>The Tello tab is for a DJI Tello over Wi-Fi.</li>
        </ul>
      </>
    ),
  },
  {
    slug: 'kits-and-boards',
    title: 'Kits and boards',
    group: 'Hardware',
    summary: 'What is in each kit, the boards Tariro Studio programs, and the examples for each.',
    body: (
      <>
        <p className="lead">Every kit’s parts have blocks and a 3D model in Tariro Studio, and each kit has example projects to start from.</p>
        {PRODUCTS.filter((p) => p.kind === 'kit').map((p) => (
          <section key={p.id}>
            <h2>{p.name}</h2>
            <p>{p.tagline}</p>
            <p>
              <b>In the box:</b> {p.contents.map((c) => (c.qty ? `${c.qty} × ${c.item.toLowerCase()}` : c.item)).join(', ')}.
            </p>
            <details>
              <summary>
                {kitExamples(p.exampleKit!).length} example projects
              </summary>
              <ul>
                {kitExamples(p.exampleKit!).map((e) => (
                  <li key={e.name}>
                    <b>{e.title}.</b> {e.description}
                  </li>
                ))}
              </ul>
            </details>
            <p>
              <Link to={`/shop/${p.id}`}>See it in the shop</Link>
            </p>
          </section>
        ))}
        <h2>Boards</h2>
        <table>
          <thead>
            <tr>
              <th>Board</th>
              <th>Languages</th>
            </tr>
          </thead>
          <tbody>
            {boards.map((b) => (
              <tr key={b.id}>
                <td>{b.name}</td>
                <td>{b.languages.map((l) => (l === 'arduino' ? 'Arduino C++' : 'MicroPython')).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>The Tariro board (Malkon SMRS) is an ATmega328P at 16 MHz with a CH340 USB chip and a TB6612FNG dual motor driver on board, so the robot’s two motors connect straight to it.</p>
      </>
    ),
  },
  {
    slug: 'wiring',
    title: 'Wiring',
    group: 'Hardware',
    summary: 'Breadboards, LEDs, buttons, motors, servos and power, the way the workbench checks them.',
    body: (
      <>
        <p className="lead">Build the circuit on the workbench first: it checks the wiring the same way a real circuit behaves, and says what is wrong and where.</p>
        <h2>The breadboard</h2>
        <ul>
          <li>Each short row of five holes is joined inside; the two halves either side of the centre gap are not.</li>
          <li>The long rails along the edges carry power: one for 5 V (or 3.3 V) and one for ground (GND).</li>
          <li>Two legs of one part in the same joined row are shorted together: put them in different rows.</li>
          <li>Boards with pins underneath sit across the centre gap, so each pin has its own row.</li>
        </ul>
        <h2>LEDs</h2>
        <ul>
          <li>The long leg (anode) goes towards the pin, the short leg towards GND.</li>
          <li>Always put a resistor in series (220 Ω to 1 kΩ). Too big a resistor makes the LED dim or dark.</li>
        </ul>
        <h2>Buttons</h2>
        <ul>
          <li>A four-legged button joins its legs in pairs: turned the wrong way, it is always pressed or never.</li>
          <li>With the pin’s pull-up switched on, pressed reads LOW, not HIGH. The blocks say which.</li>
        </ul>
        <h2>Motors</h2>
        <ul>
          <li>On the Tariro board, the two motors go to the motor driver’s screw terminals: tighten them so the wires do not come loose.</li>
          <li>Motors need power from the battery, not just USB. If the program runs but the wheels do not turn, check the battery and the power switch.</li>
          <li>The motor speed limit in Tariro Studio can make motors look slow on purpose; raise it when you are ready.</li>
        </ul>
        <h2>Servos and the PCA9685</h2>
        <ul>
          <li>The PCA9685 driver talks over I²C: SDA to A4 and SCL to A5 on the Tariro board and the Malkon One, plus VCC and GND.</li>
          <li>The servos plug into channels 0 to 3 (base, shoulder, elbow, gripper in the arm example).</li>
          <li>Servos take their power from a battery pack (4 × AA) on the V+ screw terminal. Without it, the arm does not move.</li>
        </ul>
        <h2>ESP32 boards</h2>
        <p>The Malkon ESP32 and the ESP32-S3-DevKitC-1 work at 3.3 V. Power 3.3 V sensors from the 3.3 V pin, and do not feed 5 V signals into their pins.</p>
      </>
    ),
  },
  {
    slug: 'uploading',
    title: 'Uploading to a board',
    group: 'Hardware',
    summary: 'From the desktop over USB, from an Android phone over USB-OTG or Bluetooth LE.',
    body: (
      <>
        <p className="lead">Uploading puts your program on the board, where it runs by itself, even after the USB cable is out.</p>
        <h2>From a computer (Linux, Windows)</h2>
        <ol>
          <li>Plug the board in with a USB data cable.</li>
          <li>
            Press <b>Board</b> and make sure it is the board you have.
          </li>
          <li>
            Press <b>Connect</b> and choose the port (Tariro Studio names CH340 boards).
          </li>
          <li>
            Press <b>Upload</b>. The Output tab shows the progress; the Serial Monitor and Plotter show what the board sends back.
          </li>
        </ol>
        <p>
          On Linux, uploading needs your user in the <K>dialout</K> group (<K>sudo usermod -aG dialout $USER</K>, then sign out and in). On Windows, CH340 boards may need the CH340 driver.
        </p>
        <h2>MicroPython</h2>
        <p>
          With the language set to MicroPython, Upload copies the program to the board as <K>main.py</K>, and it runs when the board starts.
        </p>
        <h2>From an Android phone</h2>
        <ul>
          <li>
            <b>USB-OTG:</b> connect the board with a USB-OTG adapter, press Upload in the bar at the bottom, and allow Tariro Studio to use the USB device when Android asks.
          </li>
          <li>
            <b>Bluetooth LE (ESP32 boards):</b> set the board up once over USB; from then on it shows up over Bluetooth LE as <K>Tariro-…</K>. Choose Bluetooth LE when you upload next time.
          </li>
        </ul>
        <h2>From a browser</h2>
        <p>
          Browsers cannot upload to a board. Save the project and open it in the <Link to="/download">desktop or Android app</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'classes',
    title: 'Classes and accounts',
    group: 'The app',
    summary: 'Accounts for students, educators and schools; classes, live lessons, projects online and the forum.',
    body: (
      <>
        <p className="lead">On a site run by a Tariro server, an account keeps projects online and connects students to their teacher’s class. Tariro Studio in the browser needs one. The installed app works without it.</p>
        <h2>Accounts</h2>
        <p>From 13, you sign up with Google, Facebook or GitHub where the site offers them. Otherwise, you choose a username and password.</p>
        <table>
          <tbody>
            <tr>
              <th>Student</th>
              <td>Projects online, classes, the forum (13 and over). Under 13: sign-up is finished with a teacher’s class code, and no email is asked for.</td>
            </tr>
            <tr>
              <th>Educator</th>
              <td>18 or over. Create classes, run live lessons, see your students’ projects and versions.</td>
            </tr>
            <tr>
              <th>School</th>
              <td>Approved by Tariro first. Educators join the school with its code, and the school approves them.</td>
            </tr>
          </tbody>
        </table>
        <p>
          You can delete your account on the <Link to="/account">account page</Link>. Teachers do it for class seats and students under 13, from the class page. The <Link to="/privacy#delete">privacy policy</Link> says what goes with it.
        </p>
        <p>
          <Link to="/account">Sign up or sign in</Link> with your email, or with Google, Facebook or GitHub where the site offers them (13 and over). Under 13: a username and your teacher’s class code. In Tariro Studio, your name in the title bar opens your projects, classes and the forum.
        </p>
        <h2>Classes</h2>
        <ul>
          <li>Each class has a 9-character code and a link. A new code can be made if it leaks.</li>
          <li>Teachers can invite students by username, or make class seats: logins for students without an account, with a code to hand out.</li>
          <li>The class gallery holds projects shared to the class; teachers can hide any of them.</li>
        </ul>
        <h2>Live lessons</h2>
        <p>The teacher presses Go live. Students see the teacher’s blocks change as they work, the teacher’s pointer, and their camera or screen with their voice. Students can raise a hand and copy the teacher’s project into their own work.</p>
        <h2>The code agent</h2>
        <p>Where the server has it turned on, the code agent answers questions about the open project and suggests changes. A suggestion changes nothing until you press Apply. Teachers set a daily limit for their class, can turn it off, and can read what their students asked.</p>
      </>
    ),
  },
  {
    slug: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'Help',
    summary: 'The usual reasons a program, a circuit or an upload does not work, and what to check.',
    body: (
      <>
        <p className="lead">
          In Tariro Studio, <b>Why isn’t it working?</b> under Problems checks your program, the circuit on the workbench and the connection, and lists what it finds. These are the things it looks for.
        </p>
        <h2>The program</h2>
        <details>
          <summary>The program does not compile</summary>
          <p>Verify lists the errors and selects the block or the line. In code mode, fix the line it names; in blocks, look for an empty slot or a block from another board.</p>
        </details>
        <details>
          <summary>Nothing happens on a pin</summary>
          <p>Check that the program switches the pin on at all, and that the part is wired to the same pin the blocks use. Two blocks using one pin for different jobs fight each other.</p>
        </details>
        <details>
          <summary>The button does nothing</summary>
          <p>A program that reads the button only once, at the start, never sees it pressed later: read it inside forever. With a pull-up, pressed reads LOW, not HIGH.</p>
        </details>
        <details>
          <summary>It switches on and straight off again</summary>
          <p>Something switches it off right after: add a wait, or check that two parts of the program do not change the same pin.</p>
        </details>
        <h2>The circuit</h2>
        <details>
          <summary>The LED stays dark</summary>
          <p>Turn it round (long leg towards the pin). Check the resistor is not too big, and that the legs are in rows that are joined as you think.</p>
        </details>
        <details>
          <summary>A wire could be loose or in the wrong hole</summary>
          <p>On the workbench, select the wire to see both ends. On a real breadboard, push it fully in and check the row.</p>
        </details>
        <details>
          <summary>The motors do not turn</summary>
          <p>Motors need the battery. Check the motor wires in the screw terminals, the emergency stop, and the motor speed limit.</p>
        </details>
        <h2>Uploading</h2>
        <details>
          <summary>No board is chosen under Connect</summary>
          <p>Plug the board in, then press Connect and choose its port. If no port appears, the cable may be a charge-only cable: try another.</p>
        </details>
        <details>
          <summary>The port could not be opened</summary>
          <p>Close the Serial Monitor and any other program using the port. On Linux, add yourself to the dialout group. On Windows, install the CH340 driver.</p>
        </details>
        <details>
          <summary>The board did not answer the uploader</summary>
          <p>Check that the board chosen under Board is the board you have, unplug and plug it in again, and press Upload once more.</p>
        </details>
        <details>
          <summary>The uploaded program runs by itself</summary>
          <p>That is expected: a program on the board runs whenever it has power. Upload another program to change it.</p>
        </details>
      </>
    ),
  },
];

export const docBySlug = (slug: string) => DOCS.find((d) => d.slug === slug);

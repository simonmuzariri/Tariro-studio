/**
 * One example per group of kit components (IDE_DESIGN.md M4 exit criterion: every kit component
 * has blocks, an example and a compile test). Pins follow the kit wiring guides where known.
 */
import type { CircuitLayout } from '@tariro-studio/core';
import type { ExampleProject } from './examples.js';
import { block, forever, n, program, set, t, v, wait, workspace } from './build.js';

const cmp = (op: string, a: ReturnType<typeof block>, b: ReturnType<typeof block>) => block('logic_compare', { fields: { OP: op }, inputs: { A: a, B: b } });
const and = (a: ReturnType<typeof block>, b: ReturnType<typeof block>) => block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: a, B: b } });
const ifThen = (cond: ReturnType<typeof block>, then: ReturnType<typeof block>[], otherwise?: ReturnType<typeof block>[]) =>
  block('controls_if', {
    ...(otherwise ? { extraState: { hasElse: true } } : {}),
    inputs: { IF0: cond },
    do: otherwise ? { DO0: then, ELSE: otherwise } : { DO0: then },
  });
const join = (...parts: ReturnType<typeof block>[]) => block('text_join', { extraState: { itemCount: parts.length }, inputs: Object.fromEntries(parts.map((p, i) => [`ADD${i}`, p])) });
const println = (value: ReturnType<typeof block>) => block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: value } });
const ms = (x: number) => block('tariro_wait_ms', { inputs: { MS: n(x) } });
const tone = (pin: string, hz: number, dur: number) => block('io_tone', { fields: { PIN: pin }, inputs: { FREQUENCY: n(hz), DURATION: n(dur) } });
const motor = (m: 'A' | 'B', dir: 'FORWARD' | 'BACKWARD', speed: number) => block('tariro_motor_run', { fields: { MOTOR: m, DIRECTION: dir }, inputs: { SPEED: n(speed) } });
const stopMotors = () => block('tariro_motor_stop', { fields: { MOTOR: 'BOTH' } });
const servo = (pin: string, angle: number) => block('act_servo', { fields: { PIN: pin }, inputs: { ANGLE: n(angle) } });
const light = (l: string) => block('act_traffic_light', { fields: { RED: '10', YELLOW: '11', GREEN: '12', LIGHT: l } });
const level = (sensor: string, pin: string) => block('sensor_analog_level', { fields: { SENSOR: sensor, PIN: pin } });
const detect = (sensor: string, pin: string) => block('sensor_detect', { fields: { SENSOR: sensor, PIN: pin } });
/**
 * The IR alarm on the workbench, on a full-size breadboard so every part stands clear: the LED (with
 * its resistor) and the buzzer at the left, as "Build from blocks" lays them out; the FC-51 at the
 * front right, turned to face out over the table (OUT, GND and VCC in j32, j31 and j30).
 */
const IR_ALARM_LAYOUT: CircuitLayout = {
  version: 1,
  board: true,
  breadboard: true,
  breadboardSize: 'full',
  parts: [
    { id: 'resistor', kind: 'resistor', row: 1, col: 1, rotation: 0, ohms: 220 },
    { id: 'led', kind: 'led', row: 2, col: 5, rotation: 0, colour: 'red' },
    { id: 'buzzer', kind: 'buzzer', row: 2, col: 8, rotation: 0 },
    { id: 'ir', kind: 'ir-obstacle', row: 9, col: 32, rotation: 180, rangeCm: 15 },
  ],
  wires: [
    { id: 'w-led', from: 'pin:13', to: 'bb:a1', colour: '#1e88e5' },
    { id: 'w-gnd', from: 'pin:GND', to: 'bb:top-30', colour: '#212121' },
    { id: 'w-led-gnd', from: 'bb:d6', to: 'bb:top-6', colour: '#212121' },
    { id: 'w-buzzer', from: 'pin:8', to: 'bb:a8', colour: '#fb8c00' },
    { id: 'w-buzzer-gnd', from: 'bb:d11', to: 'bb:top-11', colour: '#212121' },
    { id: 'w-ir-out', from: 'bb:i32', to: 'pin:7', colour: '#43a047' },
    { id: 'w-ir-gnd', from: 'bb:i31', to: 'pin:GND', colour: '#212121' },
    { id: 'w-ir-vcc', from: 'bb:i30', to: 'pin:5V', colour: '#e53935' },
  ],
};

/** Starter kit: push button, traffic-light module, 7-segment display and buzzer. */
const pedestrianCrossing: ExampleProject = {
  name: 'pedestrian-crossing',
  title: 'Pedestrian crossing',
  description: 'Press the button: the light turns red and the 7-segment display counts down with beeps.',
  kit: 'Starter',
  boards: ['malkon-one', 'arduino-uno'],
  extensions: ['sensors', 'actuators'],
  workspace: workspace(
    [
      program(
        block('act_seven_segment_setup', { fields: { FIRST: '2', KIND: 'CC' } }),
        forever(
          light('GREEN'),
          ifThen(block('sensor_button_pressed', { fields: { PIN: '13' } }), [
            light('YELLOW'),
            wait(1),
            light('RED'),
            block('controls_for', {
              fields: { VAR: { id: 'count' } },
              inputs: { FROM: n(9), TO: n(0), BY: n(-1) },
              do: { DO: [block('act_seven_segment_show', { inputs: { DIGIT: v('count') } }), tone('A0', 1000, 100), wait(1)] },
            }),
            block('act_seven_segment_show', { inputs: { DIGIT: n(-1) } }),
            light('RED_YELLOW'),
            wait(1),
          ]),
        ),
      ),
    ],
    [{ id: 'count', name: 'count' }],
  ),
};

/**
 * Starter kit: the traffic light module on its own, laid out on the workbench: G, Y and R to pins
 * 12, 11 and 10 and GND to GND (the module has a resistor for each LED on it already). It runs
 * green, yellow, red, then red and yellow together, as at a real junction.
 */
const trafficLight: ExampleProject = {
  name: 'traffic-light',
  title: 'Traffic light',
  description: 'The traffic light module runs like a real one: green for 3 seconds, yellow for 1, red for 3, then red and yellow together before green again.',
  kit: 'Starter',
  boards: ['malkon-one', 'arduino-uno'],
  extensions: ['actuators'],
  layout: {
    version: 1,
    board: true,
    breadboard: true,
    // In the front half of the breadboard (row g), so the module stands clear of the board behind.
    parts: [{ id: 'light', kind: 'traffic-light', row: 6, col: 14, rotation: 0 }],
    wires: [
      { id: 'w-g', from: 'bb:j14', to: 'pin:12', colour: '#43a047' },
      { id: 'w-y', from: 'bb:j15', to: 'pin:11', colour: '#fdd835' },
      { id: 'w-r', from: 'bb:j16', to: 'pin:10', colour: '#e53935' },
      { id: 'w-gnd', from: 'bb:j17', to: 'pin:GND', colour: '#212121' },
    ],
  },
  workspace: workspace([
    program(
      forever(
        light('GREEN'),
        println(t('Green: go')),
        wait(3),
        light('YELLOW'),
        println(t('Yellow: get ready to stop')),
        wait(1),
        light('RED'),
        println(t('Red: stop')),
        wait(3),
        light('RED_YELLOW'),
        println(t('Red and yellow: get ready to go')),
        wait(1),
      ),
    ),
  ]),
};

/**
 * Starter kit: the IR obstacle sensor (FC-51) as an alarm, laid out on the workbench: VCC to 5V,
 * GND to GND and OUT to pin 7; a red LED (with its 220 Ω resistor) on pin 13 and the buzzer on
 * pin 8. While something is closer than the sensor's range, the LED lights and the buzzer beeps.
 */
const irAlarm: ExampleProject = {
  name: 'ir-obstacle-alarm',
  title: 'IR obstacle alarm',
  description: 'The IR sensor shines invisible light and watches for it bouncing back. When something comes close, the LED lights, the buzzer beeps and the Serial Monitor says so.',
  kit: 'Starter',
  boards: ['malkon-one', 'arduino-uno'],
  extensions: ['sensors'],
  layout: IR_ALARM_LAYOUT,
  workspace: workspace([
    program(
      println(t('IR alarm ready: bring your hand close to the sensor')),
      forever(
        ifThen(
          detect('IR', '7'),
          [
            block('basic_led', { fields: { PIN: '13', STATE: 'ON' } }),
            println(t('Something is in front of me!')),
            block('basic_buzzer', { fields: { PIN: '8', STATE: 'ON' } }),
            ms(100),
            block('basic_buzzer', { fields: { PIN: '8', STATE: 'OFF' } }),
            ms(100),
          ],
          [block('basic_led', { fields: { PIN: '13', STATE: 'OFF' } }), block('basic_buzzer', { fields: { PIN: '8', STATE: 'OFF' } }), ms(50)],
        ),
      ),
    ),
  ]),
};

/** Starter kit: potentiometer, LDR, soil, water level, rain, IR and sound sensors. */
const sensorReport: ExampleProject = {
  name: 'sensor-report',
  title: 'Sensor report',
  description: 'Reads every Starter-kit sensor and prints the values to the Serial Monitor twice a second.',
  kit: 'Starter',
  boards: ['malkon-one', 'tariro'],
  extensions: ['sensors'],
  workspace: workspace([
    program(
      println(t('pot, light, soil, water, rain, obstacle, sound')),
      forever(
        println(
          join(
            level('POT', 'A0'), t(', '),
            level('LDR', 'A1'), t(', '),
            level('SOIL', 'A2'), t(', '),
            level('WATER', 'A3'), t(', '),
            level('RAIN', 'A4'), t(', '),
            detect('IR', '8'), t(', '),
            detect('SOUND', '12'),
          ),
        ),
        ms(500),
      ),
    ),
  ]),
};

/** Starter / IoT kits: DHT11 and the I²C LCD. */
const weatherStation: ExampleProject = {
  name: 'weather-station',
  title: 'Weather station',
  description: 'Shows temperature and humidity from a DHT11 on the 16×2 LCD.',
  kit: 'Starter',
  boards: ['malkon-one', 'malkon-esp32s3'],
  extensions: ['sensors', 'displays'],
  workspace: workspace([
    program(
      block('lcd_setup', { fields: { ADDR: '0x27' } }),
      forever(
        block('lcd_clear'),
        block('lcd_print', { fields: { ROW: '0' }, inputs: { TEXT: join(t('Temp: '), block('sensor_dht', { fields: { MODEL: 'DHT11', READING: 'TEMP', PIN: '2' } }), t(' C')), COL: n(1) } }),
        block('lcd_print', { fields: { ROW: '1' }, inputs: { TEXT: join(t('Humidity: '), block('sensor_dht', { fields: { MODEL: 'DHT11', READING: 'HUM', PIN: '2' } }), t(' %')), COL: n(1) } }),
        wait(2),
      ),
    ),
  ]),
};

/** Robotics kit: ultrasonic sensor, servo and the Tariro motors. */
const obstacleAvoider: ExampleProject = {
  name: 'obstacle-avoider',
  title: 'Obstacle-avoiding robot',
  description: 'Drives forward; when something is closer than 20 cm it stops, looks left and right with the servo, backs up and turns.',
  kit: 'Robotics',
  boards: ['tariro'],
  extensions: ['sensors', 'actuators'],
  workspace: workspace([
    program(
      servo('9', 90),
      forever(
        ifThen(
          and(
            cmp('LT', block('sensor_ultrasonic_cm', { fields: { TRIG: '12', ECHO: '13' } }), n(20)),
            cmp('GT', block('sensor_ultrasonic_cm', { fields: { TRIG: '12', ECHO: '13' } }), n(0)),
          ),
          [stopMotors(), servo('9', 20), ms(400), servo('9', 160), ms(400), servo('9', 90), motor('A', 'BACKWARD', 50), motor('B', 'BACKWARD', 50), ms(500), motor('A', 'FORWARD', 50), motor('B', 'BACKWARD', 50), ms(400)],
          [motor('A', 'FORWARD', 60), motor('B', 'FORWARD', 60)],
        ),
        ms(60),
      ),
    ),
  ]),
};

/** Robotics kit: colour sensor and servo (3D robotic arm). */
const colourSorter: ExampleProject = {
  name: 'colour-sorter',
  title: 'Colour sorter',
  description: 'The robotic arm servo points left for red objects and right for everything else.',
  kit: 'Robotics',
  boards: ['tariro', 'malkon-one'],
  extensions: ['sensors', 'actuators'],
  workspace: workspace(
    [
      program(
        block('sensor_colour_setup', { fields: { S0: '8', S1: '9', S2: '10', S3: '11', OUT: '12' } }),
        forever(
          set('red', block('sensor_colour_read', { fields: { COLOUR: 'RED' } })),
          set('green', block('sensor_colour_read', { fields: { COLOUR: 'GREEN' } })),
          set('blue', block('sensor_colour_read', { fields: { COLOUR: 'BLUE' } })),
          println(join(t('R '), v('red'), t(' G '), v('green'), t(' B '), v('blue'))),
          ifThen(and(cmp('GT', v('red'), v('green')), cmp('GT', v('red'), v('blue'))), [servo('3', 30)], [servo('3', 150)]),
          ms(300),
        ),
      ),
    ],
    [
      { id: 'red', name: 'red' },
      { id: 'green', name: 'green' },
      { id: 'blue', name: 'blue' },
    ],
  ),
};

/** Robotics kit: MPU6050, buzzer and RGB LED. */
const tiltAlarm: ExampleProject = {
  name: 'tilt-alarm',
  title: 'Tilt alarm',
  description: 'The RGB LED is green while the robot is level; tilt it and the LED turns red and the buzzer sounds.',
  kit: 'Robotics',
  boards: ['tariro', 'malkon-one'],
  extensions: ['sensors', 'actuators'],
  workspace: workspace([
    program(
      forever(
        ifThen(
          cmp('GT', block('math_single', { fields: { OP: 'ABS' }, inputs: { NUM: block('sensor_mpu6050', { fields: { READING: 'AX' } }) } }), n(0.5)),
          [block('act_rgb_led', { fields: { R: '9', G: '10', B: '11' }, inputs: { RV: n(255), GV: n(0), BV: n(0) } }), tone('A0', 1500, 200)],
          [block('act_rgb_led', { fields: { R: '9', G: '10', B: '11' }, inputs: { RV: n(0), GV: n(255), BV: n(0) } })],
        ),
        ms(100),
      ),
    ),
  ]),
};

/** Robotics kit: HM10 Bluetooth and the Tariro motors. */
const bluetoothCar: ExampleProject = {
  name: 'bluetooth-car',
  title: 'Bluetooth remote car',
  description: 'Send F, B, L, R or S from a phone Bluetooth terminal app to drive the robot.',
  kit: 'Robotics',
  boards: ['tariro'],
  extensions: ['communication'],
  workspace: workspace(
    [
      program(
        block('ble_setup', { fields: { RX: '2', TX: '3', BAUD: '9600' } }),
        block('ble_send', { fields: { MODE: 'println' }, inputs: { VALUE: t('Tariro ready: F B L R S') } }),
        forever(
          ifThen(block('ble_available'), [
            set('command', block('ble_read_line')),
            ifThen(cmp('EQ', v('command'), t('F')), [motor('A', 'FORWARD', 70), motor('B', 'FORWARD', 70)]),
            ifThen(cmp('EQ', v('command'), t('B')), [motor('A', 'BACKWARD', 70), motor('B', 'BACKWARD', 70)]),
            ifThen(cmp('EQ', v('command'), t('L')), [motor('A', 'BACKWARD', 50), motor('B', 'FORWARD', 50)]),
            ifThen(cmp('EQ', v('command'), t('R')), [motor('A', 'FORWARD', 50), motor('B', 'BACKWARD', 50)]),
            ifThen(cmp('EQ', v('command'), t('S')), [stopMotors()]),
          ]),
        ),
      ),
    ],
    [{ id: 'command', name: 'command' }],
  ),
};

/**
 * Starter kit: the soil moisture sensor, the 16×2 I²C LCD and the traffic light module, already
 * wired on the workbench: the sensor's AO to A0, the LCD to SDA (A4) and SCL (A5), the light's R, Y
 * and G to pins 10, 11 and 12. The sensor reads higher when the soil is drier, so moisture is
 * 100 minus its level.
 */
const wire = (id: string, from: string, to: string, colour: string) => ({ id, from, to, colour });
const soilLayout: CircuitLayout = {
  version: 1,
  board: true,
  breadboard: true,
  parts: [
    { id: 'light', kind: 'traffic-light', row: 0, col: 3, rotation: 0 },
    { id: 'soil', kind: 'soil-moisture', row: 0, col: 12, rotation: 0 },
    { id: 'lcd', kind: 'lcd', row: 0, col: 20, rotation: 0 },
  ],
  wires: [
    wire('w-g', 'bb:b3', 'pin:12', '#43a047'),
    wire('w-y', 'bb:b4', 'pin:11', '#fdd835'),
    wire('w-r', 'bb:b5', 'pin:10', '#e53935'),
    wire('w-lg', 'bb:b6', 'pin:GND', '#212121'),
    wire('w-sv', 'bb:b12', 'pin:5V', '#e53935'),
    wire('w-sg', 'bb:b13', 'pin:GND', '#212121'),
    wire('w-sa', 'bb:b15', 'pin:A0', '#1e88e5'),
    wire('w-dg', 'bb:b20', 'pin:GND', '#212121'),
    wire('w-dv', 'bb:b21', 'pin:5V', '#e53935'),
    wire('w-dd', 'bb:b22', 'pin:A4', '#1e88e5'),
    wire('w-dc', 'bb:b23', 'pin:A5', '#fdd835'),
  ],
};
const lcdLine = (text: ReturnType<typeof block>, row: '0' | '1') => block('lcd_print', { fields: { ROW: row }, inputs: { TEXT: text, COL: n(1) } });
const soilMoisture: ExampleProject = {
  name: 'soil-moisture',
  title: 'Soil moisture monitor',
  description: 'Shows how wet the soil is on the LCD, and lights the traffic light: red when the plant needs water, yellow when it is getting dry, green when it is moist.',
  kit: 'Starter',
  boards: ['malkon-one', 'arduino-uno'],
  extensions: ['sensors', 'actuators', 'displays'],
  layout: soilLayout,
  workspace: workspace(
    [
      program(
        block('lcd_setup', { fields: { ADDR: '0x27' } }),
        forever(
          set('moisture', block('math_arithmetic', { fields: { OP: 'MINUS' }, inputs: { A: n(100), B: level('SOIL', 'A0') } })),
          lcdLine(join(t('Moisture '), v('moisture'), t(' %    ')), '0'),
          ifThen(
            cmp('LT', v('moisture'), n(30)),
            [light('RED'), lcdLine(t('Needs water     '), '1')],
            [ifThen(cmp('LT', v('moisture'), n(60)), [light('YELLOW'), lcdLine(t('Getting dry     '), '1')], [light('GREEN'), lcdLine(t('Soil is moist   '), '1')])],
          ),
          println(join(t('moisture '), v('moisture'), t(' %'))),
          wait(1),
        ),
      ),
    ],
    [{ id: 'moisture', name: 'moisture' }],
  ),
};

/** IoT kit: soil moisture, relay + pump, PIR, buzzer and OLED. */
const smartGarden: ExampleProject = {
  name: 'smart-garden',
  title: 'Smart garden',
  description: 'Waters the plant when the soil is dry, beeps when someone walks past, and shows the soil level on the OLED.',
  kit: 'IoT',
  boards: ['malkon-esp32s3', 'malkon-one'],
  extensions: ['sensors', 'actuators', 'displays'],
  workspace: workspace(
    [
      program(
        block('oled_setup', { fields: { ADDR: '0x3C' } }),
        forever(
          set('dryness', level('SOIL', 'A0')),
          ifThen(
            cmp('GT', v('dryness'), n(60)),
            [block('act_relay', { fields: { PIN: '5', STATE: 'ON', ACTIVE: 'LOW' } })],
            [block('act_relay', { fields: { PIN: '5', STATE: 'OFF', ACTIVE: 'LOW' } })],
          ),
          ifThen(detect('PIR', '7'), [tone('6', 2000, 150)]),
          block('oled_clear'),
          block('oled_print', { fields: { SIZE: '2' }, inputs: { TEXT: t('Garden'), X: n(0), Y: n(0) } }),
          block('oled_print', { fields: { SIZE: '1' }, inputs: { TEXT: join(t('Dryness: '), v('dryness'), t(' %')), X: n(0), Y: n(28) } }),
          wait(1),
        ),
      ),
    ],
    [{ id: 'dryness', name: 'dryness' }],
  ),
};

/** IoT kit: Malkon ESP32 Wi-Fi. */
const wifiHello: ExampleProject = {
  name: 'wifi-hello',
  title: 'Wi-Fi hello',
  description: 'Connects to Wi-Fi, prints the board’s IP address and fetches a web page every 10 seconds.',
  kit: 'IoT',
  boards: ['malkon-esp32s3'],
  extensions: ['iot'],
  workspace: workspace([
    program(
      block('wifi_connect', { inputs: { SSID: t('SchoolWiFi'), PASSWORD: t('password') } }),
      forever(
        ifThen(
          block('wifi_connected'),
          [println(join(t('My IP: '), block('wifi_ip'))), println(block('http_get', { inputs: { URL: t('http://example.com/') } }))],
          [println(t('Not connected to Wi-Fi'))],
        ),
        wait(10),
      ),
    ),
  ]),
};

export const KIT_EXAMPLES: ExampleProject[] = [
  trafficLight,
  irAlarm,
  pedestrianCrossing,
  sensorReport,
  soilMoisture,
  weatherStation,
  obstacleAvoider,
  colourSorter,
  tiltAlarm,
  bluetoothCar,
  smartGarden,
  wifiHello,
];

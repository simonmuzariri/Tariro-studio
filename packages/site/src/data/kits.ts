import examples from './examples.json';

/**
 * The Tariro kits and boards, for the shop. Contents come from the kit lists in docs/IDE_DESIGN.md
 * (taken from the kit-contents images) and the board definitions in packages/core/src/boards.ts.
 *
 * Prices are in US dollars, set by Omorfo Tech Labs for the three kits and the Servo Mini Arm.
 * The boards sold on their own have no price yet (`price: null`), so they show "Price to be set".
 */
export const CURRENCY: string | null = 'USD';
export interface Product {
  id: string;
  name: string;
  kind: 'kit' | 'board' | 'add-on';
  /** One sentence: what you can build with it. */
  tagline: string;
  /** What is in the box. `qty` only where the kit list states a number. */
  contents: Array<{ item: string; qty?: number }>;
  /** The kit name examples carry in Tariro Studio (Starter, Robotics, IoT). */
  exampleKit?: 'Starter' | 'Robotics' | 'IoT';
  /** Boards Tariro Studio targets for it (ids in boards.json). */
  boards: string[];
  /** Placeholder: null until Omorfo Tech Labs sets it. */
  price: number | null;
  /** A product photo under public/, when there is one; otherwise a drawn board is shown. */
  photo?: string;
  /** Things that must be confirmed before selling (shown to the buyer as "to be confirmed"). */
  confirm: string[];
}

export const PRODUCTS: Product[] = [
  {
    id: 'starter-kit',
    name: 'Tariro Mini Starter Kit',
    kind: 'kit',
    tagline: 'Lights, sounds and sensors on a breadboard: the first circuits, from a blinking LED to a plant that says when it is dry.',
    exampleKit: 'Starter',
    boards: ['malkon-one'],
    photo: '/kits/mini-starter-kit.webp',
    contents: [
      { item: 'Malkon 1 board', qty: 1 },
      { item: 'Breadboard', qty: 1 },
      { item: 'Jumper wires', qty: 10 },
      { item: 'LEDs', qty: 17 },
      { item: 'Resistors', qty: 30 },
      { item: 'Push buttons', qty: 6 },
      { item: 'Potentiometer', qty: 1 },
      { item: 'Buzzers', qty: 2 },
      { item: 'Single-digit 7-segment display', qty: 1 },
      { item: 'DHT11 temperature and humidity sensor', qty: 1 },
      { item: 'Soil moisture sensor', qty: 1 },
      { item: 'Water level sensor', qty: 1 },
      { item: 'Sound sensor', qty: 1 },
      { item: 'IR sensor', qty: 1 },
      { item: 'Tilt sensor', qty: 1 },
    ],
    price: 35,
    confirm: ['USB cable included or not'],
  },
  {
    id: 'robotics-kit',
    name: 'Tariro Robotics Kit Alpha',
    kind: 'kit',
    tagline: 'A red metal robot car on the Malkon SMRS board, with line, speed, distance and colour sensors and three servos to build on.',
    exampleKit: 'Robotics',
    boards: ['tariro'],
    photo: '/kits/robotics-kit.webp',
    contents: [
      { item: 'Malkon SMRS board (the Tariro board)', qty: 1 },
      { item: 'Red metal chassis', qty: 1 },
      { item: 'DC geared motors', qty: 2 },
      { item: 'Wheels', qty: 2 },
      { item: 'Speed sensors (wheel encoders)', qty: 2 },
      { item: 'IR sensors', qty: 2 },
      { item: 'Ultrasonic distance sensor (HC-SR04)', qty: 1 },
      { item: 'Colour sensor', qty: 1 },
      { item: 'Motion sensor (MPU6050)', qty: 1 },
      { item: 'Servo motors', qty: 3 },
      { item: 'Battery holder', qty: 1 },
      { item: 'Jumper wires', qty: 30 },
    ],
    price: 120,
    confirm: ['Batteries included or not', 'USB cable included or not'],
  },
  {
    id: 'iot-kit',
    name: 'Tariro IoT Kit',
    kind: 'kit',
    tagline: 'Wi-Fi on the Malkon ESP32: sensors for light, heat and movement, a relay to switch things on and off, and an OLED screen for the readings.',
    exampleKit: 'IoT',
    boards: ['malkon-esp32s3'],
    photo: '/kits/iot-kit.webp',
    contents: [
      { item: 'Malkon ESP32 board', qty: 1 },
      { item: 'USB-C cable', qty: 1 },
      { item: '830-point breadboard', qty: 1 },
      { item: '0.96" OLED display', qty: 1 },
      { item: '5 V 2-channel relay module', qty: 1 },
      { item: 'HC-SR501 PIR motion sensor', qty: 1 },
      { item: 'DHT11 temperature and humidity sensor', qty: 1 },
      { item: 'Light sensor (LDR) module', qty: 1 },
      { item: 'Obstacle avoidance (IR) module', qty: 1 },
      { item: 'Potentiometer (10 kΩ)', qty: 1 },
      { item: 'Active buzzer', qty: 1 },
      { item: 'Passive buzzer', qty: 1 },
      { item: 'Push buttons', qty: 6 },
      { item: 'Resistors (220 Ω, 1 kΩ, 10 kΩ)', qty: 30 },
      { item: 'Red LEDs', qty: 5 },
      { item: 'Yellow LEDs', qty: 5 },
      { item: 'Green LEDs', qty: 5 },
      { item: 'RGB LEDs', qty: 2 },
      { item: 'Jumper wires, male to male', qty: 10 },
      { item: 'Jumper wires, female to male', qty: 10 },
      { item: 'Jumper wires, female to female', qty: 10 },
    ],
    price: 50,
    confirm: [],
  },
  {
    id: 'tariro-board',
    name: 'Malkon SMRS',
    kind: 'board',
    tagline: 'The robot’s board: an Arduino Uno–class ATmega328P with a dual motor driver on board. Tariro Studio calls it the Tariro board.',
    boards: ['tariro'],
    photo: '/kits/malkon-smrs.webp',
    contents: [
      { item: 'ATmega328P at 16 MHz, CH340 USB' },
      { item: 'TB6612FNG dual motor driver' },
      { item: 'IR receiver, buzzer, RGB LED' },
      { item: 'ESP-01 socket' },
    ],
    price: null,
    confirm: ['Price', 'Sold on its own'],
  },
  {
    id: 'malkon-one',
    name: 'Malkon One',
    kind: 'board',
    tagline: 'An Arduino Uno–compatible board with sockets for wireless modules.',
    boards: ['malkon-one'],
    photo: '/kits/malkon-one.webp',
    contents: [
      { item: 'ATmega328P, CH340 USB' },
      { item: 'IR receiver, buzzer, RGB LED' },
      { item: 'ESP-01 and nRF24L01 sockets' },
    ],
    price: null,
    confirm: ['Price', 'Sold on its own'],
  },
  {
    id: 'malkon-esp32',
    name: 'Malkon ESP32',
    kind: 'board',
    tagline: 'An ESP32-S3 board with Wi-Fi and Bluetooth LE, programmed in Arduino C++ or MicroPython.',
    boards: ['malkon-esp32s3'],
    photo: '/kits/malkon-esp32.webp',
    contents: [{ item: 'ESP32-S3 with Wi-Fi and Bluetooth LE' }],
    price: null,
    confirm: ['Price', 'Sold on its own'],
  },
  {
    id: 'servo-mini-arm',
    name: 'Servo Mini Arm with PCA9685 driver',
    kind: 'add-on',
    tagline: 'The four-servo arm from Tariro Studio’s workbench, driven by a 16-channel PCA9685 over I²C.',
    boards: ['malkon-one', 'tariro'],
    photo: '/kits/servo-mini-arm.webp',
    contents: [{ item: 'Servo Mini Arm', qty: 1 }, { item: 'Servos', qty: 4 }, { item: 'PCA9685 16-channel servo driver', qty: 1 }],
    price: 65,
    confirm: ['Battery holder for the servos included (the example uses 4 × AA)'],
  },
];

export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
export const examplesFor = (kit: Product['exampleKit']) => (kit ? examples.filter((e) => e.kit === kit) : []);
/** $35, or $35.50 when there are cents. */
export const formatMoney = (n: number): string => (CURRENCY === 'USD' ? '$' : `${CURRENCY} `) + (Number.isInteger(n) ? String(n) : n.toFixed(2));
export const priceText = (p: Product, qty = 1): string => (p.price === null || !CURRENCY ? 'Price to be set' : formatMoney(p.price * qty));
/** The class for a price: muted while it is still to be set. */
export const priceClass = (p: Product) => (p.price === null || !CURRENCY ? 'price tbd' : 'price');

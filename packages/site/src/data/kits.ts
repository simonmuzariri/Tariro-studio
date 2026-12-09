import examples from './examples.json';

/**
 * The Tariro kits and boards, for the shop. Contents come from the kit lists in docs/IDE_DESIGN.md
 * (taken from the kit-contents images) and the board definitions in packages/core/src/boards.ts.
 *
 * PRICES ARE PLACEHOLDERS. No price exists anywhere in the repository, so every product has
 * `price: null` and the shop shows "Price to be set". Omorfo Tech Labs fills these in (and the
 * currency) before the shop takes orders. See docs/COMMERCIAL_READINESS_AUDIT.md §10.
 */
export const CURRENCY: string | null = null; // e.g. 'USD' — to be decided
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
  /** Things that must be confirmed before selling (shown to the buyer as "to be confirmed"). */
  confirm: string[];
}

export const PRODUCTS: Product[] = [
  {
    id: 'starter-kit',
    name: 'Tariro Starter Kit',
    kind: 'kit',
    tagline: 'Lights, sounds and sensors: the first circuits, from a blinking LED to a weather station.',
    exampleKit: 'Starter',
    boards: ['malkon-one'],
    contents: [
      { item: 'LEDs' },
      { item: 'Buzzer' },
      { item: 'Push buttons' },
      { item: 'Light sensor (LDR)' },
      { item: 'Rain sensor' },
      { item: 'Soil moisture sensor' },
      { item: 'IR sensor' },
      { item: 'Sound sensor' },
      { item: 'Water level sensor' },
      { item: '7-segment display' },
      { item: 'I²C 16×2 LCD' },
      { item: 'Traffic light module' },
      { item: 'Potentiometer' },
      { item: 'DHT11 temperature and humidity sensor' },
    ],
    price: null,
    confirm: ['Price', 'Which board is in the box (the examples use the Malkon One)', 'Breadboard, wires and cable included'],
  },
  {
    id: 'robotics-kit',
    name: 'Tariro Robotics Kit',
    kind: 'kit',
    tagline: 'A robot car and a 3D-printed arm: motors, servos and sensors that see the wall and sort by colour.',
    exampleKit: 'Robotics',
    boards: ['tariro'],
    contents: [
      { item: 'Tariro shield' },
      { item: 'DC geared motors', qty: 2 },
      { item: 'Servos', qty: 4 },
      { item: '3D robotic arm' },
      { item: 'Ultrasonic distance sensor (HC-SR04)' },
      { item: 'Colour sensor (TCS3200)' },
      { item: 'Motion sensor (MPU6050)' },
      { item: 'HM10 Bluetooth LE module' },
    ],
    price: null,
    confirm: ['Price', 'Whether the Tariro board (Malkon SMRS) is in the box', 'Chassis, wheels and battery holder included'],
  },
  {
    id: 'iot-kit',
    name: 'Tariro IoT Kit',
    kind: 'kit',
    tagline: 'Wi-Fi and the garden: water plants by themselves, switch low-voltage loads with relays and show readings on a screen.',
    exampleKit: 'IoT',
    boards: ['malkon-esp32s3'],
    contents: [
      { item: 'Malkon ESP32 board' },
      { item: '4-channel relay module' },
      { item: 'PIR motion sensor' },
      { item: 'Soil moisture sensor' },
      { item: 'Water level sensor' },
      { item: 'Water pump' },
      { item: 'DHT11 temperature and humidity sensor' },
      { item: '0.96" OLED display' },
      { item: 'Buzzer' },
      { item: 'Push buttons' },
    ],
    price: null,
    confirm: ['Price', 'Tubing and power supply for the pump included'],
  },
  {
    id: 'tariro-board',
    name: 'Tariro board (Malkon SMRS)',
    kind: 'board',
    tagline: 'The robot’s board: an Arduino Uno–class ATmega328P with a dual motor driver on board.',
    boards: ['tariro'],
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
    contents: [{ item: 'Servo Mini Arm', qty: 1 }, { item: 'Servos', qty: 4 }, { item: 'PCA9685 16-channel servo driver', qty: 1 }],
    price: null,
    confirm: ['Price', 'Whether it is sold (it is in Tariro Studio’s workbench and examples)', 'Battery holder for the servos included (the example uses 4 × AA)'],
  },
];

export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
export const examplesFor = (kit: Product['exampleKit']) => (kit ? examples.filter((e) => e.kit === kit) : []);
export const priceText = (p: Product, qty = 1): string => (p.price === null || !CURRENCY ? 'Price to be set' : `${CURRENCY} ${(p.price * qty).toFixed(2)}`);

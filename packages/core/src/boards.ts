import type { BoardDefinition, PinKind } from './types.js';

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const ATMEGA328_PINS = {
  digital: range(0, 13),
  analog: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  pwm: [3, 5, 6, 9, 10, 11],
  i2c: { sda: 'A4', scl: 'A5' },
  spi: { mosi: 11, miso: 12, sck: 13, ss: 10 },
  serial: [{ rx: 0, tx: 1 }],
  builtinLed: 13,
  // ATmega328P: only INT0 and INT1.
  interruptPins: [2, 3],
} as const satisfies BoardDefinition['pins'];

const atmega328 = (): BoardDefinition['pins'] => ({
  ...ATMEGA328_PINS,
  digital: [...ATMEGA328_PINS.digital],
  analog: [...ATMEGA328_PINS.analog],
  pwm: [...ATMEGA328_PINS.pwm],
  serial: [...ATMEGA328_PINS.serial],
  interruptPins: [...ATMEGA328_PINS.interruptPins],
});

/** Component packs every board has: the Basic Components and Actuators categories and the blocks they list. */
const COMPONENT_PACKS = ['basic', 'sensors', 'actuators'];

/**
 * Tariro robotics board = Malkon SMRS v0 (Omorfo Tech Labs): ATmega328P @16 MHz, CH340 USB-serial,
 * TB6612FNG dual motor driver, IR receiver, buzzer, RGB LED, ESP-01 socket.
 * Motor pins from the published SMRS pinout: one direction pin and one PWM (enable) pin per
 * motor — INA D4 / ENA D5 (motor A), INB D7 / ENB D6 (motor B).
 */
export const TARIRO: BoardDefinition = {
  id: 'tariro',
  name: 'Tariro Robotics (Malkon SMRS)',
  vendor: 'Omorfo Tech Labs',
  family: 'avr',
  fqbn: 'arduino:avr:uno',
  usb: [
    // Seen on a real SMRS board on 2026-11-16 ("FIREPHX USB SER", a USB CDC serial bridge).
    { vid: '0843', pid: '5740', label: 'USB SER' },
    { vid: '1a86', pid: '7523', label: 'CH340' },
  ],
  pins: atmega328(),
  onboard: [
    {
      id: 'motorDriver',
      kind: 'dual-motor-driver',
      pins: { INA: 4, ENA: 5, INB: 7, ENB: 6 },
      confirmed: true,
    },
  ],
  languages: ['arduino'],
  defaultExtensions: ['core', 'io', 'tariro-board', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
};

/** Malkon One (Omorfo Tech Labs): Arduino Uno–compatible ATmega328P board with CH340, IR, buzzer, RGB LED, ESP-01 and nRF24L01 sockets. */
export const MALKON_ONE: BoardDefinition = {
  id: 'malkon-one',
  name: 'Malkon One',
  vendor: 'Omorfo Tech Labs',
  family: 'avr',
  fqbn: 'arduino:avr:uno',
  usb: [{ vid: '1a86', pid: '7523', label: 'CH340' }],
  pins: atmega328(),
  languages: ['arduino'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
};

/**
 * Malkon ESP32 (Omorfo Tech Labs): ESP32-S3-WROOM-1 in an Uno-sized board (IoT kit).
 * Pins are ESP32-S3 GPIO numbers. The mapping from the printed header labels (0–13, A0–A5) to
 * GPIOs is not published yet, so the board carries a note until it is confirmed.
 */
export const MALKON_ESP32S3: BoardDefinition = {
  id: 'malkon-esp32s3',
  name: 'Malkon ESP32 (ESP32-S3)',
  vendor: 'Omorfo Tech Labs',
  family: 'esp32',
  fqbn: 'esp32:esp32:esp32s3',
  usb: [{ vid: '303a', pid: '1001', label: 'ESP32-S3 USB' }],
  pins: {
    // From the Malkon ESP32-S3 pinout: the Uno-style headers, printed D2…D13, are these GPIOs (in header order),
    // then SDA/SCL and the NRF24 header's CE/CSN. D0/D1 have no GPIO on the pinout, so they are not offered.
    // A4 and A5 are on the digital header too (after 5V), as on an Uno; SDA/SCL are GPIO40/39, not A4/A5.
    digital: [2, 21, 4, 5, 6, 7, 38, 9, 10, 11, 12, 13, 40, 39, 42, 41],
    // A0…A5 on the header. The ESP32 core's own A0… constants are different pins, so the code uses the GPIO numbers.
    analog: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    analogGpio: { A0: 18, A1: 17, A2: 16, A3: 15, A4: 14, A5: 8 },
    pwm: [2, 21, 4, 5, 6, 7, 38, 9, 10, 11, 12, 13, 40, 39, 42, 41],
    labels: { '2': 'D2', '21': 'D3', '4': 'D4', '5': 'D5', '6': 'D6', '7': 'D7', '38': 'D8', '9': 'D9', '10': 'D10', '11': 'D11', '12': 'D12', '13': 'D13', '40': 'SDA', '39': 'SCL', '42': 'CE', '41': 'CSN' },
    i2c: { sda: 40, scl: 39 },
    // UART0 of the chip; which header (D0/D1 or H4) it reaches is not on the pinout.
    serial: [{ rx: 44, tx: 43 }],
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 921600 },
  notes: [
    'Pins follow the Malkon ESP32-S3 pinout: the menus show the printed name and the GPIO (D3 · GPIO21), and the code uses the GPIO.',
    'The SPI pins on the pinout (GPIO35–37) are used by the module’s PSRAM on the N32R8 version, so they are not offered.',
    'A0–A4 are on ADC2, which stops working while Wi-Fi is on; A5 (GPIO8) keeps working.',
    'The onboard RGB LED, buzzer, IR receiver and battery readout are not on the pinout, so they have no blocks yet.',
  ],
};

export const ARDUINO_UNO: BoardDefinition = {
  id: 'arduino-uno',
  name: 'Arduino Uno',
  vendor: 'Arduino',
  family: 'avr',
  fqbn: 'arduino:avr:uno',
  usb: [
    { vid: '2341', pid: '0043' },
    { vid: '2341', pid: '0001' },
    { vid: '2a03', pid: '0043' },
    { vid: '2341', pid: '0243' },
  ],
  pins: atmega328(),
  languages: ['arduino'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
};

export const ARDUINO_NANO: BoardDefinition = {
  id: 'arduino-nano',
  name: 'Arduino Nano',
  vendor: 'Arduino',
  family: 'avr',
  fqbn: 'arduino:avr:nano:cpu=atmega328',
  usb: [
    { vid: '0403', pid: '6001', label: 'FTDI' },
    { vid: '1a86', pid: '7523', label: 'CH340' },
  ],
  pins: {
    ...ATMEGA328_PINS,
    digital: [...ATMEGA328_PINS.digital],
    analog: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    pwm: [...ATMEGA328_PINS.pwm],
    serial: [...ATMEGA328_PINS.serial],
    interruptPins: [...ATMEGA328_PINS.interruptPins],
  },
  languages: ['arduino'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
};

export const ARDUINO_MEGA: BoardDefinition = {
  id: 'arduino-mega',
  name: 'Arduino Mega 2560',
  vendor: 'Arduino',
  family: 'avr',
  fqbn: 'arduino:avr:mega:cpu=atmega2560',
  usb: [
    { vid: '2341', pid: '0010' },
    { vid: '2341', pid: '0042' },
    { vid: '2a03', pid: '0042' },
  ],
  pins: {
    digital: range(0, 53),
    analog: range(0, 15).map((n) => `A${n}`),
    pwm: [...range(2, 13), 44, 45, 46],
    // ATmega2560: INT0–INT5.
    interruptPins: [2, 3, 18, 19, 20, 21],
    i2c: { sda: 20, scl: 21 },
    spi: { mosi: 51, miso: 50, sck: 52, ss: 53 },
    serial: [
      { rx: 0, tx: 1 },
      { rx: 19, tx: 18 },
      { rx: 17, tx: 16 },
      { rx: 15, tx: 14 },
    ],
    builtinLed: 13,
  },
  languages: ['arduino'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
};

/**
 * Raspberry Pi Pico / Pico H (RP2040), from Raspberry Pi's pinout: GP0–GP22 on the edge pins, the
 * onboard LED on GP25, ADC0–ADC2 on GP26–GP28 (offered as A0–A2), I2C0 on GP4/GP5 by default.
 * Programmed in MicroPython (the Pico flashed with MicroPython's firmware). Arduino C++ needs the
 * rp2040 core, which is not bundled.
 */
const PICO_GPIO = [...range(0, 22), 25];
export const RASPBERRY_PI_PICO: BoardDefinition = {
  id: 'pico',
  name: 'Raspberry Pi Pico (RP2040)',
  vendor: 'Raspberry Pi',
  family: 'rp2040',
  fqbn: 'rp2040:rp2040:rpipico',
  usb: [{ vid: '2e8a', pid: '0005', label: 'Pico (MicroPython)' }],
  pins: {
    digital: PICO_GPIO,
    analog: ['A0', 'A1', 'A2'],
    analogGpio: { A0: 26, A1: 27, A2: 28 },
    pwm: PICO_GPIO,
    labels: { ...Object.fromEntries(range(0, 22).map((n) => [String(n), `GP${n}`])), '25': 'LED (GP25)' },
    i2c: { sda: 4, scl: 5 },
    builtinLed: 25,
  },
  languages: ['micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  notes: [
    'Programmed in MicroPython: flash the Pico with MicroPython first (hold BOOTSEL while plugging it in, then copy the MicroPython .uf2 file onto it).',
    'Its pins work at 3.3 V: 5 V on a pin can damage it. ADC0–ADC2 (GP26–GP28) are A0–A2 in the blocks; the onboard LED is GP25.',
    'Arduino C++ for the Pico needs the rp2040 board package, which is not bundled yet.',
  ],
};

/**
 * Espressif ESP32-S3-DevKitC-1 (v1.1), from Espressif's user guide: headers J1 and J3 carry the
 * GPIOs by number. Not offered: GPIO35–37 (used by octal flash/PSRAM on N8R8/N32R8 modules), GPIO0
 * (the BOOT button), GPIO19/20 (the ESP32-S3 USB port) and GPIO43/44 (UART0, to the USB-to-UART
 * bridge). The addressable RGB LED is on GPIO38 (GPIO48 on the first version).
 */
const DEVKITC_GPIO = [4, 5, 6, 7, 15, 16, 17, 18, 8, 3, 46, 9, 10, 11, 12, 13, 14, 1, 2, 42, 41, 40, 39, 38, 45, 48, 47, 21];
export const ESP32_S3_DEVKITC: BoardDefinition = {
  id: 'esp32-s3-devkitc',
  name: 'ESP32-S3-DevKitC-1',
  vendor: 'Espressif',
  family: 'esp32',
  fqbn: 'esp32:esp32:esp32s3',
  usb: [{ vid: '303a', pid: '1001', label: 'ESP32-S3 USB' }],
  pins: {
    digital: DEVKITC_GPIO,
    // ADC1 (works while Wi-Fi is on): GPIO1–10, which the ESP32 core names A0–A9.
    analog: range(0, 9).map((n) => `A${n}`),
    analogGpio: Object.fromEntries(range(0, 9).map((n) => [`A${n}`, n + 1])),
    pwm: DEVKITC_GPIO,
    i2c: { sda: 8, scl: 9 },
    serial: [{ rx: 44, tx: 43 }],
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 921600 },
  notes: [
    'Pins are the GPIO numbers printed on its headers. Its pins work at 3.3 V: 5 V on a pin can damage it.',
    'Not offered: GPIO35–37 (used by the memory on octal-PSRAM modules), GPIO0 (BOOT), GPIO19/20 (its USB port) and GPIO43/44 (the USB-to-UART bridge).',
    'GPIO38 drives its RGB LED (an addressable WS2812; GPIO48 on the first version of the board).',
  ],
};

export const BOARDS: readonly BoardDefinition[] = [TARIRO, MALKON_ONE, MALKON_ESP32S3, ARDUINO_UNO, ARDUINO_NANO, ARDUINO_MEGA, ESP32_S3_DEVKITC, RASPBERRY_PI_PICO];
export const DEFAULT_BOARD_ID = TARIRO.id;

export function getBoard(id: string): BoardDefinition {
  const board = BOARDS.find((b) => b.id === id);
  if (!board) throw new Error(`Unknown board "${id}"`);
  return board;
}

/** Pins of a kind, as [label, value] pairs suitable for a dropdown. */
export function pinOptions(board: BoardDefinition, kind: PinKind): Array<[string, string]> {
  const pins =
    kind === 'analog' ? board.pins.analog : (kind === 'pwm' ? board.pins.pwm : board.pins.digital).map(String);
  return pins.map((p) => {
    const printed = board.pins.labels?.[p];
    const gpio = board.pins.analogGpio?.[p];
    const label = printed ? (printed.includes(`GP${p}`) ? printed : `${printed} · GPIO${p}`) : gpio !== undefined ? `${p} · GPIO${gpio}` : kind === 'pwm' ? `~${p}` : p;
    return [label, p];
  });
}

/** Digital pins that can raise an external interrupt on this board. */
export function interruptPins(board: BoardDefinition): number[] {
  return board.pins.interruptPins ?? board.pins.digital;
}

/** Pins that onboard peripherals occupy (reusing them for something else needs a warning). */
export function reservedPins(board: BoardDefinition): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of board.onboard ?? []) for (const [sig, pin] of Object.entries(p.pins)) out.set(String(pin), `${p.id}.${sig}`);
  for (const s of board.pins.serial?.slice(0, 1) ?? []) {
    out.set(String(s.rx), 'Serial RX');
    out.set(String(s.tx), 'Serial TX');
  }
  return out;
}

export function isValidPin(board: BoardDefinition, kind: PinKind, pin: string): boolean {
  return pinOptions(board, kind).some(([, v]) => v === pin);
}

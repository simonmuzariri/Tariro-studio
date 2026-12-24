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


/** GPIO → the label printed beside it ('23' → 'D23'). */
const printed = (map: Record<number, string>): Record<string, string> => Object.fromEntries(Object.entries(map).map(([g, l]) => [g, l]));

/**
 * ESP32 DevKit V1 (DOIT, 30 pins): an ESP32-WROOM-32 with a CP2102 or CH340 USB bridge. Pins from the
 * board's silkscreen (D23, VP, TX2…), which are GPIO numbers. GPIO34–39 are inputs only; the blue LED
 * is on GPIO2 (on when HIGH). ADC1 pins (VP, VN, D32–D35) keep working while Wi-Fi is on.
 */
const DEVKIT_V1_GPIO = [4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 2, 21, 22, 23, 25, 26, 27, 32, 33];
export const ESP32_DEVKIT_V1: BoardDefinition = {
  id: 'esp32-devkit-v1',
  name: 'ESP32 DevKit V1',
  vendor: 'Espressif (DOIT)',
  family: 'esp32',
  fqbn: 'esp32:esp32:esp32doit-devkit-v1',
  usb: [
    { vid: '10c4', pid: 'ea60', label: 'CP2102' },
    { vid: '1a86', pid: '7523', label: 'CH340' },
  ],
  pins: {
    digital: DEVKIT_V1_GPIO,
    // ADC1, as the ESP32 core names them: A0 = VP (GPIO36), A3 = VN (39), A4–A7 = D32–D35.
    analog: ['A0', 'A3', 'A4', 'A5', 'A6', 'A7'],
    analogGpio: { A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35 },
    analogShared: true,
    pwm: DEVKIT_V1_GPIO,
    labels: printed({ 4: 'D4', 5: 'D5', 12: 'D12', 13: 'D13', 14: 'D14', 15: 'D15', 16: 'RX2', 17: 'TX2', 18: 'D18', 19: 'D19', 2: 'D2', 21: 'D21', 22: 'D22', 23: 'D23', 25: 'D25', 26: 'D26', 27: 'D27', 32: 'D32', 33: 'D33' }),
    i2c: { sda: 21, scl: 22 },
    spi: { mosi: 23, miso: 19, sck: 18, ss: 5 },
    serial: [{ rx: 3, tx: 1 }],
    builtinLed: 2,
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 921600 },
  notes: [
    'Pins are the GPIO numbers printed on the board (D23 is GPIO23). Its pins work at 3.3 V: 5 V on a pin can damage it.',
    'The blue LED is on GPIO2 and lights when the pin is HIGH. GPIO34–39 (VP, VN, D34, D35) are inputs only.',
    'If uploading stops at "Connecting…", hold the BOOT button until it starts.',
    'Programmed in Arduino C++ (the ESP32 board package installs from the app the first time, about 1 GB) or MicroPython.',
  ],
};

/**
 * NodeMCU v2 (ESP8266, ESP-12E): the D0–D8 labels are GPIOs 16, 5, 4, 0, 2, 14, 12, 13, 15, and the
 * blocks use the GPIO numbers (as the ESP8266 core does for digitalWrite). One analog input, A0
 * (0–3.3 V through the board's divider). The LED on D4 (GPIO2) lights when the pin is LOW.
 */
const NODEMCU_GPIO = [16, 5, 4, 0, 2, 14, 12, 13, 15];
export const ESP8266_NODEMCU: BoardDefinition = {
  id: 'esp8266-nodemcu',
  name: 'NodeMCU ESP8266',
  vendor: 'Espressif (NodeMCU)',
  family: 'esp8266',
  fqbn: 'esp8266:esp8266:nodemcuv2',
  usb: [
    { vid: '10c4', pid: 'ea60', label: 'CP2102' },
    { vid: '1a86', pid: '7523', label: 'CH340' },
  ],
  pins: {
    digital: NODEMCU_GPIO,
    analog: ['A0'],
    // PWM on every pin but GPIO16 (D0).
    pwm: [5, 4, 0, 2, 14, 12, 13, 15],
    labels: printed({ 16: 'D0', 5: 'D1', 4: 'D2', 0: 'D3', 2: 'D4', 14: 'D5', 12: 'D6', 13: 'D7', 15: 'D8' }),
    i2c: { sda: 4, scl: 5 },
    spi: { mosi: 13, miso: 12, sck: 14, ss: 15 },
    serial: [{ rx: 3, tx: 1 }],
    builtinLed: 2,
    // Every pin but GPIO16 can raise an interrupt.
    interruptPins: [5, 4, 0, 2, 14, 12, 13, 15],
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 115200 },
  notes: [
    'The menus show the printed name and the GPIO (D1 · GPIO5), and the code uses the GPIO. Its pins work at 3.3 V.',
    'The blue LED on D4 (GPIO2) lights when the pin is LOW. D3, D4 and D8 decide how it starts: keep them free of pull-downs (D3, D4) and pull-ups (D8).',
    'Programmed in Arduino C++ (the ESP8266 board package installs from the app the first time, about 150 MB) or MicroPython.',
  ],
};

/**
 * ESP32-S3 Super Mini: a thumb-sized ESP32-S3 with native USB (no USB bridge), GPIO1–13 on its two
 * rows, plus TX/RX (GPIO43/44). GPIO1–10 are ADC1 (A0–A9 in the ESP32 core = GPIO1–10).
 */
const S3_MINI_GPIO = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const ESP32_S3_SUPERMINI: BoardDefinition = {
  id: 'esp32-s3-supermini',
  name: 'ESP32-S3 Super Mini',
  vendor: 'Espressif (Super Mini)',
  family: 'esp32',
  fqbn: 'esp32:esp32:esp32s3:CDCOnBoot=cdc',
  usb: [{ vid: '303a', pid: '1001', label: 'ESP32-S3 USB' }],
  pins: {
    digital: S3_MINI_GPIO,
    analog: range(0, 9).map((n) => `A${n}`),
    analogGpio: Object.fromEntries(range(0, 9).map((n) => [`A${n}`, n + 1])),
    analogShared: true,
    pwm: S3_MINI_GPIO,
    i2c: { sda: 8, scl: 9 },
    spi: { mosi: 11, miso: 13, sck: 12, ss: 10 },
    serial: [{ rx: 44, tx: 43 }],
    // The onboard LED on GPIO48 is an addressable RGB LED, not a plain LED.
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 921600 },
  notes: [
    'Pins are the GPIO numbers printed on the board. Its pins work at 3.3 V: 5 V on a pin can damage it.',
    'It has no USB-to-serial chip: if the computer does not see it, hold BOOT, press RST, then let go of BOOT.',
    'GPIO1–10 can read analog (A0–A9 are GPIO1–10).',
  ],
};

/**
 * Seeed-style XIAO ESP32-C3: D0–D10 on the castellated edge are GPIO2–10 and 20/21 (D0 = GPIO2 …
 * D6 = GPIO21, D7 = GPIO20, D8–D10 = GPIO8–10). A0–A3 are D0–D3 (GPIO2–5). No user LED.
 */
const XIAO_C3_GPIO = [2, 3, 4, 5, 6, 7, 21, 20, 8, 9, 10];
export const XIAO_ESP32C3: BoardDefinition = {
  id: 'xiao-esp32c3',
  name: 'XIAO ESP32-C3',
  vendor: 'Seeed Studio (XIAO)',
  family: 'esp32',
  fqbn: 'esp32:esp32:XIAO_ESP32C3',
  usb: [{ vid: '303a', pid: '1001', label: 'ESP32-C3 USB' }],
  pins: {
    digital: XIAO_C3_GPIO,
    analog: ['A0', 'A1', 'A2', 'A3'],
    analogGpio: { A0: 2, A1: 3, A2: 4, A3: 5 },
    analogShared: true,
    pwm: XIAO_C3_GPIO,
    labels: printed({ 2: 'D0', 3: 'D1', 4: 'D2', 5: 'D3', 6: 'D4', 7: 'D5', 21: 'D6', 20: 'D7', 8: 'D8', 9: 'D9', 10: 'D10' }),
    i2c: { sda: 6, scl: 7 },
    spi: { mosi: 10, miso: 9, sck: 8, ss: 5 },
    serial: [{ rx: 20, tx: 21 }],
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 921600 },
  notes: [
    'The menus show the printed name and the GPIO (D0 · GPIO2), and the code uses the GPIO. Its pins work at 3.3 V.',
    'It has no LED you can program: wire an LED (with a resistor) to try Blink.',
    'D8 and D9 decide how it starts: do not pull them LOW while it powers up.',
  ],
};

/**
 * AI-Thinker ESP32-CAM: an ESP32 with a camera, a microSD slot and a bright white LED (GPIO4). It has
 * no USB: it is programmed through the ESP32-CAM-MB board it sits on (CH340). Few pins are free:
 * GPIO12–15 and GPIO2 are shared with the microSD card, GPIO16 with the PSRAM.
 */
const CAM_GPIO = [12, 13, 15, 14, 2, 4];
export const ESP32_CAM: BoardDefinition = {
  id: 'esp32-cam',
  name: 'ESP32-CAM (with ESP32-CAM-MB)',
  vendor: 'AI-Thinker',
  family: 'esp32',
  fqbn: 'esp32:esp32:esp32cam',
  usb: [{ vid: '1a86', pid: '7523', label: 'CH340 (ESP32-CAM-MB)' }],
  pins: {
    digital: CAM_GPIO,
    analog: ['A10', 'A11', 'A12', 'A13', 'A14', 'A15'],
    analogGpio: { A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12 },
    analogShared: true,
    pwm: CAM_GPIO,
    labels: printed({ 12: 'IO12', 13: 'IO13', 15: 'IO15', 14: 'IO14', 2: 'IO2', 4: 'IO4' }),
    serial: [{ rx: 3, tx: 1 }],
    builtinLed: 4,
  },
  languages: ['arduino', 'micropython'],
  defaultExtensions: ['core', 'io', ...COMPONENT_PACKS],
  upload: { speed: 460800 },
  notes: [
    'Plug it onto the ESP32-CAM-MB board, then plug that into the computer. Hold IO0 (the MB board’s left button) while pressing RST to upload.',
    'GPIO4 is the bright white flash LED. GPIO2 and GPIO12–15 are shared with the microSD slot. Analog pins are on ADC2, which stops while Wi-Fi is on.',
    'Give it a 5 V supply that can deliver 500 mA: the camera and Wi-Fi need it.',
  ],
};

export const BOARDS: readonly BoardDefinition[] = [TARIRO, MALKON_ONE, MALKON_ESP32S3, ARDUINO_UNO, ARDUINO_NANO, ARDUINO_MEGA, ESP32_S3_DEVKITC, ESP32_DEVKIT_V1, ESP8266_NODEMCU, ESP32_S3_SUPERMINI, XIAO_ESP32C3, ESP32_CAM, RASPBERRY_PI_PICO];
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

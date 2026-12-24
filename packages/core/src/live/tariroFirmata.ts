/**
 * The Tariro live firmware: the Firmata library's StandardFirmata with one more message, so live
 * mode and the Stage can read sensors that need exact timing on the board itself (StandardFirmata
 * can only report pin levels, too slowly to time an echo or count an encoder's pulses).
 *
 * The message is a Firmata sysex in the user-defined range:
 *   PC → board  F0 0D 01 trig echo F7   ultrasonic: pulse TRIG, time ECHO
 *               F0 0D 02 pin F7         wheel encoder on an interrupt pin: its count
 *   board → PC  F0 0D kind pin v0 v1 v2 v3 F7
 *     kind 1: the distance in mm (0 = no echo); kind 2: pulses counted since the pin was first
 *     asked about; kind 0x7F: that pin cannot do it (not an interrupt pin, or no encoder slot left).
 *     v0…v3 are the value in 7-bit pieces, lowest first.
 *
 * Everything else is StandardFirmata as published, so any Firmata client still works with it.
 */
export const TARIRO_SENSOR = 0x0d;
export const TARIRO_FIRMATA_NAME = 'TariroFirmata';
export const SENSOR_KIND = { ultrasonic: 1, encoder: 2, unsupported: 0x7f } as const;

const SENSOR_CODE = `
// ───────── Tariro Studio: sensor readings for live mode and the Stage ─────────
#define TARIRO_SENSOR 0x0D
volatile unsigned long tariroEncCount[2] = {0, 0};
byte tariroEncPin[2] = {255, 255};
void tariroEnc0() { tariroEncCount[0]++; }
void tariroEnc1() { tariroEncCount[1]++; }

void tariroReply(byte kind, byte pin, unsigned long v) {
  Firmata.write(START_SYSEX);
  Firmata.write(TARIRO_SENSOR);
  Firmata.write(kind);
  Firmata.write(pin);
  for (byte i = 0; i < 4; i++) {
    Firmata.write((byte)(v & 0x7F));
    v >>= 7;
  }
  Firmata.write(END_SYSEX);
}

void tariroSensor(byte argc, byte *argv) {
  if (argc >= 3 && argv[0] == 1) {
    // HC-SR04: a 10 µs pulse on TRIG, then ECHO stays HIGH 58 µs per cm (no echo within 30 ms: nothing in range).
    byte trig = argv[1], echo = argv[2];
    pinMode(trig, OUTPUT);
    pinMode(echo, INPUT);
    digitalWrite(trig, LOW);
    delayMicroseconds(2);
    digitalWrite(trig, HIGH);
    delayMicroseconds(10);
    digitalWrite(trig, LOW);
    unsigned long us = pulseIn(echo, HIGH, 30000UL);
    tariroReply(1, trig, us * 10UL / 58UL);
  } else if (argc >= 2 && argv[0] == 2) {
    // A wheel encoder's pulses (rising edges, as the uploaded program counts a single channel),
    // counted by an interrupt so none are missed while Firmata works.
    byte pin = argv[1];
    for (byte i = 0; i < 2; i++)
      if (tariroEncPin[i] == pin) {
        noInterrupts();
        unsigned long n = tariroEncCount[i];
        interrupts();
        tariroReply(2, pin, n);
        return;
      }
    int irq = digitalPinToInterrupt(pin);
    byte slot = tariroEncPin[0] == 255 ? 0 : tariroEncPin[1] == 255 ? 1 : 2;
    if (irq == NOT_AN_INTERRUPT || slot > 1) {
      tariroReply(0x7F, pin, 0);
      return;
    }
    tariroEncPin[slot] = pin;
    pinMode(pin, INPUT_PULLUP);
    attachInterrupt(irq, slot == 0 ? tariroEnc0 : tariroEnc1, RISING);
    tariroReply(2, pin, 0);
  }
}
`;

/** StandardFirmata's source → the Tariro live firmware's. Throws if the source is not the StandardFirmata it expects. */
export function tariroFirmata(standardFirmata: string): string {
  const sysex = /void sysexCallback\(byte command, byte argc, byte \*argv\)\s*\{[^]*?switch \(command\) \{/;
  const version = 'Firmata.setFirmwareVersion(FIRMATA_FIRMWARE_MAJOR_VERSION, FIRMATA_FIRMWARE_MINOR_VERSION);';
  const m = sysex.exec(standardFirmata);
  if (!m || !standardFirmata.includes(version)) throw new Error('This is not the StandardFirmata sketch the Tariro live firmware is made from.');
  const at = m.index;
  const withCase = `${standardFirmata.slice(0, at)}${SENSOR_CODE}\n${m[0]}\n    case TARIRO_SENSOR:\n      tariroSensor(argc, argv);\n      break;${standardFirmata.slice(at + m[0].length)}`;
  return withCase.replace(version, `Firmata.setFirmwareNameAndVersion("${TARIRO_FIRMATA_NAME}.ino", FIRMATA_FIRMWARE_MAJOR_VERSION, FIRMATA_FIRMWARE_MINOR_VERSION);`);
}

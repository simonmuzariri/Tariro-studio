/*
 * Tariro runner: runs Tariro VM programs on ATmega328P boards (Tariro / Malkon SMRS, Malkon One,
 * Uno, Nano), so a phone can put a block program on the board without a compiler.
 *
 * Flashed once (from Tariro Studio on a computer, or from the phone over USB). It keeps the program
 * in EEPROM, runs it at power-on, and takes a new one over Serial at 9600 baud: the USB cable, or a
 * Bluetooth module (HC-05, HM-10) on RX and TX. The bytecode and the frames are described in
 * packages/core/src/vm/format.ts; the opcode numbers here must match it.
 *
 * Part of Tariro Studio (Omorfo Tech Labs).
 */
#include <EEPROM.h>
#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

#define VM_FORMAT 3 /* 2: the learner's own blocks (CALL, RET, SWAP); 3: the PCA9685 servo driver */
#define VM_BASE_FORMAT 2
#define HEADER 10
#define MAX_VARS 32
#define STACK 32
#define MAX_SERVOS 12
#define CHUNK 32
#define CALL_DEPTH 16

enum {
  OP_END = 0x00, OP_PUSH = 0x01, OP_PUSH_I8 = 0x02, OP_LOAD = 0x03, OP_STORE = 0x04, OP_POP = 0x05, OP_JMP = 0x06, OP_JZ = 0x07, OP_CALL = 0x08, OP_RET = 0x09, OP_SWAP = 0x0A,
  OP_ADD = 0x10, OP_SUB, OP_MUL, OP_DIV, OP_MOD, OP_POW, OP_NEG, OP_ABS, OP_SQRT, OP_ROUND, OP_CEIL, OP_FLOOR, OP_MIN, OP_MAX, OP_RANDOM, OP_MAP,
  OP_EQ = 0x20, OP_NE, OP_LT, OP_LE, OP_GT, OP_GE, OP_AND, OP_OR, OP_NOT, OP_TRUNC,
  OP_WAIT_MS = 0x30, OP_MILLIS = 0x31,
  OP_DWRITE = 0x40, OP_DREAD, OP_AREAD, OP_PWM, OP_SERVO, OP_TONE, OP_NOTONE, OP_SONAR,
  OP_PRINT = 0x50, OP_PRINT_STR, OP_PRINT_NL,
  OP_LCD_INIT = 0x58, OP_LCD_CLEAR, OP_LCD_CURSOR, OP_LCD_PRINT, OP_LCD_STR,
  OP_PCA_INIT = 0x60, OP_PCA_SERVO = 0x61
};
enum { CMD_INFO = 0x49, CMD_WRITE = 0x57, CMD_RUN = 0x52, CMD_STOP = 0x53 };

static float vars[MAX_VARS];
static float stack[STACK];
static uint8_t sp;
/** Where each call to one of the learner's own blocks goes back to. */
static uint16_t returns[CALL_DEPTH];
static uint8_t rsp;
static uint16_t pc, codeLen, textLen;
static bool running;
static unsigned long waitUntil;
static bool waiting;
/** Pins the program made outputs, to switch off on STOP (bit per digital pin 0–19). */
static uint32_t outputs;

static Servo servos[MAX_SERVOS];
static uint8_t servoPin[MAX_SERVOS];
static LiquidCrystal_I2C lcd27(0x27, 16, 2), lcd3F(0x3F, 16, 2);
static LiquidCrystal_I2C *lcd;

// ───────── PCA9685 16-channel servo drivers at 0x40-0x7F, 50 Hz (the same bytes as the uploaded C++) ─────────
static uint8_t pcaReady[8]; // one bit per address 0x40-0x7F
static void pcaWrite(uint8_t address, uint8_t reg, const uint8_t *data, uint8_t n) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  for (uint8_t i = 0; i < n; i++) Wire.write(data[i]);
  Wire.endTransmission();
}
static void pcaBegin(uint8_t address) {
  uint8_t i = (address - 0x40) & 63;
  if (pcaReady[i >> 3] & (1 << (i & 7))) return;
  pcaReady[i >> 3] |= 1 << (i & 7);
  Wire.begin();
  const uint8_t sleep = 0x10, prescale = 121, awake = 0x20; // SLEEP; 25 MHz / (4096 x 50 Hz) - 1; auto-increment
  pcaWrite(address, 0x00, &sleep, 1);
  pcaWrite(address, 0xFE, &prescale, 1);
  pcaWrite(address, 0x00, &awake, 1);
  delay(1);
}
static void pcaServo(uint8_t address, uint8_t channel, float angle) {
  pcaBegin(address);
  float us = 544 + constrain(angle, 0, 180) / 180.0 * 1856;
  uint16_t off = (uint16_t)(us * 4096.0 * 50.0288 / 1000000.0 + 0.5);
  const uint8_t data[4] = {0, 0, (uint8_t)(off & 0xFF), (uint8_t)(off >> 8)};
  pcaWrite(address, 0x06 + 4 * (channel & 15), data, 4);
}

// ───────────────────────── program storage ─────────────────────────

static uint16_t crc16Update(uint16_t crc, uint8_t b) {
  crc ^= (uint16_t)b << 8;
  for (uint8_t i = 0; i < 8; i++) crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1;
  return crc;
}

/** The stored program is whole: "TV", this format, sizes that fit, and its checksum. */
static bool programValid() {
  if (EEPROM.read(0) != 'T' || EEPROM.read(1) != 'V' || EEPROM.read(2) < VM_BASE_FORMAT || EEPROM.read(2) > VM_FORMAT) return false;
  uint16_t c = EEPROM.read(4) | (EEPROM.read(5) << 8);
  uint16_t t = EEPROM.read(6) | (EEPROM.read(7) << 8);
  if ((uint32_t)HEADER + c + t > EEPROM.length() || EEPROM.read(3) > MAX_VARS) return false;
  uint16_t crc = 0xFFFF;
  for (uint16_t i = HEADER; i < HEADER + c + t; i++) crc = crc16Update(crc, EEPROM.read(i));
  if (crc != (EEPROM.read(8) | (EEPROM.read(9) << 8))) return false;
  codeLen = c;
  textLen = t;
  return true;
}

static inline uint8_t code(uint16_t at) { return at < codeLen ? EEPROM.read(HEADER + at) : OP_END; }

// ───────────────────────── outputs ─────────────────────────

static void allOff() {
  for (uint8_t i = 0; i < MAX_SERVOS; i++)
    if (servoPin[i] != 0xFF) {
      servos[i].detach();
      servoPin[i] = 0xFF;
    }
  for (uint8_t p = 2; p < 20; p++)
    if (outputs & ((uint32_t)1 << p)) {
      noTone(p);
      digitalWrite(p, LOW);
    }
  outputs = 0;
}

/** Pins 0 and 1 are the serial port the programs arrive on: the runner never drives them. */
static bool usable(uint8_t pin) { return pin >= 2 && pin < 20; }

static void output(uint8_t pin) {
  pinMode(pin, OUTPUT);
  outputs |= (uint32_t)1 << pin;
}

static void startProgram() {
  allOff();
  sp = 0;
  rsp = 0;
  pc = 0;
  waiting = false;
  lcd = 0;
  for (uint8_t i = 0; i < MAX_VARS; i++) vars[i] = 0;
  running = programValid();
}

static void stopProgram() {
  running = false;
  waiting = false;
  allOff();
}

// ───────────────────────── numbers as the C++ prints them ─────────────────────────

static void printNumber(Print &out, float v) {
  if (v == (float)(long)v && fabs(v) < 2000000000.0) out.print((long)v);
  else out.print(v);
}

static void printText(Print &out, uint16_t at) {
  for (uint16_t i = HEADER + codeLen + at; i < HEADER + codeLen + textLen; i++) {
    uint8_t c = EEPROM.read(i);
    if (!c) break;
    out.write(c);
  }
}

// ───────────────────────── the frames from the phone ─────────────────────────

static uint8_t rxState, rxCmd;
static uint16_t rxLen, rxGot, rxCrc;
static uint8_t rxBuf[CHUNK + 2];

static void reply(const __FlashStringHelper *s) {
  Serial.print(F("@TV "));
  Serial.println(s);
}

static void handleFrame() {
  if (rxCmd == CMD_INFO) {
    Serial.print(F("@TV OK tariro-runner 2 format "));
    Serial.print(VM_FORMAT);
    Serial.print(F(" bytes "));
    Serial.print(EEPROM.length());
    Serial.print(F(" program "));
    Serial.println(programValid() ? (running ? F("running") : F("stopped")) : F("none"));
  } else if (rxCmd == CMD_STOP) {
    stopProgram();
    reply(F("OK stopped"));
  } else if (rxCmd == CMD_WRITE) {
    if (rxLen < 3) return reply(F("ERR empty chunk"));
    stopProgram();
    uint16_t at = rxBuf[0] | (rxBuf[1] << 8);
    if (at + rxLen - 2 > EEPROM.length()) return reply(F("ERR too big"));
    for (uint16_t i = 2; i < rxLen; i++) EEPROM.update(at + i - 2, rxBuf[i]);
    reply(F("OK written"));
  } else if (rxCmd == CMD_RUN) {
    startProgram();
    if (running) reply(F("OK running"));
    else reply(F("ERR the stored program is damaged; send it again"));
  } else reply(F("ERR unknown command"));
}

/** Read whatever has arrived; a whole frame with a good checksum is handled at once. */
static void pollSerial() {
  while (Serial.available()) {
    uint8_t b = Serial.read();
    switch (rxState) {
      case 0:
        if (b == 0xA5) rxState = 1;
        break;
      case 1:
        rxCmd = b;
        rxCrc = crc16Update(0xFFFF, b);
        rxState = 2;
        break;
      case 2:
        rxLen = b;
        rxCrc = crc16Update(rxCrc, b);
        rxState = 3;
        break;
      case 3:
        rxLen |= (uint16_t)b << 8;
        rxCrc = crc16Update(rxCrc, b);
        rxGot = 0;
        rxState = rxLen > sizeof(rxBuf) ? 0 : rxLen ? 4 : 5;
        break;
      case 4:
        rxBuf[rxGot++] = b;
        rxCrc = crc16Update(rxCrc, b);
        if (rxGot >= rxLen) rxState = 5;
        break;
      case 5:
        rxGot = b;
        rxState = 6;
        break;
      case 6:
        rxState = 0;
        if ((rxGot | ((uint16_t)b << 8)) == rxCrc) handleFrame();
        else reply(F("ERR checksum"));
        break;
    }
  }
}

// ───────────────────────── the machine ─────────────────────────

static inline void push(float v) {
  if (sp < STACK) stack[sp++] = v;
}
static inline float pop() { return sp ? stack[--sp] : 0; }
static inline uint16_t nextU16() {
  uint16_t v = code(pc) | (code(pc + 1) << 8);
  pc += 2;
  return v;
}

static Servo *servoOn(uint8_t pin) {
  for (uint8_t i = 0; i < MAX_SERVOS; i++)
    if (servoPin[i] == pin) return &servos[i];
  for (uint8_t i = 0; i < MAX_SERVOS; i++)
    if (servoPin[i] == 0xFF) {
      servoPin[i] = pin;
      servos[i].attach(pin);
      return &servos[i];
    }
  return 0;
}

/** One instruction. */
static void step() {
  uint8_t op = code(pc++);
  float a, b;
  uint8_t p, q;
  switch (op) {
    case OP_END: running = false; return;
    case OP_PUSH: {
      uint8_t raw[4] = { code(pc), code(pc + 1), code(pc + 2), code(pc + 3) };
      pc += 4;
      float v;
      memcpy(&v, raw, 4);
      push(v);
      return;
    }
    case OP_PUSH_I8: push((int8_t)code(pc++)); return;
    case OP_LOAD: p = code(pc++); push(p < MAX_VARS ? vars[p] : 0); return;
    case OP_STORE: p = code(pc++); a = pop(); if (p < MAX_VARS) vars[p] = a; return;
    case OP_POP: pop(); return;
    case OP_JMP: pc = nextU16(); return;
    case OP_JZ: { uint16_t to = nextU16(); if (pop() == 0) pc = to; return; }
    case OP_CALL: {
      uint16_t to = nextU16();
      if (rsp >= CALL_DEPTH) { running = false; reply(F("ERR your blocks call each other too deeply")); return; }
      returns[rsp++] = pc;
      pc = to;
      return;
    }
    case OP_RET: if (rsp) pc = returns[--rsp]; else running = false; return;
    case OP_SWAP: { float t = pop(), u = pop(); push(t); push(u); return; }
    case OP_NEG: push(-pop()); return;
    case OP_ABS: push(fabs(pop())); return;
    case OP_SQRT: push(sqrt(pop())); return;
    case OP_ROUND: push(round(pop())); return;
    case OP_CEIL: push(ceil(pop())); return;
    case OP_FLOOR: push(floor(pop())); return;
    case OP_TRUNC: push(trunc(pop())); return;
    case OP_NOT: push(pop() == 0 ? 1 : 0); return;
    case OP_MAP: {
      float toHigh = pop(), toLow = pop(), fromHigh = pop(), fromLow = pop(), x = pop();
      push(fromHigh == fromLow ? toLow : (x - fromLow) * (toHigh - toLow) / (fromHigh - fromLow) + toLow);
      return;
    }
    case OP_WAIT_MS:
      a = pop();
      waitUntil = millis() + (unsigned long)(a > 0 ? a : 0);
      waiting = true;
      return;
    case OP_MILLIS: push(millis()); return;
    case OP_DWRITE: p = code(pc++); a = pop(); if (usable(p)) { output(p); digitalWrite(p, a != 0 ? HIGH : LOW); } return;
    case OP_DREAD: p = code(pc++); q = code(pc++); if (usable(p)) { pinMode(p, q ? INPUT_PULLUP : INPUT); outputs &= ~((uint32_t)1 << p); push(digitalRead(p) == HIGH); } else push(0); return;
    case OP_AREAD: p = code(pc++); push(p < 8 ? analogRead(A0 + p) : 0); return;
    case OP_PWM: p = code(pc++); a = pop(); if (usable(p)) { output(p); analogWrite(p, constrain((int)a, 0, 255)); } return;
    case OP_SERVO: {
      p = code(pc++);
      a = constrain(pop(), 0, 180);
      Servo *s = usable(p) ? servoOn(p) : 0;
      if (s) s->write((int)a);
      return;
    }
    case OP_TONE: {
      p = code(pc++);
      b = pop();
      a = pop();
      if (usable(p) && a > 0) { output(p); if (b > 0) tone(p, (unsigned int)a, (unsigned long)b); else tone(p, (unsigned int)a); }
      return;
    }
    case OP_NOTONE: p = code(pc++); if (usable(p)) noTone(p); return;
    case OP_SONAR: {
      p = code(pc++);
      q = code(pc++);
      if (!usable(p) || !usable(q)) { push(0); return; }
      output(p);
      pinMode(q, INPUT);
      digitalWrite(p, LOW);
      delayMicroseconds(2);
      digitalWrite(p, HIGH);
      delayMicroseconds(10);
      digitalWrite(p, LOW);
      unsigned long us = pulseIn(q, HIGH, 30000UL);
      push(us * 0.0343 / 2.0);
      return;
    }
    case OP_PRINT: printNumber(Serial, pop()); return;
    case OP_PRINT_STR: printText(Serial, nextU16()); return;
    case OP_PRINT_NL: Serial.println(); return;
    case OP_LCD_INIT:
      lcd = code(pc++) == 0x3F ? &lcd3F : &lcd27;
      lcd->init();
      lcd->backlight();
      return;
    case OP_LCD_CLEAR: if (lcd) lcd->clear(); return;
    case OP_PCA_INIT: pcaBegin(code(pc++)); return;
    case OP_PCA_SERVO: { uint8_t address = code(pc++); p = code(pc++); a = pop(); pcaServo(address, p, a); return; }
    case OP_LCD_CURSOR: p = code(pc++); a = pop(); if (lcd) lcd->setCursor(constrain((int)a - 1, 0, 15), p ? 1 : 0); return;
    case OP_LCD_PRINT: a = pop(); if (lcd) printNumber(*lcd, a); return;
    case OP_LCD_STR: { uint16_t at = nextU16(); if (lcd) printText(*lcd, at); return; }
  }
  // Two numbers in, one out.
  b = pop();
  a = pop();
  switch (op) {
    case OP_ADD: push(a + b); return;
    case OP_SUB: push(a - b); return;
    case OP_MUL: push(a * b); return;
    case OP_DIV: push(b == 0 ? 0 : a / b); return;
    case OP_MOD: push(b == 0 ? 0 : fmod(a, b)); return;
    case OP_POW: push(pow(a, b)); return;
    case OP_MIN: push(a < b ? a : b); return;
    case OP_MAX: push(a > b ? a : b); return;
    case OP_RANDOM: push(random((long)min(a, b), (long)max(a, b) + 1)); return;
    case OP_EQ: push(a == b); return;
    case OP_NE: push(a != b); return;
    case OP_LT: push(a < b); return;
    case OP_LE: push(a <= b); return;
    case OP_GT: push(a > b); return;
    case OP_GE: push(a >= b); return;
    case OP_AND: push(a != 0 && b != 0); return;
    case OP_OR: push(a != 0 || b != 0); return;
  }
  // An instruction this runner does not know: stop rather than guess.
  running = false;
  reply(F("ERR unknown instruction; update the runner"));
}

void setup() {
  Serial.begin(9600);
  for (uint8_t i = 0; i < MAX_SERVOS; i++) servoPin[i] = 0xFF;
  randomSeed(analogRead(A7));
  startProgram();
  Serial.println(running ? F("@TV READY running") : F("@TV READY no program"));
}

void loop() {
  pollSerial();
  if (!running) return;
  if (waiting) {
    if ((long)(millis() - waitUntil) < 0) return;
    waiting = false;
  }
  // A few instructions between looks at the serial port.
  for (uint8_t i = 0; i < 16 && running && !waiting; i++) step();
}

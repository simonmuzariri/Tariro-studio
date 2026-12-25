/**
 * The parts people reach for most, each a library symbol with a footprint that suits it, so a part
 * placed from the picker can go straight onto the board. Shown when the part libraries are there;
 * the starter parts (catalogue.ts) work without them.
 */
import { PCB_CATALOGUE } from './catalogue.js';

export const PART_GROUPS = ['Basics', 'Lights and sound', 'Switches', 'Connectors', 'Transistors', 'Power', 'Chips', 'Microcontrollers', 'Sensors', 'Displays'] as const;
export type PartGroup = (typeof PART_GROUPS)[number];

export interface PickerPart {
  id: string;
  name: string;
  group: PartGroup;
  /** What it does, in a few plain words. */
  note: string;
  /** Other words people search with. */
  words: string;
  value: string;
  footprint: string;
  /** A starter part (its id in the catalogue), or a library symbol "Library:Name". */
  starter?: string;
  symbol?: string;
}

/** The starter parts, in the picker's groups and plain words. */
const STARTERS: Record<string, [PartGroup, string, string, string]> = {
  resistor: ['Basics', 'Resistor', 'Limits current', 'ohm r resistance'],
  capacitor: ['Basics', 'Capacitor', 'Smooths and filters', 'c cap ceramic disc 100nf decoupling'],
  'capacitor-polarised': ['Basics', 'Electrolytic capacitor', 'Stores more charge, has a plus side', 'cap polarised polarized electrolytic uf'],
  diode: ['Basics', 'Diode', 'Lets current one way', 'rectifier 1n4007 1n4001'],
  led: ['Lights and sound', 'LED', 'Lights up', 'light lamp diode red green blue'],
  buzzer: ['Lights and sound', 'Buzzer', 'Beeps', 'sound speaker beeper piezo alarm'],
  button: ['Switches', 'Push button', 'On while pressed', 'switch tactile key press'],
  'header-2': ['Connectors', 'Pin header, 2 pins', 'Plug wires on', 'connector pins male jumper'],
  'header-3': ['Connectors', 'Pin header, 3 pins', 'Servo or sensor plug', 'connector pins male servo'],
  'header-4': ['Connectors', 'Pin header, 4 pins', 'I²C or module plug', 'connector pins male i2c'],
  'screw-terminal-2': ['Connectors', 'Screw terminal, 2 ways', 'Clamps bare wire', 'connector block power input'],
  npn: ['Transistors', 'NPN transistor', 'Switches small loads', '2n3904 bjt bipolar'],
  nmos: ['Transistors', 'MOSFET, N-channel', 'Switches from a logic pin', '2n7000 fet'],
  'ams1117-3v3': ['Power', '3.3 V regulator', 'Makes 3.3 V from 5 V', 'ams1117 ldo voltage supply'],
  'esp32-devkitc': ['Microcontrollers', 'ESP32 DevKit board', 'Wi-Fi and Bluetooth board', 'devkitc microcontroller wifi module espressif'],
  ds18b20: ['Sensors', 'Temperature sensor DS18B20', 'Reads temperature on one wire', 'thermometer heat dallas 1-wire'],
  'i2c-sensor-module': ['Sensors', 'BME280 weather sensor', 'Temperature, humidity, pressure', 'bmp280 i2c humidity module'],
  'oled-ssd1306': ['Displays', 'OLED display', '128 × 64 dots, I²C', 'screen ssd1306 oled'],
};

const lib = (group: PartGroup, id: string, name: string, note: string, symbol: string, footprint: string, words = '', value = symbol.slice(symbol.indexOf(':') + 1)): PickerPart => ({ id, name, group, note, words, value, footprint, symbol });

const TO92 = 'Package_TO_SOT_THT:TO-92_Inline';
const TO220 = 'Package_TO_SOT_THT:TO-220-3_Vertical';
const dip = (n: number) => `Package_DIP:DIP-${n}_W7.62mm`;
const header = (rows: number, n: number) => `Connector_PinHeader_2.54mm:PinHeader_${rows}x${String(n).padStart(2, '0')}_P2.54mm_Vertical`;

export const LIBRARY_PARTS: PickerPart[] = [
  lib('Basics', 'potentiometer', 'Potentiometer', 'A knob that sets a value', 'Device:R_Potentiometer', 'Potentiometer_THT:Potentiometer_Alps_RK09K_Single_Vertical', 'pot knob variable resistor volume', '10k'),
  lib('Basics', 'trimmer', 'Trimmer', 'Set once with a screwdriver', 'Device:R_Potentiometer_Trim', 'Potentiometer_THT:Potentiometer_Bourns_3296W_Vertical', 'trimpot preset pot 3296', '10k'),
  lib('Basics', 'crystal', 'Crystal', 'Keeps time for a chip', 'Device:Crystal', 'Crystal:Crystal_HC49-4H_Vertical', 'xtal clock oscillator 16mhz', '16MHz'),
  lib('Basics', 'inductor', 'Inductor', 'Smooths current', 'Device:L', 'Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1', 'coil choke', '10u'),
  lib('Basics', 'signal-diode', 'Signal diode', 'Small and fast', 'Diode:1N4148', 'Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal', '1n4148 glass'),
  lib('Basics', 'schottky', 'Schottky diode', 'Wastes less voltage', 'Diode:1N5819', 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal', '1n5819 flyback'),
  lib('Basics', 'fuse', 'Fuse', 'Breaks when too much flows', 'Device:Fuse', 'Fuse:Fuseholder_Cylinder-5x20mm_Schurter_0031_8201_Horizontal_Open', 'protection holder', '1A'),
  lib('Lights and sound', 'rgb-led', 'RGB LED', 'Any colour, four legs', 'Device:LED_RKBG', 'LED_THT:LED_D5.0mm-4_RGB', 'light colour common cathode', 'RGB LED'),
  lib('Lights and sound', 'ws2812b', 'Smart LED', 'WS2812B, any colour on one wire', 'LED:WS2812B', 'LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', 'neopixel addressable rgb'),
  lib('Switches', 'slide-switch', 'Slide switch', 'Stays where you leave it', 'Switch:SW_SPDT', 'Button_Switch_THT:SW_Slide-03_Wuerth-WS-SLTV_10x2.5x6.4_P2.54mm', 'on off spdt power'),
  lib('Switches', 'dip-switch', 'DIP switch, 4 ways', 'Four tiny on/off settings', 'Switch:SW_DIP_x04', 'Button_Switch_THT:SW_DIP_SPSTx04_Slide_9.78x12.34mm_W7.62mm_P2.54mm', 'settings address'),
  lib('Switches', 'relay', 'Relay, 5 V', 'Switches mains or motors', 'Relay:SANYOU_SRD_Form_C', 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C', 'songle srd coil', 'SRD-05VDC'),
  lib('Connectors', 'header-6', 'Pin header, 6 pins', 'Plug wires on', 'Connector_Generic:Conn_01x06', header(1, 6), 'connector pins male', 'Conn_01x06'),
  lib('Connectors', 'header-8', 'Pin header, 8 pins', 'Plug wires on', 'Connector_Generic:Conn_01x08', header(1, 8), 'connector pins male', 'Conn_01x08'),
  lib('Connectors', 'header-2x5', 'Pin header, 2 × 5', 'Two rows of five', 'Connector_Generic:Conn_02x05_Odd_Even', header(2, 5), 'connector pins male isp double', 'Conn_02x05'),
  lib('Connectors', 'screw-terminal-3', 'Screw terminal, 3 ways', 'Clamps bare wire', 'Connector:Screw_Terminal_01x03', 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-3-5.08_1x03_P5.08mm_Horizontal', 'connector block', 'Screw_Terminal_01x03'),
  lib('Connectors', 'barrel-jack', 'DC power jack', 'For a wall adapter', 'Connector:Barrel_Jack', 'Connector_BarrelJack:BarrelJack_Horizontal', 'barrel supply 12v 9v adapter input', 'DC jack'),
  lib('Connectors', 'usb-c', 'USB-C socket', 'Power and data', 'Connector:USB_C_Receptacle_USB2.0_16P', 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 'type-c usb', 'USB-C'),
  lib('Transistors', 'pnp', 'PNP transistor', 'Switches the plus side', 'Transistor_BJT:2N3906', TO92, 'bjt bipolar'),
  lib('Transistors', 'bc547', 'BC547 transistor', 'Small NPN', 'Transistor_BJT:BC547', TO92, 'bjt npn'),
  lib('Transistors', 'power-mosfet', 'Power MOSFET', 'Drives motors and lamps', 'Transistor_FET:IRLZ44N', TO220, 'irlz44n fet n-channel motor'),
  lib('Transistors', 'tip120', 'TIP120 Darlington', 'High-gain power switch', 'Transistor_BJT:TIP120', TO220, 'bjt npn motor'),
  lib('Power', 'l7805', '5 V regulator', 'Makes 5 V from 7 to 25 V', 'Regulator_Linear:L7805', TO220, '7805 voltage supply linear'),
  lib('Power', 'l7812', '12 V regulator', 'Makes 12 V from 15 V or more', 'Regulator_Linear:L7812', TO220, '7812 voltage supply linear'),
  lib('Power', 'lm317', 'Adjustable regulator', 'LM317, set by two resistors', 'Regulator_Linear:LM317_TO-220', TO220, 'variable voltage supply', 'LM317'),
  lib('Chips', 'ne555', '555 timer', 'Blinks, times and beeps', 'Timer:NE555P', dip(8), 'ne555 oscillator astable'),
  lib('Chips', 'lm358', 'Op-amp LM358', 'Amplifies small signals', 'Amplifier_Operational:LM358', dip(8), 'opamp amplifier dual comparator'),
  lib('Chips', '74hc595', 'Shift register 74HC595', 'Eight outputs from three pins', '74xx:74HC595', dip(16), 'expander serial'),
  lib('Chips', '74hc00', 'NAND gates 74HC00', 'Four logic gates', '74xx:74HC00', dip(14), 'logic gate digital'),
  lib('Chips', 'l293d', 'Motor driver L293D', 'Runs two motors both ways', 'Driver_Motor:L293D', dip(16), 'h-bridge dc'),
  lib('Chips', 'uln2003', 'Driver ULN2003', 'Seven strong outputs', 'Transistor_Array:ULN2003A', dip(16), 'stepper relay darlington array'),
  lib('Chips', 'pc817', 'Optocoupler PC817', 'Passes a signal by light', 'Isolator:PC817', dip(4), 'isolator opto'),
  lib('Microcontrollers', 'atmega328p', 'ATmega328P', 'The Arduino Uno chip', 'MCU_Microchip_ATmega:ATmega328P-P', dip(28), 'arduino uno avr microcontroller', 'ATmega328P'),
  lib('Microcontrollers', 'attiny85', 'ATtiny85', 'A tiny eight-pin computer', 'MCU_Microchip_ATtiny:ATtiny85-20P', dip(8), 'avr microcontroller arduino', 'ATtiny85'),
  lib('Microcontrollers', 'esp32-wroom', 'ESP32-WROOM-32', 'The bare Wi-Fi module', 'RF_Module:ESP32-WROOM-32', 'RF_Module:ESP32-WROOM-32', 'wifi bluetooth espressif smd'),
  lib('Microcontrollers', 'arduino-nano', 'Arduino Nano', 'Plug-in board', 'MCU_Module:Arduino_Nano_v3.x', 'Module:Arduino_Nano', 'avr microcontroller', 'Arduino Nano'),
  lib('Sensors', 'ldr', 'Light sensor', 'Resistance falls in the light', 'Device:R_Photo', 'OptoDevice:R_LDR_7x6mm_P5.1mm_Vertical', 'ldr photoresistor photocell', 'LDR'),
  lib('Sensors', 'thermistor', 'Thermistor', 'Resistance falls with heat', 'Device:Thermistor_NTC', 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm', 'ntc temperature', '10k NTC'),
  lib('Sensors', 'lm35', 'Temperature sensor LM35', '10 mV for each degree', 'Sensor_Temperature:LM35-LP', TO92, 'thermometer heat analog', 'LM35'),
  lib('Sensors', 'dht11', 'DHT11', 'Temperature and humidity', 'Sensor:DHT11', 'Sensor:Aosong_DHT11_5.5x12.0_P2.54mm', 'humidity weather'),
  lib('Displays', 'seven-segment', 'Seven-segment digit', 'Shows one number', 'Display_Character:SA15-11EWA', 'Display_7Segment:SA15-11xxx', '7 segment led number', 'SA15-11EWA'),
];

export const STARTER_PARTS: PickerPart[] = PCB_CATALOGUE.flatMap((p) => {
  const s = STARTERS[p.id];
  if (!s || p.mechanical) return [];
  return [{ id: p.id, name: s[1], group: s[0], note: s[2], words: `${s[3]} ${p.name}`, value: p.value, footprint: p.footprint ?? `tariro:${p.value}`, starter: p.id }];
});

/** Every part the picker shows first, group by group (the library ones only where the libraries are). */
export function pickerParts(withLibraries: boolean): PickerPart[] {
  const all = withLibraries ? [...STARTER_PARTS, ...LIBRARY_PARTS] : STARTER_PARTS;
  return PART_GROUPS.flatMap((g) => all.filter((p) => p.group === g));
}

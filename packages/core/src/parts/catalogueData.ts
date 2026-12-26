/**
 * The workbench's part catalogue: parts made with the tariro-workbench-parts skill, each a model in
 * workbench-parts/catalogue/ with a picture in its thumbs/ folder. Made by scripts/workbench-catalogue.mjs
 * from the models (sizes in millimetres, pins from their `pin_*` anchors): do not edit by hand.
 */
import type { PartBehaviour, PartPin } from './customPart.js';

export interface CatalogueEntry {
  /** The model's file name in workbench-parts/catalogue/. */
  file: string;
  key: string;
  name: string;
  group: string;
  keywords: string[];
  description: string;
  /** Width, height and depth (mm). */
  size: [number, number, number];
  pins: PartPin[];
  behaviour: PartBehaviour;
  /**
   * Pins that push into a breadboard (a header row or a part's leads): their ids, the way their tips
   * point in the model (glTF axes), and how far they go into the holes (mm). Missing: wired from the table.
   */
  legs?: { pins: string[]; dir: [number, number, number]; depth: number };
  /** Kept for projects and examples that use it, but not in the parts list (the same part is built in). */
  hidden?: boolean;
}

export const CATALOGUE_GROUPS: string[] = ["Motion","Power & tools","Basics","Sensors","Boards","Displays","Switching"];

export const CATALOGUE: CatalogueEntry[] = [
 {
  "file": "a4988-stepstick.glb",
  "key": "a4988",
  "name": "A4988 stepper driver",
  "group": "Motion",
  "keywords": [
   "stepper",
   "driver",
   "a4988",
   "stepstick"
  ],
  "description": "A4988 StepStick driver for a NEMA 17",
  "size": [
   20.3,
   16.3,
   15.2
  ],
  "pins": [
   {
    "id": "VMOT",
    "name": "VMOT",
    "role": "power",
    "position": [
     -8.9,
     0,
     -6.3
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     -6.3,
     0,
     -6.3
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     -3.8,
     0,
     -6.3
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -1.3,
     0,
     -6.3
    ]
   },
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     1.3,
     0,
     -6.3
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     3.8,
     0,
     -6.3
    ]
   },
   {
    "id": "VDD",
    "name": "VDD",
    "role": "power",
    "position": [
     6.4,
     0,
     -6.3
    ]
   },
   {
    "id": "GND2",
    "name": "GND",
    "role": "ground",
    "position": [
     8.9,
     0,
     -6.3
    ]
   },
   {
    "id": "EN",
    "name": "EN",
    "role": "signal",
    "position": [
     -8.9,
     0,
     6.4
    ]
   },
   {
    "id": "MS1",
    "name": "MS1",
    "role": "signal",
    "position": [
     -6.3,
     0,
     6.4
    ]
   },
   {
    "id": "MS2",
    "name": "MS2",
    "role": "signal",
    "position": [
     -3.8,
     0,
     6.4
    ]
   },
   {
    "id": "MS3",
    "name": "MS3",
    "role": "signal",
    "position": [
     -1.3,
     0,
     6.4
    ]
   },
   {
    "id": "RST",
    "name": "RST",
    "role": "signal",
    "position": [
     1.3,
     0,
     6.4
    ]
   },
   {
    "id": "SLP",
    "name": "SLP",
    "role": "signal",
    "position": [
     3.8,
     0,
     6.4
    ]
   },
   {
    "id": "STEP",
    "name": "STEP",
    "role": "signal",
    "position": [
     6.4,
     0,
     6.4
    ]
   },
   {
    "id": "DIR",
    "name": "DIR",
    "role": "signal",
    "position": [
     8.9,
     0,
     6.4
    ]
   }
  ],
  "behaviour": {
   "model": "step-dir",
   "step": "STEP",
   "dir": "DIR",
   "en": "EN",
   "vcc": "VDD",
   "gnd": "GND"
  },
  "legs": {
   "pins": [
    "VMOT",
    "GND",
    "2B",
    "2A",
    "1A",
    "1B",
    "VDD",
    "GND2",
    "EN",
    "MS1",
    "MS2",
    "MS3",
    "RST",
    "SLP",
    "STEP",
    "DIR"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "battery-holder-4aa.glb",
  "key": "battery-4aa",
  "name": "4 × AA battery holder",
  "group": "Power & tools",
  "keywords": [
   "battery",
   "aa",
   "holder",
   "power",
   "6v"
  ],
  "description": "Four AA cells in series: 6 V (4.8 V with rechargeables)",
  "size": [
   121.8,
   15,
   62
  ],
  "pins": [
   {
    "id": "BAT+",
    "name": "BAT+",
    "role": "signal",
    "position": [
     60.1,
     2,
     -24.2
    ]
   },
   {
    "id": "BAT-",
    "name": "BAT-",
    "role": "signal",
    "position": [
     60.1,
     2,
     24.2
    ]
   }
  ],
  "behaviour": {
   "model": "battery",
   "pos": "BAT+",
   "neg": "BAT-",
   "volts": 6
  }
 },
 {
  "file": "bench-psu-30v5a.glb",
  "key": "bench-psu",
  "name": "Bench power supply 30 V 5 A",
  "group": "Power & tools",
  "keywords": [
   "power",
   "supply",
   "psu",
   "bench"
  ],
  "description": "30 V / 5 A bench power supply: plug it in, switch it on, set the volts and the current limit with its knobs",
  "size": [
   113.6,
   168,
   263.5
  ],
  "pins": [
   {
    "id": "POS",
    "name": "+",
    "role": "power",
    "position": [
     -4,
     33,
     131.8
    ]
   },
   {
    "id": "NEG",
    "name": "-",
    "role": "ground",
    "position": [
     17,
     33,
     131.8
    ]
   },
   {
    "id": "GND",
    "name": "GND (chassis/earth)",
    "role": "ground",
    "position": [
     40,
     33,
     131.8
    ]
   }
  ],
  "behaviour": {
   "model": "bench-supply",
   "pos": "POS",
   "neg": "NEG",
   "gnd": "GND"
  }
 },
 {
  "file": "buzzer-module-ky012.glb",
  "key": "buzzer-module",
  "name": "Buzzer module",
  "group": "Basics",
  "keywords": [
   "buzzer",
   "beep",
   "sound",
   "alarm",
   "ky-012",
   "active"
  ],
  "description": "Active buzzer on a small board (KY-012): S, +, −. Beeps while S is HIGH",
  "size": [
   25.2,
   12.8,
   15.3
  ],
  "pins": [
   {
    "id": "S",
    "name": "S",
    "role": "signal",
    "position": [
     -12,
     4.5,
     2.7
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     -12,
     4.5,
     0.2
    ]
   },
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     -12,
     4.5,
     -2.4
    ]
   }
  ],
  "behaviour": {
   "model": "sound",
   "pos": "S",
   "neg": "GND"
  },
  "legs": {
   "pins": [
    "S",
    "VCC",
    "GND"
   ],
   "dir": [
    -1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "dht11-bare.glb",
  "key": "dht11",
  "name": "DHT11 temperature & humidity",
  "group": "Sensors",
  "keywords": [
   "temperature",
   "humidity",
   "dht",
   "weather"
  ],
  "description": "DHT11 temperature and humidity sensor (bare, 4 pins)",
  "size": [
   12,
   22.5,
   5.5
  ],
  "pins": [
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     -3.8,
     0,
     -1.2
    ]
   },
   {
    "id": "DATA",
    "name": "DATA",
    "role": "signal",
    "position": [
     -1.3,
     0,
     -1.2
    ]
   },
   {
    "id": "NC",
    "name": "NC",
    "role": "signal",
    "position": [
     1.3,
     0,
     -1.2
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     3.8,
     0,
     -1.2
    ]
   }
  ],
  "behaviour": {
   "model": "dht",
   "vcc": "VCC",
   "data": "DATA",
   "gnd": "GND"
  },
  "legs": {
   "pins": [
    "VCC",
    "DATA",
    "NC",
    "GND"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "dht11-module-ky015.glb",
  "key": "ky015",
  "name": "DHT11 module (KY-015)",
  "group": "Sensors",
  "keywords": [
   "temperature",
   "humidity",
   "dht",
   "weather",
   "module"
  ],
  "description": "DHT11 on a KY-015 board: S (data), VCC, GND",
  "size": [
   33.5,
   8.7,
   18.5
  ],
  "pins": [
   {
    "id": "DATA",
    "name": "S",
    "role": "signal",
    "position": [
     16.7,
     4.3,
     2.5
    ]
   },
   {
    "id": "VCC",
    "name": "middle",
    "role": "power",
    "position": [
     16.7,
     4.3,
     0
    ]
   },
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     16.7,
     4.3,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "dht",
   "vcc": "VCC",
   "data": "DATA",
   "gnd": "GND"
  },
  "legs": {
   "pins": [
    "DATA",
    "VCC",
    "GND"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "encoder-disc-20.glb",
  "key": "encoder-disc",
  "name": "Encoder disc (20 slots)",
  "group": "Motion",
  "keywords": [
   "encoder",
   "disc",
   "slots",
   "speed",
   "odometry"
  ],
  "description": "20-slot encoder disc for a slot speed sensor",
  "size": [
   25,
   25,
   3
  ],
  "pins": [],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "esp32-cam-mb.glb",
  "key": "esp32-cam-mb",
  "name": "ESP32-CAM-MB programmer",
  "group": "Boards",
  "keywords": [
   "esp32",
   "camera",
   "cam",
   "programmer",
   "usb"
  ],
  "description": "USB programmer the ESP32-CAM plugs into",
  "size": [
   40.8,
   11.3,
   27
  ],
  "pins": [],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "esp32-cam.glb",
  "key": "esp32-cam",
  "name": "ESP32-CAM",
  "group": "Boards",
  "keywords": [
   "esp32",
   "camera",
   "cam",
   "board"
  ],
  "description": "ESP32-CAM camera board",
  "size": [
   40.5,
   19.7,
   27
  ],
  "pins": [
   {
    "id": "5V",
    "name": "5V",
    "role": "power",
    "position": [
     17.3,
     0,
     -11.4
    ]
   },
   {
    "id": "GND_1",
    "name": "GND",
    "role": "ground",
    "position": [
     14.7,
     0,
     -11.4
    ]
   },
   {
    "id": "IO12",
    "name": "IO12",
    "role": "signal",
    "position": [
     12.2,
     0,
     -11.4
    ]
   },
   {
    "id": "IO13",
    "name": "IO13",
    "role": "signal",
    "position": [
     9.6,
     0,
     -11.4
    ]
   },
   {
    "id": "IO15",
    "name": "IO15",
    "role": "signal",
    "position": [
     7.1,
     0,
     -11.4
    ]
   },
   {
    "id": "IO14",
    "name": "IO14",
    "role": "signal",
    "position": [
     4.6,
     0,
     -11.4
    ]
   },
   {
    "id": "IO2",
    "name": "IO2",
    "role": "signal",
    "position": [
     2,
     0,
     -11.4
    ]
   },
   {
    "id": "IO4",
    "name": "IO4",
    "role": "signal",
    "position": [
     -0.5,
     0,
     -11.4
    ]
   },
   {
    "id": "3V3",
    "name": "3V3",
    "role": "power",
    "position": [
     17.3,
     0,
     11.4
    ]
   },
   {
    "id": "IO16",
    "name": "IO16",
    "role": "signal",
    "position": [
     14.7,
     0,
     11.4
    ]
   },
   {
    "id": "IO0",
    "name": "IO0",
    "role": "signal",
    "position": [
     12.2,
     0,
     11.4
    ]
   },
   {
    "id": "GND_2",
    "name": "GND",
    "role": "ground",
    "position": [
     9.6,
     0,
     11.4
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     7.1,
     0,
     11.4
    ]
   },
   {
    "id": "U0R",
    "name": "U0R",
    "role": "signal",
    "position": [
     4.6,
     0,
     11.4
    ]
   },
   {
    "id": "U0T",
    "name": "U0T",
    "role": "signal",
    "position": [
     2,
     0,
     11.4
    ]
   },
   {
    "id": "GND_3",
    "name": "GND/R",
    "role": "ground",
    "position": [
     -0.5,
     0,
     11.4
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "esp32-devkit-v1.glb",
  "key": "esp32-devkit",
  "name": "ESP32 DevKit V1",
  "group": "Boards",
  "keywords": [
   "esp32",
   "devkit",
   "wifi",
   "bluetooth",
   "board"
  ],
  "description": "ESP32 DevKit V1 (30 pins)",
  "size": [
   52.3,
   13.4,
   28.4
  ],
  "pins": [
   {
    "id": "EN",
    "name": "EN",
    "role": "signal",
    "position": [
     18.2,
     0,
     -12.7
    ]
   },
   {
    "id": "VP",
    "name": "VP",
    "role": "signal",
    "position": [
     15.6,
     0,
     -12.7
    ]
   },
   {
    "id": "VN",
    "name": "VN",
    "role": "signal",
    "position": [
     13.1,
     0,
     -12.7
    ]
   },
   {
    "id": "D34",
    "name": "D34",
    "role": "signal",
    "position": [
     10.5,
     0,
     -12.7
    ]
   },
   {
    "id": "D35",
    "name": "D35",
    "role": "signal",
    "position": [
     8,
     0,
     -12.7
    ]
   },
   {
    "id": "D32",
    "name": "D32",
    "role": "signal",
    "position": [
     5.5,
     0,
     -12.7
    ]
   },
   {
    "id": "D33",
    "name": "D33",
    "role": "signal",
    "position": [
     2.9,
     0,
     -12.7
    ]
   },
   {
    "id": "D25",
    "name": "D25",
    "role": "signal",
    "position": [
     0.4,
     0,
     -12.7
    ]
   },
   {
    "id": "D26",
    "name": "D26",
    "role": "signal",
    "position": [
     -2.2,
     0,
     -12.7
    ]
   },
   {
    "id": "D27",
    "name": "D27",
    "role": "signal",
    "position": [
     -4.7,
     0,
     -12.7
    ]
   },
   {
    "id": "D14",
    "name": "D14",
    "role": "signal",
    "position": [
     -7.2,
     0,
     -12.7
    ]
   },
   {
    "id": "D12",
    "name": "D12",
    "role": "signal",
    "position": [
     -9.8,
     0,
     -12.7
    ]
   },
   {
    "id": "D13",
    "name": "D13",
    "role": "signal",
    "position": [
     -12.3,
     0,
     -12.7
    ]
   },
   {
    "id": "GND_1",
    "name": "GND",
    "role": "ground",
    "position": [
     -14.9,
     0,
     -12.7
    ]
   },
   {
    "id": "VIN",
    "name": "VIN",
    "role": "power",
    "position": [
     -17.4,
     0,
     -12.7
    ]
   },
   {
    "id": "D23",
    "name": "D23",
    "role": "signal",
    "position": [
     18.2,
     0,
     12.7
    ]
   },
   {
    "id": "D22",
    "name": "D22",
    "role": "signal",
    "position": [
     15.6,
     0,
     12.7
    ]
   },
   {
    "id": "TX0",
    "name": "TX0",
    "role": "signal",
    "position": [
     13.1,
     0,
     12.7
    ]
   },
   {
    "id": "RX0",
    "name": "RX0",
    "role": "signal",
    "position": [
     10.5,
     0,
     12.7
    ]
   },
   {
    "id": "D21",
    "name": "D21",
    "role": "signal",
    "position": [
     8,
     0,
     12.7
    ]
   },
   {
    "id": "D19",
    "name": "D19",
    "role": "signal",
    "position": [
     5.5,
     0,
     12.7
    ]
   },
   {
    "id": "D18",
    "name": "D18",
    "role": "signal",
    "position": [
     2.9,
     0,
     12.7
    ]
   },
   {
    "id": "D5",
    "name": "D5",
    "role": "signal",
    "position": [
     0.4,
     0,
     12.7
    ]
   },
   {
    "id": "TX2",
    "name": "TX2",
    "role": "signal",
    "position": [
     -2.2,
     0,
     12.7
    ]
   },
   {
    "id": "RX2",
    "name": "RX2",
    "role": "signal",
    "position": [
     -4.7,
     0,
     12.7
    ]
   },
   {
    "id": "D4",
    "name": "D4",
    "role": "signal",
    "position": [
     -7.2,
     0,
     12.7
    ]
   },
   {
    "id": "D2",
    "name": "D2",
    "role": "signal",
    "position": [
     -9.8,
     0,
     12.7
    ]
   },
   {
    "id": "D15",
    "name": "D15",
    "role": "signal",
    "position": [
     -12.3,
     0,
     12.7
    ]
   },
   {
    "id": "GND_2",
    "name": "GND",
    "role": "ground",
    "position": [
     -14.9,
     0,
     12.7
    ]
   },
   {
    "id": "3V3",
    "name": "3V3",
    "role": "power",
    "position": [
     -17.4,
     0,
     12.7
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "esp32-s3-supermini.glb",
  "key": "esp32-s3-mini",
  "name": "ESP32-S3 Super Mini",
  "group": "Boards",
  "keywords": [
   "esp32",
   "s3",
   "supermini",
   "board"
  ],
  "description": "ESP32-S3 Super Mini board",
  "size": [
   23.7,
   13,
   19
  ],
  "pins": [
   {
    "id": "TX",
    "name": "TX",
    "role": "signal",
    "position": [
     9.7,
     0,
     -7.6
    ]
   },
   {
    "id": "RX",
    "name": "RX",
    "role": "signal",
    "position": [
     7.2,
     0,
     -7.6
    ]
   },
   {
    "id": "1",
    "name": "1",
    "role": "signal",
    "position": [
     4.6,
     0,
     -7.6
    ]
   },
   {
    "id": "2",
    "name": "2",
    "role": "signal",
    "position": [
     2.1,
     0,
     -7.6
    ]
   },
   {
    "id": "3",
    "name": "3",
    "role": "signal",
    "position": [
     -0.4,
     0,
     -7.6
    ]
   },
   {
    "id": "4",
    "name": "4",
    "role": "signal",
    "position": [
     -3,
     0,
     -7.6
    ]
   },
   {
    "id": "5",
    "name": "5",
    "role": "signal",
    "position": [
     -5.5,
     0,
     -7.6
    ]
   },
   {
    "id": "6",
    "name": "6",
    "role": "signal",
    "position": [
     -8.1,
     0,
     -7.6
    ]
   },
   {
    "id": "7",
    "name": "7",
    "role": "signal",
    "position": [
     -10.6,
     0,
     -7.6
    ]
   },
   {
    "id": "5V",
    "name": "5V",
    "role": "power",
    "position": [
     9.7,
     0,
     7.6
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     7.2,
     0,
     7.6
    ]
   },
   {
    "id": "3V3",
    "name": "3V3",
    "role": "power",
    "position": [
     4.6,
     0,
     7.6
    ]
   },
   {
    "id": "13",
    "name": "13",
    "role": "signal",
    "position": [
     2.1,
     0,
     7.6
    ]
   },
   {
    "id": "12",
    "name": "12",
    "role": "signal",
    "position": [
     -0.4,
     0,
     7.6
    ]
   },
   {
    "id": "11",
    "name": "11",
    "role": "signal",
    "position": [
     -3,
     0,
     7.6
    ]
   },
   {
    "id": "10",
    "name": "10",
    "role": "signal",
    "position": [
     -5.5,
     0,
     7.6
    ]
   },
   {
    "id": "9",
    "name": "9",
    "role": "signal",
    "position": [
     -8.1,
     0,
     7.6
    ]
   },
   {
    "id": "8",
    "name": "8",
    "role": "signal",
    "position": [
     -10.6,
     0,
     7.6
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "esp8266-nodemcu-v2.glb",
  "key": "nodemcu",
  "name": "ESP8266 NodeMCU",
  "group": "Boards",
  "keywords": [
   "esp8266",
   "nodemcu",
   "wifi",
   "board"
  ],
  "description": "ESP8266 NodeMCU v2 board",
  "size": [
   49.1,
   13.4,
   25.8
  ],
  "pins": [
   {
    "id": "A0",
    "name": "A0",
    "role": "analog-out",
    "position": [
     18.2,
     0,
     -11.4
    ]
   },
   {
    "id": "RSV_1",
    "name": "RSV",
    "role": "signal",
    "position": [
     15.6,
     0,
     -11.4
    ]
   },
   {
    "id": "RSV_2",
    "name": "RSV",
    "role": "signal",
    "position": [
     13.1,
     0,
     -11.4
    ]
   },
   {
    "id": "SD3",
    "name": "SD3",
    "role": "signal",
    "position": [
     10.6,
     0,
     -11.4
    ]
   },
   {
    "id": "SD2",
    "name": "SD2",
    "role": "signal",
    "position": [
     8,
     0,
     -11.4
    ]
   },
   {
    "id": "SD1",
    "name": "SD1",
    "role": "signal",
    "position": [
     5.5,
     0,
     -11.4
    ]
   },
   {
    "id": "CMD",
    "name": "CMD",
    "role": "signal",
    "position": [
     2.9,
     0,
     -11.4
    ]
   },
   {
    "id": "SD0",
    "name": "SD0",
    "role": "signal",
    "position": [
     0.4,
     0,
     -11.4
    ]
   },
   {
    "id": "CLK",
    "name": "CLK",
    "role": "signal",
    "position": [
     -2.1,
     0,
     -11.4
    ]
   },
   {
    "id": "GND_1",
    "name": "GND",
    "role": "ground",
    "position": [
     -4.7,
     0,
     -11.4
    ]
   },
   {
    "id": "3V3_1",
    "name": "3V3",
    "role": "power",
    "position": [
     -7.2,
     0,
     -11.4
    ]
   },
   {
    "id": "EN",
    "name": "EN",
    "role": "signal",
    "position": [
     -9.8,
     0,
     -11.4
    ]
   },
   {
    "id": "RST",
    "name": "RST",
    "role": "signal",
    "position": [
     -12.3,
     0,
     -11.4
    ]
   },
   {
    "id": "GND_2",
    "name": "GND",
    "role": "ground",
    "position": [
     -14.8,
     0,
     -11.4
    ]
   },
   {
    "id": "Vin",
    "name": "Vin",
    "role": "power",
    "position": [
     -17.4,
     0,
     -11.4
    ]
   },
   {
    "id": "D0",
    "name": "D0",
    "role": "signal",
    "position": [
     18.2,
     0,
     11.4
    ]
   },
   {
    "id": "D1",
    "name": "D1",
    "role": "signal",
    "position": [
     15.6,
     0,
     11.4
    ]
   },
   {
    "id": "D2",
    "name": "D2",
    "role": "signal",
    "position": [
     13.1,
     0,
     11.4
    ]
   },
   {
    "id": "D3",
    "name": "D3",
    "role": "signal",
    "position": [
     10.6,
     0,
     11.4
    ]
   },
   {
    "id": "D4",
    "name": "D4",
    "role": "signal",
    "position": [
     8,
     0,
     11.4
    ]
   },
   {
    "id": "3V3_2",
    "name": "3V3",
    "role": "power",
    "position": [
     5.5,
     0,
     11.4
    ]
   },
   {
    "id": "GND_3",
    "name": "GND",
    "role": "ground",
    "position": [
     2.9,
     0,
     11.4
    ]
   },
   {
    "id": "D5",
    "name": "D5",
    "role": "signal",
    "position": [
     0.4,
     0,
     11.4
    ]
   },
   {
    "id": "D6",
    "name": "D6",
    "role": "signal",
    "position": [
     -2.1,
     0,
     11.4
    ]
   },
   {
    "id": "D7",
    "name": "D7",
    "role": "signal",
    "position": [
     -4.7,
     0,
     11.4
    ]
   },
   {
    "id": "D8",
    "name": "D8",
    "role": "signal",
    "position": [
     -7.2,
     0,
     11.4
    ]
   },
   {
    "id": "RX",
    "name": "RX",
    "role": "signal",
    "position": [
     -9.8,
     0,
     11.4
    ]
   },
   {
    "id": "TX",
    "name": "TX",
    "role": "signal",
    "position": [
     -12.3,
     0,
     11.4
    ]
   },
   {
    "id": "GND_4",
    "name": "GND",
    "role": "ground",
    "position": [
     -14.8,
     0,
     11.4
    ]
   },
   {
    "id": "3V3_3",
    "name": "3V3",
    "role": "power",
    "position": [
     -17.4,
     0,
     11.4
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "flame-sensor-lm393.glb",
  "key": "flame",
  "name": "Flame sensor",
  "group": "Sensors",
  "keywords": [
   "fire",
   "ir",
   "lm393"
  ],
  "description": "IR flame sensor: DO goes LOW when it sees a flame",
  "size": [
   46.3,
   7.8,
   14.2
  ],
  "pins": [
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     23.2,
     4.3,
     -2.6
    ]
   },
   {
    "id": "GND",
    "name": "⊥",
    "role": "ground",
    "position": [
     23.2,
     4.3,
     -0.1
    ]
   },
   {
    "id": "DO",
    "name": "DO",
    "role": "digital-out",
    "position": [
     23.2,
     4.3,
     2.5
    ]
   }
  ],
  "behaviour": {
   "model": "digital-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "DO",
   "what": "flame"
  },
  "legs": {
   "pins": [
    "VCC",
    "GND",
    "DO"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "jst-xh5-plug.glb",
  "key": "jst-xh5",
  "name": "JST XH 5-pin plug",
  "group": "Motion",
  "keywords": [
   "jst",
   "plug",
   "connector",
   "cable",
   "stepper"
  ],
  "description": "The 28BYJ-48's 5-pin JST XH plug",
  "size": [
   5.1,
   12.6,
   12.4
  ],
  "pins": [],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "l298n-driver.glb",
  "key": "l298n",
  "name": "L298N motor driver",
  "group": "Motion",
  "keywords": [
   "motor",
   "driver",
   "h-bridge",
   "l298n",
   "dc"
  ],
  "description": "L298N dual H-bridge for two DC motors",
  "size": [
   43,
   29.6,
   43
  ],
  "pins": [
   {
    "id": "OUT1",
    "name": "OUT1",
    "role": "signal",
    "position": [
     -21.4,
     8.2,
     -2.5
    ]
   },
   {
    "id": "OUT2",
    "name": "OUT2",
    "role": "signal",
    "position": [
     -21.4,
     8.2,
     2.5
    ]
   },
   {
    "id": "OUT3",
    "name": "OUT3",
    "role": "signal",
    "position": [
     21.4,
     8.2,
     2.5
    ]
   },
   {
    "id": "OUT4",
    "name": "OUT4",
    "role": "signal",
    "position": [
     21.4,
     8.2,
     -2.5
    ]
   },
   {
    "id": "VIN",
    "name": "+12V",
    "role": "power",
    "position": [
     -13.6,
     8.2,
     21.2
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     -8.6,
     8.2,
     21.2
    ]
   },
   {
    "id": "5V",
    "name": "+5V",
    "role": "power",
    "position": [
     -3.6,
     8.2,
     21.2
    ]
   },
   {
    "id": "ENA",
    "name": "ENA",
    "role": "signal",
    "position": [
     3,
     13.1,
     19.4
    ]
   },
   {
    "id": "IN1",
    "name": "IN1",
    "role": "signal",
    "position": [
     5.5,
     13.1,
     19.4
    ]
   },
   {
    "id": "IN2",
    "name": "IN2",
    "role": "signal",
    "position": [
     8.1,
     13.1,
     19.4
    ]
   },
   {
    "id": "IN3",
    "name": "IN3",
    "role": "signal",
    "position": [
     10.6,
     13.1,
     19.4
    ]
   },
   {
    "id": "IN4",
    "name": "IN4",
    "role": "signal",
    "position": [
     13.2,
     13.1,
     19.4
    ]
   },
   {
    "id": "ENB",
    "name": "ENB",
    "role": "signal",
    "position": [
     15.7,
     13.1,
     19.4
    ]
   }
  ],
  "behaviour": {
   "model": "motor-driver",
   "in1": "IN1",
   "in2": "IN2",
   "out1": "OUT1",
   "out2": "OUT2",
   "vcc": "VIN",
   "gnd": "GND",
   "ena": "ENA",
   "in3": "IN3",
   "in4": "IN4",
   "enb": "ENB",
   "out3": "OUT3",
   "out4": "OUT4"
  }
 },
 {
  "file": "ldr-gl5528.glb",
  "key": "ldr-bare",
  "name": "Photoresistor GL5528",
  "group": "Sensors",
  "keywords": [
   "light",
   "ldr",
   "photoresistor"
  ],
  "description": "Bare GL5528 photoresistor (LDR)",
  "size": [
   5.1,
   26,
   4.3
  ],
  "pins": [
   {
    "id": "1",
    "name": "1",
    "role": "signal",
    "position": [
     -1.7,
     0,
     0
    ]
   },
   {
    "id": "2",
    "name": "2",
    "role": "signal",
    "position": [
     1.7,
     0,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "ldr",
   "a": "1",
   "b": "2"
  },
  "legs": {
   "pins": [
    "1",
    "2"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "ldr-module-lm393.glb",
  "key": "ldr-module",
  "name": "Light sensor module (LDR)",
  "group": "Sensors",
  "keywords": [
   "light",
   "ldr",
   "photoresistor",
   "lm393"
  ],
  "description": "LDR light sensor module: AO and DO",
  "size": [
   39.2,
   7.9,
   14.2
  ],
  "pins": [
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     19.6,
     4.3,
     -3.9
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     19.6,
     4.3,
     -1.3
    ]
   },
   {
    "id": "DO",
    "name": "DO",
    "role": "digital-out",
    "position": [
     19.6,
     4.3,
     1.2
    ]
   },
   {
    "id": "AO",
    "name": "AO",
    "role": "analog-out",
    "position": [
     19.6,
     4.3,
     3.7
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "AO",
   "what": "light"
  },
  "legs": {
   "pins": [
    "VCC",
    "GND",
    "DO",
    "AO"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "led-5mm-bicolour.glb",
  "key": "led-bicolour",
  "name": "Bi-colour LED (red/green)",
  "group": "Basics",
  "keywords": [
   "led",
   "bicolour",
   "bicolor",
   "red",
   "green"
  ],
  "description": "Two-lead red/green LED: one colour each way round",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "red"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "led-5mm-blue.glb",
  "key": "led-blue",
  "name": "Blue LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "blue",
   "light",
   "5mm"
  ],
  "description": "Blue 5 mm LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "blue"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "led-5mm-green.glb",
  "key": "led-green",
  "name": "Green LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "green",
   "light",
   "5mm"
  ],
  "description": "Green 5 mm diffused LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "green"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "led-5mm-ir.glb",
  "key": "led-ir",
  "name": "Infrared LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "infrared",
   "ir",
   "remote"
  ],
  "description": "940 nm infrared LED: invisible to the eye, a phone camera sees it",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "red"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "led-5mm-red.glb",
  "key": "led-red",
  "name": "Red LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "red",
   "light",
   "5mm"
  ],
  "description": "Red 5 mm diffused LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "red"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "led-5mm-uv.glb",
  "key": "led-uv",
  "name": "UV LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "uv",
   "ultraviolet",
   "purple"
  ],
  "description": "Ultraviolet 5 mm LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "blue"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "led-5mm-warm-white.glb",
  "key": "led-warm",
  "name": "Warm white LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "warm",
   "white",
   "light",
   "5mm"
  ],
  "description": "Warm white 5 mm LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "white"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "led-5mm-white.glb",
  "key": "led-white",
  "name": "White LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "white",
   "light",
   "5mm"
  ],
  "description": "White 5 mm water-clear LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "white"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "led-5mm-yellow.glb",
  "key": "led-yellow",
  "name": "Yellow LED (5 mm)",
  "group": "Basics",
  "keywords": [
   "led",
   "yellow",
   "light",
   "5mm"
  ],
  "description": "Yellow 5 mm diffused LED",
  "size": [
   5.5,
   35.6,
   5.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1.1,
     0,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.4,
     2,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "yellow"
  },
  "legs": {
   "pins": [
    "A",
    "K"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "led-cob.glb",
  "key": "led-cob",
  "name": "COB LED (5 W)",
  "group": "Basics",
  "keywords": [
   "led",
   "cob",
   "power",
   "light",
   "white"
  ],
  "description": "5 W chip-on-board LED (switch it with a transistor or relay)",
  "size": [
   20,
   1.8,
   20
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     8,
     1.3,
     8
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -8,
     1.3,
     -8
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "white"
  }
 },
 {
  "file": "led-smd-2835.glb",
  "key": "led-2835",
  "name": "SMD 2835 LED",
  "group": "Basics",
  "keywords": [
   "led",
   "smd",
   "2835",
   "white"
  ],
  "description": "White SMD 2835 LED",
  "size": [
   3.6,
   1,
   2.8
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     1,
     0.1,
     0
    ]
   },
   {
    "id": "K",
    "name": "K",
    "role": "signal",
    "position": [
     -1.2,
     0.1,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "light",
   "anode": "A",
   "cathode": "K",
   "colour": "white"
  }
 },
 {
  "file": "multimeter-tm117.glb",
  "key": "multimeter",
  "name": "Multimeter",
  "group": "Power & tools",
  "keywords": [
   "multimeter",
   "meter",
   "dmm",
   "volt"
  ],
  "description": "Multimeter on its stand: turn the dial to measure volts, ohms, continuity, diodes or amps",
  "size": [
   76,
   52.1,
   167
  ],
  "pins": [
   {
    "id": "A",
    "name": "A",
    "role": "signal",
    "position": [
     -20.5,
     42.2,
     62.5
    ]
   },
   {
    "id": "COM",
    "name": "COM",
    "role": "signal",
    "position": [
     0,
     42.2,
     62.5
    ]
   },
   {
    "id": "VOHM",
    "name": "VOHM",
    "role": "signal",
    "position": [
     18.5,
     42.2,
     62.5
    ]
   }
  ],
  "behaviour": {
   "model": "meter",
   "a": "A",
   "com": "COM",
   "vohm": "VOHM"
  }
 },
 {
  "file": "nema17-17hs19.glb",
  "key": "nema17",
  "name": "Stepper motor NEMA 17",
  "group": "Motion",
  "keywords": [
   "stepper",
   "motor",
   "nema"
  ],
  "description": "NEMA 17 stepper motor",
  "size": [
   42.3,
   74.6,
   49.4
  ],
  "pins": [
   {
    "id": "BLACK",
    "name": "BLACK",
    "role": "signal",
    "position": [
     -2.4,
     7.1,
     -24.7
    ]
   },
   {
    "id": "GREEN",
    "name": "GREEN",
    "role": "signal",
    "position": [
     -0.8,
     7.1,
     -24.7
    ]
   },
   {
    "id": "RED",
    "name": "RED",
    "role": "signal",
    "position": [
     0.8,
     7.1,
     -24.7
    ]
   },
   {
    "id": "BLUE",
    "name": "BLUE",
    "role": "signal",
    "position": [
     2.4,
     7.1,
     -24.7
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "oled-096-ssd1306.glb",
  "key": "oled",
  "name": "OLED 0.96\" (SSD1306, I²C)",
  "group": "Displays",
  "keywords": [
   "oled",
   "screen",
   "display",
   "i2c",
   "ssd1306"
  ],
  "description": "0.96 inch 128×64 I²C OLED display",
  "size": [
   27.3,
   11.8,
   27.8
  ],
  "pins": [
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     -3.8,
     0,
     -11.9
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     -1.3,
     0,
     -11.9
    ]
   },
   {
    "id": "SCL",
    "name": "SCL",
    "role": "i2c-scl",
    "position": [
     1.3,
     0,
     -11.9
    ]
   },
   {
    "id": "SDA",
    "name": "SDA",
    "role": "i2c-sda",
    "position": [
     3.8,
     0,
     -11.9
    ]
   }
  ],
  "behaviour": {
   "model": "oled",
   "vcc": "VCC",
   "gnd": "GND",
   "sda": "SDA",
   "scl": "SCL"
  },
  "legs": {
   "pins": [
    "GND",
    "VCC",
    "SCL",
    "SDA"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "piezo-alarm-23mm.glb",
  "key": "piezo-23",
  "name": "Piezo alarm 23 mm",
  "group": "Basics",
  "keywords": [
   "buzzer",
   "piezo",
   "alarm",
   "white",
   "sfm-20b"
  ],
  "description": "23 mm white piezo alarm (3–24 V, about 3 kHz, 85 dB): red and black leads",
  "size": [
   82.4,
   11,
   56.2
  ],
  "pins": [
   {
    "id": "POS",
    "name": "red +",
    "role": "power",
    "position": [
     38.4,
     0.7,
     13.5
    ]
   },
   {
    "id": "NEG",
    "name": "black -",
    "role": "ground",
    "position": [
     40.8,
     0.7,
     13.5
    ]
   }
  ],
  "behaviour": {
   "model": "sound",
   "pos": "POS",
   "neg": "NEG"
  }
 },
 {
  "file": "piezo-alarm-30mm.glb",
  "key": "piezo-30",
  "name": "Piezo alarm 30 mm",
  "group": "Basics",
  "keywords": [
   "buzzer",
   "piezo",
   "alarm",
   "siren",
   "loud",
   "sfm-27"
  ],
  "description": "30 mm piezo alarm (3–24 V, about 3 kHz, 95 dB): red and black leads",
  "size": [
   78.9,
   14.6,
   63.7
  ],
  "pins": [
   {
    "id": "POS",
    "name": "red +",
    "role": "power",
    "position": [
     39.1,
     0.7,
     9.1
    ]
   },
   {
    "id": "NEG",
    "name": "black -",
    "role": "ground",
    "position": [
     36.7,
     0.7,
     9.1
    ]
   }
  ],
  "behaviour": {
   "model": "sound",
   "pos": "POS",
   "neg": "NEG"
  }
 },
 {
  "file": "pir-hc-sr501.glb",
  "key": "pir",
  "name": "PIR motion sensor (HC-SR501)",
  "group": "Sensors",
  "keywords": [
   "motion",
   "pir",
   "movement",
   "infrared"
  ],
  "description": "HC-SR501 PIR: OUT goes HIGH when something moves",
  "size": [
   32.2,
   25.5,
   24.3
  ],
  "pins": [
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     2.5,
     0,
     -9.4
    ]
   },
   {
    "id": "OUT",
    "name": "OUT",
    "role": "digital-out",
    "position": [
     0,
     0,
     -9.4
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     -2.5,
     0,
     -9.4
    ]
   }
  ],
  "behaviour": {
   "model": "digital-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "OUT",
   "what": "motion",
   "activeHigh": true
  },
  "legs": {
   "pins": [
    "GND",
    "OUT",
    "VCC"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "pot-12mm.glb",
  "key": "pot-12",
  "name": "Potentiometer 12 mm",
  "group": "Basics",
  "keywords": [
   "potentiometer",
   "pot",
   "knob",
   "rotary",
   "small",
   "10k"
  ],
  "description": "12 mm potentiometer with a plastic knurled shaft: pins 1, wiper 2, 3",
  "size": [
   13.3,
   22.1,
   25.9
  ],
  "pins": [
   {
    "id": "1",
    "name": "1 high",
    "role": "signal",
    "position": [
     -2.5,
     5.7,
     12.9
    ]
   },
   {
    "id": "2",
    "name": "2 wiper",
    "role": "signal",
    "position": [
     0,
     5.7,
     12.9
    ]
   },
   {
    "id": "3",
    "name": "3 low",
    "role": "signal",
    "position": [
     2.5,
     5.7,
     12.9
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "1",
   "gnd": "3",
   "out": "2",
   "ohms": 10000,
   "what": "knob"
  },
  "legs": {
   "pins": [
    "1",
    "2",
    "3"
   ],
   "dir": [
    0,
    0,
    1
   ],
   "depth": 4
  }
 },
 {
  "file": "pot-16mm-b10k.glb",
  "key": "pot-16",
  "name": "Potentiometer 16 mm (B10K)",
  "group": "Basics",
  "keywords": [
   "potentiometer",
   "pot",
   "knob",
   "variable",
   "resistor",
   "b10k",
   "10k",
   "rotary"
  ],
  "description": "16 mm 10 kΩ rotary potentiometer for a PCB: pins 1, wiper 2, 3",
  "size": [
   16.9,
   27.1,
   22.5
  ],
  "pins": [
   {
    "id": "1",
    "name": "1 high",
    "role": "signal",
    "position": [
     -5,
     0,
     11.1
    ]
   },
   {
    "id": "2",
    "name": "2 wiper",
    "role": "signal",
    "position": [
     0,
     0,
     11.1
    ]
   },
   {
    "id": "3",
    "name": "3 low",
    "role": "signal",
    "position": [
     5,
     0,
     11.1
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "1",
   "gnd": "3",
   "out": "2",
   "ohms": 10000,
   "what": "knob"
  },
  "legs": {
   "pins": [
    "1",
    "2",
    "3"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  }
 },
 {
  "file": "pot-24mm-panel.glb",
  "key": "pot-24",
  "name": "Panel potentiometer 24 mm",
  "group": "Basics",
  "keywords": [
   "potentiometer",
   "pot",
   "knob",
   "panel",
   "volume",
   "rotary",
   "lugs"
  ],
  "description": "24 mm panel potentiometer with solder lugs and a nut: wire to lugs 1, 2 (wiper), 3",
  "size": [
   25,
   30.8,
   33.2
  ],
  "pins": [
   {
    "id": "1",
    "name": "1 high",
    "role": "signal",
    "position": [
     -7,
     1.9,
     16.4
    ]
   },
   {
    "id": "2",
    "name": "2 wiper",
    "role": "signal",
    "position": [
     0,
     1.9,
     16.4
    ]
   },
   {
    "id": "3",
    "name": "3 low",
    "role": "signal",
    "position": [
     7,
     1.9,
     16.4
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "1",
   "gnd": "3",
   "out": "2",
   "ohms": 10000,
   "what": "knob"
  }
 },
 {
  "file": "relay-module-1ch.glb",
  "key": "relay-1",
  "name": "Relay module (1 channel)",
  "group": "Switching",
  "keywords": [
   "relay",
   "switch",
   "mains"
  ],
  "description": "5 V relay module, 1 channel",
  "size": [
   40.5,
   18.3,
   27
  ],
  "pins": [
   {
    "id": "K1_NC",
    "name": "NC",
    "role": "signal",
    "position": [
     -20.2,
     6.4,
     3.5
    ]
   },
   {
    "id": "K1_COM",
    "name": "COM",
    "role": "signal",
    "position": [
     -20.2,
     6.4,
     -1.5
    ]
   },
   {
    "id": "K1_NO",
    "name": "NO",
    "role": "signal",
    "position": [
     -20.2,
     6.4,
     -6.5
    ]
   },
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     20.3,
     4.3,
     -2.5
    ]
   },
   {
    "id": "VCC",
    "name": "+",
    "role": "power",
    "position": [
     20.3,
     4.3,
     0
    ]
   },
   {
    "id": "S",
    "name": "S",
    "role": "signal",
    "position": [
     20.3,
     4.3,
     2.5
    ]
   }
  ],
  "behaviour": {
   "model": "relay",
   "in": "S",
   "vcc": "VCC",
   "gnd": "GND",
   "com": "K1_COM",
   "no": "K1_NO",
   "nc": "K1_NC",
   "activeHigh": true
  },
  "legs": {
   "pins": [
    "GND",
    "VCC",
    "S"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "relay-module-2ch.glb",
  "key": "relay-2",
  "name": "Relay module (2 channels)",
  "group": "Switching",
  "keywords": [
   "relay",
   "switch",
   "mains"
  ],
  "description": "5 V relay module, 2 channels",
  "size": [
   50,
   19.9,
   39.2
  ],
  "pins": [
   {
    "id": "K2_NC",
    "name": "K2 NC",
    "role": "signal",
    "position": [
     -21.5,
     8,
     -2.5
    ]
   },
   {
    "id": "K2_COM",
    "name": "K2 COM",
    "role": "signal",
    "position": [
     -21.5,
     8,
     -7.5
    ]
   },
   {
    "id": "K2_NO",
    "name": "K2 NO",
    "role": "signal",
    "position": [
     -21.5,
     8,
     -12.5
    ]
   },
   {
    "id": "K1_NC",
    "name": "K1 NC",
    "role": "signal",
    "position": [
     -21.5,
     8,
     12.5
    ]
   },
   {
    "id": "K1_COM",
    "name": "K1 COM",
    "role": "signal",
    "position": [
     -21.5,
     8,
     7.5
    ]
   },
   {
    "id": "K1_NO",
    "name": "K1 NO",
    "role": "signal",
    "position": [
     -21.5,
     8,
     2.5
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     21.5,
     13.2,
     -9.5
    ]
   },
   {
    "id": "IN1",
    "name": "IN1",
    "role": "signal",
    "position": [
     21.5,
     13.2,
     -7
    ]
   },
   {
    "id": "IN2",
    "name": "IN2",
    "role": "signal",
    "position": [
     21.5,
     13.2,
     -4.4
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     21.5,
     13.2,
     -1.9
    ]
   },
   {
    "id": "JD-VCC",
    "name": "JD-VCC",
    "role": "signal",
    "position": [
     21.5,
     13.2,
     6
    ]
   },
   {
    "id": "J-VCC",
    "name": "J-VCC",
    "role": "signal",
    "position": [
     21.5,
     13.2,
     8.5
    ]
   },
   {
    "id": "J-GND",
    "name": "J-GND",
    "role": "signal",
    "position": [
     21.5,
     13.2,
     11.1
    ]
   }
  ],
  "behaviour": {
   "model": "relay",
   "in": "IN1",
   "vcc": "VCC",
   "gnd": "GND",
   "com": "K1_COM",
   "no": "K1_NO",
   "nc": "K1_NC",
   "more": [
    {
     "in": "IN2",
     "com": "K2_COM",
     "no": "K2_NO",
     "nc": "K2_NC"
    }
   ]
  }
 },
 {
  "file": "relay-module-4ch.glb",
  "key": "relay-4",
  "name": "Relay module (4 channels)",
  "group": "Switching",
  "keywords": [
   "relay",
   "switch",
   "mains"
  ],
  "description": "5 V relay module, 4 channels",
  "size": [
   75,
   19.9,
   55
  ],
  "pins": [
   {
    "id": "K1_NC",
    "name": "K1 NC",
    "role": "signal",
    "position": [
     31.3,
     8,
     22.4
    ]
   },
   {
    "id": "K1_COM",
    "name": "K1 COM",
    "role": "signal",
    "position": [
     26.3,
     8,
     22.4
    ]
   },
   {
    "id": "K1_NO",
    "name": "K1 NO",
    "role": "signal",
    "position": [
     21.3,
     8,
     22.4
    ]
   },
   {
    "id": "K2_NC",
    "name": "K2 NC",
    "role": "signal",
    "position": [
     13.8,
     8,
     22.4
    ]
   },
   {
    "id": "K2_COM",
    "name": "K2 COM",
    "role": "signal",
    "position": [
     8.8,
     8,
     22.4
    ]
   },
   {
    "id": "K2_NO",
    "name": "K2 NO",
    "role": "signal",
    "position": [
     3.8,
     8,
     22.4
    ]
   },
   {
    "id": "K3_NC",
    "name": "K3 NC",
    "role": "signal",
    "position": [
     -3.7,
     8,
     22.4
    ]
   },
   {
    "id": "K3_COM",
    "name": "K3 COM",
    "role": "signal",
    "position": [
     -8.7,
     8,
     22.4
    ]
   },
   {
    "id": "K3_NO",
    "name": "K3 NO",
    "role": "signal",
    "position": [
     -13.7,
     8,
     22.4
    ]
   },
   {
    "id": "K4_NC",
    "name": "K4 NC",
    "role": "signal",
    "position": [
     -21.2,
     8,
     22.4
    ]
   },
   {
    "id": "K4_COM",
    "name": "K4 COM",
    "role": "signal",
    "position": [
     -26.2,
     8,
     22.4
    ]
   },
   {
    "id": "K4_NO",
    "name": "K4 NO",
    "role": "signal",
    "position": [
     -31.2,
     8,
     22.4
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     -30.5,
     13.2,
     -24.2
    ]
   },
   {
    "id": "IN4",
    "name": "IN4",
    "role": "signal",
    "position": [
     -28,
     13.2,
     -24.2
    ]
   },
   {
    "id": "IN3",
    "name": "IN3",
    "role": "signal",
    "position": [
     -25.4,
     13.2,
     -24.2
    ]
   },
   {
    "id": "IN2",
    "name": "IN2",
    "role": "signal",
    "position": [
     -22.9,
     13.2,
     -24.2
    ]
   },
   {
    "id": "IN1",
    "name": "IN1",
    "role": "signal",
    "position": [
     -20.3,
     13.2,
     -24.2
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     -17.8,
     13.2,
     -24.2
    ]
   },
   {
    "id": "J-VCC",
    "name": "J-VCC",
    "role": "signal",
    "position": [
     -35,
     13.2,
     -15.1
    ]
   },
   {
    "id": "JD-VCC",
    "name": "JD-VCC",
    "role": "signal",
    "position": [
     -35,
     13.2,
     -12.5
    ]
   },
   {
    "id": "J-GND",
    "name": "J-GND",
    "role": "signal",
    "position": [
     -35,
     13.2,
     -10
    ]
   }
  ],
  "behaviour": {
   "model": "relay",
   "in": "IN1",
   "vcc": "VCC",
   "gnd": "GND",
   "com": "K1_COM",
   "no": "K1_NO",
   "nc": "K1_NC",
   "more": [
    {
     "in": "IN2",
     "com": "K2_COM",
     "no": "K2_NO",
     "nc": "K2_NC"
    },
    {
     "in": "IN3",
     "com": "K3_COM",
     "no": "K3_NO",
     "nc": "K3_NC"
    },
    {
     "in": "IN4",
     "com": "K4_COM",
     "no": "K4_NO",
     "nc": "K4_NC"
    }
   ]
  }
 },
 {
  "file": "rgb-led-5mm-bare.glb",
  "key": "rgb-bare",
  "name": "RGB LED (4 legs)",
  "group": "Basics",
  "keywords": [
   "rgb",
   "led",
   "colour",
   "color",
   "common cathode"
  ],
  "description": "5 mm common-cathode RGB LED: each colour leg needs its own resistor",
  "size": [
   5.8,
   36.6,
   5.5
  ],
  "pins": [
   {
    "id": "R",
    "name": "R",
    "role": "signal",
    "position": [
     0,
     2,
     1.7
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     0,
     0,
     0.5
    ]
   },
   {
    "id": "G",
    "name": "G",
    "role": "ground",
    "position": [
     0,
     3,
     -0.8
    ]
   },
   {
    "id": "B",
    "name": "B",
    "role": "signal",
    "position": [
     0,
     3,
     -2.1
    ]
   }
  ],
  "behaviour": {
   "model": "rgb",
   "r": "R",
   "g": "G",
   "b": "B",
   "common": "GND"
  },
  "legs": {
   "pins": [
    "R",
    "GND",
    "G",
    "B"
   ],
   "dir": [
    0,
    -1,
    0
   ],
   "depth": 4
  },
  "hidden": true
 },
 {
  "file": "rgb-led-module-5050.glb",
  "key": "rgb-5050",
  "name": "RGB LED module (SMD 5050)",
  "group": "Basics",
  "keywords": [
   "rgb",
   "led",
   "colour",
   "color",
   "module",
   "5050",
   "smd"
  ],
  "description": "SMD 5050 RGB LED board (no resistors: add 220 Ω on each colour)",
  "size": [
   24.5,
   5.5,
   15
  ],
  "pins": [
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     12.2,
     4.3,
     -3.8
    ]
   },
   {
    "id": "B",
    "name": "B",
    "role": "signal",
    "position": [
     12.2,
     4.3,
     -1.3
    ]
   },
   {
    "id": "G",
    "name": "G",
    "role": "ground",
    "position": [
     12.2,
     4.3,
     1.3
    ]
   },
   {
    "id": "R",
    "name": "R",
    "role": "signal",
    "position": [
     12.2,
     4.3,
     3.8
    ]
   }
  ],
  "behaviour": {
   "model": "rgb",
   "r": "R",
   "g": "G",
   "b": "B",
   "common": "GND"
  },
  "legs": {
   "pins": [
    "GND",
    "B",
    "G",
    "R"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "rgb-led-module-5mm.glb",
  "key": "rgb-module",
  "name": "RGB LED module (5 mm)",
  "group": "Basics",
  "keywords": [
   "rgb",
   "led",
   "colour",
   "color",
   "module",
   "ky-016"
  ],
  "description": "5 mm common-cathode RGB LED on a board with a 150 Ω resistor per colour",
  "size": [
   24.5,
   14.8,
   15
  ],
  "pins": [
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     12.2,
     4.3,
     -3.8
    ]
   },
   {
    "id": "B",
    "name": "B",
    "role": "signal",
    "position": [
     12.2,
     4.3,
     -1.3
    ]
   },
   {
    "id": "G",
    "name": "G",
    "role": "ground",
    "position": [
     12.2,
     4.3,
     1.3
    ]
   },
   {
    "id": "R",
    "name": "R",
    "role": "signal",
    "position": [
     12.2,
     4.3,
     3.8
    ]
   }
  ],
  "behaviour": {
   "model": "rgb",
   "r": "R",
   "g": "G",
   "b": "B",
   "common": "GND",
   "ohms": 150
  },
  "legs": {
   "pins": [
    "GND",
    "B",
    "G",
    "R"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "sonar-pan-holder.glb",
  "key": "sonar-pan",
  "name": "Ultrasonic pan holder (HC-SR04 + 9 g servo)",
  "group": "Motion",
  "keywords": [
   "ultrasonic",
   "hc-sr04",
   "servo",
   "pan",
   "radar",
   "sonar",
   "holder",
   "sg90"
  ],
  "description": "An HC-SR04 on an acrylic holder turned by a 9 g servo: sweep it to scan like a radar",
  "size": [
   118.3,
   76,
   72
  ],
  "pins": [
   {
    "id": "SV_GND",
    "name": "GND",
    "role": "signal",
    "position": [
     52.8,
     1.3,
     36
    ]
   },
   {
    "id": "SV_VCC",
    "name": "VCC",
    "role": "signal",
    "position": [
     55.3,
     1.3,
     36
    ]
   },
   {
    "id": "SV_SIG",
    "name": "SIG",
    "role": "signal",
    "position": [
     57.9,
     1.3,
     36
    ]
   },
   {
    "id": "US_VCC",
    "name": "Vcc",
    "role": "signal",
    "position": [
     -39.7,
     48.5,
     -22.2
    ]
   },
   {
    "id": "US_TRIG",
    "name": "Trig",
    "role": "signal",
    "position": [
     -37.1,
     48.5,
     -22.2
    ]
   },
   {
    "id": "US_ECHO",
    "name": "Echo",
    "role": "signal",
    "position": [
     -34.6,
     48.5,
     -22.2
    ]
   },
   {
    "id": "US_GND",
    "name": "Gnd",
    "role": "signal",
    "position": [
     -32,
     48.5,
     -22.2
    ]
   }
  ],
  "behaviour": {
   "model": "servo",
   "signal": "SV_SIG",
   "vcc": "SV_VCC",
   "gnd": "SV_GND"
  }
 },
 {
  "file": "sound-sensor-lm393.glb",
  "key": "sound",
  "name": "Sound sensor",
  "group": "Sensors",
  "keywords": [
   "microphone",
   "clap",
   "noise",
   "lm393"
  ],
  "description": "LM393 microphone sound sensor: OUT goes LOW on a loud sound",
  "size": [
   39.9,
   11.1,
   17
  ],
  "pins": [
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     19.9,
     4.3,
     -2.5
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     19.9,
     4.3,
     0
    ]
   },
   {
    "id": "OUT",
    "name": "OUT",
    "role": "digital-out",
    "position": [
     19.9,
     4.3,
     2.5
    ]
   }
  ],
  "behaviour": {
   "model": "digital-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "OUT",
   "what": "sound",
   "activeHigh": true
  },
  "legs": {
   "pins": [
    "GND",
    "VCC",
    "OUT"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "stepper-28byj48.glb",
  "key": "stepper-28byj48",
  "name": "Stepper motor 28BYJ-48",
  "group": "Motion",
  "keywords": [
   "stepper",
   "motor",
   "28byj"
  ],
  "description": "28BYJ-48 5 V geared stepper (plugs into the ULN2003 board)",
  "size": [
   42,
   30,
   38.8
  ],
  "pins": [
   {
    "id": "BLUE",
    "name": "BLUE",
    "role": "signal",
    "position": [
     -3,
     5.6,
     19.4
    ]
   },
   {
    "id": "PINK",
    "name": "PINK",
    "role": "signal",
    "position": [
     -1.5,
     5.6,
     19.4
    ]
   },
   {
    "id": "YELLOW",
    "name": "YELLOW",
    "role": "signal",
    "position": [
     0,
     5.6,
     19.4
    ]
   },
   {
    "id": "ORANGE",
    "name": "ORANGE",
    "role": "signal",
    "position": [
     1.5,
     5.6,
     19.4
    ]
   },
   {
    "id": "RED",
    "name": "RED",
    "role": "signal",
    "position": [
     3,
     5.6,
     19.4
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "tactile-12mm-black.glb",
  "key": "tactile-black",
  "name": "Tactile button 12 mm (black)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "black"
  ],
  "description": "12 mm tactile push button, black cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "tactile-12mm-blue.glb",
  "key": "tactile-blue",
  "name": "Tactile button 12 mm (blue)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "blue"
  ],
  "description": "12 mm tactile push button, blue cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "tactile-12mm-green.glb",
  "key": "tactile-green",
  "name": "Tactile button 12 mm (green)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "green"
  ],
  "description": "12 mm tactile push button, green cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "tactile-12mm-red.glb",
  "key": "tactile-red",
  "name": "Tactile button 12 mm (red)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "red"
  ],
  "description": "12 mm tactile push button, red cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "tactile-12mm-white.glb",
  "key": "tactile-white",
  "name": "Tactile button 12 mm (white)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "white"
  ],
  "description": "12 mm tactile push button, white cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "tactile-12mm-yellow.glb",
  "key": "tactile-yellow",
  "name": "Tactile button 12 mm (yellow)",
  "group": "Basics",
  "keywords": [
   "button",
   "push",
   "tactile",
   "switch",
   "yellow"
  ],
  "description": "12 mm tactile push button, yellow cap",
  "size": [
   15,
   16.2,
   15
  ],
  "pins": [
   {
    "id": "1A",
    "name": "1A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     2.5
    ]
   },
   {
    "id": "1B",
    "name": "1B",
    "role": "signal",
    "position": [
     6.3,
     0,
     2.5
    ]
   },
   {
    "id": "2A",
    "name": "2A",
    "role": "signal",
    "position": [
     -6.2,
     0,
     -2.5
    ]
   },
   {
    "id": "2B",
    "name": "2B",
    "role": "signal",
    "position": [
     6.3,
     0,
     -2.5
    ]
   }
  ],
  "behaviour": {
   "model": "switch",
   "a": "1A",
   "b": "2A"
  }
 },
 {
  "file": "touch-ttp223.glb",
  "key": "touch",
  "name": "Touch sensor (TTP223)",
  "group": "Sensors",
  "keywords": [
   "touch",
   "capacitive",
   "button"
  ],
  "description": "TTP223 capacitive touch: IO goes HIGH while touched",
  "size": [
   29.6,
   5.5,
   25
  ],
  "pins": [
   {
    "id": "IO",
    "name": "IO",
    "role": "signal",
    "position": [
     14.8,
     4.3,
     -3.6
    ]
   },
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     14.8,
     4.3,
     -1.1
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     14.8,
     4.3,
     1.5
    ]
   }
  ],
  "behaviour": {
   "model": "digital-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "IO",
   "what": "touch",
   "activeHigh": true
  },
  "legs": {
   "pins": [
    "IO",
    "VCC",
    "GND"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "tt-gear-motor.glb",
  "key": "tt-motor",
  "name": "TT gear motor",
  "group": "Motion",
  "keywords": [
   "motor",
   "dc",
   "gear",
   "yellow",
   "tt",
   "robot",
   "wheel"
  ],
  "description": "TT 1:48 gear motor (3–6 V), the yellow robot-car motor",
  "size": [
   67.5,
   22.5,
   38.8
  ],
  "pins": [
   {
    "id": "M1",
    "name": "M+",
    "role": "signal",
    "position": [
     33.2,
     16.3,
     0
    ]
   },
   {
    "id": "M2",
    "name": "M-",
    "role": "signal",
    "position": [
     33.2,
     6.3,
     0
    ]
   }
  ],
  "behaviour": {
   "model": "motor",
   "pos": "M1",
   "neg": "M2"
  }
 },
 {
  "file": "uln2003-driver.glb",
  "key": "uln2003",
  "name": "ULN2003 stepper driver",
  "group": "Motion",
  "keywords": [
   "stepper",
   "driver",
   "uln2003"
  ],
  "description": "ULN2003 driver board for the 28BYJ-48 stepper",
  "size": [
   35,
   13.1,
   32
  ],
  "pins": [
   {
    "id": "IN1",
    "name": "IN1",
    "role": "signal",
    "position": [
     -12.4,
     13.1,
     -12
    ]
   },
   {
    "id": "IN2",
    "name": "IN2",
    "role": "signal",
    "position": [
     -12.4,
     13.1,
     -9.5
    ]
   },
   {
    "id": "IN3",
    "name": "IN3",
    "role": "signal",
    "position": [
     -12.4,
     13.1,
     -6.9
    ]
   },
   {
    "id": "IN4",
    "name": "IN4",
    "role": "signal",
    "position": [
     -12.4,
     13.1,
     -4.4
    ]
   },
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     -7.6,
     13.1,
     12.8
    ]
   },
   {
    "id": "VCC",
    "name": "+",
    "role": "power",
    "position": [
     -5.1,
     13.1,
     12.8
    ]
   },
   {
    "id": "M1",
    "name": "M1",
    "role": "signal",
    "position": [
     3.6,
     5.8,
     -9
    ]
   },
   {
    "id": "M2",
    "name": "M2",
    "role": "signal",
    "position": [
     3.6,
     5.8,
     -6.5
    ]
   },
   {
    "id": "M3",
    "name": "M3",
    "role": "signal",
    "position": [
     3.6,
     5.8,
     -4
    ]
   },
   {
    "id": "M4",
    "name": "M4",
    "role": "signal",
    "position": [
     3.6,
     5.8,
     -1.5
    ]
   },
   {
    "id": "M5",
    "name": "M5",
    "role": "signal",
    "position": [
     3.6,
     5.8,
     1
    ]
   }
  ],
  "behaviour": {
   "model": "stepper-4",
   "in1": "IN1",
   "in2": "IN2",
   "in3": "IN3",
   "in4": "IN4",
   "vcc": "VCC",
   "gnd": "GND"
  }
 },
 {
  "file": "water-level-sensor.glb",
  "key": "water-level",
  "name": "Water level sensor",
  "group": "Sensors",
  "keywords": [
   "water",
   "liquid",
   "depth",
   "tank"
  ],
  "description": "Water level sensor: S rises as the water rises",
  "size": [
   67.7,
   5.5,
   20
  ],
  "pins": [
   {
    "id": "S",
    "name": "S",
    "role": "signal",
    "position": [
     33.9,
     4.3,
     -2.5
    ]
   },
   {
    "id": "VCC",
    "name": "+",
    "role": "power",
    "position": [
     33.9,
     4.3,
     0
    ]
   },
   {
    "id": "GND",
    "name": "-",
    "role": "ground",
    "position": [
     33.9,
     4.3,
     2.5
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "S",
   "what": "water level"
  },
  "legs": {
   "pins": [
    "S",
    "VCC",
    "GND"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "wheel-65mm.glb",
  "key": "wheel-65",
  "name": "Wheel 65 mm",
  "group": "Motion",
  "keywords": [
   "wheel",
   "tyre",
   "tire",
   "robot",
   "car"
  ],
  "description": "65 mm rubber wheel for a TT motor",
  "size": [
   65,
   65,
   26
  ],
  "pins": [],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "xiao-esp32c3.glb",
  "key": "xiao-c3",
  "name": "XIAO ESP32-C3",
  "group": "Boards",
  "keywords": [
   "esp32",
   "c3",
   "xiao",
   "board"
  ],
  "description": "XIAO-format ESP32-C3 board",
  "size": [
   21.6,
   13,
   20.2
  ],
  "pins": [
   {
    "id": "D0",
    "name": "D0",
    "role": "signal",
    "position": [
     6.6,
     0,
     -8.9
    ]
   },
   {
    "id": "D1",
    "name": "D1",
    "role": "signal",
    "position": [
     4,
     0,
     -8.9
    ]
   },
   {
    "id": "D2",
    "name": "D2",
    "role": "signal",
    "position": [
     1.5,
     0,
     -8.9
    ]
   },
   {
    "id": "D3",
    "name": "D3",
    "role": "signal",
    "position": [
     -1.1,
     0,
     -8.9
    ]
   },
   {
    "id": "D4",
    "name": "D4",
    "role": "signal",
    "position": [
     -3.6,
     0,
     -8.9
    ]
   },
   {
    "id": "D5",
    "name": "D5",
    "role": "signal",
    "position": [
     -6.1,
     0,
     -8.9
    ]
   },
   {
    "id": "D6",
    "name": "D6",
    "role": "signal",
    "position": [
     -8.7,
     0,
     -8.9
    ]
   },
   {
    "id": "5V",
    "name": "5V",
    "role": "power",
    "position": [
     6.6,
     0,
     8.9
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     4,
     0,
     8.9
    ]
   },
   {
    "id": "3V3",
    "name": "3V3",
    "role": "power",
    "position": [
     1.5,
     0,
     8.9
    ]
   },
   {
    "id": "D10",
    "name": "D10",
    "role": "signal",
    "position": [
     -1.1,
     0,
     8.9
    ]
   },
   {
    "id": "D9",
    "name": "D9",
    "role": "signal",
    "position": [
     -3.6,
     0,
     8.9
    ]
   },
   {
    "id": "D8",
    "name": "D8",
    "role": "signal",
    "position": [
     -6.1,
     0,
     8.9
    ]
   },
   {
    "id": "D7",
    "name": "D7",
    "role": "signal",
    "position": [
     -8.7,
     0,
     8.9
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 },
 {
  "file": "yl38-rain-module.glb",
  "key": "rain-board",
  "name": "Rain sensor board (YL-38)",
  "group": "Sensors",
  "keywords": [
   "rain",
   "water",
   "weather",
   "lm393"
  ],
  "description": "YL-38 comparator board for the rain plate: AO and DO",
  "size": [
   44.4,
   7.8,
   16
  ],
  "pins": [
   {
    "id": "VCC",
    "name": "VCC",
    "role": "power",
    "position": [
     22.2,
     4.3,
     -3.8
    ]
   },
   {
    "id": "GND",
    "name": "GND",
    "role": "ground",
    "position": [
     22.2,
     4.3,
     -1.3
    ]
   },
   {
    "id": "DO",
    "name": "DO",
    "role": "digital-out",
    "position": [
     22.2,
     4.3,
     1.3
    ]
   },
   {
    "id": "AO",
    "name": "AO",
    "role": "analog-out",
    "position": [
     22.2,
     4.3,
     3.8
    ]
   },
   {
    "id": "IN1",
    "name": "IN1",
    "role": "signal",
    "position": [
     -22.2,
     4.3,
     -1.3
    ]
   },
   {
    "id": "IN2",
    "name": "IN2",
    "role": "signal",
    "position": [
     -22.2,
     4.3,
     1.3
    ]
   }
  ],
  "behaviour": {
   "model": "analog-sensor",
   "vcc": "VCC",
   "gnd": "GND",
   "out": "AO",
   "what": "wetness"
  },
  "legs": {
   "pins": [
    "VCC",
    "GND",
    "DO",
    "AO"
   ],
   "dir": [
    1,
    0,
    0
   ],
   "depth": 6
  }
 },
 {
  "file": "yl83-rain-plate.glb",
  "key": "rain-plate",
  "name": "Rain plate (YL-83)",
  "group": "Sensors",
  "keywords": [
   "rain",
   "water",
   "weather"
  ],
  "description": "YL-83 rain plate: wire P1/P2 to the YL-38 board's IN1/IN2",
  "size": [
   59.3,
   5.5,
   40
  ],
  "pins": [
   {
    "id": "P1",
    "name": "P1",
    "role": "signal",
    "position": [
     29.7,
     4.3,
     -1.3
    ]
   },
   {
    "id": "P2",
    "name": "P2",
    "role": "signal",
    "position": [
     29.7,
     4.3,
     1.3
    ]
   }
  ],
  "behaviour": {
   "model": "none"
  }
 }
];

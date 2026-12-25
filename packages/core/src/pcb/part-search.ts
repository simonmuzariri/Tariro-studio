/**
 * Finding parts by the words people use. Every word has to match somewhere (a word's other names
 * count), and the closest names come first.
 */

/** Words people type, and what the libraries call it. */
const ALSO: Record<string, string[]> = {
  cap: ['capacitor'],
  caps: ['capacitor'],
  res: ['resistor'],
  pot: ['potentiometer'],
  opamp: ['operational amplifier', 'op-amp', 'op amp', 'opamp'],
  'op-amp': ['operational amplifier', 'op amp', 'opamp'],
  mosfet: ['mosfet', 'nmos', 'pmos', 'fet'],
  polarised: ['polarized', 'electrolytic'],
  electrolytic: ['polarized', 'electrolytic'],
  colour: ['color'],
  wifi: ['wi-fi', 'wlan', 'esp32', 'esp8266'],
  bluetooth: ['ble', 'bt'],
  'usb-c': ['usb_c', 'type-c', 'type c'],
  usbc: ['usb_c', 'type-c'],
  timer: ['timer', '555'],
  thermometer: ['temperature'],
  ldr: ['photoresistor', 'light dependent', 'r_photo'],
  photoresistor: ['r_photo', 'light dependent'],
  arduino: ['atmega328', 'arduino'],
  microcontroller: ['mcu', 'microcontroller'],
  socket: ['receptacle', 'socket'],
  plug: ['connector', 'header', 'plug'],
  pins: ['header', 'pin', 'conn_'],
  terminal: ['terminal', 'screw_terminal'],
  motor: ['motor', 'h-bridge'],
  crystal: ['crystal', 'xtal'],
  speaker: ['speaker', 'buzzer'],
  battery: ['battery', 'li-ion', 'lipo'],
  charger: ['charge', 'charger'],
  segment: ['segment', '7segment'],
};

export const searchWords = (query: string): string[] => query.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);

/** Whether a text has a word, or another name for it (a plural counts as its singular). */
function has(text: string, word: string): boolean {
  if (text.includes(word)) return true;
  if (ALSO[word]?.some((w) => text.includes(w))) return true;
  return word.length > 3 && word.endsWith('s') && has(text, word.slice(0, -1));
}

/**
 * How well a part answers the words: 0 when a word is missing, and more the closer its name is.
 * `rest` is everything else known about it (library, description, keywords).
 */
export function matchScore(words: string[], name: string, rest: string): number {
  if (!words.length) return 1;
  const n = name.toLowerCase();
  const r = rest.toLowerCase();
  let score = 0;
  for (const w of words) {
    if (n === w) score += 100;
    else if (n.startsWith(w)) score += 60;
    else if (n.includes(w)) score += 40;
    else if (has(n, w)) score += 30;
    else if (has(r, w)) score += 10;
    else return 0;
  }
  // Of two names that match alike, the plain one is the one usually meant.
  return score + 5 / (1 + n.length);
}

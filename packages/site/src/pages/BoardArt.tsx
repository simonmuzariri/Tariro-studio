/** A small drawing of a board, in its own colours (the project list on the home page). */
const LOOK: Record<string, { label: string; pcb: string; header: string }> = {
  tariro: { label: 'MALKON SMRS', pcb: '#1b4f86', header: '#2b6cb0' },
  'malkon-one': { label: 'MALKON 1', pcb: '#1f2226', header: '#d6342c' },
  'malkon-esp32s3': { label: 'MALKON ESP32', pcb: '#1f2226', header: '#2b6cb0' },
  'arduino-uno': { label: 'UNO', pcb: '#00777c', header: '#16181b' },
  'arduino-nano': { label: 'NANO', pcb: '#00777c', header: '#16181b' },
  'arduino-mega': { label: 'MEGA 2560', pcb: '#00777c', header: '#16181b' },
  'esp32-s3-devkitc-1': { label: 'ESP32-S3', pcb: '#1f2226', header: '#16181b' },
  pico: { label: 'PICO', pcb: '#1d6b3a', header: '#16181b' },
};

export function BoardArt({ board }: { board: string }) {
  const look = LOOK[board] ?? LOOK['tariro']!;
  return (
    <svg className="board-art" viewBox="0 0 160 100" aria-hidden="true">
      <rect x="14" y="12" width="132" height="76" rx="6" fill={look.pcb} />
      <rect x="34" y="16" width="96" height="7" rx="1.5" fill={look.header} />
      <rect x="46" y="77" width="84" height="7" rx="1.5" fill={look.header} />
      {Array.from({ length: 12 }, (_, i) => (
        <circle key={`t${i}`} cx={38 + i * 8} cy="19.5" r="1.3" fill="#d6b25e" />
      ))}
      {Array.from({ length: 10 }, (_, i) => (
        <circle key={`b${i}`} cx={50 + i * 8.2} cy="80.5" r="1.3" fill="#d6b25e" />
      ))}
      <rect x="68" y="36" width="44" height="24" rx="2" fill="#16181b" />
      <rect x="22" y="34" width="18" height="14" rx="2" fill="#c9cdd3" />
      <circle cx="24" cy="80" r="4" fill="rgb(0 0 0 / 0.35)" stroke="#d6b25e" strokeWidth="1.2" />
      <circle cx="136" cy="22" r="4" fill="rgb(0 0 0 / 0.35)" stroke="#d6b25e" strokeWidth="1.2" />
      <text x="90" y="70" textAnchor="middle" fill="rgb(255 255 255 / 0.85)" fontFamily="JetBrains Mono Variable, monospace" fontSize="7" letterSpacing="0.5">
        {look.label}
      </text>
    </svg>
  );
}

export const BOARD_NAMES: Record<string, string> = {
  tariro: 'Malkon SMRS',
  'malkon-one': 'Malkon One',
  'malkon-esp32s3': 'Malkon ESP32',
  'arduino-uno': 'Arduino Uno',
  'arduino-nano': 'Arduino Nano',
  'arduino-mega': 'Arduino Mega',
  'esp32-s3-devkitc-1': 'ESP32-S3 DevKitC',
  pico: 'Raspberry Pi Pico',
};

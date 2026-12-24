/** People and codes in Tariro Online: initials avatars and class codes as keycaps. */

/** Initials on a muted colour picked from the name: the same person looks the same everywhere. */
const AVATAR_TINTS = ['#c2410c', '#0f766e', '#7c3aed', '#b45309', '#1d4ed8', '#be123c', '#4d7c0f', '#0e7490'];
export function Avatar({ name, display, size = 32 }: { name: string; display: string; size?: number }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const words = display.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : display.slice(0, 2)).toUpperCase();
  return (
    <span className="ol-avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: AVATAR_TINTS[h % AVATAR_TINTS.length] }} aria-hidden="true">
      {initials}
    </span>
  );
}

/** The class code as keycaps, easy to read out to a room. */
export function Keycaps({ code, testid, small }: { code: string; testid?: string; small?: boolean }) {
  return (
    <span className={`ol-keycaps${small ? ' small' : ''}`} data-testid={testid} aria-label={`Class code ${code.split('').join(' ')}`}>
      {code.split('').map((ch, i) => (
        <kbd key={i}>{ch}</kbd>
      ))}
    </span>
  );
}

/** People and codes in Tariro Online: profile pictures and class codes as keycaps. */
import { Profile } from '../ui/icons';

/** The placeholder for a person's profile picture (there are no pictures yet); hover shows who it is. */
export function Avatar({ display, size = 32 }: { display: string; size?: number }) {
  return (
    <span className="ol-avatar" style={{ width: size, height: size }} title={display} aria-hidden="true">
      {/* The icon without its margin: its ring is the edge of the picture. */}
      <Profile viewBox="2 2 20 20" width={size} height={size} />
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

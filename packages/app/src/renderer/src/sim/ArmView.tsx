import type { Part, PartState } from '@tariro-studio/core';

/**
 * The robotic arm (Phase 7g), drawn from its five servos' angles: a side view of shoulder, elbow,
 * wrist and gripper, and the base's turn from above. 90° is each joint's middle.
 */
export function ArmView({ parts, state }: { parts: Part[]; state: Record<string, PartState> }) {
  const joint = (i: number) => parts.find((p) => p.id === `arm:${i}`);
  if (![0, 1, 2, 3, 4].some((i) => joint(i))) return null;
  const angle = (i: number) => (joint(i) ? (state[`arm:${i}`]?.angle ?? 90) : 90);
  const [base, shoulder, elbow, wrist, grip] = [0, 1, 2, 3, 4].map(angle) as [number, number, number, number, number];
  const rad = (d: number) => (d * Math.PI) / 180;
  // Side view: the shoulder at 90° stands upright; each further joint bends from the one before.
  const links = [
    // Short enough that the arm upright, gripper included, stays inside the picture.
    [shoulder, 62],
    [shoulder + (elbow - 90), 50],
    [shoulder + (elbow - 90) + (wrist - 90), 24],
  ] as const;
  let x = 110;
  let y = 170;
  const pts: Array<[number, number]> = [[x, y]];
  for (const [a, len] of links) {
    x += Math.cos(rad(a)) * len;
    y -= Math.sin(rad(a)) * len;
    pts.push([x, y]);
  }
  const tipA = links[2][0];
  const open = Math.min(Math.max(grip / 180, 0), 1) * 10 + 2;
  const finger = (side: 1 | -1) => {
    const nx = -Math.sin(rad(tipA)) * open * side;
    const ny = -Math.cos(rad(tipA)) * open * side;
    return `M ${x + nx} ${y + ny} l ${Math.cos(rad(tipA)) * 14} ${-Math.sin(rad(tipA)) * 14}`;
  };
  return (
    <figure className="sim-arm" data-testid="sim-arm" data-angles={[base, shoulder, elbow, wrist, grip].map((a) => Math.round(a)).join(',')}>
      <svg viewBox="0 0 320 200" role="img" aria-label={`Robotic arm: base ${Math.round(base)}°, shoulder ${Math.round(shoulder)}°, elbow ${Math.round(elbow)}°, wrist ${Math.round(wrist)}°, gripper ${Math.round(grip)}°`}>
        <rect x="70" y="170" width="80" height="14" rx="3" className="arm-base" />
        <polyline points={pts.map((p) => p.join(',')).join(' ')} className="arm-link" />
        {pts.slice(0, 3).map(([px, py], i) => (
          <circle key={i} cx={px} cy={py} r="6" className="arm-joint" />
        ))}
        <path d={`${finger(1)} ${finger(-1)}`} className="arm-finger" />
        {/* The base's turn, seen from above. */}
        <circle cx="270" cy="60" r="34" className="arm-dial" />
        <line x1="270" y1="60" x2={270 + Math.cos(rad(base)) * 30} y2={60 - Math.sin(rad(base)) * 30} className="arm-link" />
        <text x="270" y="112" textAnchor="middle" className="arm-label">
          base {Math.round(base)}°
        </text>
      </svg>
      <figcaption>
        shoulder {Math.round(shoulder)}° · elbow {Math.round(elbow)}° · wrist {Math.round(wrist)}° · gripper {Math.round(grip)}°
      </figcaption>
    </figure>
  );
}

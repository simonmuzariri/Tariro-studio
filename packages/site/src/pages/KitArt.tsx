import { useState } from 'react';
import type { Product } from '../data/kits';

/** Short silkscreen names for parts. */
const SHORT: Array<[RegExp, string]> = [
  [/LED/i, 'LED'],
  [/buzzer/i, 'BZ1'],
  [/button/i, 'SW'],
  [/LDR|light sensor/i, 'LDR'],
  [/rain/i, 'RAIN'],
  [/soil/i, 'SOIL'],
  [/IR sensor/i, 'IR'],
  [/sound/i, 'MIC'],
  [/water level/i, 'H2O'],
  [/7-segment/i, '7SEG'],
  [/LCD/i, 'LCD'],
  [/traffic/i, 'TL'],
  [/potentiometer/i, 'POT'],
  [/DHT11/i, 'DHT11'],
  [/shield/i, 'SHIELD'],
  [/DC geared/i, 'M1 M2'],
  [/servo driver|PCA9685/i, 'PCA9685'],
  [/servos/i, 'SERVO'],
  [/arm/i, 'ARM'],
  [/ultrasonic/i, 'HC-SR04'],
  [/colour/i, 'TCS3200'],
  [/MPU6050/i, 'MPU6050'],
  [/HM10/i, 'HM10'],
  [/ESP32/i, 'ESP32'],
  [/relay/i, 'RELAY'],
  [/PIR/i, 'PIR'],
  [/pump/i, 'PUMP'],
  [/OLED/i, 'OLED'],
  [/ATmega328P/i, '328P'],
  [/TB6612/i, 'TB6612'],
  [/IR receiver/i, 'IR RX'],
  [/ESP-01/i, 'ESP-01'],
];
const short = (item: string) => SHORT.find(([re]) => re.test(item))?.[1] ?? item.slice(0, 6).toUpperCase();

/**
 * A product's picture, drawn as a circuit board with its parts printed in white silkscreen: honest
 * (there are no product photos yet) and in the site's own language. Replace with photos when there are.
 */
export function KitArt({ product, large = false }: { product: Product; large?: boolean }) {
  const [noPhoto, setNoPhoto] = useState(false);
  if (product.photo && !noPhoto) {
    return (
      <div className="kit-art photo">
        <img onError={() => setNoPhoto(true)} src={product.photo} alt={product.kind === 'kit' ? `${product.name}: everything in the box` : product.kind === 'board' ? `The ${product.name} board` : product.name} loading="lazy" decoding="async" />
      </div>
    );
  }
  const parts = product.contents.map((c) => short(c.item)).filter((v, i, a) => a.indexOf(v) === i).slice(0, large ? 12 : 8);
  const cols = 4;
  const rows = Math.ceil(parts.length / cols);
  const W = 400;
  const H = 250;
  const padX = 36;
  const padY = 42;
  const cw = (W - padX * 2) / cols;
  const ch = Math.min(64, (H - padY * 2) / Math.max(rows, 1));
  // Kits are green boards, boards are blue like most microcontroller boards, add-ons are matte black.
  const [fill, hole] = product.kind === 'board' ? ['#1b4f86', '#123a63'] : product.kind === 'add-on' ? ['#24272c', '#16181b'] : ['#135c3b', '#0d3f29'];
  return (
    <div className="kit-art" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id={`grid-${product.id}`} width="10" height="10" patternUnits="userSpaceOnUse">
            <circle cx="5" cy="5" r="0.8" fill="rgb(242 245 239 / 0.12)" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill={fill} />
        <rect width={W} height={H} fill={`url(#grid-${product.id})`} />
        {/* Board edge and mounting holes */}
        <rect x="12" y="12" width={W - 24} height={H - 24} rx="10" fill="none" stroke="rgb(242 245 239 / 0.5)" strokeWidth="1.2" />
        {[
          [24, 24],
          [W - 24, 24],
          [24, H - 24],
          [W - 24, H - 24],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="5" fill={hole} stroke="#d6b25e" strokeWidth="2" />
        ))}
        {/* Traces */}
        <path d={`M${padX} ${H - 30} H${W - padX - 40} l14 -14 H${W - padX}`} fill="none" stroke="rgb(214 178 94 / 0.55)" strokeWidth="2" />
        <path d={`M${padX + 20} 30 H${W / 2} l10 10 H${W - padX - 10}`} fill="none" stroke="rgb(214 178 94 / 0.4)" strokeWidth="2" />
        {parts.map((p, i) => {
          const x = padX + (i % cols) * cw + 6;
          const y = padY + Math.floor(i / cols) * ch + 4;
          const w = cw - 12;
          const h = ch - 14;
          return (
            <g key={p}>
              <rect x={x} y={y} width={w} height={h} rx="4" fill="none" stroke="#f2f5ef" strokeWidth="1.2" />
              <circle cx={x + 6} cy={y + 6} r="1.8" fill="#f2f5ef" />
              <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fill="#f2f5ef" fontFamily="JetBrains Mono Variable, monospace" fontSize={p.length > 6 ? 10 : 12} fontWeight="500">
                {p}
              </text>
            </g>
          );
        })}
        <text x={W - 28} y={H - 34} textAnchor="end" fill="rgb(242 245 239 / 0.75)" fontFamily="JetBrains Mono Variable, monospace" fontSize="10">
          {product.name.replace(/^Tariro /, '').toUpperCase()}
        </text>
      </svg>
    </div>
  );
}

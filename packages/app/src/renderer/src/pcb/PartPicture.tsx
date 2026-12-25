/** The realistic picture of a part: the one shipped with the app, else made here from its 3D body, else an outline. */
import { useEffect, useRef, useState } from 'react';
import { pickerParts, standardFootprint } from '@tariro-studio/core';
import { Cpu } from '../ui/icons';
import { usePartPicture } from './partPictures';

const files = import.meta.glob<string>('../assets/pcb/parts/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
const shipped = new Map(Object.entries(files).map(([k, v]) => [k.slice(k.lastIndexOf('/') + 1, -5), v]));
const byLook = new Map(pickerParts(true).map((p) => [`${p.footprint}|${p.value}`, p.id]));

export default function PartPicture({ footprint: named, value, id }: { footprint: string; value: string; /** A part of the picker (common-parts.ts). */ id?: string }) {
  const footprint = standardFootprint(named);
  const ready = shipped.get(id ?? byLook.get(`${footprint}|${value}`) ?? '');
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  // Only what has been scrolled into view is made.
  useEffect(() => {
    const el = ref.current;
    if (!el || ready || seen) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ready, seen]);
  const made = usePartPicture(!ready && seen && footprint ? { footprint, value } : null);
  const src = ready ?? made;
  return (
    <span className="pcb-pic" ref={ref} aria-hidden="true">
      {src ? (
        <img src={src} alt="" draggable={false} />
      ) : /^Mounting|MountingHole/.test(footprint) ? (
        <svg viewBox="0 0 24 24" className="pcb-pic-hole">
          <circle cx="12" cy="12" r="7" />
        </svg>
      ) : (
        <Cpu className="icon" />
      )}
    </span>
  );
}

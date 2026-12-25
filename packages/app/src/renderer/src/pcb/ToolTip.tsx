/** What the tool in hand does, in a line under its options. It can be put away, and comes back the same way. */
import { useState } from 'react';
import { Info, X } from '../ui/icons';

const KEY = 'tariro.pcb.tips';

export default function ToolTip({ text }: { text: string }) {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) !== 'off');
  const set = (v: boolean) => {
    setOn(v);
    localStorage.setItem(KEY, v ? 'on' : 'off');
  };
  return on ? (
    <p className="sch-tip">
      <span>{text}</span>
      <button type="button" onClick={() => set(false)} aria-label="Hide the tips">
        <X className="icon sm" />
      </button>
    </p>
  ) : (
    <button type="button" className="sch-tip-show" onClick={() => set(true)} aria-label="Show a tip about this tool" data-tip="How this tool works">
      <Info className="icon sm" />
    </button>
  );
}

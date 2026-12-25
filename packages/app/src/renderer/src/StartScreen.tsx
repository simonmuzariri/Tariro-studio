import { useEffect, useRef } from 'react';
import pcbIcon from './assets/pcb/pcb-designer.png';
import { Blocks, CircuitBoard, Code, Drone, FileCode2, FolderOpen, History, Palette, X, type IconType } from './ui/icons';

/** The environment to work in: each shows only its own modes. */
export type StartChoice = 'blocks' | 'cpp' | 'python' | 'drone';
/** What a card on the start page opens: an environment, Blocks straight into Stage mode, or the PCB Designer. */
export type StartCard = StartChoice | 'stage' | 'pcb';

interface Card {
  id: StartCard;
  Icon: IconType;
  title: string;
  text: string;
  /** The card's tile colour (a hue of Tariro's palette). */
  tone: string;
  /** A picture used as the whole tile, in place of the icon. */
  image?: string;
}

const GROUPS: Array<{ title: string; cards: Card[] }> = [
  {
    title: 'Block coding',
    cards: [
      { id: 'blocks', Icon: Blocks, title: 'Blocks', text: 'Program the board, the robot and circuits on the workbench, then upload it.', tone: 'red' },
      { id: 'stage', Icon: Palette, title: 'Stage', text: 'Make games and stories with sprites, sounds, AI vision and the board.', tone: 'violet' },
    ],
  },
  {
    title: 'Text coding',
    cards: [
      { id: 'cpp', Icon: Code, title: 'C++', text: 'Write Arduino C++ for the board, and try it in the simulator.', tone: 'blue' },
      { id: 'python', Icon: FileCode2, title: 'Python', text: 'Write Python on this computer, with the board through the tariro module.', tone: 'green' },
    ],
  },
  {
    title: 'More',
    cards: [
      { id: 'drone', Icon: Drone, title: 'Drones', text: 'Program a drone with blocks; fly it in the simulator or a real Tello.', tone: 'amber' },
      { id: 'pcb', Icon: CircuitBoard, image: pcbIcon, title: 'PCB Designer', text: 'Draw a schematic, lay out and route its circuit board, and make its files.', tone: 'green' },
    ],
  },
];

/** On a phone or tablet (no Electron), what differs from the computer. */
const ON_DEVICE: Partial<Record<StartCard, string>> = {
  python: 'Write and run Python on this device.',
  drone: 'Program a drone with blocks and fly it in the simulator.',
};
const onDevice = () => document.documentElement.dataset['platform'] === 'mobile';

interface Props {
  onChoose(card: StartCard): void;
  /** Keep the project and the environment as they are. */
  onContinue(): void;
  onOpen(): void;
  /** Opened from Home (it can be closed to go back to what you were doing). */
  fromHome?: boolean;
}

/** The start page: what to work with. Shown when the app opens, and from Home. */
export function StartScreen({ onChoose, onContinue, onOpen, fromHome = false }: Props) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    if (!fromHome) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onContinue();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [fromHome, onContinue]);
  return (
    <div className="modal-backdrop start-backdrop">
      <section className="modal start-screen" role="dialog" aria-modal="true" aria-labelledby="start-title" data-testid="start-screen">
        <header className="start-head">
          <h2 id="start-title">What would you like to do?</h2>
          {fromHome && (
            <button type="button" className="start-close" onClick={onContinue} aria-label="Close" data-testid="start-close">
              <X className="icon" />
            </button>
          )}
        </header>
        <div className="start-body">
          {GROUPS.map((g, gi) => (
            <section key={g.title} className="start-group" aria-label={g.title}>
              <h3>{g.title}</h3>
              <div className="start-cards">
                {g.cards.map(({ id, Icon, image, title, text, tone }, i) => (
                  <button key={id} ref={gi === 0 && i === 0 ? first : undefined} type="button" className={`start-card tone-${tone}`} onClick={() => onChoose(id)} data-testid={`start-${id}`}>
                    <span className={`start-tile${image ? ' image' : ''}`} aria-hidden="true">
                      {image ? <img src={image} alt="" /> : <Icon className="icon" />}
                    </span>
                    <span className="start-words">
                      <b>{title}</b>
                      <span>{(onDevice() && ON_DEVICE[id]) || text}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          <div className="start-more">
            <button type="button" className="btn ghost" onClick={onContinue} data-testid="start-continue">
              <History className="icon" aria-hidden="true" />
              {fromHome ? 'Back to what I was doing' : 'Carry on where I left off'}
            </button>
            <button type="button" className="btn ghost" onClick={onOpen} data-testid="start-open">
              <FolderOpen className="icon" aria-hidden="true" />
              Open a project…
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

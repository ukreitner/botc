// Pass-the-phone character hand-out. Each player taps their own name, then
// holds to reveal; the grimoire is never visible.
import { useRef, useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import type { Game, Seat } from '../../engine/types';
import { makeLookup } from '../../engine/data';
import { update } from '../../engine/game';
import { commit } from '../../store';
import { useOverlay } from '../nav';
import { Token } from '../kit';
import { buzz } from '../feedback';

export function HandOut({ game, open, onClose }: { game: Game; open: boolean; onClose: () => void }) {
  // Locked: Back/Escape must not drop a player into the grimoire; the storyteller holds to exit.
  useOverlay(open, onClose, { locked: true });
  const [current, setCurrent] = useState<Seat | null>(null);
  const [revealed, setRevealed] = useState(false);
  const lookup = makeLookup(game.script);
  const seen = (game.memory['setup:seen'] as string[] | undefined) ?? [];
  if (!open) return null;

  const markSeen = (id: string) => {
    if (seen.includes(id)) return;
    commit(update(game, (d) => (d.memory['setup:seen'] = [...seen, id])), { undoable: false });
  };

  if (current) {
    const shown = lookup(current.perceived ?? current.character ?? '');
    return (
      <div className="handout" role="dialog" aria-modal aria-label="Hand out characters">
        <div className="handout-top">
          <div className="label">This is for</div>
          <div className="handout-name">{current.name}</div>
        </div>
        {revealed ? (
          <div className="handout-reveal">
            <div className="card-title" style={{ fontSize: 30 }}>
              You are
            </div>
            <Token c={shown} size={220} />
            <div className="handout-ability">{shown?.ability}</div>
          </div>
        ) : (
          <button
            className="handout-cover"
            onClick={() => {
              setRevealed(true);
              markSeen(current.id);
              buzz(20);
            }}
          >
            <Eye size={40} />
            <div>Tap to see your character</div>
            <div className="small muted">Make sure nobody else can see the screen.</div>
          </button>
        )}
        <div className="handout-foot">
          <button
            className="btn big block"
            onClick={() => {
              setRevealed(false);
              setCurrent(null);
            }}
          >
            <EyeOff size={18} /> {revealed ? 'Hide & pass the phone back' : 'Not me — go back'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="handout" role="dialog" aria-modal aria-label="Hand out characters">
      <div className="handout-top">
        <h2 style={{ fontSize: 26 }}>Who are you?</h2>
        <div className="small muted">Tap your name to see your character in private.</div>
      </div>
      <div className="handout-grid">
        {game.seats.map((s) => (
          <button key={s.id} className={`handout-player ${seen.includes(s.id) ? 'seen' : ''}`} disabled={!s.character} onClick={() => setCurrent(s)}>
            {s.name}
            {seen.includes(s.id) && <Check size={16} />}
          </button>
        ))}
      </div>
      <div className="handout-foot">
        <HoldButton onDone={onClose}>Storyteller: hold to return to the grimoire</HoldButton>
      </div>
    </div>
  );
}

/** A button that must be held for a moment — keeps players out of the grimoire. */
function HoldButton({ onDone, children }: { onDone: () => void; children: React.ReactNode }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = () => {
    setHolding(true);
    timer.current = setTimeout(() => {
      setHolding(false);
      buzz(20);
      onDone();
    }, 900);
  };
  const stop = () => {
    setHolding(false);
    if (timer.current) clearTimeout(timer.current);
  };
  return (
    <button className={`btn big block hold-btn ${holding ? 'holding' : ''}`} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}>
      <span className="hold-fill" />
      <span style={{ position: 'relative' }}>{children}</span>
    </button>
  );
}

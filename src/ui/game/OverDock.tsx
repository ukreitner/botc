import { RotateCcw, Users } from 'lucide-react';
import type { Game } from '../../engine/types';
import { useApp } from '../../store';
import { useNav } from '../nav';

export function OverDock({ game }: { game: Game }) {
  const undo = useApp((s) => s.undo);
  const go = useNav((s) => s.go);
  const p = game.phase.kind === 'over' ? game.phase : null;
  const days = Math.max(0, ...game.executions.map((e) => e.day), ...game.deaths.map((d) => d.n));
  return (
    <div className="dock-scroll">
      <div className={`over-banner ${p?.winner ?? ''}`}>
        <div className="over-title">{p?.winner ? `${p.winner === 'good' ? 'Good' : 'Evil'} wins` : 'Game over'}</div>
        <div className="small">{p?.reason}</div>
      </div>
      <div className="small muted center" style={{ margin: '8px 0 14px' }}>
        {days} day{days === 1 ? '' : 's'} · {game.deaths.length} death{game.deaths.length === 1 ? '' : 's'} · {game.executions.length} execution{game.executions.length === 1 ? '' : 's'}
      </div>
      <div className="col" style={{ gap: 8 }}>
        <button
          className="btn primary big block"
          onClick={() => {
            useNav.setState({ newGamePreset: { script: game.script, names: game.seats.filter((s) => !s.isTraveller).map((s) => s.name) } });
            go('new');
          }}
        >
          <Users size={18} /> Same players, new game
        </button>
        <button className="btn block" onClick={() => go('new')}>
          New setup
        </button>
        <button className="btn ghost block" onClick={undo}>
          <RotateCcw size={16} /> Undo the ending
        </button>
      </div>
    </div>
  );
}

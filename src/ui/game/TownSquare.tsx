// Public view: names, life, ghost votes, today's nominations. Nothing secret.
import type { Game } from '../../engine/types';
import { useOverlay } from '../nav';
import { layout, useSize } from '../Grimoire';
import { X, Vote, UserRound } from 'lucide-react';
import { phaseLabel, voteCount, voteThreshold } from '../../engine/game';
import { makeLookup } from '../../engine/data';
import { CharArt } from '../kit';

export function TownSquare({ game, open, onClose }: { game: Game; open: boolean; onClose: () => void }) {
  useOverlay(open, onClose);
  // Mount the view only while open, so the circle measures its real size.
  return open ? <TownView game={game} onClose={onClose} /> : null;
}

function TownView({ game, onClose }: { game: Game; onClose: () => void }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const lookup = makeLookup(game.script);
  const { token, pos } = layout(game.seats.length, w, h, true);
  const day = game.phase.kind === 'day' ? game.phase.n : -1;
  const noms = game.nominations.filter((n) => n.day === day && n.closed);
  const alive = game.seats.filter((s) => !s.dead).length;
  return (
    <div className="town" role="dialog" aria-modal aria-label="Town square">
      <div className="town-top">
        <div>
          <div className="phase-name" style={{ fontSize: 22 }}>
            {phaseLabel(game)}
          </div>
          <div className="small muted">
            {alive} alive · {voteThreshold(game)} votes to execute · {game.seats.filter((s) => !s.dead || s.ghostVote).length} votes
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <X />
        </button>
      </div>
      <div ref={ref} className="grimoire">
        {w > 0 &&
          game.seats.map((s, i) => (
            <div key={s.id} className={`town-seat ${s.dead ? 'dead' : ''}`} style={{ left: pos[i].x - token / 2, top: pos[i].y - token / 2, width: token, height: token }}>
              <div className="town-disc">{s.isTraveller && s.character ? <CharArt c={lookup(s.character)} size={token * 0.7} /> : <span>{/^Player \d+$/i.test(s.name) ? i + 1 : <UserRound size={token * 0.36} strokeWidth={1.6} />}</span>}</div>
              <div className="grim-name" style={{ justifyContent: 'center' }}>
                {s.name}
              </div>
              {s.dead && s.ghostVote && (
                <div className="ghost-vote">
                  <Vote size={14} />
                </div>
              )}
            </div>
          ))}
        {w > 0 && (
          <div className="grim-center" style={{ left: w / 2, top: h / 2 }}>
            {game.fabled.length > 0 && (
              <div className="row" style={{ gap: 4 }}>
                {game.fabled.map((f) => (
                  <div key={f} className="center-token">
                    <CharArt c={lookup(f)} size={30} />
                  </div>
                ))}
              </div>
            )}
            {noms.map((n) => (
              <div key={n.id} className="small">
                {game.seats.find((s) => s.id === n.nominee)?.name}: <b>{voteCount(n)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

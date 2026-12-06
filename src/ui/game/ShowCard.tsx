// Full-screen card for showing a player something across the table.
// Hides the grimoire completely; tap anywhere to close.
import { useEffect } from 'react';
import type { Card, Game } from '../../engine/types';
import { makeLookup } from '../../engine/data';
import { useGameUI } from '../gameUi';
import { useOverlay } from '../nav';
import { Token } from '../kit';
import { update, recordShown } from '../../engine/game';
import { commit } from '../../store';
import { buzz } from '../feedback';

export const CARD_TITLE: Record<Card['kind'], string> = {
  youAre: 'You are',
  thisPlayerIs: 'This player is',
  thisCharacterSelectedYou: 'This character selected you',
  theseAreYourMinions: 'These are your minions',
  thisIsTheDemon: 'This is the Demon',
  bluffs: 'These characters are not in play',
  youAreGood: 'You are good',
  youAreEvil: 'You are evil',
  number: '',
  yes: '',
  no: '',
  characters: '',
  custom: '',
};

export function ShowCard({ game }: { game: Game }) {
  const state = useGameUI((s) => s.card);
  const close = () => useGameUI.setState({ card: null });
  useOverlay(!!state, close);
  useEffect(() => {
    if (state) buzz(15);
  }, [state]);
  if (!state) return null;
  return (
    <div
      className="showcard"
      role="dialog"
      aria-modal
      aria-label="Card for a player"
      onClick={() => {
        // Log what was shown (Smuggler/Widow replays, game history).
        if (state.seatId && game.phase.kind === 'night' && state.card.kind !== 'youAre') {
          commit(update(game, (d) => recordShown(d, state.seatId!, state.stepId ?? 'manual', state.card)), { undoable: false });
        }
        close();
      }}
    >
      <CardFace game={game} card={state.card} />
      <div className="showcard-hint">tap to close</div>
    </div>
  );
}

export function CardFace({ game, card, small }: { game: Game; card: Card; small?: boolean }) {
  const lookup = makeLookup(game.script);
  const chars = (card.characters ?? []).map((id) => lookup(id)).filter(Boolean);
  const players = (card.players ?? []).map((id) => game.seats.find((s) => s.id === id)?.name ?? '?');
  const title = CARD_TITLE[card.kind];
  const tokenSize = small ? 70 : chars.length > 2 ? 120 : chars.length === 2 ? 150 : 210;
  return (
    <div className={`card-face kind-${card.kind} ${small ? 'small' : ''}`}>
      {title && <div className="card-title">{title}</div>}
      {card.kind === 'number' && <div className="card-number">{card.number}</div>}
      {card.kind === 'yes' && <div className="card-yesno yes">YES</div>}
      {card.kind === 'no' && <div className="card-yesno no">NO</div>}
      {card.kind === 'youAreGood' && <div className="card-align good" />}
      {card.kind === 'youAreEvil' && <div className="card-align evil" />}
      {chars.length > 0 && (
        <div className="card-tokens">
          {chars.map((c) => (
            <div key={c!.id} className="col" style={{ alignItems: 'center', gap: 6 }}>
              <Token c={c} size={tokenSize} />
            </div>
          ))}
        </div>
      )}
      {players.length > 0 && <div className="card-players">{players.join(' · ')}</div>}
      {card.text && <div className="card-text">{card.text}</div>}
    </div>
  );
}

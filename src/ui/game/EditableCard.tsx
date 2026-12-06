// The computed answer as an editable card: the storyteller taps any token,
// player, number or yes/no to change it. The suggestion is only a start.
import { useState } from 'react';
import { Eye, Minus, Pencil, Plus, RotateCcw } from 'lucide-react';
import type { Card, Game } from '../../engine/types';
import { makeLookup } from '../../engine/data';
import { Sheet, Token } from '../kit';
import { CharacterPickerSheet, PlayerList } from './pickers';

const TITLE: Partial<Record<Card['kind'], string>> = {
  youAre: 'You are',
  thisPlayerIs: 'This player is',
  thisCharacterSelectedYou: 'This character selected you',
  theseAreYourMinions: 'These are your minions',
  thisIsTheDemon: 'This is the Demon',
  bluffs: 'These characters are not in play',
  youAreGood: 'You are good',
  youAreEvil: 'You are evil',
};

export function EditableCard({ game, card, edited, onChange, onReset, onShow }: { game: Game; card: Card; edited: boolean; onChange: (c: Card) => void; onReset: () => void; onShow: (c: Card) => void }) {
  const lookup = makeLookup(game.script);
  const [charSlot, setCharSlot] = useState<number | null>(null);
  const [playerSlot, setPlayerSlot] = useState<number | null>(null);
  const chars = card.characters ?? [];
  const players = card.players ?? [];
  const current = charSlot !== null ? lookup(chars[charSlot]) : undefined;
  // Offer the same team first (a "false evil token" swaps for another evil one), then everything else.
  const charIds = (() => {
    const all = game.script.characters;
    if (!current) return all;
    const evil = current.team === 'minion' || current.team === 'demon';
    const same = all.filter((id) => {
      const t = lookup(id)?.team;
      return evil ? t === 'minion' || t === 'demon' : t === current.team;
    });
    return [...same, ...all.filter((id) => !same.includes(id))];
  })();

  return (
    <div className={`edit-card ${edited ? 'edited' : ''}`}>
      {TITLE[card.kind] && <div className="edit-card-title">{TITLE[card.kind]}</div>}
      {card.kind === 'number' && (
        <div className="row edit-number">
          <button className="icon-btn" aria-label="One less" onClick={() => onChange({ ...card, number: Math.max(0, (card.number ?? 0) - 1) })}>
            <Minus size={18} />
          </button>
          <div className="card-number">{card.number}</div>
          <button className="icon-btn" aria-label="One more" onClick={() => onChange({ ...card, number: (card.number ?? 0) + 1 })}>
            <Plus size={18} />
          </button>
        </div>
      )}
      {(card.kind === 'yes' || card.kind === 'no') && (
        <div className="segmented" style={{ alignSelf: 'center' }}>
          <button className={card.kind === 'yes' ? 'on' : ''} onClick={() => onChange({ ...card, kind: 'yes' })}>
            YES
          </button>
          <button className={card.kind === 'no' ? 'on' : ''} onClick={() => onChange({ ...card, kind: 'no' })}>
            NO
          </button>
        </div>
      )}
      {chars.length > 0 && (
        <div className="edit-tokens">
          {chars.map((id, i) => (
            <button key={`${id}-${i}`} className="edit-token" onClick={() => setCharSlot(i)} aria-label={`Change ${lookup(id)?.name ?? id}`}>
              <Token c={lookup(id)} size={64} />
              <span className="edit-pencil">
                <Pencil size={11} />
              </span>
            </button>
          ))}
        </div>
      )}
      {players.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          {players.map((id, i) => (
            <button key={`${id}-${i}`} className="chip on" onClick={() => setPlayerSlot(i)} aria-label={`Change ${game.seats.find((s) => s.id === id)?.name ?? 'player'}`}>
              {game.seats.find((s) => s.id === id)?.name ?? '?'} <Pencil size={11} />
            </button>
          ))}
        </div>
      )}
      {card.text && <div className="small center">{card.text}</div>}
      <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
        <button className="btn small" onClick={() => onShow(card)}>
          <Eye size={15} /> Show
        </button>
        {edited && (
          <button className="btn small ghost" onClick={onReset}>
            <RotateCcw size={14} /> Suggested
          </button>
        )}
      </div>

      <CharacterPickerSheet
        open={charSlot !== null}
        onClose={() => setCharSlot(null)}
        title={current ? `Instead of ${current.name}` : 'Choose a character'}
        game={game}
        ids={charIds}
        allowAll
        onPick={(id) => {
          const next = [...chars];
          next[charSlot!] = id;
          onChange({ ...card, characters: next });
        }}
      />
      <Sheet open={playerSlot !== null} onClose={() => setPlayerSlot(null)} title="Show a different player">
        <PlayerList
          game={game}
          selected={playerSlot !== null ? [players[playerSlot]] : []}
          max={1}
          onChange={(ids) => {
            // Tapping the player already shown just keeps them.
            if (!ids[0]) return setPlayerSlot(null);
            const next = [...players];
            next[playerSlot!] = ids[0];
            onChange({ ...card, players: next });
            setPlayerSlot(null);
          }}
        />
      </Sheet>
    </div>
  );
}

/** When the storyteller swapped a shown player, move that player's reminders too (Washerwoman's Townsfolk/Wrong...). */
export function remapPlayers(from: Card | undefined, to: Card | undefined): Map<string, string> {
  const m = new Map<string, string>();
  (from?.players ?? []).forEach((id, i) => {
    const n = to?.players?.[i];
    if (n && n !== id) m.set(id, n);
  });
  return m;
}

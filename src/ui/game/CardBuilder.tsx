// Build any card to show a player: number, yes/no, character(s), players, text.
import { useState } from 'react';
import type { Card, CardKind, Game } from '../../engine/types';
import { makeLookup } from '../../engine/data';
import { Sheet } from '../kit';
import { CharacterGrid, PlayerList } from './pickers';
import { CARD_TITLE, CardFace } from './ShowCard';

const KINDS: { kind: CardKind; label: string }[] = [
  { kind: 'number', label: 'Number' },
  { kind: 'yes', label: 'Yes' },
  { kind: 'no', label: 'No' },
  { kind: 'youAre', label: 'You are' },
  { kind: 'thisPlayerIs', label: 'This player is' },
  { kind: 'thisCharacterSelectedYou', label: 'Selected you' },
  { kind: 'characters', label: 'Characters' },
  { kind: 'youAreGood', label: 'You are good' },
  { kind: 'youAreEvil', label: 'You are evil' },
  { kind: 'custom', label: 'Text' },
];

export function CardBuilder({ game, open, onClose, onShow }: { game: Game; open: boolean; onClose: () => void; onShow: (c: Card) => void }) {
  const [kind, setKind] = useState<CardKind>('number');
  const [num, setNum] = useState(0);
  const [chars, setChars] = useState<string[]>([]);
  const [players, setPlayers] = useState<string[]>([]);
  const [text, setText] = useState('');
  const lookup = makeLookup(game.script);
  const needsChars = ['youAre', 'thisPlayerIs', 'thisCharacterSelectedYou', 'characters'].includes(kind);
  const card: Card = {
    kind,
    number: kind === 'number' ? num : undefined,
    characters: needsChars ? chars : undefined,
    players: kind === 'thisPlayerIs' || kind === 'custom' || kind === 'characters' ? players : undefined,
    text: text.trim() || undefined,
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Show a card"
      full
      footer={
        <button
          className="btn primary big block"
          onClick={() => {
            onShow(card);
            onClose();
          }}
        >
          Show to player
        </button>
      }
    >
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
        {KINDS.map((k) => (
          <button key={k.kind} className={`chip ${kind === k.kind ? 'on' : ''}`} onClick={() => setKind(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      <div className="card-preview">
        <CardFace game={game} card={card} small />
        {!CARD_TITLE[kind] && !card.number && !chars.length && !text && kind !== 'yes' && kind !== 'no' && <div className="faint small">preview</div>}
      </div>
      {kind === 'number' && (
        <div className="row" style={{ justifyContent: 'center', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
          {Array.from({ length: 11 }, (_, i) => (
            <button key={i} className={`num-btn ${num === i ? 'on' : ''}`} onClick={() => setNum(i)}>
              {i}
            </button>
          ))}
        </div>
      )}
      {needsChars && (
        <CharacterGrid
          ids={game.script.characters}
          lookup={lookup}
          selected={chars}
          size={50}
          extraSearch
          onPick={(id) => setChars(chars.includes(id) ? chars.filter((x) => x !== id) : [...chars, id])}
        />
      )}
      {(kind === 'thisPlayerIs' || kind === 'custom' || kind === 'characters') && (
        <>
          <div className="label" style={{ margin: '12px 2px 6px' }}>
            Players (optional)
          </div>
          <PlayerList game={game} selected={players} max={6} onChange={setPlayers} />
        </>
      )}
      <div className="label" style={{ margin: '12px 2px 6px' }}>
        Caption (optional)
      </div>
      <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Anything to write on the card…" />
    </Sheet>
  );
}

import { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { allCharacters, makeLookup, TEAM_LABEL, TEAM_ORDER } from '../../engine/data';
import type { Character, Game, Seat, Team } from '../../engine/types';
import { CharArt, Sheet, Token } from '../kit';
import { useApp } from '../../store';

/** Inline list of players to pick from (inside sheets). */
export function PlayerList({
  game,
  selected,
  max,
  filter,
  onChange,
}: {
  game: Game;
  selected: string[];
  max: number;
  filter?: (s: Seat, picked: string[]) => string | null;
  onChange: (ids: string[]) => void;
}) {
  const lookup = makeLookup(game.script);
  return (
    <div className="player-list">
      {game.seats.map((s) => {
        const idx = selected.indexOf(s.id);
        const reason = idx >= 0 ? null : filter?.(s, selected) ?? null;
        return (
          <button
            key={s.id}
            className={`player-pick ${idx >= 0 ? 'on' : ''} ${reason ? 'off' : ''} ${s.dead ? 'dead' : ''}`}
            disabled={!!reason}
            title={reason ?? undefined}
            onClick={() => {
              if (idx >= 0) onChange(selected.filter((x) => x !== s.id));
              else if (max === 1) onChange([s.id]);
              else if (selected.length >= max) onChange([...selected.slice(1), s.id]);
              else onChange([...selected, s.id]);
            }}
          >
            <div className="pp-token">
              <Token c={lookup(s.character ?? '')} size={40} showName={false} dim={s.dead} />
              {idx >= 0 && max > 1 && <span className="sel-badge" style={{ transform: 'scale(.8)' }}>{idx + 1}</span>}
            </div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="pp-name">{s.name}</div>
              <div className="tiny muted">{reason ?? lookup(s.character ?? '')?.name ?? '—'}</div>
            </div>
            {idx >= 0 && <Check size={18} color="var(--gold)" />}
          </button>
        );
      })}
    </div>
  );
}

/** Grid of characters, grouped by team, with search. */
export function CharacterGrid({
  ids,
  lookup,
  selected,
  onPick,
  size = 58,
  disabled,
  extraSearch,
}: {
  ids: string[];
  lookup: (id: string) => Character | undefined;
  selected?: string[];
  onPick: (id: string) => void;
  size?: number;
  disabled?: (id: string) => string | null;
  extraSearch?: boolean;
}) {
  const [q, setQ] = useState('');
  const custom = useApp((s) => s.scripts);
  const pool = useMemo(() => {
    let list = ids;
    if (extraSearch && q.trim().length >= 2) {
      const all = allCharacters(custom).map((c) => c.id);
      list = [...new Set([...ids, ...all])];
    }
    const needle = q.trim().toLowerCase();
    return list.filter((id) => {
      const c = lookup(id);
      return c && (!needle || c.name.toLowerCase().includes(needle) || c.ability.toLowerCase().includes(needle));
    });
  }, [ids, q, lookup, extraSearch, custom]);
  const groups = TEAM_ORDER.map((t) => [t, pool.filter((id) => lookup(id)?.team === t)] as [Team, string[]]).filter(([, l]) => l.length);
  return (
    <div>
      <div className="search">
        <Search size={17} />
        <input className="input" placeholder={extraSearch ? 'Search all characters…' : 'Search…'} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {groups.map(([t, list]) => (
        <div key={t} style={{ marginBottom: 14 }}>
          <div className={`label t-${t}`} style={{ color: 'var(--team)', margin: '10px 2px 6px' }}>
            {TEAM_LABEL[t]}
          </div>
          <div className="char-grid">
            {list.map((id) => {
              const c = lookup(id)!;
              const why = disabled?.(id);
              const on = selected?.includes(id);
              return (
                <button key={id} className={`char-pick ${on ? 'on' : ''} t-${c.team}`} onClick={() => onPick(id)} title={why ?? c.ability} style={{ opacity: why ? 0.4 : 1 }}>
                  <Token c={c} size={size} />
                  <div className="char-pick-name">{c.name}</div>
                  {on && (
                    <div className="char-pick-check">
                      {/* Multi-picks pair up with players in order (Kazali, Hatter, Engineer): show the order. */}
                      {selected!.length > 1 ? <span style={{ fontSize: 12, fontWeight: 800 }}>{selected!.indexOf(id) + 1}</span> : <Check size={13} />}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {!groups.length && <div className="empty">No characters match.</div>}
    </div>
  );
}

export function CharacterPickerSheet({
  open,
  onClose,
  title,
  game,
  ids,
  onPick,
  allowAll,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  game: Game;
  ids?: string[];
  onPick: (id: string) => void;
  allowAll?: boolean;
}) {
  const custom = useApp((s) => s.scripts);
  const lookup = useMemo(() => {
    const base = makeLookup(game.script);
    const all = new Map(allCharacters(custom).map((c) => [c.id, c]));
    return (id: string) => base(id) ?? all.get(id);
  }, [game.script, custom]);
  return (
    <Sheet open={open} onClose={onClose} title={title} full>
      <CharacterGrid
        ids={ids ?? game.script.characters}
        lookup={lookup}
        extraSearch={allowAll}
        onPick={(id) => {
          onPick(id);
          onClose();
        }}
      />
    </Sheet>
  );
}

export function CharLine({ c }: { c: Character | undefined }) {
  if (!c) return null;
  return (
    <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
      <CharArt c={c} size={36} />
      <div>
        <div style={{ fontWeight: 700 }} className={`t-${c.team} team-text`}>
          {c.name}
        </div>
        <div className="small muted">{c.ability}</div>
      </div>
    </div>
  );
}

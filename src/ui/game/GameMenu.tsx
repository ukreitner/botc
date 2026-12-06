import { useEffect, useState } from 'react';
import { BookOpen, Crown, Footprints, History, MonitorSmartphone, NotebookPen, Settings2, Sparkles, Trophy, UserPlus, Eye } from 'lucide-react';
import type { Game } from '../../engine/types';
import { FABLED, makeLookup, TRAVELLERS } from '../../engine/data';
import { endGame, newSeat, setCharacter, update, log } from '../../engine/game';
import { commit, currentGame, useApp } from '../../store';
import { NoteField, Sheet, Token, toast } from '../kit';
import { ScriptReference } from '../ScriptReference';
import { CharacterGrid, CharacterPickerSheet } from './pickers';
import { SettingsSheet } from '../screens/Settings';
import { TownSquare } from './TownSquare';
import { useGameUI } from '../gameUi';

type Panel = null | 'script' | 'log' | 'notes' | 'traveller' | 'player' | 'fabled' | 'settings' | 'end' | 'town' | 'bluffs';

export function GameMenu({ game, open, onClose }: { game: Game; open: boolean; onClose: () => void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const lookup = makeLookup(game.script);
  const showCard = useGameUI((s) => s.showCard);
  const openPanel = (p: Panel) => {
    onClose();
    setTimeout(() => setPanel(p), 30);
  };
  const items: { icon: React.ReactNode; label: string; sub?: string; on: () => void }[] = [
    { icon: <BookOpen />, label: 'Script & night order', sub: game.script.name, on: () => openPanel('script') },
    { icon: <History />, label: 'Game log', sub: `${game.log.length} events`, on: () => openPanel('log') },
    { icon: <NotebookPen />, label: 'Notes', sub: game.notes ? game.notes.slice(0, 40) : 'Your private notes', on: () => openPanel('notes') },
    { icon: <Eye />, label: 'Demon bluffs', sub: game.bluffs.filter(Boolean).map((b) => lookup(b!)?.name).join(', ') || 'None chosen', on: () => openPanel('bluffs') },
    { icon: <Footprints />, label: 'Add a traveller', on: () => openPanel('traveller') },
    { icon: <UserPlus />, label: 'Add a player', on: () => openPanel('player') },
    { icon: <Sparkles />, label: 'Fabled & Loric', sub: game.fabled.map((f) => lookup(f)?.name).join(', ') || 'None', on: () => openPanel('fabled') },
    { icon: <MonitorSmartphone />, label: 'Town square', sub: 'Public view for the players — no secrets', on: () => openPanel('town') },
    { icon: <Settings2 />, label: 'Settings', on: () => openPanel('settings') },
    { icon: <Trophy />, label: 'End the game', on: () => openPanel('end') },
  ];
  const close = () => setPanel(null);
  return (
    <>
      <Sheet open={open} onClose={onClose} title="Game">
        <div className="col" style={{ gap: 2 }}>
          {items.map((i) => (
            <button key={i.label} className="list-item" onClick={i.on}>
              <span className="menu-icon">{i.icon}</span>
              <div className="grow">
                <div className="title">{i.label}</div>
                {i.sub && <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.sub}</div>}
              </div>
            </button>
          ))}
        </div>
      </Sheet>
      <Sheet open={panel === 'script'} onClose={close} title={game.script.name} full>
        <ScriptReference script={game.script} inPlay={game.seats.map((s) => s.character).filter((x): x is string => !!x)} />
      </Sheet>
      <Sheet open={panel === 'log'} onClose={close} title="Game log" full>
        <GameLog game={game} />
      </Sheet>
      <Sheet open={panel === 'notes'} onClose={close} title="Notes" full>
        <NoteField
          style={{ minHeight: '60vh' }}
          value={game.notes}
          placeholder="Anything you want to remember…"
          onSave={(v) => {
            const g = currentGame();
            if (g) commit(update(g, (d) => (d.notes = v)), { undoable: false });
          }}
        />
      </Sheet>
      <Sheet
        open={panel === 'bluffs'}
        onClose={close}
        title="Demon bluffs"
        footer={
          <button className="btn primary block" disabled={!game.bluffs.some(Boolean)} onClick={() => showCard({ card: { kind: 'bluffs', characters: game.bluffs.filter((b): b is string => !!b) } })}>
            <Eye size={17} /> Show to the Demon
          </button>
        }
      >
        <BluffEditor game={game} />
      </Sheet>
      <AddTraveller game={game} open={panel === 'traveller'} onClose={close} />
      <AddPlayer game={game} open={panel === 'player'} onClose={close} />
      <CharacterPickerSheet
        open={panel === 'fabled'}
        onClose={close}
        title="Add a Fabled or Loric"
        game={game}
        ids={FABLED.map((f) => f.id).filter((id) => !game.fabled.includes(id))}
        onPick={(id) => {
          commit(update(game, (d) => d.fabled.push(id)));
          toast(`${lookup(id)?.name} added`);
        }}
      />
      <SettingsSheet open={panel === 'settings'} onClose={close} />
      <TownSquare game={game} open={panel === 'town'} onClose={close} />
      <Sheet open={panel === 'end'} onClose={close} title="End the game">
        <div className="col">
          <button
            className="btn good big block"
            onClick={() => {
              commit(endGame(game, 'good', 'Declared by the storyteller'));
              close();
            }}
          >
            <Crown size={18} /> Good wins
          </button>
          <button
            className="btn danger big block"
            onClick={() => {
              commit(endGame(game, 'evil', 'Declared by the storyteller'));
              close();
            }}
          >
            <Crown size={18} /> Evil wins
          </button>
          <button
            className="btn block"
            onClick={() => {
              commit(endGame(game, null, 'Stopped early'));
              close();
            }}
          >
            Stop without a winner
          </button>
        </div>
      </Sheet>
    </>
  );
}

function BluffEditor({ game }: { game: Game }) {
  const lookup = makeLookup(game.script);
  const inPlay = new Set(game.seats.flatMap((s) => [s.character, s.perceived]).filter(Boolean));
  const ids = game.script.characters.filter((id) => {
    const t = lookup(id)?.team;
    return (t === 'townsfolk' || t === 'outsider') && !inPlay.has(id);
  });
  const sel = game.bluffs.filter((b): b is string => !!b);
  return (
    <>
      <div className="row" style={{ gap: 10, justifyContent: 'center', marginBottom: 12 }}>
        {[0, 1, 2].map((i) => (
          <Token key={i} c={game.bluffs[i] ? lookup(game.bluffs[i]!) : undefined} size={64} />
        ))}
      </div>
      <CharacterGrid
        ids={ids}
        lookup={lookup}
        selected={sel}
        size={48}
        onPick={(id) =>
          commit(
            update(game, (d) => {
              const cur = d.bluffs.filter((b): b is string => !!b);
              const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-3);
              d.bluffs = [next[0] ?? null, next[1] ?? null, next[2] ?? null];
            }),
          )
        }
      />
    </>
  );
}

function AddTraveller({ game, open, onClose }: { game: Game; open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [char, setChar] = useState<string | null>(null);
  const [align, setAlign] = useState<'good' | 'evil'>('good');
  const [after, setAfter] = useState<string>(game.seats[game.seats.length - 1]?.id ?? '');
  const [picker, setPicker] = useState(false);
  // Default to "after the last seat" each time the sheet opens, so a second
  // traveller sits after the first instead of before it.
  const lastSeat = game.seats[game.seats.length - 1]?.id ?? '';
  useEffect(() => {
    if (open) setAfter(lastSeat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const scriptTravellers = game.script.characters.filter((id) => makeLookup(game.script)(id)?.team === 'traveller');
  const ids = [...new Set([...scriptTravellers, ...TRAVELLERS.map((t) => t.id)])].filter((id) => !game.seats.some((s) => s.character === id));
  const lookup = makeLookup(game.script);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="A traveller arrives"
      footer={
        <button
          className="btn primary big block"
          disabled={!name.trim() || !char}
          onClick={() => {
            commit(
              update(game, (d) => {
                const s = newSeat(name.trim(), { isTraveller: true });
                const i = d.seats.findIndex((x) => x.id === after);
                d.seats.splice(i + 1, 0, s);
                setCharacter(d, s.id, char!);
                s.alignment = align;
                // The alignment is chosen here, so the Traveller's setup task is done.
                d.memory[`${char}:alignmentSet`] = true;
                log(d, `${s.name} arrives as the ${lookup(char!)?.name} (${align})`, 'character', [s.id]);
              }),
            );
            toast(`${name.trim()} joins the game`);
            setName('');
            setChar(null);
            onClose();
          }}
        >
          Seat the traveller
        </button>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn block" onClick={() => setPicker(true)} style={{ justifyContent: 'flex-start' }}>
          {char ? <Token c={lookup(char)} size={34} showName={false} /> : null}
          {char ? lookup(char)?.name : 'Choose the traveller character'}
        </button>
        <div className="row" style={{ gap: 8 }}>
          <span className="small muted grow">Alignment (your choice)</span>
          <div className="segmented">
            <button className={align === 'good' ? 'on' : ''} onClick={() => setAlign('good')}>
              Good
            </button>
            <button className={align === 'evil' ? 'on' : ''} onClick={() => setAlign('evil')}>
              Evil
            </button>
          </div>
        </div>
        <label className="small muted">
          Sits after
          <select className="input" value={after} onChange={(e) => setAfter(e.target.value)} style={{ marginTop: 4 }}>
            {game.seats.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CharacterPickerSheet open={picker} onClose={() => setPicker(false)} title="Traveller" game={game} ids={ids} onPick={setChar} />
    </Sheet>
  );
}

function AddPlayer({ game, open, onClose }: { game: Game; open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [after, setAfter] = useState<string>(game.seats[game.seats.length - 1]?.id ?? '');
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add a player"
      footer={
        <button
          className="btn primary block"
          disabled={!name.trim()}
          onClick={() => {
            commit(
              update(game, (d) => {
                const s = newSeat(name.trim());
                const i = d.seats.findIndex((x) => x.id === after);
                d.seats.splice(i + 1, 0, s);
              }),
            );
            useApp.getState().rememberNames([name.trim()]);
            setName('');
            onClose();
          }}
        >
          Add
        </button>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="small muted">
          Sits after
          <select className="input" value={after} onChange={(e) => setAfter(e.target.value)} style={{ marginTop: 4 }}>
            {game.seats.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Sheet>
  );
}

function GameLog({ game }: { game: Game }) {
  const [filter, setFilter] = useState<string | null>(null);
  const entries = [...game.log].reverse().filter((e) => !filter || e.seats?.includes(filter));
  let last = '';
  return (
    <div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        <button className={`chip ${!filter ? 'on' : ''}`} onClick={() => setFilter(null)}>
          Everyone
        </button>
        {game.seats.map((s) => (
          <button key={s.id} className={`chip ${filter === s.id ? 'on' : ''}`} onClick={() => setFilter(filter === s.id ? null : s.id)}>
            {s.name}
          </button>
        ))}
      </div>
      {entries.length === 0 && <div className="empty">Nothing yet.</div>}
      {entries.map((e) => {
        const head = e.phase === 'night' ? (e.n === 1 ? 'First night' : `Night ${e.n}`) : e.phase === 'day' ? `Day ${e.n}` : e.phase === 'over' ? 'Game over' : 'Setup';
        const show = head !== last;
        last = head;
        return (
          <div key={e.id}>
            {show && <div className="label" style={{ margin: '14px 0 6px' }}>{head}</div>}
            <div className={`log-row ${e.kind ?? ''}`}>
              <span className="tiny faint">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              <span>{e.text}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

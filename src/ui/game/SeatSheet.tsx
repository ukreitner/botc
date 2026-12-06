// Everything about one seat: character, life, alignment, reminders, notes,
// day abilities, showing the player their token.
import { useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Eye, HeartPulse, Pencil, Plus, Skull, Trash2, Vote, VenetianMask, Zap } from 'lucide-react';
import type { Game, Seat } from '../../engine/types';
import { defaultAlignment, jinxesAmong, makeLookup } from '../../engine/data';
import { addReminder, kill, removeReminder, revive, setCharacter, update, log } from '../../engine/game';
import { commit, currentGame, useApp } from '../../store';
import { rulesFor } from '../../rules/registry';
import { CharArt, HintView, NoteField, ReminderToken, Sheet, Token, toast } from '../kit';
import { CharacterPickerSheet } from './pickers';
import { ActionRunner, type RunnableAction } from './ActionRunner';
import { perceivedPool } from '../setupHelpers';
import { useGameUI } from '../gameUi';
import { dayActionAvailable, dayActionOutcome, dayActionsFor, deathHints } from '../../engine/hints';
import { applyEffects } from '../../engine/game';
import { buzz } from '../feedback';

const GENERIC = ['Drunk', 'Poisoned', 'Mad', 'Dead', 'Safe', 'No Ability', 'Used', 'Good', 'Evil', 'Townsfolk', 'Outsider', 'Minion', 'Demon'];

export function SeatSheet({ game, seatId, onClose }: { game: Game; seatId: string | null; onClose: () => void }) {
  const seat = game.seats.find((s) => s.id === seatId) ?? null;
  const idx = seat ? game.seats.indexOf(seat) : -1;
  // The name itself (editable) is in the body; the header just says where they sit.
  const title = seat ? `Seat ${idx + 1} of ${game.seats.length}${seat.isTraveller ? ' · traveller' : ''}` : undefined;
  return (
    <Sheet open={!!seat} onClose={onClose} title={title} full>
      {seat && <SeatBody game={game} seat={seat} onClose={onClose} />}
    </Sheet>
  );
}

function undoToast(msg: string) {
  toast(msg, { label: 'Undo', run: () => useApp.getState().undo() });
}

function SeatBody({ game, seat, onClose }: { game: Game; seat: Seat; onClose: () => void }) {
  const lookup = makeLookup(game.script);
  const c = lookup(seat.character ?? '');
  const perceived = seat.perceived ? lookup(seat.perceived) : undefined;
  const rules = rulesFor(seat.character);
  const [picker, setPicker] = useState<null | 'character' | 'perceived'>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [rename, setRename] = useState(false);
  const [action, setAction] = useState<RunnableAction | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const showCard = useGameUI((s) => s.showCard);
  const pool = perceivedPool(game, seat);
  const idx = game.seats.findIndex((s) => s.id === seat.id);

  const doKill = () => {
    const cause = game.phase.kind === 'day' ? 'day' : 'night';
    let g = update(game, (d) => kill(d, seat.id, cause));
    commit(g);
    buzz([10, 40, 10]);
    const hs = deathHints(g, seat.id, cause).filter((h) => h.effects?.length);
    undoToast(`${seat.name} died`);
    if (hs.length) {
      // Surface death triggers (Scarlet Woman, Moonchild, ...) right away.
      useGameUI.setState({ seatSheet: seat.id });
    }
    void g;
  };

  const dayActions = dayActionsFor(game, seat).map((entry) => ({ entry, avail: dayActionAvailable(game, seat, entry) }));

  const hints = useMemo(() => {
    if (!seat.dead) return [];
    const last = [...game.deaths].reverse().find((d) => d.seatId === seat.id);
    if (!last || game.deaths.indexOf(last) < game.deaths.length - 3) return [];
    return deathHints(game, seat.id, last.cause);
  }, [game, seat]);

  const jinxes = seat.character ? jinxesAmong([seat.character, ...game.seats.map((s) => s.character).filter((x): x is string => !!x), ...game.fabled], game.script).filter((j) => j.a === seat.character || j.b === seat.character) : [];

  return (
    <>
      <div className="seat-hero">
        <button className="seat-token" onClick={() => setPicker('character')} aria-label="Change character">
          <Token c={c} size={112} dim={seat.dead} />
          {perceived && (
            <div className="perceived" style={{ width: 46, height: 46 }}>
              <CharArt c={perceived} size={42} />
            </div>
          )}
        </button>
        <div className="grow" style={{ minWidth: 0 }}>
          {rename ? (
            <input
              className="input"
              autoFocus
              defaultValue={seat.name}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== seat.name) commit(update(game, (d) => (d.seats[idx].name = v)));
                setRename(false);
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <button className="row" style={{ gap: 6 }} onClick={() => setRename(true)}>
              <span className="seat-name">{seat.name}</span>
              <Pencil size={14} className="faint" />
            </button>
          )}
          {c ? (
            <>
              <div className={`t-${c.team} team-text`} style={{ fontWeight: 700, marginTop: 2 }}>
                {c.name} · <span className={seat.alignment === 'evil' ? 'evil-text' : 'good-text'}>{seat.alignment}</span>
                {seat.dead ? ' · dead' : ''}
              </div>
              <div className="small muted" style={{ marginTop: 4 }}>
                {c.ability}
              </div>
              {perceived && <div className="small" style={{ marginTop: 6, color: 'var(--warn)' }}>Thinks they are the {perceived.name}</div>}
            </>
          ) : (
            <button className="btn primary small" style={{ marginTop: 8 }} onClick={() => setPicker('character')}>
              Assign a character
            </button>
          )}
        </div>
      </div>

      <div className="seat-actions">
        {seat.dead ? (
          <button
            className="seat-act"
            onClick={() => {
              commit(update(game, (d) => revive(d, seat.id)));
              undoToast(`${seat.name} revived`);
            }}
          >
            <HeartPulse />
            <span>Revive</span>
          </button>
        ) : (
          <button className="seat-act danger" onClick={doKill}>
            <Skull />
            <span>Kill</span>
          </button>
        )}
        {seat.dead && (
          <button className={`seat-act ${seat.ghostVote ? 'on' : ''}`} onClick={() => commit(update(game, (d) => (d.seats[idx].ghostVote = !seat.ghostVote)))}>
            <Vote />
            <span>{seat.ghostVote ? 'Has vote' : 'Vote used'}</span>
          </button>
        )}
        <button
          className={`seat-act ${seat.alignment === 'good' ? 'evil' : 'good'}`}
          onClick={() =>
            commit(
              update(game, (d) => {
                d.seats[idx].alignment = seat.alignment === 'good' ? 'evil' : 'good';
                log(d, `${seat.name} is now ${d.seats[idx].alignment}`, 'alignment', [seat.id]);
              }),
            )
          }
        >
          <ArrowLeftRight />
          <span>{seat.alignment === 'good' ? 'Make evil' : 'Make good'}</span>
        </button>
        <button
          className="seat-act"
          disabled={!c}
          onClick={() => {
            if (pool && !seat.perceived) {
              // Never show a Drunk/Lunatic/Marionette their real token.
              toast(`Choose who the ${c?.name} thinks they are first`);
              setPicker('perceived');
              return;
            }
            showCard({ card: { kind: 'youAre', characters: [seat.perceived ?? seat.character!] }, seatId: seat.id });
          }}
        >
          <Eye />
          <span>Show token</span>
        </button>
        <button className="seat-act" onClick={() => setPicker('perceived')} disabled={!c}>
          <VenetianMask />
          <span>{perceived ? 'Thinks…' : 'Thinks they are…'}</span>
        </button>
      </div>

      {dayActions.length > 0 && (
        <div className="col" style={{ gap: 6, marginBottom: 14 }}>
          {dayActions.map(({ entry, avail }) => (
            <button
              key={entry.characterId + entry.action.id}
              className="btn block"
              disabled={avail !== true}
              onClick={() =>
                setAction({
                  title: entry.action.label + (entry.via ? ` (${lookup(entry.characterId)?.name})` : ''),
                  characterId: entry.characterId,
                  seat,
                  choose: entry.action.choose,
                  resolve: (ch) => dayActionOutcome(game, seat, entry, ch).effects,
                  hints: (ch) => dayActionOutcome(game, seat, entry, ch).hints,
                })
              }
            >
              <Zap size={16} /> {entry.action.label}
              {entry.suppressed && <span className="tag warn">thinks</span>}
              {avail !== true && <span className="tiny faint">· {avail}</span>}
            </button>
          ))}
        </div>
      )}

      {hints.length > 0 && (
        <div className="col" style={{ marginBottom: 14 }}>
          {hints.map((h, i) => (
            <HintView
              key={i}
              hint={h}
              lookup={lookup}
              onApply={(hh) => {
                commit(applyEffects(game, hh.effects ?? []));
                undoToast('Done');
              }}
            />
          ))}
        </div>
      )}

      <div className="label row" style={{ margin: '6px 2px 8px' }}>
        <span className="grow">Reminders</span>
      </div>
      <div className="reminder-row">
        {seat.reminders.map((r) => (
          <button
            key={r.id}
            className="reminder-chip"
            onClick={() => {
              commit(update(game, (d) => removeReminder(d, seat.id, r.id)));
              undoToast(`Removed ${r.label}`);
            }}
            title="Tap to remove"
          >
            <ReminderToken c={lookup(r.source)} label={r.label} size={56} />
            <span className="tiny">✕</span>
          </button>
        ))}
        <button className="reminder-add" aria-label="Add a reminder" onClick={() => setReminderOpen(true)}>
          <Plus />
        </button>
      </div>

      {(rules?.tips?.length ?? 0) > 0 && (
        <div className="col" style={{ gap: 6, marginTop: 16 }}>
          <div className="label">Storyteller tips</div>
          {rules!.tips!.map((t, i) => (
            <div key={i} className="small muted">
              • {t}
            </div>
          ))}
        </div>
      )}
      {jinxes.length > 0 && (
        <div className="col" style={{ gap: 6, marginTop: 16 }}>
          <div className="label">Jinxes</div>
          {jinxes.map((j) => (
            <div key={j.a + j.b} className="small">
              <b>{lookup(j.a === seat.character ? j.b : j.a)?.name}:</b> <span className="muted">{j.reason}</span>
            </div>
          ))}
        </div>
      )}

      <div className="label" style={{ margin: '18px 2px 8px' }}>
        Notes
      </div>
      <NoteField
        key={seat.id}
        style={{ minHeight: 70 }}
        value={seat.note}
        placeholder="Claims, suspicions, what you told them…"
        onSave={(v) => {
          const g = currentGame();
          if (g) commit(update(g, (d) => d.seats.filter((s) => s.id === seat.id).forEach((s) => (s.note = v))), { undoable: false });
        }}
      />

      <div className="row" style={{ marginTop: 18, gap: 8, flexWrap: 'wrap' }}>
        <button className="btn small" disabled={idx === 0} onClick={() => commit(update(game, (d) => ([d.seats[idx - 1], d.seats[idx]] = [d.seats[idx], d.seats[idx - 1]])))}>
          <ChevronLeft size={16} /> Move anticlockwise
        </button>
        <button className="btn small" disabled={idx === game.seats.length - 1} onClick={() => commit(update(game, (d) => ([d.seats[idx + 1], d.seats[idx]] = [d.seats[idx], d.seats[idx + 1]])))}>
          Move clockwise <ChevronRight size={16} />
        </button>
        <button className="btn small danger" onClick={() => setConfirmRemove(true)}>
          <Trash2 size={15} /> Remove seat
        </button>
      </div>

      <CharacterPickerSheet
        open={picker === 'character'}
        onClose={() => setPicker(null)}
        title={`${seat.name}'s character`}
        game={game}
        ids={[...game.script.characters, ...(seat.isTraveller || game.phase.kind !== 'setup' ? [] : [])]}
        allowAll
        onPick={(id) => {
          commit(update(game, (d) => setCharacter(d, seat.id, id)));
          toast(`${seat.name} is the ${lookup(id)?.name ?? id}`);
        }}
      />
      <CharacterPickerSheet
        open={picker === 'perceived'}
        onClose={() => setPicker(null)}
        title={`${seat.name} thinks they are…`}
        game={game}
        ids={pool ?? game.script.characters}
        allowAll
        onPick={(id) => {
          commit(update(game, (d) => (d.seats[idx].perceived = id === seat.character ? null : id)));
        }}
      />
      <ReminderPicker
        open={reminderOpen}
        onClose={() => setReminderOpen(false)}
        game={game}
        onPick={(source, label) => {
          commit(update(game, (d) => addReminder(d, seat.id, source, label)));
          setReminderOpen(false);
        }}
      />
      <ActionRunner game={game} action={action} onClose={() => setAction(null)} />
      <Sheet
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={`Remove ${seat.name}?`}
        footer={
          <>
            <button className="btn block" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
            <button
              className="btn danger block"
              onClick={() => {
                commit(update(game, (d) => (d.seats = d.seats.filter((s) => s.id !== seat.id))));
                setConfirmRemove(false);
                onClose();
                undoToast(`${seat.name} left the game`);
              }}
            >
              Remove
            </button>
          </>
        }
      >
        <p className="muted">Use this when a player leaves. Travellers who leave should usually be exiled instead.</p>
      </Sheet>
      {seat.alignment !== defaultAlignment(c?.team) && c && c.team !== 'traveller' && <div className="hint warn" style={{ marginTop: 14 }}>This player's alignment differs from their character's team.</div>}
    </>
  );
}

export function ReminderPicker({ open, onClose, game, onPick }: { open: boolean; onClose: () => void; game: Game; onPick: (source: string, label: string) => void }) {
  const lookup = makeLookup(game.script);
  const [custom, setCustom] = useState('');
  const inPlay = [...new Set([...game.seats.map((s) => s.character).filter((x): x is string => !!x), ...game.seats.map((s) => s.perceived).filter((x): x is string => !!x), ...game.fabled])];
  const offScript = game.script.characters.filter((id) => !inPlay.includes(id));
  const group = (ids: string[]) =>
    ids.flatMap((id) => {
      const c = lookup(id);
      if (!c) return [];
      return [...new Set([...c.reminders, ...c.remindersGlobal])].map((label) => ({ id, label }));
    });
  const inPlayTokens = group(inPlay);
  const scriptTokens = group(offScript);
  const Grid = ({ items }: { items: { id: string; label: string }[] }) => (
    <div className="reminder-grid">
      {items.map((t) => (
        <button key={t.id + t.label} className="reminder-option" onClick={() => onPick(t.id, t.label)}>
          <ReminderToken c={lookup(t.id)} label={t.label} size={58} />
          <div className="tiny muted">{lookup(t.id)?.name}</div>
        </button>
      ))}
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} title="Add a reminder" full>
      {inPlayTokens.length > 0 && (
        <>
          <div className="label" style={{ margin: '4px 2px 8px' }}>
            In play
          </div>
          <Grid items={inPlayTokens} />
        </>
      )}
      <div className="label" style={{ margin: '16px 2px 8px' }}>
        Generic
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {GENERIC.map((g) => (
          <button key={g} className="chip" onClick={() => onPick('generic', g)}>
            {g}
          </button>
        ))}
      </div>
      <form
        className="row"
        style={{ marginTop: 10 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim()) onPick('generic', custom.trim());
          setCustom('');
        }}
      >
        <input className="input grow" placeholder="Custom reminder…" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <button className="btn" type="submit" style={{ height: 46 }}>
          Add
        </button>
      </form>
      {scriptTokens.length > 0 && (
        <>
          <div className="label" style={{ margin: '16px 2px 8px' }}>
            Rest of the script
          </div>
          <Grid items={scriptTokens} />
        </>
      )}
    </Sheet>
  );
}

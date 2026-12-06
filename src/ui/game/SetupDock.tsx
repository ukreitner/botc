// "Before the first night" checklist: assign characters, setup tokens,
// bluffs, fabled, hand-out, then start the night.
import { useEffect, useState } from 'react';
import { Check, ChevronRight, Dices, Hand, Moon, Plus, RefreshCw, X } from 'lucide-react';
import type { Game } from '../../engine/types';
import { FABLED, makeLookup } from '../../engine/data';
import { setCharacter, startNight, update } from '../../engine/game';
import { shuffle, checkBag, bagMinus, SEATLESS } from '../../engine/setup';
import { commit } from '../../store';
import { CharArt, HintView, Sheet, Token, toast } from '../kit';
import { standingHints } from '../../engine/hints';
import { setupTasks, suggestBluffs } from '../setupHelpers';
import { ActionRunner, type RunnableAction } from './ActionRunner';
import { CharacterPickerSheet } from './pickers';
import { HandOut } from './HandOut';
import { JinxNotes } from '../screens/NewGame';
import { bell } from '../feedback';
import { rulesFor } from '../../rules/registry';
import { useGameUI } from '../gameUi';

export function SetupDock({ game }: { game: Game }) {
  const lookup = makeLookup(game.script);
  const [action, setAction] = useState<RunnableAction | null>(null);
  const [bluffSlot, setBluffSlot] = useState<number | null>(null);
  const [fabledOpen, setFabledOpen] = useState(false);
  const [handOut, setHandOut] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const openSeat = useGameUI((s) => s.openSeat);

  const unassigned = game.seats.filter((s) => !s.character);
  // Once every seat has a character (e.g. assigned by hand), suggest bluffs if none are set.
  const allAssigned = unassigned.length === 0 && game.seats.length > 0;
  useEffect(() => {
    if (!allAssigned || game.bluffs.some(Boolean) || game.memory['setup:bluffsSuggested']) return;
    commit(
      update(game, (d) => {
        const b = suggestBluffs(d);
        d.bluffs = [b[0] ?? null, b[1] ?? null, b[2] ?? null];
        d.memory['setup:bluffsSuggested'] = true;
      }),
      { undoable: false },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAssigned]);
  // A bluff that is now in play — or that the Drunk was just told they are — would
  // out the Demon: swap it for another suggestion.
  const taken = new Set(game.seats.flatMap((s) => [s.character, s.perceived]).filter((x): x is string => !!x));
  const clash = game.bluffs.filter((b): b is string => !!b && taken.has(b));
  useEffect(() => {
    if (!clash.length) return;
    commit(
      update(game, (d) => {
        const fresh = suggestBluffs(d).filter((b) => !d.bluffs.includes(b));
        d.bluffs = d.bluffs.map((b) => (b && taken.has(b) ? fresh.shift() ?? null : b));
      }),
      { undoable: false },
    );
    toast(`Bluff replaced: ${clash.map((b) => lookup(b)?.name).join(', ')} is in play`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clash.join()]);
  const bag = (game.memory['setup:bag'] as string[] | undefined) ?? [];
  const leftover = bagMinus(
    bag.filter((id) => !SEATLESS.has(id)),
    game.seats.map((s) => s.character).filter((x): x is string => !!x),
  );
  const tasks = setupTasks(game);
  const openTasks = tasks.filter((t) => !t.done);
  const seen = (game.memory['setup:seen'] as string[] | undefined) ?? [];
  // Hand-out would show a Drunk/Lunatic/Marionette their real token: block it
  // until the storyteller has chosen what they think they are.
  const unbelieved = game.seats.filter((s) => s.character && !s.perceived && rulesFor(s.character)?.perceivedPool);
  const inPlay = game.seats.map((s) => s.character).filter((x): x is string => !!x);
  const chk = checkBag(game.script, game.seats.filter((s) => !s.isTraveller).length, [
    ...game.seats.filter((s) => !s.isTraveller).map((s) => s.character).filter((x): x is string => !!x),
    // Fabled take no seat but may change the bag (Sentinel: ±1 Outsider; Lil' Monsta).
    ...game.fabled,
  ]);
  // Before-the-game notes from the Fabled & Loric (Djinn, Sentinel, Bootlegger...).
  const fabledNotes = standingHints(game).filter((h) => h.source && game.fabled.includes(h.source));
  const problems: string[] = [];
  if (unassigned.length) problems.push(`${unassigned.length} seat${unassigned.length === 1 ? ' has' : 's have'} no character`);
  else if (!chk.ok) problems.push(...chk.problems);
  if (openTasks.length) problems.push(`${openTasks.length} setup step${openTasks.length === 1 ? '' : 's'} left`);

  const dealLeftover = () => {
    const pool = shuffle(leftover);
    commit(
      update(game, (d) => {
        d.seats.forEach((s) => {
          if (!s.character && pool.length) setCharacter(d, s.id, pool.pop()!);
        });
      }),
    );
  };

  const begin = () => {
    commit(startNight(game));
    bell('dusk');
  };

  return (
    <div className="dock-scroll">
      <div className="dock-head">
        <h3>Before the first night</h3>
      </div>

      <Step done={unassigned.length === 0} title={unassigned.length ? `${unassigned.length} seat${unassigned.length === 1 ? '' : 's'} without a character` : 'Every seat has a character'} sub={unassigned.length ? 'Tap a seat in the circle to assign one.' : chk.ok ? `${chk.counts.townsfolk}/${chk.counts.outsider}/${chk.counts.minion}/${chk.counts.demon} — matches the setup` : chk.problems.join(' · ')} warn={!unassigned.length && !chk.ok}>
        {unassigned.length > 0 && leftover.length > 0 && (
          <button className="btn small" onClick={dealLeftover}>
            <Dices size={15} /> Deal the rest of the bag
          </button>
        )}
        {unassigned.length > 0 && leftover.length === 0 && (
          <button className="btn small" onClick={() => openSeat(unassigned[0].id)}>
            Assign {unassigned[0].name}
          </button>
        )}
      </Step>

      {tasks.map((t, i) => (
        <button
          key={i}
          className="step-btn"
          onClick={() =>
            setAction({
              title: t.task.label,
              characterId: t.characterId,
              seat: t.seat,
              choose: t.task.choose,
              suggest: safe(() => t.task.suggest?.(t.ctx) ?? null, null),
              resolve: (ch) => t.task.resolve(t.ctx, ch),
              applyLabel: 'Set up',
            })
          }
        >
          <Step done={t.done} title={t.task.label} sub={t.seat ? `${t.seat.name} · ${lookup(t.characterId)?.name}` : lookup(t.characterId)?.name} icon={<CharArt c={lookup(t.characterId)} size={26} />} chevron />
        </button>
      ))}

      <Step done={game.bluffs.filter(Boolean).length >= 3} title="Demon bluffs" sub="Three good characters not in play.">
        <div className="row" style={{ gap: 10 }}>
          {[0, 1, 2].map((i) => {
            const b = game.bluffs[i];
            return (
              <button key={i} className="bluff-slot" onClick={() => setBluffSlot(i)} aria-label={b ? lookup(b)?.name : `Choose bluff ${i + 1}`}>
                {b ? <Token c={lookup(b)} size={54} /> : <Plus />}
              </button>
            );
          })}
          <button
            className="icon-btn"
            aria-label="Suggest bluffs"
            onClick={() =>
              commit(
                update(game, (d) => {
                  const s = suggestBluffs(d);
                  d.bluffs = [s[0] ?? null, s[1] ?? null, s[2] ?? null];
                }),
              )
            }
          >
            <RefreshCw size={18} />
          </button>
        </div>
      </Step>

      <Step done={game.fabled.length > 0} optional title="Fabled & Loric" sub={game.fabled.length ? game.fabled.map((f) => lookup(f)?.name).join(', ') : 'e.g. Djinn for jinxes, Sentinel, Toymaker.'}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {game.fabled.map((f) => (
            <button key={f} className="chip" onClick={() => commit(update(game, (d) => (d.fabled = d.fabled.filter((x) => x !== f))))}>
              {lookup(f)?.name} <X size={12} />
            </button>
          ))}
          <button className="chip" onClick={() => setFabledOpen(true)}>
            <Plus size={13} /> Add
          </button>
        </div>
      </Step>

      <button className="step-btn" onClick={() => setHandOut(true)} disabled={unassigned.length === game.seats.length || unbelieved.length > 0}>
        <Step
          done={seen.length >= game.seats.length}
          optional
          title="Hand out characters"
          sub={
            unbelieved.length
              ? `First choose who the ${unbelieved.map((s) => lookup(s.character!)?.name).join(' and ')} think${unbelieved.length === 1 ? 's' : ''} they are.`
              : seen.length
                ? `${seen.length}/${game.seats.length} players have looked`
                : 'Pass the phone: each player privately sees their token.'
          }
          icon={<Hand size={20} color="var(--gold)" />}
          chevron
        />
      </button>

      <div style={{ marginTop: 6 }}>
        {fabledNotes.map((h, i) => (
          <div key={i} style={{ marginBottom: 6 }}>
            <HintView hint={h} lookup={lookup} />
          </div>
        ))}
        <JinxNotes ids={[...inPlay, ...game.fabled]} script={game.script} />
      </div>

      <div className="dock-foot">
        <button className="btn primary big block" onClick={() => (problems.length ? setConfirmStart(true) : begin())}>
          <Moon size={19} /> Begin the first night
        </button>
      </div>

      <ActionRunner game={game} action={action} onClose={() => setAction(null)} />
      <CharacterPickerSheet
        open={bluffSlot !== null}
        onClose={() => setBluffSlot(null)}
        title="Choose a bluff"
        game={game}
        ids={game.script.characters.filter((id) => {
          const t = lookup(id)?.team;
          return (t === 'townsfolk' || t === 'outsider') && !taken.has(id);
        })}
        onPick={(id) =>
          commit(
            update(game, (d) => {
              d.bluffs[bluffSlot!] = id;
            }),
          )
        }
      />
      <CharacterPickerSheet
        open={fabledOpen}
        onClose={() => setFabledOpen(false)}
        title="Add a Fabled or Loric"
        game={game}
        ids={FABLED.map((f) => f.id).filter((id) => !game.fabled.includes(id))}
        onPick={(id) => {
          commit(update(game, (d) => d.fabled.push(id)));
          toast(`${lookup(id)?.name} added`);
        }}
      />
      <HandOut game={game} open={handOut} onClose={() => setHandOut(false)} />
      <Sheet
        open={confirmStart}
        onClose={() => setConfirmStart(false)}
        title="Start anyway?"
        footer={
          <>
            <button className="btn block" onClick={() => setConfirmStart(false)}>
              Go back
            </button>
            <button
              className="btn primary block"
              onClick={() => {
                setConfirmStart(false);
                begin();
              }}
            >
              Start the night
            </button>
          </>
        }
      >
        {problems.map((p) => (
          <div key={p} className="hint warn" style={{ marginBottom: 6 }}>
            {p}
          </div>
        ))}
        <p className="muted small">You can still change anything during the game.</p>
      </Sheet>
    </div>
  );
}

function Step({ done, title, sub, children, icon, chevron, optional, warn }: { done: boolean; title: string; sub?: string; children?: React.ReactNode; icon?: React.ReactNode; chevron?: boolean; optional?: boolean; warn?: boolean }) {
  return (
    <div className={`check-step ${done ? 'done' : ''} ${warn ? 'warn' : ''}`}>
      <div className="check-dot">{done ? <Check size={14} /> : icon ?? null}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="check-title">
          {title}
          {optional && !done && <span className="tiny faint"> · optional</span>}
        </div>
        {sub && <div className="small muted">{sub}</div>}
        {children && <div style={{ marginTop: 8 }}>{children}</div>}
      </div>
      {chevron && <ChevronRight size={18} className="faint" />}
    </div>
  );
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

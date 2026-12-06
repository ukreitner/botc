// The day: dawn summary, nominations with a clockwise voting sweep,
// execution, timers, and the move to night.
import { useEffect, useMemo, useState } from 'react';
import { Gavel, Hand, Moon, Timer, Megaphone, X, Check, Undo2, Zap } from 'lucide-react';
import type { Game, Nomination } from '../../engine/types';
import { makeLookup } from '../../engine/data';
import { applyEffects, closeVote, execute, exile, nominate, nominatorsAfterExecution, noVoteReason, onTheBlock, startNight, update, voteCount, voteThresholdFor } from '../../engine/game';
import { duskHints, executionDeathHints, executionHints, followUpHints, genericWin, nominationHints, standingHints, voteClosedHints } from '../../engine/hints';
import type { Hint } from '../../rules/types';
import { protectionsDetailed } from '../../rules/common';
import { makeCtx } from '../../rules/ctx';
import { commit, useApp } from '../../store';
import { useGameUI } from '../gameUi';
import { HintView, Sheet, toast } from '../kit';
import { bell, buzz } from '../feedback';
import { rulesFor } from '../../rules/registry';
import { ActionRunner, type RunnableAction } from './ActionRunner';

export function DayDock({ game }: { game: Game }) {
  const day = game.phase.kind === 'day' ? game.phase.n : 0;
  const lookup = makeLookup(game.script);
  const { pick, vote, setPick, setVote } = useGameUI();
  const [afterExec, setAfterExec] = useState<Hint[] | null>(null);
  const [confirmNight, setConfirmNight] = useState(false);
  const today = game.nominations.filter((n) => n.day === day);
  const block = onTheBlock(game, day);
  const executedToday = game.executions.find((e) => e.day === day);
  // Riot day 3: nominees die, nothing is voted on.
  const riot = noVoteReason(game);
  // Butcher: may nominate once more after the day's first execution.
  const again = executedToday ? nominatorsAfterExecution(game) : [];
  const secondBlock = (() => {
    const execs = game.executions.filter((e) => e.day === day);
    if (execs.length !== 1 || !execs[0].nominationId) return null;
    const at = game.nominations.findIndex((n) => n.id === execs[0].nominationId);
    const n = game.nominations.slice(at + 1).filter((x) => x.day === day && x.closed && !x.exile).at(-1);
    if (!n || n.nominee === execs[0].seatId || voteCount(n) < voteThresholdFor(game, n)) return null;
    return { nomination: n, votes: voteCount(n) };
  })();
  const [fabledAction, setFabledAction] = useState<RunnableAction | null>(null);
  const fabledActions = game.fabled.flatMap((f) =>
    (rulesFor(f)?.day ?? []).map((action) => {
      let avail: true | string = true;
      try {
        avail = action.available?.(makeCtx(game, f, null)) ?? true;
      } catch (e) {
        console.error(e);
        avail = 'Error';
      }
      return { f, action, avail };
    }),
  );
  const threshold = voteThresholdFor(game, { id: '', day, nominator: '', nominee: '', votes: [], closed: false });
  const nightDeaths = game.deaths.filter((d) => d.phase === 'night' && d.n === day);
  // Win conditions first: they matter more than marker housekeeping.
  const standing = useMemo(() => [...standingHints(game)].sort((a, b) => Number(b.level === 'win') - Number(a.level === 'win')), [game]);
  const nominating = pick?.key === 'nominate';
  const openVote = today.find((n) => !n.closed);
  const afterVote = useGameUI((s) => s.afterVote);

  const apply = (h: Hint) => applyHint(game, h);

  const exiled = (id: string) => !!game.memory[`exiled:${id}`];
  const travellers = game.seats.filter((s) => s.isTraveller && !exiled(s.id));
  // Nominate: tap nominator then nominee in the circle. Nominating a traveller
  // is a call for exile: anyone (even dead) may call one, at any time.
  const startNominate = (exileOnly = false, only: string[] = []) =>
    setPick({
      key: 'nominate',
      max: 2,
      selected: [],
      prompt: exileOnly ? 'Tap who calls for the exile, then the traveller' : 'Tap the nominator, then the nominee',
      filter: (s, picked) => {
        if (riot && !exileOnly) {
          // Riot: the dead nominee nominates next; anyone alive may be nominated, again and again.
          if (picked.length === 0) return null;
          if (s.isTraveller) return exiled(s.id) ? 'Already exiled' : null;
          return s.dead ? 'Dead' : null;
        }
        if (only.length) {
          // Anyone may still call for an exile; only `only` may nominate again.
          if (picked.length === 0) return null;
          const by = game.seats.find((x) => x.id === picked[0]);
          if (s.isTraveller) return exiled(s.id) ? 'Already exiled' : null;
          if (!only.includes(by?.id ?? '')) return `${by?.name} may only call for an exile`;
          if (today.some((n) => n.nominee === s.id && !n.exile)) return 'Already nominated today';
          return null;
        }
        if (picked.length === 0) {
          if (exileOnly || travellers.length) return null;
          if (s.dead) return 'Dead players cannot nominate';
          if (today.some((n) => n.nominator === s.id && !n.exile)) return 'Already nominated today';
          return null;
        }
        const by = game.seats.find((x) => x.id === picked[0]);
        if (s.isTraveller) return exiled(s.id) ? 'Already exiled' : null;
        if (exileOnly) return 'Only travellers can be exiled';
        if (by?.dead) return 'Dead players can only call for exiles';
        if (today.some((n) => n.nominator === by?.id && !n.exile)) return `${by?.name} already nominated today`;
        if (today.some((n) => n.nominee === s.id && !n.exile)) return 'Already nominated today';
        return null;
      },
    });
  const toExecute = !executedToday ? (riot ? null : block) : secondBlock;
  const passedExile = today.find((n) => n.exile && n.closed && !exiled(n.nominee) && voteCount(n) >= voteThresholdFor(game, n));

  useEffect(() => {
    if (nominating && pick!.selected.length === 2) {
      const [a, b] = pick!.selected;
      const nominee = game.seats.find((s) => s.id === b);
      let next = nominate(game, a, b, !!nominee?.isTraveller);
      if (riot && !nominee?.isTraveller) {
        // No vote: record it closed at 0 and surface the Riot death straight away.
        next = closeVote(next, next.nominations[next.nominations.length - 1].id, [], 0);
        const hs = nominationHints(next, a, b);
        useGameUI.setState({ afterVote: hs.length ? hs : null });
      }
      commit(next);
      setPick(null);
      buzz(15);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.selected.length, nominating]);

  const beginVote = (n: Nomination) => {
    const i = game.seats.findIndex((s) => s.id === n.nominee);
    const order = game.seats.map((_, k) => game.seats[(i + 1 + k) % game.seats.length].id);
    setVote({ nominationId: n.id, hands: [], cursor: 0, order });
  };

  // (A vote restored after a reload only counts if its nomination is still open.)
  if (vote && game.nominations.some((n) => n.id === vote.nominationId && !n.closed)) return <VotePanel game={game} />;

  return (
    <div className="dock-scroll">
      <div className="dock-head">
        <h3 className="grow">Day {day}</h3>
        <DayTimer />
      </div>
      <div className="day-stats">
        <div>
          <b>{game.seats.filter((s) => !s.dead).length}</b>
          <span>alive</span>
        </div>
        <div>
          <b>{threshold}</b>
          <span>to execute</span>
        </div>
        <div>
          <b>{game.seats.filter((s) => !s.dead || s.ghostVote).length}</b>
          <span>votes</span>
        </div>
      </div>
      {day > 0 && (
        <div className="small muted" style={{ margin: '6px 2px 8px' }}>
          {nightDeaths.length ? `Last night: ${nightDeaths.map((d) => game.seats.find((s) => s.id === d.seatId)?.name).join(', ')} died.` : 'Nobody died last night.'}
        </div>
      )}
      {standing.length > 0 && (
        <div className="col" style={{ gap: 6, marginBottom: 8 }}>
          {standing.map((h, i) => (
            <HintView key={i} hint={h} lookup={lookup} onApply={apply} />
          ))}
        </div>
      )}

      {today.length > 0 && (
        <div className="noms">
          {today.map((n) => (
            <NominationRow key={n.id} game={game} n={n} onBlock={block?.nomination.id === n.id} onVote={() => beginVote(n)} />
          ))}
        </div>
      )}
      {riot && (
        <div className="hint rule" style={{ marginTop: 8 }}>
          <div className="small">{riot}</div>
        </div>
      )}
      {openVote && <NominationHints game={game} n={openVote} />}
      {afterVote && afterVote.length > 0 && (
        <div className="col" style={{ gap: 6, marginTop: 8 }}>
          {afterVote.map((h, i) => (
            <HintView
              key={i}
              hint={h}
              lookup={lookup}
              onApply={apply}
            />
          ))}
          <button className="btn small ghost" onClick={() => useGameUI.setState({ afterVote: null })}>
            Dismiss
          </button>
        </div>
      )}

      {fabledActions.length > 0 && (
        <div className="col" style={{ gap: 6, marginTop: 10 }}>
          <div className="label">Fabled & Loric</div>
          {fabledActions.map(({ f, action, avail }) => (
            <button
              key={f + action.id}
              className="btn block small"
              disabled={avail !== true}
              onClick={() =>
                setFabledAction({
                  title: action.label,
                  characterId: f,
                  seat: null,
                  choose: action.choose,
                  resolve: (ch) => action.resolve(makeCtx(game, f, null), ch),
                  hints: (ch) => action.hints?.(makeCtx(game, f, null), ch) ?? [],
                })
              }
            >
              <Zap size={15} /> {action.label}
              {avail !== true && <span className="tiny faint">· {avail}</span>}
            </button>
          ))}
        </div>
      )}
      <ActionRunner game={game} action={fabledAction} onClose={() => setFabledAction(null)} />

      <div className="dock-foot col" style={{ gap: 8 }}>
        {nominating ? (
          <button className="btn block" onClick={() => setPick(null)}>
            <X size={16} /> Cancel nomination
          </button>
        ) : openVote ? (
          <button className="btn primary big block" onClick={() => beginVote(openVote)}>
            <Hand size={18} /> Count the votes on {game.seats.find((s) => s.id === openVote.nominee)?.name}
          </button>
        ) : executedToday && again.length ? (
          <button className="btn big block" onClick={() => startNominate(false, again)}>
            <Megaphone size={18} /> Nominate again ({again.map((id) => game.seats.find((s) => s.id === id)?.name).join(', ')})
          </button>
        ) : (
          <button className="btn big block" onClick={() => startNominate(!!executedToday)} disabled={!!executedToday && !travellers.length}>
            <Megaphone size={18} /> {executedToday ? (travellers.length ? 'Call for an exile' : 'Executed today') : 'New nomination'}
          </button>
        )}
        {passedExile && !nominating && !openVote && (
          <button
            className="btn danger big block"
            onClick={() => {
              commit(exile(game, passedExile.nominee));
              bell('death');
              buzz([20, 60, 20]);
              toast(`${game.seats.find((s) => s.id === passedExile.nominee)?.name} is exiled`, { label: 'Undo', run: () => useApp.getState().undo() });
            }}
          >
            <Gavel size={18} /> Exile {game.seats.find((s) => s.id === passedExile.nominee)?.name} ({voteCount(passedExile)} votes)
          </button>
        )}
        {toExecute && !openVote && (
          <button
            className="btn danger big block"
            onClick={() => {
              const target = toExecute.nomination.nominee;
              const victim = game.seats.find((s) => s.id === target)!;
              const nominationId = toExecute.nomination.id;
              // Protections (Devil's Advocate, Fool, Tea Lady, Sailor...) apply by default;
              // the storyteller can still overrule with one tap.
              let blocking: ReturnType<typeof protectionsDetailed> = [];
              try {
                blocking = victim.dead ? [] : protectionsDetailed(makeCtx(game, victim.character ?? '', victim), victim, 'execution', 'execution').filter((p) => p.blocks);
              } catch (e) {
                console.error(e);
              }
              const hints = executionHints(game, target, nominationId).filter((h) => !(blocking.length && h.action === `${victim.name} survives`));
              let next = execute(game, target, { nominationId, dies: blocking.length === 0 });
              if (blocking.length) next = applyEffects(next, blocking.flatMap((p) => p.effects ?? []));
              commit(next);
              bell('death');
              buzz([20, 60, 20]);
              const saved: Hint[] = blocking.length
                ? [
                    ...blocking.map((p): Hint => ({ level: 'rule', source: p.source, text: p.reason })),
                    {
                      level: 'warn',
                      text: `If the protection should not apply, ${victim.name} dies instead.`,
                      effects: [{ type: 'execute', seatId: target, insteadOf: target, dies: true, nominationId }],
                      action: `${victim.name} dies`,
                    },
                  ]
                : [];
              const triggers = [...saved, ...hints, ...executionDeathHints(next, target)];
              // A pending trigger (Zombuul registering dead, Scarlet Woman, Fool, Devil's Advocate) can
              // undo the win: offer the win only when nothing is left to resolve (the day dock shows it after).
              setAfterExec([...triggers, ...(triggers.some((h) => h.effects?.length) ? [] : genericWin(next).filter((h) => h.level === 'win'))]);
            }}
          >
            <Gavel size={18} /> Execute {game.seats.find((s) => s.id === toExecute.nomination.nominee)?.name} ({toExecute.votes} votes)
          </button>
        )}
        <button className="btn block" onClick={() => setConfirmNight(true)}>
          <Moon size={17} /> End the day
        </button>
      </div>

      <Sheet open={!!afterExec} onClose={() => setAfterExec(null)} title="Executed" footer={<button className="btn primary block" onClick={() => setAfterExec(null)}>Continue</button>}>
        {afterExec?.length ? (
          <div className="col">
            {afterExec.map((h, i) => (
              <HintView
                key={i}
                hint={h}
                lookup={lookup}
                onApply={(hh) => {
                  apply(hh);
                  // Keep the other triggers (e.g. Godfather + Moonchild) on screen.
                  const rest = afterExec.filter((x) => x !== hh);
                  setAfterExec(rest.length ? rest : null);
                }}
              />
            ))}
          </div>
        ) : (
          <p className="muted">Nothing special happens. Announce the execution.</p>
        )}
      </Sheet>
      <Sheet
        open={confirmNight}
        onClose={() => setConfirmNight(false)}
        title={`End day ${day}?`}
        footer={
          <>
            <button className="btn block" onClick={() => setConfirmNight(false)}>
              Not yet
            </button>
            <button
              className="btn primary block"
              onClick={() => {
                setConfirmNight(false);
                useGameUI.setState({ afterVote: null });
                commit(startNight(game));
                bell('dusk');
              }}
            >
              <Moon size={17} /> Night falls
            </button>
          </>
        }
      >
        <p className="muted" style={{ marginTop: 0 }}>
          {executedToday ? `${game.seats.find((s) => s.id === executedToday.seatId)?.name} was executed today.` : block ? `${game.seats.find((s) => s.id === block.nomination.nominee)?.name} is on the block but has not been executed.` : 'No execution today.'}
        </p>
        {confirmNight && <DuskWins game={game} onApplied={() => setConfirmNight(false)} />}
      </Sheet>
    </div>
  );
}

/** Wins that trigger as the day ends (Mayor with 3 alive and no execution...), shown before night falls. */
function DuskWins({ game, onApplied }: { game: Game; onApplied: () => void }) {
  const lookup = makeLookup(game.script);
  const wins = useMemo(() => duskHints(startNight(game)).filter((h) => h.level === 'win'), [game]);
  if (!wins.length) return null;
  return (
    <div className="col" style={{ gap: 6 }}>
      {wins.map((h, i) => (
        <HintView
          key={i}
          hint={h}
          lookup={lookup}
          onApply={(hh) => {
            commit(applyEffects(game, hh.effects ?? []));
            onApplied();
          }}
        />
      ))}
    </div>
  );
}

function NominationRow({ game, n, onBlock, onVote }: { game: Game; n: Nomination; onBlock: boolean; onVote: () => void }) {
  const nm = (id: string) => game.seats.find((s) => s.id === id)?.name ?? '?';
  return (
    <div className={`nom-row ${onBlock ? 'block' : ''}`}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div>
          <b>{nm(n.nominator)}</b> <span className="muted">{n.exile ? 'exiles' : '→'}</span> <b>{nm(n.nominee)}</b>
        </div>
        {n.closed && n.votes.length > 0 && <div className="tiny faint">{n.votes.map(nm).join(', ')}</div>}
      </div>
      {n.closed ? (
        <button className="nom-count" onClick={onVote}>
          {voteCount(n)}
          {onBlock && <span className="tag gold">on the block</span>}
        </button>
      ) : (
        <span className="tag">voting…</span>
      )}
    </div>
  );
}

/**
 * Apply a hint's effects, then queue what they trigger (a Witch-cursed
 * Sweetheart dying, a madness execution of the good twin...) in the
 * after-vote list, replacing the hint just applied.
 */
function applyHint(game: Game, h: Hint) {
  const fx = h.effects ?? [];
  const next = applyEffects(game, fx);
  commit(next);
  toast(h.action ?? 'Done', { label: 'Undo', run: () => useApp.getState().undo() });
  const follow = followUpHints(game, next, fx);
  const rest = (useGameUI.getState().afterVote ?? []).filter((x) => x !== h);
  useGameUI.setState({ afterVote: rest.length || follow.length ? [...rest, ...follow] : null });
}

function NominationHints({ game, n }: { game: Game; n: Nomination }) {
  const lookup = makeLookup(game.script);
  const hints = nominationHints(game, n.nominator, n.nominee);
  if (!hints.length) return null;
  return (
    <div className="col" style={{ gap: 6, marginTop: 8 }}>
      {hints.map((h, i) => (
        <HintView
          key={i}
          hint={h}
          lookup={lookup}
          onApply={(hh) => applyHint(game, hh)}
        />
      ))}
    </div>
  );
}

function VotePanel({ game }: { game: Game }) {
  const { vote, setVote } = useGameUI();
  const n = game.nominations.find((x) => x.id === vote!.nominationId)!;
  const [override, setOverride] = useState<number | null>(null);
  if (!vote || !n) return null;
  const nm = (id: string) => game.seats.find((s) => s.id === id)?.name ?? '?';
  const day = n.day;
  const threshold = voteThresholdFor(game, n);
  const best = Math.max(0, ...game.nominations.filter((x) => x.day === day && x.closed && x.id !== n.id && !x.exile).map(voteCount));
  const count = override ?? vote.hands.length;
  const need = n.exile ? threshold : Math.max(threshold, best + (best >= threshold ? 1 : 0));
  // Everyone may vote on an exile, dead or alive, without spending a ghost vote.
  const mayVote = (s: { dead: boolean; ghostVote: boolean } | undefined) => !!s && (n.exile || !s.dead || s.ghostVote);
  const order = vote.order;
  const cur = order[vote.cursor];
  const curSeat = game.seats.find((s) => s.id === cur);
  const canVote = mayVote(curSeat);
  const step = (up: boolean) => {
    if (!cur) return;
    buzz(up ? 14 : 6);
    const hands = up ? [...new Set([...vote.hands, cur])] : vote.hands.filter((x) => x !== cur);
    let k = vote.cursor + 1;
    // skip players who can't vote
    while (k < order.length) {
      const s = game.seats.find((x) => x.id === order[k]);
      if (mayVote(s)) break;
      k++;
    }
    setVote({ ...vote, hands, cursor: k });
  };
  const finish = () => {
    const ordered = order.filter((id) => vote.hands.includes(id));
    const next = closeVote(game, n.id, ordered, override ?? undefined);
    commit(next);
    setVote(null);
    const after = voteClosedHints(next, n.id);
    useGameUI.setState({ afterVote: after.length ? after : null });
    const c = override ?? ordered.length;
    toast(n.exile ? (c >= need ? `${c} votes — ${nm(n.nominee)} may be exiled` : `${c} vote${c === 1 ? '' : 's'} — not enough to exile`) : c >= need ? `${nm(n.nominee)} is on the block with ${c}` : best >= threshold && c === best ? `Tied at ${c} — nobody is on the block` : `${c} vote${c === 1 ? '' : 's'} — not enough`);
  };
  const done = vote.cursor >= order.length;
  return (
    <div className="dock-scroll">
      <div className="dock-head">
        <h3 className="grow">
          {nm(n.nominator)} {n.exile ? 'exiles' : 'nominates'} {nm(n.nominee)}
        </h3>
        <button className="icon-btn" onClick={() => setVote(null)} aria-label="Cancel vote">
          <X />
        </button>
      </div>
      <div className="vote-count">
        <div className={`vc-num ${count >= need ? 'ok' : ''}`}>{count}</div>
        <div className="small muted">
          {n.exile ? `${threshold} needed to exile` : best >= threshold ? `${best} to tie, ${best + 1} to beat` : `${threshold} to put on the block`}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button className="btn small ghost" onClick={() => setOverride(Math.max(0, count - 1))}>
            −1
          </button>
          <button className="btn small ghost" onClick={() => setOverride(count + 1)}>
            +1
          </button>
          {override !== null && (
            <button className="btn small ghost" onClick={() => setOverride(null)}>
              <Undo2 size={13} />
            </button>
          )}
        </div>
      </div>
      {!done ? (
        <div className="sweep">
          <div className="small muted">The hand points at</div>
          <div className="sweep-name">
            {nm(cur)}
            {curSeat?.dead && !n.exile && <span className="tag">{curSeat.ghostVote ? 'ghost vote' : 'no vote'}</span>}
          </div>
          <div className="row" style={{ gap: 10, width: '100%' }}>
            <button className="btn big grow" onClick={() => step(false)}>
              Hand down
            </button>
            <button className="btn primary big grow" onClick={() => step(true)} disabled={!canVote}>
              <Hand size={18} /> Hand up
            </button>
          </div>
          <div className="tiny faint">Or tap players in the circle to raise/lower hands.</div>
        </div>
      ) : (
        <div className="sweep">
          <div className="small muted">Every hand has been counted.</div>
        </div>
      )}
      <div className="dock-foot">
        <button className="btn primary big block" onClick={finish}>
          <Check size={18} /> {done ? 'Record the vote' : 'Stop here and record'}
        </button>
      </div>
    </div>
  );
}

function DayTimer() {
  const [end, setEnd] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!end) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= end) {
        bell('dawn');
        buzz([100, 80, 100]);
        setEnd(null);
      }
    }, 250);
    return () => clearInterval(t);
  }, [end]);
  const left = end ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
  return (
    <>
      <button className={`chip ${end ? 'on' : ''}`} onClick={() => (end ? setEnd(null) : setOpen(true))}>
        <Timer size={14} />
        {end ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Timer'}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Timer">
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {[1, 2, 3, 5, 8, 10].map((m) => (
            <button
              key={m}
              className="btn"
              onClick={() => {
                setEnd(Date.now() + m * 60000);
                setNow(Date.now());
                setOpen(false);
              }}
            >
              {m} min
            </button>
          ))}
        </div>
      </Sheet>
    </>
  );
}

export { update };

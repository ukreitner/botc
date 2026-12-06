// The night: one step at a time, in wake order, with the computed answer,
// legal targets in the circle, cards to flash, and consequences to confirm.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Check, ChevronLeft, ChevronRight, Eye, List, SkipForward, Sparkles, Sun, X } from 'lucide-react';
import type { Card, Game, StepChoice } from '../../engine/types';
import { GUIDE, makeLookup } from '../../engine/data';
import { buildNight, type NightStep } from '../../engine/night';
import { confirmStep, emptyChoice, stepOutcome } from '../../engine/resolve';
import { applyEffects, markStep, recordShown, startDay, update } from '../../engine/game';
import { dawnHints, duskHints, genericWin, holders, standingHints } from '../../engine/hints';
import { makeCtx } from '../../rules/ctx';
import type { Hint } from '../../rules/types';
import { maxPlayers } from '../../rules/common';
import { commit, useApp } from '../../store';
import { useGameUI } from '../gameUi';
import { CharArt, HintView, Token, toast } from '../kit';
import { CharacterGrid } from './pickers';
import { CardBuilder } from './CardBuilder';
import { CardFace } from './ShowCard';
import { EditableCard, remapPlayers } from './EditableCard';
import { describeEffects } from './ActionRunner';
import { bell, buzz } from '../feedback';

const GRIMOIRE_VIEWERS = new Set(['spy', 'widow']);

export function NightDock({ game }: { game: Game }) {
  const steps = useMemo(() => buildNight(game), [game]);
  const done = new Set(game.night?.done ?? []);
  const skipped = new Set(game.night?.skipped ?? []);
  const firstOpen = steps.find((s) => s.wakes === true && !done.has(s.id) && !skipped.has(s.id));
  const [focusId, setFocusId] = useState<string | null>(null);
  const [list, setList] = useState(false);
  const [showStanding, setShowStanding] = useState(false);
  const standing = useMemo(() => standingHints(game).filter((h) => h.level !== 'win'), [game]);
  const focus = steps.find((s) => s.id === focusId) ?? firstOpen ?? steps[steps.length - 1];

  // Keep the focus sensible when steps change (e.g. a death adds a Ravenkeeper step).
  useEffect(() => {
    if (focusId && !steps.some((s) => s.id === focusId)) setFocusId(null);
  }, [steps, focusId]);

  useEffect(() => {
    useGameUI.setState({ acting: focus?.seatId ?? null });
    return () => useGameUI.setState({ acting: null });
  }, [focus?.seatId]);

  // The Spy and the Widow look at the grimoire: the bluffs aren't part of it.
  const viewing = focus?.kind === 'character' && GRIMOIRE_VIEWERS.has(focus.characterId ?? '');
  useEffect(() => {
    useGameUI.setState({ playerViewing: viewing });
    return () => useGameUI.setState({ playerViewing: false });
  }, [viewing]);

  const waking = steps.filter((s) => s.wakes === true);
  const idx = waking.findIndex((s) => s.id === focus?.id);
  const go = (d: 1 | -1) => {
    const next = waking[idx + d];
    if (next) setFocusId(next.id);
  };
  const advance = () => setFocusId(null);

  if (list)
    return (
      <div className="dock-scroll">
        <div className="dock-head">
          <h3 className="grow">Night {game.night?.n} order</h3>
          <button className="btn small" onClick={() => setList(false)}>
            Back to step
          </button>
        </div>
        <div className="night-list">
          {steps.map((s) => (
            <StepRow
              key={s.id}
              game={game}
              step={s}
              state={done.has(s.id) ? 'done' : skipped.has(s.id) ? 'skipped' : s.wakes === true ? 'open' : 'off'}
              current={s.id === focus?.id}
              onClick={() => {
                setFocusId(s.id);
                setList(false);
              }}
            />
          ))}
        </div>
      </div>
    );

  if (!focus) return null;
  return (
    <div className="dock-scroll">
      <div className="night-progress">
        {waking.map((s) => (
          <button key={s.id} className={`np-dot ${done.has(s.id) ? 'done' : ''} ${skipped.has(s.id) ? 'skipped' : ''} ${s.id === focus.id ? 'cur' : ''}`} onClick={() => setFocusId(s.id)} aria-label={s.id} />
        ))}
      </div>
      <div className="dock-head">
        <button className="icon-btn" onClick={() => go(-1)} disabled={idx <= 0} aria-label="Previous step">
          <ChevronLeft />
        </button>
        <div className="grow center small muted">
          Step {idx + 1} of {waking.length}
        </div>
        {standing.length > 0 && (
          <button className={`chip ${showStanding ? 'on' : ''}`} onClick={() => setShowStanding(!showStanding)} aria-label="Standing reminders">
            <AlertTriangle size={13} /> {standing.length}
          </button>
        )}
        <button className="icon-btn" onClick={() => setList(true)} aria-label="Night order">
          <List />
        </button>
        <button className="icon-btn" onClick={() => go(1)} disabled={idx >= waking.length - 1} aria-label="Next step">
          <ChevronRight />
        </button>
      </div>
      {showStanding && standing.length > 0 && <Hints game={game} hints={standing} />}
      <StepView key={focus.id} game={game} step={focus} isDone={done.has(focus.id)} onAdvance={advance} />
    </div>
  );
}

function StepRow({ game, step, state, current, onClick }: { game: Game; step: NightStep; state: 'done' | 'skipped' | 'open' | 'off'; current: boolean; onClick: () => void }) {
  const lookup = makeLookup(game.script);
  const c = step.characterId ? lookup(step.characterId) : undefined;
  const seat = step.seatId ? game.seats.find((s) => s.id === step.seatId) : undefined;
  return (
    <button className={`night-row ${state} ${current ? 'cur' : ''}`} onClick={onClick}>
      <div className="nr-token">{c ? <CharArt c={c} size={34} dim={state === 'off'} /> : <MarkerIcon kind={step.kind} />}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="nr-title">
          {c?.name ?? markerTitle(step)}
          {seat && <span className="muted"> · {seat.name}</span>}
          {step.perceivedOnly && <span className="tag">thinks</span>}
        </div>
        {state === 'off' && <div className="tiny faint">{step.wakes as string}</div>}
      </div>
      {state === 'done' && <Check size={18} color="var(--ok)" />}
      {state === 'skipped' && <SkipForward size={16} className="faint" />}
    </button>
  );
}

function markerTitle(s: NightStep): string {
  return s.kind === 'dusk' ? 'Dusk' : s.kind === 'minionInfo' ? 'Minion info' : s.kind === 'demonInfo' ? 'Demon info' : s.kind === 'dawn' ? 'Dawn' : s.id;
}

function MarkerIcon({ kind }: { kind: NightStep['kind'] }) {
  return <div className={`marker-icon ${kind}`}>{kind === 'dawn' ? <Sun size={18} /> : kind === 'dusk' ? '☾' : kind === 'minionInfo' ? 'M' : 'D'}</div>;
}

// ---------------------------------------------------------------------------

function StepView({ game, step, isDone, onAdvance }: { game: Game; step: NightStep; isDone: boolean; onAdvance: () => void }) {
  if (step.kind === 'dusk') return <DuskView game={game} step={step} isDone={isDone} onAdvance={onAdvance} />;
  if (step.kind === 'dawn') return <DawnView game={game} />;
  if (step.kind === 'minionInfo' || step.kind === 'demonInfo') return <EvilInfoView game={game} step={step} isDone={isDone} onAdvance={onAdvance} />;
  return <CharacterStep game={game} step={step} isDone={isDone} onAdvance={onAdvance} />;
}

function Guide({ step }: { step: NightStep }) {
  const [open, setOpen] = useState(false);
  const text = step.guide?.instructions;
  if (!text) return null;
  return (
    <div className="guide">
      <button className="row small" style={{ color: 'var(--text-2)', gap: 6 }} onClick={() => setOpen(!open)}>
        <BookOpen size={15} /> {open ? 'Hide' : 'Storyteller guide'}
      </button>
      {open && <div className="guide-text small">{text}</div>}
    </div>
  );
}

function useApplyHint(game: Game) {
  return (h: Hint) => {
    commit(applyEffects(game, h.effects ?? []));
    toast(h.action ?? 'Done', { label: 'Undo', run: () => useApp.getState().undo() });
  };
}

function Hints({ game, hints }: { game: Game; hints: Hint[] }) {
  const lookup = makeLookup(game.script);
  const apply = useApplyHint(game);
  if (!hints.length) return null;
  return (
    <div className="col" style={{ gap: 6, margin: '10px 0' }}>
      {hints.map((h, i) => (
        <HintView key={i} hint={h} lookup={lookup} onApply={apply} />
      ))}
    </div>
  );
}

function DoneBar({ label, onDone, onSkip, isDone, disabled }: { label: string; onDone: () => void; onSkip?: () => void; isDone: boolean; disabled?: boolean }) {
  return (
    <div className="dock-foot row">
      {onSkip && !isDone && (
        <button className="btn" onClick={onSkip}>
          <SkipForward size={16} /> Skip
        </button>
      )}
      <button className="btn primary block grow" onClick={onDone} disabled={disabled}>
        <Check size={18} /> {isDone ? 'Done again' : label}
      </button>
    </div>
  );
}

function DuskView({ game, step, isDone, onAdvance }: { game: Game; step: NightStep; isDone: boolean; onAdvance: () => void }) {
  const hints = duskHints(game);
  return (
    <div className="step-body">
      <div className="step-hero">
        <MarkerIcon kind="dusk" />
        <div>
          <h3>Dusk</h3>
          <div className="small muted">Everyone closes their eyes.</div>
        </div>
      </div>
      <Hints game={game} hints={hints} />
      <Guide step={step} />
      <DoneBar
        label="Everyone is asleep"
        isDone={isDone}
        onDone={() => {
          commit(markStep(game, step.id, 'done'));
          onAdvance();
        }}
      />
    </div>
  );
}

function EvilInfoView({ game, step, isDone, onAdvance }: { game: Game; step: NightStep; isDone: boolean; onAdvance: () => void }) {
  const lookup = makeLookup(game.script);
  const showCard = useGameUI((s) => s.showCard);
  const demons = game.seats.filter((s) => lookup(s.character ?? '')?.team === 'demon');
  const minions = game.seats.filter((s) => lookup(s.character ?? '')?.team === 'minion');
  const which = step.kind === 'minionInfo' ? 'minionInfo' : 'demonInfo';
  const hints: Hint[] = [];
  for (const h of holders(game)) {
    if (!h.rules.evilInfo) continue;
    try {
      // Several holders of one character (Legion, Village Idiot) give the same hint once.
      for (const x of h.rules.evilInfo(makeCtx(game, h.cid, h.seat), which)) if (!hints.some((y) => y.text === x.text)) hints.push({ source: h.cid, ...x });
    } catch (e) {
      console.error(e);
    }
  }
  const bluffs = game.bluffs.filter((b): b is string => !!b);
  const cards: { label: string; card: Card; to?: string }[] =
    which === 'minionInfo'
      ? [{ label: 'This is the Demon', card: { kind: 'thisIsTheDemon', players: demons.map((d) => d.id) } }]
      : [
          { label: 'These are your minions', card: { kind: 'theseAreYourMinions', players: minions.map((m) => m.id) }, to: demons[0]?.id },
          { label: 'Bluffs', card: { kind: 'bluffs', characters: bluffs }, to: demons[0]?.id },
        ];
  return (
    <div className="step-body">
      <div className="step-hero">
        <MarkerIcon kind={step.kind} />
        <div className="grow">
          <h3>{which === 'minionInfo' ? 'Minion info' : 'Demon info'}</h3>
          <div className="small muted">{step.reminder}</div>
        </div>
      </div>
      <div className="evil-list">
        <div>
          <span className="label">Demon</span> {demons.map((d) => `${d.name} (${lookup(d.character!)?.name})`).join(', ') || '—'}
        </div>
        <div>
          <span className="label">Minions</span> {minions.map((d) => `${d.name} (${lookup(d.character!)?.name})`).join(', ') || '—'}
        </div>
        {which === 'demonInfo' && (
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <span className="label">Bluffs</span>
            {bluffs.length ? bluffs.map((b) => <CharArt key={b} c={lookup(b)} size={30} />) : <span className="small" style={{ color: 'var(--warn)' }}>none chosen — set them in the menu</span>}
          </div>
        )}
      </div>
      <div className="card-buttons">
        {cards.map((c) => (
          <button key={c.label} className="btn" onClick={() => showCard({ card: c.card, seatId: c.to, stepId: step.id })}>
            <Eye size={16} /> {c.label}
          </button>
        ))}
      </div>
      <Hints game={game} hints={hints} />
      <Guide step={step} />
      <DoneBar
        label="Done"
        isDone={isDone}
        onSkip={() => {
          commit(markStep(game, step.id, 'skipped'));
          onAdvance();
        }}
        onDone={() => {
          commit(markStep(game, step.id, 'done'));
          onAdvance();
        }}
      />
    </div>
  );
}

function DawnView({ game }: { game: Game }) {
  const lookup = makeLookup(game.script);
  const pending = game.night?.pendingDeaths ?? [];
  const died = game.night?.diedTonight ?? [];
  // Hints for "after deaths" — preview on a hypothetical dawn.
  const preview = startDay(game);
  const hints = dawnHints(preview);
  // The night's deaths can end the game (2 alive, the Demon dead): say so before waking the town.
  const wins = genericWin(preview).filter((h) => h.level === 'win');
  const steps = buildNight(game);
  const open = steps.filter((s) => s.wakes === true && s.kind === 'character' && !game.night?.done.includes(s.id) && !game.night?.skipped.includes(s.id));
  const names = [...new Set([...died, ...pending.map((p) => p.seatId)])].map((id) => game.seats.find((s) => s.id === id)?.name);
  return (
    <div className="step-body">
      <div className="step-hero">
        <MarkerIcon kind="dawn" />
        <div>
          <h3>Dawn</h3>
          <div className="small muted">{names.length ? `Announce: ${names.join(', ')} died tonight.` : 'Nobody died tonight.'}</div>
        </div>
      </div>
      {pending.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          {pending.map((p) => (
            <div key={p.seatId} className="hint warn">
              <CharArt c={lookup(p.by)} size={26} />
              <div className="grow">
                <b>{game.seats.find((s) => s.id === p.seatId)?.name}</b> dies{p.by ? ` (${lookup(p.by)?.name})` : ''}
              </div>
              <button className="btn small" onClick={() => commit(applyEffects(game, [{ type: 'cancelDeath', seatId: p.seatId }]))}>
                <X size={14} /> Survives
              </button>
            </div>
          ))}
        </div>
      )}
      {open.length > 0 && (
        <div className="hint" style={{ marginTop: 8 }}>
          <div className="small">
            {open.length} step{open.length === 1 ? '' : 's'} not done: {open.map((s) => lookup(s.characterId!)?.name).join(', ')}
          </div>
        </div>
      )}
      <Hints game={game} hints={hints} />
      {wins.map((h, i) => (
        <HintView key={i} hint={h} lookup={lookup} onApply={(hh) => commit(applyEffects(preview, hh.effects ?? []))} />
      ))}
      <div className="dock-foot">
        <button
          className="btn primary big block"
          onClick={() => {
            commit(startDay(game));
            bell('dawn');
            buzz(20);
          }}
        >
          <Sun size={19} /> Wake the town
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function CharacterStep({ game, step, isDone, onAdvance }: { game: Game; step: NightStep; isDone: boolean; onAdvance: () => void }) {
  const lookup = makeLookup(game.script);
  const showSolutions = useApp((s) => s.settings.showSolutions);
  const showCard = useGameUI((s) => s.showCard);
  const pick = useGameUI((s) => s.pick);
  const c = lookup(step.characterId!);
  const seat = step.seatId ? game.seats.find((s) => s.id === step.seatId) : undefined;
  const actual = seat?.character ? lookup(seat.character) : undefined;
  const ch = step.action?.choose;
  const ctx = useMemo(() => makeCtx(game, step.characterId!, seat ?? null), [game, step.characterId, seat]);
  const maxP = maxPlayers(ctx, ch);
  // Toymaker: the Demon may choose not to attack (Done with nobody picked).
  const mayNotAttack = game.fabled.includes('toymaker') && c?.team === 'demon' && game.phase.kind === 'night' && game.phase.n > 1;
  const minP = mayNotAttack ? 0 : Math.min(ch?.minPlayers ?? maxP, maxP);
  const maxC = ch?.characters ?? 0;
  // A step already confirmed tonight reopens with its choice; otherwise the
  // rules may preselect one (the Boffin ability picked at setup...).
  const previous =
    game.night?.choices[step.id] ??
    (() => {
      try {
        return step.action?.suggest?.(ctx) ?? undefined;
      } catch {
        return undefined;
      }
    })();
  const [choice, setChoice] = useState<StepChoice>(previous ?? emptyChoice());
  const [builder, setBuilder] = useState(false);
  const [reveal, setReveal] = useState(showSolutions);

  // Put the circle into pick mode for this step.
  useEffect(() => {
    if (!maxP) return;
    useGameUI.setState({
      pick: {
        key: step.id,
        max: maxP,
        // Keep what's picked so far when the game changes mid-step (a hint applied, a reminder added).
        selected: choice.targets,
        prompt: ch?.prompt,
        filter: ch?.playerFilter
          ? (s, picked) => {
              try {
                return ch.playerFilter!(ctx, s, picked.map((id) => game.seats.find((x) => x.id === id)!).filter(Boolean));
              } catch {
                return null;
              }
            }
          : undefined,
      },
    });
    return () => useGameUI.setState({ pick: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.id, maxP, ctx]);

  // Mirror circle picks into the choice.
  useEffect(() => {
    if (pick?.key === step.id && pick.selected.join() !== choice.targets.join()) setChoice((c0) => ({ ...c0, targets: pick.selected }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.selected, pick?.key]);

  const ready = choice.targets.length >= minP && (maxC === 0 || choice.characters.length > 0 || (ch?.minPlayers === 0 && choice.targets.length === 0));
  const outcome = useMemo(() => stepOutcome(game, step, choice), [game, step, choice]);
  const pool = maxC ? (() => {
    try {
      return ch?.characterPool?.(ctx) ?? game.script.characters;
    } catch {
      return game.script.characters;
    }
  })() : [];
  // The storyteller's edits to the suggested cards (kept while the suggestion is unchanged).
  const computedCards = outcome.info?.cards ?? [];
  const cardsKey = JSON.stringify(computedCards);
  const [edits, setEdits] = useState<{ key: string; cards: Record<number, Card> }>({ key: '', cards: {} });
  const myEdits = edits.key === cardsKey ? edits.cards : {};
  const cards = computedCards.map((c, i) => myEdits[i] ?? c);
  const edited = Object.keys(myEdits).length > 0;
  // Swapped players carry their reminders along (Washerwoman's Townsfolk/Wrong...).
  const moved = remapPlayers(computedCards[0], cards[0]);
  const effects = moved.size ? outcome.effects.map((e) => (e.type === 'reminder' && moved.has(e.seatId) ? { ...e, seatId: moved.get(e.seatId)! } : e)) : outcome.effects;
  const fxLines = describeEffects(game, effects);

  const confirm = () => {
    const shown = (game.shown ?? []).some((s) => s.stepId === step.id && s.night === game.night?.n);
    const autoCard = !shown && cards[0] && seat ? [{ seatId: seat.id, card: cards[0] }] : [];
    commit(confirmStep(game, step, choice, effects, [...autoCard, ...(outcome.shownTo ?? [])]));
    useGameUI.setState({ pick: null });
    buzz(12);
    onAdvance();
  };

  const show = (card: Card) => showCard({ card, seatId: seat?.id, stepId: step.id });

  return (
    <div className="step-body">
      <div className="step-hero">
        <div className="step-token">
          <Token c={c} size={64} />
        </div>
        <div className="grow" style={{ minWidth: 0 }}>
          <h3>{c?.name}</h3>
          <div className="small">
            {seat ? <b>{seat.name}</b> : <span className="muted">{c?.team === 'fabled' || c?.team === 'loric' ? 'Fabled' : 'No seat — storyteller token'}</span>}
            {step.perceivedOnly && actual && <span className="tag warn">really the {actual.name}</span>}
            {step.via && <span className="tag gold">{lookup(step.via)?.name} with this ability</span>}
            {seat?.dead && <span className="tag">dead</span>}
          </div>
        </div>
      </div>
      {step.reminder && <div className="step-reminder">{step.reminder}</div>}

      {ch?.prompt && maxP > 0 && (
        <div className="pick-status">
          <span className="small muted">{ch.prompt}</span>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {choice.targets.length ? (
              choice.targets.map((t, i) => (
                <span key={t} className="chip on">
                  {maxP > 1 ? `${i + 1}. ` : ''}
                  {game.seats.find((s) => s.id === t)?.name}
                </span>
              ))
            ) : (
              <span className="small" style={{ color: 'var(--gold-2)' }}>
                Tap {maxP === 1 ? 'a player' : `${minP === maxP ? maxP : `up to ${maxP}`} players`} in the circle
                {minP === 0 ? ' (optional)' : ''}
              </span>
            )}
          </div>
        </div>
      )}
      {ch?.yesNo && (
        <div className="row" style={{ gap: 8, margin: '8px 0' }}>
          <span className="small muted grow">{ch.yesNo.prompt}</span>
          <div className="segmented">
            <button className={choice.yes === true ? 'on' : ''} onClick={() => setChoice({ ...choice, yes: true })}>
              {ch.yesNo.yes ?? 'Yes'}
            </button>
            <button className={choice.yes === false ? 'on' : ''} onClick={() => setChoice({ ...choice, yes: false })}>
              {ch.yesNo.no ?? 'No'}
            </button>
          </div>
        </div>
      )}
      {ch?.text && (
        <div style={{ margin: '8px 0' }}>
          <div className="small muted" style={{ marginBottom: 4 }}>
            {ch.text.prompt}
          </div>
          <input className="input" value={choice.note ?? ''} placeholder={ch.text.placeholder} onChange={(e) => setChoice({ ...choice, note: e.target.value })} />
        </div>
      )}
      {maxC > 0 && (
        <div style={{ margin: '8px 0' }}>
          <div className="small muted" style={{ marginBottom: 4 }}>
            {ch?.prompt ?? 'Choose a character'}
          </div>
          <CharacterGrid
            ids={pool}
            lookup={lookup}
            selected={choice.characters}
            size={44}
            onPick={(id) => {
              const has = choice.characters.includes(id);
              const next = has ? choice.characters.filter((x) => x !== id) : maxC === 1 ? [id] : [...choice.characters, id].slice(-maxC);
              setChoice({ ...choice, characters: next });
            }}
          />
        </div>
      )}

      <Hints game={game} hints={outcome.hints.filter((h) => h.level === 'warn' || h.level === 'rule')} />
      {outcome.info && (
        <div className="info-box">
          {reveal ? (
            <>
              <div className="info-headline">
                <Sparkles size={16} /> {edited ? `You'll show: ${cards.map((c) => cardSummary(game, c)).join(' · ')}` : outcome.info.headline}
              </div>
              {edited && <div className="small faint">Suggested: {outcome.info.headline}</div>}
              {outcome.info.detail && <div className="small muted">{outcome.info.detail}</div>}
            </>
          ) : (
            <button className="small" style={{ color: 'var(--gold-2)' }} onClick={() => setReveal(true)}>
              Show the computed answer
            </button>
          )}
          {cards.length > 0 && (
            <div className="info-cards">
              {cards.map((card, i) => (
                <EditableCard
                  key={i}
                  game={game}
                  card={card}
                  edited={!!myEdits[i]}
                  onChange={(c) => setEdits({ key: cardsKey, cards: { ...myEdits, [i]: c } })}
                  onReset={() => {
                    const rest = { ...myEdits };
                    delete rest[i];
                    setEdits({ key: cardsKey, cards: rest });
                  }}
                  onShow={show}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {(outcome.cards?.length ?? 0) > 0 && (
        <div className="info-cards action-cards">
          {outcome.cards!.map((card, i) => (
            <button key={i} className="info-card" onClick={() => show(card)}>
              <CardFace game={game} card={card} small />
            </button>
          ))}
        </div>
      )}

      <div className="card-buttons">
        <button className="btn small" onClick={() => setBuilder(true)}>
          <Eye size={15} /> {outcome.info ? 'Show something else' : 'Show a card'}
        </button>
        {seat && (
          <button className="btn small ghost" onClick={() => show({ kind: 'youAre', characters: [seat.perceived ?? seat.character!] })}>
            Their token
          </button>
        )}
      </div>

      <Hints game={game} hints={outcome.hints.filter((h) => h.level !== 'warn' && h.level !== 'rule')} />
      {fxLines.length > 0 && ready && (
        <div className="effects">
          <div className="label" style={{ marginBottom: 4 }}>
            When you tap done
          </div>
          {fxLines.map((l, i) => (
            <div key={i} className="small">
              • {l}
            </div>
          ))}
        </div>
      )}
      <Guide step={step} />
      <DoneBar
        label={ready ? 'Done' : maxP ? `Pick ${minP === maxP ? maxP : minP + '+'} first` : 'Done'}
        isDone={isDone}
        disabled={!ready}
        onSkip={() => {
          commit(markStep(game, step.id, 'skipped'));
          useGameUI.setState({ pick: null });
          onAdvance();
        }}
        onDone={confirm}
      />
      <CardBuilder game={game} open={builder} onClose={() => setBuilder(false)} onShow={show} />
    </div>
  );
}

/** A short description of a card, for the headline once the storyteller changed it. */
function cardSummary(game: Game, c: Card): string {
  const lookup = makeLookup(game.script);
  const parts: string[] = [];
  if (c.kind === 'yes' || c.kind === 'no') parts.push(c.kind.toUpperCase());
  if (c.kind === 'number') parts.push(String(c.number ?? 0));
  if (c.characters?.length) parts.push(c.characters.map((id) => lookup(id)?.name ?? id).join(' & '));
  if (c.players?.length) parts.push(c.players.map((id) => game.seats.find((s) => s.id === id)?.name ?? '?').join(' & '));
  return parts.join(', ') || (c.text ?? 'a card');
}

export { GUIDE, recordShown, update };

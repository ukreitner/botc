// One place that turns (night step, storyteller's choice) into what the UI
// shows and what happens: computed info, proposed effects, hints. Used by
// the night screen and by the rules tests, so tests exercise exactly what
// the storyteller sees.
import type { Game, StepChoice } from './types';
import type { NightStep } from './night';
import { makeCtx } from '../rules/ctx';
import { rulesFor } from '../rules/registry';
import type { Effect, Hint, InfoResult } from '../rules/types';
import { applyEffects, recordChoice, recordShown, update, log } from './game';
import { makeLookup } from './data';

export interface StepOutcome {
  info: InfoResult | null;
  /** Effects applied when the storyteller confirms the step. */
  effects: Effect[];
  hints: Hint[];
  /** Why the step's normal effects are suppressed (Drunk/Lunatic...), if they are. */
  suppressed?: string;
  /**
   * Cards for players other than the step's holder (Siren convert, Widow's
   * Know...). Pass them to confirmStep along with the holder's card(s) so
   * they are recorded: confirmStep(g, step, choice, effects, [...mine, ...outcome.shownTo]).
   */
  shownTo: { seatId: string; card: import('./types').Card }[];
}

export function emptyChoice(): StepChoice {
  return { targets: [], characters: [] };
}

export function stepOutcome(game: Game, step: NightStep, choice: StepChoice): StepOutcome {
  if (step.kind !== 'character' || !step.characterId) return { info: null, effects: [], hints: [], shownTo: [] };
  const seat = step.seatId ? game.seats.find((s) => s.id === step.seatId) ?? null : null;
  const ctx = makeCtx(game, step.characterId, seat);
  const a = step.action;
  const safe = <T,>(fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch (e) {
      console.error(`rule error in ${step.characterId}`, e);
      return fallback;
    }
  };
  const info = a?.info ? safe(() => a.info!(ctx, choice), null) : null;
  let effects = a?.resolve ? safe(() => a.resolve!(ctx, choice), [] as Effect[]) : [];
  const hints = a?.hints ? safe(() => a.hints!(ctx, choice), [] as Hint[]) : [];
  if (info?.caveats) hints.unshift(...info.caveats);
  if (info?.effects) effects = [...effects, ...info.effects];

  let suppressed: string | undefined;
  if (step.perceivedOnly && seat?.character) {
    const lookup = makeLookup(game.script);
    const actual = lookup(seat.character);
    suppressed = `${seat.name} is really the ${actual?.name ?? '?'} — their choice has no effect.`;
    const actualRules = rulesFor(seat.character);
    const alt = actualRules?.asPerceived
      ? safe(() => actualRules.asPerceived!(makeCtx(game, seat.character!, seat), step.characterId!, choice), { effects: [], hints: [] })
      : { effects: [], hints: [] };
    // Information for a deluded player is still shown (it's what they "learn"),
    // but no game state changes except what the actual character dictates.
    effects = alt.effects;
    hints.unshift({ level: 'warn', text: suppressed }, ...alt.hints);
  }
  if (step.via && seat) {
    const lookup = makeLookup(game.script);
    hints.unshift({ level: 'info', text: `${seat.name} is the ${lookup(step.via)?.name ?? step.via} with the ${lookup(step.characterId)?.name ?? step.characterId} ability.` });
  }
  return { info, effects, hints, suppressed, shownTo: suppressed ? [] : info?.shownTo ?? [] };
}

/** Apply a step: record the choice and shown cards, apply effects, mark done. */
export function confirmStep(game: Game, step: NightStep, choice: StepChoice, effects: Effect[], shown: { seatId: string; card: import('./types').Card }[] = []): Game {
  let g = applyEffects(game, effects);
  g = update(g, (d) => {
    if (step.characterId) recordChoice(d, step.id, step.characterId, step.seatId, choice);
    for (const s of shown) recordShown(d, s.seatId, step.id, s.card);
    if (d.night && !d.night.done.includes(step.id)) d.night.done.push(step.id);
    if (d.night) d.night.skipped = d.night.skipped.filter((x) => x !== step.id);
    if (choice.targets.length && step.characterId) {
      const lookup = makeLookup(d.script);
      const who = step.seatId ? d.seats.find((s) => s.id === step.seatId)?.name : undefined;
      const names = choice.targets.map((t) => d.seats.find((s) => s.id === t)?.name).join(' & ');
      log(d, `${lookup(step.characterId)?.name}${who ? ` (${who})` : ''} chose ${names}`, 'choice', [...(step.seatId ? [step.seatId] : []), ...choice.targets]);
    }
  });
  return g;
}

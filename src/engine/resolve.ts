// One place that turns (night step, storyteller's choice) into what the UI
// shows and what happens: computed info, proposed effects, hints. Used by
// the night screen and by the rules tests, so tests exercise exactly what
// the storyteller sees.
import type { Game, StepChoice } from './types';
import type { NightStep } from './night';
import { makeCtx } from '../rules/ctx';
import { rulesFor } from '../rules/registry';
import type { Effect, Hint, InfoResult } from '../rules/types';
import { applyEffects, recordChoice, recordShown, rulesHolders, update, log } from './game';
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
  /** Quick-show cards the action offers besides any info (Philosopher, Cerenovus, Pit-Hag, Barber...). */
  cards?: import('./types').Card[];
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
  // Other characters may silently redirect this choice (Wrecker).
  const redirectHints: Hint[] = [];
  for (const h of rulesHolders(game)) {
    if (!h.rules.redirectChoice) continue;
    const r = safe(() => h.rules.redirectChoice!(makeCtx(game, h.cid, h.seat), step.characterId!, seat, choice), null);
    if (r) {
      choice = r.choice;
      redirectHints.push(...r.hints.map((x) => ({ source: h.cid, ...x })));
    }
  }
  const info = vortoxInfo(ctx, step, a?.info ? safe(() => a.info!(ctx, choice), null) : null);
  let effects = a?.resolve ? safe(() => a.resolve!(ctx, choice), [] as Effect[]) : [];
  // A deluded seat (Drunk, Lunatic, Marionette) has no such ability: the perceived
  // character's consequence hints ("is drunk or poisoned — no one dies", "X dies anyway")
  // would mislead, so only the actual character's asPerceived hints are shown below.
  const hints = a?.hints && !step.perceivedOnly ? safe(() => a.hints!(ctx, choice), [] as Hint[]) : [];
  if (info?.caveats) hints.unshift(...info.caveats);
  hints.unshift(...redirectHints);
  if (info?.effects) effects = [...effects, ...info.effects];

  let suppressed: string | undefined;
  if (step.perceivedOnly && seat?.character) {
    const lookup = makeLookup(game.script);
    const actual = lookup(seat.character);
    suppressed = `${seat.name} is really the ${actual?.name ?? '?'} — any info you give is fine, and nothing they choose takes effect.`;
    const actualRules = rulesFor(seat.character);
    const alt = actualRules?.asPerceived
      ? safe(() => actualRules.asPerceived!(makeCtx(game, seat.character!, seat), step.characterId!, choice), { effects: [], hints: [] })
      : { effects: [], hints: [] };
    // Information for a deluded player is still shown (it's what they "learn"),
    // but no game state changes except what the actual character dictates.
    effects = alt.effects;
    hints.unshift({ level: 'warn', text: suppressed }, ...alt.hints);
  }
  // Other characters may react to being chosen (Goon).
  if (!suppressed && choice.targets.length) {
    for (const h of rulesHolders(game)) {
      if (!h.rules.chosenBy) continue;
      const r = safe(() => h.rules.chosenBy!(makeCtx(game, h.cid, h.seat), step.characterId!, seat, choice), null);
      if (!r) continue;
      if (r.cancel) effects = effects.filter((e) => e.type === 'memory' || e.type === 'log');
      effects = [...effects, ...r.effects];
      hints.unshift(...r.hints.map((x) => ({ source: h.cid, ...x })));
    }
  }
  if (step.via && seat) {
    const lookup = makeLookup(game.script);
    hints.unshift({ level: 'info', text: `${seat.name} is the ${lookup(step.via)?.name ?? step.via} with the ${lookup(step.characterId)?.name ?? step.characterId} ability.` });
  }
  const cards = a?.cards ? safe(() => a.cards!(ctx, choice), [] as import('./types').Card[]) : [];
  return { info, effects, hints, suppressed, shownTo: suppressed ? [] : info?.shownTo ?? [], cards };
}

/**
 * Vortox: a sober Townsfolk's information must be false. Turn a number or
 * yes/no answer into a false one, keeping the true answer in the detail, so
 * the headline and the card are what to show. (Character/player answers are
 * handled by the characters themselves: Dreamer, Sage.)
 */
function vortoxInfo(ctx: ReturnType<typeof makeCtx>, step: NightStep, info: InfoResult | null): InfoResult | null {
  const seat = ctx.seat;
  if (!info || !seat || step.perceivedOnly || !ctx.h.vortoxActive()) return info;
  if (ctx.char(step.characterId)?.team !== 'townsfolk' || ctx.h.isDrunkOrPoisoned(seat) || ctx.h.hasLostAbility(seat)) return info;
  const [card, ...rest] = info.cards ?? [];
  if (card?.kind === 'number' && typeof card.number === 'number') {
    const f = card.number > 0 ? card.number - 1 : 1;
    return { ...info, headline: `Vortox: show ${f} finger${f === 1 ? '' : 's'} (any number but ${card.number})`, detail: `True answer: ${card.number}. ${info.detail ?? ''}`.trim(), cards: [{ kind: 'number', number: f }, ...rest] };
  }
  if (card?.kind === 'yes' || card?.kind === 'no') {
    const yes = card.kind === 'no';
    return { ...info, headline: `Vortox: ${yes ? 'Nod — YES' : 'Shake head — NO'} (the false answer)`, detail: `True answer: ${card.kind === 'yes' ? 'yes' : 'no'}. ${info.detail ?? ''}`.trim(), cards: [{ kind: yes ? 'yes' : 'no' }, ...rest] };
  }
  return info;
}

/** Apply a step: record the choice and shown cards, apply effects, mark done. */
export function confirmStep(game: Game, step: NightStep, choice: StepChoice, effects: Effect[], shown: { seatId: string; card: import('./types').Card }[] = []): Game {
  let g = applyEffects(game, effects);
  g = update(g, (d) => {
    if (step.characterId) recordChoice(d, step.id, step.characterId, step.seatId, choice);
    for (const s of shown) recordShown(d, s.seatId, step.id, s.card);
    if (d.night && !d.night.done.includes(step.id)) d.night.done.push(step.id);
    if (d.night) d.night.skipped = d.night.skipped.filter((x) => x !== step.id);
    if ((choice.targets.length || choice.characters.length) && step.characterId) {
      const lookup = makeLookup(d.script);
      const who = step.seatId ? d.seats.find((s) => s.id === step.seatId)?.name : undefined;
      // Character picks (Ojo, Kazali, Engineer, Hatter) belong in the log too.
      const names = [...choice.targets.map((t) => d.seats.find((s) => s.id === t)?.name), ...choice.characters.map((c) => `the ${lookup(c)?.name ?? c}`)].join(' & ');
      log(d, `${lookup(step.characterId)?.name}${who ? ` (${who})` : ''} chose ${names}`, 'choice', [...(step.seatId ? [step.seatId] : []), ...choice.targets]);
    }
  });
  return g;
}

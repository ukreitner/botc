// Test helpers for character rules.
//
//   const g = game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ...]);
//   const step = stepFor(g, 'empath');               // tonight's step for the Empath
//   const res = info(g, step, { targets: [] });       // InfoResult
//   g2 = resolve(g, step, { targets: [seat(g,'Ben').id] })  // apply proposed effects
//
// Seats are created in clockwise order. A seat spec may be
// [name, character] or [name, character, { perceived, dead, alignment, reminders: [[source,label]] }].
import { BUILTIN_SCRIPTS, OFFICIAL, parseScript } from '../engine/data';
import { applyEffects, createGame, setCharacter, startDay, startNight, update, addReminder } from '../engine/game';
import { buildNight, type NightStep } from '../engine/night';
import type { Alignment, Game, Script, Seat, StepChoice } from '../engine/types';
import { makeCtx } from '../rules/ctx';
import type { AbilityRules, Effect, Hint, InfoResult } from '../rules/types';
import { allRules } from '../rules/registry';
import { confirmStep, stepOutcome, type StepOutcome } from '../engine/resolve';

export type SeatSpec =
  | [string, string | null]
  | [string, string | null, { perceived?: string; dead?: boolean; alignment?: Alignment; reminders?: [string, string][]; traveller?: boolean }];

export function script(id: string): Script {
  const s = BUILTIN_SCRIPTS.find((x) => x.id === id);
  if (s) return s;
  if (id === 'all') return customScript(Object.keys(OFFICIAL), 'Everything');
  throw new Error(`unknown script ${id}`);
}

/** Script with arbitrary official character ids. */
export function customScript(ids: string[], name = 'Test'): Script {
  return { ...parseScript([{ id: '_meta', name }, ...ids], 'test'), id: 'test' };
}

/** Create a game in setup, seats assigned. Pass a Script or a builtin id ('tb' | 'bmr' | 'sv' | 'salt-and-lantern'). */
export function game(s: string | Script, seats: SeatSpec[]): Game {
  const sc = typeof s === 'string' ? script(s) : s;
  let g = createGame(sc, seats.map((x) => x[0]));
  g = update(g, (d) => {
    seats.forEach((spec, i) => {
      const seat = d.seats[i];
      if (spec[1]) setCharacter(d, seat.id, spec[1]);
      const o = spec[2];
      if (o?.perceived) seat.perceived = o.perceived;
      if (o?.dead) {
        seat.dead = true;
      }
      if (o?.alignment) seat.alignment = o.alignment;
      if (o?.traveller) seat.isTraveller = true;
      for (const [src, label] of o?.reminders ?? []) addReminder(d, seat.id, src, label);
    });
  });
  return g;
}

export function seat(g: Game, name: string): Seat {
  const s = g.seats.find((x) => x.name === name);
  if (!s) throw new Error(`no seat ${name}`);
  return s;
}

export function ids(g: Game, ...names: string[]): string[] {
  return names.map((n) => seat(g, n).id);
}

/** Move to night n (1 = first night). From setup, goes to night 1, then day 1, night 2, ... */
export function toNight(g: Game, n: number): Game {
  let x = g.phase.kind === 'setup' ? startNight(g) : g;
  while (!(x.phase.kind === 'night' && x.phase.n === n)) {
    x = x.phase.kind === 'night' ? startDay(x) : startNight(x);
    if ((x.phase.kind === 'night' || x.phase.kind === 'day') && x.phase.n > n) throw new Error('overshot');
  }
  return x;
}

export function toDay(g: Game, n: number): Game {
  let x = g.phase.kind === 'setup' ? startNight(g) : g;
  while (!(x.phase.kind === 'day' && x.phase.n === n)) {
    x = x.phase.kind === 'night' ? startDay(x) : startNight(x);
  }
  return x;
}

export function steps(g: Game): NightStep[] {
  return buildNight(g);
}

/** Tonight's step for a character (optionally for a specific seat name). */
export function stepFor(g: Game, characterId: string, seatName?: string): NightStep {
  const all = buildNight(g).filter((s) => s.characterId === characterId);
  const st = seatName ? all.find((s) => s.seatId === seat(g, seatName).id) : all[0];
  if (!st) throw new Error(`no night step for ${characterId}${seatName ? ' / ' + seatName : ''} (steps: ${buildNight(g).map((s) => s.id).join(', ')})`);
  return st;
}

export function choice(partial: Partial<StepChoice> = {}): StepChoice {
  return { targets: [], characters: [], ...partial };
}

function stepCtx(g: Game, step: NightStep) {
  return makeCtx(g, step.characterId!, step.seatId ? g.seats.find((s) => s.id === step.seatId)! : null);
}

export function info(g: Game, step: NightStep, c: Partial<StepChoice> = {}): InfoResult | null {
  return step.action?.info?.(stepCtx(g, step), choice(c)) ?? null;
}

export function effects(g: Game, step: NightStep, c: Partial<StepChoice> = {}): Effect[] {
  return step.action?.resolve?.(stepCtx(g, step), choice(c)) ?? [];
}

export function hints(g: Game, step: NightStep, c: Partial<StepChoice> = {}): Hint[] {
  return step.action?.hints?.(stepCtx(g, step), choice(c)) ?? [];
}

/** Legal-pick check: returns the filter's reason or null if legal. */
export function illegal(g: Game, step: NightStep, targetName: string, picked: string[] = []): string | null {
  const f = step.action?.choose?.playerFilter;
  if (!f) return null;
  const ctx = stepCtx(g, step);
  return f(ctx, seat(g, targetName), picked.map((n) => seat(g, n)));
}

/** Full outcome the storyteller sees for a step + choice (info, effects, hints incl. protections, Drunk/Lunatic suppression). */
export function outcome(g: Game, step: NightStep, c: Partial<StepChoice> = {}): StepOutcome {
  return stepOutcome(g, step, choice(c));
}

/** Resolve a step the way the UI does: record the choice, apply proposed effects (incl. info effects), mark done. */
export function resolve(g: Game, step: NightStep, c: Partial<StepChoice> = {}): Game {
  const ch = choice(c);
  const o = stepOutcome(g, step, ch);
  return confirmStep(g, step, ch, o.effects, [...(o.info?.cards ?? []).slice(0, 1).map((card) => ({ seatId: step.seatId ?? '', card })), ...o.shownTo]);
}

/** Night -> dawn -> day; applies queued deaths. */
export function dawn(g: Game): Game {
  return startDay(g);
}

export { startDay, startNight, applyEffects };

/**
 * Temporarily replace (merge into) a character's rules for a test. Returns a
 * restore function: `const undo = patchRules('chef', { actsAs: () => ['empath'] }); ...; undo();`
 */
export function patchRules(id: string, patch: Partial<AbilityRules>): () => void {
  const all = allRules();
  const had = Object.prototype.hasOwnProperty.call(all, id);
  const orig = all[id];
  all[id] = { ...(orig ?? { id }), ...patch };
  return () => {
    if (had) all[id] = orig;
    else delete all[id];
  };
}

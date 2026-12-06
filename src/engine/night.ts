// Builds the night sheet for the current game: which steps happen tonight,
// in what order, and whether each one wakes.
import { GUIDE, makeLookup, OFFICIAL_FIRST_NIGHT, OFFICIAL_OTHER_NIGHT, type GuideEntry } from './data';
import type { Character, Game, Seat } from './types';
import { rulesFor } from '../rules/registry';
import { makeCtx } from '../rules/ctx';
import type { NightAction } from '../rules/types';
import { exorcisedKey } from '../rules/common';
import { gainedAbilities, rulesHolders } from './game';

export type StepKind = 'dusk' | 'minionInfo' | 'demonInfo' | 'dawn' | 'character';

export interface NightStep {
  id: string;
  kind: StepKind;
  /** The character whose step this is (for a Drunk-as-Empath, 'empath'). */
  characterId?: string;
  /** The seat acting (for character steps). Null for fabled/global steps. */
  seatId?: string;
  /** True when the seat only believes it holds this character (Drunk, Lunatic, Marionette). */
  perceivedOnly?: boolean;
  /** Set when this is an ability the seat gained (actsAs): the seat's own character id (Philosopher, Cannibal...). */
  via?: string;
  order: number;
  reminder: string;
  guide?: GuideEntry;
  /** true, or the reason it does not wake tonight. */
  wakes: true | string;
  action?: NightAction;
}

const MARKER_IDS = new Set(['DUSK', 'MINION_INFO', 'DEMON_INFO', 'DAWN']);

/** Reminders that let a dead player keep acting (Vigormortis Minions, Bone Collector). */
const KEEPS_ABILITY_WHEN_DEAD = new Set(['vigormortis', 'bonecollector']);

export function hasAbilityWhileDead(seat: Seat): boolean {
  return seat.reminders.some((r) => KEEPS_ABILITY_WHEN_DEAD.has(r.source) && /^has ability$/i.test(r.label));
}

/** Non-traveller player count — drives the 7+ player Minion/Demon info rule. */
export function townCount(game: Game): number {
  return game.seats.filter((s) => !s.isTraveller).length;
}

export function nightOrderIndex(game: Game, first: boolean): (id: string) => number {
  const lookup = makeLookup(game.script);
  const explicit = first ? game.script.firstNight : game.script.otherNight;
  if (explicit?.length) {
    const map = new Map(explicit.map((id, i) => [id, i + 1]));
    return (id) => {
      if (map.has(id)) return map.get(id)!;
      // Characters missing from an explicit order: fall back to the official
      // position, scaled into the explicit list.
      const c = lookup(id);
      const pos = (first ? c?.firstNight : c?.otherNight) ?? 0;
      if (!pos) return 0;
      return 0.5 + (pos / 100) * explicit.length;
    };
  }
  const markerPos: Record<string, number> = first
    ? { DUSK: 0.1, MINION_INFO: officialPos('MINION_INFO', true), DEMON_INFO: officialPos('DEMON_INFO', true), DAWN: 999 }
    : { DUSK: 0.1, DAWN: 999 };
  return (id) => {
    if (MARKER_IDS.has(id)) return markerPos[id] ?? 0;
    const c = lookup(id);
    return (first ? c?.firstNight : c?.otherNight) ?? 0;
  };
}

function officialPos(id: string, first: boolean): number {
  const list = first ? OFFICIAL_FIRST_NIGHT : OFFICIAL_OTHER_NIGHT;
  return list.indexOf(id) + 1;
}

/** Build tonight's steps for a game in the night phase (or a preview for night n). */
export function buildNight(game: Game, n?: number): NightStep[] {
  const night = n ?? (game.phase.kind === 'night' ? game.phase.n : 1);
  const first = night === 1;
  const lookup = makeLookup(game.script);
  const pos = nightOrderIndex(game, first);
  const steps: NightStep[] = [];

  const guideFor = (id: string): GuideEntry | undefined => GUIDE[id]?.[first ? 'first' : 'other'];

  // Markers
  steps.push({ id: 'DUSK', kind: 'dusk', order: pos('DUSK') || 0.1, reminder: '', guide: guideFor('DUSK'), wakes: true });
  if (first) {
    const big = townCount(game) >= 7;
    const why = big ? true : 'Fewer than 7 players — skip Minion & Demon info';
    const evilSeats = game.seats.some((s) => lookup(s.character ?? '')?.team === 'minion');
    const demonSeats = game.seats.some((s) => lookup(s.character ?? '')?.team === 'demon');
    const hook = (step: 'minionInfo' | 'demonInfo', base: true | string): true | string => {
      let forced = false;
      let skip: string | null = null;
      for (const h of rulesHolders(game)) {
        if (!h.rules.evilInfoWakes) continue;
        try {
          const r = h.rules.evilInfoWakes(makeCtx(game, h.cid, h.seat), step);
          if (r === true) forced = true;
          else if (typeof r === 'string' && !skip) skip = r;
        } catch (e) {
          console.error(`evilInfoWakes error in ${h.cid}`, e);
        }
      }
      if (skip) return skip;
      if (forced && base === why && !big) return true;
      return base;
    };
    steps.push({
      id: 'MINION_INFO',
      kind: 'minionInfo',
      order: pos('MINION_INFO'),
      reminder: 'Wake all Minions. Show them THIS IS THE DEMON and point to the Demon.',
      guide: guideFor('MINION_INFO'),
      wakes: hook('minionInfo', !evilSeats ? 'No Minions in play' : why),
    });
    steps.push({
      id: 'DEMON_INFO',
      kind: 'demonInfo',
      order: pos('DEMON_INFO'),
      reminder: 'Wake the Demon. Show THESE ARE YOUR MINIONS and point to them, then show THESE CHARACTERS ARE NOT IN PLAY with 3 bluffs.',
      guide: guideFor('DEMON_INFO'),
      wakes: hook('demonInfo', !demonSeats ? 'No Demon in play' : why),
    });
  }
  steps.push({ id: 'DAWN', kind: 'dawn', order: pos('DAWN') || 999, reminder: '', guide: guideFor('DAWN'), wakes: true });

  const add = (c: Character, seat: Seat | null, opts: { perceivedOnly?: boolean; via?: string; orderOf?: string } = {}) => {
    let order = pos(c.id);
    if (!order) return;
    // A deluded seat acts at its REAL character's place when that has one
    // (the Lunatic acts as "the Demon" at the Lunatic's slot).
    if (opts.orderOf) {
      const own = pos(opts.orderOf);
      if (own) order = own + 0.001;
    }
    const rules = rulesFor(c.id);
    const action = first ? rules?.firstNight : rules?.otherNight;
    const reminder = first ? c.firstNightReminder : c.otherNightReminder;
    if (!action && !reminder) return;
    const ctx = makeCtx(game, c.id, seat);
    let wakes: true | string = true;
    if (seat?.dead && !rules?.worksWhenDead && !hasAbilityWhileDead(seat)) wakes = 'Dead';
    // Killed earlier tonight (death queued for dawn): they don't wake either.
    if (wakes === true && seat && !rules?.worksWhenDead && game.night?.pendingDeaths.some((p) => p.seatId === seat.id)) wakes = 'Died tonight';
    if (wakes === true && seat && !opts.perceivedOnly) {
      const lost = ctx.h.lostAbility(seat);
      if (lost) wakes = `No ability (${lost})`;
    }
    if (wakes === true && seat && !opts.perceivedOnly && c.team === 'demon' && !action?.actsWhenExorcised && game.memory[exorcisedKey(night)] === seat.id)
      wakes = 'Exorcised — does not wake tonight';
    if (wakes === true && action?.wake) {
      try {
        wakes = action.wake(ctx);
      } catch {
        wakes = true;
      }
    }
    const id = `${c.id}:${seat?.id ?? 'global'}`;
    if (steps.some((st) => st.id === id)) return;
    // Became this character tonight after another player already acted at its place
    // (Fang Gu jump, Snake Charmer swap, Barber): the place has passed for tonight.
    if (wakes === true && seat && game.night?.n === night && !game.night.done.includes(id)) {
      const slotUsed = game.night.done.some((d) => d.startsWith(`${c.id}:`) && d !== id);
      const changed = slotUsed && game.log.some((l) => l.kind === 'character' && l.phase === 'night' && l.n === night && l.seats?.includes(seat.id));
      if (changed) wakes = `Became the ${c.name} tonight — already acted at this place`;
    }
    steps.push({
      id,
      kind: 'character',
      characterId: c.id,
      seatId: seat?.id,
      perceivedOnly: opts.perceivedOnly || undefined,
      via: opts.via,
      order,
      reminder,
      guide: guideFor(c.id),
      wakes,
      action,
    });
  };

  for (const seat of game.seats) {
    const actual = seat.character ? lookup(seat.character) : undefined;
    const perceived = seat.perceived ? lookup(seat.perceived) : undefined;
    if (perceived && perceived.id !== actual?.id) {
      add(perceived, seat, { perceivedOnly: true, orderOf: actual?.id });
      // The real character may still have its own step (e.g. Lunatic, Marionette don't; Drunk doesn't).
      if (actual && rulesFor(actual.id)?.[first ? 'firstNight' : 'otherNight']) add(actual, seat);
    } else if (actual) add(actual, seat);
    for (const x of gainedAbilities(game, seat)) {
      const c = lookup(x);
      if (c) add(c, seat, { via: actual?.id });
    }
  }
  for (const f of game.fabled) {
    const c = lookup(f);
    if (c) add(c, null);
  }

  steps.sort((a, b) => a.order - b.order);
  return steps;
}

/** Steps that still need attention tonight. */
export function openSteps(game: Game, steps: NightStep[]): NightStep[] {
  const done = new Set([...(game.night?.done ?? []), ...(game.night?.skipped ?? [])]);
  return steps.filter((s) => !done.has(s.id) && s.wakes === true);
}

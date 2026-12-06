// Bag maths: player-count distribution, setup modifiers, random legal bags.
import { makeLookup } from './data';
import type { Script, Team } from './types';
import type { Distribution } from '../rules/types';
import { rulesFor } from '../rules/registry';

const TABLE: Record<number, [number, number, number, number]> = {
  5: [3, 0, 1, 1],
  6: [3, 1, 1, 1],
  7: [5, 0, 1, 1],
  8: [5, 1, 1, 1],
  9: [5, 2, 1, 1],
  10: [7, 0, 2, 1],
  11: [7, 1, 2, 1],
  12: [7, 2, 2, 1],
  13: [9, 0, 3, 1],
  14: [9, 1, 3, 1],
  15: [9, 2, 3, 1],
};

/**
 * Characters that go in the bag but are never dealt to a seat (Lil' Monsta:
 * the token is passed between players by reminder). They take no seat in the
 * bag count and live in game.fabled once the game starts.
 */
export const SEATLESS = new Set(['lilmonsta']);

/**
 * Characters several players may hold at once: how many copies a bag may
 * have for this distribution (Legion fills every Demon slot; 1-3 Village Idiots).
 */
export function maxCopies(id: string, dist: Distribution): number {
  if (id === 'legion') return Math.max(1, dist.demon);
  if (id === 'villageidiot') return 3;
  return 1;
}

/** Remove one copy of each of `used` from `bag` (multiset difference). */
export function bagMinus(bag: string[], used: string[]): string[] {
  const left = [...bag];
  for (const id of used) {
    const i = left.indexOf(id);
    if (i >= 0) left.splice(i, 1);
  }
  return left;
}

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 15;

export function baseDistribution(players: number): Distribution {
  const p = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, players));
  const [townsfolk, outsider, minion, demon] = TABLE[p];
  return { townsfolk, outsider, minion, demon };
}

/**
 * Generic parser for setup brackets in ability text, used when a character
 * has no explicit `distribution` rule: "[+2 Outsiders]", "[-1 Outsider]",
 * "[+1 Minion]", "[+0 to +2 Outsiders]" (takes the first number), "[-1 or +1 Outsider]" (ignored: storyteller choice).
 */
export function parseBracket(ability: string): Partial<Distribution> | null {
  const m = ability.match(/\[([^\]]+)\]/);
  if (!m) return null;
  const text = m[1].toLowerCase();
  if (/\bor\b/.test(text)) return null; // storyteller's choice
  const out: Partial<Distribution> = {};
  const re = /([+-]\d+)\s*(townsfolk|outsiders?|minions?|demons?)/g;
  let mm: RegExpExecArray | null;
  let found = false;
  while ((mm = re.exec(text))) {
    const n = parseInt(mm[1], 10);
    const t = mm[2].startsWith('outsider') ? 'outsider' : mm[2].startsWith('minion') ? 'minion' : mm[2].startsWith('demon') ? 'demon' : 'townsfolk';
    out[t] = (out[t] ?? 0) + n;
    found = true;
  }
  return found ? out : null;
}

/** Distribution after every setup modifier among `bag` is applied. */
export function adjustedDistribution(script: Script, players: number, bag: string[]): { dist: Distribution; notes: string[] } {
  const lookup = makeLookup(script);
  let dist = baseDistribution(players);
  const notes: string[] = [];
  for (const id of bag) {
    const c = lookup(id);
    if (!c) continue;
    const rule = rulesFor(id)?.distribution;
    if (rule) {
      const before = dist;
      dist = rule({ ...dist }, players);
      if (JSON.stringify(before) !== JSON.stringify(dist)) notes.push(`${c.name}: ${describeDelta(before, dist)}`);
      continue;
    }
    const delta = parseBracket(c.ability);
    if (delta) {
      const before = dist;
      dist = { ...dist };
      for (const [t, n] of Object.entries(delta) as [keyof Distribution, number][]) {
        const next = Math.max(0, dist[t] + n);
        const applied = next - dist[t];
        dist[t] = next;
        // Other teams trade places with Townsfolk (a count can't go below 0).
        if (t !== 'townsfolk') dist.townsfolk = Math.max(0, dist.townsfolk - applied);
      }
      notes.push(`${c.name}: ${describeDelta(before, dist)}`);
    } else if (c.setup && /\[/.test(c.ability)) {
      notes.push(`${c.name}: ${c.ability.match(/\[([^\]]+)\]/)?.[1]} — adjust by hand`);
    }
  }
  return { dist, notes };
}

function describeDelta(a: Distribution, b: Distribution): string {
  const parts: string[] = [];
  for (const t of ['townsfolk', 'outsider', 'minion', 'demon'] as const) {
    const d = b[t] - a[t];
    if (d) parts.push(`${d > 0 ? '+' : ''}${d} ${t}`);
  }
  return parts.join(', ') || 'no change';
}

export function countByTeam(script: Script, bag: string[]): Distribution {
  const lookup = makeLookup(script);
  const out: Distribution = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const id of bag) {
    if (SEATLESS.has(id)) continue;
    const t = lookup(id)?.team;
    if (t && t in out) out[t as keyof Distribution]++;
  }
  return out;
}

function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

export { shuffle };

/**
 * Random legal bag for `players`, respecting setup modifiers. Characters in
 * `locked` are always included. Tries a number of times to satisfy modifiers.
 */
export function randomBag(script: Script, players: number, locked: string[] = [], excluded: string[] = []): string[] {
  const lookup = makeLookup(script);
  const pool = (t: Team) => script.characters.filter((id) => lookup(id)?.team === t && !excluded.includes(id));
  let best: string[] = [];
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 200; attempt++) {
    const bag = [...locked];
    const pickInto = (t: keyof Distribution, n: number) => {
      const have = bag.filter((id) => lookup(id)?.team === t).length;
      const options = shuffle(pool(t).filter((id) => !bag.includes(id)));
      for (let i = 0; i < n - have && i < options.length; i++) bag.push(options[i]);
    };
    // Demons and minions first: they are the usual setup modifiers.
    const base = baseDistribution(players);
    pickInto('demon', base.demon);
    pickInto('minion', base.minion);
    // Storyteller-choice modifiers (Godfather): pick one option for this bag.
    const choice = (() => {
      const base0 = adjustedDistribution(script, players, bag).dist;
      const opts = choiceOptions(script, bag, base0);
      const o = opts[Math.floor(Math.random() * opts.length)];
      return (Object.keys(o) as (keyof Distribution)[]).reduce((acc, t) => ({ ...acc, [t]: o[t] - base0[t] }), {} as Distribution);
    })();
    const adj = () => {
      const d = adjustedDistribution(script, players, bag).dist;
      return { dist: { townsfolk: d.townsfolk + choice.townsfolk, outsider: d.outsider + choice.outsider, minion: d.minion + choice.minion, demon: d.demon + choice.demon } };
    };
    let { dist } = adj();
    // Modifiers can add Minions (Lord of Typhon, Lil' Monsta).
    if (dist.minion > countByTeam(script, bag).minion) pickInto('minion', dist.minion);
    pickInto('outsider', dist.outsider);
    ({ dist } = adj());
    // Legion fills every Demon slot.
    if (bag.includes('legion')) while (bag.filter((id) => id === 'legion').length < dist.demon) bag.push('legion');
    pickInto('townsfolk', dist.townsfolk);
    ({ dist } = adj());
    const counts = countByTeam(script, bag);
    const score =
      Math.abs(counts.townsfolk - dist.townsfolk) +
      Math.abs(counts.outsider - dist.outsider) +
      Math.abs(counts.minion - dist.minion) +
      Math.abs(counts.demon - dist.demon);
    if (score < bestScore) {
      best = bag;
      bestScore = score;
    }
    if (score === 0) break;
  }
  return best;
}

export interface BagCheck {
  ok: boolean;
  dist: Distribution;
  counts: Distribution;
  notes: string[];
  problems: string[];
}

/** Storyteller-choice brackets, e.g. the Godfather's "[-1 or +1 Outsider]" → [{outsider:-1},{outsider:+1}]. */
function choiceBrackets(script: Script, bag: string[]): Partial<Distribution>[][] {
  const lookup = makeLookup(script);
  const out: Partial<Distribution>[][] = [];
  for (const id of bag) {
    // Sentinel (Fabled): there might be 1 extra or 1 fewer Outsider.
    if (id === 'sentinel') {
      out.push([{ outsider: 0 }, { outsider: -1 }, { outsider: 1 }]);
      continue;
    }
    const c = lookup(id);
    if (!c || rulesFor(id)?.distribution) continue;
    const m = c.ability.match(/\[([+-]\d+) or ([+-]\d+) (townsfolk|outsiders?|minions?)\]/i);
    if (!m) continue;
    const t = m[3].toLowerCase().startsWith('outsider') ? 'outsider' : m[3].toLowerCase().startsWith('minion') ? 'minion' : 'townsfolk';
    out.push([{ [t]: parseInt(m[1], 10) }, { [t]: parseInt(m[2], 10) }]);
  }
  return out;
}

function applyDelta(dist: Distribution, delta: Partial<Distribution>): Distribution {
  const d = { ...dist };
  for (const [t, n] of Object.entries(delta) as [keyof Distribution, number][]) {
    const next = Math.max(0, d[t] + n);
    const applied = next - d[t];
    d[t] = next;
    if (t !== 'townsfolk') d.townsfolk = Math.max(0, d.townsfolk - applied);
  }
  return d;
}

/** Every distribution the storyteller-choice modifiers allow (just `dist` if there are none). A choice that changes nothing (-1 Outsider with 0 Outsiders) is not an option. */
function choiceOptions(script: Script, bag: string[], dist: Distribution): Distribution[] {
  let options: Distribution[] = [dist];
  for (const alts of choiceBrackets(script, bag))
    options = options.flatMap((o) => {
      // "+0" (Balloonist's "[+0 or +1 Outsider]") is a real option; only drop a non-zero change that can't apply.
      const next = alts.map((a) => applyDelta(o, a)).filter((d, i) => JSON.stringify(d) !== JSON.stringify(o) || Object.values(alts[i]).every((n) => n === 0));
      return next.length ? next : [o];
    });
  return options;
}

export function checkBag(script: Script, players: number, bag: string[]): BagCheck {
  const adjusted = adjustedDistribution(script, players, bag);
  let dist = adjusted.dist;
  const notes = adjusted.notes;
  const counts = countByTeam(script, bag);
  // Storyteller-choice modifiers: accept whichever option the bag matches.
  const same = (a: Distribution) => (['townsfolk', 'outsider', 'minion', 'demon'] as const).every((t) => a[t] === counts[t]);
  const options = choiceOptions(script, bag, dist);
  dist = options.find(same) ?? options[options.length - 1];
  const problems: string[] = [];
  const total = counts.townsfolk + counts.outsider + counts.minion + counts.demon;
  if (total !== players) problems.push(`${total} characters for ${players} players`);
  for (const t of ['townsfolk', 'outsider', 'minion', 'demon'] as const)
    if (counts[t] !== dist[t]) problems.push(`${counts[t]} ${t}${counts[t] === 1 || t === 'townsfolk' ? '' : 's'} (expected ${dist[t]})`);
  return { ok: problems.length === 0, dist, counts, notes, problems };
}

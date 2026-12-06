// Runs character hooks across everything in play and gathers hints.
import type { DeathCause, Game, Seat } from './types';
import { makeCtx } from '../rules/ctx';
import { rulesFor } from '../rules/registry';
import type { AbilityRules, Hint, RuleCtx } from '../rules/types';
import { makeLookup } from './data';

type Holder = { cid: string; seat: Seat | null; rules: AbilityRules };

/** Every (character, seat) pair in play that has rules. Includes fabled. */
export function holders(game: Game): Holder[] {
  const out: Holder[] = [];
  for (const seat of game.seats) {
    if (!seat.character) continue;
    const rules = rulesFor(seat.character);
    if (rules) out.push({ cid: seat.character, seat, rules });
  }
  for (const f of game.fabled) {
    const rules = rulesFor(f);
    if (rules) out.push({ cid: f, seat: null, rules });
  }
  return out;
}

function run(game: Game, fn: (r: AbilityRules, ctx: RuleCtx) => Hint[] | undefined): Hint[] {
  const out: Hint[] = [];
  for (const h of holders(game)) {
    try {
      const res = fn(h.rules, makeCtx(game, h.cid, h.seat));
      if (res) out.push(...res.map((x) => ({ source: h.cid, ...x })));
    } catch (e) {
      console.error(`hint error in ${h.cid}`, e);
    }
  }
  return dedupe(out);
}

function dedupe(hints: Hint[]): Hint[] {
  const seen = new Set<string>();
  return hints.filter((h) => {
    const k = h.level + h.text;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const nominationHints = (g: Game, nominator: string, nominee: string) =>
  run(g, (r, ctx) => r.onNominate?.(ctx, nominator, nominee));
export const executionHints = (g: Game, executed: string) => run(g, (r, ctx) => r.onExecute?.(ctx, executed));
export const deathHints = (g: Game, dead: string, cause: DeathCause) => run(g, (r, ctx) => r.onDeath?.(ctx, dead, cause));
export const dawnHints = (g: Game) => run(g, (r, ctx) => r.atDawn?.(ctx));
export const duskHints = (g: Game) => run(g, (r, ctx) => r.atDusk?.(ctx));

/** Standing checks: win conditions and ongoing reminders. */
export function standingHints(g: Game): Hint[] {
  const out = run(g, (r, ctx) => r.check?.(ctx));
  out.push(...genericWin(g));
  return dedupe(out);
}

/** The basic win conditions every game shares. Character rules add the exceptions. */
export function genericWin(g: Game): Hint[] {
  if (g.phase.kind === 'setup' || g.phase.kind === 'over') return [];
  const lookup = makeLookup(g.script);
  const demons = g.seats.filter((s) => lookup(s.character ?? '')?.team === 'demon');
  if (!demons.length) return [];
  const aliveDemons = demons.filter((s) => !s.dead);
  const alive = g.seats.filter((s) => !s.dead && !s.isTraveller);
  // Rule exceptions (Scarlet Woman, Imp star pass, Zombuul, Lil' Monsta...) are
  // raised by character rules; this hint is advisory.
  if (aliveDemons.length === 0)
    return [
      {
        level: 'win',
        text: 'No Demon is alive. Unless an ability keeps evil going (Scarlet Woman, star pass, Zombuul...), good wins.',
        effects: [{ type: 'win', winner: 'good', reason: 'The Demon is dead' }],
        action: 'Good wins',
      },
    ];
  if (alive.length <= 2)
    return [
      {
        level: 'win',
        text: `Only ${alive.length} players are alive and the Demon is one of them. Unless an ability says otherwise (Mayor...), evil wins.`,
        effects: [{ type: 'win', winner: 'evil', reason: 'Only two players remain' }],
        action: 'Evil wins',
      },
    ];
  return [];
}

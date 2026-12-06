// Runs character hooks across everything in play and gathers hints.
import type { DeathCause, Game, Seat, StepChoice } from './types';
import { makeCtx } from '../rules/ctx';
import { rulesFor } from '../rules/registry';
import type { AbilityRules, DayAction, Effect, GenericWin, Hint, RuleCtx } from '../rules/types';
import { makeLookup } from './data';
import { gainedAbilities, rulesHolders } from './game';
import { protectionsDetailed } from '../rules/common';

type Holder = { cid: string; seat: Seat | null; rules: AbilityRules; via?: string };

/**
 * Every (character, seat) pair in play that has rules. Includes fabled,
 * abilities a seat gained (actsAs: Philosopher, Cannibal, Boffin...) and the
 * original character of a seat marked "Is The X" (Philosopher, Apprentice).
 */
export function holders(game: Game): Holder[] {
  return rulesHolders(game);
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
/**
 * Hints for executing `executed` (call BEFORE the execution): onExecute hooks,
 * plus every protection against execution (Devil's Advocate, Tea Lady, Sailor,
 * Fool, Pacifist...) with a one-tap "survives" that re-records the execution as
 * not dying. Apply after the execution.
 */
export function executionHints(g: Game, executed: string, nominationId?: string): Hint[] {
  const out = run(g, (r, ctx) => r.onExecute?.(ctx, executed));
  const victim = g.seats.find((s) => s.id === executed);
  if (!victim || victim.dead) return out;
  try {
    for (const p of protectionsDetailed(makeCtx(g, victim.character ?? '', victim), victim, 'execution', 'execution')) {
      if (out.some((h) => h.source === p.source && h.effects?.length)) continue; // its own onExecute covers it
      out.push(
        p.blocks
          ? {
              level: 'rule',
              source: p.source,
              text: p.reason,
              effects: [{ type: 'execute', seatId: executed, insteadOf: executed, dies: false, nominationId }, ...(p.effects ?? [])],
              action: `${victim.name} survives`,
            }
          : { level: 'info', source: p.source, text: p.reason },
      );
    }
  } catch (e) {
    console.error('execution protection error', e);
  }
  return dedupe(out);
}

/**
 * Triggers caused by effects applied outside the vote flow (a madness
 * execution, a Witch / Tinker death...): onExecute + protections for each
 * execution, onDeath for each immediate death. `before`/`after` = the game
 * either side of applying `effects`.
 */
export function followUpHints(before: Game, after: Game, effects: Effect[]): Hint[] {
  const out: Hint[] = [];
  for (const e of effects) {
    if (e.type === 'execute' && !e.insteadOf) out.push(...executionHints(before, e.seatId, e.nominationId), ...executionDeathHints(after, e.seatId));
    else if (e.type === 'kill' && !e.deferred && after.seats.find((s) => s.id === e.seatId)?.dead) out.push(...deathHints(after, e.seatId, e.cause));
  }
  if (out.length && !out.some((h) => h.effects?.length)) out.push(...genericWin(after).filter((h) => h.level === 'win'));
  return dedupe(out);
}

/** Death triggers after an execution killed `executed` (call AFTER it): Moonchild, Godfather, Scarlet Woman, Sweetheart, Klutz... */
export const executionDeathHints = (after: Game, executed: string) =>
  after.seats.find((s) => s.id === executed)?.dead ? deathHints(after, executed, 'execution') : [];
export const deathHints = (g: Game, dead: string, cause: DeathCause) => run(g, (r, ctx) => r.onDeath?.(ctx, dead, cause));
export const dawnHints = (g: Game) => run(g, (r, ctx) => r.atDawn?.(ctx));
export const duskHints = (g: Game) => run(g, (r, ctx) => r.atDusk?.(ctx));

/** Hints after a vote is tallied (call after closeVote): Bureaucrat/Thief tallies, Organ Grinder, Vizier, Zealot... */
export function voteClosedHints(g: Game, nominationId: string): Hint[] {
  const n = g.nominations.find((x) => x.id === nominationId);
  if (!n) return [];
  return run(g, (r, ctx) => r.onVoteClosed?.(ctx, n));
}

/** Standing checks: win conditions and ongoing reminders. */
export function standingHints(g: Game): Hint[] {
  const out = run(g, (r, ctx) => r.check?.(ctx));
  out.push(...orphanedImpairments(g));
  out.push(...genericWin(g));
  return dedupe(out);
}

/** The basic win conditions every game shares, after character `modifyWin` hooks. */
export function genericWin(g: Game): Hint[] {
  const base = baseWin(g);
  if (!base) return [];
  let hint: Hint | null = base.hint;
  // The Heretic inverts the final result, so it runs after every other hook.
  const ordered = [...holders(g)].sort((a, b) => Number(a.cid === 'heretic') - Number(b.cid === 'heretic'));
  for (const h of ordered) {
    if (!h.rules.modifyWin || !hint) continue;
    try {
      const r = h.rules.modifyWin(makeCtx(g, h.cid, h.seat), { ...base, hint });
      if (r === null) hint = null;
      else if (r) hint = { source: h.cid, ...r };
    } catch (e) {
      console.error(`modifyWin error in ${h.cid}`, e);
    }
  }
  return hint ? [hint] : [];
}

function baseWin(g: Game): GenericWin | null {
  if (g.phase.kind === 'setup' || g.phase.kind === 'over') return null;
  const lookup = makeLookup(g.script);
  const demons = g.seats.filter((s) => lookup(s.character ?? '')?.team === 'demon');
  if (!demons.length) return null;
  const aliveDemons = demons.filter((s) => !s.dead);
  const alive = g.seats.filter((s) => !s.dead && !s.isTraveller);
  if (aliveDemons.length === 0)
    return {
      kind: 'demonDead',
      winner: 'good',
      hint: {
        level: 'win',
        text: 'No Demon is alive. Unless an ability keeps evil going (Scarlet Woman, star pass...), good wins.',
        effects: [{ type: 'win', winner: 'good', reason: 'The Demon is dead' }],
        action: 'Good wins',
      },
    };
  if (alive.length <= 2)
    return {
      kind: 'finalTwo',
      winner: 'evil',
      hint: {
        level: 'win',
        text: `Only ${alive.length} players are alive and the Demon is one of them. Unless an ability says otherwise, evil wins.`,
        effects: [{ type: 'win', winner: 'evil', reason: 'Only two players remain' }],
        action: 'Evil wins',
      },
    };
  return null;
}

// ---------------------------------------------------------------------------
// Day actions

export interface DayActionEntry {
  action: DayAction;
  /** Character whose rules define the action (run it with makeCtx(game, characterId, seat)). */
  characterId: string;
  /** The seat's own character when the action comes from a gained ability (Philosopher-Slayer...). */
  via?: string;
  /** Set when the seat only THINKS it has this ability (Drunk-Slayer): show it, but its effects don't happen. */
  suppressed?: string;
}

/** Every day action a seat can take: its own, gained (actsAs) and perceived (suppressed). */
export function dayActionsFor(game: Game, seat: Seat): DayActionEntry[] {
  const out: DayActionEntry[] = [];
  const lookup = makeLookup(game.script);
  const add = (cid: string, extra: Partial<DayActionEntry> = {}) => {
    for (const action of rulesFor(cid)?.day ?? []) out.push({ action, characterId: cid, ...extra });
  };
  if (seat.perceived && seat.perceived !== seat.character) {
    add(seat.perceived, { suppressed: `${seat.name} is really the ${lookup(seat.character ?? '')?.name ?? '?'} — nothing happens.` });
    if (seat.character) add(seat.character);
  } else if (seat.character) add(seat.character);
  for (const x of gainedAbilities(game, seat)) add(x, { via: seat.character ?? undefined });
  return out;
}

/** Whether a day action is available now (true or a reason). */
export function dayActionAvailable(game: Game, seat: Seat, entry: DayActionEntry): true | string {
  if (!entry.action.available) return true;
  try {
    return entry.action.available(makeCtx(game, entry.characterId, seat));
  } catch (e) {
    console.error(`day action error in ${entry.characterId}`, e);
    return 'Error';
  }
}

/**
 * Effects and hints for a day action with this choice. For a suppressed
 * (perceived-only) action only bookkeeping survives (memory, log, "No Ability"
 * spent markers) so the player's "used" state still tracks.
 */
export function dayActionOutcome(game: Game, seat: Seat, entry: DayActionEntry, choice: StepChoice): { effects: Effect[]; hints: Hint[]; suppressed?: string } {
  const ctx = makeCtx(game, entry.characterId, seat);
  let effects: Effect[] = [];
  let hints: Hint[] = [];
  try {
    effects = entry.action.resolve(ctx, choice);
    hints = entry.action.hints?.(ctx, choice) ?? [];
  } catch (e) {
    console.error(`day action error in ${entry.characterId}`, e);
  }
  if (entry.suppressed) {
    effects = effects.filter((e) => e.type === 'memory' || e.type === 'log' || (e.type === 'reminder' && /^no ability$/i.test(e.label)));
    hints = [{ level: 'warn', text: entry.suppressed }];
  }
  return { effects, hints, suppressed: entry.suppressed };
}

/**
 * Drunk/Poisoned reminders whose source character is no longer held by
 * anyone (Poisoner caught the star pass, Pit-Hag changed them, Snake Charmer
 * swap...). Their ability can't be keeping the effect going any more.
 */
function orphanedImpairments(g: Game): Hint[] {
  if (g.phase.kind === 'setup' || g.phase.kind === 'over') return [];
  const lookup = makeLookup(g.script);
  const held = new Set<string>([...g.fabled]);
  for (const h of holders(g)) held.add(h.cid);
  for (const s of g.seats) {
    if (s.character) held.add(s.character);
    if (s.perceived) held.add(s.perceived);
  }
  const out: Hint[] = [];
  for (const s of g.seats)
    for (const r of s.reminders) {
      if (r.source === 'generic' || held.has(r.source) || !/\b(drunk|poisoned)\b/i.test(r.label)) continue;
      const c = lookup(r.source);
      if (!c) continue;
      out.push({
        level: 'warn',
        source: r.source,
        text: `${s.name} still has the ${c.name}'s “${r.label}”, but nobody is the ${c.name} any more.`,
        effects: [{ type: 'removeReminder', seatId: s.id, source: r.source, label: r.label }],
        action: `Remove it`,
      });
    }
  return out;
}

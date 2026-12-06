// Shared building blocks for character rules. Prefer these over hand-rolling
// so behaviour (and wording) stays consistent across editions.
import type { Card, DeathCause, Seat, StepChoice } from '../engine/types';
import type { ChooseSpec, Effect, Hint, InfoResult, RuleCtx } from './types';
import { allRules } from './registry';

export const notSelf: NonNullable<ChooseSpec['playerFilter']> = (ctx, seat) =>
  ctx.seat && seat.id === ctx.seat.id ? 'Not themself' : null;
export const aliveOnly: NonNullable<ChooseSpec['playerFilter']> = (_ctx, seat) => (seat.dead ? 'Dead' : null);
export const deadOnly: NonNullable<ChooseSpec['playerFilter']> = (_ctx, seat) => (!seat.dead ? 'Alive' : null);
export function allOf(...fs: NonNullable<ChooseSpec['playerFilter']>[]): NonNullable<ChooseSpec['playerFilter']> {
  return (ctx, seat, picked) => {
    for (const f of fs) {
      const r = f(ctx, seat, picked);
      if (r) return r;
    }
    return null;
  };
}

export function choosePlayers(n: number, prompt: string, filter?: ChooseSpec['playerFilter'], min?: number): ChooseSpec {
  return { players: n, minPlayers: min ?? n, prompt, playerFilter: filter };
}

/** Effects placing one reminder (source = rule's character) on each chosen player. */
export function remindOnTargets(ctx: RuleCtx, choice: StepChoice, label: string, source = ctx.characterId): Effect[] {
  return choice.targets.map((seatId) => ({ type: 'reminder', seatId, source, label }));
}

/** Remove all of this character's reminders with a label (from everyone), then place on targets. */
export function moveReminder(ctx: RuleCtx, choice: StepChoice, label: string, source = ctx.characterId): Effect[] {
  return [{ type: 'removeReminder', source, label }, ...remindOnTargets(ctx, choice, label, source)];
}

export function target(ctx: RuleCtx, choice: StepChoice, i = 0): Seat | undefined {
  const id = choice.targets[i];
  return id ? ctx.h.seatById(id) : undefined;
}

/**
 * Reasons `victim` might not die from a death of `kind`, gathered from every
 * in-play character's `protects` hook (Monk, Soldier, Innkeeper, Tea Lady...).
 */
export function protections(ctx: RuleCtx, victim: Seat, kind: 'demon' | 'night' | 'execution' | 'day', by: string): Hint[] {
  const out: Hint[] = [];
  const holders: [string, Seat | null][] = [
    ...ctx.game.seats.filter((s) => s.character).map((s) => [s.character!, s] as [string, Seat]),
    ...ctx.game.fabled.map((f) => [f, null] as [string, null]),
  ];
  const seen = new Set<string>();
  for (const [cid, seat] of holders) {
    const r = allRules()[cid];
    if (!r?.protects) continue;
    const key = cid + (seat?.id ?? '');
    if (seen.has(key)) continue;
    seen.add(key);
    const sub: RuleCtx = { ...ctx, seat, characterId: cid };
    const reason = r.protects(sub, victim, kind, by);
    if (reason) out.push({ level: 'warn', source: cid, text: reason });
  }
  return out;
}

/**
 * Standard "this player dies tonight" resolution: queue the death for dawn and
 * surface every protection as a hint. If protected, no death is proposed —
 * the storyteller can still add it from the hint.
 */
export function proposeDeath(ctx: RuleCtx, victim: Seat | undefined, kind: 'demon' | 'night', cause: DeathCause = kind === 'demon' ? 'demon' : 'night'): { effects: Effect[]; hints: Hint[] } {
  if (!victim) return { effects: [], hints: [] };
  const by = ctx.characterId;
  if (victim.dead) return { effects: [], hints: [{ level: 'info', text: `${victim.name} is already dead — nothing happens.` }] };
  const hints = protections(ctx, victim, kind, by);
  const kill: Effect = { type: 'kill', seatId: victim.id, cause, by, deferred: true };
  if (hints.length) {
    hints.push({ level: 'info', text: `If ${victim.name} should die anyway, add the death below.`, effects: [kill], action: `${victim.name} dies` });
    return { effects: [], hints };
  }
  return { effects: [kill], hints };
}

export function numberInfo(n: number, detail: string, caveats: Hint[] = []): InfoResult {
  return { headline: `Show ${n} finger${n === 1 ? '' : 's'}`, detail, cards: [{ kind: 'number', number: n }], caveats };
}

export function yesNoInfo(yes: boolean, detail: string, caveats: Hint[] = []): InfoResult {
  return { headline: yes ? 'Nod — YES' : 'Shake head — NO', detail, cards: [{ kind: yes ? 'yes' : 'no' }], caveats };
}

export function characterCard(character: string, caption?: string): Card {
  return { kind: 'characters', characters: [character], text: caption };
}

/** True if the seat holds a character of the team (actual), ignoring misregistration. */
export function isTeam(ctx: RuleCtx, s: Seat, team: string): boolean {
  return ctx.h.team(s) === team;
}

export function isImpaired(ctx: RuleCtx): boolean {
  return ctx.seat ? ctx.h.isDrunkOrPoisoned(ctx.seat) : false;
}

/** Caveats for an info ability held by ctx.seat. */
export function caveats(ctx: RuleCtx): Hint[] {
  return ctx.seat ? ctx.h.infoCaveats(ctx.seat) : [];
}

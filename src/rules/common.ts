// Shared building blocks for character rules. Prefer these over hand-rolling
// so behaviour (and wording) stays consistent across editions.
import type { Card, DeathCause, Seat, StepChoice } from '../engine/types';
import type { ChooseSpec, Effect, Hint, InfoResult, ProtectResult, RuleCtx } from './types';
import { allRules } from './registry';
import { makeCtx } from './ctx';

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

/** A protection, normalised. */
export interface Protection extends ProtectResult {
  source: string;
  blocks: boolean;
}

/**
 * Every in-play character's `protects` answer for `victim` (Monk, Soldier,
 * Innkeeper, Tea Lady, Fool, Mayor...). Includes gained abilities (actsAs).
 */
export function protectionsDetailed(ctx: RuleCtx, victim: Seat, kind: 'demon' | 'night' | 'execution' | 'day', by: string): Protection[] {
  const out: Protection[] = [];
  const holders: [string, Seat | null][] = [];
  for (const s of ctx.game.seats) {
    if (s.character) holders.push([s.character, s]);
    const r = s.character ? allRules()[s.character] : undefined;
    if (r?.actsAs) {
      try {
        for (const x of r.actsAs(makeCtx(ctx.game, s.character!, s))) holders.push([x, s]);
      } catch {
        /* ignore rule errors */
      }
    }
  }
  for (const f of ctx.game.fabled) holders.push([f, null]);
  const seen = new Set<string>();
  for (const [cid, seat] of holders) {
    const r = allRules()[cid];
    if (!r?.protects) continue;
    const key = cid + (seat?.id ?? '');
    if (seen.has(key)) continue;
    seen.add(key);
    const res = r.protects(makeCtx(ctx.game, cid, seat), victim, kind, by);
    if (!res) continue;
    if (typeof res === 'string') out.push({ source: cid, reason: res, blocks: true });
    else out.push({ source: cid, ...res, blocks: res.blocks !== false });
  }
  return out;
}

/**
 * Reasons `victim` might not die from a death of `kind`, gathered from every
 * in-play character's `protects` hook (Monk, Soldier, Innkeeper, Tea Lady...).
 */
export function protections(ctx: RuleCtx, victim: Seat, kind: 'demon' | 'night' | 'execution' | 'day', by: string): Hint[] {
  return protectionsDetailed(ctx, victim, kind, by).map((p) => ({ level: p.blocks ? 'warn' : 'info', source: p.source, text: p.reason }));
}

/** Memory key: a Demon may not kill tonight. Value = the character id that stopped it (Lycanthrope, Princess...). */
export const demonNoKillKey = (n: number) => `demon:noKill:night${n}`;
/** Memory key set by a sober Exorcist that chose the Demon. Value = that Demon's seat id. */
export const exorcisedKey = (n: number) => `exorcist:night${n}`;

/**
 * Why the Demon running `ctx` can't kill tonight, or null. Consulted by
 * proposeDeath for every 'demon' kill, so every Demon respects it:
 * Exorcist (only the chosen Demon), Lycanthrope / Princess (all Demons).
 */
export function demonNoKill(ctx: RuleCtx, opts: { ignoreExorcist?: boolean } = {}): string | null {
  if (ctx.game.phase.kind !== 'night') return null;
  const n = ctx.n;
  const ex = ctx.h.mem<string>(exorcisedKey(n));
  if (!opts.ignoreExorcist && ex && ctx.seat && ex === ctx.seat.id) return `${ctx.seat.name} was chosen by the Exorcist: the Demon doesn't wake or kill tonight.`;
  const why = ctx.h.mem<string>(demonNoKillKey(n));
  if (why) return `${ctx.h.charName(why)}: the Demon doesn't kill tonight.`;
  return null;
}

/** For a dead seat that only registers as dead (Zombuul): the effects of truly dying, else null. */
export function fakeDeathEffects(ctx: RuleCtx, victim: Seat): Effect[] | null {
  if (!victim.dead || !victim.character) return null;
  const r = allRules()[victim.character];
  if (!r?.fakeDeath) return null;
  try {
    return r.fakeDeath(makeCtx(ctx.game, victim.character, victim));
  } catch {
    return null;
  }
}

/**
 * Standard "this player dies tonight" resolution: queue the death for dawn and
 * surface every protection as a hint. If protected, no death is proposed —
 * the storyteller can still add it from the hint. Demon kills also respect
 * `demonNoKill` (Exorcist, Lycanthrope, Princess...). A Zombuul that only
 * registers as dead truly dies.
 */
export function proposeDeath(
  ctx: RuleCtx,
  victim: Seat | undefined,
  kind: 'demon' | 'night',
  cause: DeathCause = kind === 'demon' ? 'demon' : 'night',
  opts: { ignoreExorcist?: boolean } = {},
): { effects: Effect[]; hints: Hint[] } {
  if (!victim) return { effects: [], hints: [] };
  const by = ctx.characterId;
  const fake = fakeDeathEffects(ctx, victim);
  if (victim.dead && !fake) return { effects: [], hints: [{ level: 'info', text: `${victim.name} is already dead — nothing happens.` }] };
  const kill: Effect[] = fake ?? [{ type: 'kill', seatId: victim.id, cause, by, deferred: true }];
  const hints: Hint[] = [];
  if (fake) hints.push({ level: 'rule', source: victim.character!, text: `${victim.name} is only registering as dead — this kills them for real.` });
  const isDemon = ctx.char(ctx.characterId)?.team === 'demon' || (!!ctx.seat && ctx.h.team(ctx.seat) === 'demon');
  const noKill = kind === 'demon' && isDemon ? demonNoKill(ctx, opts) : null;
  const prot = protectionsDetailed(ctx, victim, kind, by);
  const blockers = prot.filter((p) => p.blocks);
  hints.push(...prot.map((p): Hint => ({ level: p.blocks ? 'warn' : 'info', source: p.source, text: p.reason })));
  if (noKill) hints.unshift({ level: 'rule', text: noKill });
  if (noKill || blockers.length) {
    hints.push({ level: 'info', text: `If ${victim.name} should die anyway, add the death below.`, effects: kill, action: `${victim.name} dies` });
    // Only a protection that costs something (Fool) proposes its own effects —
    // and only if nothing "free" (Monk, Soldier...) already stops the death.
    const effects = !noKill && blockers.every((b) => b.effects?.length) ? blockers[0].effects ?? [] : [];
    return { effects, hints };
  }
  return { effects: kill, hints };
}

/** Max players for a choice, honouring `maxPlayersFn`. */
export function maxPlayers(ctx: RuleCtx, spec: ChooseSpec | undefined): number {
  if (!spec) return 0;
  if (spec.maxPlayersFn) {
    try {
      return spec.maxPlayersFn(ctx);
    } catch {
      /* fall through */
    }
  }
  return spec.players ?? 0;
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

/** True if the holder's ability doesn't work right now: drunk, poisoned, or lost (Preacher...). */
export function isImpaired(ctx: RuleCtx): boolean {
  return ctx.seat ? ctx.h.isDrunkOrPoisoned(ctx.seat) || ctx.h.hasLostAbility(ctx.seat) : false;
}

/** Caveats for an info ability held by ctx.seat. */
export function caveats(ctx: RuleCtx): Hint[] {
  return ctx.seat ? ctx.h.infoCaveats(ctx.seat) : [];
}

/** Seats that seat-counting abilities (Chef, Empath, Cartographer, Navigator) treat as empty: a sober Stowaway (Salt & Lantern). */
export function seatCountHidden(ctx: RuleCtx): (s: Seat) => boolean {
  return (s) => s.character === 'stowaway' && !ctx.h.isDrunkOrPoisoned(s);
}

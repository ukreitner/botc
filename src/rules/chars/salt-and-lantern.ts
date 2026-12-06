// Salt & Lantern (homebrew, v1.3). Authority: docs/salt-and-lantern.md —
// §3 Jinxes & rulings, §4 Night order, §6 Running the homebrews.
//
// Two script-wide mechanics live here as local helpers:
//   * the Stowaway's seat is invisible to seat-counting abilities
//     (Chef, Empath, Cartographer, Navigator), and
//   * the Wrecker silently redirects good players' choices between its two
//     Wrecked players (only to a legal target; Ferryman self-return jinx).
import type { Card, Seat, StepChoice } from '../../engine/types';
import type { AbilityRules, Effect, Hint, InfoResult, RuleCtx } from '../types';
import { caveats, characterCard, choosePlayers, isImpaired, moveReminder, notSelf, numberInfo, proposeDeath, protections, seatCountHidden } from '../common';

const FERRYMAN = 'saltlanternferryman';

// ---------------------------------------------------------------------------
// Shared helpers

/** Queued (deferred) death tonight that hasn't been applied yet. */
function pendingDeath(ctx: RuleCtx, s: Seat): boolean {
  return !!ctx.game.night?.pendingDeaths.some((p) => p.seatId === s.id);
}

/** Dead, or killed earlier tonight (queued for dawn). */
function isGone(ctx: RuleCtx, s: Seat): boolean {
  return s.dead || pendingDeath(ctx, s);
}

function diedTonight(ctx: RuleCtx, s: Seat): boolean {
  return ctx.game.phase.kind === 'night' && ctx.h.diedTonight().some((x) => x.id === s.id);
}

/** Wake guard for living night actors killed earlier tonight (their death is only queued). */
function aliveTonight(ctx: RuleCtx): true | string {
  return ctx.seat && pendingDeath(ctx, ctx.seat) ? 'Died tonight' : true;
}

function names(seats: Seat[]): string {
  return seats.map((s) => s.name).join(' & ');
}

// --- Stowaway ---------------------------------------------------------------

/** Seats a seat-counting ability treats as empty: a sober Stowaway (alive or dead, any alignment). */
function stowawaySkip(ctx: RuleCtx): (s: Seat) => boolean {
  return seatCountHidden(ctx);
}

function stowawayCaveats(ctx: RuleCtx): Hint[] {
  const out: Hint[] = [];
  for (const s of ctx.h.holders('stowaway')) {
    if (ctx.h.isDrunkOrPoisoned(s))
      out.push({ level: 'warn', source: 'stowaway', text: `${s.name} (Stowaway) is drunk or poisoned: their seat counts tonight (already computed that way).` });
  }
  return out;
}

/** Ring of seats with the Stowaway removed. */
function manifest(ctx: RuleCtx): Seat[] {
  const skip = stowawaySkip(ctx);
  return ctx.h.seats().filter((s) => !skip(s));
}

/** Pairs of evil players sitting next to each other, Stowaway removed (Chef). */
function chefPairs(ctx: RuleCtx, ring: Seat[]): number {
  if (ring.length < 2) return 0;
  let n = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (ring.length === 2 && i === 1) break;
    if (ctx.h.isEvil(a) && ctx.h.isEvil(b)) n++;
  }
  return n;
}

/** Alive neighbours with optional Stowaway skip ("alive" excludes players killed tonight). */
function empathCount(ctx: RuleCtx, me: Seat, skipStowaway: boolean): { n: number; nb: [Seat, Seat] } | null {
  const sk = stowawaySkip(ctx);
  const nb = ctx.h.neighbours(me, { skip: (s) => isGone(ctx, s) || (skipStowaway && sk(s)) });
  if (!nb) return null;
  return { n: nb.filter((s) => ctx.h.isEvil(s)).length, nb };
}

// --- Wrecker ------------------------------------------------------------------

/** The two Wrecked players, if the Wrecker's ability is working tonight. */
function wreckedPair(ctx: RuleCtx): [Seat, Seat] | null {
  const ws = ctx.h.withReminder('wrecker', 'Wrecked');
  if (ws.length !== 2) return null;
  const wreckers = ctx.h.holders('wrecker');
  if (!wreckers.length || wreckers.every((w) => ctx.h.isDrunkOrPoisoned(w))) return null;
  return [ws[0], ws[1]];
}

interface Redirect {
  chosen: Seat;
  final: Seat;
  hint?: Hint;
}

/**
 * Apply the Wrecker to one pick of a good player's ability held by ctx.seat.
 * `legal` decides whether the substitute is a legal choice for the ability.
 */
function redirect(ctx: RuleCtx, chosen: Seat, legal: (s: Seat) => boolean): Redirect {
  const pair = wreckedPair(ctx);
  if (!pair || !ctx.seat || !ctx.h.isGood(ctx.seat)) return { chosen, final: chosen };
  const i = pair.findIndex((s) => s.id === chosen.id);
  if (i < 0) return { chosen, final: chosen };
  const other = pair[1 - i];
  if (!legal(other))
    return {
      chosen,
      final: chosen,
      hint: { level: 'info', source: 'wrecker', text: `${chosen.name} is Wrecked, but ${other.name} isn't a legal choice — the choice stands.` },
    };
  return {
    chosen,
    final: other,
    hint: { level: 'warn', source: 'wrecker', text: `${chosen.name} is Wrecked: the ability chooses ${other.name} instead. Don't tell the player.` },
  };
}

function seatsOf(ctx: RuleCtx, c: StepChoice): Seat[] {
  return c.targets.map((id) => ctx.h.seatById(id)).filter((s): s is Seat => !!s);
}

// --- Pearl Diver ----------------------------------------------------------------

/** Has this player died at night (any night, incl. tonight's queued deaths)? Executions never count. */
function diedAtNight(ctx: RuleCtx, s: Seat): boolean {
  if (!isGone(ctx, s)) return false;
  if (diedTonight(ctx, s)) return true;
  const last = [...ctx.game.deaths].reverse().find((d) => d.seatId === s.id);
  return last?.phase === 'night';
}

// --- Harbourmaster --------------------------------------------------------------

function harbourClosed(ctx: RuleCtx): Seat | undefined {
  return ctx.h.withReminder('harbourmaster', 'Closed')[0];
}

// --- Ferryman -------------------------------------------------------------------

/** Identifies the Ferryman's current death: 'night<N>' or 'day<N>'. */
function ferrymanDeathKey(ctx: RuleCtx, s: Seat): string | null {
  if (ctx.game.phase.kind === 'night' && diedTonight(ctx, s)) return `night${ctx.n}`;
  if (!s.dead) return null;
  const last = [...ctx.game.deaths].reverse().find((d) => d.seatId === s.id);
  if (!last) return null;
  return `${last.phase}${last.n}`;
}

interface FerryChoice {
  target: string;
  impaired: boolean;
  byDay: boolean;
}

function otherDead(ctx: RuleCtx, me: Seat): Seat[] {
  return ctx.h.seats().filter((s) => s.id !== me.id && isGone(ctx, s));
}

// --- Smuggler -------------------------------------------------------------------

function describeCard(ctx: RuleCtx, c: Card): string {
  const chars = (c.characters ?? []).map((id) => ctx.h.charName(id)).join(', ');
  const players = (c.players ?? []).map((id) => ctx.h.name(id)).join(' & ');
  switch (c.kind) {
    case 'number':
      return `${c.number} finger${c.number === 1 ? '' : 's'}`;
    case 'yes':
      return 'a nod (YES)';
    case 'no':
      return 'a shake (NO)';
    case 'youAreGood':
      return 'YOU ARE GOOD';
    case 'youAreEvil':
      return 'YOU ARE EVIL';
    case 'custom':
      return `“${c.text ?? ''}”`;
    default: {
      const main = [chars, players && `pointing at ${players}`].filter(Boolean).join(' ');
      return [main, c.text && `(“${c.text}”)`].filter(Boolean).join(' ') || c.kind;
    }
  }
}

// ---------------------------------------------------------------------------
// Characters

const cartographer: AbilityRules = {
  id: 'cartographer',
  firstNight: {
    info: (ctx) => {
      const me = ctx.seat;
      if (!me) return null;
      const ring = manifest(ctx);
      const i = ring.findIndex((s) => s.id === me.id);
      if (i < 0) return null;
      const dist = (isEvil: (s: Seat) => boolean): number | null => {
        for (let k = 1; k <= Math.floor(ring.length / 2); k++) {
          const cw = ring[(i + k) % ring.length];
          const ccw = ring[(i - k + ring.length * 2) % ring.length];
          if (isEvil(cw) || isEvil(ccw)) return k;
        }
        return null;
      };
      const d = dist((s) => s.id !== me.id && ctx.h.isEvil(s));
      if (d === null) return null;
      const skipped = ctx.h.seats().filter(stowawaySkip(ctx));
      const cav = [...caveats(ctx), ...stowawayCaveats(ctx)];
      // Misregistration: what the number would be if the Recluse counted / the Spy didn't.
      const mis = ctx.h.seats().filter((s) => s.id !== me.id && ctx.h.misregistration(s));
      if (mis.length) {
        const alt = dist((s) => s.id !== me.id && (mis.some((m) => m.id === s.id) ? !ctx.h.isEvil(s) : ctx.h.isEvil(s)));
        if (alt !== null && alt !== d)
          cav.push({ level: 'info', text: `If ${names(mis)} misregister${mis.length === 1 ? 's' : ''}, the number would be ${alt}.` });
      }
      return numberInfo(
        d,
        `Nearest evil player is ${d} seat${d === 1 ? '' : 's'} away (shorter direction)${skipped.length ? `, skipping ${names(skipped)} (Stowaway)` : ''}.`,
        cav,
      );
    },
  },
  tips: ['A neighbour is 1; take the shorter direction. Skip the Stowaway\'s seat (dead or alive).', 'The Recluse may count as evil.'],
};

const lighthousekeeper: AbilityRules = {
  id: 'lighthousekeeper',
  otherNight: {
    choose: choosePlayers(1, 'Who does the Lighthouse Keeper light?', notSelf),
    resolve: (ctx, c) => {
      const t = ctx.h.seatById(c.targets[0] ?? '');
      if (!t || !ctx.seat) return [];
      const r = redirect(ctx, t, (s) => s.id !== ctx.seat!.id);
      const impaired = isImpaired(ctx);
      const mem: Effect = { type: 'memory', key: `lighthousekeeper:light:${ctx.seat.id}`, value: { n: ctx.n, chosen: t.id, final: r.final.id, impaired } };
      if (impaired) return [mem];
      return [...moveReminder(ctx, { ...c, targets: [r.final.id] }, 'Safe'), mem];
    },
    hints: (ctx, c) => {
      const t = ctx.h.seatById(c.targets[0] ?? '');
      if (!t || !ctx.seat) return [];
      const out: Hint[] = [];
      const r = redirect(ctx, t, (s) => s.id !== ctx.seat!.id);
      if (r.hint) out.push(r.hint);
      if (isImpaired(ctx)) out.push({ level: 'warn', text: `${ctx.seat.name} is drunk or poisoned: no protection. The dawn announcement may name any player.` });
      else out.push({ level: 'info', text: `${r.final.name} is Safe from the Demon tonight. Announce “the lantern fell on ${r.final.name}” at dawn.` });
      return out;
    },
  },
  protects: (ctx, target, kind, by) => {
    if (kind !== 'demon' || !ctx.h.hasReminder(target, 'lighthousekeeper', 'Safe')) return null;
    if (by === 'pukka') return `${target.name} is Safe (Lighthouse Keeper): they don't die to the Pukka and become healthy.`;
    if (by === 'siren') return `${target.name} is Safe (Lighthouse Keeper): no kill and no conversion — the Siren's 1st conversion is not spent.`;
    return `${target.name} is Safe (Lighthouse Keeper) — the Demon's ability does nothing to them.`;
  },
  expires: { Safe: 'dawn' },
  atDawn: (ctx) => {
    const me = ctx.seat;
    if (!me || ctx.game.phase.kind !== 'day') return [];
    const m = ctx.h.mem<{ n: number; chosen: string; final: string; impaired: boolean }>(`lighthousekeeper:light:${me.id}`);
    if (!m || m.n !== ctx.n) return [];
    if (me.dead) return [{ level: 'info', text: `${me.name} (Lighthouse Keeper) is dead: no more lantern announcements.` }];
    const fin = ctx.h.name(m.final);
    if (m.impaired)
      return [
        {
          level: 'rule',
          text: `Announce where the lantern fell. ${me.name} was drunk/poisoned: name any player — usually their real choice (${ctx.h.name(m.chosen)}).`,
        },
      ];
    return [
      {
        level: 'rule',
        text: `Announce: “Last night, the lantern fell on ${fin}.”${m.chosen !== m.final ? ` (${me.name} chose ${ctx.h.name(m.chosen)}; the Wrecker moved the light.)` : ''}`,
      },
    ];
  },
  tips: [
    'Wakes after the Wrecker: mark Safe where the light actually lands and announce that player at dawn.',
    'Safe from the Demon blocks Imp/Kraken kills, the Pukka death (they become healthy) and the Siren\'s conversion (not spent).',
    'The light may fall on a dead player; let it.',
  ],
};

const harbourmaster: AbilityRules = {
  id: 'harbourmaster',
  day: [
    {
      id: 'close',
      label: 'Close the harbour',
      available: (ctx) => {
        if (!ctx.seat) return 'No Harbourmaster';
        if (ctx.game.phase.kind !== 'day') return 'Day only';
        if (ctx.seat.dead) return 'Dead';
        if (ctx.h.mem(`harbourmaster:used:${ctx.seat.id}`)) return 'Already used';
        return true;
      },
      resolve: (ctx) => {
        if (!ctx.seat) return [];
        const used: Effect = { type: 'memory', key: `harbourmaster:used:${ctx.seat.id}`, value: ctx.n };
        if (isImpaired(ctx)) return [used, { type: 'log', text: `${ctx.seat.name} closed the harbour while drunk/poisoned — it fails silently.`, seats: [ctx.seat.id] }];
        return [used, { type: 'reminder', seatId: ctx.seat.id, source: 'harbourmaster', label: 'Closed' }];
      },
      hints: (ctx) =>
        ctx.seat && isImpaired(ctx)
          ? [{ level: 'warn', text: `${ctx.seat.name} is drunk or poisoned: the closure silently fails and the ability is spent. Say nothing; let the night run.` }]
          : [{ level: 'info', text: 'Nobody dies tonight: no Demon kill, Kraken thrash, Pukka death (healthy), Albatross curse or Siren conversion. A Ferryman crossing still happens.' }],
    },
  ],
  protects: (ctx, target, kind, by) => {
    if (kind !== 'demon' && kind !== 'night') return null;
    if (!ctx.seat || !ctx.h.hasReminder(ctx.seat, 'harbourmaster', 'Closed')) return null;
    if (by === 'pukka') return `The harbour is closed: ${target.name} doesn't die and becomes healthy.`;
    if (by === 'siren') return 'The harbour is closed: no kill and no conversion — the Siren\'s 1st conversion is not spent.';
    return `The harbour is closed — nobody dies tonight (${target.name} survives).`;
  },
  expires: { Closed: 'dawn' },
  check: (ctx) =>
    ctx.game.phase.kind === 'night' && ctx.seat && ctx.h.hasReminder(ctx.seat, 'harbourmaster', 'Closed')
      ? [{ level: 'rule', text: 'The harbour is closed: every death tonight resolves to nothing. Ferryman crossings still happen.' }]
      : [],
  tips: ['If the declarer is drunk or poisoned the closure silently fails and the ability is spent.', 'Blocks every night death from any source, and the Siren\'s conversion.'],
};

const pearldiver: AbilityRules = {
  id: 'pearldiver',
  otherNight: {
    wake: (ctx) => aliveTonight(ctx),
    choose: choosePlayers(1, 'Which drowned player does the Pearl Diver choose?', (ctx, s) =>
      diedAtNight(ctx, s) ? null : isGone(ctx, s) ? 'Executed / died by day' : 'Alive',
    ),
    info: (ctx, c) => {
      const t = ctx.h.seatById(c.targets[0] ?? '');
      if (!t) {
        if (!ctx.h.seats().some((s) => diedAtNight(ctx, s))) return { headline: 'Shake head — nobody has died at night', cards: [{ kind: 'no' }], caveats: caveats(ctx) };
        return null;
      }
      const r = redirect(ctx, t, (s) => diedAtNight(ctx, s));
      const f = r.final;
      const cid = f.character ?? '';
      const cav = caveats(ctx);
      const mis = ctx.h.misregistration(f);
      if (mis) cav.push({ level: 'info', text: `${f.name}: ${mis}` });
      return {
        headline: `Show the ${ctx.h.charName(cid)} token`,
        detail: `${f.name} is the ${ctx.h.charName(cid)}${r.final.id !== t.id ? ` (Wrecker: ${t.name} → ${f.name})` : ''}.`,
        cards: [characterCard(cid)],
        caveats: cav,
      };
    },
    hints: (ctx, c) => {
      const t = ctx.h.seatById(c.targets[0] ?? '');
      if (!t) return [];
      const r = redirect(ctx, t, (s) => diedAtNight(ctx, s));
      return r.hint ? [r.hint] : [];
    },
  },
  tips: ['Night deaths only (any night), never executions.', 'A dead Drunk shows Drunk; a starpassed Imp shows Imp.', 'A Wrecker redirect only applies if the other Wrecked player also died at night.'],
};

const navigator: AbilityRules = {
  id: 'navigator',
  otherNight: {
    wake: (ctx) => {
      if (!ctx.seat) return true;
      const used = ctx.h.mem(`navigator:used:${ctx.seat.id}`) || ctx.h.hasReminder(ctx.seat, 'navigator', 'No ability');
      // A Drunk-Navigator's effects are suppressed: also look at the recorded choice.
      if (used || navigatorChoseBefore(ctx)) return 'Already used';
      return aliveTonight(ctx);
    },
    choose: {
      players: 2,
      minPlayers: 0,
      prompt: 'Does the Navigator choose 2 players? (1st, then 2nd — clockwise)',
    },
    info: (ctx, c) => {
      const ps = seatsOf(ctx, c);
      if (ps.length < 2) return null;
      const legal = () => true;
      const a = redirect(ctx, ps[0], legal).final;
      const b = redirect(ctx, ps[1], legal).final;
      const between = ctx.h.clockwise(a, b, { skip: stowawaySkip(ctx) });
      const evil = between.filter((s) => !isGone(ctx, s) && ctx.h.isEvil(s));
      const sk = ctx.h.seats().filter(stowawaySkip(ctx)).filter((s) => ctx.h.clockwise(a, b).some((x) => x.id === s.id));
      const cav = [...caveats(ctx), ...stowawayCaveats(ctx)];
      return numberInfo(
        evil.length,
        `Clockwise from ${a.name} to ${b.name}: ${between.length ? between.map((s) => s.name).join(', ') : 'nobody'}${sk.length ? ` (skipping ${names(sk)}, Stowaway)` : ''}. Alive evil: ${evil.length ? names(evil) : 'none'}.`,
        cav,
      );
    },
    resolve: (ctx, c) => {
      if (!ctx.seat || c.targets.length < 2) return [];
      return [
        { type: 'memory', key: `navigator:used:${ctx.seat.id}`, value: ctx.n },
        { type: 'reminder', seatId: ctx.seat.id, source: 'navigator', label: 'No ability' },
      ];
    },
    hints: (ctx, c) => {
      const ps = seatsOf(ctx, c);
      const out: Hint[] = [];
      for (const p of ps) {
        const r = redirect(ctx, p, () => true);
        if (r.hint) out.push(r.hint);
      }
      if (ps.length === 2 && out.length === 2) out.push({ level: 'info', source: 'wrecker', text: 'Both endpoints swapped: the walk goes the other way round the table.' });
      if (ps.length === 0) out.push({ level: 'info', text: 'No choice: the Navigator keeps the ability for a later night.' });
      return out;
    },
  },
  tips: ['Once per game; wake them each night* until used — they may decline.', 'Count alive evil strictly between, clockwise from the 1st, skipping the Stowaway\'s seat.'],
};

/** Did this seat already make a Navigator choice on an earlier night (covers a Drunk-Navigator whose effects are suppressed)? */
function navigatorChoseBefore(ctx: RuleCtx): boolean {
  if (!ctx.seat) return false;
  const c = ctx.h.lastChoice('navigator', ctx.seat.id);
  if (!c || c.targets.length < 2) return false;
  // Tonight's own choice doesn't count as an earlier use.
  return !ctx.game.night?.choices[`navigator:${ctx.seat.id}`];
}

const ferryman: AbilityRules = {
  id: FERRYMAN,
  worksWhenDead: true,
  otherNight: {
    wake: (ctx) => {
      const me = ctx.seat;
      if (!me) return 'No Ferryman';
      const key = ferrymanDeathKey(ctx, me);
      const fresh = key === `night${ctx.n}` || key === `day${ctx.n - 1}`;
      if (!fresh) return 'Didn\'t die tonight or today';
      if (ctx.h.mem(`${FERRYMAN}:crossed:${me.id}:${key}`) && !ctx.game.night?.done.includes(`${FERRYMAN}:${me.id}`)) return 'Crossing already resolved';
      const day = ctx.h.mem<FerryChoice>(`${FERRYMAN}:chose:${me.id}:${key}`);
      if (!day && !otherDead(ctx, me).length) return 'Nobody else is dead — no crossing';
      return true;
    },
    choose: {
      ...choosePlayers(1, 'Which other dead player does the Ferryman choose?', (ctx, s) =>
        ctx.seat && s.id === ctx.seat.id ? 'Not themself' : isGone(ctx, s) ? null : 'Alive',
      ),
      // Already chose by day: nothing to pick, just resolve the crossing.
      maxPlayersFn: (ctx) => (ctx.seat && ctx.h.mem(`${FERRYMAN}:chose:${ctx.seat.id}:${ferrymanDeathKey(ctx, ctx.seat)}`) ? 0 : 1),
    },
    info: (ctx, c) => {
      const o = ferryOutcome(ctx, c);
      if (!o) return null;
      return { headline: o.headline, detail: o.detail, caveats: o.caveats };
    },
    resolve: (ctx, c) => ferryOutcome(ctx, c)?.effects ?? [],
    hints: (ctx, c) => ferryOutcome(ctx, c)?.hints ?? [],
  },
  day: [
    {
      id: 'crossing',
      label: 'Ferryman: choose a dead player',
      available: (ctx) => {
        const me = ctx.seat;
        if (!me) return 'No Ferryman';
        if (ctx.game.phase.kind !== 'day') return 'Day only';
        const key = ferrymanDeathKey(ctx, me);
        if (!me.dead || key !== `day${ctx.n}`) return 'Only when the Ferryman dies today';
        if (ctx.h.mem(`${FERRYMAN}:chose:${me.id}:${key}`)) return 'Already chosen';
        if (!otherDead(ctx, me).length) return 'Nobody else is dead — no crossing';
        return true;
      },
      choose: choosePlayers(1, 'Which other dead player does the Ferryman choose?', (ctx, s) =>
        ctx.seat && s.id === ctx.seat.id ? 'Not themself' : s.dead ? null : 'Alive',
      ),
      resolve: (ctx, c) => {
        const me = ctx.seat;
        const t = c.targets[0];
        if (!me || !t) return [];
        const key = ferrymanDeathKey(ctx, me);
        const v: FerryChoice = { target: t, impaired: isImpaired(ctx), byDay: true };
        return [
          { type: 'memory', key: `${FERRYMAN}:chose:${me.id}:${key}`, value: v },
          { type: 'log', text: `${me.name} (Ferryman) chose ${ctx.h.name(t)} for the crossing`, seats: [me.id, t] },
        ];
      },
      hints: (ctx, c) => {
        const t = ctx.h.seatById(c.targets[0] ?? '');
        if (!t || !ctx.seat) return [];
        if (isImpaired(ctx)) return [{ level: 'warn', text: `${ctx.seat.name} is drunk or poisoned: no crossing tonight. Say nothing.` }];
        return [
          ctx.h.isGood(t)
            ? { level: 'info', text: `${t.name} is good: they return tonight at the Ferryman step (a day choice is never Wrecked).` }
            : { level: 'info', text: `${t.name} is evil: no crossing.` },
        ];
      },
    },
  ],
  onDeath: (ctx, deadId) => {
    const me = ctx.seat;
    if (!me || deadId !== me.id) return [];
    const key = ctx.game.phase.kind === 'day' ? `day${ctx.n}` : `night${ctx.n}`;
    if (isImpaired(ctx))
      return [
        {
          level: 'warn',
          text: `${me.name} (Ferryman) died drunk or poisoned: no crossing. Say nothing.`,
          effects: [{ type: 'memory', key: `${FERRYMAN}:impaired:${me.id}:${key}`, value: true }],
          action: 'Note: no crossing',
        },
      ];
    return [
      {
        level: 'rule',
        text:
          ctx.game.phase.kind === 'day'
            ? `${me.name} (Ferryman) died: they choose another dead player now (Ferryman day action) or at tonight's Ferryman step. A good choice returns tonight.`
            : `${me.name} (Ferryman) died: wake them at the Ferryman step to choose another dead player.`,
      },
    ];
  },
  // The Crossing marker only flags who came back for the dawn announcement:
  // it stays through that day and is cleared at the next dusk.
  expires: { Crossing: 'dusk' },
  atDawn: (ctx) => {
    const back = ctx.game.phase.kind === 'day' ? ctx.h.mem<string>(`${FERRYMAN}:returned:${ctx.n}`) : undefined;
    const s = back ? ctx.h.seatById(back) : undefined;
    return s && !s.dead ? [{ level: 'rule', text: `Announce: ${s.name} has returned (Ferryman crossing).` }] : [];
  },
  tips: [
    'Directly choose another dead player (never themself); nobody else dead = no crossing. Not once per game.',
    'Wrecker jinx: if both the chosen dead player and the dead Ferryman are Wrecked, a good Ferryman\'s night choice returns the Ferryman.',
    'Drunk/poisoned at death, or executed but survived (Devil\'s Advocate): no crossing.',
  ],
};

function ferryOutcome(ctx: RuleCtx, c: StepChoice): { headline: string; detail?: string; caveats: Hint[]; effects: Effect[]; hints: Hint[] } | null {
  const me = ctx.seat;
  if (!me) return null;
  const key = ferrymanDeathKey(ctx, me) ?? `night${ctx.n}`;
  const day = ctx.h.mem<FerryChoice>(`${FERRYMAN}:chose:${me.id}:${key}`);
  const hints: Hint[] = [];
  const cav: Hint[] = [];
  let chosen: Seat | undefined;
  let final: Seat | undefined;
  let impaired: boolean;
  if (day) {
    chosen = final = ctx.h.seatById(day.target);
    impaired = day.impaired;
    hints.push({ level: 'info', text: `${me.name} already chose ${chosen?.name ?? '?'} by day — don't wake them; resolve the crossing. (Day choices are never Wrecked.)` });
  } else {
    chosen = ctx.h.seatById(c.targets[0] ?? '');
    if (!chosen) return null;
    // Ordinary Wrecker swaps to another dead player; the jinx lets the swap land on the dead Ferryman.
    const r = redirect(ctx, chosen, (s) => isGone(ctx, s));
    final = r.final;
    if (r.hint) hints.push(final.id === me.id ? { ...r.hint, text: `${chosen.name} and ${me.name} are both Wrecked: the choice returns to the Ferryman themself (jinx).` } : r.hint);
    const noted = ctx.h.mem<boolean>(`${FERRYMAN}:impaired:${me.id}:${key}`);
    impaired = noted ?? isImpaired(ctx);
    if (noted === undefined && key.startsWith('day'))
      cav.push({ level: 'warn', text: `Was ${me.name} drunk or poisoned when they died today? If so, there is no crossing.` });
  }
  if (!final || !chosen) return null;
  const done: Effect = { type: 'memory', key: `${FERRYMAN}:crossed:${me.id}:${key}`, value: final.id };
  if (impaired) {
    hints.push({ level: 'warn', text: `${me.name} was drunk or poisoned when they died: nothing happens. Say nothing.` });
    return { headline: 'No crossing (drunk/poisoned at death)', caveats: cav, effects: [done], hints };
  }
  if (!ctx.h.isGood(final)) {
    const converted = ctx.h.team(final) === 'outsider' ? ' (an Outsider converted by the Siren cannot be brought back)' : '';
    return { headline: `No crossing — ${final.name} is evil`, detail: converted || undefined, caveats: cav, effects: [done], hints };
  }
  return {
    headline: `${final.name} is resurrected`,
    detail: `${final.name} becomes alive now (after the Demon). Once-per-game abilities stay used. Announce the return at dawn.`,
    caveats: cav,
    effects: [
      { type: 'cancelDeath', seatId: final.id },
      { type: 'revive', seatId: final.id },
      { type: 'reminder', seatId: final.id, source: FERRYMAN, label: 'Crossing' },
      { type: 'memory', key: `${FERRYMAN}:returned:${ctx.n}`, value: final.id },
      done,
    ],
    hints,
  };
}

const stowaway: AbilityRules = {
  id: 'stowaway',
  // Chef and Empath are owned by the Trouble Brewing rules; surface the
  // Stowaway-corrected numbers while their steps are live.
  check: (ctx) => {
    if (ctx.game.phase.kind !== 'night' || !ctx.seat) return [];
    if (!stowawaySkip(ctx)(ctx.seat)) return [];
    // Only the first Stowaway raises the corrections (they're global).
    if (ctx.h.holders('stowaway')[0]?.id !== ctx.seat.id) return [];
    const out: Hint[] = [];
    const done = new Set([...(ctx.game.night?.done ?? []), ...(ctx.game.night?.skipped ?? [])]);
    const actsAs = (s: Seat, cid: string) => s.character === cid || s.perceived === cid;
    if (ctx.n === 1) {
      const full = chefPairs(ctx, ctx.h.seats());
      const fixed = chefPairs(ctx, manifest(ctx));
      for (const chef of ctx.h.seats().filter((s) => actsAs(s, 'chef')))
        if (!done.has(`chef:${chef.id}`) && full !== fixed)
          out.push({ level: 'warn', source: 'chef', text: `Stowaway: ${chef.name}'s Chef number is ${fixed}, not ${full} — skip ${ctx.seat.name}'s seat.` });
    }
    for (const emp of ctx.h.seats().filter((s) => actsAs(s, 'empath') && !isGone(ctx, s))) {
      if (done.has(`empath:${emp.id}`)) continue;
      const full = empathCount(ctx, emp, false);
      const fixed = empathCount(ctx, emp, true);
      if (full && fixed && full.n !== fixed.n)
        out.push({
          level: 'warn',
          source: 'empath',
          text: `Stowaway: ${emp.name}'s Empath number is ${fixed.n}, not ${full.n} — skip ${ctx.seat.name}'s seat (neighbours ${fixed.nb[0].name} & ${fixed.nb[1].name}).`,
        });
    }
    return out;
  },
  tips: [
    'Seat-counting abilities (Chef, Empath, Cartographer, Navigator) treat this seat as empty — dead or alive, good or evil.',
    'No effect on votes, kills or "choose a player" abilities. A Navigator may still pick them as an endpoint.',
  ],
};

const albatross: AbilityRules = {
  id: 'albatross',
  worksWhenDead: true,
  // The S&L night order runs "dusk deaths" as the Albatross step.
  otherNight: {
    wake: (ctx) => (ctx.h.withReminder('albatross', 'Cursed').some((s) => !s.dead) ? true : 'Nobody is Cursed'),
    info: (ctx) => {
      const cursed = ctx.h.withReminder('albatross', 'Cursed').filter((s) => !s.dead);
      if (!cursed.length) return null;
      return { headline: `${names(cursed)} die${cursed.length === 1 ? 's' : ''} now (Albatross's curse)`, detail: 'Dusk death — before the Poisoner. No cause is announced.' };
    },
    resolve: (ctx) => ctx.h.withReminder('albatross', 'Cursed').flatMap((s) => curseEffects(ctx, s).effects),
    hints: (ctx) => ctx.h.withReminder('albatross', 'Cursed').flatMap((s) => curseEffects(ctx, s).hints),
  },
  onExecute: (ctx, executedId) => {
    const me = ctx.seat;
    if (!me || executedId !== me.id) return [];
    const nominator = albatrossNominator(ctx, me);
    if (isImpaired(ctx)) return [{ level: 'warn', text: `${me.name} (Albatross) is drunk or poisoned: no curse.` }];
    if (!nominator) return [{ level: 'rule', text: `${me.name} (Albatross) was executed: their nominator is Cursed and dies tonight.` }];
    const demon = ctx.h.team(nominator) === 'demon' ? ` ${nominator.name} is the Demon — when they die, good wins.` : '';
    return [
      {
        level: 'rule',
        text: `${me.name} (Albatross) was executed: ${nominator.name} nominated them and dies at dusk.${demon} (Triggers even if the Devil's Advocate kept ${me.name} alive.)`,
        effects: [{ type: 'reminder', seatId: nominator.id, source: 'albatross', label: 'Cursed' }],
        action: `Curse ${nominator.name}`,
      },
    ];
  },
  atDusk: (ctx) => {
    // One Albatross raises the hint for every Cursed player.
    if (!ctx.seat || ctx.h.holders('albatross')[0]?.id !== ctx.seat.id) return [];
    return ctx.h.withReminder('albatross', 'Cursed').flatMap((s) => {
      const r = curseEffects(ctx, s);
      if (r.hints.length) return r.hints;
      return [{ level: 'rule' as const, text: `${s.name} is Cursed by the Albatross: they die now, before the Poisoner.`, effects: r.effects, action: `${s.name} dies` }];
    });
  },
  tips: [
    'Triggers on the execution, not the death: a Devil\'s Advocate-protected Albatross still curses the nominator.',
    'The Keeper doesn\'t stop the curse (not the Demon); a closed harbour does.',
  ],
};

function albatrossNominator(ctx: RuleCtx, me: Seat): Seat | undefined {
  const day = ctx.game.phase.kind === 'day' ? ctx.n : ctx.n - 1;
  const exe = [...ctx.game.executions].reverse().find((e) => e.seatId === me.id && e.day === day);
  const nom =
    (exe?.nominationId && ctx.game.nominations.find((n) => n.id === exe.nominationId)) ||
    [...ctx.game.nominations].reverse().find((n) => n.nominee === me.id && n.day === day && !n.exile);
  return nom && nom.nominator ? ctx.h.seatById(nom.nominator) : undefined;
}

/** The curse resolving at dusk: immediate night death unless the harbour is closed. */
function curseEffects(ctx: RuleCtx, victim: Seat): { effects: Effect[]; hints: Hint[] } {
  const clear: Effect = { type: 'removeReminder', seatId: victim.id, source: 'albatross', label: 'Cursed' };
  if (victim.dead) return { effects: [clear], hints: [] };
  const sub: RuleCtx = { ...ctx, characterId: 'albatross' };
  const prot = protections(sub, victim, 'night', 'albatross');
  const kill: Effect = { type: 'kill', seatId: victim.id, cause: 'night', by: 'albatross' };
  if (prot.length)
    return {
      effects: [clear],
      hints: [...prot, { level: 'info', text: `If ${victim.name} should die anyway, add the death.`, effects: [kill, clear], action: `${victim.name} dies` }],
    };
  return { effects: [kill, clear], hints: [] };
}

const wreckerChoose = choosePlayers(2, 'Which 2 players does the Wrecker choose?', (ctx, s, picked) => {
  if (ctx.h.team(s) === 'demon') return 'Demon character';
  if (picked.some((p) => p.id === s.id)) return 'Already chosen';
  return null;
});

const wreckerStep = {
  choose: wreckerChoose,
  resolve: (ctx: RuleCtx, c: StepChoice): Effect[] => (isImpaired(ctx) ? [{ type: 'removeReminder', source: 'wrecker', label: 'Wrecked' }] : moveReminder(ctx, c, 'Wrecked')),
  hints: (ctx: RuleCtx, c: StepChoice): Hint[] => {
    if (isImpaired(ctx)) return [{ level: 'warn', text: 'The Wrecker is drunk or poisoned: no redirects tonight. Mark nothing.' }];
    const ps = seatsOf(ctx, c);
    if (ps.length < 2) return [];
    return [{ level: 'info', text: `Tonight, if a good player's ability chooses ${ps[0].name} or ${ps[1].name}, resolve it on the other — silently, and only if that is a legal target.` }];
  },
};

/** Good choosers on this script whose rules live elsewhere (redirect is up to the storyteller). */
const EXTERNAL_CHOOSERS = ['fortuneteller', 'ravenkeeper'];

const wrecker: AbilityRules = {
  id: 'wrecker',
  firstNight: wreckerStep,
  otherNight: wreckerStep,
  expires: { Wrecked: 'dawn' },
  check: (ctx) => {
    if (ctx.game.phase.kind !== 'night' || !ctx.seat || ctx.h.holders('wrecker')[0]?.id !== ctx.seat.id) return [];
    const pair = wreckedPair(ctx);
    if (!pair) return [];
    const done = new Set([...(ctx.game.night?.done ?? []), ...(ctx.game.night?.skipped ?? [])]);
    const pending = ctx.h
      .seats()
      .filter((s) => ctx.h.isGood(s) && EXTERNAL_CHOOSERS.some((c) => (s.character === c || s.perceived === c) && !done.has(`${c}:${s.id}`)))
      .map((s) => `${s.name} (${ctx.h.charName(s.perceived ?? s.character)})`);
    if (!pending.length) return [];
    return [
      {
        level: 'warn',
        text: `Wrecked: ${pair[0].name} ↔ ${pair[1].name}. If ${pending.join(', ')} choose${pending.length === 1 ? 's' : ''} either, resolve on the other (if legal). Don't tell them.`,
      },
    ];
  },
  // Fortune Teller / Ravenkeeper rules live elsewhere: redirect their picks here (any player is a legal substitute).
  redirectChoice: (ctx, cid, actor, choice) => {
    if (!ctx.seat || ctx.h.holders('wrecker')[0]?.id !== ctx.seat.id) return null;
    if (!actor || !EXTERNAL_CHOOSERS.includes(cid) || !choice.targets.length) return null;
    const actx: RuleCtx = { ...ctx, seat: actor, characterId: cid };
    const hints: Hint[] = [];
    const targets = choice.targets.map((id) => {
      const s = ctx.h.seatById(id);
      if (!s) return id;
      const r = redirect(actx, s, () => true);
      if (r.hint) hints.push(r.hint);
      return r.final.id;
    });
    return hints.length ? { choice: { ...choice, targets }, hints } : null;
  },
  tips: [
    'Neither choice may hold a Demon character, even a dead one (v1.3). Recheck after a star pass. The Recluse is legal.',
    'Only good players\' choices are redirected, and only to a legal substitute (Ferryman self-return jinx excepted).',
  ],
};

const smugglerStep = {
  choose: choosePlayers(1, 'Who does the Smuggler choose?', notSelf),
  info: (ctx: RuleCtx, c: StepChoice): InfoResult | null => {
    const t = ctx.h.seatById(c.targets[0] ?? '');
    if (!t) return null;
    const all = ctx.h.shownTo(t.id, ctx.n);
    // Never the character itself: drop the "You are" card.
    const cards = all.filter((x) => x.kind !== 'youAre');
    const cav = caveats(ctx);
    if (isImpaired(ctx)) cav.unshift({ level: 'warn', text: 'The Smuggler is drunk or poisoned: you may show anything.' });
    if (all.length !== cards.length) cav.push({ level: 'info', text: `${t.name}'s own character card is not shown.` });
    if (!cards.length) return { headline: `Shake head — ${t.name} learned nothing tonight`, cards: [{ kind: 'no' }], caveats: cav };
    return {
      headline: `Show what ${t.name} was shown: ${cards.map((x) => describeCard(ctx, x)).join('; ')}`,
      detail: 'Exactly as shown to them tonight (a Drunk\'s false info is shown unflagged).',
      cards,
      caveats: cav,
    };
  },
};

const smuggler: AbilityRules = {
  id: 'smuggler',
  firstNight: smugglerStep,
  otherNight: { ...smugglerStep, wake: (ctx) => aliveTonight(ctx) },
  tips: ['Wakes last. Replay exactly what the target was shown tonight, or shake your head.', 'Never reveal the character itself or reminder tokens.'],
};

function sirenSung(ctx: RuleCtx): boolean {
  return !!ctx.seat && (ctx.h.hasReminder(ctx.seat, 'siren', 'Sung') || !!ctx.h.mem(`siren:sung:${ctx.seat.id}`));
}

function sirenOutcome(ctx: RuleCtx, c: StepChoice): { effects: Effect[]; hints: Hint[] } {
  const me = ctx.seat;
  const t = ctx.h.seatById(c.targets[0] ?? '');
  if (!me || !t) return { effects: [], hints: [] };
  if (isImpaired(ctx)) return { effects: [], hints: [{ level: 'warn', text: 'The Siren is drunk or poisoned: neither kill nor conversion. Tell the Siren nothing.' }] };
  if (ctx.h.team(t) === 'outsider' && !sirenSung(ctx)) {
    const safe = ctx.h.hasReminder(t, 'lighthousekeeper', 'Safe');
    const closed = harbourClosed(ctx);
    if (safe || closed) {
      const why = safe ? `${t.name} is Safe (Lighthouse Keeper)` : 'The harbour is closed';
      return { effects: [], hints: [{ level: 'warn', text: `${why}: no conversion and no death. The 1st conversion is NOT spent. Tell the Siren nothing.` }] };
    }
    const drunk = t.character === 'drunk';
    const effects: Effect[] = [
      { type: 'reminder', seatId: me.id, source: 'siren', label: 'Sung' },
      { type: 'memory', key: `siren:sung:${me.id}`, value: t.id },
      { type: 'setAlignment', seatId: t.id, alignment: 'evil' },
    ];
    if (drunk && t.perceived) effects.push({ type: 'setPerceived', seatId: t.id, character: null });
    return {
      effects,
      hints: [
        {
          level: 'rule',
          text: `${t.name} (${ctx.h.charName(t.character)}) is an Outsider: they don't die, they turn evil. Wake ${t.name}, point at ${me.name}, show the ${ctx.h.charName(t.character)} token${drunk ? ' (they learn they are the Drunk)' : ''}, thumbs-down. Then thumbs-up to the Siren.`,
        },
      ],
    };
  }
  const r = proposeDeath(ctx, t, 'demon');
  if (t.character === 'spy' && !sirenSung(ctx))
    r.hints.unshift({ level: 'info', source: 'spy', text: `${t.name} is the Spy — may register as an Outsider: you may convert them instead of killing (your call).` });
  return r;
}

/** Cards the converted Outsider sees (recorded for the Smuggler via shownTo). */
function sirenInfo(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  const r = sirenOutcome(ctx, c);
  const conv = r.effects.find((e) => e.type === 'setAlignment');
  if (!conv || !ctx.seat) return null;
  const t = ctx.h.seatById(conv.seatId)!;
  return {
    headline: `Wake ${t.name}: point at ${ctx.seat.name}, show the ${ctx.h.charName(t.character)} token, thumbs-down (you are evil)`,
    detail: 'Then give the Siren a thumbs-up.',
    shownTo: [
      { seatId: t.id, card: { kind: 'thisCharacterSelectedYou', characters: ['siren'], players: [ctx.seat.id] } },
      { seatId: t.id, card: { kind: 'youAre', characters: [t.character!] } },
      { seatId: t.id, card: { kind: 'youAreEvil' } },
    ],
  };
}

const siren: AbilityRules = {
  id: 'siren',
  otherNight: {
    choose: choosePlayers(1, 'Who does the Siren choose?'),
    info: sirenInfo,
    resolve: (ctx, c) => sirenOutcome(ctx, c).effects,
    hints: (ctx, c) => sirenOutcome(ctx, c).hints,
  },
  tips: [
    'The 1st Outsider chosen turns evil instead of dying — no body that night. They keep their character and ability and don\'t wake with Minions.',
    'Safe (Keeper) or a closed harbour blocks it, and the conversion is not used up.',
    'A converted Drunk is shown the Drunk token.',
  ],
};

/** Did a Minion die during the day that just ended? (Executed-but-survived doesn't count.) */
function minionDiedToday(ctx: RuleCtx): Seat[] {
  const day = ctx.game.phase.kind === 'night' ? ctx.n - 1 : ctx.n;
  return ctx.game.deaths
    .filter((d) => d.phase === 'day' && d.n === day)
    .map((d) => ctx.h.seatById(d.seatId))
    .filter((s): s is Seat => !!s && ctx.h.team(s) === 'minion');
}

function krakenThrash(ctx: RuleCtx): boolean {
  return (!!ctx.seat && ctx.h.hasReminder(ctx.seat, 'kraken', 'Thrash')) || minionDiedToday(ctx).length > 0;
}

function krakenOutcome(ctx: RuleCtx, c: StepChoice): { effects: Effect[]; hints: Hint[] } {
  const clear: Effect = { type: 'removeReminder', source: 'kraken', label: 'Thrash' };
  if (isImpaired(ctx)) return { effects: [clear], hints: [{ level: 'warn', text: 'The Kraken is drunk or poisoned: no kills.' }] };
  const effects: Effect[] = [clear];
  const hints: Hint[] = [];
  const ts = seatsOf(ctx, c).slice(0, krakenThrash(ctx) ? 2 : 1);
  for (const t of ts) {
    const r = proposeDeath(ctx, t, 'demon');
    effects.push(...r.effects);
    hints.push(...r.hints);
  }
  return { effects, hints };
}

const kraken: AbilityRules = {
  id: 'kraken',
  otherNight: {
    choose: {
      players: 2,
      minPlayers: 1,
      prompt: 'Who does the Kraken choose? (a 2nd player only with Thrash)',
      playerFilter: (ctx, s, picked) => {
        if (picked.some((p) => p.id === s.id)) return 'Already chosen';
        if (picked.length >= 1 && !krakenThrash(ctx)) return 'No Thrash: one kill only';
        return null;
      },
    },
    resolve: (ctx, c) => krakenOutcome(ctx, c).effects,
    hints: (ctx, c) => {
      const out = krakenOutcome(ctx, c).hints;
      const m = minionDiedToday(ctx);
      if (krakenThrash(ctx) && c.targets.length < 2)
        out.unshift({ level: 'info', text: `Thrash${m.length ? ` (${names(m)} died today)` : ''}: the Kraken may choose a 2nd player.` });
      return out;
    },
  },
  onDeath: (ctx, deadId) => {
    const me = ctx.seat;
    const dead = ctx.h.seatById(deadId);
    if (!me || me.dead || !dead || ctx.game.phase.kind !== 'day') return [];
    if (ctx.h.team(dead) !== 'minion' || ctx.h.hasReminder(me, 'kraken', 'Thrash')) return [];
    return [
      {
        level: 'rule',
        text: `${dead.name} (a Minion) died today: the Kraken may kill a 2nd player tonight.`,
        effects: [{ type: 'reminder', seatId: me.id, source: 'kraken', label: 'Thrash' }],
        action: 'Mark Thrash',
      },
    ];
  },
  expires: { Thrash: 'dawn' },
  tips: [
    '"Today" = the day just ended (execution, Virgin, Slayer). Minion deaths at night don\'t count; an executed-but-surviving Minion doesn\'t either.',
    'Each target checks protection separately.',
  ],
};

export const rules: AbilityRules[] = [
  cartographer,
  lighthousekeeper,
  harbourmaster,
  pearldiver,
  navigator,
  ferryman,
  stowaway,
  albatross,
  wrecker,
  smuggler,
  siren,
  kraken,
];

// Trouble Brewing.
import type { Card, Seat, StepChoice } from '../../engine/types';
import type { AbilityRules, Effect, Hint, InfoResult, RuleCtx } from '../types';
import { caveats, choosePlayers, isImpaired, moveReminder, notSelf, numberInfo, proposeDeath, protections, seatCountHidden, target, yesNoInfo } from '../common';

// ---------------------------------------------------------------------------
// Local helpers

const MISREG = new Set(['spy', 'recluse']);

/** Deterministic pick (stable across re-renders of the same game). */
function stablePick<T>(ctx: RuleCtx, arr: T[], salt: string): T | undefined {
  if (!arr.length) return undefined;
  let h = 2166136261;
  for (const ch of `${ctx.game.id}:${salt}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return arr[(h >>> 0) % arr.length];
}

/** Can this seat misregister right now? (A drunk/poisoned Spy or Recluse registers as themself.) */
function canMisregister(ctx: RuleCtx, s: Seat): boolean {
  return !!s.character && MISREG.has(s.character) && !ctx.h.isDrunkOrPoisoned(s);
}
const mayRegisterEvil = (ctx: RuleCtx, s: Seat) => s.character === 'recluse' && !ctx.h.isEvil(s) && canMisregister(ctx, s);
const mayRegisterGood = (ctx: RuleCtx, s: Seat) => s.character === 'spy' && ctx.h.isEvil(s) && canMisregister(ctx, s);
const mayRegisterDemon = (ctx: RuleCtx, s: Seat) => s.character === 'recluse' && canMisregister(ctx, s);

/** Drunk/poison/Vortox caveats, without the generic "Spy/Recluse is in play" noise (we add specific ones). */
function baseCaveats(ctx: RuleCtx): Hint[] {
  return caveats(ctx).filter((h) => !(h.level === 'info' && h.source && MISREG.has(h.source)));
}

function misregCaveat(s: Seat, text: string): Hint {
  return { level: 'info', source: s.character ?? undefined, text };
}

/** "<name> (<Character>)" */
function who(ctx: RuleCtx, s: Seat): string {
  return `${s.name} (${ctx.h.charName(s.character)})`;
}

function aliveResidents(ctx: RuleCtx): number {
  return ctx.game.seats.filter((s) => !s.dead && !s.isTraveller).length;
}

/** The player who died by execution on `day` (Virgin executions count too), plus whether someone was executed but survived. */
function diedByExecution(ctx: RuleCtx, day: number): { seat: Seat | null; survived: Seat | null } {
  const rec = [...ctx.game.executions].reverse().find((e) => e.day === day);
  const s = rec ? ctx.h.seatById(rec.seatId) ?? null : null;
  if (!rec || !s) return { seat: null, survived: null };
  return rec.died ? { seat: s, survived: null } : { seat: null, survived: s };
}

/** Was anyone executed on `day` (whether or not they died)? */
function anyExecution(ctx: RuleCtx, day: number): boolean {
  return ctx.game.executions.some((e) => e.day === day);
}

function inSeatOrder(ctx: RuleCtx, list: Seat[]): Seat[] {
  const idx = (s: Seat) => ctx.game.seats.findIndex((x) => x.id === s.id);
  return [...list].sort((a, b) => idx(a) - idx(b));
}

function used(ctx: RuleCtx, key: string, seat: Seat): boolean {
  return !!ctx.h.mem(`${key}:used:${seat.id}`) || ctx.h.hasReminder(seat, key, 'No Ability');
}

// ---------------------------------------------------------------------------
// Information abilities

function chef(ctx: RuleCtx): InfoResult | null {
  // A Stowaway's seat is empty for seat counting (Salt & Lantern).
  const hidden = ctx.h.seats().filter(seatCountHidden(ctx));
  const seats = ctx.h.seats().filter((s) => !hidden.includes(s));
  if (seats.length < 2) return null;
  const pairs = (evil: (s: Seat) => boolean) => {
    const out: string[] = [];
    for (let i = 0; i < seats.length; i++) {
      const a = seats[i];
      const b = seats[(i + 1) % seats.length];
      if (evil(a) && evil(b)) out.push(`${a.name}–${b.name}`);
    }
    return out;
  };
  const truth = pairs((s) => ctx.h.isEvil(s));
  const low = pairs((s) => ctx.h.isEvil(s) && !mayRegisterGood(ctx, s)).length;
  const high = pairs((s) => ctx.h.isEvil(s) || mayRegisterEvil(ctx, s)).length;
  const cav = baseCaveats(ctx);
  if (low !== truth.length || high !== truth.length) {
    const mis = seats.filter((s) => mayRegisterGood(ctx, s) || mayRegisterEvil(ctx, s));
    cav.push({ level: 'info', source: mis[0]?.character ?? undefined, text: `${mis.map((s) => who(ctx, s)).join(', ')} may misregister: any number from ${low} to ${high} is also legal.` });
  }
  const skipped = hidden.length ? ` (skipping ${hidden.map((s) => s.name).join(' & ')}, Stowaway)` : '';
  return numberInfo(truth.length, (truth.length ? `Evil pairs: ${truth.join(', ')}` : 'No two evil players sit next to each other.') + skipped, cav);
}

function empath(ctx: RuleCtx): InfoResult | null {
  const me = ctx.seat;
  if (!me) return null;
  const nb = ctx.h.aliveNeighbours(me, { skip: seatCountHidden(ctx) });
  if (!nb) return null;
  const n = nb.filter((s) => ctx.h.isEvil(s)).length;
  const cav = baseCaveats(ctx);
  for (const s of nb) {
    if (mayRegisterEvil(ctx, s)) cav.push(misregCaveat(s, `${who(ctx, s)} may register as evil — ${n + 1} is also legal.`));
    if (mayRegisterGood(ctx, s)) cav.push(misregCaveat(s, `${who(ctx, s)} may register as good — ${n - 1} is also legal.`));
  }
  const hidden = ctx.h.seats().filter(seatCountHidden(ctx));
  return numberInfo(n, `Alive neighbours: ${nb[0].name} and ${nb[1].name}${hidden.length ? ` (skipping ${hidden.map((s) => s.name).join(' & ')}, Stowaway)` : ''}`, cav);
}

const TEAM_WORD = { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion' } as const;

/**
 * Washerwoman / Librarian / Investigator: one of two players is a particular
 * character of a team. Suggests a true (character, two players) pair and the
 * official reminders.
 */
function pairInfo(ctx: RuleCtx, team: 'townsfolk' | 'outsider' | 'minion'): InfoResult | null {
  const me = ctx.seat;
  if (!me) return null;
  const word = TEAM_WORD[team];
  const others = ctx.h.seats().filter((s) => s.id !== me.id);
  const candidates = others.filter((s) => ctx.h.team(s) === team);
  // Spy may register as a Townsfolk/Outsider; Recluse as a Minion.
  const mis = others.filter((s) => canMisregister(ctx, s) && (team === 'minion' ? s.character === 'recluse' : s.character === 'spy'));
  const cav = baseCaveats(ctx);
  for (const s of mis)
    cav.push(misregCaveat(s, `${who(ctx, s)} may register as ${team === 'minion' ? 'a Minion' : `a ${word}`}: you may show them as any ${word}${team === 'townsfolk' ? '' : ' on the script'} instead.`));

  if (!candidates.length) {
    if (team === 'outsider') return numberInfo(0, 'No Outsiders are in play.', cav);
    return {
      headline: `No ${word} in play — your call`,
      detail: mis.length ? `Consider showing ${mis.map((s) => s.name).join(' / ')} as a ${word}.` : `There is no true ${word} to show.`,
      caveats: [{ level: 'warn', text: `No other ${word} is in play: any answer is false.` }, ...cav],
    };
  }
  const salt = `${ctx.characterId}:${me.id}`;
  const real = stablePick(ctx, candidates, salt)!;
  const decoy = stablePick(ctx, others.filter((s) => s.id !== real.id), salt + ':decoy')!;
  const pair = inSeatOrder(ctx, [real, decoy]);
  const charId = real.character!;
  const cname = ctx.h.charName(charId);
  const alts = candidates.filter((s) => s.id !== real.id).map((s) => who(ctx, s));
  const card: Card = { kind: 'characters', characters: [charId], players: pair.map((s) => s.id), text: 'One of these 2 players is this character' };
  const label = word; // 'Townsfolk' | 'Outsider' | 'Minion' reminder
  const effects: Effect[] = [
    { type: 'reminder', seatId: real.id, source: ctx.characterId, label },
    { type: 'reminder', seatId: decoy.id, source: ctx.characterId, label: 'Wrong' },
  ];
  return {
    headline: `Show the ${cname} token, point at ${pair[0].name} & ${pair[1].name}`,
    detail: `${real.name} is the ${cname}; ${decoy.name} is the decoy.${alts.length ? ` Also possible: ${alts.join(', ')}.` : ''}`,
    cards: [card],
    caveats: cav,
    effects,
  };
}

function characterShown(ctx: RuleCtx, s: Seat, caption: string, asPlayer: boolean): InfoResult {
  const cid = s.character ?? '';
  const cname = ctx.h.charName(cid);
  const cav = baseCaveats(ctx);
  if (canMisregister(ctx, s))
    cav.push(misregCaveat(s, s.character === 'spy' ? `${s.name} is the Spy: you may show a Townsfolk or Outsider instead.` : `${s.name} is the Recluse: you may show a Minion or Demon instead.`));
  if (s.character === 'drunk' && s.perceived) cav.push({ level: 'info', source: 'drunk', text: `Show the Drunk token, not the ${ctx.h.charName(s.perceived)}.` });
  const card: Card = asPlayer ? { kind: 'thisPlayerIs', characters: [cid], players: [s.id] } : { kind: 'characters', characters: [cid], text: caption };
  return { headline: `Show the ${cname} token`, detail: `${s.name} is the ${cname}.`, cards: [card], caveats: cav };
}

// ---------------------------------------------------------------------------
// Imp / Scarlet Woman helpers

/** Effects that turn `s` into the Demon `demon` (keeps them evil). */
function becomeDemon(ctx: RuleCtx, s: Seat, demon: string, atNight: boolean): Effect[] {
  const out: Effect[] = [{ type: 'setCharacter', seatId: s.id, character: demon, keepAlignment: true }];
  if (s.character === 'scarletwoman') out.push({ type: 'reminder', seatId: s.id, source: 'scarletwoman', label: 'Is The Demon' });
  // A Demon created during the night does not act again that night.
  if (atNight) out.push({ type: 'memory', key: `imp:became:${s.id}`, value: ctx.n });
  return out;
}

/** The Minion who must catch the star pass (sober Scarlet Woman at 5+ alive, or the only alive Minion). */
function forcedStarPass(ctx: RuleCtx, imp: Seat): Seat | null {
  const minions = ctx.h.minions().filter((s) => !s.dead && s.id !== imp.id);
  const sw = minions.find((s) => s.character === 'scarletwoman' && !ctx.h.isDrunkOrPoisoned(s));
  if (sw && aliveResidents(ctx) >= 5) return sw;
  return minions.length === 1 ? minions[0] : null;
}

/** Another Demon is already alive: the star was caught (a star-pass hint was applied before Done). */
function starCaught(ctx: RuleCtx, imp: Seat): Seat | null {
  return ctx.h.demons().find((s) => !s.dead && s.id !== imp.id) ?? null;
}

/** Who catches the star when the storyteller taps Done: the forced Minion, else the first alive Minion clockwise. */
function starPassHeir(ctx: RuleCtx, imp: Seat): Seat | null {
  if (starCaught(ctx, imp)) return null;
  const forced = forcedStarPass(ctx, imp);
  if (forced) return forced;
  const n = ctx.game.seats.length;
  const at = (s: Seat) => (ctx.game.seats.findIndex((x) => x.id === s.id) - ctx.game.seats.findIndex((x) => x.id === imp.id) + n) % n;
  return [...ctx.h.minions().filter((s) => !s.dead && s.id !== imp.id)].sort((a, b) => at(a) - at(b))[0] ?? null;
}

/** The Scarlet Woman night step already showed this seat YOU ARE + Imp tonight. */
function toldTonight(ctx: RuleCtx, s: Seat): boolean {
  return (ctx.game.shown ?? []).some((x) => x.night === ctx.n && x.seatId === s.id && x.card.kind === 'youAre' && (x.card.characters ?? []).includes('imp'));
}

function starPassHints(ctx: RuleCtx, imp: Seat): Hint[] {
  const minions = ctx.h.minions().filter((s) => !s.dead && s.id !== imp.id);
  if (!minions.length)
    return [{ level: 'warn', text: 'Star pass, but no Minion is alive: nobody becomes the Imp.' }];
  const caught = starCaught(ctx, imp);
  if (caught) return [{ level: 'rule', source: 'imp', text: `Star pass: ${caught.name} is the new Imp; ${imp.name} dies when you tap Done. Wake ${caught.name}: YOU ARE + Imp.` }];
  const forced = forcedStarPass(ctx, imp);
  if (forced)
    return [
      {
        level: 'rule',
        source: forced.character ?? undefined,
        text:
          forced.character === 'scarletwoman' && aliveResidents(ctx) >= 5
            ? `Star pass: ${forced.name} (Scarlet Woman) becomes the Imp (5+ alive) when you tap Done. Wake them: YOU ARE + Imp.`
            : `Star pass: ${who(ctx, forced)}, the only alive Minion, becomes the Imp when you tap Done. Wake them: YOU ARE + Imp.`,
      },
    ];
  // Several Minions: the storyteller chooses. Done picks the first clockwise, so the star is never lost.
  const heir = starPassHeir(ctx, imp)!;
  return [
    { level: 'rule', source: heir.character ?? undefined, text: `Star pass: ${who(ctx, heir)} becomes the Imp when you tap Done, or pick another Minion below. Wake them: YOU ARE + Imp. They do not kill tonight.` },
    ...minions
      .filter((m) => m.id !== heir.id)
      .map<Hint>((m) => ({ level: 'info', source: m.character ?? undefined, text: `${who(ctx, m)} could become the Imp instead.`, effects: becomeDemon(ctx, m, 'imp', true), action: `${m.name} becomes the Imp instead` })),
  ];
}

/** Night on which the Demon died "today" for the Scarlet Woman night step, with the dead Demon's seat. */
function demonDiedToday(ctx: RuleCtx): { demon: Seat; aliveBefore: number } | null {
  const day = ctx.n - 1;
  const deaths = ctx.game.deaths;
  const i = deaths.findIndex((d) => d.phase === 'day' && d.n === day && ctx.h.team(ctx.h.seatById(d.seatId)!) === 'demon');
  if (i < 0) return null;
  const demon = ctx.h.seatById(deaths[i].seatId)!;
  const laterDead = deaths.slice(i).filter((d) => {
    const s = ctx.h.seatById(d.seatId);
    return s && s.dead && !s.isTraveller && ((d.phase === 'day' && d.n === day) || (d.phase === 'night' && d.n === ctx.n));
  }).length;
  return { demon, aliveBefore: aliveResidents(ctx) + laterDead };
}

// ---------------------------------------------------------------------------

const poisonerNight = {
  choose: choosePlayers(1, 'Who does the Poisoner poison?'),
  resolve: (ctx: RuleCtx, c: StepChoice) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Poisoned')),
  hints: (ctx: RuleCtx): Hint[] => (isImpaired(ctx) ? [{ level: 'warn', text: 'The Poisoner is drunk or poisoned: nobody is poisoned.' }] : []),
};

const butlerNight = {
  choose: choosePlayers(1, 'Who is the Butler’s Master?', notSelf),
  resolve: (ctx: RuleCtx, c: StepChoice) => moveReminder(ctx, c, 'Master'),
  hints: (ctx: RuleCtx): Hint[] => (isImpaired(ctx) ? [{ level: 'info', text: 'The Butler is drunk or poisoned: they may vote freely tomorrow.' }] : []),
};

const spyNight = {
  wake: (ctx: RuleCtx): true | string =>
    ctx.h.seats().some((s) => s.character === 'poppygrower' && !s.dead && !ctx.h.isDrunkOrPoisoned(s)) ? 'Poppy Grower has their ability (jinx)' : true,
  info: (ctx: RuleCtx): InfoResult => ({
    headline: 'Show the Grimoire',
    detail: 'Let the Spy look as long as they need.',
    // A drunk or poisoned Spy may be shown a false Grimoire (like any information ability).
    caveats: isImpaired(ctx) ? [{ level: 'warn', text: `${ctx.seat?.name ?? 'The Spy'} is drunk or poisoned: you may show a false Grimoire (wrong tokens or reminders).` }] : [],
  }),
  hints: (ctx: RuleCtx): Hint[] =>
    ctx.h.inPlay('magician') ? [{ level: 'rule', source: 'magician', text: 'Magician jinx: remove the Demon and Magician tokens before showing the Grimoire.' }] : [],
};

const fortuneTellerNight = {
  choose: choosePlayers(2, 'Which 2 players does the Fortune Teller choose?'),
  info: (ctx: RuleCtx, c: StepChoice): InfoResult | null => {
    if (c.targets.length < 2) return null;
    const picked = c.targets.map((id) => ctx.h.seatById(id)).filter((s): s is Seat => !!s);
    const demons = picked.filter((s) => ctx.h.team(s) === 'demon');
    const herring = picked.filter((s) => ctx.h.hasReminder(s, 'fortuneteller', 'Red Herring'));
    const yes = demons.length > 0 || herring.length > 0;
    const why = demons.length ? `${demons.map((s) => s.name).join(' & ')} is the Demon.` : herring.length ? `${herring[0].name} is the Red Herring.` : 'Neither is the Demon or the Red Herring.';
    const cav = baseCaveats(ctx);
    if (!yes)
      for (const s of picked) if (mayRegisterDemon(ctx, s)) cav.push(misregCaveat(s, `${s.name} is the Recluse and may register as the Demon: YES is also legal.`));
    if (!ctx.h.withReminder('fortuneteller', 'Red Herring').length) cav.push({ level: 'warn', source: 'fortuneteller', text: 'No Red Herring is placed yet.' });
    return yesNoInfo(yes, why, cav);
  },
};

export const rules: AbilityRules[] = [
  // ---- Townsfolk ----------------------------------------------------------
  {
    id: 'washerwoman',
    firstNight: { info: (ctx) => pairInfo(ctx, 'townsfolk') },
    tips: ['The decoy can be anyone, even the Demon.', 'A Spy may be shown as any Townsfolk; the Drunk never counts as one.'],
  },
  {
    id: 'librarian',
    firstNight: { info: (ctx) => pairInfo(ctx, 'outsider') },
    tips: ['With no Outsiders in play, show 0 fingers.', 'The Drunk may be shown — as the Drunk token.', 'A Spy may be shown as any Outsider.'],
  },
  {
    id: 'investigator',
    firstNight: { info: (ctx) => pairInfo(ctx, 'minion') },
    tips: ['A Recluse may be shown as any Minion on the script — even one not in play.'],
  },
  {
    id: 'chef',
    firstNight: { info: (ctx) => chef(ctx) },
    tips: ['Three evil players in a row make 2 pairs.', 'Spy may count as good, Recluse as evil.'],
  },
  {
    id: 'empath',
    firstNight: { info: (ctx) => empath(ctx) },
    otherNight: { info: (ctx) => empath(ctx) },
    tips: ['Skip dead players to find the alive neighbours.'],
  },
  {
    id: 'fortuneteller',
    firstNight: fortuneTellerNight,
    otherNight: fortuneTellerNight,
    setup: [
      {
        id: 'fortuneteller:redherring',
        label: 'Choose the Fortune Teller’s Red Herring',
        choose: choosePlayers(1, 'Which good player is the Red Herring?', (ctx, s) => (ctx.h.isEvil(s) ? 'Evil' : null)),
        suggest: (ctx) => {
          const good = ctx.h.seats().filter((s) => !ctx.h.isEvil(s) && s.id !== ctx.seat?.id && !s.isTraveller);
          const s = stablePick(ctx, good, 'redherring');
          return s ? { targets: [s.id], characters: [] } : null;
        },
        resolve: (ctx, c) => moveReminder(ctx, c, 'Red Herring', 'fortuneteller'),
        done: (ctx) => ctx.h.withReminder('fortuneteller', 'Red Herring').length > 0,
      },
    ],
    tips: ['The Red Herring is any good player (even the Fortune Teller or the Recluse) and stays all game.', 'Dead players and the Fortune Teller themself may be chosen.'],
  },
  {
    id: 'undertaker',
    otherNight: {
      wake: (ctx) => {
        const { seat, survived } = diedByExecution(ctx, ctx.n - 1);
        if (seat) return true;
        return survived ? `${survived.name} was executed but did not die` : 'Nobody died by execution today';
      },
      info: (ctx) => {
        const { seat } = diedByExecution(ctx, ctx.n - 1);
        return seat ? characterShown(ctx, seat, 'This character was executed today', false) : null;
      },
    },
    expires: { 'Died Today': 'dawn' },
    tips: ['Show the executed character as it was, e.g. the Drunk token for the Drunk.'],
  },
  {
    id: 'ravenkeeper',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => (ctx.seat && ctx.h.diedTonight().some((s) => s.id === ctx.seat!.id) ? true : 'Didn’t die tonight'),
      choose: choosePlayers(1, 'Whose character does the Ravenkeeper learn?'),
      info: (ctx, c) => {
        const t = target(ctx, c);
        return t ? characterShown(ctx, t, 'The player you chose is this character', true) : null;
      },
    },
    tips: ['Only wakes the night they die (any night death, not execution).'],
  },
  {
    id: 'monk',
    otherNight: {
      choose: choosePlayers(1, 'Who does the Monk protect?', notSelf),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Safe')),
      hints: (ctx) => (isImpaired(ctx) ? [{ level: 'warn', text: 'The Monk is drunk or poisoned: nobody is protected tonight.' }] : []),
    },
    expires: { Safe: 'dawn' },
    protects: (ctx, t, kind) => {
      if (kind !== 'demon' || !ctx.seat || ctx.seat.dead || isImpaired(ctx)) return null;
      return ctx.h.hasReminder(t, 'monk', 'Safe') ? `${t.name} is Safe (Monk ${ctx.seat.name}): the Demon’s kill fails.` : null;
    },
  },
  {
    id: 'soldier',
    protects: (ctx, t, kind) =>
      kind === 'demon' && ctx.seat && t.id === ctx.seat.id && !isImpaired(ctx) ? `${t.name} is the Soldier: the Demon’s kill fails.` : null,
    tips: ['Only the Demon can’t kill the Soldier; a drunk or poisoned Soldier dies.'],
  },
  {
    id: 'mayor',
    // Not a protection: the storyteller may redirect the death, so the kill stays proposed.
    protects: (ctx, t, kind) => {
      if ((kind !== 'demon' && kind !== 'night') || !ctx.seat || t.id !== ctx.seat.id || t.dead || isImpaired(ctx)) return null;
      return {
        reason: `${t.name} is the Mayor: you may have another player die instead (the Mayor is not told). If you do, remove ${t.name}'s death and add the other.`,
        blocks: false,
      };
    },
    check: (ctx) => {
      const me = ctx.seat;
      if (!me || me.dead || ctx.game.phase.kind !== 'day' || isImpaired(ctx)) return [];
      if (ctx.h.aliveCount() !== 3 || anyExecution(ctx, ctx.n)) return [];
      return [{ level: 'warn', text: `Only 3 players live: if nobody is executed today, the Mayor’s team (${me.alignment}) wins.` }];
    },
    atDusk: (ctx) => {
      const me = ctx.seat;
      if (!me || me.dead || isImpaired(ctx)) return [];
      const day = ctx.game.phase.kind === 'night' ? ctx.n - 1 : ctx.n;
      if (day < 1 || ctx.h.aliveCount() !== 3 || anyExecution(ctx, day)) return [];
      return [
        {
          level: 'win',
          text: `Only 3 players live and nobody was executed: the Mayor’s team (${me.alignment}) wins.`,
          effects: [{ type: 'win', winner: me.alignment, reason: 'Mayor: 3 alive and no execution' }],
          action: `${me.alignment === 'good' ? 'Good' : 'Evil'} wins`,
        },
      ];
    },
    tips: ['If the Mayor would die at night, you may kill another player instead.', 'An execution that doesn’t kill still counts as an execution.'],
  },
  {
    id: 'slayer',
    day: [
      {
        id: 'slayer:shot',
        label: 'Slayer shot',
        available: (ctx) => (!ctx.seat ? 'No Slayer' : ctx.seat.dead ? 'Dead' : used(ctx, 'slayer', ctx.seat) ? 'Already used' : true),
        choose: choosePlayers(1, 'Who does the Slayer shoot?'),
        resolve: (ctx, c) => {
          const me = ctx.seat;
          const t = target(ctx, c);
          if (!me || !t) return [];
          const out: Effect[] = [
            { type: 'memory', key: `slayer:used:${me.id}`, value: true },
            { type: 'reminder', seatId: me.id, source: 'slayer', label: 'No Ability' },
          ];
          if (!isImpaired(ctx) && !t.dead && ctx.h.team(t) === 'demon' && !protections(ctx, t, 'day', 'slayer').length)
            out.push({ type: 'kill', seatId: t.id, cause: 'day', by: 'slayer' });
          return out;
        },
        hints: (ctx, c) => {
          const t = target(ctx, c);
          if (!t) return [];
          if (isImpaired(ctx)) return [{ level: 'warn', text: 'The Slayer is drunk or poisoned: nothing happens (ability still spent).' }];
          if (t.dead) return [{ level: 'info', text: `${t.name} is already dead: nothing happens.` }];
          if (ctx.h.team(t) === 'demon') {
            const prot = protections(ctx, t, 'day', 'slayer');
            return prot.length ? prot : [{ level: 'rule', text: `${t.name} is the Demon and dies.` }];
          }
          if (mayRegisterDemon(ctx, t))
            return [{ level: 'info', source: 'recluse', text: `${t.name} is the Recluse and may register as the Demon.`, effects: [{ type: 'kill', seatId: t.id, cause: 'day', by: 'slayer' }], action: `${t.name} dies` }];
          return [{ level: 'info', text: 'Nothing happens.' }];
        },
      },
    ],
    tips: ['Stall a little either way so the pause gives nothing away.'],
  },
  {
    id: 'virgin',
    onNominate: (ctx, nominatorId, nomineeId) => {
      const me = ctx.seat;
      if (!me || nomineeId !== me.id || me.dead || used(ctx, 'virgin', me)) return [];
      // Was the Virgin nominated before (other than this nomination)?
      const prev = ctx.game.nominations.filter((n) => n.nominee === me.id && !n.exile);
      const last = prev.at(-1);
      const earlier = last && last.nominator === nominatorId ? prev.length - 1 : prev.length;
      if (earlier > 0) return [];
      const spend: Effect[] = [
        { type: 'memory', key: `virgin:used:${me.id}`, value: true },
        { type: 'reminder', seatId: me.id, source: 'virgin', label: 'No Ability' },
      ];
      const nom = ctx.h.seatById(nominatorId);
      if (!nom) return [{ level: 'info', text: 'Virgin nominated: ability spent.', effects: spend, action: 'Mark No Ability' }];
      const execute: Effect[] = [...spend, { type: 'execute', seatId: nom.id, by: 'virgin' }];
      if (isImpaired(ctx))
        return [{ level: 'warn', text: `${me.name} (Virgin) is drunk or poisoned: nothing happens, but the ability is spent.`, effects: spend, action: 'Mark No Ability' }];
      if (ctx.h.team(nom) === 'townsfolk')
        return [{ level: 'rule', text: `${nom.name} is a Townsfolk: they are executed immediately. The day ends.`, effects: execute, action: `Execute ${nom.name}` }];
      if (canMisregister(ctx, nom) && nom.character === 'spy')
        return [
          { level: 'info', text: `${nom.name} is the Spy and may register as a Townsfolk: your call.`, effects: execute, action: `Execute ${nom.name}` },
          { level: 'info', text: 'Otherwise nothing happens; the ability is spent.', effects: spend, action: 'Mark No Ability' },
        ];
      return [{ level: 'info', text: `${nom.name} is not a Townsfolk: nothing happens. The ability is spent.`, effects: spend, action: 'Mark No Ability' }];
    },
    tips: ['Only the first nomination counts, even if the Virgin is drunk or poisoned.', 'The Drunk is not a Townsfolk.'],
  },

  // ---- Outsiders ----------------------------------------------------------
  {
    id: 'butler',
    firstNight: butlerNight,
    otherNight: butlerNight,
    expires: { Master: 'dusk' },
    onNominate: (ctx) => {
      const me = ctx.seat;
      if (!me || me.dead || isImpaired(ctx)) return [];
      const master = ctx.h.withReminder('butler', 'Master')[0];
      return master ? [{ level: 'info', text: `${me.name} (Butler) may only vote if ${master.name} votes too.` }] : [];
    },
    onVoteClosed: (ctx, n) => {
      const me = ctx.seat;
      if (!me || me.dead || n.exile || isImpaired(ctx) || !n.votes.includes(me.id)) return [];
      const master = ctx.h.withReminder('butler', 'Master')[0];
      if (!master || n.votes.includes(master.id)) return [];
      const count = (n.voteCount ?? n.votes.length) - 1;
      return [
        {
          level: 'warn',
          text: `${me.name} (Butler) voted but their Master ${master.name} did not: the Butler's vote does not count (${count} vote${count === 1 ? '' : 's'}).`,
          effects: [{ type: 'setVoteCount', nominationId: n.id, count }],
          action: `Count ${count} vote${count === 1 ? '' : 's'}`,
        },
      ];
    },
  },
  {
    id: 'drunk',
    perceivedPool: (ctx) => ctx.h.notInPlay('townsfolk'),
    setup: [
      {
        id: 'drunk:perceived',
        label: 'Choose the Townsfolk the Drunk thinks they are',
        choose: { characters: 1, prompt: 'Which Townsfolk does the Drunk think they are?', characterPool: (ctx) => ctx.h.notInPlay('townsfolk') },
        suggest: (ctx) => {
          const c = stablePick(ctx, ctx.h.notInPlay('townsfolk'), `drunk:${ctx.seat?.id}`);
          return c ? { targets: [], characters: [c] } : null;
        },
        resolve: (ctx, c) =>
          ctx.seat && c.characters[0]
            ? [
                { type: 'setPerceived', seatId: ctx.seat.id, character: c.characters[0] },
                { type: 'removeReminder', seatId: ctx.seat.id, source: 'drunk', label: 'Is The Drunk' },
                { type: 'reminder', seatId: ctx.seat.id, source: 'drunk', label: 'Is The Drunk' },
              ]
            : [],
        done: (ctx) => !!ctx.seat?.perceived,
      },
    ],
    tips: ['Give the Drunk a Townsfolk token that is not in play; their info may be false all game.', 'Avoid giving a Drunk-Virgin or Drunk-Slayer if you want it to stay hidden.'],
  },
  {
    id: 'recluse',
    misregisters: true,
    tips: ['Decide per question whether the Recluse registers as evil / a Minion / the Demon.', 'A drunk or poisoned Recluse registers as themself.'],
  },
  {
    id: 'saint',
    onExecute: (ctx, executedId) => {
      const me = ctx.seat;
      if (!me || executedId !== me.id) return [];
      if (isImpaired(ctx)) return [{ level: 'info', text: `${me.name} (Saint) is drunk or poisoned: the game goes on.` }];
      const winner = me.alignment === 'good' ? 'evil' : 'good';
      const saved = protections(ctx, me, 'execution', 'execution').some((p) => p.level === 'warn');
      return [
        {
          level: 'win',
          text: `${me.name} is the Saint and was executed: ${winner} wins.${saved ? ' (Only if they die: a protection below may save them, and then the game goes on.)' : ''}`,
          effects: [{ type: 'win', winner, reason: 'The Saint was executed' }],
          action: `${winner === 'good' ? 'Good' : 'Evil'} wins`,
        },
      ];
    },
  },

  // ---- Minions ------------------------------------------------------------
  {
    id: 'poisoner',
    firstNight: poisonerNight,
    otherNight: poisonerNight,
    expires: { Poisoned: 'dusk' },
  },
  {
    id: 'spy',
    misregisters: true,
    firstNight: spyNight,
    otherNight: spyNight,
    tips: ['Decide per question whether the Spy registers as good / a Townsfolk / an Outsider.'],
  },
  {
    id: 'baron',
    distribution: (d) => {
      const add = Math.min(2, d.townsfolk);
      return { ...d, townsfolk: d.townsfolk - add, outsider: d.outsider + add };
    },
  },
  {
    id: 'scarletwoman',
    otherNight: {
      wake: (ctx) => {
        const d = demonDiedToday(ctx);
        if (!d) return 'The Demon did not die today';
        if (ctx.h.demons().some((s) => !s.dead)) return 'A Demon is alive';
        if (d.aliveBefore < 5) return 'Fewer than 5 players were alive';
        return true;
      },
      info: (ctx) => {
        const d = demonDiedToday(ctx);
        if (!d || !ctx.seat) return null;
        const demon = d.demon.character!;
        return {
          headline: `Show YOU ARE + the ${ctx.h.charName(demon)} token`,
          detail: `${d.demon.name} (the Demon) died today with ${d.aliveBefore} alive: ${ctx.seat.name} becomes the ${ctx.h.charName(demon)}.`,
          cards: [{ kind: 'youAre', characters: [demon] }],
          caveats: isImpaired(ctx) ? [{ level: 'warn', text: 'The Scarlet Woman is drunk or poisoned: she does not become the Demon.' }] : [],
          effects: isImpaired(ctx) ? [] : becomeDemon(ctx, ctx.seat, demon, false),
        };
      },
    },
    onDeath: (ctx, deadId) => {
      const me = ctx.seat;
      const dead = ctx.h.seatById(deadId);
      if (!me || !dead || me.dead || dead.id === me.id || ctx.h.team(dead) !== 'demon') return [];
      if (ctx.h.demons().some((s) => !s.dead && s.id !== dead.id)) return [];
      const alive = aliveResidents(ctx) + (dead.dead && !dead.isTraveller ? 1 : 0);
      if (alive < 5) return [{ level: 'info', text: `Only ${alive} players were alive: the Scarlet Woman does not become the Demon.` }];
      if (isImpaired(ctx)) return [{ level: 'warn', text: `${me.name} (Scarlet Woman) is drunk or poisoned: she does not become the Demon.` }];
      const demon = dead.character!;
      return [
        {
          level: 'rule',
          text: `${me.name} (Scarlet Woman) becomes the ${ctx.h.charName(demon)}. ${ctx.game.phase.kind === 'night' ? 'Wake her now' : 'Tell her tonight'}: YOU ARE + ${ctx.h.charName(demon)}.`,
          effects: becomeDemon(ctx, me, demon, ctx.game.phase.kind === 'night'),
          action: `${me.name} becomes the ${ctx.h.charName(demon)}`,
        },
      ];
    },
    modifyWin: (ctx, win) => {
      const me = ctx.seat;
      if (win.kind !== 'demonDead' || !me || me.dead || isImpaired(ctx)) return undefined;
      const dead = [...ctx.game.deaths].reverse().map((d) => ctx.h.seatById(d.seatId)).find((s) => s && ctx.h.team(s) === 'demon');
      if (!dead?.character) return undefined;
      // Players alive just before the Demon died (Travellers don't count).
      const alive = aliveResidents(ctx) + (dead.isTraveller ? 0 : 1);
      if (alive < 5) return undefined;
      const demon = dead.character;
      return {
        level: 'rule',
        text: `The Demon died with ${alive} alive: ${me.name} (Scarlet Woman) becomes the ${ctx.h.charName(demon)} — the game goes on.`,
        effects: becomeDemon(ctx, me, demon, ctx.game.phase.kind === 'night'),
        action: `${me.name} becomes the ${ctx.h.charName(demon)}`,
      };
    },
    tips: ['Count living players before the Demon died; Travellers don’t count.', 'Players should not know the Demon changed — no announcement.'],
  },

  // ---- Demon --------------------------------------------------------------
  {
    id: 'imp',
    otherNight: {
      wake: (ctx) => (ctx.seat && ctx.h.mem(`imp:became:${ctx.seat.id}`) === ctx.n ? 'Became the Imp tonight' : true),
      choose: choosePlayers(1, 'Who does the Imp kill?'),
      resolve: (ctx, c) => {
        const me = ctx.seat;
        const t = target(ctx, c);
        const out: Effect[] = [];
        if (me && ctx.h.hasReminder(me, 'scarletwoman', 'Is The Demon') && !ctx.h.mem(`imp:told:${me.id}`))
          out.push({ type: 'memory', key: `imp:told:${me.id}`, value: true });
        if (!me || !t || isImpaired(ctx)) return out;
        if (t.id === me.id) {
          // Star pass: the Imp dies now (so only one Imp exists), unless protected.
          if (protections(ctx, me, 'demon', 'imp').length) return out;
          const heir = starPassHeir(ctx, me);
          return [...out, { type: 'kill', seatId: me.id, cause: 'demon', by: 'imp' }, ...(heir ? becomeDemon(ctx, heir, 'imp', true) : [])];
        }
        return [...out, ...proposeDeath(ctx, t, 'demon').effects];
      },
      hints: (ctx, c) => {
        const me = ctx.seat;
        const out: Hint[] = [];
        if (me && ctx.h.hasReminder(me, 'scarletwoman', 'Is The Demon') && !ctx.h.mem(`imp:told:${me.id}`) && !toldTonight(ctx, me))
          out.push({ level: 'rule', text: `${me.name} became the Imp today (Scarlet Woman): show YOU ARE + Imp first.` });
        const t = target(ctx, c);
        if (!me || !t) return out;
        if (isImpaired(ctx)) return [...out, { level: 'warn', text: 'The Imp is drunk or poisoned: nobody dies.' }];
        if (t.id === me.id) {
          const prot = protections(ctx, me, 'demon', 'imp');
          if (prot.length)
            return [...out, ...prot, { level: 'info', text: `If ${me.name} should die anyway, apply the death and pass the star.`, effects: [{ type: 'kill', seatId: me.id, cause: 'demon', by: 'imp' }], action: `${me.name} dies` }];
          return [...out, ...starPassHints(ctx, me)];
        }
        return [...out, ...proposeDeath(ctx, t, 'demon').hints];
      },
      cards: (ctx) => (ctx.seat && ctx.h.hasReminder(ctx.seat, 'scarletwoman', 'Is The Demon') && !toldTonight(ctx, ctx.seat) ? [{ kind: 'youAre', characters: ['imp'] }] : []),
    },
    tips: ['Choosing a dead player is allowed: nothing happens.', 'If the Imp kills themself, a Minion becomes the Imp (the Scarlet Woman if 5+ alive) and does not kill again tonight.'],
  },
];

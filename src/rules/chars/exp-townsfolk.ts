// Experimental (Carousel) Townsfolk.
import type { Card, Seat, StepChoice, Team } from '../../engine/types';
import type { AbilityRules, ChooseSpec, Effect, Hint, InfoResult, NightAction, RuleCtx, SetupTask } from '../types';
import { aliveOnly, allOf, caveats, choosePlayers, demonNoKillKey, isImpaired, moveReminder, notSelf, proposeDeath, target, yesNoInfo } from '../common';

// ---------------------------------------------------------------------------
// Local helpers

type Filter = NonNullable<ChooseSpec['playerFilter']>;

const me = (ctx: RuleCtx) => ctx.seat!;
const list = (seats: Seat[]) => (seats.length ? seats.map((s) => s.name).join(' & ') : 'nobody');
const TYPE_NAME: Record<string, string> = { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion', demon: 'Demon', traveller: 'Traveller' };
const typeName = (t: Team | undefined) => (t ? TYPE_NAME[t] ?? t : 'no character');

/** Truly drunk or poisoned (not deluded, not a spent "No Ability"). */
function drunkOrPoisoned(ctx: RuleCtx, s: Seat): boolean {
  return ctx.h.isDrunkOrPoisoned(s);
}

/** Lycanthrope: while a sober Lycanthrope lives, the Faux Paw player registers as evil. */
function isFauxPaw(ctx: RuleCtx, s: Seat): boolean {
  return ctx.h.hasReminder(s, 'lycanthrope', 'Faux Paw') && ctx.h.holders('lycanthrope').some((l) => !l.dead && !drunkOrPoisoned(ctx, l));
}

/** Alignment as it registers by default (Faux Paw included; Spy/Recluse are caveats). */
function regEvil(ctx: RuleCtx, s: Seat): boolean {
  return ctx.h.isEvil(s) || isFauxPaw(ctx, s);
}

function fauxPawCaveats(ctx: RuleCtx): Hint[] {
  return ctx.game.seats
    .filter((s) => isFauxPaw(ctx, s))
    .map((s) => ({ level: 'info' as const, source: 'lycanthrope', text: `${s.name} has Faux Paw: registers as evil while the Lycanthrope lives.` }));
}

const infoCaveats = (ctx: RuleCtx) => [...caveats(ctx), ...fauxPawCaveats(ctx)];

const usedKey = (ctx: RuleCtx) => `${ctx.characterId}:used:${me(ctx).id}`;
const used = (ctx: RuleCtx) => !!ctx.h.mem(usedKey(ctx));
function spend(ctx: RuleCtx): Effect[] {
  return [
    { type: 'memory', key: usedKey(ctx), value: ctx.n },
    { type: 'reminder', seatId: me(ctx).id, source: ctx.characterId, label: 'No Ability' },
  ];
}
const oncePerGame = (ctx: RuleCtx): true | string => (used(ctx) ? 'Ability already used' : true);

/** Was the seat killed by a Demon tonight (queued or applied)? */
function killedByDemonTonight(ctx: RuleCtx, s: Seat): boolean {
  if (ctx.game.night?.pendingDeaths.some((p) => p.seatId === s.id && p.cause === 'demon')) return true;
  return ctx.game.deaths.some((d) => d.seatId === s.id && d.phase === 'night' && d.n === ctx.n && d.cause === 'demon');
}

function diedTonight(ctx: RuleCtx, s: Seat): boolean {
  return ctx.h.diedTonight().some((x) => x.id === s.id);
}

/** Died during the previous day or tonight. */
function diedTodayOrTonight(ctx: RuleCtx, s: Seat): boolean {
  if (diedTonight(ctx, s)) return true;
  return ctx.game.deaths.some((d) => d.seatId === s.id && d.phase === 'day' && d.n === ctx.n - 1);
}


// ---------------------------------------------------------------------------
// "You start knowing" helpers (Steward, Knight, Noble)

function knowSeats(ctx: RuleCtx, choice: StepChoice): Seat[] {
  if (choice.targets.length) return choice.targets.map((id) => ctx.h.seatById(id)!).filter(Boolean);
  return ctx.h.withReminder(ctx.characterId, 'Know');
}

function knowRules(opts: {
  id: string;
  count: number;
  setupLabel: string;
  prompt: string;
  /** Legal pick while sober. */
  filter: Filter;
  /** Returns a warning if the final set breaks the rule. */
  validate: (ctx: RuleCtx, seats: Seat[]) => string | null;
}): Pick<AbilityRules, 'firstNight' | 'setup'> {
  const filter: Filter = (ctx, seat, picked) => notSelf(ctx, seat, picked) ?? (isImpaired(ctx) ? null : opts.filter(ctx, seat, picked));
  const task: SetupTask = {
    id: `${opts.id}:know`,
    label: opts.setupLabel,
    choose: { players: opts.count, minPlayers: opts.count, prompt: opts.prompt, playerFilter: filter },
    done: (ctx) => ctx.h.withReminder(opts.id, 'Know').length >= opts.count,
    resolve: (ctx, c) => moveReminder(ctx, c, 'Know'),
  };
  return {
    setup: [task],
    firstNight: {
      choose: { players: opts.count, minPlayers: 0, prompt: `${opts.prompt} (empty = use the Know reminders)`, playerFilter: filter },
      info: (ctx, c) => {
        const seats = knowSeats(ctx, c);
        if (seats.length < opts.count) return null;
        const cav = infoCaveats(ctx);
        const bad = opts.validate(ctx, seats);
        if (bad && !isImpaired(ctx)) cav.push({ level: 'warn', text: bad });
        return {
          headline: `Point to ${list(seats)}`,
          detail: seats.map((s) => `${s.name}: ${ctx.h.charName(s.character)} (${regEvil(ctx, s) ? 'evil' : 'good'})`).join(', '),
          caveats: cav,
        };
      },
      resolve: (ctx, c) => (c.targets.length ? moveReminder(ctx, c, 'Know') : []),
    },
  };
}

// ---------------------------------------------------------------------------
// Alchemist

function alchemistMinion(ctx: RuleCtx, s: Seat): string | undefined {
  return ctx.h.mem<string>(`alchemist:minion:${s.id}`);
}

const ALCHEMIST_JINX: Record<string, string> = {
  spy: 'Alchemist-Spy: no Spy ability, and a real Spy is in play.',
  widow: 'Alchemist-Widow: no Widow ability, and a real Widow is in play.',
  wraith: 'Alchemist-Wraith: no Wraith ability, and a real Wraith is in play.',
  marionette: 'Alchemist-Marionette: no Marionette ability, and the Marionette is in play.',
  mastermind: 'Alchemist-Mastermind: no Mastermind ability, and the Mastermind is not in play.',
  boffin: 'Alchemist-Boffin: does not learn which ability the Demon has.',
  organgrinder: 'Alchemist-Organ Grinder: the Organ Grinder is in play; if both are sober, both are drunk.',
  summoner: 'Alchemist-Summoner: no bluffs; chooses which Demon but not which player. If they die first, evil wins. [No Demon]',
};

// ---------------------------------------------------------------------------
// Amnesiac

interface AmnesiacAbility {
  character?: string;
  text?: string;
}
const amnesiacKey = (s: Seat) => `amnesiac:ability:${s.id}`;
const amnesiacAbility = (ctx: RuleCtx) => ctx.h.mem<AmnesiacAbility>(amnesiacKey(me(ctx))) ?? {};

/** The Amnesiac's own step: only for an ability written as free text (a character-based one runs via actsAs). */
function amnesiacNight(): NightAction {
  return {
    wake: (ctx) => {
      const ab = amnesiacAbility(ctx);
      if (ab.character) return `Uses the ${ctx.h.charName(ab.character)} ability (its own step)`;
      return true;
    },
    choose: { players: 3, minPlayers: 0, characters: 1, prompt: 'What does the Amnesiac choose (if anything)?', text: { prompt: 'Notes on what they chose / learnt', placeholder: 'optional' } },
    info: (ctx) => {
      const ab = amnesiacAbility(ctx);
      const what = ab.text ? `"${ab.text}"` : 'the ability you decided';
      return { headline: `Run ${what} — explain nothing`, detail: 'Do whatever the Amnesiac’s secret ability needs tonight.', caveats: infoCaveats(ctx) };
    },
    hints: (ctx) => (amnesiacAbility(ctx).text ? [] : [{ level: 'warn', text: 'No ability recorded for the Amnesiac — decide it (setup task).' }]),
  };
}

// ---------------------------------------------------------------------------
// Engineer

function engineerPlan(ctx: RuleCtx, chosen: string[]): { changes: { seat: Seat; to: string }[]; error?: string } {
  if (!chosen.length) return { changes: [], error: 'Pick the Minion or Demon characters.' };
  const teams = chosen.map((c) => ctx.char(c)?.team);
  if (teams.every((t) => t === 'demon')) {
    if (chosen.length !== 1) return { changes: [], error: 'Choose exactly 1 Demon.' };
    // Legion jinx: if Legion is created, every evil player becomes Legion.
    const who = chosen[0] === 'legion' ? ctx.game.seats.filter((s) => ctx.h.team(s) === 'demon' || ctx.h.team(s) === 'minion') : ctx.h.demons();
    return { changes: who.filter((s) => s.character !== chosen[0]).map((seat) => ({ seat, to: chosen[0] })) };
  }
  if (teams.every((t) => t === 'minion')) {
    const minions = ctx.h.minions();
    if (chosen.length !== minions.length)
      return { changes: [], error: `There ${minions.length === 1 ? 'is' : 'are'} ${minions.length} Minion${minions.length === 1 ? '' : 's'} — the Engineer must name that many.` };
    const free = chosen.filter((c) => !minions.some((s) => s.character === c));
    const changing = minions.filter((s) => !chosen.includes(s.character!));
    return { changes: changing.map((seat, i) => ({ seat, to: free[i] })) };
  }
  return { changes: [], error: 'Choose Minions OR a Demon, not both.' };
}

function engineerNight(): NightAction {
  return {
    // Legion jinx: with Legion in play the Engineer starts knowing this but has no ability.
    wake: (ctx) => (ctx.h.inPlay('legion') ? (ctx.isFirstNight ? true : 'Legion is in play: the Engineer has no ability') : oncePerGame(ctx)),
    choose: {
      characters: 4,
      characterPool: (ctx) => [...ctx.h.scriptCharacters('minion'), ...ctx.h.scriptCharacters('demon')],
      yesNo: { prompt: 'Does the Engineer use their ability tonight?', yes: 'Use it', no: 'Not tonight' },
      prompt: 'Which Minions or which Demon does the Engineer choose?',
    },
    info: (ctx, c) => {
      if (ctx.h.inPlay('legion'))
        return {
          headline: 'Show the Legion token — Legion is in play',
          detail: 'Legion jinx: the Engineer starts knowing this but has no ability.',
          cards: [{ kind: 'characters', characters: ['legion'] }],
        };
      if (!c.yes) return null;
      if (isImpaired(ctx)) return { headline: 'Nothing changes — the use is spent', caveats: infoCaveats(ctx) };
      const plan = engineerPlan(ctx, c.characters);
      if (plan.error) return null;
      if (!plan.changes.length) return { headline: 'Nothing changes (already in play) — the use is spent' };
      return {
        headline: plan.changes.map((x) => `Wake ${x.seat.name}: YOU ARE ${ctx.h.charName(x.to)}`).join('; '),
        cards: plan.changes.map((x) => ({ kind: 'youAre', characters: [x.to], players: [x.seat.id] }) as Card),
      };
    },
    resolve: (ctx, c) => {
      if (!c.yes || ctx.h.inPlay('legion')) return [];
      const out = spend(ctx);
      if (isImpaired(ctx)) return out;
      const plan = engineerPlan(ctx, c.characters);
      if (plan.error) return out;
      for (const x of plan.changes) out.push({ type: 'setCharacter', seatId: x.seat.id, character: x.to, keepAlignment: true });
      return out;
    },
    hints: (ctx, c) => {
      if (ctx.h.inPlay('legion')) return [{ level: 'rule', source: 'legion', text: 'Legion jinx: Legion is in play, so the Engineer only learns this — no ability.' }];
      if (!c.yes) return [];
      const out: Hint[] = [];
      if (isImpaired(ctx)) out.push({ level: 'warn', text: 'The Engineer is drunk or poisoned: nothing changes, but the ability is used up.' });
      const plan = engineerPlan(ctx, c.characters);
      if (plan.error) out.push({ level: 'rule', text: plan.error });
      if (c.characters.includes('legion'))
        out.push({ level: 'rule', source: 'legion', text: 'Legion jinx: Legion is created, so ALL evil players become Legion (shown above).' });
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Huntsman

function huntsmanNight(): NightAction {
  return {
    wake: oncePerGame,
    choose: {
      players: 1,
      minPlayers: 0,
      playerFilter: aliveOnly,
      characters: 1,
      characterPool: (ctx) => ctx.h.notInPlay('townsfolk'),
      prompt: 'Who does the Huntsman choose? (empty = not tonight). If the Damsel: which Townsfolk do they become?',
    },
    info: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return null;
      if (t.character !== 'damsel' || isImpaired(ctx)) return { headline: 'Nothing happens — the use is spent', caveats: infoCaveats(ctx) };
      const to = c.characters[0];
      if (!to) return null;
      return { headline: `Wake ${t.name}: YOU ARE ${ctx.h.charName(to)}`, cards: [{ kind: 'youAre', characters: [to], players: [t.id] }] };
    },
    resolve: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      const out = spend(ctx);
      if (t.character === 'damsel' && !isImpaired(ctx) && c.characters[0])
        out.push({ type: 'setCharacter', seatId: t.id, character: c.characters[0] });
      return out;
    },
    hints: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      if (t.character !== 'damsel') return [{ level: 'info', text: `${t.name} is not the Damsel — nothing happens, the ability is used up.` }];
      if (isImpaired(ctx)) return [{ level: 'warn', text: 'The Huntsman is drunk or poisoned: the Damsel stays the Damsel, but the ability is used up.' }];
      if (!c.characters[0]) return [{ level: 'rule', text: `${t.name} is the Damsel: pick a not-in-play Townsfolk for them to become.` }];
      return [];
    },
  };
}

// ---------------------------------------------------------------------------
// Rules

export const rules: AbilityRules[] = [
  // --- Acrobat --------------------------------------------------------------
  {
    id: 'acrobat',
    otherNight: {
      choose: choosePlayers(1, 'Who does the Acrobat choose?'),
      resolve: (ctx, c) => {
        const out = moveReminder(ctx, c, 'Chosen');
        const t = target(ctx, c);
        if (t && !isImpaired(ctx) && drunkOrPoisoned(ctx, t)) out.push(...proposeDeath(ctx, me(ctx), 'night').effects);
        return out;
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        if (isImpaired(ctx)) return [{ level: 'warn', text: 'The Acrobat is drunk or poisoned: they cannot die from their own ability.' }];
        if (drunkOrPoisoned(ctx, t))
          return [{ level: 'rule', text: `${t.name} is drunk or poisoned — ${me(ctx).name} (Acrobat) dies tonight.` }, ...proposeDeath(ctx, me(ctx), 'night').hints];
        return [{ level: 'info', text: `If ${t.name} becomes drunk or poisoned later tonight, the Acrobat dies.` }];
      },
    },
    expires: { Chosen: 'dawn' },
    check: (ctx) => {
      const s = me(ctx);
      if (ctx.game.phase.kind !== 'night' || s.dead || isImpaired(ctx)) return [];
      if (ctx.game.night?.pendingDeaths.some((p) => p.seatId === s.id)) return [];
      const t = ctx.h.withReminder('acrobat', 'Chosen').find((x) => drunkOrPoisoned(ctx, x));
      if (!t) return [];
      const kill: Effect = { type: 'kill', seatId: s.id, cause: 'night', by: 'acrobat', deferred: true };
      return [{ level: 'rule', text: `${t.name} (Acrobat's choice) is drunk or poisoned — ${s.name} dies tonight.`, effects: [kill], action: `${s.name} dies` }];
    },
    tips: ['The Acrobat dies if their player is drunk or poisoned at any point tonight — including the Drunk and a drunk Village Idiot.'],
  },

  // --- Alchemist ------------------------------------------------------------
  {
    id: 'alchemist',
    setup: [
      {
        id: 'alchemist:minion',
        label: 'Choose the Alchemist’s Minion ability',
        choose: {
          characters: 1,
          characterPool: (ctx) => {
            const notIn = ctx.h.notInPlay('minion');
            return notIn.length ? notIn : ctx.h.scriptCharacters('minion');
          },
          prompt: 'Which Minion ability does the Alchemist have?',
        },
        suggest: (ctx) => {
          const c = ctx.h.pick(ctx.h.notInPlay('minion'));
          return c ? { targets: [], characters: [c] } : null;
        },
        done: (ctx) => !!alchemistMinion(ctx, me(ctx)),
        resolve: (ctx, c) => {
          const m = c.characters[0];
          if (!m) return [];
          return [
            { type: 'memory', key: `alchemist:minion:${me(ctx).id}`, value: m },
            { type: 'log', text: `${me(ctx).name} (Alchemist) has the ${ctx.h.charName(m)} ability`, seats: [me(ctx).id] },
            { type: 'removeReminder', seatId: me(ctx).id, source: 'alchemist', label: 'Is The Alchemist' },
            { type: 'reminder', seatId: me(ctx).id, source: 'alchemist', label: 'Is The Alchemist' },
          ];
        },
      },
    ],
    firstNight: {
      info: (ctx) => {
        const m = alchemistMinion(ctx, me(ctx));
        if (!m) return null;
        return {
          headline: `Show YOU ARE + the ${ctx.h.charName(m)} token`,
          detail: 'They are the Alchemist (good) with this Minion ability.',
          cards: [{ kind: 'youAre', characters: [m], text: 'You have this Minion ability' }],
        };
      },
      hints: (ctx) => {
        const m = alchemistMinion(ctx, me(ctx));
        if (!m) return [{ level: 'warn', text: 'Choose the Alchemist’s Minion ability first (setup task).' }];
        const out: Hint[] = [{ level: 'info', text: `${me(ctx).name} acts with the ${ctx.h.charName(m)} ability at its place in the night order. If a choice badly hurts good, ask them to choose again.` }];
        if (ALCHEMIST_JINX[m]) out.push({ level: 'rule', source: m, text: ALCHEMIST_JINX[m] });
        return out;
      },
    },
    actsAs: (ctx) => {
      const m = ctx.seat ? alchemistMinion(ctx, ctx.seat) : undefined;
      return m ? [m] : [];
    },
    tips: [
      'The Alchemist is good. Wake them at their Minion’s place in the night order.',
      'If their choice would badly harm the good team, you may ask them to choose again.',
    ],
  },

  // --- Al-Saahir ------------------------------------------------------------
  {
    id: 'alsaahir',
    day: [
      {
        id: 'alsaahir:guess',
        label: 'Al-Saahir guess',
        available: (ctx) => {
          if (me(ctx).dead) return 'Dead';
          if (ctx.game.phase.kind !== 'day') return 'Only during the day';
          return ctx.h.mem(`alsaahir:day${ctx.n}:${me(ctx).id}`) ? 'Already guessed today' : true;
        },
        choose: {
          players: 15,
          minPlayers: 1,
          prompt: 'Tap the guessed Demon(s) FIRST, then the guessed Minions.',
        },
        resolve: (ctx, c) => {
          const out: Effect[] = [{ type: 'memory', key: `alsaahir:day${ctx.n}:${me(ctx).id}`, value: true }];
          if (!isImpaired(ctx) && alsaahirCorrect(ctx, c)) out.push({ type: 'win', winner: 'good', reason: 'The Al-Saahir named every Minion and Demon' });
          return out;
        },
        hints: (ctx, c) => {
          if (!c.targets.length) return [];
          const out: Hint[] = [];
          if (ctx.h.inPlay('vizier')) out.push({ level: 'rule', source: 'vizier', text: 'Vizier jinx: never declare that the Vizier is in play, even if the guess names them.' });
          const ok = alsaahirCorrect(ctx, c);
          const d = ctx.h.demons().length;
          out.push({
            level: ok ? 'win' : 'info',
            text: ok
              ? 'Correct: every Demon and every Minion named — good wins.'
              : `Not correct. Demon: ${list(ctx.h.demons())}; Minions: ${list(ctx.h.minions())}. (First ${d} tap${d === 1 ? '' : 's'} = Demon guess.)`,
          });
          if (ok && isImpaired(ctx)) out.push({ level: 'warn', text: 'The Al-Saahir is drunk or poisoned: nothing happens.' });
          for (const s of c.targets.map((id) => ctx.h.seatById(id)!)) {
            const mis = ctx.h.misregistration(s);
            if (mis) out.push({ level: 'info', text: `${s.name}: ${mis} You decide how they register.` });
          }
          return out;
        },
      },
    ],
    tips: ['Each day, the Al-Saahir may publicly name all Minions and the Demon. All correct = good wins immediately.'],
  },

  // --- Amnesiac -------------------------------------------------------------
  {
    id: 'amnesiac',
    setup: [
      {
        id: 'amnesiac:ability',
        label: 'Decide the Amnesiac’s ability',
        choose: {
          characters: 1,
          characterPool: (ctx) => ctx.h.scriptCharacters(),
          prompt: 'Base it on a character (optional) — or write the ability below.',
          text: { prompt: 'The Amnesiac’s ability, in your words', placeholder: 'e.g. Each night, learn if a neighbour is evil' },
        },
        done: (ctx) => !!(ctx.h.mem<AmnesiacAbility>(amnesiacKey(me(ctx)))?.character || ctx.h.mem<AmnesiacAbility>(amnesiacKey(me(ctx)))?.text),
        resolve: (ctx, c) => [
          { type: 'memory', key: amnesiacKey(me(ctx)), value: { character: c.characters[0], text: c.note } },
          { type: 'log', text: `${me(ctx).name} (Amnesiac) has ${c.characters[0] ? `the ${ctx.h.charName(c.characters[0])} ability` : `the ability "${c.note ?? '?'}"`}`, seats: [me(ctx).id] },
          { type: 'removeReminder', seatId: me(ctx).id, source: 'amnesiac', label: '?' },
          { type: 'reminder', seatId: me(ctx).id, source: 'amnesiac', label: '?' },
        ],
      },
    ],
    firstNight: amnesiacNight(),
    otherNight: amnesiacNight(),
    actsAs: (ctx) => {
      const c = ctx.seat ? ctx.h.mem<AmnesiacAbility>(amnesiacKey(ctx.seat))?.character : undefined;
      return c ? [c] : [];
    },
    day: [
      {
        id: 'amnesiac:guess',
        label: 'Amnesiac guess',
        available: (ctx) => (me(ctx).dead ? 'Dead' : true),
        choose: {
          characters: 1,
          characterPool: (ctx) => ctx.h.scriptCharacters(),
          prompt: 'What does the Amnesiac guess? (pick a character or write it)',
          text: { prompt: 'Their guess, in their words', placeholder: 'e.g. I learn who is evil' },
        },
        resolve: (ctx, c) => [
          { type: 'log', text: `Amnesiac guessed: ${c.characters[0] ? ctx.h.charName(c.characters[0]) : c.note ?? '?'}`, seats: [me(ctx).id] },
        ],
        hints: (ctx, c) => {
          const ab = amnesiacAbility(ctx);
          const real = ab.character ? `the ${ctx.h.charName(ab.character)} ability` : ab.text ? `"${ab.text}"` : 'not recorded';
          const bingo = !!ab.character && c.characters[0] === ab.character;
          return [
            { level: bingo ? 'rule' : 'info', text: bingo ? 'Spot on — tell them it is correct.' : `Their real ability: ${real}. Answer cold / warm / hot.` },
            ...(isImpaired(ctx) ? [{ level: 'warn' as const, text: 'Drunk or poisoned: you may answer falsely.' }] : []),
          ];
        },
      },
    ],
    tips: ['Same ability in other words still counts as a correct guess.', 'A drunk or poisoned Amnesiac’s ability malfunctions like any other.'],
  },

  // --- Atheist --------------------------------------------------------------
  {
    id: 'atheist',
    distribution: (d) => ({ townsfolk: d.townsfolk + d.minion + d.demon, outsider: d.outsider, minion: 0, demon: 0 }),
    day: [
      {
        id: 'atheist:executeST',
        label: 'Storyteller executed',
        available: (ctx) => (ctx.game.phase.kind === 'day' ? true : 'Only during the day'),
        resolve: () => [{ type: 'win', winner: 'good', reason: 'The Storyteller was executed (Atheist)' }],
        hints: () => [{ level: 'win', text: 'With the Atheist in play, executing the Storyteller means good wins — even if the Atheist is dead.' }],
      },
    ],
    check: (ctx) => {
      if (ctx.game.phase.kind !== 'day' && ctx.game.phase.kind !== 'night') return [];
      if (ctx.h.demons().length) return [];
      const alive = ctx.game.seats.filter((s) => !s.dead && !s.isTraveller).length;
      if (alive > 2) return [];
      return [{ level: 'win', text: 'Atheist game: only 2 players alive and the Storyteller was never executed — evil wins.', effects: [{ type: 'win', winner: 'evil', reason: 'Two players remain (Atheist game)' }], action: 'Evil wins' }];
    },
    tips: [
      'No evil characters are in play: replace Minions and the Demon with good characters.',
      'You may break the rules (fake deaths, fake evil). Any player may nominate you; executing you means good wins.',
    ],
  },

  // --- Balloonist -----------------------------------------------------------
  {
    id: 'balloonist',
    firstNight: balloonistNight(),
    otherNight: balloonistNight(),
    tips: ['Each night, show a player of a different character type than last night’s.', 'You may have added 1 Outsider at setup.'],
  },

  // --- Banshee --------------------------------------------------------------
  {
    id: 'banshee',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => (killedByDemonTonight(ctx, me(ctx)) ? true : 'Not killed by the Demon tonight'),
      info: (ctx) => {
        if (isImpaired(ctx)) return { headline: 'Drunk or poisoned: no announcement, no extra votes', caveats: infoCaveats(ctx) };
        return { headline: 'At dawn, announce: the Banshee has died', detail: 'From now on they may nominate twice per day and vote twice per nomination.' };
      },
      resolve: (ctx) => (isImpaired(ctx) ? [] : [{ type: 'reminder', seatId: me(ctx).id, source: 'banshee', label: 'Has Ability' }]),
    },
    check: (ctx) => {
      const s = me(ctx);
      if (!ctx.h.hasReminder(s, 'banshee', 'Has Ability')) return [];
      const out: Hint[] = [{ level: 'info', text: `${s.name} (Banshee) may nominate twice per day and vote twice per nomination.` }];
      if (isImpaired(ctx)) out.push({ level: 'warn', text: `${s.name} (Banshee) is drunk or poisoned right now: no double nominations or votes.` });
      if (s.dead && !s.ghostVote)
        out.push({ level: 'info', text: `${s.name} (Banshee) still votes while dead.`, effects: [{ type: 'ghostVote', seatId: s.id, has: true }], action: 'Restore vote' });
      return out;
    },
    tips: ['If every good player is dead but the Banshee can nominate, the game continues.'],
  },

  // --- Bounty Hunter --------------------------------------------------------
  {
    id: 'bountyhunter',
    setup: [
      {
        id: 'bountyhunter:eviltownsfolk',
        label: 'Choose the evil Townsfolk (Bounty Hunter)',
        choose: choosePlayers(1, 'Which Townsfolk is evil?', (ctx, s) =>
          ctx.h.team(s) !== 'townsfolk' ? 'Not a Townsfolk' : s.character === 'bountyhunter' ? 'The Bounty Hunter' : null,
        ),
        suggest: (ctx) => {
          const s = ctx.h.pick(ctx.game.seats.filter((x) => ctx.h.team(x) === 'townsfolk' && x.character !== 'bountyhunter'));
          return s ? { targets: [s.id], characters: [] } : null;
        },
        done: (ctx) => ctx.game.seats.some((s) => ctx.h.team(s) === 'townsfolk' && s.alignment === 'evil'),
        resolve: (_ctx, c) => c.targets.map((seatId) => ({ type: 'setAlignment', seatId, alignment: 'evil' }) as Effect),
      },
      {
        id: 'bountyhunter:know',
        label: 'Place the Bounty Hunter’s Know reminder',
        choose: choosePlayers(1, 'Which evil player does the Bounty Hunter learn?', allOf(notSelf, (ctx, s) => (regEvil(ctx, s) ? null : 'Good'))),
        done: (ctx) => ctx.h.withReminder('bountyhunter', 'Know').length > 0,
        resolve: (ctx, c) => moveReminder(ctx, c, 'Know'),
      },
    ],
    firstNight: {
      choose: { players: 1, minPlayers: 0, prompt: 'Which evil player? (empty = the Know reminder)', playerFilter: bountyFilter },
      info: (ctx, c) => bountyInfo(ctx, c),
      resolve: (ctx, c) => bountyResolve(ctx, c),
    },
    otherNight: {
      wake: (ctx) => {
        const k = ctx.h.withReminder('bountyhunter', 'Know')[0];
        if (!k) return 'No Know reminder';
        return k.dead || diedTonight(ctx, k) ? true : 'Their known player is alive';
      },
      choose: { players: 1, prompt: 'Which other evil player does the Bounty Hunter learn?', playerFilter: bountyFilter },
      info: (ctx, c) => (c.targets.length ? bountyInfo(ctx, c) : null),
      resolve: (ctx, c) => bountyResolve(ctx, c),
      hints: (ctx, c) => {
        if (c.targets.length) return [];
        const left = ctx.game.seats.filter((s) => bountyFilter(ctx, s, []) === null && regEvil(ctx, s));
        return left.length ? [] : [{ level: 'info', text: 'No evil player left that they haven’t learnt — do not wake them.' }];
      },
    },
    tips: ['1 Townsfolk is evil (turn their token upside down). They may be the one the Bounty Hunter learns.', 'The Bounty Hunter never learns the same evil player twice.'],
  },

  // --- Cannibal -------------------------------------------------------------
  {
    id: 'cannibal',
    onDeath: (ctx, deadId, cause) => {
      const s = me(ctx);
      if (cause !== 'execution' || deadId === s.id || s.dead) return [];
      const dead = ctx.h.seatById(deadId);
      if (!dead) return [];
      const evil = regEvil(ctx, dead);
      const effects: Effect[] = [
        { type: 'removeReminder', source: 'cannibal', label: 'Lunch' },
        { type: 'reminder', seatId: dead.id, source: 'cannibal', label: 'Lunch' },
        { type: 'removeReminder', seatId: s.id, source: 'cannibal', label: 'Poisoned' },
      ];
      if (evil) effects.push({ type: 'reminder', seatId: s.id, source: 'cannibal', label: 'Poisoned' });
      const out: Hint[] = [
        {
          level: 'rule',
          text: evil
            ? `${s.name} (Cannibal) eats ${dead.name}, who is evil: the Cannibal is poisoned until a good player dies by execution.`
            : `${s.name} (Cannibal) now has the ${ctx.h.charName(dead.character)} ability.`,
          effects,
          action: 'Update Lunch',
        },
      ];
      if (!evil && (dead.character === 'butler' || dead.character === 'zealot'))
        out.push({ level: 'rule', source: dead.character, text: `Tell ${s.name} they have the ${ctx.h.charName(dead.character)} ability.` });
      if (dead.character === 'princess' && nominatedToday(ctx, s.id, dead.id))
        out.push({
          level: 'rule',
          source: 'princess',
          text: 'The Cannibal nominated, executed and killed the Princess: the Demon doesn’t kill tonight.',
          effects: [
            ...ctx.h.demons().map((d) => ({ type: 'reminder', seatId: d.id, source: 'princess', label: "Doesn't Kill" }) as Effect),
            { type: 'memory', key: demonNoKillKey(ctx.game.phase.kind === 'day' ? ctx.n + 1 : ctx.n), value: 'princess' },
          ],
          action: "Mark Doesn't Kill",
        });
      return out;
    },
    actsAs: (ctx) => {
      const s = ctx.seat;
      if (!s || s.dead) return [];
      const lunch = ctx.h.withReminder('cannibal', 'Lunch')[0];
      // Evil lunch: the Cannibal is poisoned instead and gains nothing.
      if (!lunch?.character || ctx.h.hasReminder(s, 'cannibal', 'Poisoned')) return [];
      return [lunch.character];
    },
    atDusk: (ctx) => {
      const s = me(ctx);
      if (s.dead || !ctx.h.hasReminder(s, 'cannibal', 'Poisoned')) return [];
      return [{ level: 'info', text: `${s.name} (Cannibal) ate an evil player: they are poisoned. You may wake them as if they had a good ability and give false info.` }];
    },
    tips: ['The Cannibal has the ability of the most recent executee who died. If that player was evil, the Cannibal is poisoned instead (gets false info).'],
  },

  // --- Choirboy -------------------------------------------------------------
  {
    id: 'choirboy',
    otherNight: {
      wake: (ctx) => (ctx.game.seats.some((s) => s.character === 'king' && killedByDemonTonight(ctx, s)) ? true : 'The Demon didn’t kill the King tonight'),
      info: (ctx) => {
        const d = ctx.h.demons();
        if (!d.length) return null;
        return { headline: `Point to ${list(d)}`, detail: 'The Demon killed the King.', cards: [{ kind: 'thisIsTheDemon', players: d.map((x) => x.id) }], caveats: infoCaveats(ctx) };
      },
      hints: (ctx) => (isImpaired(ctx) ? [{ level: 'warn', text: 'Drunk or poisoned: still wake them, but point to a wrong player.' }] : []),
    },
    check: (ctx) =>
      ctx.game.phase.kind === 'setup' && !ctx.h.inPlay('king') ? [{ level: 'rule', text: 'Choirboy [+the King]: the King must be in play.' }] : [],
    tips: ['Wake the Choirboy only if the Demon killed the King tonight.'],
  },

  // --- Cult Leader ----------------------------------------------------------
  {
    id: 'cultleader',
    firstNight: cultLeaderNight(),
    otherNight: cultLeaderNight(),
    day: [
      {
        id: 'cultleader:vote',
        label: 'Cult vote',
        available: (ctx) => (me(ctx).dead ? 'Dead' : ctx.game.phase.kind === 'day' ? true : 'Only during the day'),
        choose: { players: 20, minPlayers: 0, prompt: 'Who raised their hand to join the cult?' },
        resolve: (ctx, c) => {
          const r = cultResult(ctx, c);
          return r.won && !isImpaired(ctx) ? [{ type: 'win', winner: me(ctx).alignment, reason: 'Every good player joined the cult' }] : [];
        },
        hints: (ctx, c) => {
          const r = cultResult(ctx, c);
          if (!r.won) return [{ level: 'info', text: `Not every good player joined (missing: ${list(r.missing)}).` }];
          return [
            { level: 'win', text: `Every good player joined — ${me(ctx).alignment} wins.` },
            ...(isImpaired(ctx) ? [{ level: 'warn' as const, text: 'The Cult Leader is drunk or poisoned: nothing happens.' }] : []),
          ];
        },
      },
    ],
    tips: ['Each night, choose which alive neighbour’s alignment the Cult Leader takes. Only wake them if it changes.', 'Run the cult vote like an exile vote.'],
  },

  // --- Engineer -------------------------------------------------------------
  {
    id: 'engineer',
    firstNight: engineerNight(),
    otherNight: engineerNight(),
    tips: ['The number of evil players never changes. Choosing an in-play character still burns the use.'],
  },

  // --- Farmer ---------------------------------------------------------------
  {
    id: 'farmer',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => (diedTonight(ctx, me(ctx)) ? true : 'Didn’t die tonight'),
      choose: choosePlayers(1, 'Which alive good player becomes a Farmer?', allOf(notSelf, aliveOnly, (ctx, s) => (ctx.h.isGood(s) ? null : 'Evil'))),
      info: (ctx, c) => {
        if (isImpaired(ctx)) return { headline: 'Drunk or poisoned: no one becomes a Farmer', caveats: infoCaveats(ctx) };
        const t = target(ctx, c);
        return t ? { headline: `Wake ${t.name}: YOU ARE the Farmer`, cards: [{ kind: 'youAre', characters: ['farmer'], players: [t.id] }] } : null;
      },
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t || isImpaired(ctx)) return [];
        const out: Effect[] = [];
        if (t.character && t.character !== 'farmer') out.push({ type: 'removeReminder', source: t.character });
        out.push({ type: 'setCharacter', seatId: t.id, character: 'farmer', keepAlignment: true });
        return out;
      },
    },
    tips: ['Only night deaths count. The new Farmer loses their old character and its ongoing effects.'],
  },

  // --- Fisherman ------------------------------------------------------------
  {
    id: 'fisherman',
    day: [
      {
        id: 'fisherman:advice',
        label: 'Fisherman advice',
        available: (ctx) => (me(ctx).dead ? 'Dead' : used(ctx) ? 'Already used' : true),
        resolve: (ctx) => spend(ctx),
        hints: (ctx) => [
          { level: 'info', text: 'Give concrete advice that genuinely helps good win.' },
          ...(isImpaired(ctx) ? [{ level: 'warn' as const, text: 'Drunk or poisoned: your advice may be unhelpful.' }] : []),
        ],
      },
    ],
  },

  // --- General --------------------------------------------------------------
  {
    id: 'general',
    firstNight: { info: (ctx) => generalInfo(ctx) },
    otherNight: { info: (ctx) => generalInfo(ctx) },
  },

  // --- High Priestess -------------------------------------------------------
  {
    id: 'highpriestess',
    firstNight: highPriestessNight(),
    otherNight: highPriestessNight(),
  },

  // --- Huntsman -------------------------------------------------------------
  {
    id: 'huntsman',
    distribution: (d) => ({ ...d, outsider: d.outsider + 1, townsfolk: Math.max(0, d.townsfolk - 1) }),
    firstNight: huntsmanNight(),
    otherNight: huntsmanNight(),
    check: (ctx) =>
      ctx.game.phase.kind === 'setup' && !ctx.h.inPlay('damsel') ? [{ level: 'rule', text: 'Huntsman [+the Damsel]: the Damsel must be in play.' }] : [],
    tips: ['[+the Damsel]: if the Damsel isn’t already in the bag, swap a Townsfolk for her (+1 Outsider).'],
  },

  // --- King -----------------------------------------------------------------
  {
    id: 'king',
    firstNight: {
      info: (ctx) => {
        const d = ctx.h.demons();
        return {
          headline: `Wake ${list(d)} (Demon): THIS PLAYER IS the King, point to ${me(ctx).name}`,
          cards: [{ kind: 'thisPlayerIs', characters: ['king'], players: [me(ctx).id] }],
          caveats: isImpaired(ctx) ? [{ level: 'warn', text: `${me(ctx).name} (King) is drunk or poisoned: the Demon may not learn who the King is — you may skip or point elsewhere.` }] : [],
        };
      },
    },
    otherNight: {
      wake: (ctx) => {
        const dead = ctx.game.seats.filter((s) => s.dead).length;
        const alive = ctx.game.seats.length - dead;
        if (dead >= alive) return true;
        if (dead >= 1 && (ctx.h.inPlay('leviathan') || ctx.h.inPlay('riot'))) return true;
        return `Living outnumber the dead (${alive} vs ${dead})`;
      },
      choose: { players: 1, minPlayers: 0, playerFilter: aliveOnly, prompt: 'Whose character does the King learn?' },
      info: (ctx, c) => {
        const t = target(ctx, c);
        const alive = ctx.h.alive().map((s) => ctx.h.charName(s.character));
        if (!t) return { headline: 'Show 1 alive character', detail: `Alive: ${alive.join(', ')}`, caveats: infoCaveats(ctx) };
        return { headline: `Show the ${ctx.h.charName(t.character)} token`, cards: [{ kind: 'characters', characters: [t.character!] }], caveats: infoCaveats(ctx) };
      },
    },
    tips: ['The Demon learns the King on the first night (even with a Poppy Grower).'],
  },

  // --- Knight ---------------------------------------------------------------
  {
    id: 'knight',
    ...knowRules({
      id: 'knight',
      count: 2,
      setupLabel: 'Mark 2 non-Demon players for the Knight',
      prompt: 'Which 2 players (not the Demon)?',
      filter: (ctx, s) => (ctx.h.team(s) === 'demon' ? 'The Demon' : null),
      validate: (ctx, seats) => (seats.some((s) => ctx.h.team(s) === 'demon') ? 'One of them is the Demon!' : null),
    }),
    tips: ['The 2 players may be Minions — just not the Demon. A Recluse may be treated as the Demon.'],
  },

  // --- Lycanthrope ----------------------------------------------------------
  {
    id: 'lycanthrope',
    setup: [
      {
        id: 'lycanthrope:fauxpaw',
        label: 'Place Faux Paw on a good player (Lycanthrope)',
        choose: choosePlayers(1, 'Which good player registers as evil?', allOf(notSelf, (ctx, s) => (ctx.h.isGood(s) ? null : 'Evil'))),
        done: (ctx) => ctx.h.withReminder('lycanthrope', 'Faux Paw').length > 0,
        resolve: (ctx, c) => moveReminder(ctx, c, 'Faux Paw'),
      },
    ],
    otherNight: {
      choose: choosePlayers(1, 'Who does the Lycanthrope choose?', aliveOnly),
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t || isImpaired(ctx) || regEvil(ctx, t)) return [];
        const d = proposeDeath(ctx, t, 'night');
        return [...d.effects, { type: 'memory', key: demonNoKillKey(ctx.n), value: 'lycanthrope' }];
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        if (isImpaired(ctx)) return [{ level: 'warn', text: 'The Lycanthrope is drunk or poisoned: no one dies, the Demon kills as normal.' }];
        if (isFauxPaw(ctx, t)) return [{ level: 'info', text: `${t.name} has Faux Paw (registers evil): nothing happens, the Demon kills as normal.` }];
        if (ctx.h.isEvil(t)) {
          const mis = ctx.h.misregistration(t);
          return [{ level: 'info', text: `${t.name} is evil: nothing happens, the Demon kills as normal.${mis ? ` (${mis})` : ''}` }];
        }
        const out: Hint[] = [{ level: 'rule', text: `${t.name} is good and dies. The Demon still wakes and chooses, but doesn’t kill tonight.` }];
        const mis = ctx.h.misregistration(t);
        if (mis) out.push({ level: 'info', text: `${t.name}: ${mis} You may treat them as evil (no death; Demon kills).` });
        return [...out, ...proposeDeath(ctx, t, 'night').hints];
      },
    },
    tips: ['Faux Paw registers as evil to everything, including the Lycanthrope, while the Lycanthrope lives.'],
  },

  // --- Magician -------------------------------------------------------------
  {
    id: 'magician',
    evilInfo: (ctx, step) => {
      const s = me(ctx);
      if (s.dead || isImpaired(ctx)) return [];
      if (ctx.h.inPlay('vizier'))
        return [{ level: 'rule', source: 'vizier', text: `Vizier jinx: the Magician (${s.name}) has no ability while the Vizier is in play — do NOT point to them.` }];
      const out: Hint[] = [];
      if (step === 'minionInfo') out.push({ level: 'rule', text: `Magician: point to ${s.name} AND the Demon (${list(ctx.h.demons())}), in any order.` });
      else {
        out.push({ level: 'rule', text: `Magician: point to ${s.name} among the Minions (${list(ctx.h.minions())}), in any order.` });
        if (ctx.h.inPlay('marionette')) out.push({ level: 'rule', source: 'marionette', text: 'Magician jinx: the Demon doesn’t learn which neighbour is the Marionette.' });
        if (ctx.h.inPlay('legion')) out.push({ level: 'rule', source: 'legion', text: 'Magician jinx: Legion wake in separate groups and learn which players are good, but not the Magician.' });
      }
      return out;
    },
    tips: [
      'If a Poppy Grower reveal happens mid-game, apply the Magician to it too.',
      'Jinx: when the Spy or Widow sees the Grimoire, remove the Demon and Magician tokens.',
    ],
  },

  // --- Nightwatchman --------------------------------------------------------
  {
    id: 'nightwatchman',
    firstNight: nightwatchmanNight(),
    otherNight: nightwatchmanNight(),
  },

  // --- Noble ----------------------------------------------------------------
  {
    id: 'noble',
    ...knowRules({
      id: 'noble',
      count: 3,
      setupLabel: 'Mark 3 players for the Noble (exactly 1 evil)',
      prompt: 'Which 3 players (exactly 1 evil)?',
      filter: (ctx, s, picked) => {
        const evil = picked.filter((p) => regEvil(ctx, p)).length;
        if (regEvil(ctx, s) && evil >= 1) return 'Already have the evil player';
        if (!regEvil(ctx, s) && picked.length - evil >= 2) return 'Need the evil player';
        return null;
      },
      validate: (ctx, seats) => {
        const n = seats.filter((s) => regEvil(ctx, s)).length;
        return n === 1 ? null : `${n} of them are evil — must be exactly 1.`;
      },
    }),
  },

  // --- Pixie ----------------------------------------------------------------
  {
    id: 'pixie',
    firstNight: {
      choose: {
        characters: 1,
        characterPool: (ctx) =>
          isImpaired(ctx)
            ? ctx.h.scriptCharacters('townsfolk').filter((c) => c !== 'pixie')
            : [...new Set(ctx.h.inPlayCharacters().filter((c) => ctx.char(c)?.team === 'townsfolk' && c !== 'pixie'))],
        prompt: 'Which in-play Townsfolk does the Pixie learn?',
      },
      info: (ctx, c) => {
        const ch = c.characters[0];
        if (!ch) return null;
        return { headline: `Show the ${ctx.h.charName(ch)} token`, cards: [{ kind: 'characters', characters: [ch], text: 'Be mad that you are this character' }], caveats: infoCaveats(ctx) };
      },
      resolve: (ctx, c) => {
        const ch = c.characters[0];
        if (!ch) return [];
        const out: Effect[] = [{ type: 'memory', key: `pixie:${me(ctx).id}`, value: ch }, { type: 'removeReminder', source: 'pixie', label: 'Mad' }];
        for (const h of ctx.h.holders(ch)) out.push({ type: 'reminder', seatId: h.id, source: 'pixie', label: 'Mad' });
        return out;
      },
    },
    onDeath: (ctx, deadId) => {
      const s = me(ctx);
      const dead = ctx.h.seatById(deadId);
      if (!dead || dead.id === s.id || s.dead || !ctx.h.hasReminder(dead, 'pixie', 'Mad')) return [];
      if (isImpaired(ctx)) return [{ level: 'warn', text: `${s.name} (Pixie) is drunk or poisoned: they don't gain the ${ctx.h.charName(dead.character)} ability.` }];
      return [
        {
          level: 'rule',
          text: `If ${s.name} (Pixie) was mad about being the ${ctx.h.charName(dead.character)}, they now have its ability (don't tell them).`,
          effects: [
            { type: 'removeReminder', source: 'pixie', label: 'Mad' },
            { type: 'reminder', seatId: s.id, source: 'pixie', label: 'Has Ability' },
          ],
          action: 'Pixie gains ability',
        },
      ];
    },
    actsAs: (ctx) => {
      const s = ctx.seat;
      if (!s || s.dead || !ctx.h.hasReminder(s, 'pixie', 'Has Ability')) return [];
      const ch = ctx.h.mem<string>(`pixie:${s.id}`);
      return ch ? [ch] : [];
    },
    tips: ['If the Pixie is not publicly mad about their character, you may execute them.'],
  },

  // --- Poppy Grower ---------------------------------------------------------
  {
    id: 'poppygrower',
    worksWhenDead: true,
    firstNight: {
      info: (ctx) => {
        if (isImpaired(ctx)) return { headline: 'Drunk or poisoned: run Minion & Demon info as normal', caveats: infoCaveats(ctx) };
        const bluffs = ctx.game.bluffs.filter((b): b is string => !!b);
        return {
          headline: `Wake ${list(ctx.h.demons())} (Demon): show 3 bluffs only`,
          detail: 'Minions and Demon do not learn each other.',
          cards: [{ kind: 'bluffs', characters: bluffs }],
        };
      },
    },
    otherNight: {
      wake: (ctx) => {
        if (ctx.h.mem(`poppygrower:woke:${me(ctx).id}`)) return 'Evil already woke together';
        return diedTodayOrTonight(ctx, me(ctx)) ? true : 'Didn’t die today or tonight';
      },
      info: (ctx) => {
        const mags = ctx.game.seats.filter((s) => s.character === 'magician' && !s.dead && !drunkOrPoisoned(ctx, s));
        const d = [...ctx.h.demons(), ...mags];
        const m = [...ctx.h.minions(), ...mags];
        return {
          headline: `Minions: THIS IS THE DEMON → ${list(d)}. Demon: THESE ARE YOUR MINIONS → ${list(m)}`,
          detail: mags.length ? `Magician ${list(mags)}: appears as a Demon to the Minions and a Minion to the Demon — point in any order.` : undefined,
          cards: [
            { kind: 'thisIsTheDemon', players: d.map((s) => s.id) },
            { kind: 'theseAreYourMinions', players: m.map((s) => s.id) },
          ],
          caveats: [
            { level: isImpaired(ctx) ? 'warn' : 'info', text: 'If the Poppy Grower was drunk or poisoned when they died, skip this: evil learns nothing.' },
          ],
        };
      },
      resolve: (ctx) => [
        { type: 'memory', key: `poppygrower:woke:${me(ctx).id}`, value: ctx.n },
        { type: 'reminder', seatId: me(ctx).id, source: 'poppygrower', label: 'Evil Wakes' },
      ],
    },
    evilInfo: (ctx) => {
      const s = me(ctx);
      if (s.dead || isImpaired(ctx)) return [];
      return [{ level: 'rule', text: `Poppy Grower (${s.name}) is alive: skip this — Minions and Demon don't learn each other. The Demon still gets bluffs.` }];
    },
    // Info suppression: while the Poppy Grower has their ability, Minion & Demon info don't happen (bluffs come at the Poppy Grower's step).
    evilInfoWakes: (ctx) => (me(ctx).dead || isImpaired(ctx) ? undefined : `Poppy Grower (${me(ctx).name}) has their ability — skip; the Demon gets bluffs at the Poppy Grower step`),
    tips: ['If the Poppy Grower has their ability, the Spy and Widow do not see the Grimoire.'],
  },

  // --- Preacher -------------------------------------------------------------
  {
    id: 'preacher',
    firstNight: preacherNight(),
    otherNight: preacherNight(),
    check: (ctx) => {
      const s = me(ctx);
      const preached = ctx.h.withReminder('preacher', 'No Ability');
      if (!preached.length || (!s.dead && !drunkOrPoisoned(ctx, s))) return [];
      return [{ level: 'info', text: `The Preacher is ${s.dead ? 'dead' : 'drunk or poisoned'}: ${list(preached)} have their abilities back for now.` }];
    },
    tips: ['Preached Minions lose their ability only while the Preacher is alive and sober.'],
  },

  // --- Princess -------------------------------------------------------------
  {
    id: 'princess',
    otherNight: {
      wake: (ctx) => {
        if (ctx.n !== 2) return 'Only the night after their 1st day';
        const e = ctx.h.executedOn(1);
        if (!e || !nominatedOnDay(ctx, 1, me(ctx).id, e.id)) return 'Didn’t nominate & execute a player on day 1';
        return true;
      },
      info: (ctx) =>
        isImpaired(ctx)
          ? { headline: 'Drunk or poisoned tonight: the Demon kills as normal', caveats: infoCaveats(ctx) }
          : { headline: 'Mark the Demon Doesn’t Kill: no one dies to the Demon tonight', detail: 'Still wake the Demon as normal.' },
      resolve: (ctx) =>
        isImpaired(ctx)
          ? []
          : [
              ...ctx.h.demons().map((d) => ({ type: 'reminder', seatId: d.id, source: 'princess', label: "Doesn't Kill" }) as Effect),
              { type: 'memory', key: demonNoKillKey(ctx.n), value: 'princess' },
            ],
    },
    expires: { "Doesn't Kill": 'dawn' },
    tips: ['Only tonight’s state matters: drunk by day but sober tonight still stops the kill.'],
  },

  // --- Shugenja -------------------------------------------------------------
  {
    id: 'shugenja',
    firstNight: { info: (ctx) => shugenjaInfo(ctx) },
  },

  // --- Steward --------------------------------------------------------------
  {
    id: 'steward',
    ...knowRules({
      id: 'steward',
      count: 1,
      setupLabel: 'Mark 1 good player for the Steward',
      prompt: 'Which good player?',
      filter: (ctx, s) => (regEvil(ctx, s) ? 'Evil' : null),
      validate: (ctx, seats) => (seats.some((s) => regEvil(ctx, s)) ? 'That player is evil!' : null),
    }),
  },

  // --- Village Idiot --------------------------------------------------------
  {
    id: 'villageidiot',
    setup: [
      {
        id: 'villageidiot:drunk',
        label: 'Mark one Village Idiot Drunk',
        choose: choosePlayers(1, 'Which Village Idiot is drunk?', (_ctx, s) => (s.character === 'villageidiot' ? null : 'Not a Village Idiot')),
        suggest: (ctx) => {
          const s = ctx.h.pick(ctx.h.holders('villageidiot'));
          return s ? { targets: [s.id], characters: [] } : null;
        },
        done: (ctx) => ctx.h.holders('villageidiot').length < 2 || ctx.h.withReminder('villageidiot', 'Drunk').length > 0,
        resolve: (ctx, c) => moveReminder(ctx, c, 'Drunk'),
      },
    ],
    firstNight: villageIdiotNight(),
    otherNight: villageIdiotNight(),
    tips: ['With 2–3 Village Idiots, exactly one is drunk. The Drunk marker never moves.'],
  },
];

// ---------------------------------------------------------------------------
// Night builders & info

function balloonistNight(): NightAction {
  const lastKey = (ctx: RuleCtx) => `balloonist:type:${me(ctx).id}`;
  const lastType = (ctx: RuleCtx) => (ctx.isFirstNight ? undefined : ctx.h.mem<string>(lastKey(ctx)));
  return {
    choose: {
      players: 1,
      prompt: 'Which player do you show the Balloonist?',
      playerFilter: (ctx, s) => {
        const last = lastType(ctx);
        if (!last || isImpaired(ctx) || ctx.h.misregistration(s)) return null;
        return ctx.h.team(s) === last ? `Same type as last night (${typeName(last as Team)})` : null;
      },
    },
    info: (ctx, c) => {
      const t = target(ctx, c);
      const last = lastType(ctx);
      if (!t) {
        const groups = ['townsfolk', 'outsider', 'minion', 'demon']
          .filter((tp) => tp !== last)
          .map((tp) => `${typeName(tp as Team)}: ${list(ctx.game.seats.filter((s) => ctx.h.team(s) === tp))}`);
        return { headline: last ? `Point to a non-${typeName(last as Team)}` : 'Point to any player', detail: groups.join(' · '), caveats: infoCaveats(ctx) };
      }
      return {
        headline: `Point to ${t.name}`,
        detail: `${t.name} is ${/^[AEIOU]/i.test(typeName(ctx.h.team(t))) ? 'an' : 'a'} ${typeName(ctx.h.team(t))}${last ? ` (last night: ${typeName(last as Team)})` : ''}.`,
        caveats: infoCaveats(ctx),
      };
    },
    resolve: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      return [...moveReminder(ctx, c, 'Know'), { type: 'memory', key: lastKey(ctx), value: ctx.h.team(t) }];
    },
  };
}

const bountyShownKey = (ctx: RuleCtx) => `bountyhunter:shown:${me(ctx).id}`;
function bountyFilter(ctx: RuleCtx, s: Seat, _picked?: Seat[]): string | null {
  void _picked;
  if (ctx.seat && s.id === ctx.seat.id) return 'Not themself';
  if ((ctx.h.mem<string[]>(bountyShownKey(ctx)) ?? []).includes(s.id)) return 'Already learnt';
  if (isImpaired(ctx)) return null;
  return regEvil(ctx, s) || ctx.h.misregistration(s) ? null : 'Good';
}
function bountyInfo(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  const t = target(ctx, c) ?? ctx.h.withReminder('bountyhunter', 'Know')[0];
  if (!t) return null;
  return { headline: `Point to ${t.name}`, detail: `${t.name}: ${ctx.h.charName(t.character)} (${regEvil(ctx, t) ? 'evil' : 'good'})`, caveats: infoCaveats(ctx) };
}
function bountyResolve(ctx: RuleCtx, c: StepChoice): Effect[] {
  const t = target(ctx, c) ?? ctx.h.withReminder('bountyhunter', 'Know')[0];
  if (!t) return [];
  const shown = ctx.h.mem<string[]>(bountyShownKey(ctx)) ?? [];
  return [
    ...(c.targets.length ? moveReminder(ctx, c, 'Know') : []),
    { type: 'memory', key: bountyShownKey(ctx), value: [...new Set([...shown, t.id])] },
  ];
}

function nominatedOnDay(ctx: RuleCtx, day: number, nominator: string, nominee: string): boolean {
  return ctx.game.nominations.some((n) => n.day === day && n.nominator === nominator && n.nominee === nominee && !n.exile);
}
function nominatedToday(ctx: RuleCtx, nominator: string, nominee: string): boolean {
  return ctx.game.phase.kind === 'day' && nominatedOnDay(ctx, ctx.game.phase.n, nominator, nominee);
}

function alsaahirCorrect(ctx: RuleCtx, c: StepChoice): boolean {
  const demons = ctx.h.demons().map((s) => s.id);
  const minions = ctx.h.minions().map((s) => s.id);
  const guessD = c.targets.slice(0, demons.length);
  const guessM = c.targets.slice(demons.length);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  return demons.length > 0 && same(guessD, demons) && same(guessM, minions);
}

function cultLeaderNight(): NightAction {
  return {
    choose: choosePlayers(1, 'Which alive neighbour’s alignment does the Cult Leader take?', (ctx, s) => {
      const nb = ctx.h.aliveNeighbours(me(ctx));
      return nb?.some((x) => x.id === s.id) ? null : 'Not an alive neighbour';
    }),
    info: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return null;
      const now = me(ctx).alignment;
      const becomes = regEvil(ctx, t) ? 'evil' : 'good';
      if (isImpaired(ctx) || becomes === now) return { headline: `No change (stays ${now}) — don't wake them`, caveats: infoCaveats(ctx) };
      return { headline: `Wake them: YOU ARE ${becomes} (thumbs ${becomes === 'good' ? 'up' : 'down'})`, cards: [{ kind: becomes === 'good' ? 'youAreGood' : 'youAreEvil' }] };
    },
    resolve: (ctx, c) => {
      const t = target(ctx, c);
      if (!t || isImpaired(ctx)) return [];
      const becomes = regEvil(ctx, t) ? 'evil' : 'good';
      return becomes === me(ctx).alignment ? [] : [{ type: 'setAlignment', seatId: me(ctx).id, alignment: becomes }];
    },
    hints: (ctx, c) => {
      const t = target(ctx, c);
      const mis = t ? ctx.h.misregistration(t) : null;
      return mis ? [{ level: 'info', text: `${t!.name}: ${mis}` }] : [];
    },
  };
}

function cultResult(ctx: RuleCtx, c: StepChoice): { won: boolean; missing: Seat[] } {
  const joined = new Set(c.targets);
  const missing = ctx.game.seats.filter((s) => s.id !== me(ctx).id && s.alignment === 'good' && !joined.has(s.id));
  return { won: missing.length === 0, missing };
}

function generalInfo(ctx: RuleCtx): InfoResult {
  const alive = ctx.h.alive();
  const evil = alive.filter((s) => ctx.h.isEvil(s)).length;
  const good = alive.length - evil;
  const demonAlive = ctx.h.demons().some((s) => !s.dead);
  const suggest = !demonAlive ? 'good' : evil * 2 >= alive.length || alive.length <= 4 ? 'evil' : good - evil >= 4 ? 'good' : 'neither';
  return {
    headline: `Thumb signal — your read (suggested: ${suggest})`,
    detail: `Alive: ${good} good, ${evil} evil; Demon ${demonAlive ? 'alive' : 'dead'}. Up = good, down = evil, sideways = neither.`,
    cards: [
      { kind: 'custom', text: 'Good is winning (thumbs up)' },
      { kind: 'custom', text: 'Evil is winning (thumbs down)' },
      { kind: 'custom', text: 'Neither (thumb sideways)' },
    ],
    caveats: infoCaveats(ctx),
  };
}

function highPriestessNight(): NightAction {
  return {
    choose: { players: 1, minPlayers: 0, playerFilter: notSelf, prompt: 'Who should the High Priestess talk to most?' },
    info: (ctx, c) => {
      const t = target(ctx, c);
      return t
        ? { headline: `Point to ${t.name}`, caveats: infoCaveats(ctx) }
        : { headline: 'Point to the player they should talk to most', detail: 'Your sincere choice; it may change nightly.', caveats: infoCaveats(ctx) };
    },
  };
}

function nightwatchmanNight(): NightAction {
  return {
    wake: oncePerGame,
    choose: { players: 1, minPlayers: 0, playerFilter: notSelf, prompt: 'Who does the Nightwatchman choose? (empty = not tonight)' },
    info: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return null;
      const impaired = isImpaired(ctx);
      return {
        headline: `Wake ${t.name}: THIS PLAYER IS the Nightwatchman, point to ${impaired ? 'a DIFFERENT player' : me(ctx).name}`,
        cards: [{ kind: 'thisPlayerIs', characters: ['nightwatchman'], players: impaired ? [] : [me(ctx).id] }],
        caveats: impaired ? [{ level: 'warn', text: 'Drunk or poisoned: still wake the target, but point to someone else.' }] : [],
      };
    },
    resolve: (ctx, c) => (c.targets.length ? spend(ctx) : []),
  };
}

function preacherNight(): NightAction {
  return {
    choose: choosePlayers(1, 'Who does the Preacher choose?'),
    info: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return null;
      if (ctx.h.team(t) !== 'minion' || isImpaired(ctx)) return { headline: 'Not a Minion (or Preacher impaired) — wake no one', caveats: infoCaveats(ctx) };
      if (ctx.h.hasReminder(t, 'preacher', 'No Ability')) return { headline: `${t.name} was already preached to — nothing new` };
      if (t.character === 'marionette') return { headline: `${t.name} (Marionette) loses their ability — do NOT wake them` };
      return {
        headline: `Wake ${t.name}: THIS CHARACTER SELECTED YOU + Preacher`,
        cards: [{ kind: 'thisCharacterSelectedYou', characters: ['preacher'], players: [t.id] }],
      };
    },
    resolve: (ctx, c) => {
      const t = target(ctx, c);
      if (!t || isImpaired(ctx) || ctx.h.team(t) !== 'minion' || ctx.h.hasReminder(t, 'preacher', 'No Ability')) return [];
      return [{ type: 'reminder', seatId: t.id, source: 'preacher', label: 'No Ability' }];
    },
    hints: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      const out: Hint[] = [];
      if (isImpaired(ctx)) out.push({ level: 'warn', text: 'The Preacher is drunk or poisoned: the Minion keeps their ability and is not woken.' });
      if (t.character === 'recluse') out.push({ level: 'info', text: `${t.name}: the Recluse may register as a Minion.` });
      if (t.character === 'legion') out.push({ level: 'rule', source: 'legion', text: 'Legion jinx: Legion keeps their ability, but the Preacher might learn they are Legion.' });
      if (t.character === 'vizier') out.push({ level: 'rule', source: 'vizier', text: 'Vizier jinx: the Vizier learns this and cannot die during the day.' });
      return out;
    },
  };
}

function shugenjaInfo(ctx: RuleCtx): InfoResult | null {
  const all = ctx.game.seats;
  const i = all.findIndex((s) => s.id === me(ctx).id);
  if (i < 0) return null;
  const dist = (dir: 1 | -1): { k: number; seat: Seat } | null => {
    for (let k = 1; k < all.length; k++) {
      const s = all[(i + dir * k + all.length * k) % all.length];
      if (regEvil(ctx, s)) return { k, seat: s };
    }
    return null;
  };
  const cw = dist(1);
  const acw = dist(-1);
  if (!cw || !acw) return { headline: 'No evil players — point either way', caveats: infoCaveats(ctx) };
  const card = (t: string): Card => ({ kind: 'custom', text: t });
  if (cw.k === acw.k)
    return {
      headline: 'Equidistant — point either way',
      detail: `${cw.seat.name} (clockwise) and ${acw.seat.name} (anticlockwise) are both ${cw.k} step${cw.k === 1 ? '' : 's'} away.`,
      cards: [card('Clockwise'), card('Anticlockwise')],
      caveats: infoCaveats(ctx),
    };
  const clockwise = cw.k < acw.k;
  const near = clockwise ? cw : acw;
  return {
    headline: `Point ${clockwise ? 'clockwise' : 'anticlockwise'}`,
    detail: `Closest evil: ${near.seat.name}, ${near.k} step${near.k === 1 ? '' : 's'} ${clockwise ? 'clockwise' : 'anticlockwise'} (other way: ${(clockwise ? acw : cw).k}). Dead players count.`,
    cards: [card(clockwise ? 'Clockwise' : 'Anticlockwise')],
    caveats: infoCaveats(ctx),
  };
}

function villageIdiotNight(): NightAction {
  return {
    choose: choosePlayers(1, 'Whose alignment does the Village Idiot learn?'),
    info: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return null;
      const evil = regEvil(ctx, t);
      const r = yesNoInfo(!evil, `${t.name} is ${evil ? 'evil' : 'good'}.`, infoCaveats(ctx));
      return { ...r, headline: evil ? 'Thumbs down — evil' : 'Thumbs up — good', cards: [{ kind: 'custom', text: evil ? 'Evil (thumbs down)' : 'Good (thumbs up)' }] };
    },
  };
}

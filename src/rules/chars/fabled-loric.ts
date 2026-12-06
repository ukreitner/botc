// Fabled & Loric. These are not seated: they live in `game.fabled` and their
// rules run with `ctx.seat = null`. Most are storyteller reminders, so the
// value here is in well-timed hints, one-tap reminders and a few day actions
// rather than automation.
import type { Card, DeathCause, Seat, StepChoice } from '../../engine/types';
import { OFFICIAL, jinxesAmong } from '../../engine/data';
import { voteCount } from '../../engine/game';
import type { AbilityRules, DayAction, Effect, Hint, RuleCtx } from '../types';
import { aliveOnly, choosePlayers, demonNoKillKey, protections } from '../common';

// ---------------------------------------------------------------------------
// Local helpers

/** Move all of a Fabled's `label` reminders onto the chosen players. */
const placeOn = (source: string, label: string, targets: string[]): Effect[] => [
  { type: 'removeReminder', source, label },
  ...targets.map((seatId) => ({ type: 'reminder', seatId, source, label }) as Effect),
];
const isEvilTeam = (ctx: RuleCtx, s: Seat) => {
  const t = ctx.h.team(s);
  return t === 'minion' || t === 'demon';
};
/** Non-traveller players (drives the 7+ Minion/Demon info rule and bag sizes). */
const townsfolkSeats = (ctx: RuleCtx) => ctx.game.seats.filter((s) => !s.isTraveller);
const aliveTown = (ctx: RuleCtx) => townsfolkSeats(ctx).filter((s) => !s.dead);
const names = (seats: Seat[]) => (seats.length ? seats.map((s) => s.name).join(', ') : 'nobody');
const andNames = (seats: Seat[]) =>
  seats.length <= 1 ? names(seats) : `${seats.slice(0, -1).map((s) => s.name).join(', ')} & ${seats.at(-1)!.name}`;
const isDay = (ctx: RuleCtx) => ctx.game.phase.kind === 'day';
const inGame = (ctx: RuleCtx) => ctx.game.phase.kind === 'night' || ctx.game.phase.kind === 'day';
const used = (ctx: RuleCtx, key: string) => !!ctx.h.mem(key);
const seatsOf = (ctx: RuleCtx, c: StepChoice) => c.targets.map((id) => ctx.h.seatById(id)).filter((s): s is Seat => !!s);

/** Minions + Demon in the base bag for this many players (before setup modifiers). */
function baseEvil(players: number): number {
  const p = Math.max(5, Math.min(15, players));
  return p <= 9 ? 2 : p <= 12 ? 3 : 4;
}

/** Day action: put a reminder of this Fabled on one player ("Something Bad", "Hat", ...). */
function markPlayer(id: string, label: string, actionLabel: string, prompt: string, extra: Partial<DayAction> = {}): DayAction {
  return {
    id: `${id}:${label.toLowerCase().replace(/[^a-z]+/g, '-')}`,
    label: actionLabel,
    choose: choosePlayers(1, prompt),
    resolve: (_ctx, c) => c.targets.map((seatId) => ({ type: 'reminder', seatId, source: id, label }) as Effect),
    ...extra,
  };
}

/** Hints offering the usual "something bad" punishments for a player, one tap each. */
function somethingBadOptions(source: string, s: Seat, voteLabel: string): Hint[] {
  return [
    {
      level: 'info',
      text: `Something bad for ${s.name}: e.g. they lose their ability or their vote, or they die.`,
      effects: [{ type: 'reminder', seatId: s.id, source, label: 'No Ability' }],
      action: `${s.name}: No Ability`,
    },
    {
      level: 'info',
      text: `Or take ${s.name}'s vote away.`,
      effects: [
        { type: 'reminder', seatId: s.id, source, label: voteLabel },
        ...(s.dead ? [{ type: 'ghostVote', seatId: s.id, has: false } as Effect] : []),
      ],
      action: `${s.name}: ${voteLabel}`,
    },
  ];
}

// ---------------------------------------------------------------------------
// Angel

function angelResponsible(ctx: RuleCtx, deadId: string, cause: DeathCause): Seat[] {
  if (cause === 'demon') return ctx.h.demons().filter((d) => d.id !== deadId);
  if (cause === 'execution') {
    const ex = [...ctx.game.executions].reverse().find((e) => e.seatId === deadId);
    const nom = ex?.nominationId
      ? ctx.game.nominations.find((n) => n.id === ex.nominationId)
      : [...ctx.game.nominations].reverse().find((n) => n.nominee === deadId && !n.exile);
    const nominator = nom?.nominator ? ctx.h.seatById(nom.nominator) : undefined;
    return nominator && nominator.id !== deadId ? [nominator] : [];
  }
  const rec = [...ctx.game.deaths].reverse().find((d) => d.seatId === deadId);
  return rec?.by ? ctx.h.holders(rec.by).filter((s) => s.id !== deadId) : [];
}

const angel: AbilityRules = {
  id: 'angel',
  setup: [
    {
      id: 'angel:protected',
      label: 'Choose the new players the Angel protects',
      choose: choosePlayers(2, 'Which new players does the Angel protect?', undefined, 1),
      resolve: (_ctx, c) => placeOn('angel', 'Protected', c.targets),
      done: (ctx) => ctx.h.withReminder('angel', 'Protected').length > 0,
    },
  ],
  firstNight: {
    choose: { ...choosePlayers(2, 'Which new players does the Angel protect?', undefined, 0) },
    info: (ctx, c) => {
      const prot = c.targets.length ? seatsOf(ctx, c) : ctx.h.withReminder('angel', 'Protected');
      return {
        headline: prot.length ? `Announce: the Angel protects ${andNames(prot)}` : 'Announce that the Angel is in play',
        detail: 'Whoever is most responsible for the death of a protected player may suffer something bad.',
      };
    },
    resolve: (_ctx, c) => (c.targets.length ? placeOn('angel', 'Protected', c.targets) : []),
  },
  onDeath: (ctx, deadId, cause) => {
    const dead = ctx.h.seatById(deadId);
    if (!dead || !ctx.h.hasReminder(dead, 'angel', 'Protected')) return [];
    const resp = angelResponsible(ctx, deadId, cause);
    const hint: Hint = {
      level: 'rule',
      text: `Angel: ${dead.name} was protected. Something bad might happen to whoever is most responsible${resp.length ? ` (likely ${names(resp)})` : ''}.`,
    };
    if (resp.length) {
      hint.effects = resp.map((s) => ({ type: 'reminder', seatId: s.id, source: 'angel', label: 'Something Bad' }) as Effect);
      hint.action = `Mark ${names(resp)}: Something Bad`;
    }
    return [hint];
  },
  day: [
    {
      ...markPlayer('angel', 'Something Bad', 'Angel: something bad', 'Who is most responsible?'),
      hints: (ctx, c) => {
        const s = seatsOf(ctx, c)[0];
        return s ? somethingBadOptions('angel', s, "Can't Vote") : [];
      },
    },
  ],
  tips: [
    'Announce publicly which players the Angel protects — it is meant to deter bullying of new players.',
    '"Something bad" is your call: a lost ability, a lost vote, or a death. Make it visible so it deters.',
  ],
};

// ---------------------------------------------------------------------------
// Buddhist

const buddhist: AbilityRules = {
  id: 'buddhist',
  firstNight: {
    choose: choosePlayers(3, 'Which veteran players must stay silent?', undefined, 0),
    info: (ctx, c) => {
      const vets = c.targets.length ? seatsOf(ctx, c) : ctx.h.withReminder('buddhist', 'Silent');
      return {
        headline: vets.length ? `Announce: ${andNames(vets)} may not talk for the first 2 minutes of each day` : 'Announce which veterans the Buddhist silences',
      };
    },
    resolve: (_ctx, c) => (c.targets.length ? placeOn('buddhist', 'Silent', c.targets) : []),
  },
  atDawn: (ctx) => {
    const vets = ctx.h.withReminder('buddhist', 'Silent');
    return [{ level: 'info', text: `Buddhist: start a 2-minute timer — ${vets.length ? `${andNames(vets)} may not talk` : 'veterans may not talk'} until it ends.` }];
  },
  tips: ['Call the start and end of the 2 minutes out loud each day.'],
};

// ---------------------------------------------------------------------------
// Deus ex Fiasco

const deusexfiasco: AbilityRules = {
  id: 'deusexfiasco',
  day: [
    {
      id: 'deusexfiasco:whoopsie',
      label: 'Deus ex Fiasco: admit a mistake',
      choose: choosePlayers(1, 'Which player did the mistake affect?', undefined, 0),
      resolve: (ctx, c) => [
        { type: 'memory', key: 'deusexfiasco:done', value: ctx.n },
        { type: 'log', text: 'Deus ex Fiasco: the Storyteller admitted a mistake', seats: c.targets },
        ...c.targets.map((seatId) => ({ type: 'reminder', seatId, source: 'deusexfiasco', label: 'Whoopsie' }) as Effect),
      ],
    },
  ],
  check: (ctx) => {
    if (!inGame(ctx) || used(ctx, 'deusexfiasco:done') || ctx.h.withReminder('deusexfiasco', 'Whoopsie').length) return [];
    if (aliveTown(ctx).length > 5) return [];
    return [{ level: 'warn', text: "Deus ex Fiasco: you haven't made (and admitted) your mistake yet — the game is nearly over." }];
  },
  tips: [
    'The mistake should be real but recoverable: correct it and admit it publicly ("Whoopsie!").',
    'Good players will suspect any info could be the mistake — that is the point.',
  ],
};

// ---------------------------------------------------------------------------
// Djinn

const djinn: AbilityRules = {
  id: 'djinn',
  check: (ctx) => {
    if (ctx.game.phase.kind !== 'setup') return [];
    const js = jinxesAmong(ctx.game.script.characters, ctx.game.script);
    if (!js.length) return [{ level: 'warn', text: 'Djinn: this script has no jinxes — announce your special rule, or remove the Djinn.' }];
    return [
      {
        level: 'info',
        text: `Djinn: read out every jinx on the script before the game (${js.map((j) => `${ctx.h.charName(j.a)} & ${ctx.h.charName(j.b)}`).join('; ')}).`,
      },
    ];
  },
  tips: [
    'Read ALL the script\'s jinxes, whether or not those characters are in play — reading only the relevant ones leaks info.',
    'If a jinx changes a night procedure, run the jinxed version.',
  ],
};

// ---------------------------------------------------------------------------
// Doomsayer

const doomsayer: AbilityRules = {
  id: 'doomsayer',
  day: [
    {
      id: 'doomsayer:call',
      label: 'Doomsayer',
      available: (ctx) => (ctx.h.aliveCount() >= 4 ? true : 'Fewer than 4 players alive'),
      choose: {
        players: 2,
        minPlayers: 2,
        prompt: 'Who calls the Doomsayer — then which player of their alignment dies? (Storyteller chooses)',
        playerFilter: (ctx, s, picked) => {
          if (picked.length === 0) {
            if (s.dead) return 'Dead';
            if (used(ctx, `doomsayer:used:${s.id}`) || ctx.h.hasReminder(s, 'doomsayer', 'Used')) return 'Already used';
            return null;
          }
          if (s.dead) return 'Dead';
          return s.alignment === picked[0].alignment ? null : `Not ${picked[0].alignment} like ${picked[0].name}`;
        },
      },
      resolve: (ctx, c) => {
        const [caller, victim] = seatsOf(ctx, c);
        if (!caller) return [];
        const out: Effect[] = [
          { type: 'memory', key: `doomsayer:used:${caller.id}`, value: ctx.n },
          { type: 'reminder', seatId: caller.id, source: 'doomsayer', label: 'Used' },
        ];
        if (victim && !victim.dead && protections(ctx, victim, 'day', 'doomsayer').length === 0)
          out.push({ type: 'kill', seatId: victim.id, cause: 'day', by: 'doomsayer' });
        return out;
      },
      hints: (ctx, c) => {
        const [caller, victim] = seatsOf(ctx, c);
        if (!caller || !victim) return [];
        const prot = protections(ctx, victim, 'day', 'doomsayer');
        if (!prot.length) return [{ level: 'info', text: `${victim.name} (${victim.alignment}) dies immediately. Announce it and move on.` }];
        return [
          ...prot,
          {
            level: 'info',
            text: `If ${victim.name} should die anyway, add the death.`,
            effects: [{ type: 'kill', seatId: victim.id, cause: 'day', by: 'doomsayer' }],
            action: `${victim.name} dies`,
          },
        ];
      },
    },
  ],
  tips: [
    'The player only calls it; YOU choose which player of their alignment dies — it may be the caller.',
    'Each living player may call it once per game, only while 4 or more players live.',
  ],
};

// ---------------------------------------------------------------------------
// Duchess

const DUCHESS_LABELS = ['Visitor', 'False Info'];
const duchessVisitors = (ctx: RuleCtx) => ctx.game.seats.filter((s) => DUCHESS_LABELS.some((l) => ctx.h.hasReminder(s, 'duchess', l)));

const duchess: AbilityRules = {
  id: 'duchess',
  day: [
    {
      id: 'duchess:visitors',
      label: 'Duchess visitors',
      available: (ctx) => (isDay(ctx) ? true : 'Only during the day'),
      choose: {
        players: 3,
        minPlayers: 3,
        prompt: 'Which 3 players visit the Duchess? Pick the one who gets False Info LAST.',
      },
      resolve: (_ctx, c) => {
        const out: Effect[] = [
          { type: 'removeReminder', source: 'duchess', label: 'Visitor' },
          { type: 'removeReminder', source: 'duchess', label: 'False Info' },
        ];
        c.targets.forEach((seatId, i) => out.push({ type: 'reminder', seatId, source: 'duchess', label: i === c.targets.length - 1 ? 'False Info' : 'Visitor' }));
        return out;
      },
      hints: () => [{ level: 'info', text: 'Only exactly 3 visitors count. With more or fewer volunteers, nothing happens tonight.' }],
    },
  ],
  otherNight: {
    wake: (ctx) => (duchessVisitors(ctx).length === 3 ? true : 'No (or not exactly 3) Duchess visitors today'),
    info: (ctx) => {
      const vis = duchessVisitors(ctx);
      if (!vis.length) return null;
      const evil = vis.filter((s) => ctx.h.isEvil(s)).length;
      const liar = vis.find((s) => ctx.h.hasReminder(s, 'duchess', 'False Info'));
      const truthful = vis.filter((s) => s !== liar);
      const caveats: Hint[] = vis
        .map((s) => ctx.h.misregistration(s))
        .filter((m): m is string => !!m)
        .map((text) => ({ level: 'info', source: 'duchess', text }));
      if (vis.length !== 3) caveats.push({ level: 'warn', text: `${vis.length} players are marked — the Duchess only works with exactly 3 visitors.` });
      return {
        headline: `${andNames(truthful)}: show ${evil} finger${evil === 1 ? '' : 's'}${liar ? `. ${liar.name} (False Info): any number but ${evil}` : ''}`,
        detail: `Evil visitors: ${names(vis.filter((s) => ctx.h.isEvil(s)))}. Wake each visitor one at a time and show the Duchess token first.`,
        cards: [
          { kind: 'thisCharacterSelectedYou', characters: ['duchess'] },
          { kind: 'number', number: evil },
        ],
        caveats,
      };
    },
  },
  expires: { Visitor: 'dawn', 'False Info': 'dawn' },
  tips: ['The False Info visitor must get a number OTHER than the true count (any of 0–3).'],
};

// ---------------------------------------------------------------------------
// Ferryman (official Fabled)

const ferryman: AbilityRules = {
  id: 'ferryman',
  check: (ctx) => {
    if (!isDay(ctx) || aliveTown(ctx).length > 3) return [];
    const spent = ctx.game.seats.filter((s) => s.dead && !s.ghostVote);
    if (!spent.length) return [];
    return [
      {
        level: 'rule',
        text: `Ferryman: if this is the final day, every dead player gets their vote token back (${names(spent)}).`,
        effects: spent.map((s) => ({ type: 'ghostVote', seatId: s.id, has: true }) as Effect),
        action: 'Return all vote tokens',
      },
    ];
  },
  tips: ['Declare the final day explicitly before nominations open, and hand back every dead vote token.'],
};

// ---------------------------------------------------------------------------
// Fibbin

const fibbin: AbilityRules = {
  id: 'fibbin',
  day: [
    {
      id: 'fibbin:used',
      label: 'Fibbin: used',
      available: (ctx) => (used(ctx, 'fibbin:used') ? 'Already used' : true),
      choose: choosePlayers(1, 'Which good player got incorrect information?', (ctx, s) => (ctx.h.isGood(s) ? null : 'Evil'), 0),
      resolve: (ctx, c) => [
        { type: 'memory', key: 'fibbin:used', value: ctx.n },
        { type: 'log', text: 'Fibbin used: a good player got incorrect information', seats: c.targets },
      ],
    },
  ],
  tips: [
    'Once per game you may give ONE good player false info from any ability — even if sober and healthy.',
    'Tap "Fibbin: used" when you do it, so you remember it is spent.',
  ],
};

// ---------------------------------------------------------------------------
// Fiddler

const fiddler: AbilityRules = {
  id: 'fiddler',
  day: [
    {
      id: 'fiddler:duel',
      label: 'Fiddler',
      available: (ctx) => (used(ctx, 'fiddler:used') ? 'Already used' : isDay(ctx) ? true : 'Only during the day'),
      choose: {
        players: 2,
        minPlayers: 2,
        prompt: 'Which Demon calls the Fiddler — and which opposing player do they choose?',
        playerFilter: (ctx, s, picked) => {
          if (picked.length === 0) return s.dead ? 'Dead' : ctx.h.team(s) === 'demon' ? null : 'Not the Demon';
          return s.alignment !== picked[0].alignment ? null : 'Same alignment as the Demon';
        },
      },
      resolve: (ctx, c) => [
        { type: 'memory', key: 'fiddler:used', value: ctx.n },
        { type: 'log', text: 'Fiddler: duel announced', seats: c.targets },
      ],
      hints: (ctx, c) => {
        const [demon, rival] = seatsOf(ctx, c);
        if (!demon || !rival) return [];
        return [
          { level: 'info', text: `Announce the Fiddler: ${demon.name} vs ${rival.name}. Everyone (alive and dead) chooses who wins; that player's team wins.` },
          { level: 'win', text: `If ${demon.name} wins the vote — evil wins.`, effects: [{ type: 'win', winner: demon.alignment, reason: `Fiddler: ${demon.name} won the vote` }], action: `${demon.alignment === 'evil' ? 'Evil' : 'Good'} wins` },
          { level: 'win', text: `If ${rival.name} wins the vote — good wins.`, effects: [{ type: 'win', winner: rival.alignment, reason: `Fiddler: ${rival.name} won the vote` }], action: `${rival.alignment === 'evil' ? 'Evil' : 'Good'} wins` },
        ];
      },
    },
  ],
  tips: ['The Demon chooses secretly; you announce the pair. Give both players time to make their case, then everyone votes at once.'],
};

// ---------------------------------------------------------------------------
// Hell's Librarian

const hellslibrarian: AbilityRules = {
  id: 'hellslibrarian',
  day: [
    {
      ...markPlayer('hellslibrarian', 'Something Bad', "Hell's Librarian: something bad", 'Who talked during silence?'),
      hints: (ctx, c) => {
        const s = seatsOf(ctx, c)[0];
        return s ? somethingBadOptions('hellslibrarian', s, 'No Vote') : [];
      },
    },
  ],
  tips: ['Say at the start that the Hell\'s Librarian is in play, and follow through the first time someone breaks silence.'],
};

// ---------------------------------------------------------------------------
// Revolutionary

const revolutionary: AbilityRules = {
  id: 'revolutionary',
  setup: [
    {
      id: 'revolutionary:pair',
      label: 'Choose 2 neighbouring players of the same alignment',
      choose: {
        players: 2,
        minPlayers: 2,
        prompt: 'Which 2 neighbours are known to be the same alignment?',
        playerFilter: (ctx, s, picked) => {
          if (!picked.length) return null;
          const p = picked[0];
          const nb = ctx.h.neighbours(p);
          if (!nb || !nb.some((x) => x.id === s.id)) return `Not ${p.name}'s neighbour`;
          return s.alignment === p.alignment ? null : `Not ${p.alignment} like ${p.name}`;
        },
      },
      suggest: (ctx) => {
        const pairs: [Seat, Seat][] = [];
        for (const s of townsfolkSeats(ctx)) {
          const right = ctx.h.neighbours(s)?.[1];
          if (right && right.alignment === s.alignment && !right.isTraveller) pairs.push([s, right]);
        }
        const p = ctx.h.pick(pairs);
        return p ? { targets: [p[0].id, p[1].id], characters: [] } : null;
      },
      resolve: (_ctx, c) => [
        { type: 'removeReminder', source: 'revolutionary', label: 'Aligned' },
        ...c.targets.map((seatId) => ({ type: 'reminder', seatId, source: 'revolutionary', label: 'Aligned' }) as Effect),
      ],
      done: (ctx) => ctx.h.withReminder('revolutionary', 'Aligned').length >= 2,
    },
  ],
  day: [
    {
      id: 'revolutionary:false',
      label: 'Revolutionary: register falsely',
      available: (ctx) => (used(ctx, 'revolutionary:used') ? 'Already used' : true),
      choose: choosePlayers(1, 'Which Aligned player registers falsely?', (ctx, s) => (ctx.h.hasReminder(s, 'revolutionary', 'Aligned') ? null : 'Not Aligned')),
      resolve: (ctx, c) => [
        { type: 'memory', key: 'revolutionary:used', value: ctx.n },
        ...c.targets.map((seatId) => ({ type: 'reminder', seatId, source: 'revolutionary', label: 'Register Falsely?' }) as Effect),
      ],
      hints: (ctx, c) => {
        const s = seatsOf(ctx, c)[0];
        return s
          ? [{ level: 'info', text: `${s.name} may now register as ${s.alignment === 'good' ? 'evil' : 'good'} (and as a ${s.alignment === 'good' ? 'Minion or Demon' : 'Townsfolk or Outsider'}) for any ability — you decide when it matters.` }]
          : [];
      },
    },
  ],
  tips: [
    'Announce the pair publicly at the start. Only alignment is guaranteed — not team or character.',
    'Once per game one of them may register falsely (alignment, and their character type with it) — use it to protect evil from instant solves.',
  ],
};

// ---------------------------------------------------------------------------
// Sentinel

const sentinel: AbilityRules = {
  id: 'sentinel',
  check: (ctx) =>
    ctx.game.phase.kind === 'setup'
      ? [{ level: 'info', text: 'Sentinel: you may deal 1 extra or 1 fewer Outsider (swap with a Townsfolk). A ±1 Outsider difference in the bag check is legal.' }]
      : [],
  tips: ['Decide before you fill the bag and never reveal whether you used it.'],
};

// ---------------------------------------------------------------------------
// Spirit of Ivory

function ivoryState(ctx: RuleCtx): { extra: number; converts: Seat[] } {
  const town = townsfolkSeats(ctx);
  const baseline = (ctx.h.mem<number>('spiritofivory:baseline') ?? baseEvil(town.length));
  const evil = town.filter((s) => ctx.h.isEvil(s));
  return { extra: evil.length - baseline, converts: evil.filter((s) => !isEvilTeam(ctx, s)) };
}

const spiritofivory: AbilityRules = {
  id: 'spiritofivory',
  check: (ctx) => {
    if (!inGame(ctx)) return [];
    if (ctx.game.phase.kind === 'night' && ctx.n === 1 && ctx.h.mem<number>('spiritofivory:baseline') === undefined) {
      const start = townsfolkSeats(ctx).filter((s) => ctx.h.isEvil(s)).length;
      return [
        {
          level: 'info',
          text: `Spirit of Ivory: record the starting evil count (${start}) — only 1 more evil player may ever be added.`,
          effects: [{ type: 'memory', key: 'spiritofivory:baseline', value: start }],
          action: `Record ${start} starting evil`,
        },
      ];
    }
    const { extra, converts } = ivoryState(ctx);
    if (extra > 1)
      return [
        {
          level: 'rule',
          text: `Spirit of Ivory: ${extra} extra evil players${converts.length ? ` (${names(converts)})` : ''} — at most 1 is allowed. Undo the latest conversion.`,
        },
      ];
    if (extra === 1 && !ctx.game.seats.some((s) => ctx.h.hasReminder(s, 'spiritofivory', 'No More Evil'))) {
      const who = converts.at(-1);
      return [
        {
          level: 'warn',
          text: `Spirit of Ivory: there is now 1 extra evil player${who ? ` (${who.name})` : ''} — no one else can become evil.`,
          effects: who ? [{ type: 'reminder', seatId: who.id, source: 'spiritofivory', label: 'No More Evil' }] : undefined,
          action: who ? `Mark ${who.name}: No More Evil` : undefined,
        },
      ];
    }
    return [];
  },
  tips: [
    'Counts evil players beyond the starting Minions + Demon (Goon, Mezepheles, Fang Gu jump, Pit-Hag...). The second extra conversion simply fails.',
    'If your setup already has extra evil (Lil\' Monsta, Bounty Hunter, Legion...), set memory "spiritofivory:baseline" to the starting evil count.',
  ],
};

// ---------------------------------------------------------------------------
// Toymaker

const TOY = 'Final Night: No Attack';
const toymakerFinalNight = (ctx: RuleCtx) => aliveTown(ctx).length <= 3;

const toymaker: AbilityRules = {
  id: 'toymaker',
  firstNight: {
    info: (ctx) => {
      const demons = ctx.h.demons();
      const small = townsfolkSeats(ctx).length < 7;
      return {
        headline: `Mark ${demons.length ? andNames(demons) : 'the Demon'}: ${TOY}`,
        detail: small ? 'Minion info & Demon info happen tonight even with fewer than 7 players (Toymaker).' : 'The Demon may choose not to attack, and must do so at least once.',
      };
    },
    resolve: (ctx) => ctx.h.demons().filter((d) => !ctx.h.hasReminder(d, 'toymaker', TOY)).map((d) => ({ type: 'reminder', seatId: d.id, source: 'toymaker', label: TOY }) as Effect),
  },
  otherNight: {
    wake: (ctx) => {
      const marked = ctx.h.withReminder('toymaker', TOY).filter((s) => !s.dead);
      if (!marked.length) return 'The Demon may choose not to attack';
      return toymakerFinalNight(ctx) ? true : 'Not a final night — the Demon may still choose not to attack';
    },
    info: (ctx) => {
      const marked = ctx.h.withReminder('toymaker', TOY).filter((s) => !s.dead);
      if (!marked.length) return null;
      return {
        headline: `Do NOT wake ${andNames(marked)} tonight — no Demon attack`,
        detail: `A Demon attack could end the game and the Demon still owes its no-attack night.`,
      };
    },
    resolve: (ctx) => {
      const marked = ctx.h.withReminder('toymaker', TOY).filter((s) => !s.dead);
      // Owed no-attack night on a final night: the Demon doesn't wake, so no
      // Demon kill tonight (proposeDeath respects demon:noKill).
      return marked.length && toymakerFinalNight(ctx)
        ? [{ type: 'removeReminder', source: 'toymaker', label: TOY }, { type: 'memory', key: demonNoKillKey(ctx.n), value: 'toymaker' }]
        : [];
    },
  },
  evilInfoWakes: () => true,
  evilInfo: (ctx) =>
    townsfolkSeats(ctx).length < 7 ? [{ level: 'rule', text: 'Toymaker: give Minion & Demon info anyway, even with fewer than 7 players.' }] : [],
  atDawn: (ctx) => {
    if (ctx.n < 2) return [];
    const out: Hint[] = [];
    for (const d of ctx.h.withReminder('toymaker', TOY)) {
      const ch = ctx.h.mem<StepChoice>(`choice:${d.character}:night${ctx.n}`);
      if (ch && ch.targets.length === 0)
        out.push({
          level: 'info',
          text: `Toymaker: ${d.name} chose not to attack — their no-attack night is done.`,
          effects: [{ type: 'removeReminder', seatId: d.id, source: 'toymaker', label: TOY }],
          action: `Remove ${TOY}`,
        });
    }
    return out;
  },
  tips: [
    'The Demon may choose not to attack any night, and must do so at least once per game.',
    `"${TOY}" means the no-attack night is still OWED. If it is still there on a night a kill could end the game, the Demon does not wake.`,
  ],
};

// ---------------------------------------------------------------------------
// Loric

const bigwig: AbilityRules = {
  id: 'bigwig',
  onNominate: (ctx, _nominator, nomineeId) => {
    const nom = ctx.h.seatById(nomineeId);
    if (!nom) return [];
    return [{ level: 'rule', text: `Big Wig: ${nom.name} chooses a player. Until voting only that player may speak — they must be mad ${nom.name} is good, or might die.` }];
  },
  tips: ['If the chosen speaker is not mad that the nominee is good, you may execute them for it (they might die).'],
};

const bootlegger: AbilityRules = {
  id: 'bootlegger',
  check: (ctx) => {
    if (ctx.game.phase.kind !== 'setup') return [];
    const hb = ctx.game.script.homebrew.map((c) => c.name);
    return [{ level: 'info', text: `Bootlegger: announce this game's homebrew rules before the game${hb.length ? ` (homebrew: ${hb.join(', ')})` : ''}.` }];
  },
  tips: ['Write the house rules down so you can quote them verbatim. Use the "?" reminders for anything that needs tracking.'],
};

const gardener: AbilityRules = {
  id: 'gardener',
  check: (ctx) =>
    ctx.game.phase.kind === 'setup' ? [{ level: 'info', text: 'Gardener: assign every character yourself instead of drawing a random bag.' }] : [],
  tips: ['You still follow the normal team counts and setup modifiers unless you announce otherwise.'],
};

const godofug: AbilityRules = {
  id: 'godofug',
  day: [
    {
      id: 'godofug:hat',
      label: 'Pass the Ug hat',
      choose: choosePlayers(1, 'Who wears the Ug hat now?', aliveOnly),
      resolve: (_ctx, c) => [
        { type: 'removeReminder', source: 'godofug', label: 'Hat' },
        ...c.targets.map((seatId) => ({ type: 'reminder', seatId, source: 'godofug', label: 'Hat' }) as Effect),
      ],
    },
  ],
  onVoteClosed: (ctx, n) => {
    const hat = ctx.h.withReminder('godofug', 'Hat').filter((s) => n.votes.includes(s.id));
    if (!hat.length || voteCount(n) > n.votes.length) return [];
    return [
      {
        level: 'rule',
        text: `God of Ug: ${names(hat)} voted while wearing the Ug hat — their vote counts twice.`,
        effects: [{ type: 'setVoteCount', nominationId: n.id, count: n.votes.length + hat.length }],
        action: `Tally ${n.votes.length + hat.length}`,
      },
    ];
  },
  onNominate: (ctx) => {
    const hat = ctx.h.withReminder('godofug', 'Hat');
    return hat.length ? [{ level: 'info', text: `God of Ug: ${names(hat)} wears the Ug hat — their vote counts twice.` }] : [];
  },
  tips: ['The hat wearer may only make one sound at a time. If they slip, pass the hat to another player.'],
};

function hinduDeathOrder(ctx: RuleCtx): string[] {
  const out: string[] = [];
  for (const d of ctx.game.deaths) if (!out.includes(d.seatId)) out.push(d.seatId);
  return out;
}

const hindu: AbilityRules = {
  id: 'hindu',
  onDeath: (ctx, deadId) => {
    const order = hinduDeathOrder(ctx);
    const idx = order.includes(deadId) ? order.indexOf(deadId) : order.length;
    if (idx >= 4) return [];
    const s = ctx.h.seatById(deadId);
    if (!s || ctx.h.mem(`hindu:reincarnated:${deadId}`)) return [];
    return [
      {
        level: 'rule',
        text: `Hindu: ${s.name} (death ${idx + 1} of 4) is reincarnated now as a ${s.alignment} Traveller. Choose their Traveller (use "Hindu: reincarnate").`,
      },
    ];
  },
  day: [
    {
      id: 'hindu:reincarnate',
      label: 'Hindu: reincarnate',
      available: (ctx) => (hinduDeathOrder(ctx).length ? true : 'Nobody has died yet'),
      choose: {
        players: 1,
        minPlayers: 1,
        characters: 1,
        prompt: 'Who is reincarnated, and as which Traveller?',
        playerFilter: (ctx, s) => (!s.dead ? 'Not dead' : used(ctx, `hindu:reincarnated:${s.id}`) ? 'Already reincarnated' : hinduDeathOrder(ctx).slice(0, 4).includes(s.id) ? null : 'Not one of the first 4 deaths'),
        characterPool: (ctx) => {
          const used = new Set(ctx.game.seats.map((s) => s.character));
          return Object.values(OFFICIAL).filter((c) => c.team === 'traveller' && !used.has(c.id)).map((c) => c.id);
        },
      },
      resolve: (ctx, c) => {
        const [seatId] = c.targets;
        const [character] = c.characters;
        if (!seatId || !character) return [];
        return [
          { type: 'memory', key: `hindu:reincarnated:${seatId}`, value: ctx.n },
          { type: 'revive', seatId },
          { type: 'setCharacter', seatId, character, keepAlignment: true },
        ];
      },
    },
  ],
  tips: ['Reincarnated players keep their alignment and come back immediately as a Traveller, with the normal Traveller arrival.'],
};

const knaves: AbilityRules = {
  id: 'knaves',
  atDusk: (ctx) =>
    used(ctx, 'knaves:switched')
      ? []
      : [
          {
            level: 'info',
            text: 'Knaves: the truthful and lying Storytellers may switch now (once per game).',
            effects: [{ type: 'memory', key: 'knaves:switched', value: ctx.n }, { type: 'log', text: 'Knaves: the Storytellers switched' }],
            action: 'Switch Storytellers',
          },
        ],
  tips: ['Agree with your co-Storyteller beforehand who lies, and whether/when you will switch.'],
};

const pope: AbilityRules = {
  id: 'pope',
  check: (ctx) => {
    const counts = new Map<string, Seat[]>();
    for (const s of ctx.game.seats) if (s.character) counts.set(s.character, [...(counts.get(s.character) ?? []), s]);
    const out: Hint[] = [];
    for (const [cid, seats] of counts) {
      if (seats.length < 2) continue;
      const t = ctx.char(cid)?.team;
      if (t === 'minion' || t === 'demon' || t === 'traveller')
        out.push({ level: 'warn', text: `Pope: only GOOD characters may be duplicated — ${andNames(seats)} are all the ${ctx.h.charName(cid)}.` });
    }
    return out;
  },
  tips: ['Duplicated good characters may also be given to the Demon as bluffs.'],
};

const stormcatcher: AbilityRules = {
  id: 'stormcatcher',
  setup: [
    {
      id: 'stormcatcher:character',
      label: 'Name the Storm Catcher character',
      choose: { characters: 1, characterPool: (ctx) => [...ctx.h.scriptCharacters('townsfolk'), ...ctx.h.scriptCharacters('outsider')], prompt: 'Which good character is stormcaught?' },
      resolve: (ctx, c) => stormcatch(ctx, c.characters[0]),
      done: (ctx) => !!ctx.h.mem('stormcatcher:character'),
    },
  ],
  firstNight: {
    choose: { characters: 1, characterPool: (ctx) => [...ctx.h.scriptCharacters('townsfolk'), ...ctx.h.scriptCharacters('outsider')], prompt: 'Which good character is stormcaught?' },
    // The character named at setup is preselected.
    suggest: (ctx) => {
      const cid = ctx.h.mem<string>('stormcatcher:character');
      return cid ? { targets: [], characters: [cid] } : null;
    },
    info: (ctx, c) => {
      const cid = c.characters[0] ?? ctx.h.mem<string>('stormcatcher:character');
      if (!cid) return null;
      const holders = ctx.h.holders(cid);
      const evil = ctx.game.seats.filter((s) => ctx.h.isEvil(s) && !s.isTraveller);
      if (holders.length)
        return {
          headline: `Announce ${ctx.h.charName(cid)}. Mark ${andNames(holders)} Stormcaught; wake each evil player: show ${ctx.h.charName(cid)}, point at ${andNames(holders)}`,
          detail: `Evil players: ${names(evil)}.`,
          cards: [{ kind: 'thisPlayerIs', characters: [cid], players: holders.map((s) => s.id) }],
        };
      return {
        headline: `Announce ${ctx.h.charName(cid)}. Not in play: wake each evil player and show THESE CHARACTERS ARE NOT IN PLAY + ${ctx.h.charName(cid)}`,
        detail: `Evil players: ${names(evil)}.`,
        cards: [{ kind: 'bluffs', characters: [cid] }],
      };
    },
    resolve: (ctx, c) => {
      const cid = c.characters[0] ?? ctx.h.mem<string>('stormcatcher:character');
      return cid ? stormcatch(ctx, cid) : [];
    },
  },
  protects: (ctx, target, kind) => {
    if (kind === 'execution' || !ctx.h.hasReminder(target, 'stormcatcher', 'Stormcaught')) return null;
    return `${target.name} is Stormcaught — they can only die by execution.`;
  },
  tips: [
    'The Stormcaught token lasts all game. Evil learns who it is, so the protection cuts both ways.',
    'If the character is not in play, evil learns it is safe to bluff.',
  ],
};

function stormcatch(ctx: RuleCtx, cid: string | undefined): Effect[] {
  if (!cid) return [];
  return [
    { type: 'memory', key: 'stormcatcher:character', value: cid },
    { type: 'removeReminder', source: 'stormcatcher', label: 'Stormcaught' },
    ...ctx.h.holders(cid).map((s) => ({ type: 'reminder', seatId: s.id, source: 'stormcatcher', label: 'Stormcaught' }) as Effect),
  ];
}

/** Players who died since the previous night (yesterday's day deaths + tonight). */
function torNewlyDead(ctx: RuleCtx): Seat[] {
  const ids = new Set<string>();
  for (const d of ctx.game.deaths) if ((d.phase === 'day' && d.n === ctx.n - 1) || (d.phase === 'night' && d.n === ctx.n)) ids.add(d.seatId);
  for (const s of ctx.h.diedTonight()) ids.add(s.id);
  return ctx.game.seats.filter((s) => ids.has(s.id));
}

const tor: AbilityRules = {
  id: 'tor',
  firstNight: {
    info: () => ({ headline: 'Skip Minion info and Demon info — nobody knows who they are.' }),
  },
  otherNight: {
    wake: (ctx) => (torNewlyDead(ctx).length ? true : 'Nobody died since last night'),
    info: (ctx) => {
      const dead = torNewlyDead(ctx);
      if (!dead.length) return null;
      return {
        headline: dead.map((s) => `${s.name}: YOU ARE ${ctx.h.charName(s.character)}, thumbs ${s.alignment === 'good' ? 'up' : 'down'}`).join(' · '),
        detail: 'Wake each player one at a time.',
        cards: dead.flatMap((s): Card[] => [
          { kind: 'youAre', characters: s.character ? [s.character] : [] },
          { kind: s.alignment === 'good' ? 'youAreGood' : 'youAreEvil' },
        ]),
      };
    },
  },
  evilInfoWakes: () => 'Tor: players do not know their characters',
  tips: [
    'Deal the bag but hand out no tokens: keep every character in the grimoire.',
    'Players who die learn their character and alignment that night.',
  ],
};

const ventriloquist: AbilityRules = {
  id: 'ventriloquist',
  onNominate: (ctx, _n, nomineeId) => {
    const s = ctx.h.seatById(nomineeId);
    if (!s) return [];
    return [
      {
        level: 'info',
        text: `Ventriloquist: if ${s.name} is mad as a fresh character during their nomination, they might not die if executed today.`,
        effects: [{ type: 'reminder', seatId: s.id, source: 'ventriloquist', label: 'Mad' }],
        action: `Mark ${s.name}: Mad`,
      },
    ];
  },
  onExecute: (ctx, executedId) => {
    const s = ctx.h.seatById(executedId);
    if (!s || !ctx.h.hasReminder(s, 'ventriloquist', 'Mad')) return [];
    return [{ level: 'rule', text: `Ventriloquist: ${s.name} was mad as a fresh character — you may decide they do not die.` }];
  },
  expires: { Mad: 'dusk' },
  tips: ['"Fresh" means a character nobody has claimed yet this game.'],
};

const zenomancer: AbilityRules = {
  id: 'zenomancer',
  day: [
    markPlayer('zenomancer', 'Goal', 'Zenomancer: give a goal', 'Who gets a goal?', {
      available: (ctx) => (ctx.h.withReminder('zenomancer', 'Goal').length >= 3 ? 'All 3 goals given' : true),
    }),
    {
      id: 'zenomancer:achieved',
      label: 'Zenomancer: goal achieved',
      available: (ctx) => (ctx.h.withReminder('zenomancer', 'Goal').length ? true : 'Nobody has a goal'),
      choose: choosePlayers(1, 'Who achieved their goal?', (ctx, s) => (ctx.h.hasReminder(s, 'zenomancer', 'Goal') ? null : 'No goal')),
      resolve: (_ctx, c) => c.targets.flatMap((seatId): Effect[] => [
        { type: 'removeReminder', seatId, source: 'zenomancer', label: 'Goal' },
        { type: 'log', text: 'Zenomancer: goal achieved — give a piece of true info', seats: [seatId] },
      ]),
      hints: () => [{ level: 'info', text: 'Give them one piece of TRUE information (not affected by drunkenness, poison or the Vortox).' }],
    },
  ],
  tips: ['Write each goal down; tell the player privately. Make goals achievable but not trivial.'],
};

export const rules: AbilityRules[] = [
  angel,
  buddhist,
  deusexfiasco,
  djinn,
  doomsayer,
  duchess,
  ferryman,
  fibbin,
  fiddler,
  hellslibrarian,
  revolutionary,
  sentinel,
  spiritofivory,
  toymaker,
  bigwig,
  bootlegger,
  gardener,
  godofug,
  hindu,
  knaves,
  pope,
  stormcatcher,
  tor,
  ventriloquist,
  zenomancer,
];

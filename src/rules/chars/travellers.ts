// Travellers (all editions). Exile nominations are run by the app
// (nominations with the exile flag); these rules cover each ability.
// Traveller seats have isTraveller = true and the storyteller picks their
// alignment (setup task on every Traveller).
import type { Nomination, Seat, StepChoice } from '../../engine/types';
import type { AbilityRules, DayAction, Effect, Hint, RuleCtx, SetupTask } from '../types';
import { allOf, aliveOnly, caveats, choosePlayers, deadOnly, isImpaired, moveReminder, notSelf, proposeDeath, protections, target } from '../common';

// ---------------------------------------------------------------------------
// Local helpers

const today = (ctx: RuleCtx): number | null => (ctx.game.phase.kind === 'day' ? ctx.game.phase.n : null);

const holderAlive = (ctx: RuleCtx): true | string => {
  if (today(ctx) === null) return 'Only during the day';
  if (!ctx.seat) return 'Not in play';
  return ctx.seat.dead ? 'Dead' : true;
};

const nomsToday = (ctx: RuleCtx, opts: { closed?: boolean; exile?: boolean } = {}): Nomination[] => {
  const d = today(ctx);
  return ctx.game.nominations.filter(
    (n) => n.day === d && (opts.closed === undefined || n.closed === opts.closed) && (opts.exile === undefined || !!n.exile === opts.exile),
  );
};

const usedKey = (ctx: RuleCtx, what: string, perDay: boolean) =>
  `${ctx.characterId}:${what}:${ctx.seat?.id ?? ''}${perDay ? `:day${today(ctx) ?? ctx.n}` : ''}`;

const impairedNote = (ctx: RuleCtx, what: string): Hint => ({ level: 'warn', text: `${ctx.seat?.name ?? 'They'} ${ctx.seat ? 'is' : 'are'} drunk or poisoned — ${what}` });

/** A death that happens right now during the day, with protections as hints. */
function dayKill(ctx: RuleCtx, victim: Seat | undefined): { effects: Effect[]; hints: Hint[] } {
  if (!victim) return { effects: [], hints: [] };
  if (victim.dead) return { effects: [], hints: [{ level: 'info', text: `${victim.name} is already dead.` }] };
  const kill: Effect = { type: 'kill', seatId: victim.id, cause: 'day', by: ctx.characterId };
  const prot = protections(ctx, victim, 'day', ctx.characterId);
  if (prot.length)
    return { effects: [], hints: [...prot, { level: 'info', text: `If ${victim.name} should die anyway, apply it.`, effects: [kill], action: `${victim.name} dies` }] };
  return { effects: [kill], hints: [] };
}

/** Every Traveller's alignment is chosen by the storyteller. */
function alignmentTask(id: string, name: string): SetupTask {
  return {
    id: `${id}:alignment`,
    label: `Choose the ${name}'s alignment`,
    choose: { yesNo: { prompt: `Is the ${name} good or evil?`, yes: 'Good', no: 'Evil' } },
    // Start from the alignment already given when the Traveller was seated.
    suggest: (ctx) => {
      const s = ctx.h.holders(id)[0];
      return s ? { targets: [], characters: [], yes: s.alignment !== 'evil' } : null;
    },
    resolve: (ctx, c) => [
      ...ctx.h.holders(id).map((s): Effect => ({ type: 'setAlignment', seatId: s.id, alignment: c.yes === false ? 'evil' : 'good' })),
      { type: 'memory', key: `${id}:alignmentSet`, value: true },
    ],
    done: (ctx) => !!ctx.h.mem(`${id}:alignmentSet`),
  };
}

// --- vote weighting (Bureaucrat / Thief) -----------------------------------

function markActive(ctx: RuleCtx, voter: Seat, source: string, label: string): boolean {
  return ctx.h.hasReminder(voter, source, label) && ctx.h.holders(source).some((s) => !s.dead);
}

function voteWeight(ctx: RuleCtx, voter: Seat): number {
  let w = markActive(ctx, voter, 'bureaucrat', '3 Votes') ? 3 : 1;
  if (markActive(ctx, voter, 'thief', 'Negative Vote')) w = -w;
  return w;
}

/** Tally of a (non-exile) nomination with Bureaucrat/Thief weights. */
export function weightedTally(ctx: RuleCtx, n: Nomination): { tally: number; notes: string[] } {
  let tally = 0;
  const notes: string[] = [];
  for (const id of n.votes) {
    const s = ctx.h.seatById(id);
    if (!s) continue;
    const w = voteWeight(ctx, s);
    tally += w;
    if (w !== 1) notes.push(`${s.name} ${w > 0 ? '×' + w : w === -1 ? '−1' : '×' + w}`);
  }
  return { tally, notes };
}

/**
 * The correct tally for a closed (non-exile) vote: Bureaucrat ×3, Thief −1
 * and, while a sober Voudon lives, only the Voudon and dead players count.
 * Every holder offers the same hint (deduped by text).
 */
function tallyHints(ctx: RuleCtx, n: Nomination): Hint[] {
  if (n.exile || !n.closed) return [];
  const v = voudonActive(ctx);
  let tally = 0;
  const notes: string[] = [];
  const invalid: Seat[] = [];
  for (const id of n.votes) {
    const s = ctx.h.seatById(id);
    if (!s) continue;
    if (v && !s.dead && s.id !== v.id) {
      invalid.push(s);
      continue;
    }
    const w = voteWeight(ctx, s);
    tally += w;
    if (w !== 1) notes.push(`${s.name} ${w > 0 ? '×' + w : w === -1 ? '−1' : '×' + w}`);
  }
  if (invalid.length) notes.push(`${invalid.map((s) => s.name).join(', ')} cannot vote (Voudon)`);
  const current = n.voteCount ?? n.votes.length;
  if (tally === current) return [];
  return [
    {
      level: 'warn',
      text: `${ctx.h.name(n.nominee)}'s tally should be ${tally}, not ${current} (${notes.join(', ')}).`,
      effects: [{ type: 'setVoteCount', nominationId: n.id, count: tally }],
      action: `Set tally to ${tally}`,
    },
  ];
}

function voteMarkNomination(ctx: RuleCtx, label: string, says: (name: string) => string): Hint[] {
  if (!ctx.seat || ctx.seat.dead) return [];
  const marked = ctx.h.withReminder(ctx.characterId, label).filter((s) => s.id !== ctx.seat!.id);
  return marked.map((s) => ({ level: 'info', text: `${says(s.name)} Count it out loud as normal. (Exile votes are not affected.)` }));
}

/** Night step for Bureaucrat / Thief: choose a player (not yourself), move the vote reminder. */
function voteMarkStep(label: string, prompt: string) {
  return {
    choose: choosePlayers(1, prompt, notSelf),
    resolve: (ctx: RuleCtx, c: StepChoice): Effect[] => (isImpaired(ctx) ? [{ type: 'removeReminder', source: ctx.characterId, label }] : moveReminder(ctx, c, label)),
    hints: (ctx: RuleCtx, c: StepChoice): Hint[] => (c.targets.length && isImpaired(ctx) ? [impairedNote(ctx, 'no reminder is placed; their vote counts normally.')] : []),
  };
}

function voteMarkDeath(label: string) {
  return (ctx: RuleCtx, deadId: string): Hint[] => {
    if (!ctx.seat || deadId !== ctx.seat.id) return [];
    const marked = ctx.h.withReminder(ctx.characterId, label);
    if (!marked.length) return [];
    return [
      {
        level: 'rule',
        text: `${ctx.seat.name} (${ctx.h.charName(ctx.characterId)}) died: ${marked.map((s) => s.name).join(', ')}'s vote counts normally again.`,
        effects: [{ type: 'removeReminder', source: ctx.characterId, label }],
        action: `Remove ${label}`,
      },
    ];
  };
}

// --- Voudon ---------------------------------------------------------------

const voudonActive = (ctx: RuleCtx): Seat | undefined => ctx.h.holders('voudon').find((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));

// --- Apprentice -----------------------------------------------------------

const apprenticeKey = (seatId: string) => `apprentice:ability:${seatId}`;

// --- Bone Collector -------------------------------------------------------

const bcUsedKey = (seatId: string) => `bonecollector:used:${seatId}`;

// ---------------------------------------------------------------------------

const gunslinger: DayAction = {
  id: 'gunslinger:shoot',
  label: 'Gunslinger shot',
  available: (ctx) => {
    const a = holderAlive(ctx);
    if (a !== true) return a;
    if (!nomsToday(ctx, { closed: true, exile: false }).length) return 'After the 1st vote has been tallied';
    return ctx.h.mem(usedKey(ctx, 'used', true)) ? 'Already used today' : true;
  },
  choose: choosePlayers(1, 'Who does the Gunslinger shoot?', (ctx, s) => {
    const first = nomsToday(ctx, { closed: true, exile: false })[0];
    return first && first.votes.includes(s.id) ? null : 'Did not vote on the 1st vote';
  }),
  resolve: (ctx, c) => [
    { type: 'memory', key: usedKey(ctx, 'used', true), value: true },
    ...(isImpaired(ctx) ? [] : dayKill(ctx, target(ctx, c)).effects),
  ],
  hints: (ctx, c) => (isImpaired(ctx) ? [impairedNote(ctx, 'nobody dies.')] : dayKill(ctx, target(ctx, c)).hints),
};

const beggar: DayAction = {
  id: 'beggar:token',
  label: 'Beggar receives a vote token',
  available: holderAlive,
  choose: choosePlayers(1, 'Which dead player gives the Beggar their vote token?', allOf(deadOnly, notSelf, (_ctx, s) => (s.ghostVote ? null : 'No vote token left'))),
  resolve: (ctx, c) => {
    const t = target(ctx, c);
    if (!t || !ctx.seat) return [];
    const key = `beggar:tokens:${ctx.seat.id}`;
    return [
      { type: 'ghostVote', seatId: t.id, has: false },
      { type: 'memory', key, value: (ctx.h.mem<number>(key) ?? 0) + 1 },
      { type: 'log', text: `${t.name} gave their vote token to ${ctx.seat.name} (Beggar)`, seats: [t.id, ctx.seat.id] },
    ];
  },
  hints: (ctx, c) => {
    const t = target(ctx, c);
    if (!t) return [];
    const out: Hint[] = [{ level: 'rule', text: `Tell the Beggar: ${t.name} is ${t.alignment.toUpperCase()}.` }];
    const mis = ctx.h.misregistration(t);
    if (mis) out.push({ level: 'info', text: `${t.name}: ${mis}` });
    return out;
  },
};

const judge: DayAction = {
  id: 'judge:rule',
  label: 'Judge: force pass / fail',
  available: (ctx) => {
    const a = holderAlive(ctx);
    if (a !== true) return a;
    if (ctx.h.mem(usedKey(ctx, 'used', false))) return 'Already used';
    const n = nomsToday(ctx, { exile: false }).at(-1);
    if (!n) return 'No nomination yet';
    if (!n.nominator || n.nominator === ctx.seat!.id) return 'Only if another player nominated';
    return true;
  },
  choose: { yesNo: { prompt: 'Does the Judge force the execution to pass or fail?', yes: 'Pass — execute', no: 'Fail' } },
  resolve: (ctx, c) => {
    const n = nomsToday(ctx, { exile: false }).at(-1);
    if (!n || !ctx.seat || c.yes === undefined) return [];
    const spent: Effect[] = [
      { type: 'memory', key: usedKey(ctx, 'used', false), value: true },
      { type: 'reminder', seatId: ctx.seat.id, source: 'judge', label: 'No Ability' },
    ];
    if (isImpaired(ctx)) return spent;
    const nominee = ctx.h.seatById(n.nominee);
    if (c.yes) return [...spent, { type: 'log', text: `Judge: ${nominee?.name} is executed regardless of the vote`, seats: [n.nominee] }, { type: 'execute', seatId: n.nominee, by: 'judge', nominationId: n.id }];
    return [...spent, { type: 'memory', key: `judge:failed:${n.id}`, value: true }, ...(n.closed ? [{ type: 'setVoteCount' as const, nominationId: n.id, count: 0 }] : []), { type: 'log', text: `Judge: the execution of ${nominee?.name} fails`, seats: [n.nominee] }];
  },
  hints: (ctx, c) => {
    if (c.yes === undefined) return [{ level: 'info', text: 'Announce the outcome publicly, regardless of the tally.' }];
    if (isImpaired(ctx)) return [impairedNote(ctx, 'the ruling has no effect (the vote stands), but the ability is spent.')];
    const n = nomsToday(ctx, { exile: false }).at(-1);
    return c.yes
      ? [{ level: 'rule', text: `${ctx.h.name(n?.nominee ?? '')} is executed. This is the day's execution — check execution triggers (Saint, Leviathan...).` }]
      : [{ level: 'rule', text: `Nobody is executed from this nomination.` }];
  },
};

const matron: DayAction = {
  id: 'matron:swap',
  label: 'Matron: swap two seats',
  available: (ctx) => {
    const a = holderAlive(ctx);
    if (a !== true) return a;
    return (ctx.h.mem<number>(usedKey(ctx, 'swaps', true)) ?? 0) >= 3 ? 'Already 3 swaps today' : true;
  },
  choose: choosePlayers(2, 'Which two players swap seats?'),
  resolve: (ctx, c) => {
    if (c.targets.length !== 2) return [];
    const k = usedKey(ctx, 'swaps', true);
    return [
      { type: 'memory', key: k, value: (ctx.h.mem<number>(k) ?? 0) + 1 },
      { type: 'swapSeats', a: c.targets[0], b: c.targets[1] },
    ];
  },
  hints: (_ctx, c) => (c.targets.length === 2 ? [{ level: 'info', text: 'The two players physically swap seats.' }] : []),
};

const gangster: DayAction = {
  id: 'gangster:kill',
  label: 'Gangster: kill a neighbour',
  available: (ctx) => {
    const a = holderAlive(ctx);
    if (a !== true) return a;
    return ctx.h.mem(usedKey(ctx, 'used', true)) ? 'Already used today' : true;
  },
  choose: choosePlayers(1, 'Which alive neighbour does the Gangster kill?', (ctx, s) => {
    const nb = ctx.seat ? ctx.h.aliveNeighbours(ctx.seat) : null;
    return nb && nb.some((x) => x.id === s.id) ? null : 'Not an alive neighbour';
  }),
  resolve: (ctx, c) => [
    { type: 'memory', key: usedKey(ctx, 'used', true), value: true },
    ...(isImpaired(ctx) ? [] : dayKill(ctx, target(ctx, c)).effects),
  ],
  hints: (ctx, c) => {
    const t = target(ctx, c);
    if (!t || !ctx.seat) return [];
    const other = ctx.h.aliveNeighbours(ctx.seat)?.find((s) => s.id !== t.id);
    const out: Hint[] = [{ level: 'rule', text: `Only if ${other?.name ?? 'the other alive neighbour'} agrees out loud.` }];
    if (isImpaired(ctx)) out.push(impairedNote(ctx, 'nobody dies.'));
    else out.push(...dayKill(ctx, t).hints);
    return out;
  },
};

const gnomeAmigo = (ctx: RuleCtx): Seat | undefined => ctx.h.withReminder('gnome', 'Amigo')[0];

const gnomeChoose = choosePlayers(1, "Who is the Gnome's amigo (same alignment as the Gnome)?", (ctx, s) => {
  const g = ctx.seat ?? ctx.h.holders('gnome')[0];
  if (!g) return null;
  if (s.id === g.id) return 'Not the Gnome';
  return s.alignment === g.alignment ? null : `Not ${g.alignment}`;
});

const gnomeResolve = (ctx: RuleCtx, c: StepChoice): Effect[] => {
  const t = target(ctx, c);
  if (!t) return [];
  return [
    { type: 'removeReminder', source: 'gnome', label: 'Amigo' },
    { type: 'reminder', seatId: t.id, source: 'gnome', label: 'Amigo' },
    { type: 'log', text: `Announce: ${t.name} shares the Gnome's alignment`, seats: [t.id] },
  ];
};

// ---------------------------------------------------------------------------

export const rules: AbilityRules[] = [
  // ===== Trouble Brewing ====================================================
  {
    id: 'beggar',
    setup: [alignmentTask('beggar', 'Beggar')],
    day: [beggar],
    onNominate: (ctx) => {
      if (!ctx.seat || ctx.seat.dead) return [];
      const tokens = ctx.h.mem<number>(`beggar:tokens:${ctx.seat.id}`) ?? 0;
      return [{ level: 'info', text: `${ctx.seat.name} (Beggar) may only vote using a vote token given by a dead player (${tokens} received).` }];
    },
    check: (ctx) => {
      if (!ctx.seat || !ctx.seat.reminders.some((r) => /drunk|poisoned/i.test(r.label))) return [];
      return [{ level: 'info', text: `${ctx.seat.name} is the Beggar: sober & healthy — ignore drunk/poisoned reminders on them.` }];
    },
    tips: ['The Beggar is always sober & healthy.', 'When a dead player gives the Beggar their vote token, the dead player loses it and the Beggar learns their alignment.'],
  },
  {
    id: 'bureaucrat',
    setup: [alignmentTask('bureaucrat', 'Bureaucrat')],
    firstNight: voteMarkStep('3 Votes', 'Whose vote counts as 3 tomorrow?'),
    otherNight: voteMarkStep('3 Votes', 'Whose vote counts as 3 tomorrow?'),
    expires: { '3 Votes': 'dusk' },
    onNominate: (ctx) => voteMarkNomination(ctx, '3 Votes', (n) => `${n}'s vote counts as 3 votes (Bureaucrat).`),
    onDeath: voteMarkDeath('3 Votes'),
    onVoteClosed: tallyHints,
    tips: ['The 3 votes are lost at once if the Bureaucrat dies (including by exile).'],
  },
  {
    id: 'gunslinger',
    setup: [alignmentTask('gunslinger', 'Gunslinger')],
    day: [gunslinger],
    tips: ['Not a Demon kill: the Monk, Soldier and Devil\'s Advocate do not stop it; the Tea Lady, Fool and a sober Sailor do.'],
  },
  {
    id: 'scapegoat',
    setup: [alignmentTask('scapegoat', 'Scapegoat')],
    onExecute: (ctx, executedId) => {
      const me = ctx.seat;
      const ex = ctx.h.seatById(executedId);
      if (!me || !ex || me.dead || ex.id === me.id || ex.alignment !== me.alignment || isImpaired(ctx)) return [];
      return [
        {
          level: 'rule',
          text: `${ex.name} is ${ex.alignment} like the Scapegoat: you may execute ${me.name} instead (it still counts as today's execution).`,
          // insteadOf removes the original execution (and death) record, so
          // "who was executed today" (Undertaker, Cannibal, Butcher...) sees only the Scapegoat.
          effects: [
            { type: 'log', text: `${me.name} (Scapegoat) is executed instead of ${ex.name}`, seats: [me.id, ex.id] },
            { type: 'execute', seatId: me.id, by: 'scapegoat', insteadOf: ex.id },
          ],
          action: `Execute ${me.name} instead`,
        },
      ];
    },
    tips: ['Entirely your choice. Great for saving a good player late, or for stopping evil winning by accident.'],
  },
  {
    id: 'thief',
    setup: [alignmentTask('thief', 'Thief')],
    firstNight: voteMarkStep('Negative Vote', 'Whose vote counts negatively tomorrow?'),
    otherNight: voteMarkStep('Negative Vote', 'Whose vote counts negatively tomorrow?'),
    expires: { 'Negative Vote': 'dusk' },
    onNominate: (ctx) => voteMarkNomination(ctx, 'Negative Vote', (n) => `${n}'s vote counts negatively (Thief): subtract it.`),
    onDeath: voteMarkDeath('Negative Vote'),
    onVoteClosed: tallyHints,
    tips: ['The negative vote ends at once if the Thief dies. Exile votes are never affected.'],
  },

  // ===== Bad Moon Rising ====================================================
  {
    id: 'apprentice',
    setup: [alignmentTask('apprentice', 'Apprentice')],
    firstNight: {
      choose: {
        characters: 1,
        characterPool: (ctx) => ctx.h.scriptCharacters(ctx.seat && ctx.h.isEvil(ctx.seat) ? 'minion' : 'townsfolk'),
        prompt: 'Which ability does the Apprentice gain? (Townsfolk if good, Minion if evil)',
      },
      info: (ctx, c) => {
        const ch = c.characters[0];
        if (!ch || !ctx.seat) return null;
        return {
          headline: `Show YOU ARE + ${ctx.h.charName(ch)}`,
          detail: `${ctx.seat.name} has the ${ctx.h.charName(ch)} ability from now on (including tonight), but is still the Apprentice — a Traveller, exiled not executed. The ${ctx.h.charName(ch)} step appears for them in the night order.`,
          cards: [{ kind: 'youAre', characters: [ch], players: [ctx.seat.id] }],
        };
      },
      resolve: (ctx, c) => {
        const ch = c.characters[0];
        if (!ch || !ctx.seat) return [];
        return [{ type: 'memory', key: apprenticeKey(ctx.seat.id), value: ch }];
      },
      hints: (ctx, c) => {
        const ch = c.characters[0];
        if (!ch || !ctx.seat) return [];
        const out: Hint[] = [];
        const team = ctx.char(ch)?.team;
        const want = ctx.h.isEvil(ctx.seat) ? 'minion' : 'townsfolk';
        if (team !== want) out.push({ level: 'warn', text: `A ${ctx.seat.alignment} Apprentice gains a ${want === 'minion' ? 'Minion' : 'Townsfolk'} ability.` });
        if (ctx.h.inPlay(ch)) out.push({ level: 'info', text: `The ${ctx.h.charName(ch)} is also in play — both have the ability.` });
        out.push({ level: 'info', text: 'Detection abilities still see the Apprentice (a Traveller), not the gained character.' });
        return out;
      },
    },
    actsAs: (ctx) => {
      const ch = ctx.seat ? ctx.h.mem<string>(apprenticeKey(ctx.seat.id)) : undefined;
      return ch ? [ch] : [];
    },
    tips: ['Only abilities of characters on the script may be given. Run the gained ability from tonight on.'],
  },
  {
    id: 'bishop',
    setup: [alignmentTask('bishop', 'Bishop')],
    onNominate: (ctx, nominatorId) => {
      if (!ctx.seat || ctx.seat.dead || isImpaired(ctx) || !nominatorId) return [];
      return [{ level: 'rule', text: `Only the Storyteller can nominate while the Bishop is alive — ${ctx.h.name(nominatorId)} cannot.` }];
    },
    check: (ctx) => {
      if (today(ctx) === null || !ctx.seat || ctx.seat.dead || isImpaired(ctx)) return [];
      const opposing = ctx.seat.alignment === 'good' ? 'evil' : 'good';
      const done = nomsToday(ctx, { exile: false }).some((n) => ctx.h.seatById(n.nominee)?.alignment === opposing);
      return done ? [] : [{ level: 'info', text: `Bishop: you must nominate at least 1 ${opposing} player today.` }];
    },
    tips: ['Only you nominate. Nominate at least one player opposing the Bishop each day; Nominate Good / Nominate Evil reminders track it.'],
  },
  {
    id: 'judge',
    setup: [alignmentTask('judge', 'Judge')],
    day: [judge],
    // A "fail" ruled before the vote closes: the tally still must not put the nominee on the block.
    onVoteClosed: (ctx, n) =>
      ctx.h.mem(`judge:failed:${n.id}`) && (n.voteCount ?? n.votes.length) !== 0
        ? [{ level: 'rule', text: `The Judge ruled that ${ctx.h.name(n.nominee)}'s execution fails: the tally is 0.`, effects: [{ type: 'setVoteCount', nominationId: n.id, count: 0 }], action: 'Tally is 0' }]
        : [],
    tips: ['Once per game, only on a nomination made by another player. Announce the result whatever the tally.'],
  },
  {
    id: 'matron',
    setup: [alignmentTask('matron', 'Matron')],
    day: [matron],
    tips: ['Up to 3 swaps a day. Players may not leave their seats to talk privately — enforce lightly.'],
  },
  {
    id: 'voudon',
    setup: [alignmentTask('voudon', 'Voudon')],
    onNominate: (ctx) => {
      const v = voudonActive(ctx);
      if (!v || !ctx.seat || v.id !== ctx.seat.id) return [];
      return [{ level: 'rule', text: `Voudon: only ${v.name} and dead players may vote (no vote token needed). No 50% majority: the highest tally of 1+ goes on the block.` }];
    },
    voteThreshold: (ctx, n) => {
      const v = voudonActive(ctx);
      return v && ctx.seat && v.id === ctx.seat.id && !n.exile ? 1 : undefined;
    },
    onVoteClosed: (ctx, n) => {
      const v = voudonActive(ctx);
      if (!v || !ctx.seat || v.id !== ctx.seat.id) return [];
      return tallyHints(ctx, n);
    },
    tips: ['Living players other than the Voudon cannot vote. A single vote can execute. Exiles still use normal voting.'],
  },

  // ===== Sects & Violets ====================================================
  {
    id: 'barista',
    setup: [alignmentTask('barista', 'Barista')],
    firstNight: baristaStep(),
    otherNight: baristaStep(),
    expires: { 'Sober & Healthy': 'dusk', 'Acts Twice': 'dusk' },
    tips: ['Sober & healthy means TRUE information, even with the Vortox in play.', "For a once-per-game ability, 'twice' means: used → may use again; unused → may use twice before dusk."],
  },
  {
    id: 'bonecollector',
    setup: [alignmentTask('bonecollector', 'Bone Collector')],
    otherNight: {
      wake: (ctx) => (ctx.seat && ctx.h.mem(bcUsedKey(ctx.seat.id)) ? 'Already used' : true),
      choose: choosePlayers(1, 'Does the Bone Collector choose a dead player? (or shakes head)', deadOnly, 0),
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t || !ctx.seat) return [];
        const spent: Effect[] = [
          { type: 'memory', key: bcUsedKey(ctx.seat.id), value: true },
          { type: 'reminder', seatId: ctx.seat.id, source: 'bonecollector', label: 'No Ability' },
        ];
        return isImpaired(ctx) ? spent : [...spent, { type: 'reminder', seatId: t.id, source: 'bonecollector', label: 'Has Ability' }];
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        if (isImpaired(ctx)) return [impairedNote(ctx, 'nobody regains an ability, but the ability is spent.')];
        return [{ level: 'rule', text: `${t.name} (${ctx.h.charName(t.character)}) has their ability until dusk — they wake at their step later tonight if it acts (they are not told why).` }];
      },
    },
    expires: { 'Has Ability': 'dusk' },
    onDeath: (ctx, deadId) => {
      if (!ctx.seat || deadId !== ctx.seat.id) return [];
      const t = ctx.h.withReminder('bonecollector', 'Has Ability');
      if (!t.length) return [];
      return [{ level: 'rule', text: `The Bone Collector died: ${t.map((s) => s.name).join(', ')} loses the regained ability.`, effects: [{ type: 'removeReminder', source: 'bonecollector', label: 'Has Ability' }], action: 'Remove Has Ability' }];
    },
    tips: ['A drunk or poisoned target still wakes but their ability malfunctions as normal.'],
  },
  {
    id: 'butcher',
    setup: [alignmentTask('butcher', 'Butcher')],
    onExecute: (ctx) => {
      const d = today(ctx);
      if (!ctx.seat || ctx.seat.dead || isImpaired(ctx) || d === null) return [];
      if (ctx.game.executions.filter((e) => e.day === d).length > 1) return [];
      return [{ level: 'info', text: `${ctx.seat.name} (Butcher) may nominate again today.` }];
    },
    nominatesAfterExecution: (ctx) => {
      const d = today(ctx);
      const me = ctx.seat;
      if (!me || me.dead || ctx.h.mem(`exiled:${me.id}`) || isImpaired(ctx) || d === null) return [];
      const execs = ctx.game.executions.filter((e) => e.day === d);
      if (execs.length !== 1) return [];
      // Only one extra nomination: not if the Butcher already nominated after the execution.
      const noms = ctx.game.nominations;
      const at = noms.findIndex((n) => n.id === execs[0].nominationId);
      const after = at >= 0 ? noms.slice(at + 1) : noms.filter((n) => n.day === d);
      return after.some((n) => n.day === d && !n.exile && n.nominator === me.id) ? [] : [me.id];
    },
    tips: ['After the first execution of the day the Butcher may make a second nomination.'],
  },
  {
    id: 'deviant',
    setup: [alignmentTask('deviant', 'Deviant')],
    onNominate: (ctx, _nominatorId, nomineeId) => {
      if (!ctx.seat || nomineeId !== ctx.seat.id || ctx.seat.dead) return [];
      const n = nomsToday(ctx).filter((x) => x.nominee === nomineeId).at(-1);
      if (!n?.exile) return [];
      return [{ level: 'rule', text: `If ${ctx.seat.name} (Deviant) was funny today, they cannot die by exile. Your call.` }];
    },
    tips: ['It is your call — the table should feel it was earned.'],
  },
  {
    id: 'harlot',
    setup: [alignmentTask('harlot', 'Harlot')],
    otherNight: {
      choose: { ...choosePlayers(1, 'Who does the Harlot choose?', allOf(aliveOnly, notSelf)), yesNo: { prompt: 'Did they agree to reveal?', yes: 'Agreed', no: 'Refused' } },
      info: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return null;
        if (c.yes === undefined)
          return {
            headline: `Wake ${t.name}: show THIS CHARACTER SELECTED YOU + Harlot. Do they agree?`,
            cards: [{ kind: 'thisCharacterSelectedYou', characters: ['harlot'], players: [t.id] }],
          };
        if (!c.yes) return { headline: `${t.name} refused: nothing happens.` };
        return {
          headline: `Wake the Harlot: show ${t.name} is the ${ctx.h.charName(t.character)}`,
          cards: [{ kind: 'thisPlayerIs', characters: t.character ? [t.character] : [], players: [t.id] }],
          caveats: caveats(ctx),
        };
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t || !c.yes || !ctx.seat) return [];
        if (isImpaired(ctx)) return [impairedNote(ctx, `they learn nothing true and nobody dies from the Harlot.`)];
        const out: Hint[] = [];
        const mis = ctx.h.misregistration(t);
        if (mis) out.push({ level: 'info', text: `${t.name}: ${mis}` });
        if (ctx.h.team(t) === 'demon')
          return [...out, { level: 'warn', text: `${t.name} is the Demon: don't kill them both — that would end the game.` }];
        const a = proposeDeath(ctx, ctx.seat, 'night');
        const b = proposeDeath(ctx, t, 'night');
        return [
          ...out,
          ...a.hints,
          ...b.hints,
          { level: 'info', text: `You may decide both die tonight.`, effects: [...a.effects, ...b.effects], action: `${ctx.seat.name} & ${t.name} die` },
        ];
      },
    },
    tips: ['Deaths are optional and your choice. Never kill a revealed Demon this way.'],
  },

  // ===== Experimental =======================================================
  {
    id: 'cacklejack',
    setup: [alignmentTask('cacklejack', 'Cacklejack')],
    day: [
      {
        id: 'cacklejack:notme',
        label: 'Cacklejack chooses a player',
        available: holderAlive,
        choose: choosePlayers(1, 'Who does the Cacklejack choose (they will NOT change)?'),
        resolve: (ctx, c) => moveReminder(ctx, c, 'Not Me'),
      },
    ],
    otherNight: {
      choose: {
        players: 1,
        characters: 1,
        prompt: 'Which player (not marked Not Me) changes character, and into what?',
        playerFilter: (ctx, s) => (ctx.h.hasReminder(s, 'cacklejack', 'Not Me') ? 'Marked Not Me' : null),
        characterPool: (ctx) => ctx.game.script.characters.filter((id) => ['townsfolk', 'outsider', 'minion', 'demon'].includes(ctx.char(id)?.team ?? '')),
      },
      info: (ctx, c) => {
        const t = target(ctx, c);
        const ch = c.characters[0];
        if (!t || !ch) return null;
        return { headline: `Wake ${t.name}: show YOU ARE + ${ctx.h.charName(ch)}`, cards: [{ kind: 'youAre', characters: [ch], players: [t.id] }] };
      },
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        const ch = c.characters[0];
        if (!t || !ch || isImpaired(ctx)) return [];
        return [{ type: 'setCharacter', seatId: t.id, character: ch, keepAlignment: true }];
      },
      hints: (ctx, c) => {
        const out: Hint[] = [];
        if (!ctx.h.withReminder('cacklejack', 'Not Me').length) out.push({ level: 'info', text: 'The Cacklejack did not choose anyone today.' });
        if (c.targets.length && isImpaired(ctx)) out.push(impairedNote(ctx, 'nobody changes character.'));
        return out;
      },
    },
    expires: { 'Not Me': 'dawn' },
    tips: ['The change happens before dawn; the player keeps their alignment unless you decide otherwise.'],
  },
  {
    id: 'gangster',
    setup: [alignmentTask('gangster', 'Gangster')],
    day: [gangster],
    tips: ['Both neighbours must be alive; the other neighbour must agree out loud.'],
  },
  {
    id: 'gnome',
    setup: [
      alignmentTask('gnome', 'Gnome'),
      {
        id: 'gnome:amigo',
        label: "Choose the Gnome's amigo",
        choose: gnomeChoose,
        resolve: gnomeResolve,
        done: (ctx) => !!gnomeAmigo(ctx),
      },
    ],
    day: [
      {
        id: 'gnome:amigo',
        label: "Mark the Gnome's amigo",
        available: (ctx) => (gnomeAmigo(ctx) ? 'Amigo already marked' : true),
        choose: gnomeChoose,
        resolve: gnomeResolve,
      },
    ],
    onNominate: (ctx, nominatorId, nomineeId) => {
      const amigo = gnomeAmigo(ctx);
      if (!ctx.seat || ctx.seat.dead || isImpaired(ctx) || !amigo || amigo.id !== nomineeId || !nominatorId) return [];
      const nominator = ctx.h.seatById(nominatorId);
      if (!nominator) return [];
      const k = dayKill(ctx, nominator);
      return [
        ...k.hints,
        {
          level: 'info',
          text: `${amigo.name} is the Gnome's amigo: the Gnome may kill ${nominator.name} — only if they speak up before voting. Don't prompt them. The vote still happens.`,
          effects: k.effects,
          action: k.effects.length ? `${nominator.name} dies` : undefined,
        },
      ];
    },
    tips: ['Announce the amigo publicly as soon as the Gnome enters play. The Gnome never wakes at night.'],
  },
];

function baristaStep() {
  return {
    choose: { ...choosePlayers(1, 'Who does the Barista affect?'), yesNo: { prompt: 'Which effect?', yes: 'Sober & healthy', no: 'Acts twice' } },
    info: (ctx: RuleCtx, c: StepChoice) => {
      const t = target(ctx, c);
      if (!t || c.yes === undefined) return null;
      const text = c.yes ? 'Until dusk you are sober, healthy and get true info' : 'Until dusk your ability works twice';
      return { headline: `Wake ${t.name}: “${text}”`, cards: [{ kind: 'custom' as const, text }] };
    },
    resolve: (ctx: RuleCtx, c: StepChoice): Effect[] => {
      const t = target(ctx, c);
      if (!t || c.yes === undefined || isImpaired(ctx)) return [];
      return [
        { type: 'removeReminder', source: 'barista' },
        { type: 'reminder', seatId: t.id, source: 'barista', label: c.yes ? 'Sober & Healthy' : 'Acts Twice' },
      ];
    },
    hints: (ctx: RuleCtx, c: StepChoice): Hint[] => {
      const t = target(ctx, c);
      if (!t) return [];
      if (c.yes === undefined) return [{ level: 'info', text: 'Pick the effect: sober & healthy, or ability works twice.' }];
      if (isImpaired(ctx)) return [impairedNote(ctx, 'tell the player anything, but nothing changes.')];
      const out: Hint[] = [];
      if (c.yes && ctx.h.isDrunkOrPoisoned(t)) out.push({ level: 'rule', text: `${t.name} is sober & healthy until dusk: ignore their drunk/poisoned markers and give TRUE info (even with the Vortox).` });
      if (!c.yes) out.push({ level: 'rule', text: `Run ${t.name}'s ability twice tonight (twice tomorrow if it is a day ability).` });
      return out;
    },
  };
}

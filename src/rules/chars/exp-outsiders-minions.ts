import { OFFICIAL } from '../../engine/data';
// Experimental Outsiders & Minions.
import type { Card, Seat, StepChoice } from '../../engine/types';
import type { AbilityRules, Effect, Hint, NightAction, RuleCtx } from '../types';
import { aliveOnly, choosePlayers, isImpaired, notSelf, protections, target } from '../common';

// ---------------------------------------------------------------------------
// Local helpers

const me = (ctx: RuleCtx) => ctx.seat!;
const name = (s: Seat | undefined | null) => s?.name ?? '?';
const isTeamOf = (ctx: RuleCtx, s: Seat, ...teams: string[]) => teams.includes(ctx.h.team(s) ?? '');
/** Today's day number while it is day (night N follows day N-1). */
const dayNo = (ctx: RuleCtx) => (ctx.game.phase.kind === 'day' ? ctx.game.phase.n : ctx.n);

/** Good characters on the script that nobody holds. */
function goodNotInPlay(ctx: RuleCtx): string[] {
  return [...ctx.h.notInPlay('townsfolk'), ...ctx.h.notInPlay('outsider')];
}

/** First `n` good not-in-play characters, avoiding `avoid` (deterministic). */
function suggestBluffs(ctx: RuleCtx, n: number, avoid: string[] = [], offset = 0): string[] {
  const perceived = new Set(ctx.game.seats.map((s) => s.perceived).filter(Boolean) as string[]);
  const pool = goodNotInPlay(ctx).filter((c) => !avoid.includes(c) && !perceived.has(c) && c !== 'drunk');
  if (!pool.length) return [];
  const out: string[] = [];
  for (let i = 0; i < Math.min(n, pool.length); i++) out.push(pool[(offset + i) % pool.length]);
  return out;
}

/** Did the seat die during the previous day or this night (applied or queued)? */
function diedTodayOrTonight(ctx: RuleCtx, s: Seat): boolean {
  if (ctx.h.diedTonight().some((x) => x.id === s.id)) return true;
  return ctx.game.deaths.some((d) => d.seatId === s.id && ((d.phase === 'day' && d.n === ctx.n - 1) || (d.phase === 'night' && d.n === ctx.n)));
}

function misregisterNote(ctx: RuleCtx, s: Seat): Hint[] {
  const m = ctx.h.misregistration(s);
  return m ? [{ level: 'info', source: s.character ?? undefined, text: `${s.name}: ${m}` }] : [];
}

function impairedHint(ctx: RuleCtx, what: string): Hint {
  return { level: 'warn', text: `${name(ctx.seat)} is drunk or poisoned — ${what}. (${ctx.h.impairments(me(ctx)).join('; ')})` };
}

const win = (winner: 'good' | 'evil', reason: string, text: string): Hint => ({
  level: 'win',
  text,
  effects: [{ type: 'win', winner, reason }],
  action: `${winner === 'good' ? 'Good' : 'Evil'} wins`,
});

const other = (a: 'good' | 'evil'): 'good' | 'evil' => (a === 'good' ? 'evil' : 'good');

/** Is a basic win condition met right now (no Demon alive / 2 players left)? Mirrors engine genericWin. */
function pendingBasicWin(ctx: RuleCtx): 'good' | 'evil' | null {
  const k = ctx.game.phase.kind;
  if (k === 'setup' || k === 'over') return null;
  const demons = ctx.h.demons();
  if (!demons.length) return null;
  if (!demons.some((d) => !d.dead)) return 'good';
  if (ctx.game.seats.filter((s) => !s.dead && !s.isTraveller).length <= 2) return 'evil';
  return null;
}

/** The nomination today that put `nominee` up, nominated by `nominator`. */
function nominatedToday(ctx: RuleCtx, nominator: string, nominee: string): boolean {
  return ctx.game.nominations.some((n) => n.day === dayNo(ctx) && n.nominator === nominator && n.nominee === nominee && !n.exile);
}

// ---------------------------------------------------------------------------
// Outsiders

const damselWake = (ctx: RuleCtx): true | string => {
  const c = ctx.game.memory[`choice:huntsman:night${ctx.n}`] as StepChoice | undefined;
  if (c?.targets.includes(me(ctx).id)) return true;
  return ctx.isFirstNight ? 'Minions are shown the Damsel during Minion Info' : 'Only if the Huntsman chose the Damsel tonight';
};
const damselHuntsman: NightAction = {
  wake: damselWake,
  choose: { characters: 1, characterPool: (ctx) => ctx.h.notInPlay('townsfolk'), prompt: 'Which not-in-play Townsfolk does the Damsel become?' },
  info: (ctx, c) => {
    const ch = c.characters[0];
    return {
      headline: ch ? `Show YOU ARE + the ${ctx.h.charName(ch)} token` : 'Choose a not-in-play Townsfolk',
      cards: ch ? [{ kind: 'youAre', characters: [ch] }] : [],
    };
  },
  resolve: (ctx, c) => (c.characters[0] ? [{ type: 'setCharacter', seatId: me(ctx).id, character: c.characters[0] }] : []),
  hints: () => [{ level: 'info', text: 'Only the Huntsman’s sobriety matters: a drunk or poisoned Damsel still changes.' }],
};

function damselPoisonedByJinx(ctx: RuleCtx): string | null {
  if (ctx.h.inPlay('spy')) return 'a Spy is (or has been) in play';
  if (ctx.h.inPlay('widow')) return 'a Widow is (or has been) in play';
  return null;
}

const OUTSIDERS: AbilityRules[] = [
  {
    id: 'damsel',
    firstNight: damselHuntsman,
    otherNight: damselHuntsman,
    evilInfo: (_ctx, step) =>
      step === 'minionInfo'
        ? [{ level: 'rule', text: 'Damsel in play: show each Minion the Damsel token (not who it is). The Marionette is not woken.', source: 'damsel' }]
        : [],
    day: [
      {
        id: 'damsel-guess',
        label: 'Minion guesses the Damsel',
        available: (ctx) => (ctx.h.hasReminder(me(ctx), 'damsel', 'Guess Used') ? 'The evil team already guessed' : true),
        choose: choosePlayers(1, 'Who did the Minion publicly guess as the Damsel?'),
        resolve: (ctx, c) => {
          const out: Effect[] = [{ type: 'reminder', seatId: me(ctx).id, source: 'damsel', label: 'Guess Used' }];
          const t = target(ctx, c);
          if (t?.id === me(ctx).id && !me(ctx).dead && !isImpaired(ctx) && !damselPoisonedByJinx(ctx))
            out.push({ type: 'win', winner: other(me(ctx).alignment), reason: `A Minion guessed the Damsel (${name(t)})` });
          return out;
        },
        hints: (ctx, c) => {
          const t = target(ctx, c);
          if (!t) return [{ level: 'info', text: 'Only a Minion’s guess counts, and the evil team gets ONE guess in total.' }];
          if (t.id !== me(ctx).id) return [{ level: 'info', text: `Wrong — ${t.name} is not the Damsel. Evil has no more guesses.` }];
          const jinx = damselPoisonedByJinx(ctx);
          if (jinx) return [{ level: 'warn', text: `Correct, but the Damsel is poisoned because ${jinx} — nothing happens.` }];
          if (me(ctx).dead) return [{ level: 'warn', text: `Correct, but ${t.name} (Damsel) is dead — their ability no longer works.` }];
          if (isImpaired(ctx)) return [impairedHint(ctx, 'the correct guess does nothing')];
          return [{ level: 'win', text: `Correct — ${t.name} is the Damsel. ${t.alignment === 'good' ? 'Evil' : 'Good'} wins.` }];
        },
      },
    ],
    tips: ['The evil team gets ONE guess in total, however many Minions there are.', 'With a Spy or Widow ever in play, the Damsel is poisoned.'],
  },
  {
    id: 'golem',
    onNominate: (ctx, nominator, nominee) => {
      const g = me(ctx);
      if (nominator !== g.id || g.dead) return [];
      if (ctx.h.hasReminder(g, 'golem', 'May Not Nominate'))
        return [{ level: 'warn', text: `${g.name} is the Golem and has already nominated — they may not nominate again.` }];
      const t = ctx.h.seatById(nominee);
      if (!t) return [];
      const spent: Effect = { type: 'reminder', seatId: g.id, source: 'golem', label: 'May Not Nominate' };
      if (isImpaired(ctx)) return [{ ...impairedHint(ctx, `${t.name} does not die, but the nomination is spent`), effects: [spent], action: 'Mark nomination used' }];
      if (isTeamOf(ctx, t, 'demon'))
        return [{ level: 'info', text: `${t.name} is the Demon — nobody dies. The Golem’s nomination is spent.`, effects: [spent], action: 'Mark nomination used' }];
      const prot = protections(ctx, t, 'day', 'golem');
      return [
        ...misregisterNote(ctx, t),
        ...prot,
        {
          level: 'rule',
          text: `Golem nominated ${t.name}, who is not the Demon — ${t.name} dies now (not an execution; the vote still happens).`,
          effects: [spent, { type: 'kill', seatId: t.id, cause: 'day', by: 'golem' }],
          action: `${t.name} dies`,
        },
      ];
    },
    tips: ['The Golem’s kill is not an execution: Saint, Virgin, Fearmonger and Devil’s Advocate do not apply.', 'A drunk or poisoned Golem still spends their one nomination.'],
  },
  {
    id: 'hatter',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => {
        if (ctx.h.aliveInPlay('legion') || ctx.h.inPlay('legion')) return 'Legion is in play — the Hatter has no ability';
        if (ctx.h.hasReminder(me(ctx), 'hatter', 'Tea Party Tonight') || diedTodayOrTonight(ctx, me(ctx))) return true;
        return 'The Hatter did not die today or tonight';
      },
      choose: {
        players: 15,
        minPlayers: 0,
        characters: 15,
        prompt: 'Who changes character, and to what? (pick players, then their new characters in the same order)',
        playerFilter: (ctx, s) => (s.character === 'marionette' ? 'The Marionette is never woken' : isTeamOf(ctx, s, 'minion', 'demon') ? null : 'Not a Minion or Demon'),
        characterPool: (ctx) => [...ctx.h.scriptCharacters('minion'), ...ctx.h.scriptCharacters('demon')],
      },
      info: () => ({
        headline: 'Wake the Minions & Demon: each may choose a new character of their own type',
        detail: 'For each changer show THIS CHARACTER SELECTED YOU + Hatter, then their new token.',
        cards: [{ kind: 'thisCharacterSelectedYou', characters: ['hatter'] }],
      }),
      resolve: (ctx, c) => {
        const out: Effect[] = [{ type: 'removeReminder', source: 'hatter', label: 'Tea Party Tonight' }];
        if (isImpaired(ctx)) return out;
        c.targets.forEach((id, i) => {
          const ch = c.characters[i];
          const s = ctx.h.seatById(id);
          // A Minion may only become a Minion, a Demon only a Demon.
          if (ch && s && ctx.char(ch)?.team === ctx.h.team(s)) out.push({ type: 'setCharacter', seatId: id, character: ch, keepAlignment: true });
        });
        return out;
      },
      hints: (ctx, c) => {
        const out: Hint[] = [];
        if (isImpaired(ctx)) out.push(impairedHint(ctx, 'if they were drunk or poisoned when they died, nobody may change'));
        if (c.targets.length !== c.characters.length && (c.targets.length || c.characters.length))
          out.push({ level: 'warn', text: 'Pick one new character per player, in the same order.' });
        const final = new Map<string, string>();
        for (const s of ctx.h.seats()) if (s.character && isTeamOf(ctx, s, 'minion', 'demon')) final.set(s.id, s.character);
        c.targets.forEach((id, i) => {
          const s = ctx.h.seatById(id);
          const ch = c.characters[i];
          if (!s || !ch) return;
          const want = ctx.char(ch)?.team;
          if (want !== ctx.h.team(s)) out.push({ level: 'warn', text: `${s.name} is a ${ctx.h.team(s)} — they must pick a ${ctx.h.team(s)} character (the ${ctx.h.charName(ch)} is ignored).` });
          final.set(id, ch);
        });
        const seen = new Set<string>();
        for (const ch of final.values()) {
          if (seen.has(ch)) out.push({ level: 'warn', text: `Two players would be the ${ctx.h.charName(ch)} — shake your head at the later chooser.` });
          seen.add(ch);
        }
        if (c.characters.includes('lilmonsta')) out.push({ level: 'rule', source: 'lilmonsta', text: 'Demon chose Lil’ Monsta: they also choose a Minion to become.' });
        if (c.characters.some((ch) => ctx.char(ch)?.team === 'demon') && c.targets.length)
          out.push({ level: 'info', text: 'A new Demon acts at its own place in tonight’s night order if its ability allows.' });
        return out;
      },
    },
    onDeath: (ctx, deadId) =>
      deadId === me(ctx).id
        ? [
            {
              level: 'rule',
              text: `The Hatter died${isImpaired(ctx) ? ' (drunk or poisoned — no tea party)' : ''}: tonight the Minions & Demon may choose new characters.`,
              effects: isImpaired(ctx) ? [] : [{ type: 'reminder', seatId: me(ctx).id, source: 'hatter', label: 'Tea Party Tonight' }],
              action: isImpaired(ctx) ? undefined : 'Mark Tea Party Tonight',
            },
          ]
        : [],
    tips: ['Duplicates: the LATER chooser must pick again, even if they wanted to stay.', 'A Hatter who died drunk or poisoned gives no tea party.'],
  },
  {
    id: 'heretic',
    worksWhenDead: true,
    check: (ctx) => {
      const out: Hint[] = [];
      if (ctx.game.phase.kind === 'setup') {
        const jinxed = ['baron', 'godfather', 'lleech', 'pithag', 'spy', 'widow'].filter((c) => ctx.h.inPlay(c));
        if (jinxed.length) out.push({ level: 'warn', text: `Heretic jinx: the Heretic can’t be in play with the ${jinxed.map((c) => ctx.h.charName(c)).join(' / ')}.` });
        return out;
      }
      if (pendingBasicWin(ctx) && isImpaired(ctx)) out.push({ level: 'info', text: 'The Heretic is drunk or poisoned — results are NOT inverted.' });
      return out;
    },
    // The engine's generic win hint (no Demon / 2 left) is inverted here.
    modifyWin: (ctx, w) => {
      // Another ability already turned this into "no win yet" (Scarlet Woman, Mastermind...).
      if (isImpaired(ctx) || w.hint.level !== 'win') return undefined;
      return win(other(w.winner), 'Heretic: the result is inverted', `Heretic in play: ${w.winner} would win, so ${other(w.winner)} wins instead. Apply this last, after every other ability.`);
    },
    tips: ['Apply the Heretic as the very last step of every win check — including Saint, Damsel, Goblin and Fearmonger wins.', 'Works while dead; suppressed while drunk or poisoned.'],
  },
  {
    id: 'hermit',
    // Every Outsider ability on the script (the Drunk's and Lunatic's are delusions, not abilities to run).
    actsAs: (ctx) => ctx.h.scriptCharacters('outsider').filter((c) => !['hermit', 'drunk', 'lunatic'].includes(c)),
    tips: [
      'Decide during setup whether the Hermit removes an Outsider ([-0 or -1 Outsider]).',
      'The Hermit has every Outsider ability on the script — wake them at those steps, using their 1/2/3 reminders when the real Outsider is in play.',
    ],
    check: (ctx) => {
      if (ctx.game.phase.kind !== 'setup') return [];
      const outs = ctx.h.scriptCharacters('outsider').filter((c) => c !== 'hermit');
      return outs.length ? [{ level: 'info', text: `The Hermit has the abilities of: ${outs.map((c) => ctx.h.charName(c)).join(', ')}.` }] : [];
    },
  },
  ogre(),
  {
    id: 'plaguedoctor',
    worksWhenDead: true,
    firstNight: plagueStep(),
    otherNight: plagueStep(),
    tips: ['Choose usually a not-in-play Minion and keep it secret forever.', 'A Plague Doctor who died drunk or poisoned gives you nothing.'],
  },
  {
    id: 'politician',
    worksWhenDead: true,
    check: (ctx) => {
      const w = pendingBasicWin(ctx);
      if (!w || me(ctx).alignment === w) return [];
      return [{ level: 'info', text: `Politician: if ${me(ctx).name} was the player most responsible for their team losing, they change alignment and win.` }];
    },
    tips: ['Decide only at the end of the game, and say so when you announce the result.'],
  },
  {
    id: 'puzzlemaster',
    setup: [
      {
        id: 'puzzlemaster-drunk',
        label: 'Choose the player the Puzzlemaster makes drunk',
        choose: choosePlayers(1, 'Who is drunk because of the Puzzlemaster? (may be the Puzzlemaster)'),
        suggest: (ctx) => {
          const s = ctx.h.pick(ctx.h.seats().filter((x) => !x.isTraveller));
          return s ? { targets: [s.id], characters: [] } : null;
        },
        resolve: (_ctx, c) => [{ type: 'removeReminder', source: 'puzzlemaster', label: 'Drunk' }, ...c.targets.map((id): Effect => ({ type: 'reminder', seatId: id, source: 'puzzlemaster', label: 'Drunk' }))],
        done: (ctx) => ctx.h.withReminder('puzzlemaster', 'Drunk').length > 0,
      },
    ],
    day: [
      {
        id: 'puzzlemaster-guess',
        label: 'Puzzlemaster guess',
        available: (ctx) => (ctx.h.hasReminder(me(ctx), 'puzzlemaster', 'Guess Used') ? 'Already guessed' : me(ctx).dead ? 'Dead' : true),
        choose: choosePlayers(1, 'Who does the Puzzlemaster guess is drunk?'),
        resolve: (ctx) => [{ type: 'reminder', seatId: me(ctx).id, source: 'puzzlemaster', label: 'Guess Used' }],
        hints: (ctx, c) => {
          const t = target(ctx, c);
          if (!t) return [];
          const right = ctx.h.hasReminder(t, 'puzzlemaster', 'Drunk');
          const demon = ctx.h.demons().find((d) => !d.dead) ?? ctx.h.demons()[0];
          const out: Hint[] = [];
          if (isImpaired(ctx)) out.push(impairedHint(ctx, 'you may give false information either way'));
          if (right) out.push({ level: 'rule', text: `Correct — tell ${me(ctx).name} the Demon is ${name(demon)}.` });
          else {
            const wrong = ctx.h.seats().find((s) => s.id !== demon?.id && s.id !== me(ctx).id);
            out.push({ level: 'rule', text: `Wrong — ${t.name} is not drunk. Name a player who is NOT the Demon (e.g. ${name(wrong)}).` });
          }
          return out;
        },
      },
    ],
    tips: ['The Puzzlemaster’s drunk player stays drunk even after the Puzzlemaster dies.'],
  },
  {
    id: 'snitch',
    firstNight: snitchStep(),
    otherNight: snitchStep(),
    evilInfo: (ctx, step) => {
      const mar = ctx.h.holders('marionette')[0];
      if (step === 'minionInfo') return [{ level: 'rule', text: 'Snitch in play: each Minion gets 3 bluffs of their own in the Snitch step.' }];
      return mar ? [{ level: 'rule', text: `Snitch + Marionette: ${mar.name} gets no bluffs — give the Demon 3 extra bluffs instead.` }] : [];
    },
    tips: ['Each Minion may get different bluffs.', 'If the Snitch is drunk or poisoned, the Minions get no bluffs.'],
  },
  {
    id: 'zealot',
    onNominate: (ctx) => {
      const z = me(ctx);
      if (z.dead || ctx.h.aliveCount() < 5) return [];
      if (isImpaired(ctx)) return [{ level: 'info', text: `${z.name} is the Zealot but drunk or poisoned — they need not vote. (${ctx.h.impairments(z).join('; ')})` }];
      return [{ level: 'rule', text: `${z.name} is the Zealot: with ${ctx.h.aliveCount()} players alive they MUST vote for this nomination.` }];
    },
    onVoteClosed: (ctx, n) => {
      const z = me(ctx);
      if (n.exile || z.dead || isImpaired(ctx) || ctx.h.aliveCount() < 5 || n.votes.includes(z.id)) return [];
      return [{ level: 'warn', text: `${z.name} (Zealot) did not vote for ${ctx.h.name(n.nominee)} — with ${ctx.h.aliveCount()} alive they must. Remind them (your call whether to recount).` }];
    },
    tips: ['Remind the Zealot at the table rather than penalising them.', 'The obligation lapses once fewer than 5 players are alive.'],
  },
];

function ogre(): AbilityRules {
  const step = (): NightAction => ({
    wake: (ctx) => (ctx.h.mem(`ogre:friend:${me(ctx).id}`) ? 'Already chose a Friend' : true),
    choose: choosePlayers(1, 'Who does the Ogre choose (not themself)?', notSelf),
    resolve: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      const evil = ctx.h.isEvil(t) || t.character === 'spy';
      const becomes = evil || ctx.h.isEvil(me(ctx)) ? 'evil' : 'good';
      return [
        { type: 'reminder', seatId: t.id, source: 'ogre', label: 'Friend' },
        { type: 'setAlignment', seatId: me(ctx).id, alignment: becomes },
        { type: 'memory', key: `ogre:friend:${me(ctx).id}`, value: t.id },
      ];
    },
    hints: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [{ level: 'info', text: 'Works even if the Ogre is drunk or poisoned. Give no signal.' }];
      const out: Hint[] = [];
      if (t.character === 'recluse')
        out.push({ level: 'warn', source: 'recluse', text: `${t.name} is the Recluse: if they register as evil, the Ogre becomes evil AND learns it (show YOU ARE + thumbs down).`, effects: [{ type: 'setAlignment', seatId: me(ctx).id, alignment: 'evil' }], action: 'Ogre becomes evil' });
      if (t.character === 'spy') out.push({ level: 'rule', source: 'spy', text: 'The Spy registers as evil to the Ogre — the Ogre becomes evil.' });
      if (ctx.h.isEvil(me(ctx)) && !ctx.h.isEvil(t)) out.push({ level: 'rule', text: 'This Ogre is already evil (Pit-Hag): they can’t turn good by their own ability.' });
      out.push({ level: 'info', text: `The Ogre becomes ${ctx.h.isEvil(t) || t.character === 'spy' || ctx.h.isEvil(me(ctx)) ? 'EVIL' : 'good'} — give no signal.` });
      return out;
    },
  });
  return {
    id: 'ogre',
    firstNight: step(),
    otherNight: { ...step(), wake: (ctx) => (ctx.h.mem(`ogre:friend:${me(ctx).id}`) || ctx.h.withReminder('ogre', 'Friend').length ? 'Already chose a Friend' : true) },
    tips: ['The Ogre never learns their alignment (except via the Recluse jinx).', 'Works even if drunk or poisoned.'],
  };
}

const PLAGUE_JINX: Record<string, string> = {
  baron: 'Baron: up to two players become Outsiders.',
  boomdandy: 'Boomdandy: a player becomes the Boomdandy.',
  eviltwin: 'Evil Twin: a player becomes the Evil Twin.',
  fearmonger: 'Fearmonger: a Minion gains it, and learns this.',
  goblin: 'Goblin: a Minion gains it, and learns this.',
  marionette: 'Marionette: one of the Demon’s good neighbours becomes the Marionette.',
  scarletwoman: 'Scarlet Woman: a Minion gains it, and learns this.',
  spy: 'Spy: a Minion gains it, and learns this.',
  wraith: 'Wraith: a Minion gains it, and learns this.',
};

function plagueStep(): NightAction {
  return {
    wake: (ctx) => {
      if (!me(ctx).dead) return 'The Plague Doctor is alive';
      if (ctx.h.hasReminder(me(ctx), 'plaguedoctor', 'Storyteller Ability') || ctx.h.mem('plaguedoctor:ability')) return 'Already gained a Minion ability';
      return true;
    },
    choose: { characters: 1, characterPool: (ctx) => ctx.h.scriptCharacters('minion'), prompt: 'Which Minion ability does the Storyteller gain?' },
    info: (ctx, c) => ({
      headline: c.characters[0] ? `You now have the ${ctx.h.charName(c.characters[0])} ability — tell no one` : 'Choose a Minion ability (usually not in play)',
    }),
    resolve: (ctx, c) => {
      // Died drunk or poisoned: the Storyteller gains nothing (and the step is not offered again).
      if (isImpaired(ctx)) return [{ type: 'memory', key: 'plaguedoctor:ability', value: 'none' }];
      return c.characters[0]
        ? [
            { type: 'reminder', seatId: me(ctx).id, source: 'plaguedoctor', label: 'Storyteller Ability' },
            { type: 'memory', key: 'plaguedoctor:ability', value: c.characters[0] },
          ]
        : [];
    },
    hints: (ctx, c) => {
      const out: Hint[] = [];
      const ch = c.characters[0];
      if (ch && PLAGUE_JINX[ch]) out.push({ level: 'rule', source: ch, text: `Plague Doctor jinx — ${PLAGUE_JINX[ch]}` });
      if (ch && ctx.h.inPlay(ch)) out.push({ level: 'info', text: `The ${ctx.h.charName(ch)} is already in play.` });
      if (isImpaired(ctx)) out.push(impairedHint(ctx, 'you gain NO Minion ability (confirming records that)'));
      else out.push({ level: 'info', text: 'If the Plague Doctor was drunk or poisoned when they died, you gain nothing.' });
      return out;
    },
  };
}

function snitchStep(): NightAction {
  const owed = (ctx: RuleCtx) => ctx.h.minions().filter((m) => m.character !== 'marionette' && !ctx.h.mem(`snitch:bluffs:${m.id}`));
  return {
    wake: (ctx) => (owed(ctx).length ? true : ctx.isFirstNight ? 'No Minions to give bluffs' : 'No Minion is owed bluffs'),
    info: (ctx) => {
      const ms = owed(ctx);
      const avoid = ctx.game.bluffs.filter(Boolean) as string[];
      const cards: Card[] = ms.map((m, i) => ({ kind: 'bluffs', characters: suggestBluffs(ctx, 3, avoid, i * 3), players: [m.id], text: `For ${m.name}` }));
      const cav = isImpaired(ctx) ? [impairedHint(ctx, 'the Minions get NO bluffs')] : [];
      return {
        headline: `Wake ${ms.map((m) => m.name).join(', then ')}: show THESE CHARACTERS ARE NOT IN PLAY + 3 tokens each`,
        detail: 'Each Minion may get different bluffs. The Marionette never wakes.',
        cards,
        caveats: cav,
      };
    },
    resolve: (ctx) => owed(ctx).map((m): Effect => ({ type: 'memory', key: `snitch:bluffs:${m.id}`, value: true })),
  };
}

// ---------------------------------------------------------------------------
// Minions

const BOFFIN_BANNED = ['drunk', 'heretic', 'ogre', 'politician'];
// Any not-in-play good character, on the script or not; script ones first.
const boffinPool = (ctx: RuleCtx) => {
  const inPlay = new Set(ctx.game.seats.map((s) => s.character));
  const offScript = Object.values(OFFICIAL)
    .filter((c) => (c.team === 'townsfolk' || c.team === 'outsider') && !inPlay.has(c.id) && !ctx.game.script.characters.includes(c.id))
    .map((c) => c.id);
  return [...goodNotInPlay(ctx), ...offScript].filter((c) => !BOFFIN_BANNED.includes(c));
};
const boffinAbility = (ctx: RuleCtx) => ctx.h.mem<string>(`boffin:ability:${me(ctx).id}`) ?? ctx.h.mem<string>('boffin:ability');
function boffinEffects(ctx: RuleCtx, ch: string): Effect[] {
  const out: Effect[] = [
    { type: 'memory', key: 'boffin:ability', value: ch },
    { type: 'memory', key: `boffin:ability:${me(ctx).id}`, value: ch },
    { type: 'removeReminder', source: 'boffin', label: 'Demon Has This Ability' },
    { type: 'log', text: `Boffin: the Demon${ctx.h.demons().length ? ` (${ctx.h.demons().map((d) => d.name).join(', ')})` : ''} has the ${ctx.h.charName(ch)} ability` },
  ];
  for (const d of ctx.h.demons()) out.push({ type: 'reminder', seatId: d.id, source: 'boffin', label: 'Demon Has This Ability' });
  return out;
}

function fearStep(): NightAction {
  return {
    choose: choosePlayers(1, 'Who does the Fearmonger choose?'),
    resolve: (ctx, c) => {
      if (isImpaired(ctx) || !c.targets[0]) return [];
      return [{ type: 'removeReminder', source: 'fearmonger', label: 'Fear' }, { type: 'reminder', seatId: c.targets[0], source: 'fearmonger', label: 'Fear' }];
    },
    hints: (ctx, c) => {
      const t = target(ctx, c);
      const out: Hint[] = [];
      if (isImpaired(ctx)) out.push(impairedHint(ctx, 'the Fear does not move'));
      if (t) {
        const prev = ctx.h.withReminder('fearmonger', 'Fear')[0];
        if (prev?.id === t.id) out.push({ level: 'info', text: `Same player as before — make no announcement.` });
        else out.push({ level: 'rule', text: 'Announce at dawn: “The Fearmonger has chosen a player.”' });
      }
      const viz = ctx.h.holders('vizier').find((v) => !v.dead);
      if (viz) out.push({ level: 'rule', source: 'vizier', text: `Vizier jinx: wake ${viz.name} too — they learn who was chosen and can’t immediately execute them.` });
      return out;
    },
  };
}

function harpyStep(): NightAction {
  return {
    choose: choosePlayers(2, 'Who does the Harpy choose? (1st = mad, 2nd = “evil”)', (_ctx, s, picked) => (picked.some((p) => p.id === s.id) ? 'Already picked' : null)),
    info: (ctx, c) => {
      const [a, b] = [target(ctx, c, 0), target(ctx, c, 1)];
      if (!a || !b) return null;
      return {
        headline: `Wake ${a.name}: show THIS CHARACTER SELECTED YOU + Harpy, then point at ${b.name}`,
        detail: `Tomorrow ${a.name} must be mad that ${b.name} is evil, or one or both might die.`,
        cards: [{ kind: 'thisCharacterSelectedYou', characters: ['harpy'], players: [b.id] }],
        shownTo: [{ seatId: a.id, card: { kind: 'thisCharacterSelectedYou', characters: ['harpy'], players: [b.id] } }],
      };
    },
    resolve: (ctx, c) => {
      if (isImpaired(ctx) || c.targets.length < 2) return [];
      return [
        { type: 'removeReminder', source: 'harpy', label: 'Mad' },
        { type: 'removeReminder', source: 'harpy', label: '2nd' },
        { type: 'reminder', seatId: c.targets[0], source: 'harpy', label: 'Mad' },
        { type: 'reminder', seatId: c.targets[1], source: 'harpy', label: '2nd' },
      ];
    },
    hints: (ctx) => (isImpaired(ctx) ? [impairedHint(ctx, 'still wake the 1st player, but nobody is mad and nobody dies for it')] : []),
  };
}

function summonerNight(first: boolean): NightAction {
  return {
    wake: (ctx) => (ctx.h.hasReminder(me(ctx), 'summoner', 'No Ability') || ctx.h.mem(`summoner:done:${me(ctx).id}`) ? 'Already summoned a Demon' : true),
    choose: first
      ? undefined
      : {
          players: 1,
          minPlayers: 0,
          characters: 1,
          characterPool: (ctx) => ctx.h.scriptCharacters('demon'),
          prompt: 'Night 3: who becomes which Demon?',
        },
    info: (ctx, c) => {
      if (first) {
        // No Demon yet: the Summoner gets the bluffs chosen before the game (stable, re-showable).
        const set = ctx.game.bluffs.filter(Boolean) as string[];
        const bluffs = set.length >= 3 ? set : [...set, ...suggestBluffs(ctx, 3 - set.length, set)];
        return { headline: 'Show THESE CHARACTERS ARE NOT IN PLAY + 3 good tokens', cards: [{ kind: 'bluffs', characters: bluffs }], caveats: [] };
      }
      if (!summonNow(ctx)) return { headline: `Change the Summoner reminder to Night ${Math.min(ctx.n, 3)} — the Summoner does not wake` };
      const t = target(ctx, c);
      const d = c.characters[0];
      if (!t || !d) return { headline: 'Wake the Summoner: they point to a player and choose a Demon' };
      return {
        headline: `Wake ${t.name}: show YOU ARE + the ${ctx.h.charName(d)} token, thumbs down`,
        detail: 'The new Demon does not learn the Minions, nor they the Demon.',
        cards: [{ kind: 'youAre', characters: [d] }, { kind: 'youAreEvil' }],
      };
    },
    resolve: (ctx, c) => {
      const out: Effect[] = [{ type: 'removeReminder', seatId: me(ctx).id, source: 'summoner' }];
      if (first) return [...out, { type: 'reminder', seatId: me(ctx).id, source: 'summoner', label: 'Night 1' }];
      if (!summonNow(ctx)) return [...out, { type: 'reminder', seatId: me(ctx).id, source: 'summoner', label: `Night ${Math.min(ctx.n, 3)}` }];
      const t = target(ctx, c);
      const d = c.characters[0];
      if (!t || !d || summonerBlocked(ctx)) return [...out, { type: 'reminder', seatId: me(ctx).id, source: 'summoner', label: `Night ${Math.min(ctx.n, 3)}` }];
      return [
        ...out,
        { type: 'reminder', seatId: me(ctx).id, source: 'summoner', label: 'No Ability' },
        { type: 'memory', key: `summoner:done:${me(ctx).id}`, value: true },
        { type: 'setCharacter', seatId: t.id, character: d },
        { type: 'setAlignment', seatId: t.id, alignment: 'evil' },
      ];
    },
    hints: (ctx, c) => {
      const out: Hint[] = [];
      if (first) return out;
      if (ctx.n === 2 && ctx.h.scriptCharacters('demon').includes('pukka'))
        out.push({ level: 'info', source: 'pukka', text: 'Jinx: the Summoner may summon a Pukka tonight (night 2) instead of night 3.' });
      if (!summonNow(ctx)) return out;
      if (isImpaired(ctx) && !summonerBlocked(ctx))
        out.push({ level: 'rule', source: 'courtier', text: 'Courtier jinx: the Courtier’s drunk Summoner has no ability, so YOU have the Summoner ability — choose the player and Demon as normal.' });
      if (summonerBlocked(ctx)) {
        out.push(win('good', 'The Summoner could not create a Demon', `${me(ctx).name} (Summoner) is drunk or poisoned on night 3 — no Demon can be created: good wins.`));
        return out;
      }
      const t = target(ctx, c);
      const d = c.characters[0];
      if (d === 'pukka' && ctx.n < 2) out.push({ level: 'warn', text: 'Pukka can be summoned from night 2.' });
      if (t?.dead && d === 'zombuul') out.push({ level: 'info', source: 'zombuul', text: 'Jinx: a dead player summoned into the Zombuul has already “died once”.' });
      if (d === 'legion') out.push({ level: 'rule', source: 'legion', text: 'Jinx: if Legion is summoned, all evil players become Legion.' });
      if (d === 'lordoftyphon') out.push({ level: 'rule', source: 'lordoftyphon', text: 'Jinx: the Lord of Typhon must neighbour a Minion & their other neighbour becomes an evil Minion.' });
      if (t && ctx.h.demons().some((x) => !x.dead && x.id !== t.id)) out.push({ level: 'warn', text: 'This creates a second living Demon — deaths tonight are arbitrary.' });
      if (ctx.h.aliveInPlay('poppygrower')) out.push({ level: 'info', source: 'poppygrower', text: 'Jinx: with the Poppy Grower alive, the Summoner chooses the Demon but you choose the player.' });
      if (t && d) out.push({ level: 'info', text: `${t.name} acts tonight as the ${ctx.h.charName(d)} if their ability allows.` });
      return out;
    },
  };
}
/** Courtier jinx: a living Summoner made drunk by the Courtier has no ability, so the Storyteller has it and summons as normal. */
const summonerBlocked = (ctx: RuleCtx) => isImpaired(ctx) && !ctx.h.hasReminder(me(ctx), 'courtier');
const summonNow = (ctx: RuleCtx) => ctx.n >= 3 || (ctx.n === 2 && ctx.h.scriptCharacters('demon').includes('pukka'));

function widowStep(): NightAction {
  return {
    wake: (ctx) => (ctx.h.mem(`widow:done:${me(ctx).id}`) ? 'Already saw the Grimoire' : true),
    choose: {
      players: 2,
      minPlayers: 1,
      prompt: 'Who does the Widow poison? Then pick the good player who learns a Widow is in play.',
      playerFilter: (ctx, s, picked) => (picked.length === 1 && !ctx.h.isGood(s) ? 'The Know player must be good' : null),
    },
    info: (ctx, c) => {
      const know = target(ctx, c, 1);
      const poppy = ctx.h.aliveInPlay('poppygrower');
      return {
        headline: `${poppy ? 'Do NOT show the Grimoire (Poppy Grower jinx) — just take their choice' : 'Show the Grimoire for as long as needed'}${know ? `, then wake ${know.name} and show the Widow token` : ''}`,
        detail: !poppy && ctx.h.inPlay('magician') ? 'Magician jinx: remove the Demon’s and Magician’s tokens before showing the Grimoire.' : undefined,
        cards: know ? [{ kind: 'characters', characters: ['widow'], players: [know.id], text: 'A Widow is in play' }] : [],
        shownTo: know ? [{ seatId: know.id, card: { kind: 'characters', characters: ['widow'], text: 'A Widow is in play' } }] : [],
      };
    },
    resolve: (ctx, c) => {
      const out: Effect[] = [{ type: 'memory', key: `widow:done:${me(ctx).id}`, value: true }];
      const [p, k] = [c.targets[0], c.targets[1]];
      if (p && !isImpaired(ctx)) out.push({ type: 'reminder', seatId: p, source: 'widow', label: 'Poisoned' });
      if (k) out.push({ type: 'reminder', seatId: k, source: 'widow', label: 'Know' });
      return out;
    },
    hints: (ctx) => {
      const out: Hint[] = [];
      if (isImpaired(ctx)) out.push(impairedHint(ctx, 'their choice poisons nobody'));
      if (ctx.h.aliveInPlay('poppygrower')) out.push({ level: 'rule', source: 'poppygrower', text: 'Jinx: with the Poppy Grower holding their ability, the Widow does not see the Grimoire.' });
      if (ctx.h.holders('widow').length > 1) out.push({ level: 'info', text: 'Cover the other Widow’s Know token.' });
      if (ctx.h.inPlay('damsel')) out.push({ level: 'info', source: 'damsel', text: 'Jinx: with a Widow in play, the Damsel is poisoned.' });
      return out;
    },
  };
}

const MINIONS: AbilityRules[] = [
  {
    id: 'boffin',
    setup: [
      {
        id: 'boffin-ability',
        label: 'Choose the good ability the Demon has (Boffin)',
        choose: { characters: 1, characterPool: boffinPool, prompt: 'Which not-in-play good ability does the Demon have?' },
        suggest: (ctx) => {
          const c = ctx.h.pick(boffinPool(ctx));
          return c ? { targets: [], characters: [c] } : null;
        },
        resolve: (ctx, c) => (c.characters[0] ? boffinEffects(ctx, c.characters[0]) : []),
        done: (ctx) => !!boffinAbility(ctx),
      },
    ],
    firstNight: {
      choose: { characters: 1, characterPool: boffinPool, prompt: 'Which good ability does the Demon have?' },
      // The ability chosen at setup is preselected.
      suggest: (ctx) => {
        const ab = boffinAbility(ctx);
        return ab ? { targets: [], characters: [ab] } : null;
      },
      info: (ctx, c) => {
        const ab = c.characters[0] ?? boffinAbility(ctx);
        const demon = ctx.h.demons()[0];
        return {
          headline: `Wake ${me(ctx).name} & ${name(demon)}: show THIS CHARACTER SELECTED YOU + Boffin${ab ? `, then the ${ctx.h.charName(ab)} token` : ''}`,
          cards: [{ kind: 'thisCharacterSelectedYou', characters: ['boffin'] }, ...(ab ? [{ kind: 'characters', characters: [ab] } as Card] : [])],
        };
      },
      resolve: (ctx, c) => {
        const ab = c.characters[0] ?? boffinAbility(ctx);
        return ab && ab !== boffinAbility(ctx) ? boffinEffects(ctx, ab) : [];
      },
      hints: (ctx, c) => {
        const ab = c.characters[0] ?? boffinAbility(ctx);
        const out: Hint[] = [];
        if (ab && BOFFIN_BANNED.includes(ab)) out.push({ level: 'warn', text: `Jinx: the Demon cannot have the ${ctx.h.charName(ab)} ability.` });
        if (ab === 'cultleader' || ab === 'goon') out.push({ level: 'info', text: `Jinx: the Demon can’t turn good due to the ${ctx.h.charName(ab)} ability.` });
        if (ab === 'alchemist' || ctx.h.inPlay('alchemist')) out.push({ level: 'info', source: 'alchemist', text: 'Jinx: an Alchemist-Boffin doesn’t learn which ability the Demon has.' });
        if (ab) out.push({ level: 'info', text: `The Demon's ${ctx.h.charName(ab)} ability appears on the night sheet at its own position.` });
        if (isImpaired(ctx)) out.push(impairedHint(ctx, 'the Demon loses the good ability while the Boffin is'));
        return out;
      },
    },
    // The Demon has the ability while the Boffin is alive and sober (the Demon's own state doesn't matter).
    grants: (ctx) => {
      const ab = boffinAbility(ctx);
      if (!ab || !ctx.seat || ctx.seat.dead || isImpaired(ctx)) return [];
      return ctx.h.demons().map((d) => ({ seatId: d.id, character: ab }));
    },
    check: (ctx) => {
      const ab = boffinAbility(ctx);
      if (!ab || ctx.game.phase.kind === 'setup') return [];
      if (me(ctx).dead) return [{ level: 'info', text: `The Boffin is dead — the Demon no longer has the ${ctx.h.charName(ab)} ability.` }];
      if (isImpaired(ctx)) return [{ level: 'info', text: `The Boffin is drunk or poisoned — the Demon has no ${ctx.h.charName(ab)} ability for now.` }];
      return [];
    },
    tips: ['The Demon keeps the ability even if the Demon is drunk or poisoned — only the Boffin’s state matters.', 'Never give the Drunk, Heretic, Ogre or Politician ability.'],
  },
  {
    id: 'boomdandy',
    onExecute: (ctx, executedId) => {
      if (executedId !== me(ctx).id) return [];
      if (isImpaired(ctx)) return [impairedHint(ctx, 'they do not explode')];
      return [{ level: 'rule', text: `${me(ctx).name} is the Boomdandy: all but 3 players die NOW (use “Boomdandy explodes”), then count down 10 to 1.` }];
    },
    day: [
      {
        id: 'boomdandy-explode',
        label: 'Boomdandy explodes',
        available: (ctx) => (ctx.h.hasReminder(me(ctx), 'boomdandy', 'Exploded') ? 'Already exploded' : ctx.h.executedOn(dayNo(ctx))?.id === me(ctx).id ? true : 'Only after the Boomdandy is executed'),
        choose: { players: 3, minPlayers: 0, prompt: 'Which 3 players survive?', playerFilter: aliveOnly },
        resolve: (ctx, c) => {
          const out: Effect[] = [{ type: 'reminder', seatId: me(ctx).id, source: 'boomdandy', label: 'Exploded' }];
          const keep = new Set(c.targets);
          if (keep.size === 0 && ctx.h.alive().length > 3) return out;
          for (const s of ctx.h.alive()) if (!keep.has(s.id) && s.id !== me(ctx).id) out.push({ type: 'kill', seatId: s.id, cause: 'day', by: 'boomdandy' });
          return out;
        },
        hints: (ctx) => [
          { level: 'rule', text: 'Count down from 10 out loud; on 1 everyone points. The player with the most fingers dies (a tie: nobody). Use “Boomdandy countdown”.' },
          ...(ctx.h.alive().length <= 3 ? [{ level: 'info', text: '3 or fewer players are alive — nobody dies from the explosion.' } as Hint] : []),
        ],
      },
      {
        id: 'boomdandy-countdown',
        label: 'Boomdandy countdown',
        available: (ctx) => (!ctx.h.hasReminder(me(ctx), 'boomdandy', 'Exploded') ? 'The Boomdandy has not exploded' : ctx.h.mem(`boomdandy:countdown:${me(ctx).id}`) ? 'Already done' : true),
        choose: { players: 1, minPlayers: 0, prompt: 'Who had the most fingers pointed at them? (none = tie)', playerFilter: aliveOnly },
        resolve: (ctx, c) => [
          { type: 'memory', key: `boomdandy:countdown:${me(ctx).id}`, value: true },
          ...c.targets.map((id): Effect => ({ type: 'kill', seatId: id, cause: 'day', by: 'boomdandy' })),
        ],
        hints: (ctx, c) => {
          const t = target(ctx, c);
          return t ? protections(ctx, t, 'day', 'boomdandy') : [{ level: 'info', text: 'A tie: nobody dies and the day ends.' }];
        },
      },
    ],
    tips: ['Only execution triggers the explosion — even if the Boomdandy survives it.', 'The countdown victim dies; it is not an execution.'],
  },
  {
    id: 'fearmonger',
    firstNight: fearStep(),
    otherNight: fearStep(),
    onExecute: (ctx, executedId) => {
      const t = ctx.h.seatById(executedId);
      if (!t || !ctx.h.hasReminder(t, 'fearmonger', 'Fear') || !nominatedToday(ctx, me(ctx).id, executedId)) return [];
      if (me(ctx).dead) return [];
      if (isImpaired(ctx)) return [impairedHint(ctx, `${t.name}’s team does not lose`)];
      return [win(other(t.alignment), `The Fearmonger executed ${t.name}`, `The Fearmonger nominated & executed ${t.name} (Fear) — ${t.alignment} loses, even if ${t.name} survives.`)];
    },
    tips: ['Announce “the Fearmonger has chosen a player” only when the target changes.', 'If the Fear player is executed but does not die, their team still loses.'],
  },
  {
    id: 'goblin',
    onNominate: (ctx, _nominator, nominee) => {
      if (nominee !== me(ctx).id || me(ctx).dead) return [];
      return [
        {
          level: 'info',
          text: `${me(ctx).name} is the Goblin: if they publicly claim Goblin now (before votes), mark Claimed.`,
          effects: [{ type: 'reminder', seatId: me(ctx).id, source: 'goblin', label: 'Claimed' }],
          action: 'Mark Claimed',
        },
      ];
    },
    onExecute: (ctx, executedId) => {
      if (executedId !== me(ctx).id || !ctx.h.hasReminder(me(ctx), 'goblin', 'Claimed')) return [];
      if (isImpaired(ctx)) return [impairedHint(ctx, 'the claim does nothing')];
      return [win(me(ctx).alignment, 'The claimed Goblin was executed', `${me(ctx).name} claimed Goblin and was executed — ${me(ctx).alignment} wins.`)];
    },
    expires: { Claimed: 'dusk' },
    tips: ['The claim must be public, after nomination and before votes, the same day.', 'Cerenovus jinx: a player may be made mad that they are the Goblin.'],
  },
  {
    id: 'harpy',
    firstNight: harpyStep(),
    otherNight: harpyStep(),
    expires: { Mad: 'dusk', '2nd': 'dusk' },
    day: [
      {
        id: 'harpy-kill',
        label: 'Harpy: madness broken',
        available: (ctx) => (ctx.h.withReminder('harpy', 'Mad').length ? true : 'Nobody is marked Mad'),
        choose: {
          players: 2,
          minPlayers: 1,
          prompt: 'Who dies? (the Mad player and/or the 2nd player)',
          playerFilter: (ctx, s) => (ctx.h.hasReminder(s, 'harpy', 'Mad') || ctx.h.hasReminder(s, 'harpy', '2nd') ? (s.dead ? 'Dead' : null) : 'Not marked by the Harpy'),
        },
        resolve: (_ctx, c) => c.targets.map((id): Effect => ({ type: 'kill', seatId: id, cause: 'day', by: 'harpy' })),
        hints: (ctx, c) => c.targets.flatMap((id) => protections(ctx, ctx.h.seatById(id)!, 'day', 'harpy')),
      },
    ],
    tips: ['The Harpy points one player, then the other — order matters.', 'The penalty is a daytime death, not a night kill.'],
  },
  {
    id: 'marionette',
    perceivedPool: (ctx) => goodNotInPlay(ctx).filter((c) => c !== 'drunk'),
    setup: [
      {
        id: 'marionette-seat',
        label: 'The Marionette must neighbour the Demon',
        choose: {
          players: 1,
          characters: 1,
          minPlayers: 1,
          prompt: 'Which Demon neighbour is the Marionette, and what do they think they are?',
          characterPool: (ctx) => goodNotInPlay(ctx).filter((c) => c !== 'drunk').concat(ctx.h.scriptCharacters('townsfolk'), ctx.h.scriptCharacters('outsider')),
          playerFilter: (ctx, s) => (isTeamOf(ctx, s, 'demon') ? 'The Demon' : neighboursDemon(ctx, s) ? null : 'Not next to the Demon'),
        },
        suggest: (ctx) => {
          const d = ctx.h.demons()[0];
          const nb = d ? ctx.h.neighbours(d) : null;
          const s = nb?.find((x) => x.character === 'marionette') ?? nb?.find((x) => ctx.h.isGood(x));
          if (!s) return null;
          const thinks = s.character === 'marionette' ? s.perceived : s.character;
          return { targets: [s.id], characters: thinks ? [thinks] : [] };
        },
        resolve: (ctx, c) => marionetteSwap(ctx, c),
        done: (ctx) => ctx.h.holders('marionette').every((m) => neighboursDemon(ctx, m) && !!m.perceived),
      },
    ],
    firstNight: {
      wake: (ctx) => (ctx.h.demons().length ? true : 'No Demon in play'),
      info: (ctx) => {
        const demon = ctx.h.demons()[0];
        const mar = me(ctx);
        const mag = ctx.h.aliveInPlay('magician');
        return {
          headline: `Wake ${name(demon)}: show THIS PLAYER IS + Marionette, point at ${mag ? 'both neighbours' : mar.name}`,
          cards: [{ kind: 'thisPlayerIs', characters: ['marionette'], players: mag ? (ctx.h.neighbours(demon!) ?? []).map((s) => s.id) : [mar.id] }],
          caveats: mag ? [{ level: 'rule', source: 'magician', text: 'Magician alive: the Demon doesn’t learn which neighbour is the Marionette.' }] : [],
        };
      },
      resolve: (ctx) => (ctx.h.hasReminder(me(ctx), 'marionette', 'Is The Marionette') ? [] : [{ type: 'reminder', seatId: me(ctx).id, source: 'marionette', label: 'Is The Marionette' }]),
    },
    evilInfo: (ctx, step) => {
      const m = me(ctx);
      if (step === 'minionInfo') return [{ level: 'rule', text: `Do NOT wake ${m.name} (Marionette) — they think they are the ${ctx.h.charName(m.perceived)}.` }];
      return [{ level: 'info', text: `${m.name} is the Marionette — the Demon learns them in the Marionette step.` }];
    },
    asPerceived: (ctx, perceived) => {
      const hints: Hint[] = [{ level: 'info', text: `Give ${me(ctx).name} the ${ctx.h.charName(perceived)} experience; you may give false info.` }];
      if (ctx.h.inPlay('mathematician')) hints.push({ level: 'info', source: 'mathematician', text: 'The Mathematician counts it if this yields false info or fails.' });
      return { effects: [], hints };
    },
    check: (ctx) => {
      const m = me(ctx);
      if (ctx.game.phase.kind !== 'setup' || !ctx.h.demons().length) return [];
      const out: Hint[] = neighboursDemon(ctx, m) ? [] : [{ level: 'warn', text: `${m.name} is the Marionette but doesn’t sit next to the Demon.` }];
      if (m.perceived === 'huntsman' && !ctx.h.inPlay('damsel')) out.push({ level: 'info', source: 'damsel', text: 'Jinx: a Marionette who thinks they are the Huntsman means the Damsel was added during setup.' });
      if (m.perceived === 'balloonist') out.push({ level: 'info', source: 'balloonist', text: 'Jinx: a Marionette who thinks they are the Balloonist means an Outsider may have been added during setup.' });
      return out;
    },
    tips: [
      'The Marionette never wakes with the Minions, Snitch, Damsel, Hatter or Lil’ Monsta.',
      'Kazali / Lil’ Monsta / Summoner: the Marionette enters play after the Demon and must start as their neighbour.',
    ],
  },
  {
    id: 'mezepheles',
    firstNight: {
      choose: { text: { prompt: 'What is the secret word?', placeholder: 'e.g. “banana”' } },
      info: (ctx, c) => {
        const w = c.note || ctx.h.mem<string>('mezepheles:word');
        return { headline: w ? `Show the secret word: “${w}”` : 'Show the secret word (write it down first)', cards: w ? [{ kind: 'custom', text: w }] : [] };
      },
      resolve: (_ctx, c) => (c.note ? [{ type: 'memory', key: 'mezepheles:word', value: c.note }] : []),
    },
    otherNight: {
      wake: (ctx) => {
        if (ctx.h.hasReminder(me(ctx), 'mezepheles', 'No Ability')) return 'Ability used';
        return ctx.h.withReminder('mezepheles', 'Turns Evil').length ? true : 'No good player said the word';
      },
      info: (ctx) => {
        const t = ctx.h.withReminder('mezepheles', 'Turns Evil')[0];
        if (!t) return null;
        const card: Card = { kind: 'youAreEvil', players: [t.id] };
        return {
          headline: isImpaired(ctx) ? `${t.name} stays good (Mezepheles drunk/poisoned)` : `Wake ${t.name}: show YOU ARE + thumbs down`,
          cards: isImpaired(ctx) ? [] : [card],
          shownTo: isImpaired(ctx) ? [] : [{ seatId: t.id, card }],
        };
      },
      resolve: (ctx) => {
        const t = ctx.h.withReminder('mezepheles', 'Turns Evil')[0];
        if (!t) return [];
        const out: Effect[] = [
          { type: 'reminder', seatId: me(ctx).id, source: 'mezepheles', label: 'No Ability' },
          { type: 'removeReminder', source: 'mezepheles', label: 'Turns Evil' },
        ];
        if (!isImpaired(ctx)) out.push({ type: 'setAlignment', seatId: t.id, alignment: 'evil' });
        return out;
      },
      hints: (ctx) => (isImpaired(ctx) ? [impairedHint(ctx, 'the player stays good, and the ability is still used up')] : []),
    },
    day: [
      {
        id: 'mezepheles-word',
        label: 'A good player said the secret word',
        available: (ctx) =>
          me(ctx).dead
            ? 'The Mezepheles is dead'
            : ctx.h.hasReminder(me(ctx), 'mezepheles', 'No Ability') || ctx.h.withReminder('mezepheles', 'Turns Evil').length ? 'Someone already said it' : true,
        choose: choosePlayers(1, 'Which good player said the word first?', (ctx, s) => (ctx.h.isGood(s) ? null : 'Not good')),
        resolve: (_ctx, c) => c.targets.map((id): Effect => ({ type: 'reminder', seatId: id, source: 'mezepheles', label: 'Turns Evil' })),
      },
    ],
    tips: ['Publicly or privately — even to you — the first good player to say the word turns evil that night.'],
  },
  {
    id: 'organgrinder',
    firstNight: ogStep(),
    otherNight: ogStep(),
    expires: { Drunk: 'dusk', 'About To Die': 'dusk' },
    onNominate: (ctx) => {
      if (me(ctx).dead || isImpaired(ctx)) return [];
      const out: Hint[] = [{ level: 'rule', text: 'Organ Grinder: votes with eyes closed; say nothing about the tally. Track the leader with About To Die.' }];
      if (ctx.h.inPlay('butler')) out.push({ level: 'info', source: 'butler', text: 'Jinx: the Butler may raise their hand, but it only counts if their master voted.' });
      return out;
    },
    onVoteClosed: (ctx, n) => {
      if (n.exile || me(ctx).dead || isImpaired(ctx)) return [];
      const v = n.voteCount ?? n.votes.length;
      const others = ctx.game.nominations.filter((x) => x.day === n.day && x.closed && !x.exile && x.id !== n.id).map((x) => x.voteCount ?? x.votes.length);
      const best = Math.max(0, ...others);
      const out: Hint[] = [{ level: 'rule', text: `Organ Grinder: say nothing — the tally (${v}) stays secret.` }];
      if (v > best)
        out.push({
          level: 'info',
          text: `${ctx.h.name(n.nominee)} now leads with ${v} — move About To Die if they reach the threshold.`,
          effects: [
            { type: 'removeReminder', source: 'organgrinder', label: 'About To Die' },
            { type: 'reminder', seatId: n.nominee, source: 'organgrinder', label: 'About To Die' },
          ],
          action: `${ctx.h.name(n.nominee)}: About To Die`,
        });
      else if (v === best && v > 0)
        out.push({ level: 'info', text: `Tie at ${v}: nobody is about to die.`, effects: [{ type: 'removeReminder', source: 'organgrinder', label: 'About To Die' }], action: 'Remove About To Die' });
      return out;
    },
    tips: ['Take dead players’ vote tokens at the end of the day so nobody can count.', 'A drunk Organ Grinder means an ordinary vote — make no comment why.'],
  },
  {
    id: 'psychopath',
    day: [
      {
        id: 'psychopath-kill',
        label: 'Psychopath kill',
        available: (ctx) => {
          if (me(ctx).dead) return 'Dead';
          if (ctx.h.hasReminder(me(ctx), 'psychopath', 'Used Today')) return 'Already used today';
          if (ctx.game.nominations.some((n) => n.day === dayNo(ctx) && !n.exile)) return 'Nominations have started';
          return true;
        },
        choose: choosePlayers(1, 'Who does the Psychopath publicly choose?', aliveOnly),
        resolve: (ctx, c) => {
          const out: Effect[] = [{ type: 'reminder', seatId: me(ctx).id, source: 'psychopath', label: 'Used Today' }];
          const t = target(ctx, c);
          if (t && !isImpaired(ctx) && !protections(ctx, t, 'day', 'psychopath').length) out.push({ type: 'kill', seatId: t.id, cause: 'day', by: 'psychopath' });
          return out;
        },
        hints: (ctx, c) => {
          const t = target(ctx, c);
          if (!t) return [];
          if (isImpaired(ctx)) return [impairedHint(ctx, `${t.name} does not die`)];
          const p = protections(ctx, t, 'day', 'psychopath');
          return p.length ? [...p, { level: 'info', text: `If ${t.name} should die anyway, add it below.`, effects: [{ type: 'kill', seatId: t.id, cause: 'day', by: 'psychopath' }], action: `${t.name} dies` }] : [];
        },
      },
    ],
    expires: { 'Used Today': 'dusk' },
    onExecute: (ctx, executedId) => {
      if (executedId !== me(ctx).id) return [];
      if (isImpaired(ctx)) return [impairedHint(ctx, 'no roshambo — they die')];
      if (ctx.h.hasReminder(me(ctx), 'lilmonsta')) return [{ level: 'rule', source: 'lilmonsta', text: 'Jinx: the Psychopath is babysitting Lil’ Monsta — they die when executed.' }];
      const nom = [...ctx.game.nominations].reverse().find((n) => n.day === dayNo(ctx) && n.nominee === executedId);
      const who = nom?.nominator && nom.nominator !== executedId ? ctx.h.name(nom.nominator) : 'you (the Storyteller)';
      return [
        {
          level: 'rule',
          text: `Psychopath executed: roshambo with ${who}. The Psychopath only dies if they LOSE (a draw = they live).`,
          effects: [{ type: 'revive', seatId: me(ctx).id }],
          action: `${me(ctx).name} survives`,
        },
      ];
    },
    tips: ['The kill is public and must happen before nominations.', 'Self-nominated Psychopath: the Storyteller plays roshambo.'],
  },
  {
    id: 'summoner',
    distribution: (d) => ({ ...d, townsfolk: d.townsfolk + d.demon, demon: 0 }),
    firstNight: summonerNight(true),
    otherNight: summonerNight(false),
    evilInfo: (_ctx, step) =>
      step === 'demonInfo'
        ? [{ level: 'rule', text: 'Summoner: there is no Demon yet — skip Demon info. The Summoner gets 3 bluffs in their own step.' }]
        : [{ level: 'rule', text: 'Summoner: no Demon to show — Minions learn only each other.' }],
    evilInfoWakes: (ctx, step) => (step === 'demonInfo' && !ctx.h.demons().length ? 'Summoner: no Demon yet — the Summoner gets bluffs in their own step' : undefined),
    onDeath: (ctx, deadId) => {
      if (deadId !== me(ctx).id || ctx.h.mem(`summoner:done:${me(ctx).id}`) || ctx.h.demons().length) return [];
      return [win('good', 'The Summoner died before creating a Demon', `${me(ctx).name} (Summoner) died before creating a Demon — good wins.`)];
    },
    check: (ctx) => {
      if (ctx.game.phase.kind === 'setup' || ctx.game.phase.kind === 'over') return [];
      if (me(ctx).dead && !ctx.h.demons().length && !ctx.h.mem(`summoner:done:${me(ctx).id}`))
        return [win('good', 'The Summoner died before creating a Demon', 'The Summoner is dead and no Demon was summoned — good wins.')];
      const p = ctx.game.phase;
      if (p.kind === 'day' && p.n >= 3 && !ctx.h.demons().length && !ctx.h.mem(`summoner:done:${me(ctx).id}`))
        return [win('good', 'The Summoner did not create a Demon', 'Night 3 has passed and no Demon was summoned (Summoner had no ability) — good wins.')];
      if (!ctx.h.demons().length && !ctx.h.mem(`summoner:done:${me(ctx).id}`) && ctx.game.phase.kind === 'night')
        return [{ level: 'info', text: 'No Demon yet: nobody dies at night until the Summoner acts.' }];
      return [];
    },
    tips: ['[No Demon]: remove the Demon and add a Townsfolk.', 'If the Summoner dies or can’t create a Demon (drunk on night 3...), good wins.'],
  },
  {
    id: 'vizier',
    firstNight: {
      wake: (ctx) => (ctx.h.inPlay('alsaahir') || ctx.h.inPlay('investigator') ? 'Does not wake — do NOT announce the Vizier (jinx)' : `Does not wake — at dawn announce: “${me(ctx).name} is the Vizier.”`),
      info: (ctx) =>
        ctx.h.inPlay('alsaahir') || ctx.h.inPlay('investigator')
          ? { headline: 'Do NOT announce the Vizier (jinx with Investigator / Alsaahir)' }
          : { headline: `At dawn, announce: “${me(ctx).name} is the Vizier.”` },
    },
    protects: (ctx, t, kind) =>
      t.id === ctx.seat?.id && !ctx.h.hasReminder(t, 'lilmonsta') && (kind === 'day' || kind === 'execution') && !ctx.seat.dead && (!isImpaired(ctx) || ctx.h.inPlay('courtier') || ctx.h.inPlay('preacher'))
        ? `${t.name} is the Vizier — they cannot die during the day.`
        : null,
    onExecute: (ctx, executedId) => {
      if (executedId !== me(ctx).id) return [];
      if (isImpaired(ctx)) return [impairedHint(ctx, 'they can die today')];
      if (ctx.h.hasReminder(me(ctx), 'lilmonsta')) return [{ level: 'rule', source: 'lilmonsta', text: `Jinx: ${me(ctx).name} (Vizier) is babysitting Lil’ Monsta — they die when executed.` }];
      return [{ level: 'rule', text: `${me(ctx).name} is the Vizier: executed, but they do not die.`, effects: [{ type: 'revive', seatId: me(ctx).id }], action: `${me(ctx).name} survives` }];
    },
    day: [
      {
        id: 'vizier-execute',
        label: 'Vizier executes',
        available: (ctx) => {
          if (me(ctx).dead) return 'Dead';
          if (isImpaired(ctx)) return 'The Vizier is drunk or poisoned';
          if (ctx.game.executions.some((e) => e.day === dayNo(ctx))) return 'Already an execution today';
          return vizierCandidates(ctx).length ? true : 'No vote today with a good voter';
        },
        choose: choosePlayers(1, 'Who does the Vizier execute?', (ctx, s) => {
          if (!vizierCandidates(ctx).includes(s.id)) return 'No good player voted for them';
          const fear = ctx.h.withReminder('fearmonger', 'Fear');
          if (fear.some((f) => f.id === s.id)) return 'Fearmonger’s chosen player (jinx)';
          return null;
        }),
        resolve: (ctx, c) => c.targets.map((id): Effect => ({ type: 'execute', seatId: id, by: 'vizier', nominationId: vizierNomination(ctx, id)?.id })),
        hints: (ctx, c) => {
          const out: Hint[] = [{ level: 'rule', text: 'This is today’s execution: no more nominations, votes or executions today.' }];
          const nom = [...ctx.game.nominations].reverse().find((n) => n.day === dayNo(ctx) && n.nominee === c.targets[0]);
          const odd = nom?.votes.map((v) => ctx.h.seatById(v)).filter((s): s is Seat => !!s && (s.character === 'politician' || s.character === 'zealot'));
          for (const s of odd ?? []) out.push({ level: 'info', source: s.character!, text: `Jinx: ${s.name} (${ctx.h.charName(s.character)}) might register as evil to the Vizier.` });
          if (ctx.h.inPlay('magician')) out.push({ level: 'info', source: 'magician', text: 'Jinx: the Magician is immune to the Vizier.' });
          return out;
        },
      },
    ],
    onVoteClosed: (ctx, n) => {
      const v = me(ctx);
      if (n.exile || v.dead || isImpaired(ctx)) return [];
      if (ctx.game.executions.some((e) => e.day === n.day)) return [];
      if (!n.votes.some((id) => ctx.h.seatById(id)?.alignment === 'good')) return [];
      const nominee = ctx.h.seatById(n.nominee);
      if (!nominee || nominee.dead) return [];
      if (ctx.h.hasReminder(nominee, 'fearmonger', 'Fear')) return [{ level: 'info', source: 'fearmonger', text: `A good player voted, but ${nominee.name} is the Fearmonger’s choice: the Vizier can’t execute them immediately (jinx).` }];
      return [
        {
          level: 'rule',
          text: `A good player voted for ${nominee.name}: ${v.name} (Vizier) may choose to execute them immediately.`,
          effects: [{ type: 'execute', seatId: nominee.id, by: 'vizier', nominationId: n.id }],
          action: `Vizier executes ${nominee.name}`,
        },
      ];
    },
    tips: ['No vote threshold needed — one good voter is enough.', 'The Vizier’s execution counts as the day’s only execution.'],
  },
  {
    id: 'widow',
    firstNight: widowStep(),
    otherNight: widowStep(),
    onDeath: (ctx, deadId) =>
      deadId === me(ctx).id && ctx.h.withReminder('widow', 'Poisoned').length
        ? [{ level: 'rule', text: 'The Widow died — their poison ends.', effects: [{ type: 'removeReminder', source: 'widow', label: 'Poisoned' }], action: 'Remove Poisoned' }]
        : [],
    tips: ['Choose the Know player yourself — any good player.', 'A Widow that enters play later runs the full first-night step on their first night.'],
  },
  {
    id: 'wizard',
    firstNight: wizardStep(),
    otherNight: wizardStep(),
    tips: ['A declined wish does not spend the ability.', 'Declare the clue to a granted wish publicly; track ongoing effects with the ? reminders.'],
  },
  {
    id: 'wraith',
    firstNight: wraithStep(),
    otherNight: wraithStep(),
    evilInfo: (ctx, step) => (step === 'demonInfo' ? [{ level: 'info', text: `${me(ctx).name} (Wraith) may open their eyes now too.` }] : []),
    tips: ['Wake the Wraith during every evil step so the evil team isn’t surprised by open eyes.'],
  },
  {
    id: 'xaan',
    setup: [
      {
        id: 'xaan-x',
        label: 'Note X for the Xaan (= Outsiders in play at setup)',
        choose: {},
        resolve: (ctx) => [{ type: 'memory', key: 'xaan:x', value: outsiderCount(ctx) }],
        done: (ctx) => ctx.h.mem<number>('xaan:x') !== undefined,
      },
    ],
    firstNight: xaanStep(),
    otherNight: xaanStep(),
    expires: { X: 'dusk' },
    tips: ['X = Outsiders in play during setup; it never changes.', 'On night X all Townsfolk are poisoned until dusk — only if the Xaan is alive.'],
  },
];

function neighboursDemon(ctx: RuleCtx, s: Seat): boolean {
  const nb = ctx.h.neighbours(s);
  return !!nb && nb.some((x) => isTeamOf(ctx, x, 'demon'));
}

function marionetteSwap(ctx: RuleCtx, c: StepChoice): Effect[] {
  const t = target(ctx, c);
  if (!t) return [];
  const out: Effect[] = [];
  const thinks = c.characters[0] ?? (t.character === 'marionette' ? t.perceived : t.character) ?? null;
  for (const old of ctx.h.holders('marionette')) {
    if (old.id === t.id) continue;
    // Swap: the old Marionette seat gets the target's (good) character.
    if (t.character && t.character !== 'marionette') out.push({ type: 'setCharacter', seatId: old.id, character: t.character });
    out.push({ type: 'setPerceived', seatId: old.id, character: null });
  }
  if (t.character !== 'marionette') out.push({ type: 'setCharacter', seatId: t.id, character: 'marionette' });
  out.push({ type: 'setPerceived', seatId: t.id, character: thinks });
  out.push({ type: 'removeReminder', source: 'marionette', label: 'Is The Marionette' });
  out.push({ type: 'reminder', seatId: t.id, source: 'marionette', label: 'Is The Marionette' });
  return out;
}

function vizierNomination(ctx: RuleCtx, nominee: string) {
  return [...ctx.game.nominations].reverse().find((n) => n.day === dayNo(ctx) && n.nominee === nominee && !n.exile);
}

function vizierCandidates(ctx: RuleCtx): string[] {
  return ctx.game.nominations
    .filter((n) => n.day === dayNo(ctx) && n.closed && !n.exile && n.votes.some((v) => ctx.h.seatById(v)?.alignment === 'good'))
    .map((n) => n.nominee);
}

function ogStep(): NightAction {
  return {
    choose: { yesNo: { prompt: 'Is the Organ Grinder drunk until dusk?', yes: 'Drunk (nod)', no: 'Sober (shake)' } },
    resolve: (ctx, c) => {
      const out: Effect[] = [{ type: 'removeReminder', seatId: me(ctx).id, source: 'organgrinder', label: 'Drunk' }];
      if (c.yes) out.push({ type: 'reminder', seatId: me(ctx).id, source: 'organgrinder', label: 'Drunk' });
      return out;
    },
    hints: (_ctx, c) => [
      c.yes
        ? { level: 'info', text: 'Drunk: tomorrow’s votes are normal (eyes open, tally public) — make no comment why.' }
        : { level: 'info', text: 'Sober: tomorrow’s votes are eyes closed with a secret tally.' },
    ],
  };
}

function wizardStep(): NightAction {
  return {
    wake: (ctx) => (ctx.h.hasReminder(me(ctx), 'wizard', 'Wish Granted') ? 'Wish already granted' : true),
    choose: { yesNo: { prompt: 'Did you grant a wish tonight?', yes: 'Granted', no: 'No wish / declined' } },
    resolve: (ctx, c) => (c.yes && !isImpaired(ctx) ? [{ type: 'reminder', seatId: me(ctx).id, source: 'wizard', label: 'Wish Granted' }] : []),
    hints: (ctx, c) => {
      const out: Hint[] = [];
      if (c.yes) out.push({ level: 'rule', text: 'Say “Your wish is granted”, set any price, and make the clue a PUBLIC declaration. Track effects with ? reminders.' });
      else out.push({ level: 'info', text: 'Only a granted wish uses the ability — ask again another night.' });
      if (c.yes && isImpaired(ctx)) out.push(impairedHint(ctx, 'a wish should not truly be granted'));
      return out;
    },
  };
}

function wraithStep(): NightAction {
  return {
    info: (ctx) => ({ headline: `Wake ${me(ctx).name} (Wraith) whenever other evil players wake tonight`, detail: 'They take no action of their own.' }),
  };
}

function outsiderCount(ctx: RuleCtx): number {
  return ctx.h.seats().filter((s) => isTeamOf(ctx, s, 'outsider')).length;
}

function xaanStep(): NightAction {
  const X = (ctx: RuleCtx) => ctx.h.mem<number>('xaan:x') ?? outsiderCount(ctx);
  return {
    wake: (ctx) => (ctx.n > X(ctx) && ctx.n > 1 ? 'Night X has passed' : true),
    info: (ctx) => {
      const x = X(ctx);
      if (ctx.n === x) return { headline: `Night ${x} = X: ALL Townsfolk are poisoned until dusk`, detail: 'Give every Townsfolk false info tonight; their abilities fail until dusk.' };
      return { headline: x < ctx.n ? 'X has passed — the Xaan has no further effect' : `Night ${ctx.n} of ${x} — mark the Xaan`, detail: `X = ${x} (Outsiders in play at setup).` };
    },
    resolve: (ctx) => {
      const x = X(ctx);
      const out: Effect[] = [{ type: 'removeReminder', seatId: me(ctx).id, source: 'xaan' }];
      if (ctx.h.mem('xaan:x') === undefined) out.push({ type: 'memory', key: 'xaan:x', value: x });
      if (ctx.n === x) out.push({ type: 'reminder', seatId: me(ctx).id, source: 'xaan', label: 'X' });
      else if (ctx.n < x && ctx.n <= 3) out.push({ type: 'reminder', seatId: me(ctx).id, source: 'xaan', label: `Night ${ctx.n}` });
      return out;
    },
    hints: (ctx) => {
      if (ctx.n !== X(ctx)) return [];
      const tf = ctx.h.seats().filter((s) => isTeamOf(ctx, s, 'townsfolk'));
      const out: Hint[] = [{ level: 'rule', text: `Poisoned tonight & tomorrow: ${tf.map((s) => s.name).join(', ') || 'no Townsfolk'}.` }];
      if (isImpaired(ctx)) out.push(impairedHint(ctx, 'the Townsfolk are not poisoned'));
      return out;
    },
  };
}

export const rules: AbilityRules[] = [...OUTSIDERS, ...MINIONS];

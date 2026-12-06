// Experimental Demons: Al-Hadikhia, Kazali, Legion, Leviathan, Lil' Monsta,
// Lleech, Lord of Typhon, Ojo, Riot, Yaggababble.
import type { Seat, StepChoice } from '../../engine/types';
import { baseDistribution } from '../../engine/setup';
import { townCount } from '../../engine/night';
import type { AbilityRules, Effect, Hint, RuleCtx } from '../types';
import { allOf, aliveOnly, choosePlayers, isImpaired, notSelf, proposeDeath, protections, target } from '../common';


// ---------------------------------------------------------------------------
// Local helpers

const names = (seats: Seat[]) => seats.map((s) => s.name).join(' & ');

/** Combine several proposeDeath results. */
function deaths(ctx: RuleCtx, victims: (Seat | undefined)[], kind: 'demon' | 'night' = 'demon'): { effects: Effect[]; hints: Hint[] } {
  const effects: Effect[] = [];
  const hints: Hint[] = [];
  for (const v of victims) {
    const r = proposeDeath(ctx, v, kind);
    effects.push(...r.effects);
    hints.push(...r.hints);
  }
  return { effects, hints };
}

/** A death that happens right now during the day (Riot nominee), with protections as hints. */
function dayDeath(ctx: RuleCtx, victim: Seat, by: string, text: string, action: string): Hint[] {
  if (victim.dead) return [];
  const kill: Effect = { type: 'kill', seatId: victim.id, cause: 'day', by };
  const prot = protections(ctx, victim, 'day', by);
  if (prot.length) return [...prot, { level: 'rule', text: `${text} If they should die anyway, apply it.`, effects: [kill], action }];
  return [{ level: 'rule', text, effects: [kill], action }];
}

const impairedNote = (ctx: RuleCtx, what: string): Hint => ({
  level: 'warn',
  text: `${ctx.seat?.name ?? 'The Demon'} is drunk or poisoned — ${what}`,
});

/** Simple "choose a player: they die" Demon step (Kazali, Lleech, Lord of Typhon). */
function killStep(prompt: string, extraHints?: (ctx: RuleCtx, c: StepChoice) => Hint[]) {
  return {
    choose: choosePlayers(1, prompt),
    resolve: (ctx: RuleCtx, c: StepChoice): Effect[] => (isImpaired(ctx) ? [] : proposeDeath(ctx, target(ctx, c), 'demon').effects),
    hints: (ctx: RuleCtx, c: StepChoice): Hint[] => {
      const v = target(ctx, c);
      if (!v) return [];
      if (isImpaired(ctx)) return [impairedNote(ctx, 'nobody dies.')];
      const out = proposeDeath(ctx, v, 'demon').hints;
      if (ctx.seat && v.id === ctx.seat.id && !v.dead) out.push({ level: 'warn', text: `${v.name} chose themself: if they die, good wins (unless something keeps evil going).` });
      return [...out, ...(extraHints?.(ctx, c) ?? [])];
    },
  };
}

function minionsInScript(ctx: RuleCtx): string[] {
  return ctx.h.scriptCharacters('minion');
}

function todayNumber(ctx: RuleCtx): number | null {
  return ctx.game.phase.kind === 'day' ? ctx.game.phase.n : null;
}

/** Jinxes of Leviathan/Riot with Soldier, Monk, Innkeeper, Exorcist: "If X nominates and executes ..., good wins." */
function nominateProtectedJinx(ctx: RuleCtx, nominee: Seat, demonName: string): Hint[] {
  const why: string[] = [];
  if (nominee.character === 'soldier') why.push(`${nominee.name} is the Soldier`);
  // The Safe reminders may already have been cleared at dawn: fall back to last night's choice.
  const chose = (cid: string) => ctx.h.inPlay(cid) && !!ctx.h.lastChoice(cid)?.targets.includes(nominee.id);
  if (ctx.h.hasReminder(nominee, 'monk', 'Safe') || chose('monk')) why.push(`${nominee.name} is Monk-protected`);
  if (ctx.h.hasReminder(nominee, 'innkeeper', 'Safe') || chose('innkeeper')) why.push(`${nominee.name} is Innkeeper-protected`);
  if (ctx.h.hasReminder(nominee, 'exorcist', 'Chosen')) why.push(`${nominee.name} is the Exorcist's choice`);
  if (!why.length) return [];
  return [
    {
      level: 'win',
      text: `${why.join(', ')} and was nominated by the ${demonName}: if they are executed, good wins (jinx).`,
      effects: [{ type: 'win', winner: 'good', reason: `The ${demonName} executed a protected player` }],
      action: 'Good wins',
    },
  ];
}

function grandchildExecuted(ctx: RuleCtx, executed: Seat, demonName: string): Hint[] {
  if (!ctx.h.hasReminder(executed, 'grandmother', 'Grandchild')) return [];
  return [
    {
      level: 'win',
      text: `${executed.name} is the Grandchild and was executed while the ${demonName} is in play: evil wins (jinx).`,
      effects: [{ type: 'win', winner: 'evil', reason: `The Grandchild was executed (${demonName})` }],
      action: 'Evil wins',
    },
  ];
}

// ---------------------------------------------------------------------------
// Lil' Monsta helpers — Lil' Monsta is a token, not a player. These rules
// work whether the token is in play without a seat (ctx.seat = null, e.g. kept
// in game.fabled) or parked on a seat.

const babysitter = (ctx: RuleCtx): Seat | undefined => ctx.h.withReminder('lilmonsta', 'Is The Demon')[0];

// ---------------------------------------------------------------------------
// Lleech helpers

const lleechHost = (ctx: RuleCtx): Seat | undefined =>
  ctx.h.withReminder('lleech', 'Host')[0] ?? ctx.h.withReminder('lleech', 'Poisoned')[0];

// ---------------------------------------------------------------------------
// Leviathan helpers

/** Good players executed so far (executions that did not kill count too). */
function goodExecutions(ctx: RuleCtx, excludeSeatToday?: string): string[] {
  const day = todayNumber(ctx);
  return ctx.game.executions
    .filter((e) => !(excludeSeatToday && e.seatId === excludeSeatToday && e.day === day))
    .map((e) => ctx.h.seatById(e.seatId))
    .filter((s): s is Seat => !!s && ctx.h.isGood(s))
    .map((s) => s.id);
}


// Sage jinx (Leviathan, Riot): with a Sage in play, each night* the Demon
// chooses an alive good player (different to previous nights). A chosen Sage
// uses their ability but does not die.
function sageJinxChoose(source: string) {
  return {
    maxPlayersFn: (ctx: RuleCtx) => (ctx.h.inPlay('sage') ? 1 : 0),
    prompt: 'Sage jinx: which alive good player does the Demon choose?',
    playerFilter: (ctx: RuleCtx, seat: Seat) => {
      if (seat.dead) return 'Dead';
      if (!ctx.h.isGood(seat)) return 'Not good';
      if (ctx.h.mem<string[]>(`${source}:sagejinx`)?.includes(seat.id)) return 'Chosen before';
      return null;
    },
  };
}
function sageJinxHints(ctx: RuleCtx, choice: StepChoice): Hint[] {
  const s = ctx.h.seatById(choice.targets[0] ?? '');
  return s?.character === 'sage'
    ? [{ level: 'info', source: 'sage', text: `${s.name} is the Sage: they don't die, but wake them next to learn the Demon is one of two players.` }]
    : [];
}
function sageJinxResolve(ctx: RuleCtx, choice: StepChoice, source: string): Effect[] {
  const id = choice.targets[0];
  if (!id) return [];
  const before = ctx.h.mem<string[]>(`${source}:sagejinx`) ?? [];
  const out: Effect[] = [{ type: 'memory', key: `${source}:sagejinx`, value: [...before, id] }];
  const s = ctx.h.seatById(id);
  if (s?.character === 'sage') out.push({ type: 'reminder', seatId: id, source, label: 'Chose Sage' });
  return out;
}

function leviathanActive(ctx: RuleCtx): boolean {
  return !!ctx.seat && !ctx.seat.dead && !isImpaired(ctx);
}

// ---------------------------------------------------------------------------
// Yaggababble helpers

const saidKey = (seatId: string, day: number) => `yaggababble:said:${seatId}:day${day}`;
const timesSaid = (ctx: RuleCtx, day: number) => (ctx.seat ? ctx.h.mem<number>(saidKey(ctx.seat.id, day)) ?? 0 : 0);

// ---------------------------------------------------------------------------
// Kazali / Lord of Typhon helpers

const minionCount = (ctx: RuleCtx) => baseDistribution(townCount(ctx.game)).minion;

/** Seats outward from the Lord of Typhon, alternating anticlockwise / clockwise. */
function lineSlots(ctx: RuleCtx, lot: Seat, k: number): Seat[] {
  const all = ctx.game.seats.filter((s) => !s.isTraveller);
  const i = all.findIndex((s) => s.id === lot.id);
  const n = all.length;
  const out: Seat[] = [];
  for (let d = 1; out.length < k && d < n; d++) {
    const l = all[(i - d + n) % n];
    const r = all[(i + d) % n];
    if (!out.includes(l) && l.id !== lot.id) out.push(l);
    if (out.length < k && !out.includes(r) && r.id !== lot.id) out.push(r);
  }
  return out;
}

/** True if every Minion sits in an unbroken line with the Lord of Typhon in the middle. */
function evilLineOk(ctx: RuleCtx, lot: Seat): boolean {
  const all = ctx.game.seats.filter((s) => !s.isTraveller);
  const n = all.length;
  const i = all.findIndex((s) => s.id === lot.id);
  const isMinion = (s: Seat) => ctx.h.team(s) === 'minion';
  const total = all.filter(isMinion).length;
  let a = 0;
  let b = 0;
  while (a < n - 1 && isMinion(all[(i - a - 1 + n) % n])) a++;
  while (b < n - 1 && isMinion(all[(i + b + 1) % n])) b++;
  return a + b >= total && Math.abs(a - b) <= 1 && total > 0;
}

// ---------------------------------------------------------------------------

export const rules: AbilityRules[] = [
  // --- Al-Hadikhia ---------------------------------------------------------
  {
    id: 'alhadikhia',
    otherNight: {
      choose: {
        players: 3,
        minPlayers: 0,
        prompt: 'Which 3 players does the Al-Hadikhia choose (in order)? Dead players and themself are legal.',
      },
      info: (ctx, c) => {
        if (!c.targets.length) return null;
        return {
          headline: `Announce: ${c.targets.map((id, i) => `${i + 1}. ${ctx.h.name(id)}`).join(', ')}. Then ask each in order: live or die?`,
          detail: 'Wake each chosen player in order; they nod to live, shake to die. Say nothing about the answers. Everyone stays silent until you end the silence.',
          cards: [{ kind: 'custom', text: 'DO YOU CHOOSE TO LIVE OR TO DIE?' }],
        };
      },
      resolve: (_ctx, c) => [
        { type: 'removeReminder', source: 'alhadikhia' },
        ...c.targets.slice(0, 3).map((seatId, i): Effect => ({ type: 'reminder', seatId, source: 'alhadikhia', label: String(i + 1) })),
      ],
      hints: (ctx, c) => {
        const chosen = c.targets.map((id) => ctx.h.seatById(id)).filter((s): s is Seat => !!s);
        if (!chosen.length) return [];
        if (isImpaired(ctx)) return [impairedNote(ctx, 'the choices are still announced and asked, but nobody lives or dies from them.')];
        const out: Hint[] = [];
        chosen.forEach((s, i) => {
          if (s.dead) out.push({ level: 'info', text: `${i + 1}. ${s.name} (dead) chooses to live → they come back to life.`, effects: [{ type: 'revive', seatId: s.id }], action: `${s.name} lives` });
          const d = proposeDeath(ctx, s, 'demon');
          if (!s.dead) {
            out.push(...d.hints);
            if (d.effects.length) out.push({ level: 'info', text: `${i + 1}. ${s.name} chooses to die → they die.`, effects: d.effects, action: `${s.name} dies` });
          }
        });
        if (chosen.length === 3) {
          const kills: Effect[] = chosen.map((s) => ({ type: 'kill', seatId: s.id, cause: 'demon', by: 'alhadikhia', deferred: true }));
          out.push({ level: 'rule', text: `If all three end up alive (everyone chose to live), all three die: ${names(chosen)}.`, effects: kills, action: 'All three die' });
        }
        out.push({ level: 'info', text: 'At dawn, announce for each of 1, 2, 3 whether they are alive or dead.' });
        return out;
      },
    },
    expires: { '1': 'dusk', '2': 'dusk', '3': 'dusk' },
    tips: [
      'A player who chose to die but survived (e.g. protected) counts as alive for the "if all live, all die" check.',
      'Choosing to live brings a dead player back to life.',
      'Mastermind jinx: if the Al-Hadikhia is executed with the Mastermind alive, it chooses 3 good players that night: if all 3 live, evil wins; otherwise good wins.',
    ],
  },

  // --- Kazali --------------------------------------------------------------
  {
    id: 'kazali',
    distribution: (d) => ({ ...d, townsfolk: d.townsfolk + d.minion, minion: 0 }),
    firstNight: {
      choose: {
        players: 3,
        minPlayers: 1,
        characters: 3,
        characterPool: (ctx) => minionsInScript(ctx).filter((id) => !ctx.h.inPlay(id)),
        prompt: 'Which players does the Kazali make Minions? Pick the players, then their Minions in the same order.',
        maxPlayersFn: (ctx) => minionCount(ctx),
        playerFilter: allOf(notSelf, (_ctx, s) => (s.isTraveller ? 'Traveller' : null)),
      },
      info: (ctx, c) => {
        if (!c.targets.length || !c.characters.length) return null;
        const pairs = c.targets.map((id, i) => [id, c.characters[i]] as const).filter(([, ch]) => !!ch);
        return {
          headline: pairs.map(([id, ch]) => `${ctx.h.name(id)}: ${ctx.h.charName(ch)}`).join(', '),
          detail: 'Wake each chosen player: show YOU ARE + their Minion token and give a thumbs-down. They are now that evil Minion.',
          cards: pairs.map(([id, ch]) => ({ kind: 'youAre' as const, characters: [ch], players: [id] })),
        };
      },
      resolve: (_ctx, c) =>
        c.targets.flatMap((seatId, i): Effect[] => (c.characters[i] ? [{ type: 'setCharacter', seatId, character: c.characters[i] }] : [])),
      hints: (ctx, c) => {
        const out: Hint[] = [];
        const want = minionCount(ctx);
        if (c.targets.length && (c.targets.length !== want || c.characters.length !== c.targets.length))
          out.push({ level: 'warn', text: `The Kazali must create ${want} Minion${want === 1 ? '' : 's'}: pick ${want} player${want === 1 ? '' : 's'} and as many different Minions.` });
        if (new Set(c.characters).size !== c.characters.length) out.push({ level: 'warn', text: 'No two Minions may be the same character.' });
        for (const id of c.targets) {
          const s = ctx.h.seatById(id);
          if (s?.character === 'bountyhunter') out.push({ level: 'info', source: 'bountyhunter', text: `${s.name} was the Bounty Hunter: no evil Townsfolk is created (jinx).` });
        }
        if (c.characters.some((ch) => ['widow', 'boffin', 'marionette', 'summoner'].includes(ch)))
          out.push({ level: 'info', text: 'A created Minion with setup or first-night effects acts from now on — run it as best fits.' });
        return out;
      },
    },
    otherNight: killStep('Who does the Kazali kill?'),
    evilInfo: (_ctx, step) =>
      step === 'minionInfo'
        ? [{ level: 'info', text: 'Kazali: the Minions were created earlier tonight — wake those players for Minion info.' }]
        : [],
    tips: [
      'The bag holds no Minions — fill those slots with good characters and decide how many Outsiders you want (-? to +?).',
      'The Kazali picks as many Minions as this player count normally has, each a different Minion on the script.',
    ],
  },

  // --- Legion --------------------------------------------------------------
  {
    id: 'legion',
    misregisters: true,
    distribution: (_d, players) => {
      const legion = Math.floor(players / 2) + 1;
      return { townsfolk: players - legion, outsider: 0, minion: 0, demon: legion };
    },
    otherNight: {
      wake: (ctx) => {
        const alive = ctx.h.holders('legion').filter((s) => !s.dead);
        const lead = alive.find((s) => !ctx.h.isDrunkOrPoisoned(s)) ?? alive[0];
        if (lead && ctx.seat && lead.id !== ctx.seat.id) return `Handled at ${lead.name}'s Legion step`;
        return true;
      },
      choose: choosePlayers(1, 'Does a player die tonight? (Storyteller chooses — may be nobody, may be a Legion)', aliveOnly, 0),
      resolve: (ctx, c) => {
        if (ctx.h.holders('legion').every((s) => s.dead || ctx.h.isDrunkOrPoisoned(s))) return [];
        return proposeDeath(ctx, target(ctx, c), 'demon').effects;
      },
      hints: (ctx, c) => {
        const v = target(ctx, c);
        if (!v) return [];
        if (ctx.h.holders('legion').every((s) => s.dead || ctx.h.isDrunkOrPoisoned(s))) return [impairedNote(ctx, 'nobody dies.')];
        return proposeDeath(ctx, v, 'demon').hints;
      },
    },
    check: (ctx) => {
      const day = todayNumber(ctx);
      if (day === null || !ctx.h.holders('legion').some((s) => !s.dead)) return [];
      const out: Hint[] = [];
      const goodAlive = ctx.h.alive().filter((s) => !s.isTraveller && ctx.h.isGood(s));
      if (goodAlive.length === 1)
        out.push({ level: 'win', text: 'Only one good player is alive: you may declare that evil wins (Legion).', effects: [{ type: 'win', winner: 'evil', reason: 'Only one good player remains (Legion)' }], action: 'Evil wins' });
      return out;
    },
    onVoteClosed: (ctx, n) => {
      const working = ctx.h.holders('legion').filter((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));
      if (n.exile || !working.length) return [];
      // One hint for all Legion seats: only the first working Legion answers.
      const lead = working[0];
      if (ctx.seat && lead && lead.id !== ctx.seat.id) return [];
      const voters = n.votes.map((id) => ctx.h.seatById(id)).filter((s): s is Seat => !!s);
      if (!voters.length || !voters.every((s) => ctx.h.isEvil(s)) || (n.voteCount ?? n.votes.length) === 0) return [];
      return [
        {
          level: 'rule',
          text: `Only evil players voted for ${ctx.h.name(n.nominee)}: declare the tally is 0 (Legion). A later nominee with fewer votes can still go on the block.`,
          effects: [{ type: 'setVoteCount', nominationId: n.id, count: 0 }],
          action: 'Tally is 0',
        },
      ];
    },
    evilInfo: (_ctx, step) =>
      step === 'demonInfo'
        ? [{ level: 'info', text: 'Legion: wake all Legion together so they see each other; you may point at the good players. With a Magician, wake Legion in separate groups.' }]
        : [{ level: 'info', text: 'Legion: there are no Minions — skip Minion info.' }],
    tips: [
      'Legion registers as a Minion as well as a Demon. The Politician and Zealot might register as evil to Legion.',
      'Aim the game at three alive players; if only one good player is left, you may declare evil wins.',
      'Most players are Legion: e.g. 7 Legion and 5 good players at 12. Outsiders are allowed among the good players.',
    ],
  },

  // --- Leviathan -----------------------------------------------------------
  {
    id: 'leviathan',
    firstNight: {
      info: () => ({ headline: 'At dawn, announce: the Leviathan is in play. It is day 1.', cards: [{ kind: 'custom', text: 'THE LEVIATHAN IS IN PLAY. IT IS DAY 1.' }] }),
      resolve: (ctx) => (ctx.seat ? [{ type: 'removeReminder', source: 'leviathan', seatId: ctx.seat.id }, { type: 'reminder', seatId: ctx.seat.id, source: 'leviathan', label: 'Day 1' }] : []),
    },
    otherNight: {
      choose: sageJinxChoose('leviathan'),
      hints: (ctx, choice) => sageJinxHints(ctx, choice),
      info: (ctx) =>
        ctx.n <= 5
          ? { headline: `Move the Leviathan to Day ${ctx.n}. You may announce: it is day ${ctx.n}.`, cards: [{ kind: 'custom', text: `THE LEVIATHAN IS IN PLAY. IT IS DAY ${ctx.n}.` }] }
          : { headline: 'Day 5 has ended.' },
      resolve: (ctx, choice) => {
        if (!ctx.seat || ctx.n > 5) return sageJinxResolve(ctx, choice, 'leviathan');
        const seatId = ctx.seat.id;
        return [
          ...[1, 2, 3, 4, 5].map((d): Effect => ({ type: 'removeReminder', seatId, source: 'leviathan', label: `Day ${d}` })),
          { type: 'reminder', seatId, source: 'leviathan', label: `Day ${ctx.n}` },
          ...sageJinxResolve(ctx, choice, 'leviathan'),
        ];
      },
    },
    onNominate: (ctx, nominatorId, nomineeId) => {
      if (!ctx.seat || nominatorId !== ctx.seat.id || !leviathanActive(ctx)) return [];
      const nominee = ctx.h.seatById(nomineeId);
      return nominee ? nominateProtectedJinx(ctx, nominee, 'Leviathan') : [];
    },
    onExecute: (ctx, executedId) => {
      const s = ctx.h.seatById(executedId);
      if (!s || !leviathanActive(ctx)) return [];
      const out: Hint[] = [...grandchildExecuted(ctx, s, 'Leviathan')];
      if (ctx.h.isGood(s)) {
        const before = goodExecutions(ctx, s.id).length;
        if (before >= 1)
          out.push({ level: 'win', text: `${s.name} is the second good player executed: evil wins (Leviathan). This counts even if they don't die.`, effects: [{ type: 'win', winner: 'evil', reason: 'A second good player was executed (Leviathan)' }], action: 'Evil wins' });
        else
          out.push({ level: 'rule', text: `${s.name} is good: the first good execution. One more and evil wins.`, effects: [{ type: 'reminder', seatId: ctx.seat!.id, source: 'leviathan', label: 'Good Player Executed' }], action: 'Mark Good Player Executed' });
      }
      return out;
    },
    check: (ctx) => {
      if (!leviathanActive(ctx)) return [];
      const p = ctx.game.phase;
      if (p.kind !== 'day' && p.kind !== 'night') return [];
      const out: Hint[] = [];
      if (goodExecutions(ctx).length >= 2)
        out.push({ level: 'win', text: 'More than 1 good player has been executed: evil wins (Leviathan).', effects: [{ type: 'win', winner: 'evil', reason: 'Two good players were executed (Leviathan)' }], action: 'Evil wins' });
      if (p.n >= 6) {
        const mayor = ctx.h.holders('mayor').find((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));
        if (mayor && !ctx.game.executions.some((e) => e.day === 5))
          out.push({ level: 'win', text: `The Leviathan and ${mayor.name} (Mayor) were alive on day 5 with no execution: good wins (jinx).`, effects: [{ type: 'win', winner: 'good', reason: 'Mayor survived day 5 (Leviathan jinx)' }], action: 'Good wins' });
        else
          out.push({ level: 'win', text: 'Day 5 has ended with the Leviathan alive: evil wins.', effects: [{ type: 'win', winner: 'evil', reason: 'Day 5 ended (Leviathan)' }], action: 'Evil wins' });
      }
      return out;
    },
    tips: [
      'The Leviathan never kills at night. Every execution counts — even when the player survives (Virgin, Pacifist, Devil\'s Advocate...).',
      'If the Leviathan is drunk or poisoned at the moment it would win, evil does not win then.',
      'Jinxes: Leviathan nominating & executing the Soldier / Monk- or Innkeeper-protected / Exorcist-chosen player → good wins.',
    ],
  },

  // --- Lil' Monsta ---------------------------------------------------------
  {
    id: 'lilmonsta',
    // The Lil' Monsta token is not dealt to a player: the Demon slot becomes a Minion.
    distribution: (d) => ({ ...d, minion: d.minion + d.demon, demon: 0 }),
    firstNight: {
      choose: choosePlayers(1, "Who do the Minions choose to babysit Lil' Monsta?"),
      info: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return null;
        return {
          headline: `Wake ${t.name}: show YOU ARE + Lil' Monsta`,
          detail: `${t.name} holds Lil' Monsta and "is the Demon" until the Minions pass it on.`,
          cards: [{ kind: 'youAre', characters: ['lilmonsta'], players: [t.id] }],
        };
      },
      resolve: (ctx, c) => moveMonsta(ctx, c),
      hints: (ctx, c) => monstaHints(ctx, c, false),
    },
    otherNight: {
      choose: {
        players: 2,
        minPlayers: 1,
        prompt: "Who babysits Lil' Monsta tonight? Then (optional) who dies?",
        playerFilter: (_ctx, seat, picked) => (picked.length >= 1 && seat.dead ? 'Dead' : null),
      },
      info: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return null;
        return {
          headline: `Wake ${t.name}: show YOU ARE + Lil' Monsta`,
          cards: [{ kind: 'youAre', characters: ['lilmonsta'], players: [t.id] }],
        };
      },
      resolve: (ctx, c) => {
        const out = moveMonsta(ctx, c);
        const sitter = target(ctx, c);
        if (sitter && !ctx.h.isDrunkOrPoisoned(sitter)) out.push(...proposeDeath(ctx, target(ctx, c, 1), 'demon').effects);
        return out;
      },
      hints: (ctx, c) => monstaHints(ctx, c, true),
    },
    onDeath: (ctx, deadId) => {
      const s = ctx.h.seatById(deadId);
      if (!s || !ctx.h.hasReminder(s, 'lilmonsta', 'Is The Demon')) return [];
      return monstaDeath(ctx, s);
    },
    onExecute: (ctx, executedId) => {
      const s = ctx.h.seatById(executedId);
      if (!s || !ctx.h.hasReminder(s, 'lilmonsta', 'Is The Demon')) return [];
      if (s.character !== 'vizier' && s.character !== 'psychopath') return [];
      return [{ level: 'rule', source: s.character, text: `${s.name} (${ctx.h.charName(s.character)}) babysits Lil' Monsta and was executed: they die (jinx), so Lil' Monsta dies and good wins.` }];
    },
    check: (ctx) => {
      const p = ctx.game.phase;
      if (p.kind !== 'day' && p.kind !== 'night') return [];
      const sitter = babysitter(ctx);
      if (!sitter) return p.kind === 'day' ? [{ level: 'warn', text: "Nobody is marked as babysitting Lil' Monsta." }] : [];
      if (sitter.dead) return monstaDeath(ctx, sitter);
      const alive = ctx.h.alive().filter((s) => !s.isTraveller);
      if (alive.length <= 2)
        return [{ level: 'win', text: `Only ${alive.length} players are alive and ${sitter.name} babysits Lil' Monsta: evil wins.`, effects: [{ type: 'win', winner: 'evil', reason: 'Only two players remain' }], action: 'Evil wins' }];
      return [];
    },
    evilInfo: (_ctx, step) =>
      step === 'minionInfo'
        ? [{ level: 'info', text: "Lil' Monsta: skip Minion info — wake all Minions together at Lil' Monsta's step; they pick the babysitter." }]
        : [{ level: 'info', text: "Lil' Monsta: no Demon player to wake — skip Demon info (you may show the bluffs to the Minions)." }],
    evilInfoWakes: (ctx, step) =>
      step === 'minionInfo'
        ? "Lil' Monsta: skip — the Minions wake together at Lil' Monsta's step"
        : !ctx.h.demons().length
          ? "Lil' Monsta: no Demon player — skip Demon info"
          : undefined,
    tips: [
      "The babysitter 'is the Demon' (registers as the Demon) but keeps their own character and alignment. If they die, Lil' Monsta dies: good wins.",
      "If the babysitter is drunk or poisoned, Lil' Monsta's kill doesn't happen.",
      "Scarlet Woman jinx: if Lil' Monsta dies with 5+ players alive, the Scarlet Woman babysits for the rest of the game.",
    ],
  },

  // --- Lleech --------------------------------------------------------------
  {
    id: 'lleech',
    firstNight: {
      choose: choosePlayers(1, "Who is the Lleech's host?", notSelf),
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        return [
          { type: 'removeReminder', source: 'lleech', label: 'Host' },
          { type: 'removeReminder', source: 'lleech', label: 'Poisoned' },
          { type: 'reminder', seatId: t.id, source: 'lleech', label: 'Host' },
          { type: 'reminder', seatId: t.id, source: 'lleech', label: 'Poisoned' },
        ];
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        const out: Hint[] = [{ level: 'info', text: `${t.name} is poisoned while the Lleech lives. The Lleech cannot die while ${t.name} lives, and dies when ${t.name} dies.` }];
        if (isImpaired(ctx)) out.push(impairedNote(ctx, `${t.name} is not poisoned while the Lleech is impaired.`));
        return out;
      },
    },
    otherNight: killStep('Who does the Lleech kill?', (ctx, c) => {
      const v = target(ctx, c);
      const host = lleechHost(ctx);
      if (v && host && v.id === host.id && ctx.seat)
        return [{ level: 'rule', text: `${v.name} is the host: if they die, the Lleech (${ctx.seat.name}) dies too.`, effects: [{ type: 'kill', seatId: ctx.seat.id, cause: 'night', by: 'lleech', deferred: true }], action: `${ctx.seat.name} dies too` }];
      return [];
    }),
    protects: (ctx, t) => {
      if (!ctx.seat || t.id !== ctx.seat.id || isImpaired(ctx)) return null;
      const host = lleechHost(ctx);
      return host && !host.dead ? `${t.name} is the Lleech: it cannot die while its host ${host.name} lives.` : null;
    },
    onExecute: (ctx, executedId) => {
      if (!ctx.seat || executedId !== ctx.seat.id || isImpaired(ctx)) return [];
      const host = lleechHost(ctx);
      if (!host || host.dead) return [];
      return [{ level: 'rule', text: `The Lleech survives while ${host.name} (host) lives: say the player does not die, not why.` }];
    },
    onDeath: (ctx, deadId) => {
      if (!ctx.seat || ctx.seat.dead) return [];
      const host = lleechHost(ctx);
      if (!host || host.id !== deadId) return [];
      const kill: Effect = { type: 'kill', seatId: ctx.seat.id, cause: ctx.game.phase.kind === 'day' ? 'day' : 'night', by: 'lleech' };
      return [{ level: 'rule', text: `${host.name} was the Lleech's host: the Lleech (${ctx.seat.name}) dies now.`, effects: [kill], action: `${ctx.seat.name} dies` }];
    },
    tips: [
      "If the Lleech is drunk or poisoned, the host isn't poisoned and the Lleech can die normally.",
      'Slayer jinx: if the Slayer shoots the host, the host dies. Mastermind jinx: host executed with the Mastermind alive → the Lleech lives but loses its ability.',
    ],
  },

  // --- Lord of Typhon ------------------------------------------------------
  {
    id: 'lordoftyphon',
    distribution: (d) => ({ ...d, minion: d.minion + 1, townsfolk: Math.max(0, d.townsfolk - 1) }),
    setup: [
      {
        id: 'lordoftyphon:line',
        label: 'Seat the Minions in a line with the Lord of Typhon in the middle',
        choose: {
          characters: 4,
          characterPool: (ctx) => minionsInScript(ctx),
          prompt: 'Which Minions sit next to the Lord of Typhon? (order: left 1, right 1, left 2, right 2)',
        },
        suggest: (ctx) => {
          const minions = ctx.h.minions().map((s) => s.character!);
          return minions.length ? { targets: [], characters: minions } : null;
        },
        resolve: (ctx, c) => {
          const lot = ctx.h.holders('lordoftyphon')[0];
          if (!lot) return [];
          const slots = lineSlots(ctx, lot, c.characters.length);
          const sim = new Map(ctx.game.seats.map((s) => [s.id, s.character]));
          const out: Effect[] = [];
          c.characters.forEach((m, i) => {
            const slot = slots[i];
            if (!slot) return;
            const holder = [...sim.entries()].find(([id, ch]) => ch === m && id !== slot.id)?.[0];
            const displaced = sim.get(slot.id) ?? null;
            if (holder && displaced) {
              out.push({ type: 'setCharacter', seatId: holder, character: displaced });
              sim.set(holder, displaced);
            }
            out.push({ type: 'setCharacter', seatId: slot.id, character: m });
            sim.set(slot.id, m);
          });
          // One line per seat that actually changes (intermediate swaps collapse).
          return ctx.game.seats.filter((s) => sim.get(s.id) !== s.character).map((s): Effect => ({ type: 'setCharacter', seatId: s.id, character: sim.get(s.id)! }));
        },
        done: (ctx) => {
          const lot = ctx.h.holders('lordoftyphon')[0];
          return !!lot && evilLineOk(ctx, lot);
        },
      },
    ],
    firstNight: {
      info: (ctx) => {
        const lot = ctx.seat;
        if (!lot) return null;
        const minions = ctx.h.minions().filter((s) => !s.isTraveller);
        const caveats: Hint[] = evilLineOk(ctx, lot) ? [] : [{ level: 'warn', text: 'The Minions are not in an unbroken line with the Lord of Typhon in the middle — fix the seating first.' }];
        return {
          headline: `Wake ${names(minions)} one at a time: show YOU ARE + their Minion token, thumbs down`,
          detail: 'Do not wake the Lord of Typhon. Minion & Demon info run as normal.',
          cards: minions.map((s) => ({ kind: 'youAre' as const, characters: [s.character!], players: [s.id] })),
          caveats,
        };
      },
    },
    otherNight: killStep('Who does the Lord of Typhon kill?'),
    tips: [
      'Evil sits in a line: Minions outward from the Lord of Typhon on both sides (+1 Minion; Outsiders -? to +? is your choice).',
      'Summoner jinx: a summoned Lord of Typhon must neighbour a Minion, and their other neighbour becomes an evil Minion.',
    ],
  },

  // --- Ojo -----------------------------------------------------------------
  {
    id: 'ojo',
    otherNight: {
      choose: {
        characters: 1,
        characterPool: (ctx) => ctx.game.script.characters.filter((id) => ['townsfolk', 'outsider', 'minion', 'demon', 'traveller'].includes(ctx.char(id)?.team ?? '')),
        players: 1,
        minPlayers: 0,
        prompt: 'Which character does the Ojo choose? (Pick a player only if it is not in play or several hold it.)',
      },
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : ojoVictim(ctx, c).effects),
      hints: (ctx, c) => {
        if (!c.characters[0]) return [];
        if (isImpaired(ctx)) return [impairedNote(ctx, 'nobody dies.')];
        return ojoVictim(ctx, c).hints;
      },
    },
    tips: [
      'If the chosen character is not in play, you choose who dies — almost always a living good player.',
      'If the chosen character is in play but dead, nobody dies. Someone who only thinks they are that character (Drunk, Lunatic) does not count.',
    ],
  },

  // --- Riot ----------------------------------------------------------------
  {
    id: 'riot',
    setup: [
      {
        id: 'riot:day1',
        label: "Place the Riot's Day 1 reminder",
        choose: {},
        resolve: (ctx) => {
          const r = ctx.h.holders('riot')[0];
          return r ? [{ type: 'reminder', seatId: r.id, source: 'riot', label: 'Day 1' }] : [];
        },
        done: (ctx) => ctx.h.withReminder('riot').length > 0,
      },
    ],
    otherNight: {
      wake: (ctx) => {
        if (ctx.n > 3) return 'The riot already happened';
        // Minions who became Riot on night 3 don't run the Demon's step.
        const lead = ctx.h.withReminder('riot')[0];
        if (lead && ctx.seat && lead.id !== ctx.seat.id) return `Became Riot — handled at ${lead.name}'s step`;
        return true;
      },
      choose: sageJinxChoose('riot'),
      hints: (ctx, choice) => sageJinxHints(ctx, choice),
      info: (ctx) => {
        if (ctx.n !== 3) return { headline: `Move the Riot reminder to Day ${ctx.n}. Riot does not kill at night.` };
        const minions = ctx.h.minions();
        return {
          headline: `Move the Riot reminder to Day 3. Wake ${names(minions) || 'the Minions'}: show YOU ARE + Riot`,
          detail: 'The Minions become Riot. Tomorrow every nominee dies and must nominate again immediately.',
          cards: minions.map((s) => ({ kind: 'youAre' as const, characters: ['riot'], players: [s.id] })),
        };
      },
      resolve: (ctx, choice) => {
        if (!ctx.seat || ctx.n > 3) return [];
        const out: Effect[] = [
          ...[1, 2, 3].map((d): Effect => ({ type: 'removeReminder', seatId: ctx.seat!.id, source: 'riot', label: `Day ${d}` })),
          { type: 'reminder', seatId: ctx.seat.id, source: 'riot', label: `Day ${ctx.n}` },
        ];
        if (ctx.n === 3) for (const m of ctx.h.minions()) out.push({ type: 'setCharacter', seatId: m.id, character: 'riot', keepAlignment: true });
        out.push(...sageJinxResolve(ctx, choice, 'riot'));
        return out;
      },
    },
    onNominate: (ctx, nominatorId, nomineeId) => {
      if (todayNumber(ctx) !== 3) return [];
      const riots = ctx.h.holders('riot').filter((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));
      const nominee = ctx.h.seatById(nomineeId);
      if (!riots.length || !nominee) return [];
      const out = dayDeath(ctx, nominee, 'riot', `Riot: ${nominee.name} dies now, then must nominate an alive player immediately (count 3… 2… 1…). If nobody nominates, you nominate.`, `${nominee.name} dies`);
      const nominator = ctx.h.seatById(nominatorId);
      if (nominator?.character === 'riot') out.push(...nominateProtectedJinx(ctx, nominee, 'Riot'));
      return out;
    },
    // Day 3: nominees die instead of being voted on.
    noVote: (ctx) =>
      todayNumber(ctx) === 3 && ctx.h.holders('riot').some((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s))
        ? 'Riot: no votes today — every nominee dies, then nominates an alive player'
        : undefined,
    check: (ctx) => {
      if (todayNumber(ctx) !== 3) return [];
      const riots = ctx.h.holders('riot').filter((s) => !s.dead);
      if (!riots.length) return [];
      const out: Hint[] = [{ level: 'rule', text: 'Day 3 riot: nominations continue until all Riot are dead (good wins) or 2 players are alive (evil wins).' }];
      const mayor = ctx.h.holders('mayor').find((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));
      if (mayor)
        out.push({
          level: 'info',
          source: 'mayor',
          text: `${mayor.name} (Mayor) may stop the riot (jinx): good wins if only 1 Riot is alive, otherwise evil wins.`,
          effects: [riots.length === 1 ? { type: 'win', winner: 'good', reason: 'The Mayor stopped the riot with 1 Riot alive' } : { type: 'win', winner: 'evil', reason: 'The Mayor stopped the riot with several Riot alive' }],
          action: riots.length === 1 ? 'Mayor stops riot: good wins' : 'Mayor stops riot: evil wins',
        });
      return out;
    },
    tips: [
      'Riot never kills at night. On day 3 every nominee dies (no vote) and must nominate an alive player at once.',
      'Mayor jinx: the Mayor may stop the riot — good wins if only 1 Riot is alive then, otherwise evil wins.',
    ],
  },

  // --- Yaggababble ---------------------------------------------------------
  {
    id: 'yaggababble',
    firstNight: {
      choose: { text: { prompt: 'What is the secret phrase?', placeholder: 'e.g. “I am not the Demon”' } },
      info: (ctx, c) => {
        // The phrase being typed right now, else the one already recorded.
        const phrase = c.note || (ctx.seat ? ctx.h.mem<string>(`yaggababble:phrase:${ctx.seat.id}`) : undefined);
        return {
          headline: phrase ? `Show the secret phrase: “${phrase}”` : 'Show the Yaggababble their secret phrase (written, not spoken)',
          cards: [{ kind: 'custom', text: phrase ? `YOUR PHRASE IS: ${phrase}` : 'YOUR PHRASE IS…' }],
        };
      },
      resolve: (ctx, c) => (ctx.seat && c.note ? [{ type: 'memory', key: `yaggababble:phrase:${ctx.seat.id}`, value: c.note }] : []),
    },
    otherNight: {
      wake: (ctx) => (timesSaid(ctx, ctx.n - 1) > 0 ? true : 'Phrase not said yesterday'),
      choose: {
        players: 15,
        minPlayers: 0,
        prompt: 'Who dies? (up to one per time the phrase was said)',
        maxPlayersFn: (ctx) => timesSaid(ctx, ctx.n - 1),
        playerFilter: aliveOnly,
      },
      info: (ctx) => {
        const k = timesSaid(ctx, ctx.n - 1);
        return { headline: `The phrase was said ${k} time${k === 1 ? '' : 's'}: up to ${k} player${k === 1 ? '' : 's'} might die.`, detail: 'You choose how many of those deaths happen, and who.' };
      },
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : deaths(ctx, c.targets.map((id) => ctx.h.seatById(id))).effects),
      hints: (ctx, c) => {
        if (!c.targets.length) return [];
        if (isImpaired(ctx)) return [impairedNote(ctx, 'nobody dies (what matters is now, not when the phrase was said).')];
        const k = timesSaid(ctx, ctx.n - 1);
        if (c.targets.length > k) return [{ level: 'warn', text: `Only ${k} death${k === 1 ? '' : 's'}: the phrase was said ${k} time${k === 1 ? '' : 's'}.` }];
        return deaths(ctx, c.targets.map((id) => ctx.h.seatById(id))).hints;
      },
    },
    day: [
      {
        id: 'yaggababble:said',
        label: 'Phrase said (+1)',
        available: (ctx) => (todayNumber(ctx) !== null ? true : 'Only during the day'),
        resolve: (ctx) => {
          const day = todayNumber(ctx);
          if (!ctx.seat || day === null) return [];
          return [{ type: 'memory', key: saidKey(ctx.seat.id, day), value: timesSaid(ctx, day) + 1 }];
        },
      },
      {
        id: 'yaggababble:unsaid',
        label: 'Phrase count −1',
        available: (ctx) => {
          const day = todayNumber(ctx);
          return day !== null && timesSaid(ctx, day) > 0 ? true : 'Nothing counted today';
        },
        resolve: (ctx) => {
          const day = todayNumber(ctx);
          if (!ctx.seat || day === null) return [];
          return [{ type: 'memory', key: saidKey(ctx.seat.id, day), value: Math.max(0, timesSaid(ctx, day) - 1) }];
        },
      },
    ],
    tips: [
      'Only public utterances count — not whispers. Keep a private tally during the day.',
      'You may kill at any point after the Yaggababble\'s place in the night, up until dawn. Exorcist jinx: if chosen, no kills tonight.',
    ],
  },
];

// ---------------------------------------------------------------------------

function moveMonsta(ctx: RuleCtx, c: StepChoice): Effect[] {
  const t = target(ctx, c);
  if (!t) return [];
  return [
    { type: 'removeReminder', source: 'lilmonsta', label: 'Is The Demon' },
    { type: 'reminder', seatId: t.id, source: 'lilmonsta', label: 'Is The Demon' },
  ];
}

function monstaHints(ctx: RuleCtx, c: StepChoice, kills: boolean): Hint[] {
  const sitter = target(ctx, c);
  if (!sitter) return [];
  const out: Hint[] = [];
  if (sitter.dead) out.push({ level: 'warn', text: `${sitter.name} is dead — the babysitter must be alive.` });
  if (ctx.h.isGood(sitter)) out.push({ level: 'info', text: `${sitter.name} is good: they hold Lil' Monsta and register as the Demon, but stay good.` });
  if (ctx.h.alive().some((s) => s.character === 'magician'))
    out.push({ level: 'info', source: 'magician', text: "The Magician is alive: you choose which Minion babysits Lil' Monsta (jinx)." });
  if (kills) {
    const victim = target(ctx, c, 1);
    if (victim && ctx.h.isDrunkOrPoisoned(sitter)) out.push({ level: 'warn', text: `${sitter.name} (babysitter) is drunk or poisoned: nobody dies.` });
    else if (victim) out.push(...proposeDeath(ctx, victim, 'demon').hints);
    if (victim && victim.id === sitter.id) out.push({ level: 'warn', text: `Killing the babysitter kills Lil' Monsta: good wins.` });
  }
  return out;
}

function monstaDeath(ctx: RuleCtx, sitter: Seat): Hint[] {
  const sw = ctx.h.holders('scarletwoman').find((s) => !s.dead && !ctx.h.isDrunkOrPoisoned(s));
  const alive = ctx.h.alive().filter((s) => !s.isTraveller).length;
  if (sw && alive >= 5)
    return [
      {
        level: 'rule',
        source: 'scarletwoman',
        text: `${sitter.name} (babysitter) died with ${alive} alive: ${sw.name} (Scarlet Woman) babysits Lil' Monsta for the rest of the game (jinx).`,
        effects: [
          { type: 'removeReminder', source: 'lilmonsta', label: 'Is The Demon' },
          { type: 'reminder', seatId: sw.id, source: 'lilmonsta', label: 'Is The Demon' },
        ],
        action: `${sw.name} babysits`,
      },
    ];
  return [
    {
      level: 'win',
      text: `${sitter.name} was babysitting Lil' Monsta and died: Lil' Monsta dies, good wins.`,
      effects: [{ type: 'win', winner: 'good', reason: "Lil' Monsta died" }],
      action: 'Good wins',
    },
  ];
}

function ojoVictim(ctx: RuleCtx, c: StepChoice): { effects: Effect[]; hints: Hint[] } {
  const ch = c.characters[0];
  if (!ch) return { effects: [], hints: [] };
  const holders = ctx.h.holders(ch);
  const picked = target(ctx, c);
  const nm = ctx.h.charName(ch);
  if (holders.length === 1) {
    const r = proposeDeath(ctx, holders[0], 'demon');
    return { effects: r.effects, hints: [{ level: 'info', text: `${holders[0].name} is the ${nm}.` }, ...r.hints] };
  }
  if (holders.length > 1) {
    if (picked && holders.some((s) => s.id === picked.id)) return proposeDeath(ctx, picked, 'demon');
    return { effects: [], hints: [{ level: 'rule', text: `Several players are the ${nm} (${names(holders)}): pick which one dies.` }] };
  }
  if (!picked) return { effects: [], hints: [{ level: 'rule', text: `The ${nm} is not in play: you choose who dies — usually a living good player. Pick them.` }] };
  const r = proposeDeath(ctx, picked, 'demon');
  return { effects: r.effects, hints: [{ level: 'info', text: `The ${nm} is not in play: you chose ${picked.name}.` }, ...r.hints] };
}


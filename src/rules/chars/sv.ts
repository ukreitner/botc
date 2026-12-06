// Sects & Violets.
import type { Card, Seat, StepChoice } from '../../engine/types';
import type { AbilityRules, DayAction, Effect, Hint, InfoResult, NightAction, RuleCtx } from '../types';
import {
  aliveOnly,
  allOf,
  caveats,
  choosePlayers,
  isImpaired,
  moveReminder,
  notSelf,
  numberInfo,
  proposeDeath,
  protections,
  target,
  yesNoInfo,
} from '../common';

// ---------------------------------------------------------------------------
// Local helpers

const me = (ctx: RuleCtx): Seat => ctx.seat!;
const isGoodTeam = (t: string | undefined) => t === 'townsfolk' || t === 'outsider';
const memKey = (ctx: RuleCtx, what: string) => `${ctx.characterId}:${what}:${ctx.seat?.id ?? 'global'}`;

/** The day that just ended (night n → day n-1) or is running (day n). */
function currentOrLastDay(ctx: RuleCtx): number {
  return ctx.game.phase.kind === 'day' ? ctx.n : ctx.n - 1;
}

/** Nominations (not exiles) of a day. */
function nominationsOn(ctx: RuleCtx, day: number) {
  return ctx.game.nominations.filter((n) => n.day === day && !n.exile);
}

/** Did `seat` die "today or tonight" (relative to the current phase)? */
function diedRecently(ctx: RuleCtx, seat: Seat): boolean {
  const p = ctx.game.phase;
  if (p.kind !== 'night' && p.kind !== 'day') return false;
  const day = p.kind === 'night' ? p.n - 1 : p.n;
  const night = p.n;
  if (ctx.game.night?.pendingDeaths.some((d) => d.seatId === seat.id)) return true;
  return ctx.game.deaths.some(
    (d) => d.seatId === seat.id && ((d.phase === 'day' && d.n === day) || (d.phase === 'night' && d.n === night)),
  );
}

/** Was anybody executed on `day`? (Mutant/Cerenovus executions are recorded via the execute effect.) */
export function executedOnDay(ctx: RuleCtx, day: number): boolean {
  if (ctx.game.executions.some((e) => e.day === day)) return true;
  return ctx.game.deaths.some((d) => d.cause === 'execution' && d.phase === 'day' && d.n === day);
}

/** Seats in ring distance (shorter direction). */
function ringDistance(ctx: RuleCtx, a: Seat, b: Seat): number {
  const all = ctx.game.seats;
  const i = all.findIndex((s) => s.id === a.id);
  const j = all.findIndex((s) => s.id === b.id);
  const d = Math.abs(i - j);
  return Math.min(d, all.length - d);
}

/** Nearest Townsfolk counter-clockwise & clockwise (dead or alive; skipping everyone else). */
function townsfolkNeighbours(ctx: RuleCtx, seat: Seat, teamOf: (s: Seat) => string | undefined = (s) => ctx.h.team(s)): Seat[] {
  const nb = ctx.h.neighbours(seat, { skip: (s) => s.id === seat.id || teamOf(s) !== 'townsfolk' });
  if (!nb) return [];
  return nb[0].id === nb[1].id ? [nb[0]] : [nb[0], nb[1]];
}

function impairedHint(ctx: RuleCtx, what = 'nothing happens'): Hint[] {
  return isImpaired(ctx) ? [{ level: 'warn', text: `${me(ctx).name} is drunk or poisoned — ${what}.` }] : [];
}

function goodPool(ctx: RuleCtx): string[] {
  return [...ctx.h.scriptCharacters('townsfolk'), ...ctx.h.scriptCharacters('outsider')];
}

/** Demon night kill with protections. */
function demonKill(ctx: RuleCtx, c: StepChoice): { effects: Effect[]; hints: Hint[] } {
  if (isImpaired(ctx)) return { effects: [], hints: impairedHint(ctx, 'nobody dies') };
  return proposeDeath(ctx, target(ctx, c), 'demon');
}

function killAction(prompt: string, extra?: (ctx: RuleCtx, c: StepChoice, killed: boolean) => { effects: Effect[]; hints: Hint[] }): NightAction {
  const run = (ctx: RuleCtx, c: StepChoice) => {
    const k = demonKill(ctx, c);
    const killed = k.effects.some((e) => e.type === 'kill');
    const x = extra?.(ctx, c, killed) ?? { effects: [], hints: [] };
    return { effects: [...k.effects, ...x.effects], hints: [...k.hints, ...x.hints] };
  };
  return {
    choose: choosePlayers(1, prompt),
    resolve: (ctx, c) => (c.targets.length ? run(ctx, c).effects : []),
    hints: (ctx, c) => (c.targets.length ? run(ctx, c).hints : []),
  };
}

/** Juggler on a new seat (Philosopher/Pit-Hag/Barber): their "1st day" is the coming day. */
function jugglerStart(ctx: RuleCtx, seatId: string, character: string): Effect[] {
  if (character !== 'juggler') return [];
  const day = ctx.game.phase.kind === 'day' ? ctx.n + 1 : Math.max(1, ctx.n);
  return [{ type: 'memory', key: `juggler:firstday:${seatId}`, value: day }];
}

function dayOnly(ctx: RuleCtx): true | string {
  return ctx.game.phase.kind === 'day' ? true : 'Only during the day';
}

/** Execute a player outside the normal vote (Mutant / Cerenovus madness). */
function madnessExecution(ctx: RuleCtx, seatId: string, by: string): Effect[] {
  return [
    { type: 'log', text: `${ctx.h.name(seatId)} is executed for breaking madness`, seats: [seatId] },
    { type: 'execute', seatId, by },
  ];
}

const madnessExecHints: DayAction['hints'] = (ctx) => [
  { level: 'rule', text: 'This counts as today’s execution — no more nominations; the day ends.' },
  ...(ctx.h.vortoxActive() ? [{ level: 'info' as const, source: 'vortox', text: 'An execution happened: the Vortox does not win today.' }] : []),
];

// ---------------------------------------------------------------------------
// Info helpers

function clockmaker(ctx: RuleCtx): InfoResult {
  let demons = ctx.h.demons();
  const extra: string[] = [];
  if (!demons.length && ctx.h.inPlay('summoner')) {
    demons = ctx.h.holders('summoner');
    extra.push('Summoner registers as the Demon (jinx).');
  }
  const minions = ctx.h.minions().filter((m) => !demons.some((d) => d.id === m.id));
  if (!demons.length || !minions.length)
    return {
      headline: 'No Demon–Minion pair — give any number',
      detail: !demons.length ? 'No Demon in play.' : 'No Minion in play.',
      caveats: caveats(ctx),
    };
  let best = Infinity;
  let pair: [Seat, Seat] = [demons[0], minions[0]];
  for (const d of demons)
    for (const m of minions) {
      const x = ringDistance(ctx, d, m);
      if (x < best) {
        best = x;
        pair = [d, m];
      }
    }
  return numberInfo(best, `${pair[0].name} (${ctx.h.charName(pair[0].character)}) → ${pair[1].name} (${ctx.h.charName(pair[1].character)}). ${extra.join(' ')}`.trim(), caveats(ctx));
}

function dreamer(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  const t = target(ctx, c);
  if (!t?.character) return null;
  const real = t.character;
  const tTeam = ctx.h.team(t);
  const good = isGoodTeam(tTeam);
  const notInPlay = new Set(ctx.h.notInPlay());
  const opts = good
    ? [...ctx.h.scriptCharacters('minion'), ...ctx.h.scriptCharacters('demon')]
    : goodPool(ctx);
  const others = opts.filter((x) => x !== real);
  const fake = others.find((x) => notInPlay.has(x)) ?? others[0];
  if (vortoxed(ctx)) {
    // Vortox: both characters must be wrong — one good, one evil.
    const evilFake = [...ctx.h.scriptCharacters('minion'), ...ctx.h.scriptCharacters('demon')].filter((x) => x !== real);
    const goodFake = goodPool(ctx).filter((x) => x !== real);
    const pickFake = (xs: string[]) => xs.find((x) => notInPlay.has(x)) ?? xs[0];
    const shownV = [pickFake(goodFake), pickFake(evilFake)].filter(Boolean) as string[];
    return {
      headline: `Vortox: show ${shownV.map((x) => ctx.h.charName(x)).join(' & ')} (both wrong)`,
      detail: `${t.name} is really the ${ctx.h.charName(real)}. Any good + evil pair that excludes it works.`,
      cards: [{ kind: 'characters', characters: shownV, text: 'One of these is correct' }],
      caveats: caveats(ctx),
    };
  }
  const shown = fake ? (good ? [real, fake] : [fake, real]) : [real];
  return {
    headline: `Show ${shown.map((x) => ctx.h.charName(x)).join(' & ')}`,
    detail: `${t.name} is the ${ctx.h.charName(real)}. ${fake ? `${ctx.h.charName(fake)} is a suggested false ${good ? 'evil' : 'good'} token — any ${good ? 'Minion/Demon' : 'Townsfolk/Outsider'} works.` : ''}`.trim(),
    cards: [{ kind: 'characters', characters: shown, text: 'One of these is correct' }],
    caveats: caveats(ctx),
  };
}

/** A sober Townsfolk while the Vortox lives: their information must be false. */
function vortoxed(ctx: RuleCtx): boolean {
  return !!ctx.seat && ctx.h.vortoxActive() && ctx.h.team(ctx.seat) === 'townsfolk' && !isImpaired(ctx);
}

/** Seats whose character changed tonight (Pit-Hag, Fang Gu jump, Snake Charmer, Barber): they weren't that character during the day. */
function changedTonight(ctx: RuleCtx): Set<string> {
  const out = new Set<string>();
  for (const l of ctx.game.log) if (l.kind === 'character' && l.phase === 'night' && l.n === ctx.n) for (const id of l.seats ?? []) out.add(id);
  return out;
}

/** Caveat when "who was the Demon/Minion today" may differ from now. */
function changedCaveat(ctx: RuleCtx, changed: Set<string>, what: string): Hint[] {
  return changed.size
    ? [{ level: 'info', text: `${[...changed].map((id) => ctx.h.name(id)).join(', ')} changed character tonight — answer about who was ${what} during the day.` }]
    : [];
}

/** Replace the holder's nightly answer token (Flowergirl / Town Crier) with tonight's. */
function answerToken(ctx: RuleCtx, source: string, yes: boolean, yesLabel: string, noLabel: string): Effect[] {
  const self = me(ctx);
  return [
    { type: 'removeReminder', seatId: self.id, source, label: yesLabel },
    { type: 'removeReminder', seatId: self.id, source, label: noLabel },
    { type: 'reminder', seatId: self.id, source, label: yes ? yesLabel : noLabel },
  ];
}

function flowergirl(ctx: RuleCtx): InfoResult {
  const day = ctx.n - 1;
  const changed = changedTonight(ctx);
  const demons = new Set(ctx.h.demons().filter((s) => !changed.has(s.id)).map((s) => s.id));
  const voted = nominationsOn(ctx, day).filter((n) => n.votes.some((v) => demons.has(v)));
  const names = [...new Set(voted.flatMap((n) => n.votes.filter((v) => demons.has(v))))].map((id) => ctx.h.name(id));
  const res = yesNoInfo(
    voted.length > 0,
    voted.length
      ? `${names.join(' & ')} (Demon) voted on day ${day}: for ${voted.map((n) => ctx.h.name(n.nominee)).join(', ')}.`
      : `The Demon did not vote on any nomination on day ${day}.`,
    [...caveats(ctx), ...changedCaveat(ctx, changed, 'the Demon')],
  );
  return { ...res, effects: answerToken(ctx, 'flowergirl', voted.length > 0, 'Demon Voted', 'Demon Not Voted') };
}

function townCrier(ctx: RuleCtx): InfoResult {
  const day = ctx.n - 1;
  const changed = changedTonight(ctx);
  const minions = new Set(ctx.h.minions().filter((s) => !changed.has(s.id)).map((s) => s.id));
  const noms = nominationsOn(ctx, day).filter((n) => minions.has(n.nominator));
  const res = yesNoInfo(
    noms.length > 0,
    noms.length
      ? `${noms.map((n) => `${ctx.h.name(n.nominator)} nominated ${ctx.h.name(n.nominee)}`).join('; ')} (day ${day}).`
      : `No Minion nominated on day ${day}.`,
    [...caveats(ctx), ...changedCaveat(ctx, changed, 'a Minion')],
  );
  return { ...res, effects: answerToken(ctx, 'towncrier', noms.length > 0, 'Minion Nominated', 'Minions Not Nominated') };
}

function oracle(ctx: RuleCtx): InfoResult {
  const tonight = new Set(ctx.h.diedTonight().map((s) => s.id));
  const dead = ctx.game.seats.filter((s) => s.dead || tonight.has(s.id));
  const evil = dead.filter((s) => ctx.h.isEvil(s));
  return numberInfo(
    evil.length,
    evil.length ? `Dead & evil: ${evil.map((s) => s.name).join(', ')} (of ${dead.length} dead).` : `None of the ${dead.length} dead players is evil.`,
    caveats(ctx),
  );
}

/** Impairment reasons that make an ability work abnormally (ignores "used" No Ability markers). */
function abnormalReasons(ctx: RuleCtx, s: Seat): string[] {
  return ctx.h.impairments(s).filter((r) => !/^(Seamstress|Artist): No Ability$/.test(r));
}

function mathematician(ctx: RuleCtx): InfoResult {
  const self = me(ctx);
  const marked = ctx.h.withReminder('mathematician', 'Abnormal');
  const done = ctx.game.night?.done ?? [];
  const actedImpaired = ctx.game.seats.filter(
    (s) =>
      s.id !== self.id &&
      !marked.some((m) => m.id === s.id) &&
      abnormalReasons(ctx, s).length > 0 &&
      done.some((id) => id.endsWith(`:${s.id}`)),
  );
  const n = marked.length + actedImpaired.length;
  const parts: string[] = [];
  if (marked.length) parts.push(`Marked Abnormal: ${marked.map((s) => s.name).join(', ')}.`);
  if (actedImpaired.length) parts.push(`Acted tonight while drunk/poisoned: ${actedImpaired.map((s) => s.name).join(', ')}.`);
  if (!parts.length) parts.push('No Abnormal markers and nobody impaired has acted tonight.');
  const res = numberInfo(n, parts.join(' '), [
    ...caveats(ctx),
    {
      level: 'info',
      text: 'Best-effort count. Only count players whose ability actually worked abnormally since dawn because of another character (false info you gave, a failed kill/poison, the Drunk/Lunatic/Marionette, a Pit-Hag that did nothing…).',
    },
  ]);
  return { ...res, effects: [{ type: 'removeReminder', source: 'mathematician', label: 'Abnormal' }] };
}

function seamstress(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  const a = target(ctx, c, 0);
  const b = target(ctx, c, 1);
  if (!a || !b) return null;
  return yesNoInfo(a.alignment === b.alignment, `${a.name} is ${a.alignment}, ${b.name} is ${b.alignment}.`, caveats(ctx));
}

function onceUsed(ctx: RuleCtx): true | string {
  return ctx.h.mem(memKey(ctx, 'used')) ? 'Already used' : true;
}

// ---------------------------------------------------------------------------
// Philosopher

const philosopherKey = (seatId: string) => `philosopher:ability:${seatId}`;
/** The good character whose ability the Philosopher (seat) has gained, if any. */
export function philosopherAbility(ctx: RuleCtx, seat: Seat): string | undefined {
  return ctx.h.mem<string>(philosopherKey(seat.id));
}

function philosopherAction(): NightAction {
  return {
    wake: onceUsed,
    choose: {
      characters: 1,
      characterPool: (ctx) => goodPool(ctx).filter((x) => x !== 'philosopher'),
      minPlayers: 0, // "Done" with no character = not tonight
      prompt: 'Which good character does the Philosopher choose? (none = not tonight)',
    },
    cards: (_ctx, c) => (c.characters[0] ? [{ kind: 'youAre', characters: [c.characters[0]], text: 'You now have this ability' }] : []),
    resolve: (ctx, c) => {
      const x = c.characters[0];
      if (!x) return [];
      const self = me(ctx);
      const used: Effect = { type: 'memory', key: memKey(ctx, 'used'), value: x };
      if (isImpaired(ctx)) return [used];
      const holders = ctx.h.holders(x).filter((s) => s.id !== self.id);
      return [
        used,
        { type: 'memory', key: philosopherKey(self.id), value: x },
        { type: 'log', text: `${self.name} (Philosopher) gains the ${ctx.h.charName(x)} ability`, seats: [self.id] },
        ...holders.map((s): Effect => ({ type: 'reminder', seatId: s.id, source: 'philosopher', label: 'Drunk' })),
        ...jugglerStart(ctx, self.id, x),
      ];
    },
    hints: (ctx, c) => {
      const x = c.characters[0];
      if (!x) return [];
      const out: Hint[] = [];
      if (isImpaired(ctx))
        out.push({ level: 'warn', text: `${me(ctx).name} is drunk or poisoned: the ability is spent but they gain nothing (show the ${ctx.h.charName(x)} anyway).` });
      else {
        const holders = ctx.h.holders(x).filter((s) => s.id !== me(ctx).id);
        if (holders.length)
          out.push({ level: 'rule', text: `${holders.map((s) => s.name).join(' & ')} (the real ${ctx.h.charName(x)}) is drunk while the Philosopher has the ability.` });
        if (ctx.char(x)?.[ctx.isFirstNight ? 'firstNight' : 'otherNight'])
          out.push({ level: 'info', text: `Wake ${me(ctx).name} again at the ${ctx.h.charName(x)}'s place tonight.` });
      }
      if (x === 'bountyhunter') out.push({ level: 'info', source: 'bountyhunter', text: 'Jinx: a Philosopher-Bounty Hunter may turn a Townsfolk evil.' });
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Snake Charmer

function snakeSwap(ctx: RuleCtx, c: StepChoice): { effects: Effect[]; hints: Hint[]; info: InfoResult | null } {
  const t = target(ctx, c);
  const self = me(ctx);
  if (!t) return { effects: [], hints: [], info: null };
  const hints: Hint[] = [];
  if (t.character === 'recluse') hints.push({ level: 'info', source: 'recluse', text: `${t.name} is the Recluse — may register as the Demon (your call).` });
  if (ctx.h.team(t) !== 'demon') return { effects: [], hints, info: null };
  if (isImpaired(ctx)) return { effects: [], hints: [...hints, ...impairedHint(ctx, 'no swap')], info: null };
  const demonChar = t.character!;
  const effects: Effect[] = [
    { type: 'setCharacter', seatId: self.id, character: demonChar, keepAlignment: true },
    { type: 'setCharacter', seatId: t.id, character: 'snakecharmer', keepAlignment: true },
    { type: 'setAlignment', seatId: self.id, alignment: t.alignment },
    { type: 'setAlignment', seatId: t.id, alignment: self.alignment },
    { type: 'reminder', seatId: t.id, source: 'snakecharmer', label: 'Poisoned' },
    { type: 'memory', key: `snakecharmer:swapped:night${ctx.n}`, value: t.id },
  ];
  // The No Dashii's poison moves with it at once (the old No Dashii is now a Townsfolk).
  if (demonChar === 'nodashii') effects.push(...noDashiiPoison(ctx, self, (s) => (s.id === t.id ? 'townsfolk' : ctx.h.team(s))));
  hints.push({
    level: 'rule',
    text: `Swap! ${self.name} becomes the ${ctx.h.charName(demonChar)} (${t.alignment}); ${t.name} becomes the Snake Charmer (${self.alignment}) and is poisoned for the rest of the game. Wake ${t.name} too: YOU ARE Snake Charmer + alignment.`,
  });
  return {
    effects,
    hints,
    info: {
      headline: `Swap: ${self.name} is now the ${ctx.h.charName(demonChar)}`,
      detail: `${t.name} was the Demon.`,
      cards: [
        { kind: 'youAre', characters: [demonChar] },
        { kind: t.alignment === 'evil' ? 'youAreEvil' : 'youAreGood' },
      ],
    },
  };
}

function snakeAction(): NightAction {
  return {
    // The old Demon was only told they are now the Snake Charmer: they don't choose again tonight.
    wake: (ctx) => (ctx.h.mem<string>(`snakecharmer:swapped:night${ctx.n}`) === ctx.seat?.id ? 'Became the Snake Charmer tonight' : true),
    choose: choosePlayers(1, 'Who does the Snake Charmer choose?', aliveOnly),
    info: (ctx, c) => snakeSwap(ctx, c).info,
    resolve: (ctx, c) => snakeSwap(ctx, c).effects,
    hints: (ctx, c) => snakeSwap(ctx, c).hints,
  };
}

// ---------------------------------------------------------------------------
// Cerenovus / Witch

function cerenovusAction(): NightAction {
  return {
    choose: {
      players: 1,
      characters: 1,
      prompt: 'Who does the Cerenovus choose, and as which good character?',
      characterPool: (ctx) => [...goodPool(ctx), ...(ctx.h.scriptCharacters('minion').includes('goblin') ? ['goblin'] : [])],
    },
    cards: (_ctx, c) =>
      c.characters[0]
        ? [
            { kind: 'thisCharacterSelectedYou', characters: ['cerenovus'] },
            { kind: 'characters', characters: [c.characters[0]], text: 'You are mad that you are this character' },
          ]
        : [],
    resolve: (ctx, c) => (isImpaired(ctx) || !c.targets.length ? [] : moveReminder(ctx, c, 'Mad')),
    hints: (ctx, c) => {
      const t = target(ctx, c);
      if (!t) return [];
      if (isImpaired(ctx)) return impairedHint(ctx, `${t.name} is not mad (you may still wake them)`);
      return c.characters[0]
        ? [{ level: 'info', text: `Wake ${t.name}: show the Cerenovus and the ${ctx.h.charName(c.characters[0])}. Mad tomorrow, or may be executed.` }]
        : [];
    },
  };
}

function witchAction(first: boolean): NightAction {
  return {
    wake: first ? undefined : (ctx) => (ctx.h.aliveCount() <= 3 ? 'Just 3 players alive — no ability' : true),
    choose: choosePlayers(1, 'Who does the Witch curse?'),
    resolve: (ctx, c) => (isImpaired(ctx) || !c.targets.length ? [] : moveReminder(ctx, c, 'Cursed')),
    hints: (ctx, c) => (c.targets.length ? impairedHint(ctx, 'the curse has no effect') : []),
  };
}

// ---------------------------------------------------------------------------
// Fang Gu / Vigormortis / No Dashii

function fangGuJumped(ctx: RuleCtx): boolean {
  return !!ctx.h.mem('fanggu:jumped') || ctx.h.withReminder('fanggu', 'Once').length > 0;
}

const fangGuExtra = (ctx: RuleCtx, c: StepChoice, killed: boolean): { effects: Effect[]; hints: Hint[] } => {
  const t = target(ctx, c);
  if (!t || isImpaired(ctx)) return { effects: [], hints: [] };
  const hints: Hint[] = [];
  if (t.character === 'spy' && !fangGuJumped(ctx))
    hints.push({ level: 'info', source: 'spy', text: `${t.name} is the Spy — may register as an Outsider and jump (your call).` });
  if (ctx.h.team(t) !== 'outsider') return { effects: [], hints };
  if (fangGuJumped(ctx)) {
    hints.push({ level: 'info', text: 'The Fang Gu has already jumped this game — the Outsider simply dies.' });
    return { effects: [], hints };
  }
  if (!killed) {
    hints.push({ level: 'info', text: `${t.name} does not die, so there is no jump.` });
    return { effects: [], hints };
  }
  const self = me(ctx);
  const effects: Effect[] = [
    { type: 'cancelDeath', seatId: t.id },
    { type: 'setCharacter', seatId: t.id, character: 'fanggu', keepAlignment: true },
    { type: 'setAlignment', seatId: t.id, alignment: 'evil' },
    { type: 'reminder', seatId: t.id, source: 'fanggu', label: 'Once' },
    { type: 'memory', key: 'fanggu:jumped', value: t.id },
    { type: 'kill', seatId: self.id, cause: 'demon', by: 'fanggu', deferred: true },
  ];
  hints.push({
    level: 'rule',
    text: `Jump! ${t.name} (Outsider) becomes an evil Fang Gu and ${self.name} dies instead. Wake ${t.name}: YOU ARE Fang Gu, YOU ARE EVIL. They do not learn the Minions.`,
  });
  if (ctx.h.aliveInPlay('scarletwoman'))
    hints.push({ level: 'info', source: 'scarletwoman', text: 'Jinx: the Scarlet Woman stays the Scarlet Woman (no second Demon).' });
  return { effects, hints };
};

const vigormortisExtra = (ctx: RuleCtx, c: StepChoice, killed: boolean): { effects: Effect[]; hints: Hint[] } => {
  const t = target(ctx, c);
  if (!t || !killed || ctx.h.team(t) !== 'minion') return { effects: [], hints: [] };
  const nb = townsfolkNeighbours(ctx, t);
  const effects: Effect[] = [{ type: 'reminder', seatId: t.id, source: 'vigormortis', label: 'Has Ability' }];
  const hints: Hint[] = [{ level: 'rule', text: `${t.name} (Minion) keeps their ability while dead and poisons one Townsfolk neighbour.` }];
  if (nb.length) {
    // Default: the closer one; offer the other.
    const sorted = [...nb].sort((a, b) => ringDistance(ctx, t, a) - ringDistance(ctx, t, b));
    const [chosen, alt] = sorted;
    effects.push({ type: 'reminder', seatId: chosen.id, source: 'vigormortis', label: 'Poisoned' });
    if (alt)
      hints.push({
        level: 'info',
        text: `Poisoning ${chosen.name}; you may poison ${alt.name} instead.`,
        action: `Poison ${alt.name} instead`,
        effects: [
          { type: 'removeReminder', seatId: chosen.id, source: 'vigormortis', label: 'Poisoned' },
          { type: 'reminder', seatId: alt.id, source: 'vigormortis', label: 'Poisoned' },
        ],
      });
  }
  if (t.character === 'mastermind') hints.push({ level: 'info', source: 'mastermind', text: 'Jinx: a Mastermind with their ability keeps it even if the Vigormortis dies.' });
  return { effects, hints };
};

function noDashiiPoison(ctx: RuleCtx, nd: Seat, teamOf?: (s: Seat) => string | undefined): Effect[] {
  return [
    { type: 'removeReminder', source: 'nodashii', label: 'Poisoned' },
    ...townsfolkNeighbours(ctx, nd, teamOf).map((s): Effect => ({ type: 'reminder', seatId: s.id, source: 'nodashii', label: 'Poisoned' })),
  ];
}

function sameSet(a: Seat[], b: Seat[]): boolean {
  const x = new Set(a.map((s) => s.id));
  return a.length === b.length && b.every((s) => x.has(s.id));
}

// ---------------------------------------------------------------------------
// Barber / Sweetheart

function barberAction(): NightAction {
  const actingDemon = (ctx: RuleCtx) => ctx.h.demons().find((s) => !s.dead) ?? ctx.h.demons()[0];
  return {
    wake: (ctx) =>
      ctx.h.hasReminder(me(ctx), 'barber', 'Haircuts Tonight') || diedRecently(ctx, me(ctx)) ? true : 'The Barber did not die today or tonight',
    choose: {
      players: 2,
      minPlayers: 0,
      prompt: 'Which 2 players does the Demon swap? (none = no haircuts)',
      playerFilter: (ctx, s) => {
        const d = actingDemon(ctx);
        return ctx.h.team(s) === 'demon' && s.id !== d?.id ? 'Another Demon' : null;
      },
    },
    cards: () => [{ kind: 'thisCharacterSelectedYou', characters: ['barber'] }],
    resolve: (ctx, c) => {
      const clear: Effect = { type: 'removeReminder', seatId: me(ctx).id, source: 'barber', label: 'Haircuts Tonight' };
      const a = target(ctx, c, 0);
      const b = target(ctx, c, 1);
      if (!a || !b || isImpaired(ctx)) return [clear];
      return [
        clear,
        { type: 'setCharacter', seatId: a.id, character: b.character!, keepAlignment: true },
        { type: 'setCharacter', seatId: b.id, character: a.character!, keepAlignment: true },
        ...jugglerStart(ctx, a.id, b.character!),
        ...jugglerStart(ctx, b.id, a.character!),
      ];
    },
    hints: (ctx, c) => {
      const a = target(ctx, c, 0);
      const b = target(ctx, c, 1);
      const out: Hint[] = [{ level: 'info', text: 'Wake the Demon: show THIS CHARACTER SELECTED YOU + the Barber.' }];
      if (isImpaired(ctx)) return [...out, ...impairedHint(ctx, 'no swap happens')];
      if (a && b)
        out.push({
          level: 'rule',
          text: `${a.name} becomes the ${ctx.h.charName(b.character)}, ${b.name} becomes the ${ctx.h.charName(a.character)}. Alignments stay. Wake each with YOU ARE.`,
        });
      return out;
    },
  };
}

function sweetheartPlaced(ctx: RuleCtx): boolean {
  return ctx.h.withReminder('sweetheart', 'Drunk').length > 0 || !!ctx.h.mem(memKey(ctx, 'done'));
}

const sweetheartResolve = (ctx: RuleCtx, c: StepChoice): Effect[] => {
  const t = target(ctx, c);
  if (!t) return [];
  const done: Effect = { type: 'memory', key: memKey(ctx, 'done'), value: true };
  if (isImpaired(ctx)) return [done];
  return [done, { type: 'reminder', seatId: t.id, source: 'sweetheart', label: 'Drunk' }];
};

// ---------------------------------------------------------------------------
// The rules

export const rules: AbilityRules[] = [
  // ---- Townsfolk -----------------------------------------------------------
  {
    id: 'clockmaker',
    firstNight: { info: (ctx) => clockmaker(ctx) },
    tips: ['Count seats in the shorter direction; dead players and Travellers count as steps.', 'Summoner registers as the Demon (jinx).'],
  },
  {
    id: 'dreamer',
    firstNight: { choose: choosePlayers(1, 'Who does the Dreamer choose?', allOf(notSelf, (_c, s) => (s.isTraveller ? 'Traveller' : null))), info: dreamer },
    otherNight: { choose: choosePlayers(1, 'Who does the Dreamer choose?', allOf(notSelf, (_c, s) => (s.isTraveller ? 'Traveller' : null))), info: dreamer },
    tips: ['Vortox: show two wrong characters (one good, one evil).'],
  },
  {
    id: 'snakecharmer',
    firstNight: snakeAction(),
    otherNight: snakeAction(),
    tips: ['The new Snake Charmer (old Demon) stays poisoned for the rest of the game.'],
  },
  {
    id: 'mathematician',
    firstNight: { info: (ctx) => mathematician(ctx) },
    otherNight: { info: (ctx) => mathematician(ctx) },
    tips: ['Place an Abnormal reminder whenever an ability works abnormally because of another character (e.g. poisoned player given false info).'],
  },
  {
    id: 'flowergirl',
    otherNight: { info: (ctx) => flowergirl(ctx) },
    tips: ['Votes for exiles do not count; a dead Demon spending a ghost vote does.'],
  },
  {
    id: 'towncrier',
    otherNight: { info: (ctx) => townCrier(ctx) },
    tips: ['Only nominations count — not calling for a Traveller’s exile.'],
  },
  {
    id: 'oracle',
    otherNight: { info: (ctx) => oracle(ctx) },
    tips: ['Counts alignment, not character: dead evil Travellers and turned Townsfolk count.'],
  },
  {
    id: 'savant',
    day: [
      {
        id: 'savant:visit',
        label: 'Savant visit',
        available: (ctx) => {
          const d = dayOnly(ctx);
          if (d !== true) return d;
          if (me(ctx).dead) return 'Dead';
          return ctx.h.mem(`savant:day${ctx.n}:${ctx.seat?.id}`) ? 'Already visited today' : true;
        },
        resolve: (ctx, c) => [
          { type: 'memory', key: `savant:day${ctx.n}:${ctx.seat?.id}`, value: c.note ?? true },
          { type: 'log', text: `Savant (${ctx.seat?.name}) visited${c.note ? `: ${c.note}` : ''}`, seats: ctx.seat ? [ctx.seat.id] : [] },
        ],
        hints: (ctx) => [
          { level: 'info', text: 'Give 2 statements: exactly 1 true, 1 false. Write them down first.' },
          ...(isImpaired(ctx) ? [{ level: 'warn' as const, text: 'Drunk or poisoned: both statements may be false.' }] : []),
          ...(ctx.h.vortoxActive() ? [{ level: 'rule' as const, source: 'vortox', text: 'Vortox: both statements must be false.' }] : []),
        ],
      },
    ],
  },
  {
    id: 'artist',
    day: [
      {
        id: 'artist:question',
        label: 'Artist question',
        available: (ctx) => {
          const d = dayOnly(ctx);
          if (d !== true) return d;
          if (me(ctx).dead) return 'Dead';
          return ctx.h.mem(memKey(ctx, 'used')) ? 'Already used' : true;
        },
        resolve: (ctx, c) => [
          { type: 'memory', key: memKey(ctx, 'used'), value: c.note ?? true },
          { type: 'reminder', seatId: me(ctx).id, source: 'artist', label: 'No Ability' },
          { type: 'log', text: `Artist (${me(ctx).name}) asked${c.note ? `: ${c.note}` : ' a question'}`, seats: [me(ctx).id] },
        ],
        hints: (ctx) => [
          { level: 'info', text: 'Answer the yes/no question truthfully.' },
          ...(isImpaired(ctx) ? [{ level: 'warn' as const, text: 'Drunk or poisoned: you may answer falsely.' }] : []),
          ...(ctx.h.vortoxActive() ? [{ level: 'rule' as const, source: 'vortox', text: 'Vortox: the answer must be false.' }] : []),
        ],
      },
    ],
  },
  {
    id: 'seamstress',
    firstNight: {
      wake: onceUsed,
      choose: choosePlayers(2, 'Which 2 players does the Seamstress choose? (none = not tonight)', notSelf, 0),
      info: seamstress,
      resolve: (ctx, c) =>
        c.targets.length >= 2
          ? [
              { type: 'memory', key: memKey(ctx, 'used'), value: true },
              { type: 'reminder', seatId: me(ctx).id, source: 'seamstress', label: 'No Ability' },
            ]
          : [],
    },
    otherNight: {
      wake: onceUsed,
      choose: choosePlayers(2, 'Which 2 players does the Seamstress choose? (none = not tonight)', notSelf, 0),
      info: seamstress,
      resolve: (ctx, c) =>
        c.targets.length >= 2
          ? [
              { type: 'memory', key: memKey(ctx, 'used'), value: true },
              { type: 'reminder', seatId: me(ctx).id, source: 'seamstress', label: 'No Ability' },
            ]
          : [],
    },
    tips: ['The ability is spent even if drunk or poisoned.'],
  },
  {
    id: 'philosopher',
    firstNight: philosopherAction(),
    otherNight: philosopherAction(),
    // The Philosopher stays the Philosopher (registers as such) and also has the chosen ability.
    actsAs: (ctx) => {
      const x = ctx.seat ? philosopherAbility(ctx, ctx.seat) : undefined;
      return x ? [x] : [];
    },
    onDeath: (ctx, deadId) => {
      if (!ctx.seat || deadId !== ctx.seat.id) return [];
      const drunk = ctx.h.withReminder('philosopher', 'Drunk');
      if (!drunk.length) return [];
      return [
        {
          level: 'rule',
          text: `The Philosopher died: ${drunk.map((s) => s.name).join(', ')} is sober again.`,
          effects: [{ type: 'removeReminder', source: 'philosopher', label: 'Drunk' }],
          action: 'Remove Drunk',
        },
      ];
    },
    check: (ctx) => {
      if (!ctx.seat || ctx.seat.dead || !isImpaired(ctx)) return [];
      const drunk = ctx.h.withReminder('philosopher', 'Drunk');
      return drunk.length
        ? [{ level: 'info', text: `${ctx.seat.name} (Philosopher) is drunk or poisoned: ${drunk.map((s) => s.name).join(', ')} is sober while it lasts.` }]
        : [];
    },
    tips: [
      'The Philosopher keeps their token and gains the ability: they still register as the Philosopher.',
      'If the chosen character is in play, that player is drunk while the Philosopher is sober & alive — remove the Drunk reminder if the Philosopher dies.',
      'Drunk/poisoned when choosing: the ability is spent and nothing is gained.',
    ],
  },
  {
    id: 'sage',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => (demonKiller(ctx) || sageJinxChosen(ctx) ? true : 'Not killed by the Demon tonight'),
      info: (ctx) => sageInfo(ctx),
      resolve: (ctx) => [
        { type: 'reminder', seatId: me(ctx).id, source: 'sage', label: 'Woke' },
        // Leviathan/Riot jinx: the Sage used their ability; they don't die.
        ...(['leviathan', 'riot'] as const).map((source): Effect => ({ type: 'removeReminder', seatId: me(ctx).id, source, label: 'Chose Sage' })),
      ],
    },
    tips: ['Pit-Hag “arbitrary” deaths are not Demon kills — the Sage does not wake.'],
  },
  {
    id: 'juggler',
    day: [
      {
        id: 'juggler:guess',
        label: 'Juggler guesses',
        available: (ctx) => {
          const d = dayOnly(ctx);
          if (d !== true) return d;
          if (me(ctx).dead) return 'Dead';
          if (ctx.h.mem(memKey(ctx, 'guesses'))) return 'Already juggled';
          const first = ctx.h.mem<number>(`juggler:firstday:${ctx.seat?.id}`) ?? 1;
          return ctx.n === first ? true : 'Only on the Juggler’s first day';
        },
        choose: {
          players: 5,
          minPlayers: 1,
          characters: 5,
          prompt: 'Pick up to 5 players, then their guessed characters in the same order',
          characterPool: (ctx) => ctx.h.scriptCharacters().filter((x) => ctx.char(x)?.team !== 'fabled' && ctx.char(x)?.team !== 'loric'),
        },
        resolve: (ctx, c) => {
          const pairs = jugglerPairs(ctx, c);
          const correct = pairs.filter((p) => p.correct).length;
          return [
            { type: 'memory', key: memKey(ctx, 'guesses'), value: { day: ctx.n, pairs: pairs.map(({ seatId, character }) => ({ seatId, character })) } },
            ...Array.from({ length: correct }, (): Effect => ({ type: 'reminder', seatId: me(ctx).id, source: 'juggler', label: 'Correct' })),
          ];
        },
        hints: (ctx, c) => {
          const pairs = jugglerPairs(ctx, c);
          const out: Hint[] = [];
          if (pairs.length)
            out.push({
              level: 'info',
              text: `${pairs.filter((p) => p.correct).length} correct: ${pairs.map((p) => `${ctx.h.name(p.seatId)} as ${ctx.h.charName(p.character)} ${p.correct ? '✓' : '✗'}`).join(', ')}.`,
            });
          if (c.targets.length !== c.characters.length) out.push({ level: 'warn', text: 'Pick one character per player.' });
          for (const p of pairs) {
            const s = ctx.h.seatById(p.seatId);
            const mis = s && ctx.h.misregistration(s);
            if (mis && !p.correct) out.push({ level: 'info', source: s!.character!, text: `${s!.name}: ${mis} You may count this guess.` });
          }
          return out;
        },
      },
    ],
    otherNight: {
      wake: (ctx) => {
        const g = ctx.h.mem<{ day: number }>(memKey(ctx, 'guesses'));
        if (!g) return 'Did not juggle';
        return g.day === ctx.n - 1 ? true : 'Only the night after their first day';
      },
      info: (ctx) => {
        const n = me(ctx).reminders.filter((r) => r.source === 'juggler' && r.label === 'Correct').length;
        return {
          ...numberInfo(n, `${n} Correct reminder${n === 1 ? '' : 's'} placed during the day.`, caveats(ctx)),
          effects: [{ type: 'removeReminder', seatId: me(ctx).id, source: 'juggler', label: 'Correct' }],
        };
      },
    },
    tips: ['Only tonight’s drunkenness matters: guessed while poisoned but sober now = true number.'],
  },
  // ---- Outsiders -----------------------------------------------------------
  {
    id: 'barber',
    worksWhenDead: true,
    otherNight: barberAction(),
    onDeath: (ctx, deadId) =>
      ctx.seat && deadId === ctx.seat.id
        ? [
            {
              level: 'rule',
              text: `${ctx.seat.name} (Barber) died: tonight the Demon may swap 2 players’ characters.`,
              effects: [{ type: 'reminder', seatId: ctx.seat.id, source: 'barber', label: 'Haircuts Tonight' }],
              action: 'Haircuts tonight',
            },
          ]
        : [],
  },
  {
    id: 'sweetheart',
    worksWhenDead: true,
    otherNight: {
      wake: (ctx) => {
        if (sweetheartPlaced(ctx)) return 'Drunk already chosen';
        return me(ctx).dead || diedRecently(ctx, me(ctx)) ? true : 'The Sweetheart has not died';
      },
      choose: choosePlayers(1, 'Who is drunk from now on? (Storyteller’s choice — nobody wakes)'),
      resolve: sweetheartResolve,
      hints: (ctx, c) => (c.targets.length ? impairedHint(ctx, 'nobody becomes drunk') : []),
    },
    day: [
      {
        id: 'sweetheart:drunk',
        label: 'Sweetheart: choose the drunk',
        available: (ctx) => (!me(ctx).dead ? 'The Sweetheart is alive' : sweetheartPlaced(ctx) ? 'Already chosen' : true),
        choose: choosePlayers(1, 'Who is drunk from now on?'),
        resolve: sweetheartResolve,
        hints: (ctx) => impairedHint(ctx, 'nobody becomes drunk'),
      },
    ],
    onDeath: (ctx, deadId) =>
      ctx.seat && deadId === ctx.seat.id && !sweetheartPlaced(ctx)
        ? [{ level: 'rule', text: `${ctx.seat.name} (Sweetheart) died: choose 1 player to be drunk from now on — it starts immediately.` }]
        : [],
  },
  {
    id: 'klutz',
    onDeath: (ctx, deadId) =>
      ctx.seat && deadId === ctx.seat.id
        ? [{ level: 'rule', text: `${ctx.seat.name} (Klutz) must publicly choose an alive player as soon as they learn they died: if evil, good loses.` }]
        : [],
    day: [
      {
        id: 'klutz:choose',
        label: 'Klutz chooses',
        available: (ctx) => (!me(ctx).dead ? 'The Klutz is alive' : ctx.h.mem(memKey(ctx, 'used')) ? 'Already chosen' : true),
        choose: choosePlayers(1, 'Who does the Klutz choose?', aliveOnly),
        resolve: (ctx, c) =>
          c.targets.length
            ? [
                { type: 'memory', key: memKey(ctx, 'used'), value: c.targets[0] },
                { type: 'log', text: `Klutz (${me(ctx).name}) chose ${ctx.h.name(c.targets[0])}`, seats: [me(ctx).id, c.targets[0]] },
              ]
            : [],
        hints: (ctx, c) => {
          const t = target(ctx, c);
          if (!t) return [];
          const out: Hint[] = [];
          const mis = ctx.h.misregistration(t);
          if (mis) out.push({ level: 'info', source: t.character!, text: `${t.name}: ${mis}` });
          if (!ctx.h.isEvil(t)) return [...out, { level: 'info', text: `${t.name} is good — the game goes on.` }];
          if (isImpaired(ctx)) return [...out, ...impairedHint(ctx, 'the game goes on')];
          // "Your team loses": an (evil) Klutz's own team is evil.
          const klutzEvil = ctx.h.isEvil(me(ctx));
          const winner = klutzEvil ? 'good' : 'evil';
          return [
            ...out,
            {
              level: 'win',
              text: `${t.name} is evil — the Klutz’s team (${klutzEvil ? 'evil' : 'good'}) loses.`,
              effects: [{ type: 'win', winner, reason: 'The Klutz chose an evil player' }],
              action: `${klutzEvil ? 'Good' : 'Evil'} wins`,
            },
          ];
        },
      },
    ],
  },
  {
    id: 'mutant',
    day: [
      {
        id: 'mutant:execute',
        label: 'Execute the Mutant (broke madness)',
        available: (ctx) => {
          const d = dayOnly(ctx);
          if (d !== true) return d;
          if (me(ctx).dead) return 'Dead';
          return executedOnDay(ctx, ctx.n) ? 'Someone was already executed today' : true;
        },
        resolve: (ctx) => madnessExecution(ctx, me(ctx).id, 'mutant'),
        hints: (ctx, c) => [
          ...(isImpaired(ctx) ? [{ level: 'info' as const, text: 'The Mutant is drunk/poisoned — no need to execute.' }] : []),
          ...madnessExecHints!(ctx, c),
        ],
      },
    ],
    tips: ['Executing the Mutant is optional; it ends the day like any execution.'],
  },

  // ---- Minions -------------------------------------------------------------
  {
    id: 'cerenovus',
    firstNight: cerenovusAction(),
    otherNight: cerenovusAction(),
    expires: { Mad: 'dusk' },
    atDawn: (ctx) => {
      const mad = ctx.h.withReminder('cerenovus', 'Mad');
      const c = ctx.h.lastChoice('cerenovus', ctx.seat?.id);
      return mad.map((s) => ({
        level: 'info' as const,
        text: `Watch ${s.name}: mad they are the ${c?.characters[0] ? ctx.h.charName(c.characters[0]) : '?'} today, or may be executed.`,
      }));
    },
    day: [
      {
        id: 'cerenovus:execute',
        label: 'Execute for breaking madness',
        available: (ctx) => {
          const d = dayOnly(ctx);
          if (d !== true) return d;
          if (!ctx.h.withReminder('cerenovus', 'Mad').some((s) => !s.dead)) return 'Nobody alive is mad';
          return executedOnDay(ctx, ctx.n) ? 'Someone was already executed today' : true;
        },
        choose: choosePlayers(1, 'Who broke their madness?', (ctx, s) =>
          s.dead ? 'Dead' : ctx.h.hasReminder(s, 'cerenovus', 'Mad') ? null : 'Not mad'),
        resolve: (ctx, c) => (c.targets[0] ? madnessExecution(ctx, c.targets[0], 'cerenovus') : []),
        hints: madnessExecHints,
      },
    ],
    tips: ['A madness execution is optional and counts as the day’s execution.'],
  },
  {
    id: 'eviltwin',
    setup: [
      {
        id: 'eviltwin:twin',
        label: 'Choose the Evil Twin’s good twin',
        choose: choosePlayers(1, 'Who is the good twin?', (ctx, s) =>
          ctx.seat && s.id === ctx.seat.id ? 'Not themself' : ctx.seat && s.alignment === ctx.seat.alignment ? 'Same alignment' : s.isTraveller ? 'Traveller' : null),
        suggest: (ctx) => {
          const opts = ctx.game.seats.filter((s) => s.id !== ctx.seat?.id && !s.isTraveller && s.alignment !== ctx.seat?.alignment);
          const p = ctx.h.pick(opts);
          return p ? { targets: [p.id], characters: [] } : null;
        },
        resolve: (ctx, c) => moveReminder(ctx, c, 'Twin'),
        done: (ctx) => ctx.h.withReminder('eviltwin', 'Twin').length > 0,
      },
    ],
    firstNight: {
      info: (ctx) => {
        const twin = goodTwin(ctx);
        if (!twin) return { headline: 'Mark the good twin first (setup)', caveats: [] };
        return {
          headline: `Wake ${me(ctx).name} & ${twin.name} together`,
          detail: `Show ${twin.name} the Evil Twin token; show ${me(ctx).name} the ${ctx.h.charName(twin.character)}.`,
          cards: [
            { kind: 'thisPlayerIs', characters: [twin.character!], players: [twin.id] },
            { kind: 'thisPlayerIs', characters: ['eviltwin'], players: [me(ctx).id] },
          ],
        };
      },
    },
    onExecute: (ctx, executedId) => {
      const twin = goodTwin(ctx);
      if (!twin || twin.id !== executedId || me(ctx).dead) return [];
      if (isImpaired(ctx)) return impairedHint(ctx, 'evil does not win from the twin’s execution');
      return [{ level: 'win', text: `${twin.name}, the good twin, is executed — evil wins.`, effects: [{ type: 'win', winner: 'evil', reason: 'The good twin was executed' }], action: 'Evil wins' }];
    },
    // While both twins live (and the Evil Twin is sober), a dead Demon does not end the game.
    modifyWin: (ctx, win) => {
      const twin = goodTwin(ctx);
      return win.kind === 'demonDead' && twin && !twin.dead && !me(ctx).dead && !isImpaired(ctx) ? null : undefined;
    },
    check: (ctx) => {
      const twin = goodTwin(ctx);
      if (!twin || twin.dead || me(ctx).dead || isImpaired(ctx)) return [];
      if (ctx.h.demons().some((d) => !d.dead)) return [];
      return [{ level: 'rule', text: `Both twins (${me(ctx).name} & ${twin.name}) are alive: good can’t win yet.` }];
    },
    tips: ['A dead Evil Twin has no ability: the good twin’s execution no longer wins.'],
  },
  {
    id: 'witch',
    firstNight: witchAction(true),
    otherNight: witchAction(false),
    expires: { Cursed: 'dusk' },
    onNominate: (ctx, nominatorId) => {
      const s = ctx.h.seatById(nominatorId);
      if (!s || !ctx.h.hasReminder(s, 'witch', 'Cursed') || s.dead) return [];
      const nom = [...ctx.game.nominations].reverse().find((n) => n.nominator === nominatorId);
      if (nom?.exile) return [];
      if (me(ctx).dead || isImpaired(ctx) || ctx.h.aliveCount() <= 3)
        return [{ level: 'info', text: `${s.name} is Cursed, but the Witch has no ability now — nothing happens.` }];
      return [
        { level: 'rule', text: `${s.name} is Cursed and nominated — they die. The nomination still goes ahead.`, effects: [{ type: 'kill', seatId: s.id, cause: 'day', by: 'witch' }], action: `${s.name} dies` },
        ...protections(ctx, s, 'day', 'witch'),
      ];
    },
    check: (ctx) =>
      ctx.h.aliveCount() <= 3 && ctx.h.withReminder('witch', 'Cursed').length
        ? [{ level: 'rule', text: 'Just 3 players alive: the Witch loses her ability — remove the curse.', effects: [{ type: 'removeReminder', source: 'witch', label: 'Cursed' }], action: 'Remove curse' }]
        : [],
  },
  {
    id: 'pithag',
    otherNight: {
      choose: {
        players: 1,
        characters: 1,
        prompt: 'Who does the Pit-Hag choose, and what do they become?',
        characterPool: (ctx) => ctx.h.scriptCharacters().filter((x) => ['townsfolk', 'outsider', 'minion', 'demon'].includes(ctx.char(x)?.team ?? '')),
      },
      cards: (_ctx, c) => (c.characters[0] ? [{ kind: 'youAre', characters: [c.characters[0]] }] : []),
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        const x = c.characters[0];
        if (!t || !x || isImpaired(ctx) || ctx.h.inPlay(x)) return [];
        const out: Effect[] = [{ type: 'setCharacter', seatId: t.id, character: x, keepAlignment: true }, ...jugglerStart(ctx, t.id, x)];
        if (x === 'nodashii') out.push(...noDashiiPoison(ctx, t));
        if (ctx.char(x)?.team === 'demon') out.push({ type: 'memory', key: `pithag:arbitrary:night${ctx.n}`, value: t.id });
        return out;
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        const x = c.characters[0];
        if (!t || !x) return [];
        if (isImpaired(ctx)) return impairedHint(ctx, 'no change');
        if (ctx.h.inPlay(x)) return [{ level: 'info', text: `The ${ctx.h.charName(x)} is already in play — nothing happens; nobody wakes.` }];
        const out: Hint[] = [{ level: 'info', text: `Wake ${t.name}: YOU ARE ${ctx.h.charName(x)}. They stay ${t.alignment}.` }];
        if (ctx.char(x)?.team === 'demon')
          out.push({ level: 'rule', text: 'A Demon was made: deaths tonight are arbitrary — kill or protect anyone (these deaths are the Pit-Hag’s, not the Demon’s).' });
        if (ctx.h.team(t) === 'demon' && ctx.char(x)?.team !== 'demon')
          out.push({ level: 'warn', text: `${t.name} stops being the Demon — if no Demon remains, good wins.` });
        if (x === 'nodashii') out.push({ level: 'info', source: 'nodashii', text: 'The No Dashii’s nearest Townsfolk are poisoned from now on (reminders placed).' });
        if (x === 'eviltwin') out.push({ level: 'info', source: 'eviltwin', text: 'The new Evil Twin needs a twin of the opposite alignment; wake both.' });
        if (x === 'damsel') out.push({ level: 'info', source: 'damsel', text: 'Jinx: you choose which player becomes the Damsel.' });
        if (['cultleader', 'goon', 'ogre', 'politician'].includes(x) && t.alignment === 'evil')
          out.push({ level: 'info', source: x, text: `Jinx: an evil ${ctx.h.charName(x)} made by the Pit-Hag can't turn good by its own ability.` });
        return out;
      },
    },
    tips: ['Characters already in play: nothing happens.', 'The player keeps their alignment.'],
  },

  // ---- Demons --------------------------------------------------------------
  {
    id: 'fanggu',
    otherNight: killAction('Who does the Fang Gu attack?', fangGuExtra),
    tips: ['The jump happens only if the Outsider would actually die, and only once per game (Once reminder).'],
  },
  {
    id: 'vigormortis',
    otherNight: killAction('Who does the Vigormortis attack?', vigormortisExtra),
    check: (ctx) => {
      const vig = ctx.h.holders('vigormortis');
      if (vig.some((s) => !s.dead)) return [];
      const marks = [...ctx.h.withReminder('vigormortis', 'Has Ability'), ...ctx.h.withReminder('vigormortis', 'Poisoned')];
      if (!marks.length) return [];
      return [
        {
          level: 'rule',
          text: 'The Vigormortis is dead: killed Minions lose their ability and their poisoned neighbours are healthy.',
          effects: [
            { type: 'removeReminder', source: 'vigormortis', label: 'Has Ability' },
            { type: 'removeReminder', source: 'vigormortis', label: 'Poisoned' },
          ],
          action: 'Remove reminders',
        },
      ];
    },
    tips: ['Dead Minions with Has Ability still wake and act.', 'Jinx: a Mastermind keeps their ability if the Vigormortis dies.'],
  },
  {
    id: 'nodashii',
    setup: [
      {
        id: 'nodashii:poison',
        label: 'Poison the No Dashii’s nearest Townsfolk',
        choose: { players: 0, prompt: 'The two nearest Townsfolk (one each way) are poisoned.' },
        suggest: () => ({ targets: [], characters: [] }),
        resolve: (ctx) => (ctx.seat ? noDashiiPoison(ctx, ctx.seat) : []),
        done: (ctx) => !!ctx.seat && sameSet(ctx.h.withReminder('nodashii', 'Poisoned'), townsfolkNeighbours(ctx, ctx.seat)),
      },
    ],
    otherNight: killAction('Who does the No Dashii attack?'),
    check: (ctx) => {
      const nd = ctx.seat;
      if (!nd || ctx.game.phase.kind === 'setup') return [];
      const marked = ctx.h.withReminder('nodashii', 'Poisoned');
      if (nd.dead) {
        if (ctx.h.holders('nodashii').some((s) => !s.dead) || !marked.length) return [];
        return [{ level: 'rule', text: 'The No Dashii is dead: its neighbours are no longer poisoned.', effects: [{ type: 'removeReminder', source: 'nodashii', label: 'Poisoned' }], action: 'Remove poison' }];
      }
      const want = townsfolkNeighbours(ctx, nd);
      if (sameSet(marked, want)) return [];
      return [
        {
          level: 'rule',
          text: `The No Dashii’s nearest Townsfolk are ${want.map((s) => s.name).join(' & ') || 'nobody'} — move the Poisoned reminders.`,
          effects: noDashiiPoison(ctx, nd),
          action: 'Move poison',
        },
      ];
    },
    tips: ['Neighbours skip Outsiders, Minions and Travellers, dead or alive.'],
  },
  {
    id: 'vortox',
    otherNight: killAction('Who does the Vortox attack?'),
    atDusk: (ctx) => {
      if (!ctx.seat || ctx.seat.dead || isImpaired(ctx)) return [];
      const day = currentOrLastDay(ctx);
      if (day < 1 || executedOnDay(ctx, day)) return [];
      return [{ level: 'win', text: `Nobody was executed on day ${day} and the Vortox is alive — evil wins.`, effects: [{ type: 'win', winner: 'evil', reason: 'No execution while the Vortox lives' }], action: 'Evil wins' }];
    },
    check: (ctx) => {
      if (ctx.game.phase.kind !== 'day' || !ctx.seat || ctx.seat.dead || isImpaired(ctx) || executedOnDay(ctx, ctx.n)) return [];
      return [{ level: 'rule', text: 'Vortox: if nobody is executed today, evil wins.' }];
    },
    tips: ['Townsfolk information must be false while the Vortox is alive & sober.', 'A drunk/poisoned Vortox: info may be true and no-execution doesn’t lose.'],
  },
];

// ---------------------------------------------------------------------------
// Late helpers (used above)

function goodTwin(ctx: RuleCtx): Seat | undefined {
  return ctx.h.withReminder('eviltwin', 'Twin')[0];
}

/** If the Sage (ctx.seat) was killed by a Demon tonight, the Demon character id. */
function demonKiller(ctx: RuleCtx): string | null {
  const s = me(ctx);
  const isDemon = (id: string | undefined) => !!id && ctx.char(id)?.team === 'demon';
  const pending = ctx.game.night?.pendingDeaths.find((d) => d.seatId === s.id);
  if (pending) return pending.cause === 'demon' && isDemon(pending.by) ? pending.by : null;
  const d = ctx.game.deaths.find((x) => x.seatId === s.id && x.phase === 'night' && x.n === ctx.n);
  return d && d.cause === 'demon' && isDemon(d.by) ? d.by! : null;
}

/** Leviathan/Riot jinx: the Demon chose the Sage tonight. */
function sageJinxChosen(ctx: RuleCtx): boolean {
  const self = me(ctx);
  return self.reminders.some((r) => (r.source === 'leviathan' || r.source === 'riot') && r.label === 'Chose Sage');
}

function sageInfo(ctx: RuleCtx): InfoResult | null {
  const killer = demonKiller(ctx);
  const self = me(ctx);
  const demon = (killer && ctx.h.holders(killer).find((s) => s.id !== self.id)) ?? ctx.h.demons()[0];
  if (!demon) return null;
  if (vortoxed(ctx)) {
    // Vortox: neither player may be the Demon.
    const two = ctx.game.seats.filter((s) => s.id !== self.id && ctx.h.team(s) !== 'demon' && !s.dead).slice(0, 2);
    return {
      headline: `Vortox: point at ${two.map((s) => s.name).join(' & ')} (neither is the Demon)`,
      detail: `${demon.name} is the ${ctx.h.charName(demon.character)} — do NOT point at them. Any two non-Demons work.`,
      cards: [{ kind: 'custom', players: two.map((s) => s.id), text: 'One of these players is the Demon' }],
      caveats: caveats(ctx),
    };
  }
  const other = ctx.game.seats.find((s) => s.id !== demon.id && s.id !== self.id && !s.dead && ctx.h.team(s) !== 'demon');
  const players = other ? [demon.id, other.id] : [demon.id];
  const card: Card = { kind: 'custom', players, text: 'One of these players is the Demon' };
  return {
    headline: `Point at ${demon.name}${other ? ` & ${other.name}` : ''}`,
    detail: `${demon.name} is the ${ctx.h.charName(demon.character)}; ${other ? `${other.name} is a suggested second player — any player works.` : ''}`.trim(),
    cards: [card],
    caveats: caveats(ctx),
  };
}

function jugglerPairs(ctx: RuleCtx, c: StepChoice): { seatId: string; character: string; correct: boolean }[] {
  const out: { seatId: string; character: string; correct: boolean }[] = [];
  c.targets.forEach((seatId, i) => {
    const character = c.characters[i];
    if (!character) return;
    out.push({ seatId, character, correct: ctx.h.seatById(seatId)?.character === character });
  });
  return out;
}

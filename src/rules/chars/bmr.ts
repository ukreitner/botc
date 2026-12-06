// Bad Moon Rising.
import type { Card, Seat, StepChoice } from '../../engine/types';
import { buildNight } from '../../engine/night';
import type { AbilityRules, Effect, Hint, InfoResult, NightAction, RuleCtx } from '../types';
import { allRules } from '../registry';
import {
  aliveOnly,
  allOf,
  caveats,
  choosePlayers,
  exorcisedKey,
  isImpaired,
  moveReminder,
  notSelf,
  numberInfo,
  proposeDeath,
  protections,
  remindOnTargets,
  target,
} from '../common';

// ---------------------------------------------------------------------------
// Local helpers

type Filter = NonNullable<NonNullable<NightAction['choose']>['playerFilter']>;

const me = (ctx: RuleCtx): Seat => ctx.seat!;
const names = (seats: (Seat | undefined)[]) => seats.filter(Boolean).map((s) => s!.name).join(' & ');
const sober = (ctx: RuleCtx, s: Seat | null | undefined) => !!s && !s.dead && !ctx.h.isDrunkOrPoisoned(s);

/** Seat that the engine-recorded choice of `cid` targeted on night `n` (first target). */
function choiceOnNight(ctx: RuleCtx, cid: string, n: number): StepChoice | undefined {
  return ctx.h.mem<StepChoice>(`choice:${cid}:night${n}`);
}

/** "Different to last night" filter for Devil's Advocate / Exorcist. */
const notLastNight =
  (cid: string): Filter =>
  (ctx, seat) =>
    choiceOnNight(ctx, cid, ctx.n - 1)?.targets.includes(seat.id) ? 'Chosen last night' : null;

/** Deaths that happened during day `day`. */
function diedOnDay(ctx: RuleCtx, day: number): Seat[] {
  return ctx.game.deaths
    .filter((d) => d.phase === 'day' && d.n === day)
    .map((d) => ctx.h.seatById(d.seatId))
    .filter((s): s is Seat => !!s);
}

/** Was this Demon chosen by a sober Exorcist tonight? (The engine skips its step; proposeDeath blocks its kills.) */
function exorcised(ctx: RuleCtx): boolean {
  return !!ctx.seat && ctx.h.mem<string>(exorcisedKey(ctx.n)) === ctx.seat.id;
}

/** Memory key the Lunatic's fake Demon choices are stored under (per night). */
export const lunaticKey = (n: number) => `lunatic:night${n}`;
interface LunaticChoice {
  seatId: string;
  perceived: string;
  targets: string[];
}

/** Zombuul that has "died" once and is only registering as dead. */
function fakedZombuul(ctx: RuleCtx, s: Seat): boolean {
  return s.character === 'zombuul' && s.dead && !!ctx.h.mem(`zombuul:faked:${s.id}`) && !ctx.h.mem(`zombuul:dead:${s.id}`);
}

/** Effects of a faked-dead Zombuul truly dying. */
function zombuulTrueDeath(s: Seat): Effect[] {
  return [
    { type: 'memory', key: `zombuul:dead:${s.id}`, value: true },
    { type: 'removeReminder', seatId: s.id, source: 'zombuul', label: 'Dead' },
    { type: 'log', text: `${s.name} (Zombuul) truly dies`, seats: [s.id] },
  ];
}

/** Killed earlier tonight: the death is queued until dawn but has already happened. */
function diedTonight(ctx: RuleCtx, s: Seat): boolean {
  return !!ctx.game.night?.pendingDeaths.some((p) => p.seatId === s.id);
}

/** Multiple kills in order (Po, Shabaloth). */
function killAll(ctx: RuleCtx, victims: (Seat | undefined)[], kind: 'demon' | 'night'): { effects: Effect[]; hints: Hint[] } {
  const effects: Effect[] = [];
  const hints: Hint[] = [];
  for (const v of victims) {
    const r = proposeDeath(ctx, v, kind);
    effects.push(...r.effects);
    hints.push(...r.hints);
  }
  if (victims.length > 1) hints.push({ level: 'info', text: 'Resolve the deaths in the order chosen — one death can change the next (e.g. a Tea Lady losing a good neighbour).' });
  return { effects, hints };
}

/** Hints every Demon step on this script shares: exorcism, Lunatic choices. */
function demonNotes(ctx: RuleCtx): Hint[] {
  const out: Hint[] = [];
  const lun = ctx.h.mem<LunaticChoice>(lunaticKey(ctx.n));
  if (lun && lun.seatId !== ctx.seat?.id && ctx.seat && ctx.h.team(ctx.seat) === 'demon') {
    out.push({
      level: 'rule',
      source: 'lunatic',
      text: lun.targets.length
        ? `The Lunatic (${ctx.h.name(lun.seatId)}) chose ${lun.targets.map((t) => ctx.h.name(t)).join(' & ')}: show the Demon the Lunatic token, point at ${ctx.h.name(lun.seatId)}, then at each chosen player.`
        : `The Lunatic (${ctx.h.name(lun.seatId)}) chose no one tonight.`,
    });
  }
  return out;
}

function onceUsed(ctx: RuleCtx, cid: string): number | undefined {
  return ctx.seat ? ctx.h.mem<number>(`${cid}:used:${ctx.seat.id}`) : undefined;
}
/** Once-per-game wake: still "woke" on the night it was used (Chambermaid). */
function oncePerGameWake(cid: string) {
  return (ctx: RuleCtx): true | string => {
    const used = onceUsed(ctx, cid);
    return used !== undefined && used < ctx.n ? 'Already used' : true;
  };
}
const useOnce = (ctx: RuleCtx, cid: string): Effect[] => [
  { type: 'memory', key: `${cid}:used:${me(ctx).id}`, value: ctx.n },
  { type: 'reminder', seatId: me(ctx).id, source: cid, label: 'No Ability' },
];

const impairedHint = (ctx: RuleCtx, what: string): Hint => ({
  level: 'warn',
  text: `${me(ctx).name} is drunk or poisoned — ${what}`,
});

// ---------------------------------------------------------------------------
// Chambermaid: who woke tonight due to their own ability?

/** Steps that appear on the night sheet but where the player does not wake. */
const NO_WAKE_OTHER = new Set(['gossip', 'tinker', 'moonchild', 'grandmother', 'banshee', 'legion', 'yaggababble', 'leviathan', 'xaan']);
const WAKE_WORDS = /\b(wakes?|points?|shows?|nods?|shakes?|chooses?|selects?|learns?|signal)\b/i;

function wokeTonight(ctx: RuleCtx, s: Seat): { woke: boolean; why: string } {
  const g = ctx.game;
  const done = new Set(g.night?.done ?? []);
  const skipped = new Set(g.night?.skipped ?? []);
  const first = ctx.n === 1;
  for (const st of buildNight(g, ctx.n)) {
    if (st.kind !== 'character' || st.seatId !== s.id || !st.characterId) continue;
    if (skipped.has(st.id)) continue;
    const cid = st.characterId;
    if (!first && NO_WAKE_OTHER.has(cid)) continue;
    if (!WAKE_WORDS.test(st.reminder)) continue;
    if (cid === 'courtier' && (ctx.h.mem<number>(`courtier:used:${s.id}`) ?? ctx.n) < ctx.n) continue; // counter only
    if (ctx.h.mem<string>(exorcisedKey(ctx.n)) === s.id && ctx.char(cid)?.team === 'demon' && !st.perceivedOnly) continue;
    if (done.has(st.id) || st.wakes === true) {
      const label = ctx.h.charName(cid);
      return { woke: true, why: st.perceivedOnly ? `${s.name} woke as the ${label} (thinks they are)` : `${s.name} woke (${label})` };
    }
  }
  return { woke: false, why: `${s.name} did not wake` };
}

function chambermaid(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  if (c.targets.length < 2) return null;
  const picked = c.targets.map((t) => ctx.h.seatById(t)).filter((s): s is Seat => !!s);
  const res = picked.map((s) => wokeTonight(ctx, s));
  const n = res.filter((r) => r.woke).length;
  const cav = caveats(ctx);
  for (const s of picked)
    if (s.perceived && s.perceived !== s.character)
      cav.push({ level: 'info', text: `${s.name} only thinks they are the ${ctx.h.charName(s.perceived)} — counted as waking if they woke for it (your call).` });
  return numberInfo(n, `${res.map((r) => r.why).join('; ')}. Includes players still to wake later tonight.`, cav);
}

const chambermaidNight: NightAction = {
  wake: (ctx) => (ctx.h.alive().filter((s) => s.id !== ctx.seat?.id).length < 2 ? 'Fewer than 2 other players alive' : true),
  choose: choosePlayers(2, 'Which 2 players does the Chambermaid choose?', allOf(aliveOnly, notSelf)),
  info: chambermaid,
};

// ---------------------------------------------------------------------------
// Courtier

const COURTIER_STEPS: Record<string, string | null> = { 'Drunk 3': 'Drunk 2', 'Drunk 2': 'Drunk 1', 'Drunk 1': null };

function courtierCountdown(ctx: RuleCtx): { seat: Seat; label: string }[] {
  const out: { seat: Seat; label: string }[] = [];
  for (const s of ctx.game.seats) for (const r of s.reminders) if (r.source === 'courtier' && r.label in COURTIER_STEPS) out.push({ seat: s, label: r.label });
  return out;
}

const courtierNight: NightAction = {
  wake: (ctx) => {
    const used = onceUsed(ctx, 'courtier');
    if (used === undefined || used >= ctx.n) return true;
    return courtierCountdown(ctx).length ? true : 'Already used';
  },
  // minPlayers 0: "Done" with no character = not tonight (and the counter nights once used).
  choose: { characters: 1, minPlayers: 0, prompt: 'Which character does the Courtier choose? (none = not tonight)' },
  resolve: (ctx, c) => {
    const out: Effect[] = [];
    const used = onceUsed(ctx, 'courtier');
    if (used !== undefined && used < ctx.n) {
      for (const { seat, label } of courtierCountdown(ctx)) {
        out.push({ type: 'removeReminder', seatId: seat.id, source: 'courtier', label });
        const next = COURTIER_STEPS[label];
        if (next) out.push({ type: 'reminder', seatId: seat.id, source: 'courtier', label: next });
        else out.push({ type: 'reminder', seatId: me(ctx).id, source: 'courtier', label: 'No Ability' });
      }
      return out;
    }
    const chosen = c.characters[0];
    if (!chosen) return out;
    out.push({ type: 'memory', key: `courtier:used:${me(ctx).id}`, value: ctx.n });
    const holders = ctx.h.holders(chosen);
    if (isImpaired(ctx) || !holders.length) out.push({ type: 'reminder', seatId: me(ctx).id, source: 'courtier', label: 'No Ability' });
    else for (const h of holders) out.push({ type: 'reminder', seatId: h.id, source: 'courtier', label: 'Drunk 3' });
    return out;
  },
  hints: (ctx, c) => {
    const out: Hint[] = [];
    const used = onceUsed(ctx, 'courtier');
    if (used !== undefined && used < ctx.n) {
      const cd = courtierCountdown(ctx);
      out.push({
        level: 'info',
        text: `Ability already used — don't wake the Courtier. Confirm to advance the counter: ${cd.map((x) => `${x.seat.name} ${x.label} → ${COURTIER_STEPS[x.label] ?? 'sober'}`).join(', ')}.`,
      });
      if (isImpaired(ctx)) out.push({ level: 'warn', text: `While the Courtier is drunk or poisoned, ${names(cd.map((x) => x.seat))} is not actually drunk.` });
      return out;
    }
    const chosen = c.characters[0];
    if (!chosen) return [{ level: 'info', text: 'No character chosen: the ability is not used tonight.' }];
    if (isImpaired(ctx)) return [impairedHint(ctx, 'the ability is spent but no one becomes drunk.')];
    const holders = ctx.h.holders(chosen);
    if (holders.length) out.push({ level: 'info', text: `${names(holders)} (${ctx.h.charName(chosen)}) is drunk for 3 nights & 3 days.` });
    else out.push({ level: 'info', text: `The ${ctx.h.charName(chosen)} is not in play: nothing happens, the ability is spent.` });
    const believers = ctx.game.seats.filter((s) => s.perceived === chosen && s.character !== chosen);
    for (const b of believers) out.push({ level: 'info', text: `${b.name} only thinks they are the ${ctx.h.charName(chosen)} — they are not affected.` });
    return out;
  },
};

// ---------------------------------------------------------------------------
// Exorcist

const exorcistNight: NightAction = {
  choose: choosePlayers(1, 'Who does the Exorcist choose?', notLastNight('exorcist')),
  info: (ctx, c) => {
    const t = target(ctx, c);
    if (!t) return null;
    if (ctx.h.team(t) !== 'demon') return { headline: `${t.name} is not the Demon — nothing happens`, caveats: misregCaveat(ctx, t, 'Demon') };
    if (isImpaired(ctx))
      return { headline: `${t.name} is the Demon, but the Exorcist is drunk or poisoned: don’t wake them`, detail: 'Nothing happens; the Demon acts as normal.', caveats: [impairedHint(ctx, 'the Demon learns nothing and acts as normal.')] };
    const card: Card = { kind: 'thisCharacterSelectedYou', characters: ['exorcist'], players: [me(ctx).id] };
    return {
      headline: `Wake ${t.name} (${ctx.h.charName(t.character)}): show the Exorcist token, point at ${me(ctx).name}`,
      detail: 'The Demon does not act tonight.',
      cards: [card],
      caveats: [],
    };
  },
  resolve: (ctx, c) => {
    const t = target(ctx, c);
    const out = moveReminder(ctx, c, 'Chosen');
    if (t && !isImpaired(ctx) && ctx.h.team(t) === 'demon') out.push({ type: 'memory', key: exorcisedKey(ctx.n), value: t.id });
    return out;
  },
  hints: (ctx, c) => {
    const t = target(ctx, c);
    if (!t) return [];
    if (t.character === 'lunatic')
      return [{ level: 'info', text: `${t.name} is the Lunatic: you may wake them as if exorcised (show the Exorcist token, point at ${me(ctx).name}). The real Demon still acts.` }];
    if (ctx.h.team(t) === 'demon' && !isImpaired(ctx))
      return [{ level: 'rule', text: `${t.name} doesn't wake to use their Demon ability tonight (no kill). Other Demon abilities still work (Pukka's poison victim still dies, Zombuul still survives its first death).` }];
    return [];
  },
};

function misregCaveat(ctx: RuleCtx, t: Seat, what: string): Hint[] {
  const m = ctx.h.misregistration(t);
  return m ? [{ level: 'info', source: t.character ?? undefined, text: `${t.name}: ${m} You may treat them as the ${what}.` }] : [];
}

// ---------------------------------------------------------------------------
// Innkeeper / Sailor / Tea Lady / Fool / Devil's Advocate / Pacifist

const innkeeperNight: NightAction = {
  choose: {
    ...choosePlayers(2, 'Which 2 players does the Innkeeper protect?'),
    yesNo: { prompt: 'Which of them is drunk?', yes: '1st pick', no: '2nd pick' },
  },
  resolve: (ctx, c) => {
    if (isImpaired(ctx) || c.targets.length < 2) return [];
    const drunk = c.targets[c.yes === false ? 1 : 0];
    return [...remindOnTargets(ctx, c, 'Safe'), { type: 'reminder', seatId: drunk, source: 'innkeeper', label: 'Drunk' }];
  },
  hints: (ctx, c) => {
    if (c.targets.length < 2) return [];
    if (isImpaired(ctx)) return [impairedHint(ctx, 'no one is protected and no one is made drunk.')];
    const drunk = ctx.h.seatById(c.targets[c.yes === false ? 1 : 0]);
    const out: Hint[] = [{ level: 'info', text: `${names(c.targets.map((t) => ctx.h.seatById(t)))} can't die tonight; ${drunk?.name} is drunk until dusk.` }];
    if (drunk?.id === me(ctx).id) out.push({ level: 'warn', text: `The Innkeeper made themself drunk: no one is actually protected tonight.` });
    return out;
  },
};

const sailorNight: NightAction = {
  choose: { ...choosePlayers(1, 'Who does the Sailor choose?', aliveOnly), yesNo: { prompt: 'Who is drunk?', yes: 'The Sailor', no: 'The chosen player' } },
  resolve: (ctx, c) => {
    const t = target(ctx, c);
    if (!t || isImpaired(ctx)) return [];
    const drunk = c.yes || t.id === me(ctx).id ? me(ctx).id : t.id;
    return [{ type: 'removeReminder', source: 'sailor', label: 'Drunk' }, { type: 'reminder', seatId: drunk, source: 'sailor', label: 'Drunk' }];
  },
  hints: (ctx, c) => {
    const t = target(ctx, c);
    if (!t) return [];
    if (isImpaired(ctx)) return [impairedHint(ctx, 'no one becomes drunk, and the Sailor can die tonight.')];
    const sailorDrunk = c.yes || t.id === me(ctx).id;
    return [{ level: 'info', text: sailorDrunk ? `${me(ctx).name} (Sailor) is drunk until dusk — they can die.` : `${t.name} is drunk until dusk.` }];
  },
};

function teaLadyProtected(ctx: RuleCtx): Seat[] {
  const tl = ctx.seat;
  if (!tl || tl.dead) return [];
  const nb = ctx.h.aliveNeighbours(tl);
  if (!nb || nb[0].id === nb[1].id) return [];
  return nb.every((s) => ctx.h.isGood(s)) ? nb : [];
}

// ---------------------------------------------------------------------------
// Pukka / Po / Shabaloth / Zombuul

const pukkaFirst: NightAction = {
  choose: choosePlayers(1, 'Who does the Pukka poison?'),
  resolve: (ctx, c) => (isImpaired(ctx) ? [] : remindOnTargets(ctx, c, 'Poisoned')),
  hints: (ctx, c) => [...(isImpaired(ctx) && c.targets.length ? [impairedHint(ctx, 'no one is poisoned.')] : []), ...demonNotes(ctx)],
};

/** Players the Pukka poisoned on a previous night (tonight's choice is not placed yet). */
function pukkaPrevious(ctx: RuleCtx): Seat[] {
  return ctx.h.withReminder('pukka', 'Poisoned');
}

const pukkaOther: NightAction = {
  // Exorcised: the Pukka doesn't wake, but last night's poisoned player still dies.
  actsWhenExorcised: true,
  choose: { ...choosePlayers(1, 'Who does the Pukka poison?'), minPlayers: 0 },
  resolve: (ctx, c) => {
    if (isImpaired(ctx)) return [];
    const prev = pukkaPrevious(ctx);
    const out: Effect[] = prev.map((s) => ({ type: 'removeReminder', seatId: s.id, source: 'pukka', label: 'Poisoned' }) as Effect);
    if (!exorcised(ctx)) out.push(...remindOnTargets(ctx, c, 'Poisoned'));
    for (const p of prev) out.push(...proposeDeath(ctx, p, 'demon', 'demon', { ignoreExorcist: true }).effects);
    return out;
  },
  hints: (ctx, c) => {
    const out: Hint[] = [];
    if (exorcised(ctx))
      out.push({ level: 'rule', source: 'exorcist', text: "Exorcised: don't wake the Pukka and poison no one new — but last night's poisoned player still dies." });
    if (isImpaired(ctx)) {
      out.push(impairedHint(ctx, 'no new poisoning and the previously poisoned player does not die tonight.'));
      return [...out, ...demonNotes(ctx)];
    }
    const prev = pukkaPrevious(ctx);
    for (const p of prev) {
      const r = proposeDeath(ctx, p, 'demon', 'demon', { ignoreExorcist: true });
      out.push(...r.hints);
      out.push({ level: 'info', text: `${p.name} (poisoned last night) dies and becomes healthy. Resolve their death abilities as poisoned.` });
    }
    const t = target(ctx, c);
    if (t && !exorcised(ctx) && prev.some((p) => p.id === t.id)) out.push({ level: 'info', text: `${t.name} is chosen again: they die tonight (still poisoned when they die).` });
    return [...out, ...demonNotes(ctx)];
  },
};

function poCharged(ctx: RuleCtx): boolean {
  const last = ctx.seat ? ctx.h.mem<{ night: number; none: boolean }>(`po:last:${ctx.seat.id}`) : undefined;
  return !!last && last.none && last.night < ctx.n;
}

const poOther: NightAction = {
  choose: {
    players: 3,
    minPlayers: 0,
    prompt: 'Who does the Po kill? (no one = 3 kills next night)',
    playerFilter: (ctx, seat, picked) => {
      if (picked.some((p) => p.id === seat.id)) return null;
      const max = poCharged(ctx) ? 3 : 1;
      return picked.length >= max ? (max === 1 ? 'Only 1 player tonight' : 'Already 3 players') : null;
    },
  },
  resolve: (ctx, c) => {
    const out: Effect[] = [{ type: 'memory', key: `po:last:${me(ctx).id}`, value: { night: ctx.n, none: c.targets.length === 0 } }];
    if (poCharged(ctx)) out.push({ type: 'removeReminder', seatId: me(ctx).id, source: 'po', label: '3 Attacks' });
    if (!c.targets.length) {
      out.push({ type: 'reminder', seatId: me(ctx).id, source: 'po', label: '3 Attacks' });
      return out;
    }
    if (isImpaired(ctx)) return out;
    out.push(...killAll(ctx, c.targets.map((t) => ctx.h.seatById(t)), 'demon').effects);
    return out;
  },
  hints: (ctx, c) => {
    const out: Hint[] = [];
    const charged = poCharged(ctx);
    if (charged) out.push({ level: 'rule', text: 'The Po chose no one last time: they choose 3 players tonight.' });
    if (charged && c.targets.length > 0 && c.targets.length < 3) out.push({ level: 'warn', text: `Only ${c.targets.length} of 3 players chosen.` });
    if (!c.targets.length) out.push({ level: 'info', text: 'No one chosen: no deaths tonight, and the Po chooses 3 players next night.' });
    else if (isImpaired(ctx)) out.push(impairedHint(ctx, 'no one dies.'));
    else out.push(...killAll(ctx, c.targets.map((t) => ctx.h.seatById(t)), 'demon').hints);
    return [...out, ...demonNotes(ctx)];
  },
};

const shabalothOther: NightAction = {
  choose: choosePlayers(2, 'Which 2 players does the Shabaloth kill?'),
  resolve: (ctx, c) => {
    const out: Effect[] = [{ type: 'memory', key: `shabaloth:chose:${me(ctx).id}:night${ctx.n}`, value: c.targets }];
    if (isImpaired(ctx) || exorcised(ctx)) return out;
    out.push(...killAll(ctx, c.targets.map((t) => ctx.h.seatById(t)), 'demon').effects);
    return out;
  },
  hints: (ctx, c) => {
    const out: Hint[] = [];
    if (!isImpaired(ctx)) {
      const last = ctx.h.mem<string[]>(`shabaloth:chose:${me(ctx).id}:night${ctx.n - 1}`) ?? [];
      for (const id of last) {
        const s = ctx.h.seatById(id);
        if (s?.dead)
          out.push({
            level: 'info',
            text: `You may regurgitate ${s.name} (chosen last night): they return to life with their ability.`,
            effects: [
              { type: 'revive', seatId: s.id },
              { type: 'reminder', seatId: s.id, source: 'shabaloth', label: 'Alive' },
            ],
            action: `Regurgitate ${s.name}`,
          });
      }
    }
    if (exorcised(ctx)) out.push({ level: 'rule', source: 'exorcist', text: "Exorcised: the Shabaloth doesn't wake or kill tonight (regurgitation is still possible)." });
    else if (c.targets.length && isImpaired(ctx)) out.push(impairedHint(ctx, 'no one dies and no one is regurgitated.'));
    else if (c.targets.length) out.push(...killAll(ctx, c.targets.map((t) => ctx.h.seatById(t)), 'demon').hints);
    return [...out, ...demonNotes(ctx)];
  },
};

const zombuulOther: NightAction = {
  wake: (ctx) => {
    const s = me(ctx);
    if (s.dead && (!ctx.h.mem(`zombuul:faked:${s.id}`) || ctx.h.mem(`zombuul:dead:${s.id}`))) return 'Dead';
    const died = diedOnDay(ctx, ctx.n - 1);
    return died.length ? `${names(died)} died today` : true;
  },
  choose: choosePlayers(1, 'Who does the Zombuul kill?'),
  resolve: (ctx, c) => (isImpaired(ctx) ? [] : proposeDeath(ctx, target(ctx, c), 'demon').effects),
  hints: (ctx, c) => {
    const out: Hint[] = [];
    if (fakedZombuul(ctx, me(ctx))) out.push({ level: 'info', text: `${me(ctx).name} is registering as dead but still acts.` });
    if (c.targets.length) out.push(...(isImpaired(ctx) ? [impairedHint(ctx, 'no one dies.')] : proposeDeath(ctx, target(ctx, c), 'demon').hints));
    return [...out, ...demonNotes(ctx)];
  },
};

// ---------------------------------------------------------------------------
// Lunatic

function lunaticFirst(ctx: RuleCtx): InfoResult {
  const s = me(ctx);
  const demons = ctx.h.demons().filter((d) => d.id !== s.id);
  const thinks = s.perceived ? ctx.h.charName(s.perceived) : null;
  const realDemon = demons.length ? `Then wake ${names(demons)} (${ctx.h.charName(demons[0].character)}): show the Lunatic token and point at ${s.name}.` : '';
  const cav: Hint[] = [];
  if (!thinks) cav.push({ level: 'warn', text: `Choose which Demon ${s.name} thinks they are (setup).` });
  const big = ctx.game.seats.filter((x) => !x.isTraveller).length >= 7;
  if (!big) return { headline: `Fewer than 7 players: no Demon info for the Lunatic`, detail: realDemon, caveats: cav };
  const nMinions = ctx.h.minions().length;
  const others = ctx.game.seats.filter((x) => x.id !== s.id && !x.dead);
  const fakeMinions = shuffleLocal(others).slice(0, nMinions);
  const good = ctx.h.scriptCharacters().filter((id) => ['townsfolk', 'outsider'].includes(ctx.char(id)?.team ?? ''));
  const bluffs = shuffleLocal(good).slice(0, 3);
  return {
    headline: `Show ${nMinions} arbitrary "Minion${nMinions === 1 ? '' : 's'}" and 3 good bluffs to ${s.name}${thinks ? ` (thinks: ${thinks})` : ''}`,
    detail: `The Lunatic gets their own bluffs (may include in-play characters). ${realDemon}`,
    cards: [
      { kind: 'theseAreYourMinions', players: fakeMinions.map((x) => x.id) },
      { kind: 'bluffs', characters: bluffs },
    ],
    caveats: cav,
  };
}

function shuffleLocal<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

// ---------------------------------------------------------------------------
// Goon: first player to choose them each night.

function goonCheck(ctx: RuleCtx): Hint[] {
  const goon = ctx.seat;
  const night = ctx.game.night;
  if (!goon || goon.dead || !night || ctx.game.phase.kind !== 'night') return [];
  if (ctx.h.mem(`goon:night${night.n}:${goon.id}`)) return [];
  for (const stepId of night.done) {
    const ch = night.choices[stepId];
    if (!ch?.targets.includes(goon.id)) continue;
    const [cid, seatId] = stepId.split(':');
    const chooser = seatId ? ctx.h.seatById(seatId) : undefined;
    if (!chooser || chooser.id === goon.id) continue;
    if (chooser.character !== cid) continue; // deluded (Drunk/Lunatic): no ability
    if (NO_WAKE_OTHER.has(cid)) continue; // storyteller's choice, not the player's
    const mark: Effect = { type: 'memory', key: `goon:night${night.n}:${goon.id}`, value: chooser.id };
    if (ctx.h.isDrunkOrPoisoned(goon))
      return [{ level: 'info', text: `${chooser.name} chose the Goon first, but the Goon is drunk or poisoned — nothing happens.`, effects: [mark], action: 'OK' }];
    const undo: Effect[] = [];
    const exp = allRules()[cid]?.expires ?? {};
    for (const t of ch.targets) for (const label of Object.keys(exp)) undo.push({ type: 'removeReminder', seatId: t, source: cid, label });
    for (const p of night.pendingDeaths) if (p.by === cid) undo.push({ type: 'cancelDeath', seatId: p.seatId });
    const flip: Effect[] = chooser.alignment !== goon.alignment ? [{ type: 'setAlignment', seatId: goon.id, alignment: chooser.alignment }] : [];
    return [
      {
        level: 'rule',
        source: 'goon',
        text: `${chooser.name} (${ctx.h.charName(cid)}) chose the Goon first tonight: ${chooser.name} is drunk until dusk, so that ability has no effect${flip.length ? `; ${goon.name} turns ${chooser.alignment}` : ''}.`,
        effects: [mark, { type: 'reminder', seatId: chooser.id, source: 'goon', label: 'Drunk' }, ...flip, ...undo],
        action: `Make ${chooser.name} drunk`,
      },
    ];
  }
  return [];
}

/** The Goon reacts as the step runs: the first sober chooser tonight is drunk and their ability fails. */
function goonChosenBy(ctx: RuleCtx, cid: string, chooser: Seat | null, choice: StepChoice): { effects: Effect[]; hints: Hint[]; cancel?: boolean } | null {
  const goon = ctx.seat;
  const night = ctx.game.night;
  if (!goon || goon.dead || !night || ctx.game.phase.kind !== 'night' || !chooser || chooser.id === goon.id) return null;
  if (!choice.targets.includes(goon.id)) return null;
  if (chooser.character !== cid || NO_WAKE_OTHER.has(cid)) return null; // deluded (Drunk/Lunatic) or the storyteller's pick
  const key = `goon:night${night.n}:${goon.id}`;
  const first = ctx.h.mem<string>(key);
  if (first && first !== chooser.id) return null;
  const mark: Effect = { type: 'memory', key, value: chooser.id };
  if (ctx.h.isDrunkOrPoisoned(goon)) return { effects: [mark], hints: [{ level: 'info', text: `${chooser.name} chose the Goon first, but the Goon is drunk or poisoned — nothing happens.` }] };
  const flip: Effect[] = chooser.alignment !== goon.alignment ? [{ type: 'setAlignment', seatId: goon.id, alignment: chooser.alignment }] : [];
  return {
    cancel: true,
    effects: [mark, { type: 'reminder', seatId: chooser.id, source: 'goon', label: 'Drunk' }, ...flip],
    hints: [
      {
        level: 'rule',
        text: `${chooser.name} (${ctx.h.charName(cid)}) is the first to choose the Goon (${goon.name}) tonight: ${chooser.name} is drunk until dusk, so this ability has no effect${flip.length ? `; ${goon.name} turns ${chooser.alignment}` : ''}.`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------

function grandchildKilledByDemon(ctx: RuleCtx): Seat | null {
  const gc = ctx.h.withReminder('grandmother', 'Grandchild')[0];
  const night = ctx.game.night;
  if (!gc || !night) return null;
  const byDemon = (by: string | undefined, cause: string) => cause === 'demon' || ctx.char(by)?.team === 'demon';
  const pending = night.pendingDeaths.some((p) => p.seatId === gc.id && byDemon(p.by, p.cause));
  const applied = ctx.game.deaths.some((d) => d.seatId === gc.id && d.phase === 'night' && d.n === night.n && byDemon(d.by, d.cause));
  return pending || applied ? gc : null;
}

function grandchildInfo(ctx: RuleCtx, c: StepChoice): InfoResult | null {
  const gc = ctx.h.withReminder('grandmother', 'Grandchild')[0] ?? target(ctx, c);
  if (!gc) return null;
  const cav = caveats(ctx);
  if (gc.perceived && gc.perceived !== gc.character)
    cav.push({ level: 'info', text: `${gc.name} is the ${ctx.h.charName(gc.character)} but thinks they are the ${ctx.h.charName(gc.perceived)}.` });
  return {
    headline: `Show the ${ctx.h.charName(gc.character)} token, point at ${gc.name}`,
    cards: [{ kind: 'thisPlayerIs', characters: [gc.character ?? ''], players: [gc.id] }],
    caveats: cav,
  };
}

const goodOther: Filter = (ctx, seat) => (seat.id === ctx.seat?.id ? 'Not themself' : ctx.h.isEvil(seat) ? 'Evil' : null);

// ---------------------------------------------------------------------------

export const rules: AbilityRules[] = [
  {
    id: 'chambermaid',
    firstNight: chambermaidNight,
    otherNight: chambermaidNight,
    tips: [
      'Count players who wake for their own ability at any point tonight — including later in the night order (e.g. the Mathematician).',
      'Players woken only to be told something (a Demon learning the Exorcist) do not count.',
    ],
  },
  {
    id: 'courtier',
    firstNight: courtierNight,
    otherNight: courtierNight,
    check: (ctx) => {
      const cd = courtierCountdown(ctx);
      if (!ctx.seat?.dead || !cd.length) return [];
      return [
        {
          level: 'info',
          text: `The Courtier is dead: ${names(cd.map((x) => x.seat))} is no longer drunk.`,
          effects: cd.map((x) => ({ type: 'removeReminder', seatId: x.seat.id, source: 'courtier', label: x.label }) as Effect),
          action: 'Remove the drunk marker',
        },
      ];
    },
    tips: ['Choosing a character not in play still spends the ability.', 'The counter goes Drunk 3 → 2 → 1 → sober on the next three nights.'],
  },
  {
    id: 'exorcist',
    otherNight: exorcistNight,
    tips: ["If the Exorcist chooses the Demon, the Demon learns who the Exorcist is and doesn't act tonight."],
  },
  {
    id: 'fool',
    protects: (ctx, t) => {
      const s = ctx.seat;
      if (!s || t.id !== s.id || s.dead || isImpaired(ctx) || ctx.h.hasReminder(s, 'fool', 'No Ability')) return null;
      return {
        reason: `${s.name} is the Fool: their first death doesn't happen. Mark the Fool "No Ability".`,
        effects: [{ type: 'reminder', seatId: s.id, source: 'fool', label: 'No Ability' }],
      };
    },
    // Execution: executionHints offers the protection above as a one-tap "survives".
    tips: ['Announce the death attempt as normal but the Fool stays alive; then mark No Ability.'],
  },
  {
    id: 'gambler',
    otherNight: {
      choose: { ...choosePlayers(1, 'Which player & character does the Gambler guess?'), characters: 1 },
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t || !c.characters[0] || isImpaired(ctx) || t.character === c.characters[0]) return [];
        return proposeDeath(ctx, me(ctx), 'night').effects;
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        const g = c.characters[0];
        if (!t || !g) return [];
        const out: Hint[] = [...misregCaveat(ctx, t, ctx.h.charName(g))];
        if (t.character === g) return [{ level: 'info', text: `Correct: ${t.name} is the ${ctx.h.charName(g)} — nothing happens.` }, ...out];
        out.unshift({ level: 'info', text: `Wrong: ${t.name} is the ${ctx.h.charName(t.character)}${t.perceived === g ? ` (thinks ${ctx.h.charName(g)})` : ''}.` });
        if (isImpaired(ctx)) out.push(impairedHint(ctx, "the Gambler doesn't die."));
        else out.push(...proposeDeath(ctx, me(ctx), 'night').hints);
        return out;
      },
    },
  },
  {
    id: 'gossip',
    day: [
      {
        id: 'gossip-statement',
        label: 'Gossip statement',
        available: (ctx) => {
          if (!ctx.seat || ctx.seat.dead) return 'Dead';
          return ctx.h.mem(`gossip:day${ctx.n}:${ctx.seat.id}`) ? 'Already made a statement today' : true;
        },
        choose: { yesNo: { prompt: 'Is the statement true?', yes: 'True', no: 'False' } },
        resolve: (ctx, c) => [
          { type: 'memory', key: `gossip:day${ctx.n}:${me(ctx).id}`, value: { true: !!c.yes, note: c.note ?? '' } },
          { type: 'log', text: `Gossip statement (${c.yes ? 'true' : 'false'})${c.note ? `: ${c.note}` : ''}`, seats: [me(ctx).id] },
        ],
      },
    ],
    otherNight: {
      wake: (ctx) => {
        const rec = ctx.h.mem<{ true: boolean }>(`gossip:day${ctx.n - 1}:${me(ctx).id}`);
        if (!rec) return 'No statement today';
        return rec.true ? true : 'The statement was false';
      },
      choose: choosePlayers(1, 'Who dies? (the Gossip spoke the truth)'),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : proposeDeath(ctx, target(ctx, c), 'night').effects),
      hints: (ctx, c) => {
        const out: Hint[] = [{ level: 'info', text: "The Gossip doesn't wake — you choose who dies (prefer someone who can die)." }];
        if (isImpaired(ctx)) out.push(impairedHint(ctx, 'no one dies.'));
        else if (c.targets.length) out.push(...proposeDeath(ctx, target(ctx, c), 'night').hints);
        return out;
      },
    },
    tips: ["Only the Gossip's state tonight matters, not when they spoke."],
  },
  {
    id: 'grandmother',
    setup: [
      {
        id: 'grandmother-grandchild',
        label: "Choose the Grandmother's grandchild (a good player)",
        choose: choosePlayers(1, 'Who is the grandchild?', goodOther),
        suggest: (ctx) => {
          const s = ctx.h.pick(ctx.game.seats.filter((x) => x.id !== ctx.seat?.id && ctx.h.isGood(x) && x.character));
          return s ? { targets: [s.id], characters: [] } : null;
        },
        resolve: (ctx, c) => moveReminder(ctx, c, 'Grandchild'),
        done: (ctx) => ctx.h.withReminder('grandmother', 'Grandchild').length > 0,
      },
    ],
    firstNight: {
      choose: { ...choosePlayers(1, 'Grandchild (if not chosen at setup)', goodOther), minPlayers: 0 },
      info: grandchildInfo,
      resolve: (ctx, c) => (ctx.h.withReminder('grandmother', 'Grandchild').length ? [] : remindOnTargets(ctx, c, 'Grandchild')),
    },
    otherNight: {
      wake: (ctx) => (grandchildKilledByDemon(ctx) ? true : 'Grandchild not killed by the Demon tonight'),
      resolve: (ctx) => (isImpaired(ctx) ? [] : proposeDeath(ctx, me(ctx), 'night').effects),
      hints: (ctx) => {
        const gc = grandchildKilledByDemon(ctx);
        if (!gc) return [];
        if (isImpaired(ctx)) return [impairedHint(ctx, "the Grandmother doesn't die.")];
        return [{ level: 'info', text: `The Demon killed ${gc.name} (grandchild): ${me(ctx).name} dies too.` }, ...proposeDeath(ctx, me(ctx), 'night').hints];
      },
    },
  },
  {
    id: 'innkeeper',
    otherNight: innkeeperNight,
    expires: { Safe: 'dawn', Drunk: 'dusk' },
    protects: (ctx, t, kind) => {
      const s = ctx.seat;
      if (!s || (kind !== 'demon' && kind !== 'night') || !sober(ctx, s)) return null;
      return ctx.h.hasReminder(t, 'innkeeper', 'Safe') ? `${t.name} is Safe (Innkeeper): can't die tonight.` : null;
    },
  },
  {
    id: 'minstrel',
    onDeath: (ctx, id, cause) => {
      const s = ctx.seat;
      const dead = ctx.h.seatById(id);
      if (!s || !dead || cause !== 'execution' || ctx.h.team(dead) !== 'minion' || !sober(ctx, s)) return [];
      return [
        {
          level: 'rule',
          text: `A Minion (${dead.name}) died by execution: everyone except ${s.name} (and Travellers) is drunk until dusk tomorrow.`,
          effects: [
            { type: 'reminder', seatId: s.id, source: 'minstrel', label: 'Everyone Is Drunk' },
            { type: 'memory', key: `minstrel:day:${s.id}`, value: ctx.n },
          ],
          action: 'Everyone is drunk',
        },
      ];
    },
    check: (ctx) => {
      const s = ctx.seat;
      if (!s || !ctx.h.hasReminder(s, 'minstrel', 'Everyone Is Drunk')) return [];
      const day = ctx.h.mem<number>(`minstrel:day:${s.id}`) ?? ctx.n;
      const p = ctx.game.phase;
      const over = (p.kind === 'night' && p.n >= day + 2) || (p.kind === 'day' && p.n >= day + 2);
      return over
        ? [{ level: 'info', text: 'The Minstrel’s drunkenness has ended (dusk).', effects: [{ type: 'removeReminder', source: 'minstrel', label: 'Everyone Is Drunk' }], action: 'Remove marker' }]
        : [];
    },
  },
  {
    id: 'pacifist',
    protects: (ctx, t, kind) => {
      const s = ctx.seat;
      if (!s || kind !== 'execution' || !sober(ctx, s) || !ctx.h.isGood(t)) return null;
      return `Pacifist: ${t.name} is good — you may decide they survive the execution.`;
    },
    tips: ['Use it sparingly: saving the right good player keeps the game tense.'],
  },
  {
    id: 'professor',
    otherNight: {
      wake: oncePerGameWake('professor'),
      // Players killed earlier tonight (queued until dawn) are already dead.
      choose: { ...choosePlayers(1, 'Which dead player does the Professor choose? (no one = not tonight)', (ctx, seat) => (seat.dead || diedTonight(ctx, seat) ? null : 'Alive')), minPlayers: 0 },
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        const out = useOnce(ctx, 'professor');
        if (!isImpaired(ctx) && ctx.h.team(t) === 'townsfolk')
          out.push(t.dead ? { type: 'revive', seatId: t.id } : { type: 'cancelDeath', seatId: t.id }, { type: 'reminder', seatId: t.id, source: 'professor', label: 'Alive' });
        return out;
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        if (isImpaired(ctx)) return [impairedHint(ctx, 'the ability is spent and no one is resurrected.')];
        if (ctx.h.team(t) !== 'townsfolk') return [{ level: 'info', text: `${t.name} is not a Townsfolk: nothing happens (ability spent).` }, ...misregCaveat(ctx, t, 'Townsfolk')];
        return [{ level: 'info', text: `${t.name} is resurrected and regains their ability (wake them at their normal place tonight; re-run "you start knowing" info).` }];
      },
    },
    expires: { Alive: 'dawn' },
  },
  {
    id: 'sailor',
    firstNight: sailorNight,
    otherNight: sailorNight,
    expires: { Drunk: 'dusk' },
    protects: (ctx, t) => {
      const s = ctx.seat;
      if (!s || t.id !== s.id || !sober(ctx, s)) return null;
      return `${s.name} is the Sailor (sober): can't die.`;
    },
  },
  {
    id: 'tealady',
    protects: (ctx, t) => {
      const s = ctx.seat;
      if (!s || !sober(ctx, s)) return null;
      const nb = teaLadyProtected(ctx);
      if (!nb.some((x) => x.id === t.id)) return null;
      const mis = nb.map((x) => ctx.h.misregistration(x)).filter(Boolean);
      return `${t.name} is a good neighbour of the Tea Lady (${s.name}): can't die.${mis.length ? ' (A neighbour might misregister.)' : ''}`;
    },
    check: (ctx) => {
      if (!ctx.seat) return [];
      const want = new Set(teaLadyProtected(ctx).map((s) => s.id));
      const have = new Set(ctx.h.withReminder('tealady', 'Cannot Die').map((s) => s.id));
      if (want.size === have.size && [...want].every((x) => have.has(x))) return [];
      return [
        {
          level: 'info',
          text: want.size ? `Tea Lady: ${names([...want].map((x) => ctx.h.seatById(x)))} can't die.` : "Tea Lady: her alive neighbours aren't both good — no one is protected.",
          effects: [
            { type: 'removeReminder', source: 'tealady', label: 'Cannot Die' },
            ...[...want].map((seatId) => ({ type: 'reminder', seatId, source: 'tealady', label: 'Cannot Die' }) as Effect),
          ],
          action: 'Update Cannot Die markers',
        },
      ];
    },
  },
  {
    id: 'goon',
    expires: { Drunk: 'dusk' },
    chosenBy: goonChosenBy,
    check: goonCheck,
    tips: ['Only the first player each night to choose the Goon with their ability is affected; that ability fails.'],
  },
  {
    id: 'lunatic',
    perceivedPool: (ctx) => ctx.h.scriptCharacters('demon'),
    setup: [
      {
        id: 'lunatic-demon',
        label: 'Choose which Demon the Lunatic thinks they are',
        choose: { characters: 1, characterPool: (ctx) => ctx.h.scriptCharacters('demon'), prompt: 'The Lunatic thinks they are…' },
        suggest: (ctx) => {
          const real = ctx.h.demons().map((s) => s.character!).find((c) => c !== 'lunatic');
          const d = real ?? ctx.h.pick(ctx.h.scriptCharacters('demon'));
          return d ? { targets: [], characters: [d] } : null;
        },
        resolve: (ctx, c) => (c.characters[0] ? [{ type: 'setPerceived', seatId: me(ctx).id, character: c.characters[0] }] : []),
        done: (ctx) => !!ctx.seat?.perceived,
      },
    ],
    firstNight: {
      info: (ctx) => lunaticFirst(ctx),
    },
    expires: { Chosen: 'dawn' },
    asPerceived: (ctx, perceived, choice) => {
      const s = me(ctx);
      const effects: Effect[] = [
        { type: 'removeReminder', source: 'lunatic', label: 'Chosen' },
        ...choice.targets.map((t) => ({ type: 'reminder', seatId: t, source: 'lunatic', label: 'Chosen' }) as Effect),
        { type: 'memory', key: lunaticKey(ctx.n), value: { seatId: s.id, perceived, targets: choice.targets } satisfies LunaticChoice },
      ];
      // Keep the fake Demon's own bookkeeping (e.g. the Po's "chose no one" charge).
      const pr = allRules()[perceived];
      const act = ctx.isFirstNight ? pr?.firstNight : pr?.otherNight;
      if (act?.resolve) {
        const sub: RuleCtx = { ...ctx, characterId: perceived };
        for (const e of act.resolve(sub, choice)) if (e.type === 'memory' && e.key.startsWith(`${perceived}:`)) effects.push(e);
      }
      const demons = ctx.h.demons().filter((d) => d.id !== s.id);
      const who = demons.length ? `${names(demons)} (${ctx.h.charName(demons[0].character)})` : 'the Demon';
      const hints: Hint[] = [
        {
          level: 'rule',
          source: 'lunatic',
          text: choice.targets.length
            ? `No one is harmed. Wake ${who}: show the Lunatic token, point at ${s.name}, then at ${names(choice.targets.map((t) => ctx.h.seatById(t)))}.`
            : `No one is harmed. The Lunatic chose no one.`,
        },
      ];
      return { effects, hints };
    },
    evilInfo: (ctx, step) => {
      const s = ctx.seat;
      if (!s) return [];
      if (step === 'demonInfo') return [{ level: 'rule', text: `Also show the Demon the Lunatic token and point at ${s.name}.` }];
      return [{ level: 'info', text: `${s.name} is the Lunatic: Minions are shown the real Demon, not the Lunatic.` }];
    },
    tips: [
      'Give the Lunatic their own 3 bluffs (they may include in-play characters).',
      'The real Demon learns who the Lunatic is and every player the Lunatic chooses.',
    ],
  },
  {
    id: 'moonchild',
    worksWhenDead: true,
    onDeath: (ctx, id) =>
      ctx.seat && id === ctx.seat.id
        ? [{ level: 'rule', text: `${ctx.seat.name} (Moonchild) died: when they learn it, they publicly choose an alive player. If good, that player dies tonight.` }]
        : [],
    day: [
      {
        id: 'moonchild-choice',
        label: "Moonchild's choice",
        available: (ctx) => {
          if (!ctx.seat?.dead) return 'The Moonchild is alive';
          return ctx.h.mem(`moonchild:choice:${ctx.seat.id}`) ? 'Already chosen' : true;
        },
        choose: choosePlayers(1, 'Who does the Moonchild choose?', allOf(aliveOnly, notSelf)),
        resolve: (ctx, c) => [{ type: 'memory', key: `moonchild:choice:${me(ctx).id}`, value: { target: c.targets[0], day: ctx.n } }],
      },
    ],
    otherNight: {
      wake: (ctx) => {
        const rec = ctx.h.mem<{ target: string; day: number }>(`moonchild:choice:${me(ctx).id}`);
        return rec && rec.day === ctx.n - 1 ? true : 'No Moonchild choice today';
      },
      info: (ctx) => {
        const rec = ctx.h.mem<{ target: string }>(`moonchild:choice:${me(ctx).id}`);
        const t = rec ? ctx.h.seatById(rec.target) : undefined;
        if (!t) return null;
        const good = ctx.h.isGood(t);
        return { headline: good ? `${t.name} is good — they die` : `${t.name} is evil — nothing happens`, caveats: [...caveats(ctx).filter((h) => h.level === 'warn'), ...misregCaveat(ctx, t, good ? 'evil' : 'good')] };
      },
      resolve: (ctx) => {
        const rec = ctx.h.mem<{ target: string }>(`moonchild:choice:${me(ctx).id}`);
        const t = rec ? ctx.h.seatById(rec.target) : undefined;
        if (!t || isImpaired(ctx) || !ctx.h.isGood(t)) return [];
        return proposeDeath(ctx, t, 'night').effects;
      },
      hints: (ctx) => {
        const rec = ctx.h.mem<{ target: string }>(`moonchild:choice:${me(ctx).id}`);
        const t = rec ? ctx.h.seatById(rec.target) : undefined;
        if (!t || !ctx.h.isGood(t)) return [];
        return isImpaired(ctx) ? [impairedHint(ctx, 'no one dies.')] : proposeDeath(ctx, t, 'night').hints;
      },
    },
  },
  {
    id: 'tinker',
    otherNight: {
      choose: { yesNo: { prompt: 'Does the Tinker die tonight?', yes: 'Dies', no: 'Lives' } },
      resolve: (ctx, c) => (c.yes && !isImpaired(ctx) ? proposeDeath(ctx, me(ctx), 'night').effects : []),
      hints: (ctx, c) => (c.yes ? (isImpaired(ctx) ? [impairedHint(ctx, "the Tinker can't die from their ability.")] : proposeDeath(ctx, me(ctx), 'night').hints) : []),
    },
    day: [
      {
        id: 'tinker-dies',
        label: 'Tinker dies',
        available: (ctx) => (ctx.seat?.dead ? 'Dead' : isImpaired(ctx) ? 'Drunk or poisoned' : true),
        resolve: (ctx) => [{ type: 'kill', seatId: me(ctx).id, cause: 'day', by: 'tinker' }],
        hints: (ctx) => protections(ctx, me(ctx), 'day', 'tinker'),
      },
    ],
    tips: ["Never kill the Tinker when it would end the game; use it to keep the game balanced."],
  },
  {
    id: 'assassin',
    otherNight: {
      wake: oncePerGameWake('assassin'),
      choose: { ...choosePlayers(1, 'Who does the Assassin kill? (no one = not tonight)'), minPlayers: 0 },
      resolve: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        const out = useOnce(ctx, 'assassin');
        if (isImpaired(ctx)) return out;
        if (fakedZombuul(ctx, t)) out.push(...zombuulTrueDeath(t));
        else if (!t.dead) out.push({ type: 'kill', seatId: t.id, cause: 'night', by: 'assassin', deferred: true });
        return out;
      },
      hints: (ctx, c) => {
        const t = target(ctx, c);
        if (!t) return [];
        if (isImpaired(ctx)) return [impairedHint(ctx, 'no one dies, but the ability is spent.')];
        const prot = t.dead ? [] : protections(ctx, t, 'night', 'assassin');
        const out: Hint[] = [{ level: 'rule', text: `${t.name} dies, even if they could not.${prot.length ? ' Ignore: ' + prot.map((p) => p.text).join(' ') : ''}` }];
        if (t.character === 'zombuul' && !t.dead) out.push({ level: 'rule', text: `${t.name} is the Zombuul: they truly die (no fake death).` });
        return out;
      },
    },
  },
  {
    id: 'devilsadvocate',
    firstNight: {
      choose: choosePlayers(1, "Who does the Devil's Advocate choose?", aliveOnly),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Survives Execution')),
      hints: (ctx, c) => (c.targets.length && isImpaired(ctx) ? [impairedHint(ctx, 'no protection.')] : []),
    },
    otherNight: {
      choose: choosePlayers(1, "Who does the Devil's Advocate choose?", allOf(aliveOnly, notLastNight('devilsadvocate'))),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Survives Execution')),
      hints: (ctx, c) => (c.targets.length && isImpaired(ctx) ? [impairedHint(ctx, 'no protection.')] : []),
    },
    expires: { 'Survives Execution': 'dusk' },
    protects: (ctx, t, kind) => {
      const s = ctx.seat;
      if (!s || kind !== 'execution' || !sober(ctx, s) || !ctx.h.hasReminder(t, 'devilsadvocate', 'Survives Execution')) return null;
      return `${t.name} survives execution (Devil's Advocate). Announce the execution, but they don't die.`;
    },
  },
  {
    id: 'godfather',
    firstNight: {
      info: (ctx) => {
        const outs = ctx.game.seats.filter((s) => ctx.h.team(s) === 'outsider');
        const chars = [...new Set(outs.map((s) => s.character!))];
        const cav = caveats(ctx);
        const spy = ctx.game.seats.find((s) => s.character === 'spy');
        if (spy) cav.push({ level: 'info', source: 'spy', text: `${spy.name} (Spy) may register as an Outsider: you may include one extra Outsider token.` });
        if (!chars.length) return { headline: 'No Outsiders in play — show no tokens', cards: [{ kind: 'number', number: 0 }], caveats: cav };
        return {
          headline: `Show ${chars.map((c) => ctx.h.charName(c)).join(', ')}`,
          detail: outs.map((s) => `${s.name}: ${ctx.h.charName(s.character)}`).join('; '),
          cards: [{ kind: 'characters', characters: chars, text: 'These Outsiders are in play' }],
          caveats: cav,
        };
      },
    },
    otherNight: {
      wake: (ctx) => (diedOnDay(ctx, ctx.n - 1).some((s) => ctx.h.team(s) === 'outsider') ? true : 'No Outsider died today'),
      choose: choosePlayers(1, 'Who does the Godfather kill?'),
      resolve: (ctx, c) => [{ type: 'removeReminder', source: 'godfather', label: 'Died Today' }, ...(isImpaired(ctx) ? [] : proposeDeath(ctx, target(ctx, c), 'night').effects)],
      hints: (ctx, c) => (c.targets.length ? (isImpaired(ctx) ? [impairedHint(ctx, 'no one dies.')] : proposeDeath(ctx, target(ctx, c), 'night').hints) : []),
    },
    onDeath: (ctx, id) => {
      const d = ctx.h.seatById(id);
      if (!ctx.seat || ctx.seat.dead || ctx.game.phase.kind !== 'day' || !d || ctx.h.team(d) !== 'outsider') return [];
      return [{ level: 'info', text: `An Outsider (${d.name}) died today: the Godfather kills tonight.`, effects: [{ type: 'reminder', seatId: d.id, source: 'godfather', label: 'Died Today' }], action: 'Mark Died Today' }];
    },
    expires: { 'Died Today': 'dawn' },
    tips: ['Setup: decide -1 or +1 Outsider before filling the bag (with 0 Outsiders, it must be +1).', 'Only daytime Outsider deaths (execution included) trigger the kill.'],
  },
  {
    id: 'mastermind',
    // The extra day ends with no execution: good wins as night falls (not the next morning).
    atDusk: (ctx) => {
      const extra = ctx.h.mem<number>('mastermind:extraDay');
      const p = ctx.game.phase;
      if (extra === undefined || p.kind !== 'night' || p.n !== extra + 1) return [];
      if (ctx.game.executions.some((e) => e.day === extra)) return [];
      return [{ level: 'win', text: "No one was executed on the Mastermind's extra day — good wins.", effects: [{ type: 'win', winner: 'good', reason: 'No execution on the final day' }], action: 'Good wins' }];
    },
    onExecute: (ctx, id) => {
      const s = ctx.seat;
      const ex = ctx.h.seatById(id);
      if (!s || !ex) return [];
      const extra = ctx.h.mem<number>('mastermind:extraDay');
      if (extra !== undefined && extra === ctx.n) {
        const loser = ex.alignment;
        const winner = loser === 'good' ? 'evil' : 'good';
        return [{ level: 'win', text: `Mastermind's extra day: ${ex.name} (${loser}) was executed — ${winner} wins.`, effects: [{ type: 'win', winner, reason: `Mastermind: ${ex.name} executed on the final day` }], action: `${winner === 'good' ? 'Good' : 'Evil'} wins` }];
      }
      if (ctx.h.team(ex) !== 'demon' || !sober(ctx, s)) return [];
      return [
        {
          level: 'rule',
          text: `If the Demon's death would end the game, the Mastermind (${s.name}) keeps it going: play 1 more day. If anyone is executed then, their team loses; if no one is, good wins.`,
          effects: [{ type: 'memory', key: 'mastermind:extraDay', value: ctx.n + 1 }],
          action: 'Play 1 more day',
        },
      ];
    },
    modifyWin: (ctx, win) => {
      if (win.kind !== 'demonDead') return undefined;
      // Extra day already running: the Mastermind's own check decides the winner.
      if (ctx.h.mem<number>('mastermind:extraDay') !== undefined) return null;
      const s = ctx.seat;
      if (!sober(ctx, s)) return undefined;
      const last = [...ctx.game.deaths].reverse().find((d) => {
        const x = ctx.h.seatById(d.seatId);
        return !!x && ctx.h.team(x) === 'demon';
      });
      if (last?.cause !== 'execution') return undefined;
      return {
        level: 'rule',
        text: `The Demon was executed, but the Mastermind (${s!.name}) is alive: play 1 more day. If anyone is executed then, their team loses; if no one is, good wins.`,
        effects: [{ type: 'memory', key: 'mastermind:extraDay', value: ctx.game.phase.kind === 'day' ? ctx.n + 1 : ctx.n }],
        action: 'Play 1 more day',
      };
    },
    check: (ctx) => {
      const extra = ctx.h.mem<number>('mastermind:extraDay');
      if (extra === undefined) return [];
      const p = ctx.game.phase;
      if (p.kind === 'day' && p.n === extra) return [{ level: 'rule', text: "Mastermind's extra day: if a player is executed today, their team loses." }];
      if ((p.kind === 'night' && p.n > extra) || (p.kind === 'day' && p.n > extra))
        return [{ level: 'win', text: "No one was executed on the Mastermind's extra day — good wins.", effects: [{ type: 'win', winner: 'good', reason: 'No execution on the final day' }], action: 'Good wins' }];
      if (p.kind === 'night' || p.kind === 'day') return [{ level: 'rule', text: 'Mastermind: the Demon is dead but the game continues for 1 more day.' }];
      return [];
    },
  },
  {
    id: 'po',
    otherNight: poOther,
  },
  {
    id: 'pukka',
    firstNight: pukkaFirst,
    otherNight: pukkaOther,
    tips: ['Protection stops the death, but the victim still becomes healthy.'],
  },
  {
    id: 'shabaloth',
    otherNight: shabalothOther,
    expires: { Alive: 'dawn' },
  },
  {
    id: 'zombuul',
    worksWhenDead: true,
    otherNight: zombuulOther,
    fakeDeath: (ctx) => (ctx.seat && fakedZombuul(ctx, ctx.seat) ? zombuulTrueDeath(ctx.seat) : null),
    // Registering as dead is not dead: no "the Demon is dead" win.
    modifyWin: (ctx, win) => (win.kind === 'demonDead' && ctx.seat && fakedZombuul(ctx, ctx.seat) ? null : undefined),
    onDeath: (ctx, id) => {
      const s = ctx.seat;
      if (!s || id !== s.id || ctx.h.mem(`zombuul:faked:${s.id}`)) return [];
      const rec = [...ctx.game.deaths].reverse().find((d) => d.seatId === s.id);
      if (rec?.by === 'assassin') return [{ level: 'rule', text: `${s.name} (Zombuul) was killed by the Assassin: this death is real.` }];
      if (ctx.h.isDrunkOrPoisoned(s)) return [{ level: 'warn', text: `${s.name} (Zombuul) was drunk or poisoned: this death is real.` }];
      return [
        {
          level: 'rule',
          text: `${s.name} is the Zombuul: first death — they stay alive but register as dead (no shroud for them, keep waking them).`,
          effects: [
            { type: 'memory', key: `zombuul:faked:${s.id}`, value: ctx.n },
            { type: 'reminder', seatId: s.id, source: 'zombuul', label: 'Dead' },
          ],
          action: 'Registers as dead',
        },
      ];
    },
    onExecute: (ctx, id) => {
      const s = ctx.seat;
      if (!s || id !== s.id || !fakedZombuul(ctx, s)) return [];
      return [{ level: 'rule', text: `${s.name} (Zombuul, registering dead) is executed: they truly die.`, effects: zombuulTrueDeath(s), action: 'Zombuul truly dies' }];
    },
    check: (ctx) => {
      const s = ctx.seat;
      if (!s || !fakedZombuul(ctx, s) || ctx.game.phase.kind === 'over') return [];
      const out: Hint[] = [{ level: 'rule', text: `${s.name} (Zombuul) only registers as dead — the game continues until they truly die.` }];
      const reallyAlive = ctx.game.seats.filter((x) => !x.isTraveller && (!x.dead || x.id === s.id)).length;
      if (reallyAlive <= 2) out.push({ level: 'win', text: 'Only 2 players are truly alive (counting the Zombuul) — evil wins.', effects: [{ type: 'win', winner: 'evil', reason: 'Only two players remain' }], action: 'Evil wins' });
      return out;
    },
    tips: ['If anyone died today (including the Zombuul "dying"), the Zombuul does not kill tonight.'],
  },
];

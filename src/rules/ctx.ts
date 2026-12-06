import { makeLookup, defaultAlignment } from '../engine/data';
import type { Card, Game, Seat, StepChoice, Team } from '../engine/types';
import type { Helpers, Hint, RuleCtx } from './types';

const IMPAIR = /\b(drunk|poisoned)\b/i;
/** Labels that mention drunkenness but don't make the carrier drunk. */
const NOT_IMPAIR = /everyone is drunk|sober/i;
/** Reminder sources whose "No Ability" takes a player's ability away (others are spent-ability markers). */
const ABILITY_LOSS = new Set(['preacher', 'angel', 'hellslibrarian', 'generic']);

/** Characters that may register as something else, with a description. */
const MISREGISTERS: Record<string, string> = {
  spy: 'The Spy may register as good, and as a Townsfolk or Outsider.',
  recluse: 'The Recluse may register as evil, and as a Minion or Demon.',
};

export function phaseNumber(game: Game): number {
  const p = game.phase;
  return p.kind === 'night' || p.kind === 'day' ? p.n : 0;
}

export function makeCtx(game: Game, characterId: string, seat: Seat | null = null): RuleCtx {
  const char = makeLookup(game.script);
  const n = phaseNumber(game);
  const isFirstNight = game.phase.kind === 'night' ? game.phase.n === 1 : game.phase.kind === 'setup';
  const ctx: RuleCtx = {
    game,
    seat,
    characterId,
    n,
    isFirstNight,
    char: (id) => (id ? char(id) : undefined),
    h: undefined as unknown as Helpers,
  };
  ctx.h = makeHelpers(game, char, characterId);
  return ctx;
}

/**
 * `characterId` = the rule that is running. A deluded seat (Lunatic,
 * Marionette...) only counts as impaired while running the character it
 * thinks it is, never for its real character's own rules.
 */
export function makeHelpers(game: Game, char: ReturnType<typeof makeLookup>, characterId?: string): Helpers {
  const seats = () => game.seats;
  const seatById = (id: string) => game.seats.find((s) => s.id === id);
  const team = (s: Seat): Team | undefined => (s.character ? char(s.character)?.team : undefined);
  const isEvil = (s: Seat) => s.alignment === 'evil';
  const ring = (seat: Seat, opts?: { skip?: (s: Seat) => boolean }) => {
    const all = game.seats;
    const i = all.findIndex((s) => s.id === seat.id);
    return { all, i, skip: opts?.skip ?? (() => false) };
  };
  const findNeighbour = (seat: Seat, dir: 1 | -1, ok: (s: Seat) => boolean): Seat | null => {
    const all = game.seats;
    const i = all.findIndex((s) => s.id === seat.id);
    if (i < 0) return null;
    for (let k = 1; k < all.length; k++) {
      const s = all[(i + dir * k + all.length * k) % all.length];
      if (s.id === seat.id) return null;
      if (ok(s)) return s;
    }
    return null;
  };
  const hasReminder = (s: Seat, source: string, label?: string) =>
    s.reminders.some((r) => r.source === source && (label === undefined || r.label.toLowerCase() === label.toLowerCase()));

  const impairments = (s: Seat): string[] => {
    const out: string[] = [];
    // Barista: sober & healthy until dusk, whatever else is going on.
    if (s.reminders.some((r) => /sober & healthy/i.test(r.label))) return out;
    // Beggar: "You are sober & healthy."
    if (s.character === 'beggar') return out;
    if (s.character === 'drunk') out.push(`${s.name} is the Drunk`);
    if (s.perceived && s.perceived !== s.character && s.character !== 'drunk' && characterId && characterId === s.perceived)
      out.push(`${s.name} is actually the ${char(s.character ?? '')?.name ?? '?'} (thinks ${char(s.perceived)?.name ?? '?'})`);
    for (const r of s.reminders) {
      if (IMPAIR.test(r.label) && !NOT_IMPAIR.test(r.label)) out.push(`${char(r.source)?.name ?? 'Marker'}: ${r.label}`);
    }
    // Xaan: on night X (its "X" reminder, until dusk) every Townsfolk is poisoned.
    if (char(s.character ?? '')?.team === 'townsfolk')
      for (const x of game.seats)
        if (x.character === 'xaan' && !x.dead && x.reminders.some((r) => r.source === 'xaan' && r.label === 'X') && impairments(x).length === 0)
          out.push(`Xaan: night X — every Townsfolk is poisoned`);
    // Minstrel: "all other players (except Travellers) are drunk until dusk tomorrow".
    if (!s.isTraveller)
      for (const o of game.seats)
        for (const r of o.reminders)
          if (/everyone is drunk/i.test(r.label) && o.id !== s.id) out.push(`${char(r.source)?.name ?? 'Marker'}: everyone is drunk`);
    return out;
  };

  const lostAbility = (s: Seat): string | null => {
    const r = s.reminders.find((x) => {
      if (!/^no ability$/i.test(x.label) || !ABILITY_LOSS.has(x.source) || x.source === s.character) return false;
      // Preached Minions regain their ability while no sober, living Preacher remains.
      if (x.source === 'preacher') return game.seats.some((p) => p.character === 'preacher' && !p.dead && impairments(p).length === 0);
      return true;
    });
    return r ? `${char(r.source)?.name ?? 'Marker'}: No Ability` : null;
  };

  const vortoxActive = () =>
    game.seats.some((s) => s.character === 'vortox' && !s.dead && impairments(s).length === 0 && !lostAbility(s));

  const h: Helpers = {
    seatById,
    name: (id) => seatById(id)?.name ?? '?',
    charName: (id) => (id ? char(id)?.name ?? id : '—'),
    team,
    seats,
    alive: () => game.seats.filter((s) => !s.dead),
    holders: (cid) => game.seats.filter((s) => s.character === cid),
    inPlay: (cid) => game.seats.some((s) => s.character === cid) || game.fabled.includes(cid),
    aliveInPlay: (cid) => game.seats.some((s) => s.character === cid && !s.dead),
    aliveNeighbours: (seat, opts) => {
      const skip = opts?.skip ?? (() => false);
      // Killed earlier tonight (death queued for dawn) is not alive either.
      const pending = new Set(game.night?.pendingDeaths.map((p) => p.seatId) ?? []);
      const ok = (s: Seat) => !s.dead && !pending.has(s.id) && !skip(s);
      const l = findNeighbour(seat, -1, ok);
      const r = findNeighbour(seat, 1, ok);
      if (!l || !r) return null;
      return [l, r];
    },
    neighbours: (seat, opts) => {
      const skip = opts?.skip ?? (() => false);
      const ok = (s: Seat) => !skip(s);
      const l = findNeighbour(seat, -1, ok);
      const r = findNeighbour(seat, 1, ok);
      if (!l || !r) return null;
      return [l, r];
    },
    clockwise: (a, b, opts) => {
      const { all, i, skip } = ring(a, opts);
      const out: Seat[] = [];
      for (let k = 1; k < all.length; k++) {
        const s = all[(i + k) % all.length];
        if (s.id === b.id) break;
        if (!skip(s)) out.push(s);
      }
      return out;
    },
    isEvil,
    isGood: (s) => !isEvil(s),
    isDrunkOrPoisoned: (s) => impairments(s).length > 0,
    impairments,
    lostAbility,
    hasLostAbility: (s) => !!lostAbility(s),
    misregistration: (s) => (s.character ? MISREGISTERS[s.character] ?? null : null),
    hasReminder,
    withReminder: (source, label) => game.seats.filter((s) => hasReminder(s, source, label)),
    vortoxActive,
    infoCaveats: (s) => {
      const out: Hint[] = [];
      const imp = impairments(s);
      if (imp.length) out.push({ level: 'warn', text: `Drunk or poisoned — you may give false information. (${imp.join('; ')})` });
      const lost = lostAbility(s);
      if (lost) out.push({ level: 'warn', text: `${s.name} has no ability (${lost}) — they learn nothing true.` });
      if (vortoxActive() && team(s) === 'townsfolk')
        out.push({ level: 'rule', source: 'vortox', text: 'The Vortox is in play: Townsfolk information MUST be false.' });
      const mis = game.seats.filter((o) => o.id !== s.id && o.character && MISREGISTERS[o.character]);
      for (const m of mis) out.push({ level: 'info', source: m.character!, text: `${m.name}: ${MISREGISTERS[m.character!]}` });
      // Lycanthrope: while a sober Lycanthrope lives, the Faux Paw player registers as evil to everything.
      const lycan = game.seats.some((o) => o.character === 'lycanthrope' && !o.dead && impairments(o).length === 0);
      if (lycan)
        for (const f of game.seats)
          if (f.id !== s.id && f.reminders.some((r) => r.source === 'lycanthrope' && r.label.toLowerCase() === 'faux paw'))
            out.push({ level: 'info', source: 'lycanthrope', text: `${f.name} has Faux Paw: registers as evil while the Lycanthrope lives.` });
      return out;
    },
    scriptCharacters: (t) => game.script.characters.filter((id) => !t || char(id)?.team === t),
    inPlayCharacters: () => game.seats.map((s) => s.character).filter((c): c is string => !!c),
    notInPlay: (t) => {
      const inPlay = new Set(game.seats.map((s) => s.character));
      return game.script.characters.filter((id) => !inPlay.has(id) && (!t || char(id)?.team === t));
    },
    diedTonight: () => {
      const ids = new Set([...(game.night?.diedTonight ?? []), ...(game.night?.pendingDeaths.map((p) => p.seatId) ?? [])]);
      return game.seats.filter((s) => ids.has(s.id));
    },
    executedOn: (day) => {
      const d = day ?? Math.max(0, ...game.executions.map((e) => e.day));
      const e = [...game.executions].reverse().find((x) => x.day === d);
      return e ? seatById(e.seatId) ?? null : null;
    },
    lastChoice: (cid, seatId) => {
      const key = `choice:${cid}${seatId ? ':' + seatId : ''}`;
      return (game.memory[key] as StepChoice | undefined) ?? null;
    },
    shownTo: (seatId, night): Card[] => game.shown.filter((c) => c.seatId === seatId && c.night === night).map((c) => c.card),
    pick: (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined),
    mem: <T,>(key: string) => game.memory[key] as T | undefined,
    demons: () => game.seats.filter((s) => team(s) === 'demon'),
    minions: () => game.seats.filter((s) => team(s) === 'minion'),
    aliveCount: () => game.seats.filter((s) => !s.dead).length,
  };
  return h;
}

export { defaultAlignment };

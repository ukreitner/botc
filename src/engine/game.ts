// Pure game-state transitions. Every function takes a Game and returns a new
// Game (never mutates), so the store can snapshot for undo.
import { defaultAlignment, makeLookup } from './data';
import type { Alignment, Card, DeathCause, Game, LogEntry, Nomination, Reminder, Script, Seat, StepChoice } from './types';
import type { Effect } from '../rules/types';
import { rulesFor } from '../rules/registry';
import { makeCtx } from '../rules/ctx';

export function uid(prefix = ''): string {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

export function clone<T>(x: T): T {
  return structuredClone(x);
}

export function newSeat(name: string, partial: Partial<Seat> = {}): Seat {
  return {
    id: uid('s'),
    name,
    character: null,
    perceived: null,
    alignment: 'good',
    dead: false,
    ghostVote: true,
    reminders: [],
    isTraveller: false,
    note: '',
    ...partial,
  };
}

export function createGame(script: Script, names: string[]): Game {
  const now = Date.now();
  return {
    version: 2,
    id: uid('g'),
    name: script.name,
    createdAt: now,
    updatedAt: now,
    script,
    seats: names.map((n) => newSeat(n)),
    fabled: [],
    bluffs: [null, null, null],
    phase: { kind: 'setup' },
    night: null,
    nominations: [],
    executions: [],
    deaths: [],
    shown: [],
    log: [],
    notes: '',
    memory: {},
    options: { showSolutions: true },
  };
}

// ---------------------------------------------------------------------------
// Small helpers

export function phaseLabel(g: Game): string {
  const p = g.phase;
  if (p.kind === 'setup') return 'Setup';
  if (p.kind === 'night') return p.n === 1 ? 'First night' : `Night ${p.n}`;
  if (p.kind === 'day') return `Day ${p.n}`;
  return p.winner ? `${p.winner === 'good' ? 'Good' : 'Evil'} wins` : 'Game over';
}

function logPhase(g: Game): Pick<LogEntry, 'phase' | 'n'> {
  const p = g.phase;
  if (p.kind === 'night' || p.kind === 'day') return { phase: p.kind, n: p.n };
  return { phase: p.kind === 'over' ? 'over' : 'setup', n: 0 };
}

export function log(g: Game, text: string, kind?: LogEntry['kind'], seats?: string[]): void {
  g.log.push({ id: uid('l'), at: Date.now(), ...logPhase(g), text, kind, seats });
}

function seatOf(g: Game, id: string): Seat | undefined {
  return g.seats.find((s) => s.id === id);
}

/** Players who count for vote maths (travellers count, per rules, toward alive). */
export function aliveCount(g: Game): number {
  return g.seats.filter((s) => !s.dead).length;
}

/** Votes needed to put someone on the block: at least half the living, rounded up. */
export function voteThreshold(g: Game): number {
  return Math.ceil(aliveCount(g) / 2);
}

/**
 * Votes needed for this nomination, after character hooks (Voudon: 1).
 * Exiles always use the plain threshold.
 */
export function voteThresholdFor(g: Game, nomination: Nomination): number {
  let t = voteThreshold(g);
  // Exiles: half of all players, alive and dead (rounded up); no hooks.
  if (nomination.exile) return Math.ceil(g.seats.length / 2);
  for (const h of rulesHolders(g)) {
    if (!h.rules.voteThreshold) continue;
    try {
      const r = h.rules.voteThreshold(makeCtx(g, h.cid, h.seat), nomination, t);
      if (r !== undefined) t = r;
    } catch (e) {
      console.error(`voteThreshold error in ${h.cid}`, e);
    }
  }
  return t;
}

/** Why today's nominations are not voted on (Riot day 3), or null for a normal day. */
export function noVoteReason(g: Game): string | null {
  if (g.phase.kind !== 'day') return null;
  for (const h of rulesHolders(g)) {
    if (!h.rules.noVote) continue;
    try {
      const r = h.rules.noVote(makeCtx(g, h.cid, h.seat));
      if (r) return r;
    } catch (e) {
      console.error(`noVote error in ${h.cid}`, e);
    }
  }
  return null;
}

/** Seats allowed another nomination after today's execution (Butcher). */
export function nominatorsAfterExecution(g: Game): string[] {
  if (g.phase.kind !== 'day') return [];
  const out = new Set<string>();
  for (const h of rulesHolders(g)) {
    if (!h.rules.nominatesAfterExecution) continue;
    try {
      for (const id of h.rules.nominatesAfterExecution(makeCtx(g, h.cid, h.seat))) out.add(id);
    } catch (e) {
      console.error(`nominatesAfterExecution error in ${h.cid}`, e);
    }
  }
  return [...out];
}

/** (character, seat) pairs in play with rules; seats first, then fabled. Gained abilities included. */
export function rulesHolders(game: Game): { cid: string; seat: Seat | null; rules: NonNullable<ReturnType<typeof rulesFor>>; via?: string }[] {
  const out: { cid: string; seat: Seat | null; rules: NonNullable<ReturnType<typeof rulesFor>>; via?: string }[] = [];
  const seen = new Set<string>();
  const push = (cid: string, seat: Seat | null, via?: string) => {
    const key = `${cid}|${seat?.id ?? ''}`;
    if (seen.has(key)) return;
    const rules = rulesFor(cid);
    if (!rules) return;
    seen.add(key);
    out.push({ cid, seat, rules, via });
  };
  for (const seat of game.seats) {
    if (seat.character) push(seat.character, seat);
  }
  for (const seat of game.seats) {
    for (const x of gainedAbilities(game, seat)) push(x, seat, seat.character ?? undefined);
    // "Is The Philosopher"-style markers: the seat's original character still
    // runs its hooks after it changed token.
    for (const r of seat.reminders) {
      if (r.source === seat.character || !/^is the /i.test(r.label) || !makeLookup(game.script)(r.source)) continue;
      // Only when that character isn't otherwise in play (not seated, not a fabled/global token).
      if (game.fabled.includes(r.source) || game.seats.some((o) => o.character === r.source)) continue;
      push(r.source, seat);
    }
  }
  for (const f of game.fabled) push(f, null);
  return out;
}

/** Abilities a seat holds besides its own character (actsAs hook). */
export function gainedAbilities(game: Game, seat: Seat): string[] {
  const out: string[] = [];
  const r = rulesFor(seat.character);
  if (seat.character && r?.actsAs) {
    try {
      out.push(...r.actsAs(makeCtx(game, seat.character, seat)));
    } catch (e) {
      console.error(`actsAs error in ${seat.character}`, e);
    }
  }
  // grants from any in-play character (Boffin -> Demon)
  const givers: [string, Seat | null][] = [...game.seats.filter((s) => s.character).map((s) => [s.character!, s] as [string, Seat]), ...game.fabled.map((f) => [f, null] as [string, null])];
  for (const [cid, s] of givers) {
    const g = rulesFor(cid)?.grants;
    if (!g) continue;
    try {
      for (const x of g(makeCtx(game, cid, s))) if (x.seatId === seat.id) out.push(x.character);
    } catch (e) {
      console.error(`grants error in ${cid}`, e);
    }
  }
  return [...new Set(out)].filter((x) => x && x !== seat.character);
}

// ---------------------------------------------------------------------------
// Seat edits (all return new game)

export function update(g: Game, fn: (draft: Game) => void): Game {
  const d = clone(g);
  fn(d);
  d.updatedAt = Date.now();
  return d;
}

export function setCharacter(d: Game, seatId: string, character: string | null, keepAlignment = false): void {
  const s = seatOf(d, seatId);
  if (!s) return;
  const lookup = makeLookup(d.script);
  const before = s.character;
  s.character = character;
  const c = character ? lookup(character) : undefined;
  if (!keepAlignment) s.alignment = defaultAlignment(c?.team);
  // A Traveller stays a Traveller when their character changes in play
  // (Apprentice...); during setup the seat simply follows the token.
  if (c?.team === 'traveller') s.isTraveller = true;
  else if (c && d.phase.kind === 'setup') s.isTraveller = false;
  if (s.perceived === character) s.perceived = null;
  if (d.phase.kind !== 'setup' && before !== character)
    log(d, `${s.name} ${before ? `(${lookup(before)?.name}) ` : ''}is now the ${c?.name ?? 'nothing'}`, 'character', [s.id]);
}

export function addReminder(d: Game, seatId: string, source: string, label: string): void {
  const s = seatOf(d, seatId);
  if (!s) return;
  s.reminders.push({ id: uid('r'), source, label });
}

export function removeReminder(d: Game, seatId: string, reminderId: string): void {
  const s = seatOf(d, seatId);
  if (!s) return;
  s.reminders = s.reminders.filter((r) => r.id !== reminderId);
}

export function kill(d: Game, seatId: string, cause: DeathCause, by?: string): void {
  const s = seatOf(d, seatId);
  if (!s || s.dead) return;
  s.dead = true;
  s.ghostVote = true;
  const p = d.phase;
  const ph: 'night' | 'day' = p.kind === 'day' ? 'day' : 'night';
  const n = p.kind === 'night' || p.kind === 'day' ? p.n : 0;
  d.deaths.push({ seatId, phase: ph, n, cause, by });
  if (d.night && ph === 'night' && !d.night.diedTonight.includes(seatId)) d.night.diedTonight.push(seatId);
  const lookup = makeLookup(d.script);
  const byName = by ? lookup(by)?.name ?? by : '';
  log(d, cause === 'execution' ? `${s.name} was executed and died${byName ? ` (${byName})` : ''}` : `${s.name} died${byName ? ` (${byName})` : ''}`, 'death', [seatId]);
}

export function revive(d: Game, seatId: string): void {
  const s = seatOf(d, seatId);
  if (!s || !s.dead) return;
  s.dead = false;
  s.ghostVote = true;
  if (d.night) d.night.diedTonight = d.night.diedTonight.filter((x) => x !== seatId);
  log(d, `${s.name} is alive again`, 'revive', [seatId]);
}

// ---------------------------------------------------------------------------
// Effects

export function applyEffects(g: Game, effects: Effect[]): Game {
  if (!effects.length) return g;
  return update(g, (d) => {
    for (const e of effects) applyEffect(d, e);
  });
}

export function applyEffect(d: Game, e: Effect): void {
  switch (e.type) {
    case 'reminder': {
      addReminder(d, e.seatId, e.source, e.label);
      break;
    }
    case 'removeReminder': {
      for (const s of d.seats) {
        if (e.seatId && s.id !== e.seatId) continue;
        s.reminders = s.reminders.filter(
          (r) => !(r.source === e.source && (e.label === undefined || r.label.toLowerCase() === e.label.toLowerCase())),
        );
      }
      break;
    }
    case 'kill': {
      if (e.deferred && d.night) {
        if (!d.night.pendingDeaths.some((p) => p.seatId === e.seatId))
          d.night.pendingDeaths.push({ seatId: e.seatId, by: e.by ?? '', cause: e.cause });
      } else kill(d, e.seatId, e.cause, e.by);
      break;
    }
    case 'cancelDeath': {
      if (d.night) d.night.pendingDeaths = d.night.pendingDeaths.filter((p) => p.seatId !== e.seatId);
      break;
    }
    case 'revive':
      revive(d, e.seatId);
      break;
    case 'setCharacter':
      setCharacter(d, e.seatId, e.character, e.keepAlignment);
      break;
    case 'setPerceived': {
      const s = seatOf(d, e.seatId);
      if (s) s.perceived = e.character && e.character !== s.character ? e.character : null;
      break;
    }
    case 'setAlignment': {
      const s = seatOf(d, e.seatId);
      if (s && s.alignment !== e.alignment) {
        s.alignment = e.alignment;
        log(d, `${s.name} is now ${e.alignment}`, 'alignment', [s.id]);
      }
      break;
    }
    case 'ghostVote': {
      const s = seatOf(d, e.seatId);
      if (s) s.ghostVote = e.has;
      break;
    }
    case 'memory':
      if (e.value === undefined) delete d.memory[e.key];
      else d.memory[e.key] = e.value;
      break;
    case 'win':
      d.phase = { kind: 'over', winner: e.winner, reason: e.reason };
      log(d, `${e.winner === 'good' ? 'Good' : 'Evil'} wins — ${e.reason}`, 'phase');
      break;
    case 'log':
      log(d, e.text, 'info', e.seats);
      break;
    case 'execute':
      if (e.insteadOf) undoExecution(d, e.insteadOf);
      doExecute(d, e.seatId, { dies: e.dies, nominationId: e.nominationId, by: e.by });
      break;
    case 'setVoteCount': {
      const n = d.nominations.find((x) => x.id === e.nominationId);
      if (!n) break;
      if (e.count === null) delete n.voteCount;
      else n.voteCount = e.count;
      log(d, `${seatOf(d, n.nominee)?.name}: tally is now ${voteCount(n)}`, 'nomination', [n.nominee]);
      break;
    }
    case 'swapSeats': {
      const i = d.seats.findIndex((s) => s.id === e.a);
      const j = d.seats.findIndex((s) => s.id === e.b);
      if (i < 0 || j < 0 || i === j) break;
      [d.seats[i], d.seats[j]] = [d.seats[j], d.seats[i]];
      log(d, `${d.seats[j].name} and ${d.seats[i].name} swap seats`, 'info', [e.a, e.b]);
      break;
    }
    case 'addBluff': {
      const i = d.bluffs.findIndex((b) => !b);
      if (i >= 0) d.bluffs[i] = e.character;
      else d.bluffs.push(e.character);
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Phases

/** Reminders that expire at a moment, per character rules. */
function expire(d: Game, moment: 'dusk' | 'dawn'): Reminder[] {
  const removed: Reminder[] = [];
  for (const s of d.seats) {
    s.reminders = s.reminders.filter((r) => {
      const ex = rulesFor(r.source)?.expires;
      const hit = ex && Object.entries(ex).some(([label, m]) => m === moment && label.toLowerCase() === r.label.toLowerCase());
      if (hit) removed.push(r);
      return !hit;
    });
  }
  return removed;
}

export function startNight(g: Game): Game {
  return update(g, (d) => {
    const n = d.phase.kind === 'day' ? d.phase.n + 1 : 1;
    d.phase = { kind: 'night', n };
    d.night = { n, done: [], skipped: [], choices: {}, pendingDeaths: [], diedTonight: [] };
    if (n > 1) expire(d, 'dusk');
    log(d, n === 1 ? 'The first night begins' : `Night ${n} begins`, 'phase');
  });
}

/** Ends the night: applies queued deaths, expires dawn reminders, starts the day. */
export function startDay(g: Game): Game {
  return update(g, (d) => {
    const n = d.phase.kind === 'night' ? d.phase.n : 1;
    for (const p of d.night?.pendingDeaths ?? []) kill(d, p.seatId, p.cause, p.by || undefined);
    expire(d, 'dawn');
    d.phase = { kind: 'day', n };
    d.night = null;
    log(d, `Day ${n} begins`, 'phase');
  });
}

export function endGame(g: Game, winner: Alignment | null, reason: string): Game {
  return update(g, (d) => {
    d.phase = { kind: 'over', winner, reason };
    log(d, winner ? `${winner === 'good' ? 'Good' : 'Evil'} wins — ${reason}` : `Game ended — ${reason}`, 'phase');
  });
}

// ---------------------------------------------------------------------------
// Nominations & execution

export function nominate(g: Game, nominator: string, nominee: string, exile = false): Game {
  return update(g, (d) => {
    const day = d.phase.kind === 'day' ? d.phase.n : 0;
    const nom: Nomination = { id: uid('n'), day, nominator, nominee, votes: [], exile, closed: false };
    d.nominations.push(nom);
    log(d, `${seatOf(d, nominator)?.name ?? 'Someone'} ${exile ? 'calls for the exile of' : 'nominates'} ${seatOf(d, nominee)?.name}`, 'nomination', [nominator, nominee]);
  });
}

/** Exile a traveller: they die (not an execution). Marked in memory['exiled:<seatId>']. */
export function exile(g: Game, seatId: string): Game {
  return update(g, (d) => {
    const s = seatOf(d, seatId);
    if (!s) return;
    d.memory[`exiled:${seatId}`] = true;
    if (!s.dead) kill(d, seatId, 'other');
    log(d, `${s.name} was exiled`, 'execution', [seatId]);
  });
}

export function voteCount(n: Nomination): number {
  return n.voteCount ?? n.votes.length;
}

/** The nomination currently "on the block" for the given day, if any (highest, unique, ≥ threshold). */
export function onTheBlock(g: Game, day: number): { nomination: Nomination; votes: number } | null {
  const noms = g.nominations.filter((n) => n.day === day && n.closed && !n.exile);
  if (!noms.length) return null;
  let best: Nomination | null = null;
  let bestVotes = -1;
  let tie = false;
  for (const n of noms) {
    const v = voteCount(n);
    if (v > bestVotes) {
      best = n;
      bestVotes = v;
      tie = false;
    } else if (v === bestVotes) tie = true;
  }
  if (!best || bestVotes < voteThresholdFor(g, best) || tie) return null;
  return { nomination: best, votes: bestVotes };
}

/** Records a vote result; spends ghost votes of dead voters. */
export function closeVote(g: Game, nominationId: string, votes: string[], voteCountOverride?: number): Game {
  return update(g, (d) => {
    const n = d.nominations.find((x) => x.id === nominationId);
    if (!n) return;
    n.votes = votes;
    n.voteCount = voteCountOverride;
    n.closed = true;
    for (const id of votes) {
      const s = seatOf(d, id);
      if (s?.dead && !n.exile) s.ghostVote = false;
    }
    log(d, `${seatOf(d, n.nominee)?.name}: ${voteCount(n)} vote${voteCount(n) === 1 ? '' : 's'}${votes.length ? ` (${votes.map((v) => seatOf(d, v)?.name).join(', ')})` : ''}`, 'nomination', [n.nominee, ...votes]);
  });
}

export function execute(g: Game, seatId: string, opts: { dies?: boolean; nominationId?: string; by?: string } = {}): Game {
  return update(g, (d) => doExecute(d, seatId, opts));
}

/** Remove today's execution of a seat (and its execution death), reviving them. */
function undoExecution(d: Game, seatId: string): void {
  const day = d.phase.kind === 'day' ? d.phase.n : 0;
  const i = d.executions.map((e) => e.day === day && e.seatId === seatId).lastIndexOf(true);
  if (i < 0) return;
  const [ex] = d.executions.splice(i, 1);
  if (ex.died) {
    const j = d.deaths.map((x) => x.seatId === seatId && x.cause === 'execution' && x.n === day).lastIndexOf(true);
    if (j >= 0) d.deaths.splice(j, 1);
    revive(d, seatId);
  }
}

function doExecute(d: Game, seatId: string, opts: { dies?: boolean; nominationId?: string; by?: string }): void {
  const day = d.phase.kind === 'day' ? d.phase.n : 0;
  const dies = opts.dies ?? true;
  const s = seatOf(d, seatId);
  if (!s) return;
  d.executions.push({ day, seatId, died: dies && !s.dead, nominationId: opts.nominationId });
  // An execution outside a vote (Virgin...) ends the day: a pending vote never happens.
  if (!opts.nominationId && d.phase.kind === 'day')
    for (const n of d.nominations) if (n.day === day && !n.closed && !n.exile) n.closed = true;
  if (dies && !s.dead) kill(d, seatId, 'execution', opts.by);
  else log(d, `${s.name} was executed${s.dead ? ' (already dead)' : ' but did not die'}`, 'execution', [seatId]);
}

// ---------------------------------------------------------------------------
// Night bookkeeping

export function recordChoice(d: Game, stepId: string, characterId: string, seatId: string | undefined, choice: StepChoice): void {
  if (!d.night) return;
  d.night.choices[stepId] = choice;
  d.memory[`choice:${characterId}`] = choice;
  if (seatId) d.memory[`choice:${characterId}:${seatId}`] = choice;
  // Night-indexed history, for "different to last night" style rules.
  d.memory[`choice:${characterId}:night${d.night.n}`] = choice;
}

export function recordShown(d: Game, seatId: string, stepId: string, card: Card): void {
  const n = d.night?.n ?? (d.phase.kind === 'night' ? d.phase.n : 0);
  d.shown.push({ night: n, seatId, stepId, card });
}

export function markStep(g: Game, stepId: string, state: 'done' | 'skipped' | 'open'): Game {
  return update(g, (d) => {
    if (!d.night) return;
    d.night.done = d.night.done.filter((x) => x !== stepId);
    d.night.skipped = d.night.skipped.filter((x) => x !== stepId);
    if (state === 'done') d.night.done.push(stepId);
    if (state === 'skipped') d.night.skipped.push(stepId);
  });
}

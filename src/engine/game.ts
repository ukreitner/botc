// Pure game-state transitions. Every function takes a Game and returns a new
// Game (never mutates), so the store can snapshot for undo.
import { defaultAlignment, makeLookup } from './data';
import type { Alignment, Card, DeathCause, Game, LogEntry, Nomination, Reminder, Script, Seat, StepChoice } from './types';
import type { Effect } from '../rules/types';
import { rulesFor } from '../rules/registry';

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
  if (c?.team === 'traveller') s.isTraveller = true;
  else if (c) s.isTraveller = false;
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
  log(d, `${s.name} died${by ? ` (${lookup(by)?.name ?? by})` : cause === 'execution' ? ' (executed)' : ''}`, 'death', [seatId]);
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

export function voteCount(n: Nomination): number {
  return n.voteCount ?? n.votes.length;
}

/** The nomination currently "on the block" for the given day, if any (highest, unique, ≥ threshold). */
export function onTheBlock(g: Game, day: number): { nomination: Nomination; votes: number } | null {
  const noms = g.nominations.filter((n) => n.day === day && n.closed && !n.exile);
  if (!noms.length) return null;
  const threshold = voteThreshold(g);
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
  if (!best || bestVotes < threshold || tie) return null;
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

export function execute(g: Game, seatId: string, opts: { dies?: boolean; nominationId?: string } = {}): Game {
  return update(g, (d) => {
    const day = d.phase.kind === 'day' ? d.phase.n : 0;
    const dies = opts.dies ?? true;
    d.executions.push({ day, seatId, died: dies, nominationId: opts.nominationId });
    const s = seatOf(d, seatId);
    if (dies) kill(d, seatId, 'execution');
    else log(d, `${s?.name} was executed but did not die`, 'execution', [seatId]);
  });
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

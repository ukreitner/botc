import { makeLookup } from '../engine/data';
import type { Game, Seat } from '../engine/types';
import { shuffle } from '../engine/setup';
import { makeCtx } from '../rules/ctx';
import { rulesFor } from '../rules/registry';
import type { RuleCtx, SetupTask } from '../rules/types';
import { holders } from '../engine/hints';

/** Three good characters not in play and not believed-in by anyone. */
export function suggestBluffs(g: Game): string[] {
  const lookup = makeLookup(g.script);
  const used = new Set<string>();
  for (const s of g.seats) {
    if (s.character) used.add(s.character);
    if (s.perceived) used.add(s.perceived);
  }
  const pool = g.script.characters.filter((id) => {
    const t = lookup(id)?.team;
    return (t === 'townsfolk' || t === 'outsider') && !used.has(id);
  });
  const tf = shuffle(pool.filter((id) => lookup(id)?.team === 'townsfolk'));
  const out = shuffle(pool.filter((id) => lookup(id)?.team === 'outsider'));
  // Mostly Townsfolk, the occasional Outsider — like a real storyteller would.
  const res = tf.slice(0, 3);
  if (out.length && Math.random() < 0.3) res[2] = out[0];
  return res.filter(Boolean);
}

export interface PendingTask {
  task: SetupTask;
  ctx: RuleCtx;
  characterId: string;
  seat: Seat | null;
  done: boolean;
}

/** All setup tasks for characters in play (Drunk's character, red herring, ...). */
export function setupTasks(g: Game): PendingTask[] {
  const out: PendingTask[] = [];
  for (const h of holders(g)) {
    const tasks = h.rules.setup ?? [];
    for (const task of tasks) {
      const ctx = makeCtx(g, h.cid, h.seat);
      let done = false;
      try {
        done = task.done?.(ctx) ?? false;
      } catch {
        done = false;
      }
      out.push({ task, ctx, characterId: h.cid, seat: h.seat, done });
    }
  }
  return out;
}

/** Characters a seat could believe it is (Drunk → Townsfolk not in play, ...). */
export function perceivedPool(g: Game, seat: Seat): string[] | null {
  if (!seat.character) return null;
  const r = rulesFor(seat.character);
  if (!r?.perceivedPool) return null;
  try {
    return r.perceivedPool(makeCtx(g, seat.character, seat));
  } catch {
    return null;
  }
}

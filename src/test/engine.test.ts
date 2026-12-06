import { describe, expect, it } from 'vitest';
import { game, ids, info, resolve, seat, stepFor, toNight, steps } from './util';
import { randomBag, checkBag } from '../engine/setup';
import { BUILTIN_SCRIPTS } from '../engine/data';

describe('engine basics', () => {
  it('builds a first-night order with markers', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'empath'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'monk'], ['F', 'saint'], ['G', 'washerwoman']]), 1);
    const order = steps(g).map((s) => s.characterId ?? s.id);
    expect(order[0]).toBe('DUSK');
    expect(order.indexOf('MINION_INFO')).toBeLessThan(order.indexOf('poisoner'));
    expect(order.indexOf('poisoner')).toBeLessThan(order.indexOf('empath'));
    expect(order.at(-1)).toBe('DAWN');
  });

  it('empath counts alive evil neighbours, poison moves', () => {
    let g = toNight(game('tb', [['A', 'imp'], ['B', 'empath'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'monk']]), 1);
    expect(info(g, stepFor(g, 'empath'))?.cards?.[0].number).toBe(2);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'B') });
    expect(seat(g, 'B').reminders.map((r) => r.label)).toEqual(['Poisoned']);
    expect(info(g, stepFor(g, 'empath'))?.caveats?.length).toBeGreaterThan(0);
  });

  it('random bags are legal for every builtin script and count', () => {
    for (const s of BUILTIN_SCRIPTS)
      for (let p = 5; p <= 15; p++) {
        const bag = randomBag(s, p);
        const chk = checkBag(s, p, bag);
        expect(chk.problems, `${s.id} ${p}: ${bag.join(',')}`).toEqual([]);
      }
  });
});

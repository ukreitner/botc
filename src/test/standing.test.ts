import { describe, expect, it } from 'vitest';
import { game, ids, resolve, stepFor, toNight, seat } from './util';
import { applyEffects } from '../engine/game';
import { standingHints } from '../engine/hints';

describe('standing hints', () => {
  it('flags poison whose Poisoner no longer exists', () => {
    let g = toNight(game('tb', [['A', 'imp'], ['B', 'empath'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'monk']]), 1);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'B') });
    expect(standingHints(g).some((h) => /nobody is the Poisoner/.test(h.text))).toBe(false);
    g = applyEffects(g, [{ type: 'setCharacter', seatId: seat(g, 'C').id, character: 'imp' }]);
    const h = standingHints(g).find((x) => /nobody is the Poisoner/.test(x.text));
    expect(h).toBeTruthy();
    g = applyEffects(g, h!.effects!);
    expect(seat(g, 'B').reminders).toHaveLength(0);
  });
});

import { describe, expect, it } from 'vitest';
import { applyEffects, dawn, effects, game, hints, ids, illegal, info, outcome, resolve, seat, stepFor, steps, toDay, toNight, startNight } from '../../test/util';
import { closeVote, execute, kill, nominate, update } from '../../engine/game';
import { dawnHints, dayActionsFor, deathHints, duskHints, executionHints, nominationHints, standingHints } from '../../engine/hints';
import { adjustedDistribution } from '../../engine/setup';
import { OFFICIAL } from '../../engine/data';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import type { Game, StepChoice } from '../../engine/types';
import type { Hint } from '../types';

// --- helpers ----------------------------------------------------------------

function ctxFor(g: Game, cid: string, name?: string) {
  return makeCtx(g, cid, name ? seat(g, name) : null);
}

function day(g: Game, cid: string, name: string, actionId: string, c: Partial<StepChoice> = {}) {
  const a = rulesFor(cid)!.day!.find((x) => x.id === actionId)!;
  const ctx = ctxFor(g, cid, name);
  const ch: StepChoice = { targets: [], characters: [], ...c };
  return {
    available: a.available ? a.available(ctx) : true,
    hints: a.hints?.(ctx, ch) ?? [],
    apply: () => applyEffects(g, a.resolve(ctx, ch)),
  };
}

const texts = (hs: Hint[]) => hs.map((h) => h.text).join(' | ');
const labels = (g: Game, name: string) => seat(g, name).reminders.map((r) => r.label);

/** Kill now (day death or immediate). */
function killNow(g: Game, name: string, cause: 'execution' | 'demon' | 'day' = 'day', by?: string): Game {
  return update(g, (d) => kill(d, seat(d, name).id, cause, by));
}

// ---------------------------------------------------------------------------

describe('Clockmaker', () => {
  it('counts steps from the Demon to the nearest Minion, shorter direction', () => {
    // 8 seats: Demon at 0, Minion at 5 → 3 steps anticlockwise.
    const g = toNight(
      game('sv', [
        ['A', 'vortox'], ['B', 'clockmaker'], ['C', 'dreamer'], ['D', 'oracle'], ['E', 'sage'], ['F', 'witch'], ['G', 'savant'], ['H', 'klutz'],
      ]),
      1,
    );
    const r = info(g, stepFor(g, 'clockmaker'));
    expect(r?.cards?.[0].number).toBe(3);
    // Vortox caveat: Townsfolk info must be false.
    expect(texts(r!.caveats!)).toMatch(/MUST be false/);
  });

  it('takes the nearest Minion of several', () => {
    const g = toNight(game('sv', [['A', 'nodashii'], ['B', 'clockmaker'], ['C', 'cerenovus'], ['D', 'oracle'], ['E', 'witch']]), 1);
    // C is 2 clockwise, E is 1 anticlockwise.
    expect(info(g, stepFor(g, 'clockmaker'))?.cards?.[0].number).toBe(1);
  });
});

describe('Dreamer', () => {
  const base = () => toNight(game('sv', [['A', 'fanggu'], ['B', 'dreamer'], ['C', 'oracle'], ['D', 'witch'], ['E', 'mutant'], ['F', 'savant', { traveller: true }]]), 1);

  it('shows the true character plus a false one of the other kind', () => {
    const g = base();
    const st = stepFor(g, 'dreamer');
    const good = info(g, st, { targets: ids(g, 'C') })!;
    const chars = good.cards![0].characters!;
    expect(chars).toContain('oracle');
    expect(chars).toHaveLength(2);
    const fake = chars.find((x) => x !== 'oracle')!;
    expect(['minion', 'demon']).toContain(OFFICIAL[fake].team);
    expect(fake).not.toBe('witch'); // prefers a character not in play
    const evil = info(g, st, { targets: ids(g, 'D') })!.cards![0].characters!;
    expect(evil).toContain('witch');
    const fakeGood = evil.find((x) => x !== 'witch')!;
    expect(['townsfolk', 'outsider']).toContain(OFFICIAL[fakeGood].team);
  });

  it('cannot choose themself or a Traveller', () => {
    const g = base();
    const st = stepFor(g, 'dreamer');
    expect(illegal(g, st, 'B')).toBeTruthy();
    expect(illegal(g, st, 'F')).toBe('Traveller');
    expect(illegal(g, st, 'A')).toBeNull();
  });
});

describe('Flowergirl & Town Crier', () => {
  const setup = () =>
    toDay(game('sv', [['A', 'vortox'], ['B', 'flowergirl'], ['C', 'towncrier'], ['D', 'witch'], ['E', 'oracle'], ['F', 'sage']]), 1);

  it('Flowergirl: yes if the Demon voted today; exile votes do not count', () => {
    let g = setup();
    g = nominate(g, seat(g, 'E').id, seat(g, 'F').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'B', 'E'));
    let n2 = toNight(g, 2);
    expect(info(n2, stepFor(n2, 'flowergirl'))?.cards?.[0].kind).toBe('no');

    g = nominate(g, seat(g, 'E').id, seat(g, 'C').id, true); // exile
    g = closeVote(g, g.nominations[1].id, ids(g, 'A'));
    n2 = toNight(g, 2);
    expect(info(n2, stepFor(n2, 'flowergirl'))?.cards?.[0].kind).toBe('no');

    g = nominate(g, seat(g, 'B').id, seat(g, 'E').id);
    g = closeVote(g, g.nominations[2].id, ids(g, 'A', 'C'));
    n2 = toNight(g, 2);
    expect(info(n2, stepFor(n2, 'flowergirl'))?.cards?.[0].kind).toBe('yes');
  });

  it('Flowergirl: a player made the Demon tonight (Pit-Hag) did not vote as the Demon', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'flowergirl'], ['C', 'pithag'], ['D', 'savant'], ['E', 'oracle']]), 1);
    g = nominate(g, seat(g, 'E').id, seat(g, 'D').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'E'));
    let n2 = toNight(g, 2);
    n2 = resolve(n2, stepFor(n2, 'pithag'), { targets: ids(n2, 'E'), characters: ['nodashii'] });
    expect(seat(n2, 'E').character).toBe('nodashii');
    const r = info(n2, stepFor(n2, 'flowergirl'))!;
    expect(r.cards?.[0].kind).toBe('no');
    expect(texts(r.caveats!)).toMatch(/changed character tonight/);
  });

  it('Flowergirl does not wake on the first night', () => {
    const g = toNight(game('sv', [['A', 'vortox'], ['B', 'flowergirl'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    expect(steps(g).some((s) => s.characterId === 'flowergirl')).toBe(false);
  });

  it('Town Crier: yes if a Minion nominated today', () => {
    let g = setup();
    g = nominate(g, seat(g, 'E').id, seat(g, 'F').id);
    let n2 = toNight(g, 2);
    expect(info(n2, stepFor(n2, 'towncrier'))?.cards?.[0].kind).toBe('no');
    g = nominate(g, seat(g, 'D').id, seat(g, 'E').id);
    n2 = toNight(g, 2);
    const r = info(n2, stepFor(n2, 'towncrier'))!;
    expect(r.cards?.[0].kind).toBe('yes');
    expect(r.detail).toMatch(/D nominated E/);
  });
});

describe('Oracle', () => {
  it('counts dead evil players, including tonight’s deaths', () => {
    let g = game('sv', [['A', 'vortox'], ['B', 'oracle'], ['C', 'witch'], ['D', 'cerenovus'], ['E', 'sage', { dead: true }], ['F', 'savant']]);
    g = toNight(g, 2);
    g = killNow(g, 'C', 'execution');
    expect(info(g, stepFor(g, 'oracle'))?.cards?.[0].number).toBe(1);
    // Vortox kills the Cerenovus tonight (queued) – counts.
    g = resolve(g, stepFor(g, 'vortox'), { targets: ids(g, 'D') });
    expect(info(g, stepFor(g, 'oracle'))?.cards?.[0].number).toBe(2);
  });
});

describe('Seamstress', () => {
  it('learns same alignment once per game, even when poisoned', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'seamstress'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    const st = stepFor(g, 'seamstress');
    expect(info(g, st, { targets: ids(g, 'A', 'C') })?.cards?.[0].kind).toBe('yes');
    expect(info(g, st, { targets: ids(g, 'A', 'D') })?.cards?.[0].kind).toBe('no');
    expect(illegal(g, st, 'B')).toBeTruthy();
    // Declining keeps the ability.
    expect(effects(g, st, {})).toEqual([]);
    g = resolve(g, st, { targets: ids(g, 'A', 'D') });
    expect(labels(g, 'B')).toContain('No Ability');
    g = toNight(g, 2);
    expect(stepFor(g, 'seamstress').wakes).toBe('Already used');
  });
});

describe('Philosopher', () => {
  it('gains a not-in-play ability but stays the Philosopher', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'philosopher'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    g = resolve(g, stepFor(g, 'philosopher'), { characters: ['dreamer'] });
    expect(seat(g, 'B').character).toBe('philosopher');
    expect(seat(g, 'B').alignment).toBe('good');
    // They now wake as the Dreamer tonight, via the Philosopher.
    const st = stepFor(g, 'dreamer', 'B');
    expect(st.via).toBe('philosopher');
    expect(st.wakes).toBe(true);
    // ...and every later night.
    g = toNight(g, 2);
    expect(stepFor(g, 'dreamer', 'B').wakes).toBe(true);
    expect(stepFor(g, 'philosopher').wakes).toBe('Already used');
  });

  it('a gained day ability is offered to the Philosopher', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'philosopher'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    g = resolve(g, stepFor(g, 'philosopher'), { characters: ['juggler'] });
    g = toDay(g, 1);
    const acts = dayActionsFor(g, seat(g, 'B'));
    expect(acts.map((a) => [a.characterId, a.via])).toEqual([['juggler', 'philosopher']]);
  });

  it('choosing an in-play character makes its holder drunk', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'philosopher'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 2);
    const st = stepFor(g, 'philosopher');
    expect(texts(hints(g, st, { characters: ['oracle'] }))).toMatch(/D .*is drunk/);
    g = resolve(g, st, { characters: ['oracle'] });
    expect(seat(g, 'B').character).toBe('philosopher');
    expect(labels(g, 'D')).toEqual(['Drunk']);
    expect(info(g, stepFor(g, 'oracle', 'D'))?.caveats?.length).toBeGreaterThan(0);
    expect(stepFor(g, 'oracle', 'B').via).toBe('philosopher');
    // The Philosopher dies: the real Oracle is offered sobriety.
    g = killNow(g, 'B', 'demon');
    const h = deathHints(g, seat(g, 'B').id, 'demon').find((x) => /sober again/.test(x.text))!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'D')).toEqual([]);
  });

  it('a poisoned Philosopher spends the ability and gains nothing', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'philosopher', { reminders: [['nodashii', 'Poisoned']] }], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 2);
    g = resolve(g, stepFor(g, 'philosopher'), { characters: ['oracle'] });
    expect(seat(g, 'B').character).toBe('philosopher');
    expect(labels(g, 'D')).toEqual([]);
    g = toNight(g, 3);
    expect(stepFor(g, 'philosopher').wakes).toBe('Already used');
  });
});

describe('Snake Charmer', () => {
  it('choosing the Demon swaps characters & alignments and poisons the new Snake Charmer', () => {
    let g = toNight(game('sv', [['A', 'nodashii'], ['B', 'snakecharmer'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    const st = stepFor(g, 'snakecharmer');
    expect(illegal(g, st, 'A')).toBeNull();
    const r = info(g, st, { targets: ids(g, 'A') });
    expect(r?.cards?.map((c) => c.kind)).toEqual(['youAre', 'youAreEvil']);
    g = resolve(g, st, { targets: ids(g, 'A') });
    expect(seat(g, 'B').character).toBe('nodashii');
    expect(seat(g, 'B').alignment).toBe('evil');
    expect(seat(g, 'A').character).toBe('snakecharmer');
    expect(seat(g, 'A').alignment).toBe('good');
    expect(labels(g, 'A')).toContain('Poisoned');
    // The new Snake Charmer (old Demon) doesn't choose again tonight.
    expect(stepFor(g, 'snakecharmer', 'A').wakes).toBe('Became the Snake Charmer tonight');
  });

  it('choosing a non-Demon, or while poisoned, does nothing', () => {
    let g = toNight(game('sv', [['A', 'nodashii'], ['B', 'snakecharmer'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    expect(effects(g, stepFor(g, 'snakecharmer'), { targets: ids(g, 'C') })).toEqual([]);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'B').id, source: 'witch', label: 'Poisoned' }]);
    expect(effects(g, stepFor(g, 'snakecharmer'), { targets: ids(g, 'A') })).toEqual([]);
  });

  it('only alive players', () => {
    const g = toNight(game('sv', [['A', 'nodashii'], ['B', 'snakecharmer'], ['C', 'witch', { dead: true }], ['D', 'oracle'], ['E', 'sage']]), 1);
    expect(illegal(g, stepFor(g, 'snakecharmer'), 'C')).toBe('Dead');
  });
});

describe('Sage', () => {
  it('wakes only if killed by the Demon tonight, and is shown the Demon', () => {
    let g = toNight(game('sv', [['A', 'nodashii'], ['B', 'sage'], ['C', 'witch'], ['D', 'oracle'], ['E', 'savant']]), 2);
    expect(stepFor(g, 'sage').wakes).not.toBe(true);
    g = resolve(g, stepFor(g, 'nodashii'), { targets: ids(g, 'B') });
    const st = stepFor(g, 'sage');
    expect(st.wakes).toBe(true);
    const r = info(g, st)!;
    expect(r.cards![0].players).toContain(seat(g, 'A').id);
    expect(r.cards![0].players).toHaveLength(2);
  });

  it('Vortox: neither player shown is the Demon', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'sage'], ['C', 'witch'], ['D', 'oracle'], ['E', 'savant']]), 2);
    g = resolve(g, stepFor(g, 'vortox'), { targets: ids(g, 'B') });
    const r = info(g, stepFor(g, 'sage'))!;
    expect(r.cards![0].players).toHaveLength(2);
    expect(r.cards![0].players).not.toContain(seat(g, 'A').id);
  });

  it('a Pit-Hag “arbitrary” death does not wake the Sage', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'sage'], ['C', 'pithag'], ['D', 'oracle'], ['E', 'savant']]), 2);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'B').id, cause: 'night', by: 'pithag', deferred: true }]);
    expect(stepFor(g, 'sage').wakes).not.toBe(true);
  });
});

describe('Juggler', () => {
  it('guesses on day 1, learns the count on night 2 only', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'juggler'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    const d = day(g, 'juggler', 'B', 'juggler:guess', { targets: ids(g, 'A', 'C', 'D'), characters: ['vortox', 'cerenovus', 'oracle'] });
    expect(d.available).toBe(true);
    expect(texts(d.hints)).toMatch(/^2 correct/);
    g = d.apply();
    expect(labels(g, 'B').filter((l) => l === 'Correct')).toHaveLength(2);
    expect(day(g, 'juggler', 'B', 'juggler:guess').available).toBe('Already juggled');

    g = toNight(g, 2);
    const st = stepFor(g, 'juggler');
    expect(st.wakes).toBe(true);
    expect(info(g, st)?.cards?.[0].number).toBe(2);
    g = resolve(g, st);
    expect(labels(g, 'B')).not.toContain('Correct');
    g = toNight(g, 3);
    expect(stepFor(g, 'juggler').wakes).not.toBe(true);
  });

  it('cannot juggle after the first day', () => {
    const g = toDay(game('sv', [['A', 'vortox'], ['B', 'juggler'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 2);
    expect(day(g, 'juggler', 'B', 'juggler:guess').available).not.toBe(true);
  });
});

describe('Mathematician', () => {
  it('counts Abnormal reminders plus impaired players who acted tonight, then clears them', () => {
    let g = toNight(
      game('sv', [
        ['A', 'vortox'], ['B', 'mathematician'], ['C', 'witch'], ['D', 'oracle', { reminders: [['mathematician', 'Abnormal']] }],
        ['E', 'dreamer', { reminders: [['nodashii', 'Poisoned']] }], ['F', 'seamstress'],
      ]),
      2,
    );
    expect(info(g, stepFor(g, 'mathematician'))?.cards?.[0].number).toBe(1);
    g = resolve(g, stepFor(g, 'dreamer'), { targets: ids(g, 'A') });
    g = resolve(g, stepFor(g, 'seamstress'), { targets: ids(g, 'A', 'C') }); // sober, spent: not abnormal
    const st = stepFor(g, 'mathematician');
    const r = info(g, st)!;
    expect(r.cards?.[0].number).toBe(2);
    g = resolve(g, st);
    expect(labels(g, 'D')).toEqual([]);
  });
});

describe('Vortox', () => {
  const base = () => game('sv', [['A', 'vortox'], ['B', 'oracle'], ['C', 'witch'], ['D', 'savant'], ['E', 'sage']]);

  it('evil wins at dusk if nobody was executed', () => {
    let g = toDay(base(), 1);
    expect(texts(standingHints(g))).toMatch(/if nobody is executed today, evil wins/);
    const n2 = startNight(g);
    const h = duskHints(n2).find((x) => x.level === 'win');
    expect(h?.effects?.[0]).toMatchObject({ type: 'win', winner: 'evil' });

    g = execute(g, seat(g, 'C').id);
    expect(duskHints(startNight(g)).some((x) => x.level === 'win')).toBe(false);
  });

  it('a poisoned Vortox: no forced false info, no no-execution loss', () => {
    const g = toDay(game('sv', [['A', 'vortox', { reminders: [['snakecharmer', 'Poisoned']] }], ['B', 'oracle'], ['C', 'witch'], ['D', 'savant'], ['E', 'sage']]), 1);
    expect(duskHints(startNight(g)).some((x) => x.level === 'win')).toBe(false);
    const n2 = toNight(g, 2);
    expect(texts(info(n2, stepFor(n2, 'oracle'))!.caveats!)).not.toMatch(/MUST be false/);
  });

  it('kills its target; a madness execution counts as an execution', () => {
    let g = toNight(base(), 2);
    g = resolve(g, stepFor(g, 'vortox'), { targets: ids(g, 'B') });
    g = dawn(g);
    expect(seat(g, 'B').dead).toBe(true);
    let m = toDay(game('sv', [['A', 'vortox'], ['B', 'mutant'], ['C', 'witch'], ['D', 'savant'], ['E', 'sage']]), 1);
    m = day(m, 'mutant', 'B', 'mutant:execute').apply();
    expect(seat(m, 'B').dead).toBe(true);
    expect(m.executions).toMatchObject([{ day: 1, seatId: seat(m, 'B').id, died: true }]);
    expect(m.deaths.at(-1)).toMatchObject({ cause: 'execution', by: 'mutant' });
    expect(duskHints(startNight(m)).some((x) => x.level === 'win')).toBe(false);
  });
});

describe('Fang Gu', () => {
  const base = () => game('sv', [['A', 'fanggu'], ['B', 'klutz'], ['C', 'witch'], ['D', 'oracle'], ['E', 'mutant'], ['F', 'sage']]);

  it('jumps into the first Outsider it kills', () => {
    let g = toNight(base(), 2);
    const st = stepFor(g, 'fanggu');
    expect(texts(hints(g, st, { targets: ids(g, 'B') }))).toMatch(/Jump!/);
    g = resolve(g, st, { targets: ids(g, 'B') });
    // The new Fang Gu doesn't attack again tonight.
    expect(stepFor(g, 'fanggu', 'B').wakes).toMatch(/Became the Fang Gu tonight/);
    g = dawn(g);
    expect(seat(g, 'B').character).toBe('fanggu');
    expect(seat(g, 'B').alignment).toBe('evil');
    expect(seat(g, 'B').dead).toBe(false);
    expect(seat(g, 'A').dead).toBe(true);
    // Only once per game: the next Outsider simply dies.
    g = toNight(g, 3);
    g = resolve(g, stepFor(g, 'fanggu', 'B'), { targets: ids(g, 'E') });
    g = dawn(g);
    expect(seat(g, 'E').dead).toBe(true);
    expect(seat(g, 'E').character).toBe('mutant');
  });

  it('kills non-Outsiders normally; poisoned Fang Gu kills nobody', () => {
    let g = toNight(base(), 2);
    g = dawn(resolve(g, stepFor(g, 'fanggu'), { targets: ids(g, 'D') }));
    expect(seat(g, 'D').dead).toBe(true);
    let p = toNight(game('sv', [['A', 'fanggu', { reminders: [['snakecharmer', 'Poisoned']] }], ['B', 'klutz'], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 2);
    expect(effects(p, stepFor(p, 'fanggu'), { targets: ids(p, 'B') })).toEqual([]);
    p = resolve(p, stepFor(p, 'fanggu'), { targets: ids(p, 'B') });
    expect(seat(p, 'B').character).toBe('klutz');
  });

  it('[+1 Outsider]', () => {
    const { dist } = adjustedDistribution(game('sv', []).script, 7, ['fanggu']);
    expect(dist.outsider).toBe(1);
  });
});

describe('No Dashii', () => {
  it('poisons the nearest Townsfolk each way, skipping others', () => {
    let g = game('sv', [['A', 'nodashii'], ['B', 'mutant'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch'], ['F', 'klutz', { dead: true }]]);
    const task = rulesFor('nodashii')!.setup![0];
    const ctx = ctxFor(g, 'nodashii', 'A');
    expect(task.done!(ctx)).toBe(false);
    g = applyEffects(g, task.resolve(ctx, { targets: [], characters: [] }));
    expect(labels(g, 'C')).toEqual(['Poisoned']);
    expect(labels(g, 'D')).toEqual(['Poisoned']);
    expect(task.done!(ctxFor(g, 'nodashii', 'A'))).toBe(true);
    // Townsfolk info of a poisoned neighbour carries the caveat.
    g = toNight(g, 2);
    expect(info(g, stepFor(g, 'oracle'))?.caveats?.length).toBeGreaterThan(0);
  });

  it('flags moved neighbours and death', () => {
    let g = game('sv', [['A', 'nodashii'], ['B', 'oracle', { reminders: [['nodashii', 'Poisoned']] }], ['C', 'sage'], ['D', 'savant', { reminders: [['nodashii', 'Poisoned']] }]]);
    g = toDay(g, 1);
    expect(standingHints(g).some((h) => /move the Poisoned/.test(h.text))).toBe(false);
    g = applyEffects(g, [{ type: 'setCharacter', seatId: seat(g, 'B').id, character: 'mutant', keepAlignment: true }]);
    const h = standingHints(g).find((x) => /move the Poisoned/.test(x.text))!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'C')).toEqual(['Poisoned']);
    g = killNow(g, 'A', 'execution');
    expect(texts(standingHints(g))).toMatch(/No Dashii is dead/);
  });
});

describe('Vigormortis', () => {
  it('killed Minion keeps ability and poisons a Townsfolk neighbour', () => {
    let g = toNight(game('sv', [['A', 'vigormortis'], ['B', 'oracle'], ['C', 'mutant'], ['D', 'witch'], ['E', 'klutz'], ['F', 'savant'], ['G', 'sage']]), 2);
    const st = stepFor(g, 'vigormortis');
    g = resolve(g, st, { targets: ids(g, 'D') });
    expect(labels(g, 'D')).toContain('Has Ability');
    // Nearest Townsfolk of D: B (2 steps, skipping the Mutant) vs F (2 steps, skipping the Klutz) — one of them.
    const poisoned = ['B', 'F'].filter((n) => labels(g, n).includes('Poisoned'));
    expect(poisoned).toHaveLength(1);
    g = dawn(g);
    expect(seat(g, 'D').dead).toBe(true);
    // Vigormortis dies → cleanup offered.
    g = killNow(g, 'A', 'execution');
    const h = standingHints(g).find((x) => /Vigormortis is dead/.test(x.text))!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'D')).toEqual([]);
  });

  it('[-1 Outsider]', () => {
    const { dist } = adjustedDistribution(game('sv', []).script, 9, ['vigormortis']);
    expect(dist.outsider).toBe(1);
  });
});

describe('Witch', () => {
  it('cursed player dies when they nominate; not for exiles', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'witch'], ['C', 'oracle'], ['D', 'sage'], ['E', 'savant']]), 1);
    g = resolve(g, stepFor(g, 'witch'), { targets: ids(g, 'C') });
    g = dawn(g);
    expect(labels(g, 'C')).toEqual(['Cursed']);
    let n = nominate(g, seat(g, 'C').id, seat(g, 'D').id);
    const h = nominationHints(n, seat(g, 'C').id, seat(g, 'D').id).find((x) => x.source === 'witch')!;
    expect(h.effects?.[0]).toMatchObject({ type: 'kill', seatId: seat(g, 'C').id });
    n = nominate(g, seat(g, 'C').id, seat(g, 'D').id, true);
    expect(nominationHints(n, seat(g, 'C').id, seat(g, 'D').id).some((x) => x.source === 'witch' && x.effects)).toBe(false);
    // Curse lifts at dusk.
    expect(labels(startNight(g), 'C')).toEqual([]);
  });

  it('loses the ability at 3 alive', () => {
    const g = toNight(game('sv', [['A', 'vortox'], ['B', 'witch'], ['C', 'oracle'], ['D', 'sage', { dead: true }], ['E', 'savant', { dead: true }]]), 2);
    expect(stepFor(g, 'witch').wakes).toMatch(/3 players/);
  });
});

describe('Cerenovus', () => {
  it('places Mad; madness execution only on Mad players', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'cerenovus'], ['C', 'oracle'], ['D', 'sage'], ['E', 'savant']]), 1);
    g = resolve(g, stepFor(g, 'cerenovus'), { targets: ids(g, 'C'), characters: ['sage'] });
    g = dawn(g);
    expect(labels(g, 'C')).toEqual(['Mad']);
    expect(texts(dawnHints(g))).toMatch(/Watch C: mad they are the Sage/);
    const ctx = ctxFor(g, 'cerenovus', 'B');
    const f = rulesFor('cerenovus')!.day![0].choose!.playerFilter!;
    expect(f(ctx, seat(g, 'D'), [])).toBe('Not mad');
    g = day(g, 'cerenovus', 'B', 'cerenovus:execute', { targets: ids(g, 'C') }).apply();
    expect(seat(g, 'C').dead).toBe(true);
    expect(day(g, 'cerenovus', 'B', 'cerenovus:execute').available).not.toBe(true);
  });

  it('a poisoned Cerenovus makes nobody mad', () => {
    const g = toNight(game('sv', [['A', 'vortox'], ['B', 'cerenovus', { reminders: [['snakecharmer', 'Poisoned']] }], ['C', 'oracle'], ['D', 'sage'], ['E', 'savant']]), 1);
    expect(effects(g, stepFor(g, 'cerenovus'), { targets: ids(g, 'C'), characters: ['sage'] })).toEqual([]);
  });
});

describe('Evil Twin', () => {
  const base = () => game('sv', [['A', 'vortox'], ['B', 'eviltwin'], ['C', 'oracle'], ['D', 'sage'], ['E', 'savant'], ['F', 'witch']]);

  it('setup: good twin must be of the opposite alignment', () => {
    let g = base();
    const task = rulesFor('eviltwin')!.setup![0];
    const ctx = ctxFor(g, 'eviltwin', 'B');
    expect(task.choose.playerFilter!(ctx, seat(g, 'F'), [])).toBe('Same alignment');
    expect(task.choose.playerFilter!(ctx, seat(g, 'C'), [])).toBeNull();
    g = applyEffects(g, task.resolve(ctx, { targets: ids(g, 'C'), characters: [] }));
    expect(labels(g, 'C')).toEqual(['Twin']);
    g = toNight(g, 1);
    const r = info(g, stepFor(g, 'eviltwin'))!;
    expect(r.cards![0]).toMatchObject({ kind: 'thisPlayerIs', characters: ['oracle'] });
  });

  it('good twin executed → evil wins (only while the Evil Twin lives)', () => {
    let g = toDay(base(), 1);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'C').id, source: 'eviltwin', label: 'Twin' }]);
    expect(executionHints(g, seat(g, 'C').id).some((h) => h.level === 'win')).toBe(true);
    const dead = killNow(g, 'B');
    expect(executionHints(dead, seat(g, 'C').id).some((h) => h.level === 'win' && h.source === 'eviltwin')).toBe(false);
  });

  it('good cannot win while both twins live', () => {
    let g = toDay(base(), 1);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'C').id, source: 'eviltwin', label: 'Twin' }]);
    g = killNow(g, 'A', 'execution');
    expect(texts(standingHints(g))).toMatch(/good can’t win yet/);
  });
});

describe('Pit-Hag', () => {
  const base = () => toNight(game('sv', [['A', 'vortox'], ['B', 'pithag'], ['C', 'oracle'], ['D', 'sage'], ['E', 'savant']]), 2);

  it('changes a character, alignment unchanged', () => {
    let g = base();
    g = resolve(g, stepFor(g, 'pithag'), { targets: ids(g, 'C'), characters: ['juggler'] });
    expect(seat(g, 'C').character).toBe('juggler');
    expect(seat(g, 'C').alignment).toBe('good');
    // The new Juggler's first day is the coming day.
    g = dawn(g);
    expect(day(g, 'juggler', 'C', 'juggler:guess').available).toBe(true);
  });

  it('in-play character: nothing happens', () => {
    const g = base();
    const st = stepFor(g, 'pithag');
    expect(effects(g, st, { targets: ids(g, 'C'), characters: ['sage'] })).toEqual([]);
    expect(texts(hints(g, st, { targets: ids(g, 'C'), characters: ['sage'] }))).toMatch(/already in play/);
  });

  it('a new Demon: deaths are arbitrary; good player stays good', () => {
    let g = base();
    const st = stepFor(g, 'pithag');
    expect(texts(hints(g, st, { targets: ids(g, 'C'), characters: ['fanggu'] }))).toMatch(/arbitrary/);
    g = resolve(g, st, { targets: ids(g, 'C'), characters: ['fanggu'] });
    expect(seat(g, 'C').character).toBe('fanggu');
    expect(seat(g, 'C').alignment).toBe('good');
  });
});

describe('Barber', () => {
  it('on death the Demon may swap two players’ characters that night', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'barber'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    g = execute(g, seat(g, 'B').id);
    const h = deathHints(g, seat(g, 'B').id, 'execution').find((x) => x.source === 'barber')!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'B')).toEqual(['Haircuts Tonight']);
    g = toNight(g, 2);
    const st = stepFor(g, 'barber');
    expect(st.wakes).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'C', 'E') });
    expect(seat(g, 'C').character).toBe('witch');
    expect(seat(g, 'C').alignment).toBe('good');
    expect(seat(g, 'E').character).toBe('oracle');
    expect(labels(g, 'B')).toEqual([]);
    g = toNight(g, 3);
    expect(stepFor(g, 'barber').wakes).not.toBe(true);
  });

  it('cannot pick another Demon', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'barber'], ['C', 'fanggu'], ['D', 'sage'], ['E', 'witch']]), 2);
    g = resolve(g, stepFor(g, 'vortox'), { targets: ids(g, 'B') });
    const st = stepFor(g, 'barber');
    expect(illegal(g, st, 'C')).toBe('Another Demon');
    expect(illegal(g, st, 'A')).toBeNull();
  });
});

describe('Sweetheart', () => {
  it('when killed, a player becomes drunk from now on', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'sweetheart'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 2);
    expect(stepFor(g, 'sweetheart').wakes).not.toBe(true);
    g = resolve(g, stepFor(g, 'vortox'), { targets: ids(g, 'B') });
    expect(stepFor(g, 'sweetheart').wakes).toBe(true);
    g = resolve(g, stepFor(g, 'sweetheart'), { targets: ids(g, 'C') });
    expect(labels(g, 'C')).toEqual(['Drunk']);
    g = toNight(dawn(g), 3);
    expect(labels(g, 'C')).toEqual(['Drunk']);
    expect(stepFor(g, 'sweetheart').wakes).not.toBe(true);
  });

  it('executed by day: choose immediately via the day action', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'sweetheart'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    expect(day(g, 'sweetheart', 'B', 'sweetheart:drunk').available).not.toBe(true);
    g = execute(g, seat(g, 'B').id);
    expect(texts(deathHints(g, seat(g, 'B').id, 'execution'))).toMatch(/drunk from now on/);
    g = day(g, 'sweetheart', 'B', 'sweetheart:drunk', { targets: ids(g, 'D') }).apply();
    expect(labels(g, 'D')).toEqual(['Drunk']);
    expect(day(g, 'sweetheart', 'B', 'sweetheart:drunk').available).toBe('Already chosen');
  });
});

describe('Klutz, Mutant, Artist, Savant', () => {
  it('Klutz choosing an evil player loses the game for good', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'klutz'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    g = execute(g, seat(g, 'B').id);
    expect(texts(deathHints(g, seat(g, 'B').id, 'execution'))).toMatch(/Klutz/);
    const evil = day(g, 'klutz', 'B', 'klutz:choose', { targets: ids(g, 'E') });
    expect(evil.hints.find((h) => h.level === 'win')?.effects?.[0]).toMatchObject({ winner: 'evil' });
    const good = day(g, 'klutz', 'B', 'klutz:choose', { targets: ids(g, 'C') });
    expect(good.hints.some((h) => h.level === 'win')).toBe(false);
  });

  it('Mutant execution ends the day; unavailable after an execution', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'mutant'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    expect(day(g, 'mutant', 'B', 'mutant:execute').available).toBe(true);
    g = execute(g, seat(g, 'C').id);
    expect(day(g, 'mutant', 'B', 'mutant:execute').available).not.toBe(true);
  });

  it('Artist: once per game; Vortox forces a false answer', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'artist'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    const d = day(g, 'artist', 'B', 'artist:question', { note: 'Is C the Oracle?' });
    expect(texts(d.hints)).toMatch(/must be false/);
    g = d.apply();
    expect(labels(g, 'B')).toEqual(['No Ability']);
    expect(day(g, 'artist', 'B', 'artist:question').available).toBe('Already used');
  });

  it('Savant: once each day', () => {
    let g = toDay(game('sv', [['A', 'nodashii'], ['B', 'savant'], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    g = day(g, 'savant', 'B', 'savant:visit').apply();
    expect(day(g, 'savant', 'B', 'savant:visit').available).not.toBe(true);
    g = toDay(g, 2);
    expect(day(g, 'savant', 'B', 'savant:visit').available).toBe(true);
  });
});

describe('outcome integration', () => {
  it('poisoned Snake Charmer outcome shows the warning', () => {
    const g = toNight(game('sv', [['A', 'nodashii'], ['B', 'snakecharmer', { reminders: [['witch', 'Poisoned']] }], ['C', 'witch'], ['D', 'oracle'], ['E', 'sage']]), 1);
    const o = outcome(g, stepFor(g, 'snakecharmer'), { targets: ids(g, 'A') });
    expect(o.effects).toEqual([]);
    expect(texts(o.hints)).toMatch(/drunk or poisoned/);
  });
});

describe('Vortox: the computed answer is the false one', () => {
  it('Clockmaker / Oracle numbers and Seamstress yes/no are flipped; Dreamer shows two wrong characters; a drunk Townsfolk is untouched', () => {
    let g = toNight(game('sv', [['A', 'vortox'], ['B', 'clockmaker'], ['C', 'dreamer'], ['D', 'seamstress'], ['E', 'witch'], ['F', 'oracle'], ['G', 'mutant']]), 1);
    const cm = outcome(g, stepFor(g, 'clockmaker'), {});
    expect(cm.info?.cards?.[0].number).not.toBe(3);
    expect(cm.info?.detail).toMatch(/True answer: 3/);
    const sm = outcome(g, stepFor(g, 'seamstress'), { targets: ids(g, 'B', 'F') });
    expect(sm.info?.cards?.[0].kind).toBe('no');
    const dr = outcome(g, stepFor(g, 'dreamer'), { targets: ids(g, 'F') });
    const chars = dr.info!.cards![0].characters!;
    expect(chars).toHaveLength(2);
    expect(chars).not.toContain('oracle');
    expect(chars.some((x) => ['minion', 'demon'].includes(OFFICIAL[x].team))).toBe(true);
    g = toNight(game('sv', [['A', 'vortox'], ['B', 'clockmaker', { reminders: [['philosopher', 'Drunk']] }], ['C', 'dreamer'], ['E', 'witch'], ['F', 'oracle']]), 1);
    expect(outcome(g, stepFor(g, 'clockmaker'), {}).info?.cards?.[0].number).toBe(2);
  });
});

describe('No Dashii poison follows the Demon', () => {
  it('Snake Charmer swap and Pit-Hag move the poison at once', () => {
    // Ring: A nd, B oracle, C sage, D snakecharmer, E savant, F witch
    let g = toNight(game('sv', [['A', 'nodashii'], ['B', 'oracle'], ['C', 'sage'], ['D', 'snakecharmer'], ['E', 'savant'], ['F', 'witch']]), 2);
    g = resolve(g, stepFor(g, 'snakecharmer'), { targets: ids(g, 'A') });
    // New No Dashii D: nearest Townsfolk C (anticlockwise) and E (clockwise).
    expect(labels(g, 'C')).toContain('Poisoned');
    expect(labels(g, 'E')).toContain('Poisoned');
    expect(labels(g, 'B')).not.toContain('Poisoned');
    let p = toNight(game('sv', [['A', 'vortox'], ['B', 'oracle'], ['C', 'pithag'], ['D', 'sage'], ['E', 'savant'], ['F', 'mutant']]), 2);
    p = resolve(p, stepFor(p, 'pithag'), { targets: ids(p, 'D'), characters: ['nodashii'] });
    expect(labels(p, 'E')).toEqual(['Poisoned']);
    expect(labels(p, 'B')).toEqual(['Poisoned']);
  });
});

describe('audit: dead holders, evil Klutz, answer tokens', () => {
  it('a dead Savant, Artist or Juggler has no day ability', () => {
    const g = toDay(
      game('sv', [['A', 'vortox'], ['B', 'savant', { dead: true }], ['C', 'artist', { dead: true }], ['D', 'juggler', { dead: true }], ['E', 'witch']]),
      1,
    );
    expect(day(g, 'savant', 'B', 'savant:visit').available).toBe('Dead');
    expect(day(g, 'artist', 'C', 'artist:question').available).toBe('Dead');
    expect(day(g, 'juggler', 'D', 'juggler:guess').available).toBe('Dead');
  });

  it('an evil Klutz choosing an evil player loses the game for evil', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'klutz', { alignment: 'evil' }], ['C', 'oracle'], ['D', 'sage'], ['E', 'witch']]), 1);
    g = execute(g, seat(g, 'B').id);
    const r = day(g, 'klutz', 'B', 'klutz:choose', { targets: ids(g, 'E') });
    expect(r.hints.find((h) => h.level === 'win')?.effects?.[0]).toMatchObject({ winner: 'good' });
  });

  it('Flowergirl and Town Crier leave their answer token, replaced each night', () => {
    let g = toDay(game('sv', [['A', 'vortox'], ['B', 'flowergirl'], ['C', 'towncrier'], ['D', 'witch'], ['E', 'oracle'], ['F', 'sage']]), 1);
    g = nominate(g, seat(g, 'D').id, seat(g, 'E').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'A'));
    let n2 = toNight(g, 2);
    n2 = resolve(n2, stepFor(n2, 'flowergirl'));
    n2 = resolve(n2, stepFor(n2, 'towncrier'));
    expect(labels(n2, 'B')).toEqual(['Demon Voted']);
    expect(labels(n2, 'C')).toEqual(['Minion Nominated']);
  });
});

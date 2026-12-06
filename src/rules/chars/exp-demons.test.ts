import { describe, expect, it } from 'vitest';
import { dawn, effects, game, hints, ids, illegal, info, outcome, resolve, seat, stepFor, steps, toDay, toNight } from '../../test/util';
import { closeVote, execute, nominate, update } from '../../engine/game';
import { executionHints, nominationHints, standingHints, deathHints, voteClosedHints } from '../../engine/hints';
import { applyEffects } from '../../test/util';
import { demonNoKillKey, maxPlayers } from '../common';
import { adjustedDistribution, checkBag } from '../../engine/setup';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import type { Game } from '../../engine/types';
import type { Hint } from '../types';

const ALL = 'all';
const texts = (h: Hint[]) => h.map((x) => x.text).join('\n');
const dist = (g: Game, bag: string[], players: number) => adjustedDistribution(g.script, players, bag).dist;

describe('Al-Hadikhia', () => {
  it('marks 1-2-3, offers live/die/all-die effects, dead targets may come back', () => {
    let g = toNight(game(ALL, [['A', 'alhadikhia'], ['B', 'empath'], ['C', 'chef', { dead: true }], ['D', 'monk'], ['E', 'poisoner']]), 2);
    const st = stepFor(g, 'alhadikhia');
    const c = { targets: ids(g, 'B', 'C', 'D') };
    const h = hints(g, st, c);
    expect(h.find((x) => x.action === 'C lives')?.effects).toEqual([{ type: 'revive', seatId: seat(g, 'C').id }]);
    expect(h.find((x) => x.action === 'B dies')).toBeTruthy();
    expect(h.find((x) => x.action === 'All three die')?.effects).toHaveLength(3);
    g = resolve(g, st, c);
    expect(seat(g, 'B').reminders.map((r) => r.label)).toEqual(['1']);
    expect(seat(g, 'D').reminders.map((r) => r.label)).toEqual(['3']);
    // reminders clear at the next dusk
    g = toNight(dawn(g), 3);
    expect(seat(g, 'B').reminders).toEqual([]);
  });

  it('a poisoned Al-Hadikhia: nothing happens', () => {
    const g = toNight(game(ALL, [['A', 'alhadikhia', { reminders: [['nodashii', 'Poisoned']] }], ['B', 'empath'], ['C', 'chef'], ['D', 'monk'], ['E', 'poisoner']]), 2);
    const h = hints(g, stepFor(g, 'alhadikhia'), { targets: ids(g, 'B', 'C', 'D') });
    expect(h.some((x) => x.effects?.length)).toBe(false);
    expect(texts(h)).toMatch(/drunk or poisoned/);
  });
});

describe('Kazali', () => {
  it('bag has no Minions', () => {
    const g = game(ALL, [['A', 'kazali']]);
    expect(dist(g, ['kazali'], 10)).toEqual({ townsfolk: 9, outsider: 0, minion: 0, demon: 1 });
  });

  it('creates the normal number of different Minions on night 1', () => {
    const specs = Array.from({ length: 10 }, (_, i) => [`P${i}`, i === 0 ? 'kazali' : 'chef'] as [string, string]);
    let g = toNight(game(ALL, specs), 1);
    const st = stepFor(g, 'kazali');
    expect(illegal(g, st, 'P0')).toBe('Not themself');
    expect(maxPlayers(makeCtx(g, 'kazali', seat(g, 'P0')), st.action!.choose)).toBe(2);
    expect(illegal(g, st, 'P3', ['P1'])).toBeNull();
    const c = { targets: ids(g, 'P1', 'P2'), characters: ['poisoner', 'spy'] };
    expect(info(g, st, c)?.cards).toHaveLength(2);
    g = resolve(g, st, c);
    expect(seat(g, 'P1').character).toBe('poisoner');
    expect(seat(g, 'P1').alignment).toBe('evil');
    expect(seat(g, 'P2').character).toBe('spy');
    expect(texts(hints(g, st, { targets: ids(g, 'P1'), characters: ['poisoner'] }))).toMatch(/must create 2 Minions/);
  });

  it('kills each other night via proposeDeath', () => {
    const g = toNight(game(ALL, [['A', 'kazali'], ['B', 'empath'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'monk']]), 2);
    expect(effects(g, stepFor(g, 'kazali'), { targets: ids(g, 'B') })).toEqual([{ type: 'kill', seatId: seat(g, 'B').id, cause: 'demon', by: 'kazali', deferred: true }]);
  });
});

describe('Legion', () => {
  it('most players are Legion', () => {
    const g = game(ALL, [['A', 'legion']]);
    expect(dist(g, ['legion'], 12)).toEqual({ townsfolk: 5, outsider: 0, minion: 0, demon: 7 });
  });

  it('one Legion step per night, a kill is optional', () => {
    const g = toNight(game(ALL, [['A', 'legion'], ['B', 'legion'], ['C', 'legion'], ['D', 'chef'], ['E', 'empath']]), 2);
    const ls = steps(g).filter((s) => s.characterId === 'legion');
    expect(ls.filter((s) => s.wakes === true)).toHaveLength(1);
    expect(ls.find((s) => s.wakes !== true)?.wakes).toMatch(/Handled at A/);
    expect(effects(g, ls[0], {})).toEqual([]);
    expect(effects(g, ls[0], { targets: ids(g, 'D') })).toHaveLength(1);
  });

  it('only evil voted → tally is 0', () => {
    let g = toDay(game(ALL, [['A', 'legion'], ['B', 'legion'], ['C', 'legion'], ['D', 'chef'], ['E', 'empath']]), 1);
    g = nominate(g, seat(g, 'A').id, seat(g, 'D').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'A', 'B', 'C'));
    const h = voteClosedHints(g, g.nominations[0].id);
    expect(h).toHaveLength(1); // once, not per Legion seat
    expect(h[0].text).toMatch(/Only evil players voted for D: declare the tally is 0/);
    g = applyEffects(g, h[0].effects!);
    expect(g.nominations[0].voteCount).toBe(0);
    g = nominate(g, seat(g, 'B').id, seat(g, 'E').id);
    g = closeVote(g, g.nominations[1].id, ids(g, 'A', 'D'));
    expect(voteClosedHints(g, g.nominations[1].id)).toEqual([]);
  });
});

describe('Leviathan', () => {
  const base = () => game(ALL, [['A', 'leviathan'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk'], ['F', 'mayor']]);

  it('announces and counts days', () => {
    let g = toNight(base(), 1);
    expect(info(g, stepFor(g, 'leviathan'))?.headline).toMatch(/Leviathan is in play/);
    g = resolve(g, stepFor(g, 'leviathan'));
    expect(seat(g, 'A').reminders.map((r) => r.label)).toEqual(['Day 1']);
    g = toNight(g, 3);
    g = resolve(g, stepFor(g, 'leviathan'));
    expect(seat(g, 'A').reminders.map((r) => r.label)).toEqual(['Day 3']);
  });

  it('second good execution → evil wins (even if they survived)', () => {
    let g = toDay(base(), 1);
    g = execute(g, seat(g, 'B').id);
    const first = executionHints(g, seat(g, 'B').id);
    expect(first.find((h) => h.level === 'win')).toBeUndefined();
    expect(first.find((h) => h.action === 'Mark Good Player Executed')).toBeTruthy();
    g = toDay(g, 2);
    g = execute(g, seat(g, 'C').id, { dies: false });
    expect(executionHints(g, seat(g, 'C').id).find((h) => h.level === 'win')?.effects?.[0]).toMatchObject({ type: 'win', winner: 'evil' });
    expect(standingHints(g).some((h) => /More than 1 good player/.test(h.text))).toBe(true);
  });

  it('evil wins after day 5; Mayor jinx', () => {
    let g = toNight(base(), 6);
    expect(texts(standingHints(g))).toMatch(/Mayor\) were alive on day 5 with no execution: good wins/);
    g = update(g, (d) => {
      d.seats[5].dead = true;
    });
    expect(texts(standingHints(g))).toMatch(/Day 5 has ended with the Leviathan alive: evil wins/);
  });

  it('jinx: Leviathan nominating the Monk-protected player', () => {
    let g = toDay(game(ALL, [['A', 'leviathan'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk'], ['F', 'soldier']]), 1);
    g = update(g, (d) => {
      d.memory['choice:monk'] = { targets: [d.seats[1].id], characters: [] };
    });
    expect(nominationHints(g, seat(g, 'A').id, seat(g, 'B').id).some((h) => h.level === 'win')).toBe(true);
    expect(nominationHints(g, seat(g, 'A').id, seat(g, 'F').id).some((h) => h.level === 'win')).toBe(true);
    expect(nominationHints(g, seat(g, 'C').id, seat(g, 'B').id).some((h) => h.level === 'win')).toBe(false);
    expect(nominationHints(g, seat(g, 'A').id, seat(g, 'C').id).some((h) => h.level === 'win')).toBe(false);
  });
});

describe("Lil' Monsta (seatless token)", () => {
  const base = () =>
    update(game(ALL, [['A', 'poisoner'], ['B', 'scarletwoman'], ['C', 'empath'], ['D', 'chef'], ['E', 'monk'], ['F', 'mayor'], ['G', 'saint']]), (d) => {
      d.fabled.push('lilmonsta');
    });

  it('[+1 Minion], no Demon seat', () => {
    expect(dist(base(), ['lilmonsta'], 7)).toEqual({ townsfolk: 5, outsider: 0, minion: 2, demon: 0 });
  });

  it('takes no seat in the bag: 7 players = Lil\' Monsta + 2 Minions + 5 Townsfolk', () => {
    const chk = checkBag(base().script, 7, ['lilmonsta', 'poisoner', 'scarletwoman', 'empath', 'chef', 'monk', 'mayor', 'soldier']);
    expect(chk.problems).toEqual([]);
  });

  it('babysitter gets Is The Demon, moves each night; kill blocked when babysitter is poisoned', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'lilmonsta'), { targets: ids(g, 'A') });
    expect(seat(g, 'A').reminders.map((r) => r.label)).toEqual(['Is The Demon']);
    g = toNight(g, 2);
    const st = stepFor(g, 'lilmonsta');
    const o = outcome(g, st, { targets: ids(g, 'C', 'D') });
    expect(o.effects).toContainEqual({ type: 'kill', seatId: seat(g, 'D').id, cause: 'demon', by: 'lilmonsta', deferred: true });
    expect(texts(o.hints)).toMatch(/C is good/);
    g = resolve(g, st, { targets: ids(g, 'C', 'D') });
    expect(seat(g, 'A').reminders).toEqual([]);
    expect(seat(g, 'C').reminders.map((r) => r.label)).toEqual(['Is The Demon']);
    const poisoned = update(g, (d) => d.seats[2].reminders.push({ id: 'x', source: 'poisoner', label: 'Poisoned' }));
    expect(effects(poisoned, st, { targets: ids(g, 'C', 'E') }).some((e) => e.type === 'kill')).toBe(false);
  });

  it('babysitter dies → good wins; with 5+ alive the Scarlet Woman takes over', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'lilmonsta'), { targets: ids(g, 'A') });
    g = dawn(g);
    expect(deathHints(g, seat(g, 'A').id, 'execution')[0].action).toBe('B babysits');
    g = update(g, (d) => {
      d.seats[1].dead = true; // Scarlet Woman gone
      d.seats[0].dead = true;
    });
    expect(standingHints(g).some((h) => h.level === 'win' && /good wins/.test(h.text))).toBe(true);
  });

  it('evil info notes', () => {
    const g = toNight(base(), 1);
    const r = rulesFor('lilmonsta')!;
    expect(texts(r.evilInfo!(makeCtx(g, 'lilmonsta', null), 'demonInfo'))).toMatch(/skip Demon info/);
  });

  it('Demon info is skipped on the night sheet', () => {
    const g = toNight(base(), 1);
    expect(steps(g).find((x) => x.id === 'DEMON_INFO')!.wakes).toMatch(/Lil' Monsta/);
    expect(steps(g).find((x) => x.id === 'MINION_INFO')!.wakes).toMatch(/Lil' Monsta/);
  });

  it('respects the shared Demon no-kill (Princess / Lycanthrope)', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'lilmonsta'), { targets: ids(g, 'A') });
    g = toNight(g, 2);
    g = applyEffects(g, [{ type: 'memory', key: demonNoKillKey(2), value: 'princess' }]);
    const o = outcome(g, stepFor(g, 'lilmonsta'), { targets: ids(g, 'C', 'D') });
    expect(o.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(texts(o.hints)).toMatch(/Princess/);
  });
});

describe('Lleech', () => {
  const base = () => game(ALL, [['A', 'lleech'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk']]);

  it('host is poisoned; the Lleech cannot die while the host lives', () => {
    let g = toNight(base(), 1);
    expect(illegal(g, stepFor(g, 'lleech'), 'A')).toBe('Not themself');
    g = resolve(g, stepFor(g, 'lleech'), { targets: ids(g, 'B') });
    expect(seat(g, 'B').reminders.map((r) => r.label).sort()).toEqual(['Host', 'Poisoned']);
    expect(info(g, stepFor(g, 'empath'))?.caveats?.some((c) => /poisoned/i.test(c.text))).toBe(true);
    g = toNight(g, 2);
    const o = outcome(g, stepFor(g, 'lleech'), { targets: ids(g, 'A') });
    expect(o.effects).toEqual([]);
    expect(texts(o.hints)).toMatch(/cannot die while its host B lives/);
  });

  it('killing the host kills the Lleech; host death prompts the Lleech death', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'lleech'), { targets: ids(g, 'B') });
    g = toNight(g, 2);
    const h = hints(g, stepFor(g, 'lleech'), { targets: ids(g, 'B') });
    expect(h.find((x) => x.action === 'A dies too')).toBeTruthy();
    g = dawn(resolve(g, stepFor(g, 'lleech'), { targets: ids(g, 'B') }));
    expect(deathHints(g, seat(g, 'B').id, 'demon').find((x) => x.action === 'A dies')?.effects?.[0]).toMatchObject({ type: 'kill', seatId: seat(g, 'A').id });
  });

  it('a poisoned Lleech dies normally', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'lleech'), { targets: ids(g, 'B') });
    g = toDay(g, 1);
    g = update(g, (d) => d.seats[0].reminders.push({ id: 'p', source: 'poisoner', label: 'Poisoned' }));
    expect(executionHints(g, seat(g, 'A').id).some((h) => /survives/.test(h.text))).toBe(false);
  });
});

describe('Lord of Typhon', () => {
  it('+1 Minion', () => {
    const g = game(ALL, [['A', 'lordoftyphon']]);
    expect(dist(g, ['lordoftyphon'], 7)).toEqual({ townsfolk: 4, outsider: 0, minion: 2, demon: 1 });
  });

  it('setup task seats the Minions on both sides, swapping the displaced good characters', () => {
    const g = game(ALL, [['A', 'chef'], ['B', 'empath'], ['C', 'lordoftyphon'], ['D', 'monk'], ['E', 'poisoner'], ['F', 'spy'], ['G', 'mayor']]);
    const task = rulesFor('lordoftyphon')!.setup![0];
    const ctx = makeCtx(g, 'lordoftyphon', null);
    expect(task.done!(ctx)).toBe(false);
    const fx = task.resolve(ctx, { targets: [], characters: ['poisoner', 'spy'] });
    const g2 = update(g, () => {});
    const applied = fx.reduce((acc, e) => (e.type === 'setCharacter' ? update(acc, (d) => { const s = d.seats.find((x) => x.id === e.seatId)!; s.character = e.character; }) : acc), g2);
    expect(applied.seats.map((s) => s.character)).toEqual(['chef', 'poisoner', 'lordoftyphon', 'spy', 'empath', 'monk', 'mayor']);
    expect(task.done!(makeCtx(applied, 'lordoftyphon', null))).toBe(true);
  });

  it('first night wakes the neighbouring Minions', () => {
    const g = toNight(game(ALL, [['A', 'chef'], ['B', 'poisoner'], ['C', 'lordoftyphon'], ['D', 'spy'], ['E', 'empath'], ['F', 'monk'], ['G', 'mayor']]), 1);
    const i = info(g, stepFor(g, 'lordoftyphon'));
    expect(i?.headline).toMatch(/Wake B & D/);
    expect(i?.caveats).toEqual([]);
  });
});

describe('Ojo', () => {
  const base = () => toNight(game(ALL, [['A', 'ojo'], ['B', 'empath'], ['C', 'chef', { dead: true }], ['D', 'poisoner'], ['E', 'drunk', { perceived: 'monk' }]]), 2);

  it('kills the holder of the chosen character', () => {
    const g = base();
    expect(effects(g, stepFor(g, 'ojo'), { characters: ['empath'] })).toEqual([{ type: 'kill', seatId: seat(g, 'B').id, cause: 'demon', by: 'ojo', deferred: true }]);
  });

  it('dead holder: nobody dies; not in play (incl. Drunk-as-Monk): storyteller picks', () => {
    const g = base();
    expect(effects(g, stepFor(g, 'ojo'), { characters: ['chef'] })).toEqual([]);
    expect(texts(hints(g, stepFor(g, 'ojo'), { characters: ['monk'] }))).toMatch(/not in play: you choose/);
    expect(effects(g, stepFor(g, 'ojo'), { characters: ['monk'], targets: ids(g, 'B') })).toHaveLength(1);
  });
});

describe("Lil' Monsta jinxes", () => {
  it('an executed Vizier babysitter dies (hint); victim must be alive', () => {
    let g = toNight(update(game(ALL, [['A', 'vizier'], ['B', 'scarletwoman'], ['C', 'empath'], ['D', 'chef'], ['E', 'monk'], ['F', 'mayor'], ['G', 'saint', { dead: true }]]), (d) => { d.fabled.push('lilmonsta'); }), 1);
    g = resolve(g, stepFor(g, 'lilmonsta'), { targets: ids(g, 'A') });
    g = toNight(dawn(g), 2);
    expect(illegal(g, stepFor(g, 'lilmonsta'), 'G', ['A'])).toBe('Dead');
    expect(texts(executionHints(g, seat(g, 'A').id))).toMatch(/Vizier\) babysits Lil' Monsta and was executed/);
  });
});

describe('Legion (impaired)', () => {
  it('a poisoned Legion does not zero an all-evil vote', () => {
    let g = toDay(game(ALL, [['A', 'legion'], ['B', 'legion'], ['C', 'chef'], ['D', 'empath'], ['E', 'monk']]), 1);
    g = update(g, (d) => d.seats.slice(0, 2).forEach((s) => s.reminders.push({ id: 'p' + s.id, source: 'poisoner', label: 'Poisoned' })));
    g = nominate(g, seat(g, 'A').id, seat(g, 'C').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'A', 'B'));
    expect(voteClosedHints(g, g.nominations[0].id)).toEqual([]);
  });
});

describe('Riot', () => {
  it('Mayor jinx: offers the outcome of stopping the riot', () => {
    const g = toDay(game(ALL, [['A', 'riot'], ['B', 'riot'], ['C', 'mayor'], ['D', 'empath'], ['E', 'monk']]), 3);
    const h = standingHints(g).find((x) => x.source === 'mayor');
    expect(h?.effects?.[0]).toMatchObject({ type: 'win', winner: 'evil' });
  });

  it('Minions become Riot on night 3; on day 3 nominees die', () => {
    let g = toNight(game(ALL, [['A', 'riot'], ['B', 'poisoner'], ['C', 'chef'], ['D', 'empath'], ['E', 'monk']]), 2);
    g = resolve(g, stepFor(g, 'riot'));
    expect(seat(g, 'A').reminders.map((r) => r.label)).toEqual(['Day 2']);
    g = toNight(g, 3);
    expect(info(g, stepFor(g, 'riot'))?.headline).toMatch(/Wake B/);
    g = resolve(g, stepFor(g, 'riot'));
    expect(seat(g, 'B').character).toBe('riot');
    expect(seat(g, 'B').alignment).toBe('evil');
    // The new Riot doesn't get a Demon step of its own.
    expect(steps(g).find((x) => x.characterId === 'riot' && x.seatId === seat(g, 'B').id)?.wakes).toMatch(/handled at A/);
    g = toDay(g, 3);
    const h = nominationHints(g, seat(g, 'B').id, seat(g, 'C').id);
    expect(h.find((x) => x.action === 'C dies')?.effects).toEqual([{ type: 'kill', seatId: seat(g, 'C').id, cause: 'day', by: 'riot' }]);
  });

  it('no riot before day 3', () => {
    const g = toDay(game(ALL, [['A', 'riot'], ['B', 'poisoner'], ['C', 'chef'], ['D', 'empath'], ['E', 'monk']]), 2);
    expect(nominationHints(g, seat(g, 'B').id, seat(g, 'C').id).filter((h) => h.source === 'riot')).toEqual([]);
  });
});

describe('Yaggababble', () => {
  it('shows the phrase as it is typed on the first night', () => {
    const g = toNight(game(ALL, [['A', 'yaggababble'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk']]), 1);
    expect(info(g, stepFor(g, 'yaggababble'), { note: 'banana bread' })?.headline).toMatch(/banana bread/);
  });
  it('kills up to the number of times the phrase was said', () => {
    let g = toDay(game(ALL, [['A', 'yaggababble'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk']]), 1);
    const said = rulesFor('yaggababble')!.day!.find((d) => d.id === 'yaggababble:said')!;
    const ctx = () => makeCtx(g, 'yaggababble', seat(g, 'A'));
    g = update(g, () => {});
    for (let i = 0; i < 2; i++) {
      const fx = said.resolve(ctx(), { targets: [], characters: [] });
      g = update(g, (d) => {
        for (const e of fx) if (e.type === 'memory') d.memory[e.key] = e.value;
      });
    }
    g = toNight(g, 2);
    const st = stepFor(g, 'yaggababble');
    expect(st.wakes).toBe(true);
    expect(info(g, st)?.headline).toMatch(/said 2 times/);
    expect(maxPlayers(makeCtx(g, 'yaggababble', seat(g, 'A')), st.action!.choose)).toBe(2);
    expect(texts(hints(g, st, { targets: ids(g, 'B', 'C', 'D') }))).toMatch(/Only 2 deaths/);
    expect(effects(g, st, { targets: ids(g, 'B', 'C') })).toHaveLength(2);
    g = toNight(dawn(g), 3);
    expect(stepFor(g, 'yaggababble').wakes).toMatch(/not said/);
  });

  it('drunk at the moment of the kill → nobody dies', () => {
    let g = toDay(game(ALL, [['A', 'yaggababble', { reminders: [['nodashii', 'Poisoned']] }], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk']]), 1);
    g = update(g, (d) => {
      d.memory[`yaggababble:said:${d.seats[0].id}:day1`] = 1;
    });
    g = toNight(g, 2);
    expect(effects(g, stepFor(g, 'yaggababble'), { targets: ids(g, 'B') })).toEqual([]);
  });
});

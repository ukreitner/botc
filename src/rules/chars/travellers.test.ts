import { describe, expect, it } from 'vitest';
import { applyEffects, dawn, effects, game, hints, ids, illegal, info, resolve, seat, stepFor, toDay, toNight } from '../../test/util';
import { closeVote, execute, nominate, onTheBlock, update } from '../../engine/game';
import { executionHints, nominationHints, standingHints, deathHints, voteClosedHints } from '../../engine/hints';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import type { Game, StepChoice } from '../../engine/types';
import type { Hint } from '../types';

const ALL = 'all';
const texts = (h: Hint[]) => h.map((x) => x.text).join('\n');
const ch = (p: Partial<StepChoice> = {}): StepChoice => ({ targets: [], characters: [], ...p });

function day(g: Game, cid: string, actionId: string, who: string) {
  const a = rulesFor(cid)!.day!.find((d) => d.id === actionId)!;
  const ctx = () => makeCtx(g, cid, seat(g, who));
  return {
    available: () => a.available?.(ctx()) ?? true,
    illegal: (name: string, picked: string[] = []) => a.choose?.playerFilter?.(ctx(), seat(g, name), picked.map((n) => seat(g, n))) ?? null,
    resolve: (c: Partial<StepChoice>) => a.resolve(ctx(), ch(c)),
    hints: (c: Partial<StepChoice>) => a.hints?.(ctx(), ch(c)) ?? [],
  };
}

function vote(g: Game, nominator: string, nominee: string, voters: string[], exile = false): Game {
  g = nominate(g, seat(g, nominator).id, seat(g, nominee).id, exile);
  return closeVote(g, g.nominations.at(-1)!.id, ids(g, ...voters));
}

const closed = (g: Game) => voteClosedHints(g, g.nominations.at(-1)!.id);

const town: [string, string][] = [['A', 'imp'], ['B', 'empath'], ['C', 'chef'], ['D', 'poisoner'], ['E', 'monk']];

describe('Traveller alignment', () => {
  it('storyteller chooses it at setup', () => {
    let g = game(ALL, [...town, ['T', 'thief']]);
    expect(seat(g, 'T').isTraveller).toBe(true);
    const task = rulesFor('thief')!.setup![0];
    expect(task.done!(makeCtx(g, 'thief', null))).toBe(false);
    g = applyEffects(g, task.resolve(makeCtx(g, 'thief', null), ch({ yes: false })));
    expect(seat(g, 'T').alignment).toBe('evil');
    expect(task.done!(makeCtx(g, 'thief', null))).toBe(true);
  });
});

describe('Bureaucrat & Thief', () => {
  it('Bureaucrat: not themself; 3 votes reminder; tally hint; lost on death', () => {
    let g = toNight(game(ALL, [...town, ['T', 'bureaucrat']]), 1);
    const st = stepFor(g, 'bureaucrat');
    expect(illegal(g, st, 'T')).toBe('Not themself');
    g = resolve(g, st, { targets: ids(g, 'B') });
    expect(seat(g, 'B').reminders.map((r) => r.label)).toEqual(['3 Votes']);
    g = dawn(g);
    expect(texts(nominationHints(g, seat(g, 'C').id, seat(g, 'A').id))).toMatch(/B's vote counts as 3/);
    g = vote(g, 'C', 'A', ['B', 'C']);
    const th = closed(g);
    expect(texts(th)).toMatch(/A's tally should be 4, not 2/);
    g = applyEffects(g, th[0].effects!);
    expect(g.nominations.at(-1)!.voteCount).toBe(4);
    expect(closed(g)).toEqual([]);
    const dh = deathHints(g, seat(g, 'T').id, 'execution').find((h) => h.action === 'Remove 3 Votes');
    expect(dh?.effects).toEqual([{ type: 'removeReminder', source: 'bureaucrat', label: '3 Votes' }]);
    // expires at the next dusk
    g = toNight(g, 2);
    expect(seat(g, 'B').reminders).toEqual([]);
  });

  it('Thief negative vote combines with the Bureaucrat; exiles are unaffected', () => {
    let g = toDay(game(ALL, [...town, ['T', 'thief'], ['U', 'bureaucrat']]), 1);
    g = update(g, (d) => {
      d.seats[1].reminders.push({ id: 'r1', source: 'thief', label: 'Negative Vote' });
      d.seats[2].reminders.push({ id: 'r2', source: 'bureaucrat', label: '3 Votes' });
    });
    g = vote(g, 'D', 'A', ['B', 'C', 'D']);
    expect(closed(g)).toEqual([]); // −1 + 3 + 1 = 3 = raw count
    g = vote(g, 'D', 'E', ['B', 'D']);
    const th = closed(g);
    expect(th).toHaveLength(1); // Thief & Bureaucrat offer the same hint once
    expect(texts(th)).toMatch(/E's tally should be 0, not 2/);
    expect(th[0].effects).toEqual([{ type: 'setVoteCount', nominationId: g.nominations.at(-1)!.id, count: 0 }]);
    g = vote(g, 'D', 'T', ['B', 'D'], true);
    expect(closed(g)).toEqual([]);
  });

  it('drunk Bureaucrat places nothing', () => {
    const g = toNight(game(ALL, [...town, ['T', 'bureaucrat', { reminders: [['nodashii', 'Poisoned']] }]]), 1);
    const st = stepFor(g, 'bureaucrat');
    expect(effects(g, st, { targets: ids(g, 'B') }).some((e) => e.type === 'reminder')).toBe(false);
    expect(texts(hints(g, st, { targets: ids(g, 'B') }))).toMatch(/drunk or poisoned/);
  });
});

describe('Gunslinger', () => {
  it('after the 1st vote, shoots a voter of that vote, once per day', () => {
    let g = toDay(game(ALL, [...town, ['T', 'gunslinger']]), 1);
    expect(day(g, 'gunslinger', 'gunslinger:shoot', 'T').available()).toMatch(/1st vote/);
    g = vote(g, 'B', 'A', ['C', 'D']);
    g = vote(g, 'C', 'D', ['E']);
    const d = day(g, 'gunslinger', 'gunslinger:shoot', 'T');
    expect(d.available()).toBe(true);
    expect(d.illegal('E')).toMatch(/Did not vote/);
    expect(d.illegal('C')).toBeNull();
    const fx = d.resolve({ targets: ids(g, 'C') });
    expect(fx).toContainEqual({ type: 'kill', seatId: seat(g, 'C').id, cause: 'day', by: 'gunslinger' });
    g = applyEffects(g, fx);
    expect(seat(g, 'C').dead).toBe(true);
    expect(day(g, 'gunslinger', 'gunslinger:shoot', 'T').available()).toMatch(/Already/);
  });
});

describe('Scapegoat', () => {
  it('offers to swap when someone of the same alignment is executed', () => {
    let g = toDay(game(ALL, [...town, ['T', 'scapegoat']]), 1);
    g = execute(g, seat(g, 'B').id);
    const h = executionHints(g, seat(g, 'B').id).find((x) => x.action === 'Execute T instead');
    expect(h?.effects).toContainEqual({ type: 'execute', seatId: seat(g, 'T').id, by: 'scapegoat', insteadOf: seat(g, 'B').id });
    g = applyEffects(g, h!.effects!);
    expect(seat(g, 'B').dead).toBe(false);
    expect(seat(g, 'T').dead).toBe(true);
    // The Scapegoat's execution replaces B's.
    expect(makeCtx(g, 'undertaker').h.executedOn(1)?.name).toBe('T');
    expect(g.executions.map((e) => e.seatId)).toEqual(ids(g, 'T'));
    expect(g.deaths.map((d) => d.seatId)).toEqual(ids(g, 'T'));
    expect(executionHints(g, seat(g, 'A').id).some((x) => x.source === 'scapegoat')).toBe(false);
  });
});

describe('Beggar', () => {
  it('a dead player gives their vote token: Beggar learns their alignment', () => {
    let g = toDay(game(ALL, [['A', 'imp', { dead: true }], ['B', 'empath'], ['C', 'chef', { dead: true }], ['D', 'poisoner'], ['E', 'monk'], ['T', 'beggar']]), 1);
    const d = day(g, 'beggar', 'beggar:token', 'T');
    expect(d.illegal('B')).toBe('Alive');
    expect(texts(d.hints({ targets: ids(g, 'A') }))).toMatch(/A is EVIL/);
    g = applyEffects(g, d.resolve({ targets: ids(g, 'C') }));
    expect(seat(g, 'C').ghostVote).toBe(false);
    expect(day(g, 'beggar', 'beggar:token', 'T').illegal('C')).toBe('No vote token left');
  });
});

describe('Apprentice', () => {
  it('good Apprentice gains a Townsfolk ability and keeps alignment', () => {
    let g = toNight(game('tb', [...town, ['T', 'apprentice']]), 1);
    g = update(g, (d) => {
      d.script.characters.push('apprentice');
    });
    const st = stepFor(g, 'apprentice');
    const pool = st.action!.choose!.characterPool!(makeCtx(g, 'apprentice', seat(g, 'T')));
    expect(pool).toContain('washerwoman');
    expect(pool).not.toContain('poisoner');
    expect(info(g, st, { characters: ['washerwoman'] })?.headline).toMatch(/Washerwoman/);
    g = resolve(g, st, { characters: ['washerwoman'] });
    // Still the Apprentice (a Traveller), with the Washerwoman ability.
    expect(seat(g, 'T').character).toBe('apprentice');
    expect(seat(g, 'T').isTraveller).toBe(true);
    expect(seat(g, 'T').alignment).toBe('good');
    const ww = stepFor(g, 'washerwoman', 'T');
    expect(ww.via).toBe('apprentice');
    expect(ww.wakes).toBe(true);
  });

  it('evil Apprentice gets Minions', () => {
    const g = toNight(game('tb', [...town, ['T', 'apprentice', { alignment: 'evil' }]]), 1);
    const ctx = makeCtx(g, 'apprentice', seat(g, 'T'));
    expect(rulesFor('apprentice')!.firstNight!.choose!.characterPool!(ctx)).toContain('poisoner');
  });
});

describe('Bishop', () => {
  it('only the Storyteller nominates; at least 1 opposing player', () => {
    let g = toDay(game(ALL, [...town, ['T', 'bishop']]), 1);
    expect(texts(nominationHints(g, seat(g, 'B').id, seat(g, 'A').id))).toMatch(/Only the Storyteller can nominate/);
    expect(texts(nominationHints(g, '', seat(g, 'A').id))).not.toMatch(/Only the Storyteller/);
    expect(texts(standingHints(g))).toMatch(/nominate at least 1 evil player/);
    g = nominate(g, '', seat(g, 'D').id);
    expect(texts(standingHints(g))).not.toMatch(/Bishop/);
  });
});

describe('Judge', () => {
  it('once, only on another player’s nomination; pass executes', () => {
    let g = toDay(game(ALL, [...town, ['T', 'judge']]), 1);
    expect(day(g, 'judge', 'judge:rule', 'T').available()).toMatch(/No nomination/);
    g = nominate(g, seat(g, 'T').id, seat(g, 'A').id);
    expect(day(g, 'judge', 'judge:rule', 'T').available()).toMatch(/another player/);
    g = nominate(g, seat(g, 'B').id, seat(g, 'D').id);
    const d = day(g, 'judge', 'judge:rule', 'T');
    expect(d.available()).toBe(true);
    const fx = d.resolve({ yes: true });
    expect(fx).toContainEqual({ type: 'execute', seatId: seat(g, 'D').id, by: 'judge', nominationId: g.nominations.at(-1)!.id });
    g = applyEffects(g, fx);
    expect(seat(g, 'D').dead).toBe(true);
    expect(g.executions).toEqual([{ day: 1, seatId: seat(g, 'D').id, died: true, nominationId: g.nominations.at(-1)!.id }]);
    expect(day(g, 'judge', 'judge:rule', 'T').available()).toBe('Already used');
  });
});

describe('Matron', () => {
  it('up to 3 swaps a day', () => {
    let g = toDay(game(ALL, [...town, ['T', 'matron']]), 1);
    g = applyEffects(g, day(g, 'matron', 'matron:swap', 'T').resolve({ targets: ids(g, 'A', 'C') }));
    expect(g.seats.map((s) => s.name).slice(0, 3)).toEqual(['C', 'B', 'A']);
    for (let i = 0; i < 2; i++) g = applyEffects(g, day(g, 'matron', 'matron:swap', 'T').resolve({ targets: ids(g, 'A', 'B') }));
    expect(day(g, 'matron', 'matron:swap', 'T').available()).toMatch(/3 swaps/);
  });
});

describe('Voudon', () => {
  it('only the dead and the Voudon vote; no majority needed', () => {
    let g = toDay(game(ALL, [...town, ['F', 'mayor'], ['G', 'saint', { dead: true }], ['T', 'voudon']]), 1);
    expect(texts(nominationHints(g, seat(g, 'B').id, seat(g, 'A').id))).toMatch(/only T and dead players may vote/);
    g = vote(g, 'B', 'A', ['G', 'C']);
    const th = closed(g);
    expect(texts(th)).toMatch(/A's tally should be 1, not 2 \(C cannot vote/);
    g = applyEffects(g, th[0].effects!);
    // No majority needed: 1 vote puts A on the block.
    expect(onTheBlock(g, 1)?.nomination.nominee).toBe(seat(g, 'A').id);
    // Exiles keep the normal threshold.
    g = vote(g, 'B', 'T', ['G'], true);
    expect(onTheBlock(g, 1)?.nomination.nominee).toBe(seat(g, 'A').id);
  });
});

describe('Voudon (impaired)', () => {
  it('a poisoned Voudon changes nothing: normal threshold, no tally hint', () => {
    let g = toDay(game(ALL, [...town, ['F', 'mayor'], ['G', 'saint', { dead: true }], ['T', 'voudon', { reminders: [['nodashii', 'Poisoned']] }]]), 1);
    g = vote(g, 'B', 'A', ['G', 'C']);
    expect(closed(g)).toEqual([]);
    expect(onTheBlock(g, 1)).toBeNull();
  });
});

describe('Barista', () => {
  it('places the effect reminder until dusk', () => {
    let g = toNight(game(ALL, [...town, ['T', 'barista']]), 1);
    const st = stepFor(g, 'barista');
    expect(info(g, st, { targets: ids(g, 'B'), yes: false })?.headline).toMatch(/works twice/);
    g = resolve(g, st, { targets: ids(g, 'B'), yes: true });
    expect(seat(g, 'B').reminders.map((r) => r.label)).toEqual(['Sober & Healthy']);
    g = toNight(dawn(g), 2);
    expect(seat(g, 'B').reminders).toEqual([]);
  });

  it('notes when the target is poisoned', () => {
    const g = toNight(game(ALL, [['A', 'imp'], ['B', 'empath', { reminders: [['nodashii', 'Poisoned']] }], ['C', 'chef'], ['D', 'poisoner'], ['T', 'barista']]), 1);
    expect(texts(hints(g, stepFor(g, 'barista'), { targets: ids(g, 'B'), yes: true }))).toMatch(/TRUE info/);
  });
});

describe('Bone Collector', () => {
  it('once per game, a dead player regains their ability until dusk', () => {
    let g = toNight(game(ALL, [['A', 'imp'], ['B', 'empath'], ['C', 'chef', { dead: true }], ['D', 'poisoner'], ['T', 'bonecollector']]), 2);
    const st = stepFor(g, 'bonecollector');
    expect(illegal(g, st, 'B')).toBe('Alive');
    expect(effects(g, st, {})).toEqual([]);
    g = resolve(g, st, { targets: ids(g, 'C') });
    expect(seat(g, 'C').reminders.map((r) => r.label)).toEqual(['Has Ability']);
    expect(seat(g, 'T').reminders.map((r) => r.label)).toEqual(['No Ability']);
    // The spent marker isn't drunkenness.
    expect(makeCtx(g, 'bonecollector', seat(g, 'T')).h.isDrunkOrPoisoned(seat(g, 'T'))).toBe(false);
    g = toNight(dawn(g), 3);
    expect(seat(g, 'C').reminders).toEqual([]);
    expect(stepFor(g, 'bonecollector').wakes).toBe('Already used');
  });
});

describe('Bone Collector (waking)', () => {
  it('the chosen dead player wakes at their own step tonight', () => {
    let g = toNight(game(ALL, [['A', 'imp'], ['B', 'empath', { dead: true }], ['C', 'chef'], ['D', 'poisoner'], ['T', 'bonecollector']]), 2);
    expect(stepFor(g, 'empath').wakes).toBe('Dead');
    g = resolve(g, stepFor(g, 'bonecollector'), { targets: ids(g, 'B') });
    expect(stepFor(g, 'empath').wakes).toBe(true);
  });
});

describe('Butcher & Deviant', () => {
  it('Butcher may nominate again after the 1st execution', () => {
    let g = toDay(game(ALL, [...town, ['T', 'butcher']]), 1);
    g = execute(g, seat(g, 'B').id);
    expect(texts(executionHints(g, seat(g, 'B').id))).toMatch(/T \(Butcher\) may nominate again/);
  });

  it('Deviant: funny → cannot die by exile', () => {
    let g = toDay(game(ALL, [...town, ['T', 'deviant']]), 1);
    expect(texts(nominationHints(g, seat(g, 'B').id, seat(g, 'T').id))).not.toMatch(/Deviant/);
    g = nominate(g, seat(g, 'B').id, seat(g, 'T').id, true);
    expect(texts(nominationHints(g, seat(g, 'B').id, seat(g, 'T').id))).toMatch(/was funny today/);
  });
});

describe('Judge (fail)', () => {
  it('a failed execution on a closed vote zeroes the tally', () => {
    let g = toDay(game(ALL, [...town, ['T', 'judge']]), 1);
    g = vote(g, 'B', 'D', ['A', 'B', 'C']);
    const fx = day(g, 'judge', 'judge:rule', 'T').resolve({ yes: false });
    expect(fx).toContainEqual({ type: 'setVoteCount', nominationId: g.nominations.at(-1)!.id, count: 0 });
    g = applyEffects(g, fx);
    expect(onTheBlock(g, 1)).toBeNull();
  });
  it('a fail ruled before the vote still zeroes the tally when it closes', () => {
    let g = toDay(game(ALL, [...town, ['T', 'judge']]), 1);
    g = nominate(g, seat(g, 'B').id, seat(g, 'D').id);
    g = applyEffects(g, day(g, 'judge', 'judge:rule', 'T').resolve({ yes: false }));
    g = closeVote(g, g.nominations.at(-1)!.id, ids(g, 'A', 'B', 'C'));
    expect(closed(g).find((h) => h.action === 'Tally is 0')).toBeTruthy();
  });
});

describe('Harlot (impaired)', () => {
  it('a poisoned Harlot kills nobody', () => {
    let g = toNight(game(ALL, [...town, ['T', 'harlot']]), 2);
    g = update(g, (d) => d.seats[5].reminders.push({ id: 'x', source: 'poisoner', label: 'Poisoned' }));
    const h = hints(g, stepFor(g, 'harlot'), { targets: ids(g, 'B'), yes: true });
    expect(h.some((x) => x.effects?.length)).toBe(false);
    expect(texts(h)).toMatch(/drunk or poisoned/);
  });
});

describe('Harlot', () => {
  it('learns the character if they agree; may both die; never with the Demon', () => {
    const g = toNight(game(ALL, [...town, ['T', 'harlot']]), 2);
    const st = stepFor(g, 'harlot');
    expect(illegal(g, st, 'T')).toBe('Not themself');
    expect(info(g, st, { targets: ids(g, 'B') })?.headline).toMatch(/THIS CHARACTER SELECTED YOU/);
    expect(info(g, st, { targets: ids(g, 'B'), yes: true })?.cards?.[0]).toMatchObject({ kind: 'thisPlayerIs', characters: ['empath'] });
    expect(effects(g, st, { targets: ids(g, 'B'), yes: true })).toEqual([]);
    expect(hints(g, st, { targets: ids(g, 'B'), yes: true }).find((h) => h.action === 'T & B die')?.effects).toHaveLength(2);
    expect(texts(hints(g, st, { targets: ids(g, 'A'), yes: true }))).toMatch(/Demon: don't kill them both/);
  });
});

describe('Cacklejack', () => {
  it('day choice marks Not Me; at night a different player changes character', () => {
    let g = toDay(game(ALL, [...town, ['T', 'cacklejack']]), 1);
    g = applyEffects(g, day(g, 'cacklejack', 'cacklejack:notme', 'T').resolve({ targets: ids(g, 'B') }));
    g = toNight(g, 2);
    const st = stepFor(g, 'cacklejack');
    expect(illegal(g, st, 'B')).toBe('Marked Not Me');
    g = resolve(g, st, { targets: ids(g, 'C'), characters: ['imp'] });
    expect(seat(g, 'C').character).toBe('imp');
    expect(seat(g, 'C').alignment).toBe('good');
    g = dawn(g);
    expect(seat(g, 'B').reminders).toEqual([]);
  });
});

describe('Gangster', () => {
  it('kills an alive neighbour once per day', () => {
    let g = toDay(game(ALL, [...town, ['T', 'gangster']]), 1);
    const d = day(g, 'gangster', 'gangster:kill', 'T');
    expect(d.illegal('C')).toBe('Not an alive neighbour');
    expect(d.illegal('E')).toBeNull();
    expect(texts(d.hints({ targets: ids(g, 'A') }))).toMatch(/Only if E agrees/);
    g = applyEffects(g, d.resolve({ targets: ids(g, 'A') }));
    expect(seat(g, 'A').dead).toBe(true);
    expect(day(g, 'gangster', 'gangster:kill', 'T').available()).toMatch(/Already/);
  });
});

describe('Gnome', () => {
  it('amigo has the Gnome’s alignment; nominating the amigo may kill the nominator', () => {
    let g = game(ALL, [...town, ['T', 'gnome']]);
    const task = rulesFor('gnome')!.setup!.find((t) => t.id === 'gnome:amigo')!;
    const ctx = makeCtx(g, 'gnome', seat(g, 'T'));
    expect(task.choose.playerFilter!(ctx, seat(g, 'A'), [])).toBe('Not good');
    expect(task.choose.playerFilter!(ctx, seat(g, 'T'), [])).toBe('Not the Gnome');
    g = applyEffects(g, task.resolve(ctx, ch({ targets: ids(g, 'B') })));
    g = toDay(g, 1);
    const h = nominationHints(g, seat(g, 'D').id, seat(g, 'B').id).find((x) => x.action === 'D dies');
    expect(h?.effects).toEqual([{ type: 'kill', seatId: seat(g, 'D').id, cause: 'day', by: 'gnome' }]);
    expect(nominationHints(g, seat(g, 'D').id, seat(g, 'C').id).some((x) => x.source === 'gnome')).toBe(false);
  });
});

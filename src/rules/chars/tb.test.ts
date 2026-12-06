import { describe, expect, it } from 'vitest';
import { applyEffects, dawn, effects, game, hints, ids, illegal, info, outcome, resolve, seat, stepFor, steps, toDay, toNight, startNight, type SeatSpec } from '../../test/util';
import { closeVote, execute, nominate } from '../../engine/game';
import { checkBag } from '../../engine/setup';
import { deathHints, duskHints, executionHints, nominationHints, standingHints, voteClosedHints } from '../../engine/hints';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import type { Game } from '../../engine/types';
import type { Hint } from '../types';

const labels = (g: Game, name: string) => seat(g, name).reminders.map((r) => r.label);
const texts = (hs: Hint[]) => hs.map((h) => h.text).join(' | ');
const ctxFor = (g: Game, cid: string, name: string) => makeCtx(g, cid, seat(g, name));
const stepWakes = (g: Game, cid: string) => steps(g).find((s) => s.characterId === cid)?.wakes;

// 7 players: Ana Imp, Ben Empath, Cat Poisoner, Dan Chef, Eve Monk, Fay Saint, Gus Washerwoman
const BASE: SeatSpec[] = [
  ['Ana', 'imp'],
  ['Ben', 'empath'],
  ['Cat', 'poisoner'],
  ['Dan', 'chef'],
  ['Eve', 'monk'],
  ['Fay', 'saint'],
  ['Gus', 'washerwoman'],
];

describe('Chef', () => {
  it('counts neighbouring evil pairs, wrapping round the circle', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'poisoner'], ['C', 'chef'], ['D', 'monk'], ['E', 'spy']]), 1);
    // E–A and A–B
    const r = info(g, stepFor(g, 'chef'))!;
    expect(r.headline).toBe('Show 2 fingers');
    expect(r.detail).toContain('E–A');
  });
  it('flags the Spy/Recluse range', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'spy'], ['C', 'chef'], ['D', 'monk'], ['E', 'recluse']]), 1);
    const r = info(g, stepFor(g, 'chef'))!;
    expect(r.cards?.[0].number).toBe(1);
    expect(texts(r.caveats!)).toMatch(/from 0 to 2/);
  });
});

describe('Empath', () => {
  it('counts alive neighbours skipping the dead; Recluse caveat only for neighbours', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'empath'], ['C', 'monk', { dead: true }], ['D', 'recluse'], ['E', 'chef']]), 2);
    const r = info(g, stepFor(g, 'empath'))!;
    expect(r.cards?.[0].number).toBe(1);
    expect(r.detail).toContain('A and D');
    expect(texts(r.caveats!)).toMatch(/D \(Recluse\) may register as evil — 2/);
  });
  it('a poisoned Empath gets a caveat', () => {
    let g = toNight(game('tb', BASE), 1);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Ben') });
    expect(texts(info(g, stepFor(g, 'empath'))!.caveats!)).toMatch(/poisoned/i);
  });
});

describe('Washerwoman / Librarian / Investigator', () => {
  it('Washerwoman: a true Townsfolk (never themself) with Townsfolk/Wrong reminders, stable', () => {
    const g = toNight(game('tb', BASE), 1);
    const st = stepFor(g, 'washerwoman');
    const r = info(g, st)!;
    expect(info(g, st)!.headline).toBe(r.headline);
    const card = r.cards![0];
    const shown = card.characters![0];
    expect(['empath', 'chef', 'monk']).toContain(shown);
    expect(card.players).toHaveLength(2);
    expect(card.players).not.toContain(seat(g, 'Gus').id);
    const real = g.seats.find((s) => s.character === shown)!;
    expect(card.players).toContain(real.id);
    const g2 = resolve(g, st);
    expect(labels(g2, real.name)).toContain('Townsfolk');
    const decoy = card.players!.find((id) => id !== real.id)!;
    expect(g2.seats.find((s) => s.id === decoy)!.reminders.map((x) => x.label)).toContain('Wrong');
  });
  it('Washerwoman: Spy may register as a Townsfolk', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'spy'], ['C', 'washerwoman'], ['D', 'monk'], ['E', 'saint']]), 1);
    expect(texts(info(g, stepFor(g, 'washerwoman'))!.caveats!)).toMatch(/B \(Spy\) may register as a Townsfolk/);
  });
  it('Librarian: zero Outsiders shows 0', () => {
    const g = toNight(game('tb', BASE.map((s) => (s[1] === 'saint' ? ['Fay', 'librarian'] : s)) as SeatSpec[]), 1);
    expect(info(g, stepFor(g, 'librarian'))!.headline).toBe('Show 0 fingers');
  });
  it('Librarian: shows the Drunk as the Drunk', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'drunk', { perceived: 'monk' }], ['C', 'librarian'], ['D', 'poisoner'], ['E', 'chef']]), 1);
    const r = info(g, stepFor(g, 'librarian'))!;
    expect(r.cards![0].characters).toEqual(['drunk']);
    expect(r.cards![0].players).toContain(seat(g, 'B').id);
    expect(r.effects!.find((e) => e.type === 'reminder' && e.label === 'Outsider')).toBeTruthy();
  });
  it('Investigator: a true Minion; Recluse may register as one', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'baron'], ['C', 'investigator'], ['D', 'recluse'], ['E', 'chef']]), 1);
    const r = info(g, stepFor(g, 'investigator'))!;
    expect(r.cards![0].characters).toEqual(['baron']);
    expect(r.headline).toMatch(/^Show the Baron token, point at /);
    expect(texts(r.caveats!)).toMatch(/D \(Recluse\) may register as a Minion/);
  });
});

describe('Fortune Teller', () => {
  const FT: SeatSpec[] = [['A', 'imp'], ['B', 'fortuneteller'], ['C', 'poisoner'], ['D', 'recluse'], ['E', 'chef'], ['F', 'monk']];
  it('red herring setup: good players only, places Red Herring', () => {
    const g = game('tb', FT);
    const task = rulesFor('fortuneteller')!.setup![0];
    const ctx = ctxFor(g, 'fortuneteller', 'B');
    expect(task.choose.playerFilter!(ctx, seat(g, 'A'), [])).toBe('Evil');
    expect(task.choose.playerFilter!(ctx, seat(g, 'B'), [])).toBeNull();
    const sug = task.suggest!(ctx)!;
    expect(ctx.h.isEvil(g.seats.find((s) => s.id === sug.targets[0])!)).toBe(false);
    expect(task.done!(ctx)).toBe(false);
    const g2 = applyEffects(g, task.resolve(ctx, { targets: ids(g, 'E'), characters: [] }));
    expect(labels(g2, 'E')).toEqual(['Red Herring']);
    expect(task.done!(ctxFor(g2, 'fortuneteller', 'B'))).toBe(true);
  });
  it('answers YES for the Demon or the Red Herring, NO otherwise (Recluse caveat)', () => {
    const g = toNight(game('tb', [...FT.slice(0, 4), ['E', 'chef', { reminders: [['fortuneteller', 'Red Herring']] }], FT[5]]), 1);
    const st = stepFor(g, 'fortuneteller');
    expect(info(g, st, { targets: ids(g, 'A') })).toBeNull();
    expect(info(g, st, { targets: ids(g, 'A', 'F') })!.cards![0].kind).toBe('yes');
    expect(info(g, st, { targets: ids(g, 'E', 'F') })!.detail).toMatch(/Red Herring/);
    const no = info(g, st, { targets: ids(g, 'D', 'F') })!;
    expect(no.cards![0].kind).toBe('no');
    expect(texts(no.caveats!)).toMatch(/Recluse and may register as the Demon/);
  });
});

describe('Undertaker', () => {
  const U: SeatSpec[] = [['A', 'imp'], ['B', 'undertaker'], ['C', 'poisoner'], ['D', 'drunk', { perceived: 'chef' }], ['E', 'monk'], ['F', 'saint']];
  it('skips when nobody was executed today', () => {
    const g = toNight(game('tb', U), 2);
    expect(stepWakes(g, 'undertaker')).toBe('Nobody died by execution today');
  });
  it('shows the executed character (Drunk token for the Drunk), only for today', () => {
    let g = toDay(game('tb', U), 1);
    g = execute(g, seat(g, 'D').id);
    g = startNight(g);
    expect(stepWakes(g, 'undertaker')).toBe(true);
    expect(info(g, stepFor(g, 'undertaker'))!.cards![0].characters).toEqual(['drunk']);
    g = toNight(dawn(g), 3);
    expect(stepWakes(g, 'undertaker')).toBe('Nobody died by execution today');
  });
});

describe('Ravenkeeper', () => {
  const R: SeatSpec[] = [['A', 'imp'], ['B', 'ravenkeeper'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'spy']];
  it('wakes only if killed tonight and learns a character', () => {
    let g = toNight(game('tb', R), 2);
    expect(stepWakes(g, 'ravenkeeper')).toBe('Didn’t die tonight');
    g = resolve(g, stepFor(g, 'imp'), { targets: ids(g, 'B') });
    expect(stepWakes(g, 'ravenkeeper')).toBe(true);
    const r = info(g, stepFor(g, 'ravenkeeper'), { targets: ids(g, 'E') })!;
    expect(r.cards![0]).toMatchObject({ kind: 'thisPlayerIs', characters: ['spy'] });
    expect(texts(r.caveats!)).toMatch(/Townsfolk or Outsider/);
  });
  it('a Ravenkeeper who died earlier does not wake', () => {
    const g = toNight(game('tb', [R[0], ['B', 'ravenkeeper', { dead: true }], ...R.slice(2)]), 3);
    expect(stepWakes(g, 'ravenkeeper')).toBe('Didn’t die tonight');
  });
});

describe('Monk & Soldier', () => {
  it('Monk: not themself; Safe blocks the Imp; expires at dawn', () => {
    let g = toNight(game('tb', BASE), 2);
    expect(illegal(g, stepFor(g, 'monk'), 'Eve')).toBe('Not themself');
    g = resolve(g, stepFor(g, 'monk'), { targets: ids(g, 'Ben') });
    expect(labels(g, 'Ben')).toEqual(['Safe']);
    const o = outcome(g, stepFor(g, 'imp'), { targets: ids(g, 'Ben') });
    expect(o.effects.filter((e) => e.type === 'kill')).toEqual([]);
    expect(texts(o.hints)).toMatch(/Ben is Safe/);
    g = dawn(resolve(g, stepFor(g, 'imp'), { targets: ids(g, 'Ben') }));
    expect(seat(g, 'Ben').dead).toBe(false);
    expect(labels(g, 'Ben')).toEqual([]);
  });
  it('a poisoned Monk protects nobody', () => {
    let g = toNight(game('tb', BASE), 2);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Eve') });
    expect(effects(g, stepFor(g, 'monk'), { targets: ids(g, 'Ben') })).toEqual([]);
  });
  it('Soldier survives the Imp unless poisoned', () => {
    let g = toNight(game('tb', [...BASE.slice(0, 5), ['Fay', 'soldier'], BASE[6]]), 2);
    expect(effects(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') })).toEqual([]);
    expect(texts(hints(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') }))).toMatch(/Fay is the Soldier/);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Fay') });
    expect(effects(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') })).toMatchObject([{ type: 'kill', seatId: seat(g, 'Fay').id, deferred: true }]);
  });
});

describe('Imp & Scarlet Woman', () => {
  it('kills at dawn; a poisoned Imp kills nobody', () => {
    let g = toNight(game('tb', BASE), 2);
    let g2 = dawn(resolve(g, stepFor(g, 'imp'), { targets: ids(g, 'Dan') }));
    expect(seat(g2, 'Dan').dead).toBe(true);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Ana') });
    expect(effects(g, stepFor(g, 'imp'), { targets: ids(g, 'Dan') })).toEqual([]);
    expect(texts(hints(g, stepFor(g, 'imp'), { targets: ids(g, 'Dan') }))).toMatch(/nobody dies/);
    g2 = dawn(resolve(g, stepFor(g, 'imp'), { targets: ids(g, 'Dan') }));
    expect(seat(g2, 'Dan').dead).toBe(false);
  });
  it('Mayor target: redirect hint', () => {
    const g = toNight(game('tb', [...BASE.slice(0, 5), ['Fay', 'mayor'], BASE[6]]), 2);
    expect(texts(hints(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') }))).toMatch(/Fay is the Mayor: you may have another player die/);
    // A redirect note, not a protection: the Mayor's death is still proposed.
    expect(effects(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') })).toEqual([{ type: 'kill', seatId: seat(g, 'Fay').id, cause: 'demon', by: 'imp', deferred: true }]);
  });
  it('a poisoned Mayor gets no redirect note', () => {
    let g = toNight(game('tb', [...BASE.slice(0, 5), ['Fay', 'mayor'], BASE[6]]), 2);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Fay').id, source: 'poisoner', label: 'Poisoned' }]);
    expect(texts(hints(g, stepFor(g, 'imp'), { targets: ids(g, 'Fay') }))).not.toMatch(/Mayor/);
  });
  it('star pass: Scarlet Woman preferred at 5+ alive; old Imp dies now; new Imp does not wake', () => {
    let g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'baron'], ['Dan', 'scarletwoman'], ['Eve', 'monk'], ['Fay', 'chef'], ['Gus', 'saint'], ['Hal', 'recluse'], ['Ivy', 'soldier']]), 2);
    const st = stepFor(g, 'imp');
    const hs = hints(g, st, { targets: ids(g, 'Ana') });
    expect(hs).toHaveLength(1);
    expect(hs[0]).toMatchObject({ level: 'rule' });
    expect(hs[0].text).toMatch(/Dan \(Scarlet Woman\) becomes the Imp/);
    // Forced: applied with the step, so it cannot be forgotten.
    g = resolve(g, st, { targets: ids(g, 'Ana') });
    expect(seat(g, 'Ana').dead).toBe(true);
    expect(seat(g, 'Dan').character).toBe('imp');
    expect(labels(g, 'Dan')).toContain('Is The Demon');
    expect(steps(g).find((s) => s.characterId === 'imp' && s.seatId === seat(g, 'Dan').id)?.wakes).toBe('Became the Imp tonight');
  });
  it('star pass to the only alive Minion happens with the step', () => {
    let g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    const st = stepFor(g, 'imp');
    expect(hints(g, st, { targets: ids(g, 'Ana') }).filter((h) => h.effects?.length)).toEqual([]);
    g = resolve(g, st, { targets: ids(g, 'Ana') });
    expect(seat(g, 'Ana').dead).toBe(true);
    expect(seat(g, 'Cat').character).toBe('imp');
    expect(seat(g, 'Cat').alignment).toBe('evil');
  });
  it('star pass below 5 alive: storyteller picks any Minion', () => {
    const g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'baron'], ['Dan', 'scarletwoman'], ['Eve', 'monk', { dead: true }], ['Fay', 'chef', { dead: true }]]), 3);
    const hs = hints(g, stepFor(g, 'imp'), { targets: ids(g, 'Ana') });
    // Done passes to the first Minion clockwise (Cat); the other is one tap away.
    expect(hs[0].text).toMatch(/Cat \(Baron\) becomes the Imp when you tap Done/);
    expect(hs.map((h) => h.action).filter(Boolean)).toEqual(['Dan becomes the Imp instead']);
  });
  it('star pass with several Minions is never lost, and never makes two Imps', () => {
    const g0 = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'spy'], ['Fay', 'monk'], ['Gus', 'saint']]), 2);
    const st = stepFor(g0, 'imp');
    // Just Done: the first Minion clockwise catches the star.
    let g = resolve(g0, st, { targets: ids(g0, 'Ana') });
    expect(seat(g, 'Ana').dead).toBe(true);
    expect(seat(g, 'Cat').character).toBe('imp');
    expect(seat(g, 'Eve').character).toBe('spy');
    // Storyteller taps "Eve becomes the Imp instead" first, then Done: only Eve becomes the Imp.
    const pick = hints(g0, st, { targets: ids(g0, 'Ana') }).find((h) => h.action === 'Eve becomes the Imp instead')!;
    g = applyEffects(g0, pick.effects!);
    expect(texts(hints(g, st, { targets: ids(g, 'Ana') }))).toMatch(/Eve is the new Imp/);
    g = resolve(g, st, { targets: ids(g, 'Ana') });
    expect(seat(g, 'Ana').dead).toBe(true);
    expect(seat(g, 'Eve').character).toBe('imp');
    expect(seat(g, 'Cat').character).toBe('poisoner');
  });
  it('Scarlet Woman becomes the Demon when it is executed with 5+ alive', () => {
    let g = toDay(game('tb', BASE.map((s) => (s[1] === 'poisoner' ? ['Cat', 'scarletwoman'] : s)) as SeatSpec[]), 1);
    g = execute(g, seat(g, 'Ana').id);
    const hs = deathHints(g, seat(g, 'Ana').id, 'execution').filter((h) => h.source === 'scarletwoman');
    expect(hs[0]).toMatchObject({ level: 'rule', action: 'Cat becomes the Imp' });
    // Not applied by tap: the SW night step catches it.
    g = startNight(g);
    expect(stepWakes(g, 'scarletwoman')).toBe(true);
    const r = info(g, stepFor(g, 'scarletwoman'))!;
    expect(r.cards![0]).toMatchObject({ kind: 'youAre', characters: ['imp'] });
    g = resolve(g, stepFor(g, 'scarletwoman'));
    expect(seat(g, 'Cat').character).toBe('imp');
    expect(stepFor(g, 'imp', 'Cat').wakes).toBe(true);
    // The SW step already showed YOU ARE + Imp: the Imp step doesn't repeat it.
    expect(texts(hints(g, stepFor(g, 'imp', 'Cat'), { targets: ids(g, 'Ben') }))).not.toMatch(/show YOU ARE \+ Imp first/);
  });
  it('a Scarlet Woman made the Imp by day (tap) is told at the Imp step', () => {
    let g = toDay(game('tb', BASE.map((s) => (s[1] === 'poisoner' ? ['Cat', 'scarletwoman'] : s)) as SeatSpec[]), 1);
    g = execute(g, seat(g, 'Ana').id);
    g = applyEffects(g, deathHints(g, seat(g, 'Ana').id, 'execution').filter((h) => h.source === 'scarletwoman')[0].effects!);
    g = startNight(g);
    expect(texts(hints(g, stepFor(g, 'imp', 'Cat'), { targets: ids(g, 'Ben') }))).toMatch(/show YOU ARE \+ Imp first/);
  });
  it('Scarlet Woman does not catch it at 4 alive', () => {
    let g = toDay(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'scarletwoman'], ['Dan', 'chef'], ['Eve', 'monk', { dead: true }]]), 1);
    g = execute(g, seat(g, 'Ana').id);
    expect(texts(deathHints(g, seat(g, 'Ana').id, 'execution'))).toMatch(/Only 4 players were alive/);
    g = startNight(g);
    expect(stepWakes(g, 'scarletwoman')).toBe('Fewer than 5 players were alive');
  });
});

describe('Scarlet Woman win transform', () => {
  it('replaces "good wins" with the SW becoming the Demon at 5+ alive', () => {
    let g = toDay(game('tb', BASE.map((s) => (s[1] === 'poisoner' ? ['Cat', 'scarletwoman'] : s)) as SeatSpec[]), 1);
    g = execute(g, seat(g, 'Ana').id);
    const win = standingHints(g).filter((h) => h.level === 'win' || h.source === 'scarletwoman');
    expect(win.some((h) => h.level === 'win')).toBe(false);
    const h = standingHints(g).find((x) => x.action === 'Cat becomes the Imp')!;
    expect(h.level).toBe('rule');
    g = applyEffects(g, h.effects!);
    expect(seat(g, 'Cat').character).toBe('imp');
  });
  it('keeps "good wins" with fewer than 5 alive or a poisoned SW', () => {
    let g = toDay(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'scarletwoman'], ['Dan', 'chef'], ['Eve', 'monk', { dead: true }]]), 1);
    g = execute(g, seat(g, 'Ana').id);
    expect(standingHints(g).some((h) => h.level === 'win')).toBe(true);
    let p = toDay(game('tb', BASE.map((s) => (s[1] === 'poisoner' ? ['Cat', 'scarletwoman', { reminders: [['poisoner', 'Poisoned']] }] : s)) as SeatSpec[]), 1);
    p = execute(p, seat(p, 'Ana').id);
    expect(standingHints(p).some((h) => h.level === 'win')).toBe(true);
  });
});

describe('Mayor & Saint', () => {
  const M: SeatSpec[] = [['A', 'imp'], ['B', 'mayor'], ['C', 'poisoner', { dead: true }], ['D', 'chef'], ['E', 'monk', { dead: true }]];
  it('Mayor: warns at 3 alive, good wins at dusk with no execution', () => {
    let g = toDay(game('tb', M), 2);
    expect(texts(standingHints(g))).toMatch(/if nobody is executed today/);
    const win = duskHints(g).find((h) => h.level === 'win')!;
    expect(win.effects).toEqual([{ type: 'win', winner: 'good', reason: 'Mayor: 3 alive and no execution' }]);
    g = execute(g, seat(g, 'D').id, { dies: false });
    expect(duskHints(g).filter((h) => h.level === 'win')).toEqual([]);
  });
  it('Saint executed: evil wins (not if poisoned)', () => {
    let g = toDay(game('tb', BASE), 1);
    const h = executionHints(g, seat(g, 'Fay').id).find((x) => x.source === 'saint')!;
    expect(h).toMatchObject({ level: 'win', effects: [{ type: 'win', winner: 'evil' }] });
    g = toDay(game('tb', [...BASE.slice(0, 5), ['Fay', 'saint', { reminders: [['poisoner', 'Poisoned']] }], BASE[6]]), 1);
    expect(executionHints(g, seat(g, 'Fay').id).find((x) => x.source === 'saint')!.level).toBe('info');
  });
});

describe('Virgin', () => {
  const V: SeatSpec[] = [['A', 'imp'], ['B', 'virgin'], ['C', 'spy'], ['D', 'chef'], ['E', 'drunk', { perceived: 'monk' }]];
  const hintFor = (g: Game, nominator: string) => {
    const g2 = nominate(g, seat(g, nominator).id, seat(g, 'B').id);
    return { g: g2, hs: nominationHints(g2, seat(g, nominator).id, seat(g, 'B').id).filter((h) => h.source === 'virgin') };
  };
  it('a Townsfolk nominator is executed immediately', () => {
    const g = toDay(game('tb', V), 1);
    const { g: g2, hs } = hintFor(g, 'D');
    expect(hs[0]).toMatchObject({ level: 'rule', action: 'Execute D' });
    const g3 = applyEffects(g2, hs[0].effects!);
    expect(seat(g3, 'D').dead).toBe(true);
    expect(labels(g3, 'B')).toContain('No Ability');
    // spent: second nomination does nothing
    expect(nominationHints(nominate(g3, seat(g3, 'A').id, seat(g3, 'B').id), seat(g3, 'A').id, seat(g3, 'B').id).filter((h) => h.source === 'virgin')).toEqual([]);
    // Virgin's execution counts for the Undertaker / Mayor
    expect(g3.deaths.at(-1)).toMatchObject({ seatId: seat(g3, 'D').id, cause: 'execution', by: 'virgin', phase: 'day', n: 1 });
    expect(g3.executions).toEqual([{ day: 1, seatId: seat(g3, 'D').id, died: true, nominationId: undefined }]);
    // The pending vote on the Virgin never happens.
    expect(g3.nominations.filter((n) => n.day === 1).every((n) => n.closed && n.votes.length === 0)).toBe(true);
    // A spent Virgin is not drunk
    expect(makeCtx(g3, 'virgin', seat(g3, 'B')).h.isDrunkOrPoisoned(seat(g3, 'B'))).toBe(false);
  });
  it('the Drunk is not a Townsfolk; the Spy may register as one', () => {
    const g = toDay(game('tb', V), 1);
    expect(hintFor(g, 'E').hs[0].text).toMatch(/not a Townsfolk/);
    expect(hintFor(g, 'C').hs.map((h) => h.action)).toEqual(['Execute C', 'Mark No Ability']);
  });
  it('only the first nomination counts', () => {
    let g = toDay(game('tb', V), 1);
    g = nominate(g, seat(g, 'A').id, seat(g, 'B').id);
    expect(hintFor(g, 'D').hs).toEqual([]);
  });
});

describe('Slayer', () => {
  const S: SeatSpec[] = [['A', 'imp'], ['B', 'slayer'], ['C', 'recluse'], ['D', 'chef'], ['E', 'monk']];
  const shot = rulesFor('slayer')!.day![0];
  it('kills the Demon once per game', () => {
    let g = toDay(game('tb', S), 1);
    const ctx = ctxFor(g, 'slayer', 'B');
    expect(shot.available!(ctx)).toBe(true);
    g = applyEffects(g, shot.resolve(ctx, { targets: ids(g, 'A'), characters: [] }));
    expect(seat(g, 'A').dead).toBe(true);
    expect(labels(g, 'B')).toEqual(['No Ability']);
    expect(shot.available!(ctxFor(g, 'slayer', 'B'))).toBe('Already used');
  });
  it('Recluse may die; drunk Slayer does nothing', () => {
    let g = toDay(game('tb', S), 1);
    const h = shot.hints!(ctxFor(g, 'slayer', 'B'), { targets: ids(g, 'C'), characters: [] });
    expect(h[0]).toMatchObject({ action: 'C dies' });
    expect(shot.resolve(ctxFor(g, 'slayer', 'B'), { targets: ids(g, 'C'), characters: [] }).some((e) => e.type === 'kill')).toBe(false);
    g = toDay(game('tb', [S[0], ['B', 'drunk', { perceived: 'slayer' }], ...S.slice(2)]), 1);
    const eff = shot.resolve(ctxFor(g, 'slayer', 'B'), { targets: ids(g, 'A'), characters: [] });
    expect(eff.some((e) => e.type === 'kill')).toBe(false);
  });
});

describe('Butler, Spy, Baron, Drunk, Poisoner', () => {
  it('Butler: Master not self, expires at dusk, vote reminder on nominations', () => {
    let g = toNight(game('tb', [['A', 'imp'], ['B', 'butler'], ['C', 'spy'], ['D', 'chef'], ['E', 'monk']]), 1);
    expect(illegal(g, stepFor(g, 'butler'), 'B')).toBe('Not themself');
    g = resolve(g, stepFor(g, 'butler'), { targets: ids(g, 'D') });
    g = dawn(g);
    expect(texts(nominationHints(g, seat(g, 'A').id, seat(g, 'E').id))).toMatch(/B \(Butler\) may only vote if D votes too/);
    g = startNight(g);
    expect(labels(g, 'D')).toEqual([]);
  });
  it('Butler: a vote without the Master is flagged and can be discounted', () => {
    let g = toNight(game('tb', [['A', 'imp'], ['B', 'butler'], ['C', 'spy'], ['D', 'chef'], ['E', 'monk']]), 1);
    g = resolve(g, stepFor(g, 'butler'), { targets: ids(g, 'D') });
    g = dawn(g);
    g = nominate(g, seat(g, 'A').id, seat(g, 'E').id);
    const n = g.nominations.at(-1)!;
    g = closeVote(g, n.id, ids(g, 'A', 'B', 'C'));
    const hs = voteClosedHints(g, n.id);
    expect(texts(hs)).toMatch(/B \(Butler\) voted but their Master D did not.*2 votes/);
    expect(hs[0].effects).toEqual([{ type: 'setVoteCount', nominationId: n.id, count: 2 }]);
    let g2 = closeVote(g, n.id, ids(g, 'A', 'B', 'D'));
    expect(voteClosedHints(g2, n.id)).toEqual([]);
    g2 = closeVote(g, n.id, ids(g, 'A', 'C'));
    expect(voteClosedHints(g2, n.id)).toEqual([]);
  });
  it('Spy sees the Grimoire', () => {
    const g = toNight(game('tb', [['A', 'imp'], ['B', 'butler'], ['C', 'spy'], ['D', 'chef'], ['E', 'monk']]), 1);
    expect(info(g, stepFor(g, 'spy'))!.headline).toBe('Show the Grimoire');
  });
  it('Baron: +2 Outsiders', () => {
    const bag = ['imp', 'baron', 'chef', 'empath', 'monk', 'saint', 'recluse'];
    const chk = checkBag(game('tb', []).script, 7, bag);
    expect(chk.dist).toEqual({ townsfolk: 3, outsider: 2, minion: 1, demon: 1 });
    expect(chk.ok).toBe(true);
  });
  it('Drunk: setup picks a Townsfolk not in play; their steps change nothing', () => {
    let g = game('tb', [['A', 'imp'], ['B', 'drunk'], ['C', 'poisoner'], ['D', 'chef'], ['E', 'empath']]);
    const r = rulesFor('drunk')!;
    const ctx = ctxFor(g, 'drunk', 'B');
    const pool = r.perceivedPool!(ctx);
    expect(pool).toContain('monk');
    expect(pool).not.toContain('chef');
    expect(pool.every((id) => ctx.char(id)?.team === 'townsfolk')).toBe(true);
    const task = r.setup![0];
    expect(pool).toContain(task.suggest!(ctx)!.characters[0]);
    g = applyEffects(g, task.resolve(ctx, { targets: [], characters: ['monk'] }));
    expect(seat(g, 'B').perceived).toBe('monk');
    expect(labels(g, 'B')).toEqual(['Is The Drunk']);
    expect(task.done!(ctxFor(g, 'drunk', 'B'))).toBe(true);
    g = toNight(g, 2);
    const o = outcome(g, stepFor(g, 'monk'), { targets: ids(g, 'D') });
    expect(o.effects).toEqual([]);
    expect(o.suppressed).toBeTruthy();
  });
  it('Poisoned expires at dusk', () => {
    let g = toNight(game('tb', BASE), 1);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Ben') });
    g = dawn(g);
    expect(labels(g, 'Ben')).toEqual(['Poisoned']);
    g = startNight(g);
    expect(labels(g, 'Ben')).toEqual([]);
  });
});

describe('Audit: Spy & Saint', () => {
  it('a poisoned Spy gets a false-Grimoire caveat; a sober Spy does not', () => {
    let g = toNight(game('tb', [['A', 'imp'], ['B', 'poisoner'], ['C', 'spy'], ['D', 'chef'], ['E', 'monk']]), 1);
    expect(info(g, stepFor(g, 'spy'))!.caveats ?? []).toEqual([]);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'C') });
    const cav = info(g, stepFor(g, 'spy'))!.caveats ?? [];
    expect(cav.map((h) => h.text).join()).toMatch(/false Grimoire/);
  });
  it('Saint: the win hint notes that a protection may save them', () => {
    const g = toDay(game('bmr', [['A', 'po'], ['B', 'saint'], ['C', 'gambler'], ['D', 'chambermaid'], ['E', 'sailor']]), 1);
    const plain = executionHints(g, seat(g, 'B').id).find((h) => h.level === 'win')!;
    expect(plain.text).not.toMatch(/Only if they die/);
    const teaSaint = game('bmr', [['A', 'po'], ['B', 'saint'], ['C', 'tealady'], ['D', 'chambermaid'], ['E', 'gambler']]);
    // Tea Lady (C) sits next to Saint B and Chambermaid D: both good, so B can't die.
    const h = executionHints(toDay(teaSaint, 1), seat(teaSaint, 'B').id).find((x) => x.level === 'win')!;
    expect(h.text).toMatch(/Only if they die/);
  });
});

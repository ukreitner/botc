import { describe, expect, it } from 'vitest';
import { applyEffects, customScript, dawn, game, ids, info, outcome, resolve, seat, stepFor, steps, toDay, toNight, illegal, type SeatSpec } from '../../test/util';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import { deathHints, standingHints } from '../../engine/hints';
import { execute, closeVote, nominate, kill, update } from '../../engine/game';
import { adjustedDistribution, checkBag } from '../../engine/setup';
import type { Game } from '../../engine/types';
import type { StepChoice } from '../../engine/types';

const SCRIPT = customScript([
  'acrobat', 'alchemist', 'alsaahir', 'amnesiac', 'atheist', 'balloonist', 'banshee', 'bountyhunter', 'cannibal', 'choirboy',
  'cultleader', 'engineer', 'farmer', 'fisherman', 'general', 'highpriestess', 'huntsman', 'king', 'knight', 'lycanthrope',
  'magician', 'nightwatchman', 'noble', 'pixie', 'poppygrower', 'preacher', 'princess', 'shugenja', 'steward', 'villageidiot',
  'monk', 'empath', 'chef', 'damsel', 'recluse', 'butler', 'drunk',
  'poisoner', 'spy', 'scarletwoman', 'baron', 'witch', 'widow', 'imp', 'vortox', 'nodashii', 'leviathan', 'vizier', 'legion',
]);
const g0 = (seats: SeatSpec[]) => game(SCRIPT, seats);
const ch = (p: Partial<StepChoice> = {}): StepChoice => ({ targets: [], characters: [], ...p });
const ctxOf = (g: Game, cid: string, name?: string) => makeCtx(g, cid, name ? seat(g, name) : null);
function setupTask(g: Game, cid: string, holder: string, taskId: string, c: Partial<StepChoice>) {
  const task = rulesFor(cid)!.setup!.find((t) => t.id === taskId)!;
  const ctx = ctxOf(g, cid, holder);
  return { task, ctx, apply: () => applyEffects(g, task.resolve(ctx, ch(c))) };
}
function dayAction(g: Game, cid: string, holder: string, id: string) {
  const a = rulesFor(cid)!.day!.find((d) => d.id === id)!;
  const ctx = ctxOf(g, cid, holder);
  return { a, ctx };
}
const labels = (g: Game, name: string) => seat(g, name).reminders.map((r) => r.label);

describe('Acrobat', () => {
  const base: SeatSpec[] = [['Ana', 'acrobat'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']];
  it('dies if the chosen player is poisoned tonight', () => {
    let g = toNight(g0(base), 2);
    g = resolve(g, stepFor(g, 'poisoner'), { targets: ids(g, 'Dan') });
    const o = outcome(g, stepFor(g, 'acrobat'), { targets: ids(g, 'Dan') });
    expect(o.effects).toContainEqual(expect.objectContaining({ type: 'kill', seatId: seat(g, 'Ana').id, deferred: true }));
    g = dawn(resolve(g, stepFor(g, 'acrobat'), { targets: ids(g, 'Dan') }));
    expect(seat(g, 'Ana').dead).toBe(true);
    expect(labels(g, 'Dan')).not.toContain('Chosen'); // expires at dawn
  });
  it('a sober choice is safe, but becoming poisoned later is flagged', () => {
    let g = toNight(g0(base), 2);
    g = resolve(g, stepFor(g, 'acrobat'), { targets: ids(g, 'Eve') });
    expect(g.night!.pendingDeaths).toEqual([]);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Eve').id, source: 'witch', label: 'Poisoned' }]);
    const h = standingHints(g).find((x) => x.source === 'acrobat');
    expect(h?.effects?.[0]).toMatchObject({ type: 'kill', seatId: seat(g, 'Ana').id });
  });
  it('a poisoned Acrobat does not die from their own ability', () => {
    let g = toNight(g0([['Ana', 'acrobat', { reminders: [['generic', 'Poisoned']] }], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'drunk', { perceived: 'monk' }], ['Eve', 'empath']]), 2);
    expect(outcome(g, stepFor(g, 'acrobat'), { targets: ids(g, 'Dan') }).effects.some((e) => e.type === 'kill')).toBe(false);
  });
  it('choosing the Drunk kills the Acrobat', () => {
    const g = toNight(g0([['Ana', 'acrobat'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'drunk', { perceived: 'monk' }], ['Eve', 'empath']]), 2);
    expect(outcome(g, stepFor(g, 'acrobat'), { targets: ids(g, 'Dan') }).effects.some((e) => e.type === 'kill')).toBe(true);
  });
});

describe('Alchemist', () => {
  it('setup gives a Minion ability; the Minion step really works', () => {
    let g = g0([['Ana', 'alchemist'], ['Ben', 'baron'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = setupTask(g, 'alchemist', 'Ana', 'alchemist:minion', { characters: ['poisoner'] }).apply();
    expect(seat(g, 'Ana').perceived).toBeFalsy(); // the Alchemist knows they are the Alchemist
    expect(labels(g, 'Ana')).toContain('Is The Alchemist');
    g = toNight(g, 1);
    expect(info(g, stepFor(g, 'alchemist'))?.cards?.[0]).toMatchObject({ kind: 'youAre', characters: ['poisoner'] });
    const st = stepFor(g, 'poisoner', 'Ana');
    expect(st.perceivedOnly).toBeFalsy();
    expect(st.via).toBe('alchemist');
    expect(st.wakes).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Eve') });
    expect(seat(g, 'Eve').reminders).toContainEqual(expect.objectContaining({ source: 'poisoner', label: 'Poisoned' }));
  });
  it('a poisoned Alchemist-Poisoner poisons no one', () => {
    let g = g0([['Ana', 'alchemist', { reminders: [['generic', 'Poisoned']] }], ['Ben', 'baron'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = toNight(setupTask(g, 'alchemist', 'Ana', 'alchemist:minion', { characters: ['poisoner'] }).apply(), 2);
    expect(outcome(g, stepFor(g, 'poisoner', 'Ana'), { targets: ids(g, 'Eve') }).effects.some((e) => e.type === 'reminder' && e.label === 'Poisoned')).toBe(false);
  });
  it('flags Alchemist jinxes', () => {
    let g = g0([['Ana', 'alchemist'], ['Ben', 'baron'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = toNight(setupTask(g, 'alchemist', 'Ana', 'alchemist:minion', { characters: ['spy'] }).apply(), 1);
    expect(outcome(g, stepFor(g, 'alchemist')).hints.some((h) => /Alchemist-Spy/.test(h.text))).toBe(true);
  });
});

describe('Al-Saahir', () => {
  const g = toDay(g0([['Ana', 'alsaahir'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'spy'], ['Eve', 'empath'], ['Fay', 'monk'], ['Gus', 'chef']]), 1);
  it('good wins when Demon and Minions are all named', () => {
    const { a, ctx } = dayAction(g, 'alsaahir', 'Ana', 'alsaahir:guess');
    expect(a.resolve(ctx, ch({ targets: ids(g, 'Cat', 'Ben', 'Dan') }))).toContainEqual(expect.objectContaining({ type: 'win', winner: 'good' }));
  });
  it('a wrong split (Minion named as Demon) does nothing', () => {
    const { a, ctx } = dayAction(g, 'alsaahir', 'Ana', 'alsaahir:guess');
    expect(a.resolve(ctx, ch({ targets: ids(g, 'Ben', 'Cat', 'Dan') })).some((e) => e.type === 'win')).toBe(false);
    expect(a.resolve(ctx, ch({ targets: ids(g, 'Cat', 'Ben') })).some((e) => e.type === 'win')).toBe(false);
  });
  it('once per day', () => {
    const { a, ctx } = dayAction(g, 'alsaahir', 'Ana', 'alsaahir:guess');
    const g2 = applyEffects(g, a.resolve(ctx, ch({ targets: ids(g, 'Ben') })));
    expect(a.available!(ctxOf(g2, 'alsaahir', 'Ana'))).toBe('Already guessed today');
  });
});

describe('Amnesiac', () => {
  it('borrows a character ability chosen at setup', () => {
    let g = g0([['Ana', 'amnesiac'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = setupTask(g, 'amnesiac', 'Ana', 'amnesiac:ability', { characters: ['empath'] }).apply();
    expect(labels(g, 'Ana')).toContain('?');
    g = toNight(g, 1);
    expect(stepFor(g, 'amnesiac').wakes).not.toBe(true); // runs as the Empath step instead
    const st = stepFor(g, 'empath', 'Ana');
    expect(st.via).toBe('amnesiac');
    expect(info(g, st)?.cards?.[0].number).toBe(1); // neighbours Eve (good) & Ben (evil)
  });
  it('a free-text ability keeps the Amnesiac’s own step', () => {
    let g = g0([['Ana', 'amnesiac'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    const t = setupTask(g, 'amnesiac', 'Ana', 'amnesiac:ability', { note: 'Learn a number' });
    expect(t.task.choose.text?.prompt).toBeTruthy();
    g = toNight(t.apply(), 1);
    expect(stepFor(g, 'amnesiac').wakes).toBe(true);
    expect(info(g, stepFor(g, 'amnesiac'))?.headline).toMatch(/Learn a number/);
  });
  it('day guess: spot on', () => {
    let g = g0([['Ana', 'amnesiac'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = toDay(setupTask(g, 'amnesiac', 'Ana', 'amnesiac:ability', { characters: ['empath'] }).apply(), 1);
    const { a, ctx } = dayAction(g, 'amnesiac', 'Ana', 'amnesiac:guess');
    expect(a.hints!(ctx, ch({ characters: ['empath'] }))[0].text).toMatch(/Spot on/);
  });
});

describe('Atheist', () => {
  it('no evil characters in the bag', () => {
    const { dist } = adjustedDistribution(SCRIPT, 7, ['atheist']);
    expect(dist).toEqual({ townsfolk: 7, outsider: 0, minion: 0, demon: 0 });
  });
  it('executing the Storyteller: good wins', () => {
    const g = toDay(g0([['Ana', 'atheist', { dead: true }], ['Ben', 'monk'], ['Cat', 'chef'], ['Dan', 'empath'], ['Eve', 'butler']]), 1);
    const { a, ctx } = dayAction(g, 'atheist', 'Ana', 'atheist:executeST');
    expect(a.resolve(ctx, ch())).toEqual([expect.objectContaining({ type: 'win', winner: 'good' })]);
  });
  it('no Demon to wake: Demon info is skipped', () => {
    const g = toNight(g0([['Ana', 'atheist'], ['Ben', 'monk'], ['Cat', 'chef'], ['Dan', 'empath'], ['Eve', 'washerwoman'], ['Fay', 'fisherman'], ['Gus', 'farmer']]), 1);
    expect(steps(g).find((s) => s.id === 'DEMON_INFO')!.wakes).toMatch(/No Demon/);
  });
});

describe('Balloonist', () => {
  it('[+0 or +1 Outsider]: both bags are legal', () => {
    const plus0 = ['balloonist', 'monk', 'chef', 'empath', 'washerwoman', 'poisoner', 'imp'];
    expect(checkBag(SCRIPT, 7, plus0).problems).toEqual([]);
    expect(checkBag(SCRIPT, 7, ['balloonist', 'monk', 'chef', 'empath', 'recluse', 'poisoner', 'imp']).problems).toEqual([]);
  });
  const base: SeatSpec[] = [['Ana', 'balloonist'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'recluse']];
  it('next night must be a different type', () => {
    let g = toNight(g0(base), 1);
    g = resolve(g, stepFor(g, 'balloonist'), { targets: ids(g, 'Dan') });
    expect(labels(g, 'Dan')).toContain('Know');
    g = toNight(g, 2);
    const st = stepFor(g, 'balloonist');
    expect(illegal(g, st, 'Ana')).toMatch(/Same type/);
    expect(illegal(g, st, 'Ben')).toBeNull();
    expect(illegal(g, st, 'Eve')).toBeNull(); // Recluse may misregister
  });
  it('drunk: any type allowed', () => {
    let g = toNight(g0([['Ana', 'balloonist', { reminders: [['generic', 'Poisoned']] }], ...base.slice(1)]), 1);
    g = resolve(g, stepFor(g, 'balloonist'), { targets: ids(g, 'Dan') });
    g = toNight(g, 2);
    expect(illegal(g, stepFor(g, 'balloonist'), 'Ana')).toBeNull();
  });
});

describe('Banshee', () => {
  it('wakes only if killed by the Demon; gains Has Ability', () => {
    let g = toNight(g0([['Ana', 'banshee'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 2);
    expect(stepFor(g, 'banshee').wakes).not.toBe(true);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Ana').id, cause: 'demon', by: 'imp', deferred: true }]);
    const st = stepFor(g, 'banshee');
    expect(st.wakes).toBe(true);
    g = dawn(resolve(g, st));
    expect(labels(g, 'Ana')).toContain('Has Ability');
    expect(standingHints(g).some((h) => /nominate twice/.test(h.text))).toBe(true);
  });
});

describe('Bounty Hunter', () => {
  const base: SeatSpec[] = [['Ana', 'bountyhunter'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'recluse']];
  it('setup: one Townsfolk turns evil, Know on an evil player', () => {
    let g = g0(base);
    const t = setupTask(g, 'bountyhunter', 'Ana', 'bountyhunter:eviltownsfolk', { targets: ids(g, 'Dan') });
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Ana'), [])).toBe('The Bounty Hunter');
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Ben'), [])).toBe('Not a Townsfolk');
    g = t.apply();
    expect(seat(g, 'Dan').alignment).toBe('evil');
    const k = setupTask(g, 'bountyhunter', 'Ana', 'bountyhunter:know', { targets: ids(g, 'Dan') });
    expect(k.task.choose.playerFilter!(k.ctx, seat(g, 'Eve'), [])).toBe('Good');
    g = toNight(k.apply(), 1);
    expect(info(g, stepFor(g, 'bountyhunter'))?.headline).toBe('Point to Dan');
    g = resolve(g, stepFor(g, 'bountyhunter'));
    g = toNight(g, 2);
    expect(stepFor(g, 'bountyhunter').wakes).not.toBe(true);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Dan').id, cause: 'demon', by: 'imp' }]);
    const st = stepFor(g, 'bountyhunter');
    expect(st.wakes).toBe(true);
    expect(illegal(g, st, 'Dan')).toBe('Already learnt');
    expect(illegal(g, st, 'Ben')).toBeNull();
  });
});

describe('Cannibal', () => {
  it('eats an evil executee: poisoned; then a good one: ability + Lunch', () => {
    let g = toDay(g0([['Ana', 'cannibal'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'butler'], ['Eve', 'empath'], ['Fay', 'monk']]), 1);
    g = execute(g, seat(g, 'Ben').id);
    let h = deathHints(g, seat(g, 'Ben').id, 'execution').find((x) => x.source === 'cannibal')!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'Ana')).toContain('Poisoned');
    expect(labels(g, 'Ben')).toContain('Lunch');
    g = toDay(g, 2);
    g = execute(g, seat(g, 'Dan').id);
    const hs = deathHints(g, seat(g, 'Dan').id, 'execution');
    h = hs.find((x) => x.source === 'cannibal' && !!x.effects)!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'Ana')).not.toContain('Poisoned');
    expect(labels(g, 'Ben')).not.toContain('Lunch');
    expect(labels(g, 'Dan')).toContain('Lunch');
    const butler = stepFor(toNight(g, 3), 'butler', 'Ana');
    expect(butler.via).toBe('cannibal');
    expect(hs.some((x) => /Tell Ana they have the Butler/.test(x.text))).toBe(true);
  });
});

describe('Choirboy & King', () => {
  const base: SeatSpec[] = [['Ana', 'choirboy'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'king'], ['Eve', 'empath'], ['Fay', 'monk'], ['Gus', 'chef']];
  it('King: Demon learns the King on night 1', () => {
    const g = toNight(g0(base), 1);
    expect(info(g, stepFor(g, 'king'))?.cards?.[0]).toMatchObject({ kind: 'thisPlayerIs', characters: ['king'], players: ids(g, 'Dan') });
  });
  it('Choirboy learns the Demon when it kills the King', () => {
    let g = toNight(g0(base), 2);
    expect(stepFor(g, 'choirboy').wakes).not.toBe(true);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Dan').id, cause: 'demon', by: 'imp', deferred: true }]);
    expect(stepFor(g, 'choirboy').wakes).toBe(true);
    expect(info(g, stepFor(g, 'choirboy'))?.headline).toBe('Point to Cat');
  });
  it('King wakes once dead >= living', () => {
    let g = toNight(g0(base), 2);
    expect(stepFor(g, 'king').wakes).not.toBe(true);
    g = update(g, (d) => ['Ana', 'Eve', 'Fay', 'Gus'].forEach((n) => (d.seats.find((s) => s.name === n)!.dead = true)));
    expect(stepFor(g, 'king').wakes).toBe(true);
    expect(info(g, stepFor(g, 'king'), { targets: ids(g, 'Cat') })?.cards?.[0]).toMatchObject({ characters: ['imp'] });
  });
  it('Choirboy requires the King at setup', () => {
    const g = g0([['Ana', 'choirboy'], ['Cat', 'imp']]);
    expect(standingHints(g).some((h) => /King must be in play/.test(h.text))).toBe(true);
  });
});

describe('Cult Leader', () => {
  const base: SeatSpec[] = [['Ana', 'cultleader'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']];
  it('takes an alive neighbour’s alignment', () => {
    let g = toNight(g0(base), 1);
    const st = stepFor(g, 'cultleader');
    expect(illegal(g, st, 'Cat')).toBe('Not an alive neighbour');
    expect(info(g, st, { targets: ids(g, 'Eve') })?.headline).toMatch(/No change/);
    g = resolve(g, st, { targets: ids(g, 'Ben') });
    expect(seat(g, 'Ana').alignment).toBe('evil');
  });
  it('cult vote: evil Cult Leader wins if every good player joins', () => {
    let g = toDay(g0(base), 1);
    g = update(g, (d) => (d.seats[0].alignment = 'evil'));
    const { a, ctx } = dayAction(g, 'cultleader', 'Ana', 'cultleader:vote');
    expect(a.resolve(ctx, ch({ targets: ids(g, 'Dan') }))).toEqual([]);
    expect(a.resolve(ctx, ch({ targets: ids(g, 'Dan', 'Eve') }))).toEqual([expect.objectContaining({ type: 'win', winner: 'evil' })]);
  });
});

describe('Engineer', () => {
  const base: SeatSpec[] = [['Ana', 'engineer'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']];
  it('changes the Demon, keeps alignment, once per game', () => {
    let g = toNight(g0(base), 1);
    g = resolve(g, stepFor(g, 'engineer'), { yes: true, characters: ['vortox'] });
    expect(seat(g, 'Cat').character).toBe('vortox');
    expect(seat(g, 'Cat').alignment).toBe('evil');
    expect(labels(g, 'Ana')).toContain('No Ability');
    g = toNight(g, 2);
    expect(stepFor(g, 'engineer').wakes).toBe('Ability already used');
  });
  it('must name the right number of Minions', () => {
    const g = toNight(g0(base), 1);
    const o = outcome(g, stepFor(g, 'engineer'), { yes: true, characters: ['spy', 'witch'] });
    expect(o.hints.some((h) => /must name that many/.test(h.text))).toBe(true);
    const ok = outcome(g, stepFor(g, 'engineer'), { yes: true, characters: ['witch'] });
    expect(ok.effects).toContainEqual(expect.objectContaining({ type: 'setCharacter', seatId: seat(g, 'Ben').id, character: 'witch' }));
  });
  it('poisoned: use spent, nothing changes', () => {
    const g = toNight(g0([['Ana', 'engineer', { reminders: [['generic', 'Poisoned']] }], ...base.slice(1)]), 1);
    const o = outcome(g, stepFor(g, 'engineer'), { yes: true, characters: ['vortox'] });
    expect(o.effects.some((e) => e.type === 'setCharacter')).toBe(false);
    expect(o.effects.some((e) => e.type === 'reminder' && e.label === 'No Ability')).toBe(true);
  });
});

describe('Farmer', () => {
  it('a good player becomes the Farmer when the Farmer dies at night', () => {
    let g = toNight(g0([['Ana', 'farmer'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 2);
    expect(stepFor(g, 'farmer').wakes).not.toBe(true);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Ana').id, cause: 'demon', by: 'imp', deferred: true }]);
    const st = stepFor(g, 'farmer');
    expect(st.wakes).toBe(true);
    expect(illegal(g, st, 'Ben')).toBe('Evil');
    g = resolve(g, st, { targets: ids(g, 'Eve') });
    expect(seat(g, 'Eve').character).toBe('farmer');
  });
});

describe('Huntsman', () => {
  it('adds the Damsel (+1 Outsider)', () => {
    expect(adjustedDistribution(SCRIPT, 7, ['huntsman']).dist).toMatchObject({ townsfolk: 4, outsider: 1 });
  });
  it('choosing the Damsel turns her into a Townsfolk', () => {
    let g = toNight(g0([['Ana', 'huntsman'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'damsel'], ['Eve', 'empath']]), 1);
    g = resolve(g, stepFor(g, 'huntsman'), { targets: ids(g, 'Dan'), characters: ['chef'] });
    expect(seat(g, 'Dan').character).toBe('chef');
    expect(labels(g, 'Ana')).toContain('No Ability');
  });
  it('declining keeps the ability', () => {
    let g = toNight(g0([['Ana', 'huntsman'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'damsel'], ['Eve', 'empath']]), 1);
    g = toNight(resolve(g, stepFor(g, 'huntsman')), 2);
    expect(stepFor(g, 'huntsman').wakes).toBe(true);
  });
});

describe('Knight / Steward / Noble', () => {
  const base: SeatSpec[] = [['Ana', 'knight'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'steward'], ['Eve', 'noble'], ['Fay', 'monk'], ['Gus', 'chef']];
  it('Knight: not the Demon', () => {
    const g = g0(base);
    const t = setupTask(g, 'knight', 'Ana', 'knight:know', {});
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Cat'), [])).toBe('The Demon');
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Ben'), [])).toBeNull();
    let g2 = setupTask(g, 'knight', 'Ana', 'knight:know', { targets: ids(g, 'Ben', 'Fay') }).apply();
    g2 = toNight(g2, 1);
    expect(info(g2, stepFor(g2, 'knight'))?.headline).toBe('Point to Ben & Fay');
  });
  it('Steward: a good player', () => {
    const g = g0(base);
    const t = setupTask(g, 'steward', 'Dan', 'steward:know', {});
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Ben'), [])).toBe('Evil');
    expect(t.task.choose.playerFilter!(t.ctx, seat(g, 'Dan'), [])).toBe('Not themself');
  });
  it('Noble: exactly one evil', () => {
    const g = g0(base);
    const t = setupTask(g, 'noble', 'Eve', 'noble:know', {});
    const f = t.task.choose.playerFilter!;
    expect(f(t.ctx, seat(g, 'Cat'), [seat(g, 'Ben')])).toBe('Already have the evil player');
    expect(f(t.ctx, seat(g, 'Gus'), [seat(g, 'Fay'), seat(g, 'Ana')])).toBe('Need the evil player');
    const g2 = toNight(g, 1);
    const res = info(g2, stepFor(g2, 'noble'), { targets: ids(g2, 'Ana', 'Fay', 'Gus') });
    expect(res?.caveats?.some((h) => /must be exactly 1/.test(h.text))).toBe(true);
  });
});

describe('Lycanthrope', () => {
  const base: SeatSpec[] = [['Ana', 'lycanthrope'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk', { reminders: [['lycanthrope', 'Faux Paw']] }], ['Eve', 'empath'], ['Fay', 'villageidiot']];
  it('kills a good player and stops the Demon kill', () => {
    const g = toNight(g0(base), 2);
    const o = outcome(g, stepFor(g, 'lycanthrope'), { targets: ids(g, 'Eve') });
    expect(o.effects).toContainEqual(expect.objectContaining({ type: 'kill', seatId: seat(g, 'Eve').id }));
    expect(o.effects).toContainEqual({ type: 'memory', key: 'demon:noKill:night2', value: 'lycanthrope' });
    const g2 = resolve(g, stepFor(g, 'lycanthrope'), { targets: ids(g, 'Eve') });
    const imp = outcome(g2, stepFor(g2, 'imp'), { targets: ids(g2, 'Dan') });
    expect(imp.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(imp.hints.some((h) => /Lycanthrope/.test(h.text))).toBe(true);
  });
  it('Faux Paw and evil players: nothing happens', () => {
    const g = toNight(g0(base), 2);
    expect(outcome(g, stepFor(g, 'lycanthrope'), { targets: ids(g, 'Dan') }).effects).toEqual([]);
    expect(outcome(g, stepFor(g, 'lycanthrope'), { targets: ids(g, 'Ben') }).effects).toEqual([]);
  });
  it('Faux Paw registers evil to other info (Village Idiot)', () => {
    const g = toNight(g0(base), 2);
    expect(info(g, stepFor(g, 'villageidiot'), { targets: ids(g, 'Dan') })?.headline).toMatch(/evil/);
  });
});

describe('Magician & Poppy Grower evil info', () => {
  it('Magician is pointed at during Minion & Demon info', () => {
    const g = toNight(g0([['Ana', 'magician'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']]), 1);
    const r = rulesFor('magician')!.evilInfo!(ctxOf(g, 'magician', 'Ana'), 'minionInfo');
    expect(r[0].text).toMatch(/Ana AND the Demon \(Cat\)/);
  });
  it('Poppy Grower suppresses evil info; reveal when they die', () => {
    let g = toNight(g0([['Ana', 'poppygrower'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']]), 1);
    expect(rulesFor('poppygrower')!.evilInfo!(ctxOf(g, 'poppygrower', 'Ana'), 'demonInfo')[0].level).toBe('rule');
    expect(steps(g).find((s) => s.id === 'MINION_INFO')!.wakes).toMatch(/Poppy Grower/);
    expect(steps(g).find((s) => s.id === 'DEMON_INFO')!.wakes).toMatch(/Poppy Grower/);
    g = toDay(g, 1);
    expect(steps(toNight(g, 2)).find((s) => s.characterId === 'poppygrower')!.wakes).not.toBe(true);
    g = update(g, (d) => kill(d, d.seats[0].id, 'execution'));
    g = toNight(g, 2);
    const st = stepFor(g, 'poppygrower');
    expect(st.wakes).toBe(true);
    expect(info(g, st)?.headline).toMatch(/Cat.*Ben/);
    g = toNight(resolve(g, st), 3);
    expect(stepFor(g, 'poppygrower').wakes).not.toBe(true);
  });
});

describe('Nightwatchman', () => {
  it('once per game; poisoned points elsewhere', () => {
    let g = toNight(g0([['Ana', 'nightwatchman'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(info(g, stepFor(g, 'nightwatchman'), { targets: ids(g, 'Dan') })?.headline).toMatch(/point to Ana/);
    g = toNight(resolve(g, stepFor(g, 'nightwatchman'), { targets: ids(g, 'Dan') }), 2);
    expect(stepFor(g, 'nightwatchman').wakes).toBe('Ability already used');
  });
});

describe('Pixie', () => {
  it('Mad on the Townsfolk; gains ability when they die', () => {
    let g = toNight(g0([['Ana', 'pixie'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    const st = stepFor(g, 'pixie');
    expect(st.action!.choose!.characterPool!(ctxOf(g, 'pixie', 'Ana')).sort()).toEqual(['empath', 'monk']);
    g = resolve(g, st, { characters: ['monk'] });
    expect(labels(g, 'Dan')).toContain('Mad');
    g = toDay(g, 1);
    g = execute(g, seat(g, 'Dan').id);
    const h = deathHints(g, seat(g, 'Dan').id, 'execution').find((x) => x.source === 'pixie')!;
    g = applyEffects(g, h.effects!);
    expect(labels(g, 'Ana')).toContain('Has Ability');
    const gained = stepFor(toNight(g, 2), 'monk', 'Ana');
    expect(gained.via).toBe('pixie');
    expect(gained.wakes).toBe(true);
  });
});

describe('Preacher', () => {
  it('a chosen Minion loses their ability', () => {
    let g = toNight(g0([['Ana', 'preacher'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(info(g, stepFor(g, 'preacher'), { targets: ids(g, 'Ben') })?.cards?.[0].kind).toBe('thisCharacterSelectedYou');
    g = resolve(g, stepFor(g, 'preacher'), { targets: ids(g, 'Ben') });
    expect(labels(g, 'Ben')).toContain('No Ability');
    expect(outcome(g, stepFor(g, 'preacher'), { targets: ids(g, 'Dan') }).effects).toEqual([]);
    expect(stepFor(toNight(g, 2), 'poisoner').wakes).toMatch(/No ability/);
  });
  it('spent "No Ability" markers are not drunkenness', () => {
    const g = g0([['Ana', 'nightwatchman', { reminders: [['nightwatchman', 'No Ability']] }], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]);
    expect(ctxOf(g, 'nightwatchman', 'Ana').h.isDrunkOrPoisoned(seat(g, 'Ana'))).toBe(false);
  });
});

describe('Princess', () => {
  it('nominated & executed on day 1: the Demon does not kill', () => {
    let g = toDay(g0([['Ana', 'princess'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = nominate(g, seat(g, 'Ana').id, seat(g, 'Dan').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ana', 'Ben', 'Cat'));
    g = execute(g, seat(g, 'Dan').id, { nominationId: g.nominations[0].id });
    g = toNight(g, 2);
    const st = stepFor(g, 'princess');
    expect(st.wakes).toBe(true);
    g = resolve(g, st);
    expect(labels(g, 'Cat')).toContain("Doesn't Kill");
    expect(outcome(g, stepFor(g, 'imp'), { targets: ids(g, 'Eve') }).effects.some((e) => e.type === 'kill')).toBe(false);
    g = dawn(g);
    expect(labels(g, 'Cat')).not.toContain("Doesn't Kill");
  });
  it('someone else nominated: nothing', () => {
    let g = toDay(g0([['Ana', 'princess'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = nominate(g, seat(g, 'Eve').id, seat(g, 'Dan').id);
    g = execute(g, seat(g, 'Dan').id);
    expect(stepFor(toNight(g, 2), 'princess').wakes).not.toBe(true);
  });
});

describe('Shugenja', () => {
  it('points to the nearest evil, dead players count', () => {
    const g = toNight(g0([['Ana', 'shugenja'], ['Ben', 'monk', { dead: true }], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'chef'], ['Fay', 'empath']]), 1);
    expect(info(g, stepFor(g, 'shugenja'))?.headline).toBe('Point clockwise');
  });
  it('equidistant: either way', () => {
    const g = toNight(g0([['Ana', 'shugenja'], ['Ben', 'poisoner'], ['Cat', 'monk'], ['Dan', 'chef'], ['Eve', 'imp']]), 1);
    expect(info(g, stepFor(g, 'shugenja'))?.headline).toMatch(/Equidistant/);
  });
});

describe('Village Idiot', () => {
  it('learns alignment; the drunk one gets caveats', () => {
    let g = g0([['Ana', 'villageidiot'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'villageidiot'], ['Eve', 'empath']]);
    g = setupTask(g, 'villageidiot', 'Ana', 'villageidiot:drunk', { targets: ids(g, 'Dan') }).apply();
    g = toNight(g, 1);
    expect(info(g, stepFor(g, 'villageidiot', 'Ana'), { targets: ids(g, 'Ben') })?.headline).toMatch(/evil/);
    expect(info(g, stepFor(g, 'villageidiot', 'Dan'), { targets: ids(g, 'Ben') })?.caveats?.length).toBeGreaterThan(0);
    expect(info(g, stepFor(g, 'villageidiot', 'Ana'), { targets: ids(g, 'Ben') })?.caveats ?? []).toEqual([]);
  });
});

describe('Fisherman & General & High Priestess', () => {
  it('Fisherman once per game', () => {
    let g = toDay(g0([['Ana', 'fisherman'], ['Cat', 'imp']]), 1);
    const { a, ctx } = dayAction(g, 'fisherman', 'Ana', 'fisherman:advice');
    expect(a.available!(ctx)).toBe(true);
    g = applyEffects(g, a.resolve(ctx, ch()));
    expect(a.available!(ctxOf(g, 'fisherman', 'Ana'))).toBe('Already used');
  });
  it('General suggests a read', () => {
    const g = toNight(g0([['Ana', 'general'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(info(g, stepFor(g, 'general'))?.headline).toMatch(/suggested/);
  });
});

describe('Audit additions', () => {
  const evil7: SeatSpec[] = [['Ana', 'engineer'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']];
  it('Engineer creating Legion turns every evil player into Legion', () => {
    const g = toNight(g0(evil7), 1);
    const o = outcome(g, stepFor(g, 'engineer'), { yes: true, characters: ['legion'] });
    const sets = o.effects.filter((e) => e.type === 'setCharacter');
    expect(sets).toEqual(expect.arrayContaining([
      expect.objectContaining({ seatId: seat(g, 'Cat').id, character: 'legion' }),
      expect.objectContaining({ seatId: seat(g, 'Ben').id, character: 'legion' }),
    ]));
  });
  it('Engineer with Legion in play only learns it (jinx), no ability', () => {
    let g = toNight(g0([['Ana', 'engineer'], ['Ben', 'legion'], ['Cat', 'legion'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']]), 1);
    expect(info(g, stepFor(g, 'engineer'))?.cards?.[0]).toMatchObject({ characters: ['legion'] });
    expect(outcome(g, stepFor(g, 'engineer'), { yes: true, characters: ['vortox'] }).effects.some((e) => e.type === 'setCharacter')).toBe(false);
    g = toNight(g, 2);
    expect(stepFor(g, 'engineer').wakes).toMatch(/Legion/);
  });
  it('Poppy Grower reveal: Minions also see the Magician as a Demon', () => {
    let g = toNight(g0([['Ana', 'poppygrower', { dead: true }], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'magician'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']]), 1);
    g = toNight(update(toDay(g, 1), (d) => kill(d, d.seats[0].id, 'execution')), 2);
    const r = info(g, stepFor(g, 'poppygrower'))!;
    expect(r.headline).toMatch(/DEMON → Cat & Dan/);
    expect(r.headline).toMatch(/MINIONS → Ben & Dan/);
  });
  it('King: drunk King warns the Demon may not learn', () => {
    const g = toNight(g0([['Ana', 'king', { reminders: [['generic', 'Poisoned']] }], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(info(g, stepFor(g, 'king'))?.caveats?.some((c) => /Demon may not learn/.test(c.text))).toBe(true);
  });
  it('Banshee that is drunk now gets a warning instead of double votes', () => {
    const g = toDay(g0([['Ana', 'banshee', { dead: true, reminders: [['banshee', 'Has Ability'], ['generic', 'Poisoned']] }], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(standingHints(g).some((h) => h.level === 'warn' && /no double nominations/.test(h.text))).toBe(true);
  });
  it('Faux Paw shows up as a caveat on other info abilities (Empath)', () => {
    const g = toNight(g0([['Ana', 'lycanthrope'], ['Ben', 'empath'], ['Cat', 'monk', { reminders: [['lycanthrope', 'Faux Paw']] }], ['Dan', 'poisoner'], ['Eve', 'imp']]), 1);
    expect(info(g, stepFor(g, 'empath'))?.caveats?.some((c) => /Cat has Faux Paw/.test(c.text))).toBe(true);
  });
  it('Magician jinx with the Vizier: do not point at the Magician', () => {
    const g = toNight(g0([['Ana', 'magician'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'vizier'], ['Eve', 'empath'], ['Fay', 'chef'], ['Gus', 'butler']]), 1);
    expect(rulesFor('magician')!.evilInfo!(ctxOf(g, 'magician', 'Ana'), 'demonInfo')[0].text).toMatch(/Vizier jinx/);
  });
  it('Al-Saahir: Vizier jinx note', () => {
    const g = toDay(g0([['Ana', 'alsaahir'], ['Ben', 'poisoner'], ['Cat', 'imp'], ['Dan', 'vizier'], ['Eve', 'empath']]), 1);
    const { a, ctx } = dayAction(g, 'alsaahir', 'Ana', 'alsaahir:guess');
    expect(a.hints!(ctx, ch({ targets: ids(g, 'Cat', 'Ben') })).some((h) => /Vizier jinx/.test(h.text))).toBe(true);
  });
});

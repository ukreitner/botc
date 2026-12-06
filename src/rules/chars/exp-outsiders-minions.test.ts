import { describe, expect, it } from 'vitest';
import { customScript, game, ids, info, outcome, resolve, seat, stepFor, toDay, toNight, applyEffects, startNight, effects, hints, illegal, type SeatSpec } from '../../test/util';
import { makeCtx } from '../ctx';
import { rulesFor } from '../registry';
import { closeVote, execute, nominate } from '../../engine/game';
import { dayActionsFor, standingHints, voteClosedHints } from '../../engine/hints';
import { adjustedDistribution } from '../../engine/setup';
import { buildNight } from '../../engine/night';
import type { Game } from '../../engine/types';
import type { Effect, Hint } from '../types';

const SCRIPT = customScript([
  'washerwoman', 'empath', 'chef', 'monk', 'soldier', 'slayer', 'virgin', 'mayor', 'fortuneteller', 'investigator', 'huntsman', 'mathematician',
  'damsel', 'golem', 'hatter', 'heretic', 'hermit', 'ogre', 'plaguedoctor', 'politician', 'puzzlemaster', 'snitch', 'zealot', 'recluse', 'drunk',
  'boffin', 'boomdandy', 'fearmonger', 'goblin', 'harpy', 'marionette', 'mezepheles', 'organgrinder', 'psychopath', 'summoner', 'vizier', 'widow', 'wizard', 'wraith', 'xaan', 'spy', 'poisoner', 'baron',
  'imp', 'pukka', 'zombuul',
]);

const mk = (seats: SeatSpec[]) => game(SCRIPT, seats);
const ctxOf = (g: Game, cid: string, who?: string) => makeCtx(g, cid, who ? seat(g, who) : g.seats.find((s) => s.character === cid) ?? null);
const R = (id: string) => rulesFor(id)!;
const dayAction = (id: string, actionId: string) => R(id).day!.find((d) => d.id === actionId)!;
const ch = (targets: string[] = [], extra: Record<string, unknown> = {}) => ({ targets, characters: [], ...extra });
const wins = (hs: Hint[]) => hs.flatMap((h) => h.effects ?? []).filter((e): e is Extract<Effect, { type: 'win' }> => e.type === 'win');

describe('Damsel', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'damsel'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'empath'], ['Gus', 'mayor']];

  it('Minions learn a Damsel is in play', () => {
    const g = toNight(mk(base), 1);
    expect(R('damsel').evilInfo!(ctxOf(g, 'damsel'), 'minionInfo')[0].text).toMatch(/show each Minion the Damsel/);
    expect(stepFor(g, 'damsel').wakes).not.toBe(true);
  });

  it('a correct Minion guess makes good lose; one guess only', () => {
    const g = toDay(mk(base), 1);
    const act = dayAction('damsel', 'damsel-guess');
    const effs = act.resolve(ctxOf(g, 'damsel'), ch(ids(g, 'Ben')));
    expect(effs).toContainEqual({ type: 'win', winner: 'evil', reason: expect.any(String) });
    const g2 = applyEffects(g, act.resolve(ctxOf(g, 'damsel'), ch(ids(g, 'Dan'))));
    expect(g2.phase.kind).toBe('day');
    expect(act.available!(ctxOf(g2, 'damsel'))).toMatch(/already/);
  });

  it('Spy in play poisons the Damsel (jinx)', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'damsel'], ['Cat', 'spy'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'empath'], ['Gus', 'mayor']]), 1);
    const act = dayAction('damsel', 'damsel-guess');
    expect(act.resolve(ctxOf(g, 'damsel'), ch(ids(g, 'Ben'))).some((e) => e.type === 'win')).toBe(false);
    expect(act.hints!(ctxOf(g, 'damsel'), ch(ids(g, 'Ben')))[0].text).toMatch(/Spy/);
  });

  it('wakes only when the Huntsman chose them, and becomes a Townsfolk', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'damsel'], ['Cat', 'baron'], ['Dan', 'huntsman'], ['Eve', 'monk'], ['Fay', 'empath'], ['Gus', 'mayor']]), 2);
    expect(stepFor(g, 'damsel').wakes).toMatch(/Huntsman/);
    g = { ...g, memory: { ...g.memory, 'choice:huntsman:night2': ch(ids(g, 'Ben')) } };
    expect(stepFor(g, 'damsel').wakes).toBe(true);
    g = resolve(g, stepFor(g, 'damsel'), { characters: ['washerwoman'] });
    expect(seat(g, 'Ben').character).toBe('washerwoman');
  });
});

describe('Golem', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'golem'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'recluse']];
  it('kills a non-Demon nominee, once', () => {
    const g = toDay(mk(base), 1);
    const hs = R('golem').onNominate!(ctxOf(g, 'golem'), seat(g, 'Ben').id, seat(g, 'Dan').id);
    const kill = hs.flatMap((h) => h.effects ?? []).find((e) => e.type === 'kill');
    expect(kill).toMatchObject({ seatId: seat(g, 'Dan').id, cause: 'day' });
    const g2 = applyEffects(g, hs.flatMap((h) => h.effects ?? []));
    expect(seat(g2, 'Dan').dead).toBe(true);
    expect(R('golem').onNominate!(ctxOf(g2, 'golem'), seat(g2, 'Ben').id, seat(g2, 'Eve').id)[0].text).toMatch(/may not nominate again/);
  });
  it('the Demon survives; the Recluse may register as the Demon', () => {
    const g = toDay(mk(base), 1);
    const hs = R('golem').onNominate!(ctxOf(g, 'golem'), seat(g, 'Ben').id, seat(g, 'Ana').id);
    expect(hs.flatMap((h) => h.effects ?? []).some((e) => e.type === 'kill')).toBe(false);
    const rh = R('golem').onNominate!(ctxOf(g, 'golem'), seat(g, 'Ben').id, seat(g, 'Fay').id);
    expect(rh.some((h) => /Recluse/.test(h.text))).toBe(true);
  });
  it('a poisoned Golem kills nobody but spends the nomination', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'golem', { reminders: [['poisoner', 'Poisoned']] }], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    const effs = R('golem').onNominate!(ctxOf(g, 'golem'), seat(g, 'Ben').id, seat(g, 'Dan').id).flatMap((h) => h.effects ?? []);
    expect(effs.map((e) => e.type)).toEqual(['reminder']);
  });
});

describe('Hatter', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'hatter'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'poisoner'], ['Gus', 'mayor']];
  it('wakes only after the Hatter died; evil players swap within their team', () => {
    let g = toNight(mk(base), 2);
    expect(stepFor(g, 'hatter').wakes).toMatch(/did not die/);
    g = toDay(mk(base), 1);
    g = execute(g, seat(g, 'Ben').id);
    g = startNight(g);
    const st = stepFor(g, 'hatter');
    expect(st.wakes).toBe(true);
    expect(illegal(g, st, 'Dan')).toBe('Not a Minion or Demon');
    const dup = hints(g, st, { targets: ids(g, 'Cat'), characters: ['poisoner'] });
    expect(dup.some((h) => /Two players would be the Poisoner/.test(h.text))).toBe(true);
    const wrongTeam = hints(g, st, { targets: ids(g, 'Cat'), characters: ['pukka'] });
    expect(wrongTeam.some((h) => /must pick a minion/.test(h.text))).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Cat', 'Ana'), characters: ['spy', 'pukka'] });
    expect(seat(g, 'Cat').character).toBe('spy');
    expect(seat(g, 'Ana').character).toBe('pukka');
    expect(seat(g, 'Ana').alignment).toBe('evil');
  });
  it('ignores a pick from the wrong team (the Demon cannot become a Minion)', () => {
    let g = toDay(mk(base), 1);
    g = startNight(execute(g, seat(g, 'Ben').id));
    g = resolve(g, stepFor(g, 'hatter'), { targets: ids(g, 'Ana', 'Cat'), characters: ['spy', 'pukka'] });
    expect(seat(g, 'Ana').character).toBe('imp');
    expect(seat(g, 'Cat').character).toBe('baron');
  });
});

describe('Heretic', () => {
  it('inverts the generic win (modifyWin)', () => {
    const g = toDay(mk([['Ana', 'imp', { dead: true }], ['Ben', 'heretic'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    const w = wins(standingHints(g));
    expect(w).toHaveLength(1);
    expect(w[0].winner).toBe('evil');
  });
  it('is suppressed when poisoned; flags setup jinxes', () => {
    const g = toDay(mk([['Ana', 'imp', { dead: true }], ['Ben', 'heretic', { reminders: [['poisoner', 'Poisoned']] }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    expect(wins(standingHints(g)).map((x) => x.winner)).toEqual(['good']);
    expect(wins(R('heretic').check!(ctxOf(g, 'heretic')))).toEqual([]);
    const s = mk([['Ana', 'imp'], ['Ben', 'heretic'], ['Cat', 'spy'], ['Dan', 'chef'], ['Eve', 'monk']]);
    expect(R('heretic').check!(ctxOf(s, 'heretic'))[0].text).toMatch(/Spy/);
  });
});

describe('Ogre', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'ogre', { reminders: [['poisoner', 'Poisoned']] }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'recluse'], ['Fay', 'monk'], ['Gus', 'mayor']];
  it('becomes the chosen player’s alignment, even if poisoned', () => {
    let g = toNight(mk(base), 1);
    const st = stepFor(g, 'ogre');
    expect(illegal(g, st, 'Ben')).toBe('Not themself');
    g = resolve(g, st, { targets: ids(g, 'Cat') });
    expect(seat(g, 'Ben').alignment).toBe('evil');
    expect(seat(g, 'Cat').reminders.map((r) => r.label)).toContain('Friend');
    g = toNight(g, 2);
    expect(stepFor(g, 'ogre').wakes).toMatch(/Already/);
  });
  it('stays good choosing a good player; Recluse jinx is offered', () => {
    const g = toNight(mk(base), 1);
    const g2 = resolve(g, stepFor(g, 'ogre'), { targets: ids(g, 'Dan') });
    expect(seat(g2, 'Ben').alignment).toBe('good');
    expect(hints(g, stepFor(g, 'ogre'), { targets: ids(g, 'Eve') }).some((h) => /learns it/.test(h.text))).toBe(true);
  });
});

describe('Plague Doctor', () => {
  it('when dead, the Storyteller gains a Minion ability once', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'plaguedoctor', { dead: true }], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    const st = stepFor(g, 'plaguedoctor');
    expect(st.wakes).toBe(true);
    expect(hints(g, st, { characters: ['spy'] }).some((h) => /a Minion gains it/.test(h.text))).toBe(true);
    g = resolve(g, st, { characters: ['spy'] });
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toContain('Storyteller Ability');
    g = toNight(g, 3);
    expect(stepFor(g, 'plaguedoctor').wakes).toMatch(/Already/);
  });
  it('does not wake while alive', () => {
    const g = toNight(mk([['Ana', 'imp'], ['Ben', 'plaguedoctor'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    expect(stepFor(g, 'plaguedoctor').wakes).not.toBe(true);
  });
});

describe('Puzzlemaster', () => {
  it('setup marks a drunk player; the guess points at the Demon or a non-Demon', () => {
    let g = mk([['Ana', 'imp'], ['Ben', 'puzzlemaster'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]);
    const task = R('puzzlemaster').setup![0];
    expect(task.done!(ctxOf(g, 'puzzlemaster'))).toBe(false);
    g = applyEffects(g, task.resolve(ctxOf(g, 'puzzlemaster'), ch(ids(g, 'Dan'))));
    expect(task.done!(ctxOf(g, 'puzzlemaster'))).toBe(true);
    expect(makeCtx(g, 'chef', seat(g, 'Dan')).h.isDrunkOrPoisoned(seat(g, 'Dan'))).toBe(true);
    g = toDay(g, 1);
    const act = dayAction('puzzlemaster', 'puzzlemaster-guess');
    expect(act.hints!(ctxOf(g, 'puzzlemaster'), ch(ids(g, 'Dan')))[0].text).toMatch(/Demon is Ana/);
    const wrong = act.hints!(ctxOf(g, 'puzzlemaster'), ch(ids(g, 'Eve')))[0].text;
    expect(wrong).toMatch(/NOT the Demon/);
    expect(wrong).not.toMatch(/e\.g\. Ana/);
    g = applyEffects(g, act.resolve(ctxOf(g, 'puzzlemaster'), ch(ids(g, 'Eve'))));
    expect(act.available!(ctxOf(g, 'puzzlemaster'))).toMatch(/Already/);
  });
});

describe('Snitch', () => {
  it('each Minion (not the Marionette) gets 3 bluffs, once', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'marionette', { perceived: 'empath' }], ['Cat', 'baron'], ['Dan', 'snitch'], ['Eve', 'poisoner'], ['Fay', 'monk'], ['Gus', 'chef']]), 1);
    const st = stepFor(g, 'snitch');
    const inf = info(g, st)!;
    expect(inf.cards!.length).toBe(2);
    for (const c of inf.cards!) {
      expect(c.characters!.length).toBe(3);
      expect(c.characters).not.toContain('empath');
    }
    expect(inf.headline).not.toMatch(/Ben/);
    expect(R('snitch').evilInfo!(ctxOf(g, 'snitch'), 'demonInfo')[0].text).toMatch(/extra/);
    g = resolve(g, st);
    g = toNight(g, 2);
    expect(stepFor(g, 'snitch').wakes).toMatch(/owed/);
  });
});

describe('Zealot', () => {
  it('must vote with 5+ alive', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'zealot'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    expect(R('zealot').onNominate!(ctxOf(g, 'zealot'), '', '')[0].text).toMatch(/MUST vote/);
    const g2 = mk([['Ana', 'imp'], ['Ben', 'zealot'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk', { dead: true }]]);
    expect(R('zealot').onNominate!(ctxOf(g2, 'zealot'), '', '')).toEqual([]);
  });
  it('flags a closed vote the Zealot skipped', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'zealot'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    g = nominate(g, seat(g, 'Dan').id, seat(g, 'Ana').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Dan'));
    expect(voteClosedHints(g, g.nominations[0].id).map((h) => h.text).join()).toMatch(/Ben \(Zealot\) did not vote/);
    g = nominate(g, seat(g, 'Dan').id, seat(g, 'Cat').id);
    g = closeVote(g, g.nominations[1].id, ids(g, 'Ben'));
    expect(voteClosedHints(g, g.nominations[1].id)).toEqual([]);
  });
});

describe('Boffin', () => {
  it('the Demon gets a not-in-play good ability (never Drunk/Heretic/Ogre/Politician)', () => {
    let g = mk([['Ana', 'imp'], ['Ben', 'boffin'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]);
    const task = R('boffin').setup![0];
    const pool = task.choose.characterPool!(ctxOf(g, 'boffin'));
    for (const banned of ['drunk', 'heretic', 'ogre', 'politician', 'chef']) expect(pool).not.toContain(banned);
    expect(pool).toContain('slayer');
    g = applyEffects(g, task.resolve(ctxOf(g, 'boffin'), { targets: [], characters: ['slayer'] }));
    expect(seat(g, 'Ana').reminders.map((r) => r.label)).toContain('Demon Has This Ability');
    g = toNight(g, 1);
    expect(info(g, stepFor(g, 'boffin'))!.headline).toMatch(/Slayer/);
  });

  it('the Demon runs the gained ability (night steps & day actions) while the Boffin is alive and sober', () => {
    let g = mk([['Ana', 'imp'], ['Ben', 'boffin'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]);
    g = applyEffects(g, R('boffin').setup![0].resolve(ctxOf(g, 'boffin'), { targets: [], characters: ['fortuneteller'] }));
    g = toNight(g, 2);
    const st = stepFor(g, 'fortuneteller', 'Ana');
    expect(st.via).toBe('imp');
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Ben').id, source: 'poisoner', label: 'Poisoned' }]);
    expect(buildNight(g).some((x) => x.characterId === 'fortuneteller')).toBe(false);
    let d = mk([['Ana', 'imp'], ['Ben', 'boffin'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]);
    d = applyEffects(d, R('boffin').setup![0].resolve(ctxOf(d, 'boffin'), { targets: [], characters: ['slayer'] }));
    d = toDay(d, 1);
    expect(dayActionsFor(d, seat(d, 'Ana')).map((a) => a.characterId)).toEqual(['slayer']);
  });
});

describe('Boomdandy', () => {
  it('execution: all but 3 die, then the countdown', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'boomdandy'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'mayor'], ['Gus', 'soldier']]), 1);
    const exp = dayAction('boomdandy', 'boomdandy-explode');
    expect(exp.available!(ctxOf(g, 'boomdandy'))).toMatch(/Only after/);
    g = execute(g, seat(g, 'Ben').id);
    expect(R('boomdandy').onExecute!(ctxOf(g, 'boomdandy'), seat(g, 'Ben').id)[0].text).toMatch(/all but 3/);
    expect(exp.available!(ctxOf(g, 'boomdandy'))).toBe(true);
    g = applyEffects(g, exp.resolve(ctxOf(g, 'boomdandy'), ch(ids(g, 'Ana', 'Cat', 'Dan'))));
    expect(g.seats.filter((s) => !s.dead).map((s) => s.name)).toEqual(['Ana', 'Cat', 'Dan']);
    const cd = dayAction('boomdandy', 'boomdandy-countdown');
    expect(cd.available!(ctxOf(g, 'boomdandy'))).toBe(true);
    g = applyEffects(g, cd.resolve(ctxOf(g, 'boomdandy'), ch(ids(g, 'Ana'))));
    expect(seat(g, 'Ana').dead).toBe(true);
  });
});

describe('Fearmonger', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'fearmonger'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath'], ['Fay', 'mayor'], ['Gus', 'soldier']];
  it('moves Fear, announces only on change; nominate+execute → that team loses', () => {
    let g = toNight(mk(base), 1);
    expect(hints(g, stepFor(g, 'fearmonger'), { targets: ids(g, 'Cat') }).some((h) => /Announce/.test(h.text))).toBe(true);
    g = resolve(g, stepFor(g, 'fearmonger'), { targets: ids(g, 'Cat') });
    g = toNight(g, 2);
    expect(hints(g, stepFor(g, 'fearmonger'), { targets: ids(g, 'Cat') }).some((h) => /no announcement/.test(h.text))).toBe(true);
    g = toDay(g, 2);
    g = nominate(g, seat(g, 'Ben').id, seat(g, 'Cat').id);
    g = execute(g, seat(g, 'Cat').id, { dies: false });
    expect(wins(R('fearmonger').onExecute!(ctxOf(g, 'fearmonger'), seat(g, 'Cat').id))[0].winner).toBe('evil');
  });
  it('someone else nominating does not trigger it', () => {
    let g = toNight(mk(base), 1);
    g = resolve(g, stepFor(g, 'fearmonger'), { targets: ids(g, 'Cat') });
    g = toDay(g, 1);
    g = nominate(g, seat(g, 'Dan').id, seat(g, 'Cat').id);
    expect(R('fearmonger').onExecute!(ctxOf(g, 'fearmonger'), seat(g, 'Cat').id)).toEqual([]);
  });
});

describe('Goblin', () => {
  it('claimed when nominated & executed → their team wins; Claimed expires at dusk', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'goblin'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    const nh = R('goblin').onNominate!(ctxOf(g, 'goblin'), seat(g, 'Cat').id, seat(g, 'Ben').id);
    g = applyEffects(g, nh[0].effects!);
    expect(wins(R('goblin').onExecute!(ctxOf(g, 'goblin'), seat(g, 'Ben').id))[0].winner).toBe('evil');
    g = startNight(g);
    expect(seat(g, 'Ben').reminders).toEqual([]);
  });
});

describe('Harpy', () => {
  it('marks Mad and 2nd, wakes the 1st; marks clear at dusk', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'harpy'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    const st = stepFor(g, 'harpy');
    expect(info(g, st, { targets: ids(g, 'Cat', 'Dan') })!.headline).toMatch(/Wake Cat.*point at Dan/);
    g = resolve(g, st, { targets: ids(g, 'Cat', 'Dan') });
    expect(seat(g, 'Cat').reminders.map((r) => r.label)).toEqual(['Mad']);
    expect(seat(g, 'Dan').reminders.map((r) => r.label)).toEqual(['2nd']);
    // the madness card is recorded as shown to Cat (not the Harpy)
    expect(g.shown.some((x) => x.seatId === seat(g, 'Cat').id && x.card.kind === 'thisCharacterSelectedYou')).toBe(true);
    g = toDay(g, 1);
    const k = dayAction('harpy', 'harpy-kill');
    expect(k.available!(ctxOf(g, 'harpy'))).toBe(true);
    expect(k.choose!.playerFilter!(ctxOf(g, 'harpy'), seat(g, 'Eve'), [])).toMatch(/Not marked/);
    g = startNight(g);
    expect(seat(g, 'Cat').reminders).toEqual([]);
  });
});

describe('Marionette', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'marionette', { perceived: 'empath' }], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'baron'], ['Fay', 'mayor'], ['Gus', 'soldier']];
  it('thinks they are a good character; the Demon learns them', () => {
    const g = toNight(mk(base), 1);
    const pool = R('marionette').perceivedPool!(ctxOf(g, 'marionette'));
    expect(pool).toContain('fortuneteller');
    expect(pool).not.toContain('chef');
    expect(pool).not.toContain('drunk');
    const st = stepFor(g, 'marionette', 'Ben');
    expect(info(g, st)!.headline).toMatch(/Wake Ana.*point at Ben/);
    expect(R('marionette').evilInfo!(ctxOf(g, 'marionette'), 'minionInfo')[0].text).toMatch(/Do NOT wake Ben/);
    // Their perceived Empath step does nothing and counts as impaired.
    const emp = stepFor(g, 'empath', 'Ben');
    expect(emp.perceivedOnly).toBe(true);
    expect(outcome(g, emp).suppressed).toBeTruthy();
    expect(info(g, emp)!.caveats!.length).toBeGreaterThan(0);
  });
  it('setup: must neighbour the Demon; swap moves the token', () => {
    let g = mk([['Ana', 'imp'], ['Ben', 'chef'], ['Cat', 'marionette', { perceived: 'empath' }], ['Dan', 'monk'], ['Eve', 'baron']]);
    const task = R('marionette').setup![0];
    const c = ctxOf(g, 'marionette');
    expect(task.done!(c)).toBe(false);
    expect(R('marionette').check!(c)[0].text).toMatch(/next to the Demon/);
    expect(task.choose.playerFilter!(c, seat(g, 'Dan'), [])).toMatch(/Not next/);
    expect(task.choose.playerFilter!(c, seat(g, 'Ben'), [])).toBeNull();
    g = applyEffects(g, task.resolve(c, { targets: ids(g, 'Ben'), characters: ['empath'] }));
    expect(seat(g, 'Ben')).toMatchObject({ character: 'marionette', perceived: 'empath', alignment: 'evil' });
    expect(seat(g, 'Cat')).toMatchObject({ character: 'chef', alignment: 'good' });
    expect(task.done!(ctxOf(g, 'marionette'))).toBe(true);
  });
});

describe('Mezepheles', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'mezepheles'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']];
  it('first good player to say the word turns evil that night', () => {
    let g = toNight(mk(base), 1);
    expect(stepFor(g, 'mezepheles').action!.choose!.text!.prompt).toMatch(/secret word/);
    g = resolve(g, stepFor(g, 'mezepheles'), { note: 'banana' });
    expect(g.memory['mezepheles:word']).toBe('banana');
    g = toNight(g, 2);
    expect(stepFor(g, 'mezepheles').wakes).toMatch(/said/);
    g = toDay(mk(base), 1);
    const act = dayAction('mezepheles', 'mezepheles-word');
    expect(act.choose!.playerFilter!(ctxOf(g, 'mezepheles'), seat(g, 'Ana'), [])).toBe('Not good');
    g = applyEffects(g, act.resolve(ctxOf(g, 'mezepheles'), ch(ids(g, 'Cat'))));
    g = startNight(g);
    g = resolve(g, stepFor(g, 'mezepheles'));
    expect(seat(g, 'Cat').alignment).toBe('evil');
    expect(g.shown.find((x) => x.seatId === seat(g, 'Cat').id)?.card.kind).toBe('youAreEvil');
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toContain('No Ability');
  });
  it('poisoned: the player stays good but the ability is used', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'mezepheles', { reminders: [['widow', 'Poisoned']] }], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = applyEffects(g, dayAction('mezepheles', 'mezepheles-word').resolve(ctxOf(g, 'mezepheles'), ch(ids(g, 'Cat'))));
    g = startNight(g);
    g = resolve(g, stepFor(g, 'mezepheles'));
    expect(seat(g, 'Cat').alignment).toBe('good');
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toContain('No Ability');
  });
});

describe('Organ Grinder', () => {
  it('nod = drunk until dusk; sober = secret votes', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'organgrinder'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = resolve(g, stepFor(g, 'organgrinder'), { yes: true });
    g = toDay(g, 1);
    expect(R('organgrinder').onNominate!(ctxOf(g, 'organgrinder'), '', '')).toEqual([]);
    g = toNight(g, 2);
    expect(seat(g, 'Ben').reminders).toEqual([]);
    g = resolve(g, stepFor(g, 'organgrinder'), { yes: false });
    g = toDay(g, 2);
    expect(R('organgrinder').onNominate!(ctxOf(g, 'organgrinder'), '', '')[0].text).toMatch(/eyes closed/);
  });
  it('after a secret vote, offers to move About To Die to the leader', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'organgrinder'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = nominate(g, seat(g, 'Cat').id, seat(g, 'Dan').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ana', 'Ben', 'Cat'));
    const h = voteClosedHints(g, g.nominations[0].id);
    expect(h[0].text).toMatch(/secret/);
    g = applyEffects(g, h.find((x) => x.action)!.effects!);
    expect(seat(g, 'Dan').reminders.map((r) => r.label)).toEqual(['About To Die']);
  });
});

describe('Psychopath', () => {
  it('day kill before nominations; roshambo on execution', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'psychopath'], ['Cat', 'chef'], ['Dan', 'soldier'], ['Eve', 'empath']]), 1);
    const act = dayAction('psychopath', 'psychopath-kill');
    expect(act.available!(ctxOf(g, 'psychopath'))).toBe(true);
    g = applyEffects(g, act.resolve(ctxOf(g, 'psychopath'), ch(ids(g, 'Cat'))));
    expect(seat(g, 'Cat').dead).toBe(true);
    expect(act.available!(ctxOf(g, 'psychopath'))).toMatch(/today/);
    g = nominate(g, seat(g, 'Eve').id, seat(g, 'Ben').id);
    g = execute(g, seat(g, 'Ben').id);
    const h = R('psychopath').onExecute!(ctxOf(g, 'psychopath'), seat(g, 'Ben').id)[0];
    expect(h.text).toMatch(/roshambo with Eve/);
    g = applyEffects(g, h.effects!);
    expect(seat(g, 'Ben').dead).toBe(false);
  });
  it('unavailable once nominations start', () => {
    let g = toDay(mk([['Ana', 'imp'], ['Ben', 'psychopath'], ['Cat', 'chef'], ['Dan', 'soldier'], ['Eve', 'empath']]), 1);
    g = nominate(g, seat(g, 'Cat').id, seat(g, 'Dan').id);
    expect(dayAction('psychopath', 'psychopath-kill').available!(ctxOf(g, 'psychopath'))).toMatch(/Nominations/);
  });
});

describe('Summoner', () => {
  const base: SeatSpec[] = [['Ana', 'chef'], ['Ben', 'summoner'], ['Cat', 'monk'], ['Dan', 'soldier'], ['Eve', 'empath'], ['Fay', 'mayor'], ['Gus', 'slayer']];
  it('skips Demon info on night 1 (no Demon yet)', () => {
    const g = toNight(mk(base), 1);
    expect(buildNight(g).find((s) => s.id === 'DEMON_INFO')!.wakes).toMatch(/Summoner/);
  });
  it('[No Demon]: the Demon becomes a Townsfolk', () => {
    const { dist } = adjustedDistribution(SCRIPT, 7, ['summoner']);
    expect(dist).toEqual({ townsfolk: 6, outsider: 0, minion: 1, demon: 0 });
  });
  it('bluffs night 1, Demon on night 3', () => {
    let g = toNight(mk(base), 1);
    expect(info(g, stepFor(g, 'summoner'))!.cards![0].characters!.length).toBe(3);
    g = resolve(g, stepFor(g, 'summoner'));
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Night 1']);
    g = toNight(g, 2);
    g = resolve(g, stepFor(g, 'summoner'));
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Night 2']);
    g = toNight(g, 3);
    g = resolve(g, stepFor(g, 'summoner'), { targets: ids(g, 'Cat'), characters: ['imp'] });
    expect(seat(g, 'Cat')).toMatchObject({ character: 'imp', alignment: 'evil' });
    expect(buildNight(g).find((s) => s.characterId === 'imp')).toBeTruthy();
    g = toNight(g, 4);
    expect(stepFor(g, 'summoner').wakes).toMatch(/Already/);
  });
  it('good wins if the Summoner dies first, or is poisoned on night 3', () => {
    let g = toDay(mk(base), 1);
    expect(wins(R('summoner').onDeath!(ctxOf(g, 'summoner'), seat(g, 'Ben').id, 'execution'))[0].winner).toBe('good');
    g = toNight(mk([['Ana', 'chef'], ['Ben', 'summoner', { reminders: [['widow', 'Poisoned']] }], ['Cat', 'monk'], ['Dan', 'soldier'], ['Eve', 'empath']]), 3);
    const st = stepFor(g, 'summoner');
    expect(wins(hints(g, st, { targets: ids(g, 'Cat'), characters: ['imp'] }))[0].winner).toBe('good');
    expect(effects(g, st, { targets: ids(g, 'Cat'), characters: ['imp'] }).some((e) => e.type === 'setCharacter')).toBe(false);
  });
  it('gets the bluffs chosen at setup; good wins on day 3 if no Demon was summoned', () => {
    let g = toNight({ ...mk(base), bluffs: ['washerwoman', 'investigator', 'saint'] }, 1);
    expect(info(g, stepFor(g, 'summoner'))!.cards![0].characters).toEqual(['washerwoman', 'investigator', 'saint']);
    g = toDay(g, 3);
    expect(wins(R('summoner').check!(ctxOf(g, 'summoner')))[0].winner).toBe('good');
  });
});

describe('Vizier', () => {
  const base: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'vizier'], ['Cat', 'chef'], ['Dan', 'soldier'], ['Eve', 'empath'], ['Fay', 'mayor']];
  it('cannot die during the day', () => {
    const g = toDay(mk(base), 1);
    expect(R('vizier').protects!(ctxOf(g, 'vizier'), seat(g, 'Ben'), 'execution', '')).toMatch(/cannot die/);
    expect(R('vizier').protects!(ctxOf(g, 'vizier'), seat(g, 'Ben'), 'demon', '')).toBeNull();
  });
  it('may execute a nominee any good player voted for, regardless of threshold', () => {
    let g = toDay(mk(base), 1);
    const act = dayAction('vizier', 'vizier-execute');
    expect(act.available!(ctxOf(g, 'vizier'))).toMatch(/No vote/);
    g = nominate(g, seat(g, 'Ana').id, seat(g, 'Cat').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ben'));
    expect(act.available!(ctxOf(g, 'vizier'))).toMatch(/No vote/); // only the (evil) Vizier voted
    g = nominate(g, seat(g, 'Ana').id, seat(g, 'Dan').id);
    g = closeVote(g, g.nominations[1].id, ids(g, 'Eve'));
    expect(act.available!(ctxOf(g, 'vizier'))).toBe(true);
    expect(act.choose!.playerFilter!(ctxOf(g, 'vizier'), seat(g, 'Cat'), [])).toMatch(/No good/);
    expect(act.choose!.playerFilter!(ctxOf(g, 'vizier'), seat(g, 'Dan'), [])).toBeNull();
    // executing records the day's execution
    g = applyEffects(g, act.resolve(ctxOf(g, 'vizier'), ch(ids(g, 'Dan'))));
    expect(seat(g, 'Dan').dead).toBe(true);
    expect(g.executions).toEqual([{ day: 1, seatId: seat(g, 'Dan').id, died: true, nominationId: g.nominations[1].id }]);
    expect(act.available!(ctxOf(g, 'vizier'))).toMatch(/Already an execution/);
  });
  it('offers the immediate execution once a good player voted', () => {
    let g = toDay(mk(base), 1);
    g = nominate(g, seat(g, 'Ana').id, seat(g, 'Cat').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ben'));
    expect(voteClosedHints(g, g.nominations[0].id)).toEqual([]);
    g = nominate(g, seat(g, 'Ana').id, seat(g, 'Dan').id);
    g = closeVote(g, g.nominations[1].id, ids(g, 'Eve'));
    const h = voteClosedHints(g, g.nominations[1].id).find((x) => x.action)!;
    expect(h.effects).toEqual([{ type: 'execute', seatId: seat(g, 'Dan').id, by: 'vizier', nominationId: g.nominations[1].id }]);
  });
});

describe('Widow', () => {
  it('poisons a player and a good player learns a Widow is in play', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'widow'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    const st = stepFor(g, 'widow');
    expect(illegal(g, st, 'Ana', ['Cat'])).toMatch(/good/);
    g = resolve(g, st, { targets: ids(g, 'Cat', 'Dan') });
    expect(seat(g, 'Cat').reminders.map((r) => r.label)).toEqual(['Poisoned']);
    expect(seat(g, 'Dan').reminders.map((r) => r.label)).toEqual(['Know']);
    expect(makeCtx(g, 'widow').h.shownTo(seat(g, 'Dan').id, 1)[0].characters).toEqual(['widow']);
    g = toNight(g, 2);
    expect(stepFor(g, 'widow').wakes).toMatch(/Already/);
    expect(seat(g, 'Cat').reminders.map((r) => r.label)).toEqual(['Poisoned']); // lasts
    const dh = R('widow').onDeath!(ctxOf(g, 'widow'), seat(g, 'Ben').id, 'execution');
    expect(dh[0].effects).toContainEqual({ type: 'removeReminder', source: 'widow', label: 'Poisoned' });
  });
});

describe('Widow & Poppy Grower', () => {
  it('does not show the Grimoire while the Poppy Grower has their ability (jinx)', () => {
    const g = toNight(game('all', [['Ana', 'imp'], ['Ben', 'widow'], ['Cat', 'poppygrower'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(info(g, stepFor(g, 'widow'), { targets: ids(g, 'Dan', 'Eve') })?.headline).toMatch(/Do NOT show the Grimoire/);
  });
});

describe('Wizard & Wraith', () => {
  it('only a granted wish spends the Wizard', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'wizard'], ['Cat', 'wraith'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    g = resolve(g, stepFor(g, 'wizard'), { yes: false });
    g = toNight(g, 2);
    expect(stepFor(g, 'wizard').wakes).toBe(true);
    g = resolve(g, stepFor(g, 'wizard'), { yes: true });
    g = toNight(g, 3);
    expect(stepFor(g, 'wizard').wakes).toMatch(/granted/);
    expect(info(g, stepFor(g, 'wraith'))!.headline).toMatch(/Cat/);
  });
});

describe('Xaan', () => {
  it('X = Outsiders at setup; on night X the Xaan is marked', () => {
    let g = mk([['Ana', 'imp'], ['Ben', 'xaan'], ['Cat', 'recluse'], ['Dan', 'drunk'], ['Eve', 'empath'], ['Fay', 'monk'], ['Gus', 'chef']]);
    const task = R('xaan').setup![0];
    g = applyEffects(g, task.resolve(ctxOf(g, 'xaan'), ch()));
    expect(g.memory['xaan:x']).toBe(2);
    g = toNight(g, 1);
    g = resolve(g, stepFor(g, 'xaan'));
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Night 1']);
    g = toNight(g, 2);
    expect(info(g, stepFor(g, 'xaan'))!.headline).toMatch(/ALL Townsfolk/);
    expect(hints(g, stepFor(g, 'xaan'))[0].text).toMatch(/Eve, Fay, Gus/);
    g = resolve(g, stepFor(g, 'xaan'));
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['X']);
    // Night X: every Townsfolk counts as poisoned (info caveats), Outsiders don't.
    expect(makeCtx(g, 'empath').h.isDrunkOrPoisoned(seat(g, 'Eve'))).toBe(true);
    expect(makeCtx(g, 'recluse').h.isDrunkOrPoisoned(seat(g, 'Cat'))).toBe(false);
    g = toNight(g, 3);
    expect(seat(g, 'Ben').reminders).toEqual([]);
    expect(stepFor(g, 'xaan').wakes).toMatch(/passed/);
  });
});

describe('Audit additions', () => {
  it('Hermit acts as every Outsider on the script (not Drunk/Lunatic/Hermit)', () => {
    const g = mk([['Ana', 'imp'], ['Ben', 'hermit'], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]);
    const acts = R('hermit').actsAs!(ctxOf(g, 'hermit'));
    expect(acts).toEqual(expect.arrayContaining(['golem', 'zealot', 'damsel', 'puzzlemaster', 'recluse']));
    expect(acts).not.toContain('hermit');
    expect(acts).not.toContain('drunk');
    // The Hermit gets the Golem's day-time nomination hook.
    const g2 = toDay(g, 1);
    expect(dayActionsFor(g2, seat(g2, 'Ben')).some((d) => d.action.id === 'damsel-guess')).toBe(true);
  });

  it('Politician only comments when a basic win is pending against their team', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'politician', { dead: true }], ['Cat', 'chef', { dead: true }], ['Dan', 'monk']]), 2);
    expect(R('politician').check!(ctxOf(g, 'politician'))[0].text).toMatch(/most responsible/);
  });

  it('Zealot drunk or poisoned: not obliged to vote', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'zealot', { reminders: [['poisoner', 'Poisoned']] }], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    expect(R('zealot').onNominate!(ctxOf(g, 'zealot'), '', '')[0].text).toMatch(/need not vote/);
  });

  it('Plague Doctor who died poisoned gives the Storyteller nothing', () => {
    let g = toNight(mk([['Ana', 'imp'], ['Ben', 'plaguedoctor', { dead: true, reminders: [['puzzlemaster', 'Drunk']] }], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    const st = stepFor(g, 'plaguedoctor');
    g = resolve(g, st, { characters: ['spy'] });
    expect(seat(g, 'Ben').reminders.some((r) => r.label === 'Storyteller Ability')).toBe(false);
    expect(stepFor(g, 'plaguedoctor').wakes).toMatch(/Already/);
  });

  it('Hatter: the Marionette cannot be woken to change', () => {
    const g = toNight(mk([['Ana', 'imp'], ['Ben', 'marionette', { perceived: 'chef' }], ['Cat', 'baron'], ['Dan', 'hatter', { dead: true, reminders: [['hatter', 'Tea Party Tonight']] }], ['Eve', 'monk']]), 2);
    expect(illegal(g, stepFor(g, 'hatter'), 'Ben')).toMatch(/Marionette/);
    expect(illegal(g, stepFor(g, 'hatter'), 'Cat')).toBeNull();
  });

  it('Vizier babysitting Lil’ Monsta dies when executed (jinx)', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'vizier', { reminders: [['lilmonsta', 'Is The Demon']] }], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    const hs = R('vizier').onExecute!(ctxOf(g, 'vizier'), seat(g, 'Ben').id);
    expect(hs[0].text).toMatch(/die when executed/);
    expect(hs[0].effects).toBeUndefined();
  });

  it('Vizier does not wake but its night row tells the storyteller whom to announce', () => {
    const g = toNight(mk([['Ana', 'imp'], ['Ben', 'vizier'], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 1);
    expect(stepFor(g, 'vizier').wakes).toMatch(/Ben is the Vizier/);
  });

  it('Mezepheles day claim is unavailable once the Mezepheles is dead', () => {
    const g = toDay(mk([['Ana', 'imp'], ['Ben', 'mezepheles', { dead: true }], ['Cat', 'chef'], ['Dan', 'monk'], ['Eve', 'empath']]), 2);
    expect(dayAction('mezepheles', 'mezepheles-word').available!(ctxOf(g, 'mezepheles'))).toMatch(/dead/);
  });

  it('Summoner/Courtier jinx: a Courtier-drunk Summoner still summons (Storyteller has the ability)', () => {
    const g = toNight(mk([['Ana', 'chef'], ['Ben', 'summoner', { reminders: [['courtier', 'Drunk']] }], ['Cat', 'monk'], ['Dan', 'soldier'], ['Eve', 'empath']]), 3);
    const st = stepFor(g, 'summoner');
    const c = { targets: ids(g, 'Cat'), characters: ['imp'] };
    expect(wins(hints(g, st, c))).toEqual([]);
    expect(effects(g, st, c).some((e) => e.type === 'setCharacter')).toBe(true);
  });

  it('Marionette thinking they are the Huntsman: setup hint about the Damsel', () => {
    const g = mk([['Ana', 'imp'], ['Ben', 'marionette', { perceived: 'huntsman' }], ['Cat', 'baron'], ['Dan', 'chef'], ['Eve', 'monk']]);
    expect(R('marionette').check!(ctxOf(g, 'marionette')).map((h) => h.text).join()).toMatch(/Damsel was added/);
  });
});

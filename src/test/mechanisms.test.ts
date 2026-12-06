// Engine-level mechanisms shared by every character file.
import { afterEach, describe, expect, it } from 'vitest';
import { applyEffects, customScript, game, ids, outcome, patchRules, resolve, seat, stepFor, steps, toDay, toNight } from './util';
import { closeVote, execute, exile, kill, nominate, onTheBlock, update, setCharacter, voteThreshold, voteThresholdFor } from '../engine/game';
import { dayActionOutcome, dayActionsFor, standingHints, voteClosedHints } from '../engine/hints';
import { makeCtx } from '../rules/ctx';
import { demonNoKillKey, exorcisedKey, maxPlayers, proposeDeath } from '../rules/common';
import type { Game } from '../engine/types';

let undo: (() => void)[] = [];
const patch = (...a: Parameters<typeof patchRules>) => undo.push(patchRules(...a));
afterEach(() => {
  undo.reverse().forEach((f) => f());
  undo = [];
});

const tb7 = () =>
  game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'slayer'], ['Gus', 'soldier']]);

const ctxOf = (g: Game, name: string, cid?: string) => {
  const s = seat(g, name);
  return makeCtx(g, cid ?? s.character!, s);
};

describe('effects', () => {
  it('execute records the execution and kills; dies:false records only', () => {
    let g = toDay(tb7(), 1);
    g = applyEffects(g, [{ type: 'execute', seatId: seat(g, 'Ben').id, by: 'virgin' }]);
    expect(seat(g, 'Ben').dead).toBe(true);
    expect(g.executions).toEqual([{ day: 1, seatId: seat(g, 'Ben').id, died: true, nominationId: undefined }]);
    expect(g.deaths.at(-1)).toMatchObject({ cause: 'execution', by: 'virgin' });
    g = applyEffects(g, [{ type: 'execute', seatId: seat(g, 'Dan').id, dies: false }]);
    expect(seat(g, 'Dan').dead).toBe(false);
    expect(g.executions.at(-1)).toMatchObject({ seatId: seat(g, 'Dan').id, died: false });
    // execute() keeps working the same way
    g = execute(g, seat(g, 'Eve').id, { nominationId: 'x' });
    expect(g.executions.at(-1)).toMatchObject({ died: true, nominationId: 'x' });
  });

  it('setVoteCount overrides and clears a tally', () => {
    let g = toDay(tb7(), 1);
    g = nominate(g, seat(g, 'Ben').id, seat(g, 'Ana').id);
    const nid = g.nominations[0].id;
    g = closeVote(g, nid, ids(g, 'Ben', 'Cat'));
    g = applyEffects(g, [{ type: 'setVoteCount', nominationId: nid, count: 5 }]);
    expect(onTheBlock(g, 1)?.votes).toBe(5);
    g = applyEffects(g, [{ type: 'setVoteCount', nominationId: nid, count: null }]);
    expect(g.nominations[0].voteCount).toBeUndefined();
    expect(onTheBlock(g, 1)).toBeNull();
  });

  it('swapSeats swaps seat order (neighbours change)', () => {
    let g = tb7();
    g = applyEffects(g, [{ type: 'swapSeats', a: seat(g, 'Ben').id, b: seat(g, 'Dan').id }]);
    expect(g.seats.map((s) => s.name)).toEqual(['Ana', 'Dan', 'Cat', 'Ben', 'Eve', 'Fay', 'Gus']);
  });

  it('a Traveller who changes character in play stays a Traveller', () => {
    let g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk'], ['Tom', 'beggar']]), 1);
    expect(seat(g, 'Tom').isTraveller).toBe(true);
    g = update(g, (d) => setCharacter(d, seat(d, 'Tom').id, 'chef', true));
    expect(seat(g, 'Tom').isTraveller).toBe(true);
  });
});

describe('votes', () => {
  it('voteThresholdFor applies voteThreshold hooks (not for exiles)', () => {
    patch('chef', { voteThreshold: () => 1 });
    let g = toDay(tb7(), 1);
    g = nominate(g, seat(g, 'Ben').id, seat(g, 'Ana').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ben'));
    expect(voteThreshold(g)).toBe(4);
    expect(voteThresholdFor(g, g.nominations[0])).toBe(1);
    expect(onTheBlock(g, 1)?.nomination.nominee).toBe(seat(g, 'Ana').id);
    expect(voteThresholdFor(g, { ...g.nominations[0], exile: true })).toBe(4);
  });

  it('exile threshold counts dead players; exile kills the traveller', () => {
    let g = toDay(tb7(), 1);
    g = update(g, (d) => kill(d, seat(d, 'Ben').id, 'day'));
    g = update(g, (d) => kill(d, seat(d, 'Ana').id, 'day'));
    expect(voteThreshold(g)).toBe(3);
    g = nominate(g, seat(g, 'Ben').id, seat(g, 'Cat').id, true);
    expect(voteThresholdFor(g, g.nominations[0])).toBe(4);
    g = exile(g, seat(g, 'Cat').id);
    expect(seat(g, 'Cat').dead).toBe(true);
    expect(g.executions.length).toBe(0);
  });

  it('voteClosedHints runs onVoteClosed with the nomination', () => {
    patch('chef', { onVoteClosed: (ctx, n) => [{ level: 'info', text: `${ctx.seat?.name} saw ${n.votes.length}` }] });
    let g = toDay(tb7(), 1);
    g = nominate(g, seat(g, 'Ben').id, seat(g, 'Ana').id);
    g = closeVote(g, g.nominations[0].id, ids(g, 'Ben', 'Cat'));
    expect(voteClosedHints(g, g.nominations[0].id).map((h) => h.text)).toEqual(['Dan saw 2']);
    expect(voteClosedHints(g, 'nope')).toEqual([]);
  });
});

describe('impairment', () => {
  it('a spent "No Ability" marker is not drunk; a Preacher\'s is a lost ability', () => {
    const g = game('all', [['Ana', 'imp'], ['Ben', 'slayer', { reminders: [['slayer', 'No Ability']] }], ['Cat', 'poisoner', { reminders: [['preacher', 'No Ability']] }], ['Dan', 'preacher'], ['Eve', 'monk']]);
    const c = ctxOf(g, 'Ana');
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
    expect(c.h.hasLostAbility(seat(g, 'Ben'))).toBe(false);
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Cat'))).toBe(false);
    expect(c.h.hasLostAbility(seat(g, 'Cat'))).toBe(true);
  });

  it("preached Minions regain their ability while the Preacher is dead or impaired", () => {
    const mk = (opts: { dead?: boolean; reminders?: [string, string][] }) =>
      game('all', [['Ana', 'imp'], ['Cat', 'poisoner', { reminders: [['preacher', 'No Ability']] }], ['Dan', 'preacher', opts], ['Eve', 'monk'], ['Fay', 'chef']]);
    expect(ctxOf(mk({}), 'Ana').h.hasLostAbility(seat(mk({}), 'Cat'))).toBe(true);
    const dead = mk({ dead: true });
    expect(ctxOf(dead, 'Ana').h.hasLostAbility(seat(dead, 'Cat'))).toBe(false);
    const drunk = mk({ reminders: [['poisoner', 'Poisoned']] });
    expect(ctxOf(drunk, 'Ana').h.hasLostAbility(seat(drunk, 'Cat'))).toBe(false);
  });

  it('a preached Minion does not wake', () => {
    const g = toNight(game('all', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner', { reminders: [['preacher', 'No Ability']] }], ['Dan', 'preacher'], ['Eve', 'monk']]), 2);
    expect(stepFor(g, 'poisoner').wakes).toMatch(/No ability/);
  });

  it('a deluded seat is impaired only for the character it thinks it is', () => {
    const g = game('bmr', [['Ana', 'zombuul'], ['Ben', 'lunatic', { perceived: 'po' }], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'exorcist']]);
    expect(ctxOf(g, 'Ana', 'zombuul').h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
    expect(ctxOf(g, 'Ben', 'lunatic').h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
    expect(ctxOf(g, 'Ben', 'po').h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(true);
  });

  it('Minstrel: everyone except Travellers and the Minstrel is drunk', () => {
    const g = game('all', [['Ana', 'imp'], ['Ben', 'minstrel', { reminders: [['minstrel', 'Everyone Is Drunk']] }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Tom', 'beggar', { traveller: true }]]);
    const c = ctxOf(g, 'Dan');
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Ana'))).toBe(true); // evil too
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Dan'))).toBe(true);
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Tom'))).toBe(false);
  });

  it('Barista "Sober & Healthy" overrides drunk/poisoned', () => {
    const g = game('tb', [['Ana', 'imp'], ['Ben', 'empath', { reminders: [['poisoner', 'Poisoned'], ['barista', 'Sober & Healthy']] }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]);
    expect(ctxOf(g, 'Ben').h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
  });
});

describe('night building', () => {
  it('a dead player with a Vigormortis/Bone Collector "Has Ability" wakes', () => {
    let g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath', { dead: true }], ['Cat', 'poisoner', { dead: true }], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    expect(stepFor(g, 'empath').wakes).toBe('Dead');
    // placed by the Bone Collector earlier tonight (it expires at dusk)
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Ben').id, source: 'bonecollector', label: 'Has Ability' }]);
    expect(stepFor(g, 'empath').wakes).toBe(true);
    expect(stepFor(g, 'poisoner').wakes).toBe('Dead');
  });

  it('evilInfoWakes: skips beat forces; forcing works below 7 players', () => {
    const five = () => toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    expect(steps(five()).find((s) => s.id === 'DEMON_INFO')?.wakes).not.toBe(true);
    patch('chef', { evilInfoWakes: () => true });
    expect(steps(five()).find((s) => s.id === 'DEMON_INFO')?.wakes).toBe(true);
    expect(steps(five()).find((s) => s.id === 'MINION_INFO')?.wakes).toBe(true);
    patch('monk', { evilInfoWakes: (_c, st) => (st === 'demonInfo' ? 'No Demon' : undefined) });
    expect(steps(five()).find((s) => s.id === 'DEMON_INFO')?.wakes).toBe('No Demon');
    expect(steps(five()).find((s) => s.id === 'MINION_INFO')?.wakes).toBe(true);
  });

  it('a deluded seat acts at its real character’s night position (Lunatic)', () => {
    const g = toNight(game('bmr', [['Ana', 'zombuul'], ['Ben', 'lunatic', { perceived: 'po' }], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'exorcist']]), 2);
    const all = steps(g);
    const lun = all.find((s) => s.characterId === 'po' && s.perceivedOnly)!;
    const order = all.map((s) => s.id);
    // Lunatic's slot is before the real Demon's
    expect(order.indexOf(lun.id)).toBeLessThan(order.indexOf(`zombuul:${seat(g, 'Ana').id}`));
  });

  it('an exorcised Demon does not wake', () => {
    let g = toNight(game('bmr', [['Ana', 'zombuul'], ['Ben', 'tealady'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'exorcist']]), 2);
    g = applyEffects(g, [{ type: 'memory', key: exorcisedKey(2), value: seat(g, 'Ana').id }]);
    expect(stepFor(g, 'zombuul').wakes).toMatch(/Exorcised/);
  });

  it('actsAs adds steps, hooks and day actions for gained abilities', () => {
    patch('chef', { actsAs: () => ['empath', 'slayer'], firstNight: undefined, otherNight: undefined });
    let g = toNight(tb7(), 2);
    const st = stepFor(g, 'empath', 'Dan');
    expect(st.via).toBe('chef');
    expect(st.wakes).toBe(true);
    const o = outcome(g, st);
    expect(o.info?.cards?.[0].number).toBe(1); // Cat poisoner + Eve monk → 1 evil neighbour
    expect(o.hints[0].text).toMatch(/Dan is the Chef with the Empath ability/);
    g = toDay(g, 2);
    const acts = dayActionsFor(g, seat(g, 'Dan'));
    expect(acts.map((a) => [a.characterId, a.via])).toEqual([['slayer', 'chef']]);
  });
});

describe('deaths', () => {
  it('demonNoKill (Lycanthrope / Princess / Exorcist) stops every Demon kill', () => {
    let g = toNight(tb7(), 2);
    g = applyEffects(g, [{ type: 'memory', key: demonNoKillKey(2), value: 'princess' }]);
    const r = proposeDeath(ctxOf(g, 'Ana'), seat(g, 'Ben'), 'demon');
    expect(r.effects).toEqual([]);
    expect(r.hints[0].text).toMatch(/Princess/);
    expect(r.hints.at(-1)?.effects?.[0]).toMatchObject({ type: 'kill' });
    // non-Demon night kills are unaffected
    expect(proposeDeath(ctxOf(g, 'Cat'), seat(g, 'Ben'), 'night').effects).toHaveLength(1);
  });

  it('seatless Demon kills (Lil\' Monsta) respect demonNoKill too', () => {
    let g = toNight(tb7(), 2);
    g = applyEffects(g, [{ type: 'memory', key: demonNoKillKey(2), value: 'lycanthrope' }]);
    expect(proposeDeath(makeCtx(g, 'lilmonsta', null), seat(g, 'Ben'), 'demon').effects).toEqual([]);
  });

  it('fakeDeath: a seat that only registers as dead truly dies', () => {
    patch('empath', { fakeDeath: (ctx) => [{ type: 'memory', key: `really:${ctx.seat!.id}`, value: true }] });
    const g = toNight(game('tb', [['Ana', 'imp'], ['Ben', 'empath', { dead: true }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 2);
    const r = proposeDeath(ctxOf(g, 'Ana'), seat(g, 'Ben'), 'demon');
    expect(r.effects).toEqual([{ type: 'memory', key: `really:${seat(g, 'Ben').id}`, value: true }]);
  });

  it('protects may return {reason, effects, blocks}', () => {
    let g = toNight(tb7(), 2);
    // A costly protection proposes its effects…
    patch('chef', { protects: (ctx, t) => (t.id === ctx.seat?.id ? { reason: 'Chef survives once', effects: [{ type: 'reminder', seatId: t.id, source: 'chef', label: 'No Ability' }] } : null) });
    let r = proposeDeath(ctxOf(g, 'Ana'), seat(g, 'Dan'), 'demon');
    expect(r.effects).toEqual([{ type: 'reminder', seatId: seat(g, 'Dan').id, source: 'chef', label: 'No Ability' }]);
    // …unless a free protection also applies (Monk)
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Dan').id, source: 'monk', label: 'Safe' }]);
    r = proposeDeath(ctxOf(g, 'Ana'), seat(g, 'Dan'), 'demon');
    expect(r.effects).toEqual([]);
    // A non-blocking note keeps the death
    patch('empath', { protects: (_ctx, t) => (t.name === 'Fay' ? { reason: 'Maybe someone else dies', blocks: false } : null) });
    r = proposeDeath(ctxOf(g, 'Ana'), seat(g, 'Fay'), 'demon');
    expect(r.effects).toHaveLength(1);
    expect(r.hints).toEqual([{ level: 'info', source: 'empath', text: 'Maybe someone else dies' }]);
  });
});

describe('cards, choices, day actions, wins', () => {
  it('shownTo cards for third parties are recorded on confirm', () => {
    patch('empath', {
      otherNight: { info: (ctx) => ({ headline: 'x', shownTo: [{ seatId: ctx.h.holders('chef')[0].id, card: { kind: 'youAreEvil' } }] }) },
    });
    let g = toNight(tb7(), 2);
    g = resolve(g, stepFor(g, 'empath'));
    expect(makeCtx(g, 'empath').h.shownTo(seat(g, 'Dan').id, 2)).toEqual([{ kind: 'youAreEvil' }]);
  });

  it('maxPlayers honours maxPlayersFn', () => {
    const g = tb7();
    const c = makeCtx(g, 'chef');
    expect(maxPlayers(c, { players: 2 })).toBe(2);
    expect(maxPlayers(c, { players: 2, maxPlayersFn: (x) => x.h.alive().length })).toBe(7);
  });

  it('dayActionsFor: a Drunk who thinks they are the Slayer sees the shot, suppressed', () => {
    const g = toDay(game('tb', [['Ana', 'imp'], ['Ben', 'drunk', { perceived: 'slayer' }], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    const [entry] = dayActionsFor(g, seat(g, 'Ben'));
    expect(entry.characterId).toBe('slayer');
    expect(entry.suppressed).toMatch(/really the Drunk/);
    const o = dayActionOutcome(g, seat(g, 'Ben'), entry, { targets: ids(g, 'Ana'), characters: [] });
    expect(o.effects.some((e) => e.type === 'kill')).toBe(false);
  });

  it('modifyWin can suppress or replace the generic win hint', () => {
    const dead = () => toDay(game('tb', [['Ana', 'imp', { dead: true }], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    expect(standingHints(dead()).some((h) => h.level === 'win')).toBe(true);
    patch('chef', { modifyWin: () => null });
    expect(standingHints(dead()).some((h) => h.level === 'win')).toBe(false);
    undo.pop()!();
    patch('chef', { modifyWin: (_c, w) => ({ ...w.hint, text: 'flipped', effects: [{ type: 'win', winner: 'evil', reason: 'x' }] }) });
    const h = standingHints(dead()).find((x) => x.level === 'win');
    expect(h?.text).toBe('flipped');
    expect(h?.source).toBe('chef');
  });

  it('"Is The X" markers keep the original character’s hooks running', () => {
    patch('philosopher', { onDeath: (ctx, id) => (id === ctx.seat?.id ? [{ level: 'info', text: 'philosopher died' }] : []) });
    const g = game(customScript(['imp', 'empath', 'poisoner', 'chef', 'monk', 'philosopher']), [
      ['Ana', 'imp'],
      ['Ben', 'empath', { reminders: [['philosopher', 'Is The Philosopher']] }],
      ['Cat', 'poisoner'],
      ['Dan', 'chef'],
      ['Eve', 'monk'],
    ]);
    // run through the public hint runner
    return import('../engine/hints').then(({ deathHints }) => {
      expect(deathHints(g, seat(g, 'Ben').id, 'demon').map((h) => h.text)).toContain('philosopher died');
    });
  });
});

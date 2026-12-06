// Engine-level hooks added during e2e testing: noVote (Riot day 3),
// nominatesAfterExecution (Butcher) and NightAction.suggest (Boffin).
import { describe, expect, it } from 'vitest';
import { customScript, game, illegal as illegalPick, resolve as resolveStep, seat, stepFor, toDay, toNight } from './util';
import { execute, nominate, noVoteReason, nominatorsAfterExecution, update } from '../engine/game';
import { makeCtx } from '../rules/ctx';

const riotGame = () =>
  game(customScript(['riot', 'chef', 'empath', 'monk', 'soldier', 'baron']), [
    ['Ann', 'riot'],
    ['Bob', 'chef'],
    ['Cat', 'empath'],
    ['Dan', 'monk'],
    ['Eve', 'soldier'],
  ]);

describe('noVote (Riot)', () => {
  it('only applies on day 3', () => {
    expect(noVoteReason(toDay(riotGame(), 2))).toBeNull();
    expect(noVoteReason(toDay(riotGame(), 3))).toMatch(/Riot/);
  });
  it('is off once the Riot is dead', () => {
    const d3 = toDay(riotGame(), 3);
    const dead = update(d3, (d) => (seat(d, 'Ann').dead = true));
    expect(noVoteReason(dead)).toBeNull();
  });
  it('is off at night', () => {
    expect(noVoteReason(toNight(riotGame(), 3))).toBeNull();
  });
});

describe('nominatesAfterExecution (Butcher)', () => {
  const base = () =>
    game('tb', [
      ['Ann', 'imp'],
      ['Bob', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'butcher', { traveller: true }],
      ['Eve', 'monk'],
      ['Fay', 'poisoner'],
    ]);
  it('offers the Butcher one nomination after today’s execution', () => {
    let g = toDay(base(), 1);
    expect(nominatorsAfterExecution(g)).toEqual([]);
    g = nominate(g, seat(g, 'Bob').id, seat(g, 'Cat').id);
    const nom = g.nominations.at(-1)!;
    g = execute(g, seat(g, 'Cat').id, { nominationId: nom.id });
    expect(nominatorsAfterExecution(g)).toEqual([seat(g, 'Dan').id]);
    g = nominate(g, seat(g, 'Dan').id, seat(g, 'Eve').id);
    expect(nominatorsAfterExecution(g)).toEqual([]);
  });
  it('not when the Butcher is dead', () => {
    let g = toDay(base(), 1);
    g = nominate(g, seat(g, 'Bob').id, seat(g, 'Cat').id);
    g = execute(g, seat(g, 'Cat').id, { nominationId: g.nominations.at(-1)!.id });
    g = update(g, (d) => (seat(d, 'Dan').dead = true));
    expect(nominatorsAfterExecution(g)).toEqual([]);
  });
});

describe('NightAction.suggest (Boffin)', () => {
  it('preselects the ability chosen at setup on night 1', () => {
    let g = game(customScript(['imp', 'boffin', 'chef', 'empath', 'monk', 'soldier', 'mayor']), [
      ['Ann', 'imp'],
      ['Bob', 'boffin'],
      ['Cat', 'chef'],
      ['Dan', 'empath'],
      ['Eve', 'monk'],
    ]);
    g = update(g, (d) => {
      d.memory['boffin:ability'] = 'soldier';
      d.memory[`boffin:ability:${seat(d, 'Bob').id}`] = 'soldier';
    });
    g = toNight(g, 1);
    const step = stepFor(g, 'boffin');
    const s = step.action!.suggest!(makeCtx(g, 'boffin', seat(g, 'Bob')));
    expect(s?.characters).toEqual(['soldier']);
  });
});

describe('Beggar', () => {
  it('is never drunk or poisoned', () => {
    let g = game('tb', [
      ['Ann', 'imp'],
      ['Bob', 'poisoner'],
      ['Cat', 'beggar', { traveller: true, reminders: [['poisoner', 'Poisoned']] }],
      ['Dan', 'chef'],
      ['Eve', 'empath'],
    ]);
    g = toNight(g, 2);
    const ctx = makeCtx(g, 'beggar', seat(g, 'Cat'));
    expect(ctx.h.isDrunkOrPoisoned(seat(g, 'Cat'))).toBe(false);
  });
});

describe('Sage jinx (Leviathan)', () => {
  it('the Leviathan chooses the Sage: the Sage wakes and does not die', () => {
    const base = game(customScript(['leviathan', 'sage', 'chef', 'empath', 'monk', 'poisoner']), [
      ['Ann', 'leviathan'],
      ['Bob', 'sage'],
      ['Cat', 'chef'],
      ['Dan', 'empath'],
      ['Eve', 'poisoner'],
    ]);
    let g = toNight(base, 2);
    const lev = stepFor(g, 'leviathan');
    expect(illegalPick(g, lev, 'Eve')).toBeTruthy(); // evil
    g = resolveStep(g, lev, { targets: [seat(g, 'Bob').id] });
    expect(g.night?.pendingDeaths.some((d) => d.seatId === seat(g, 'Bob').id)).toBe(false);
    const sage = stepFor(g, 'sage');
    expect(sage.wakes).toBe(true);
  });
});

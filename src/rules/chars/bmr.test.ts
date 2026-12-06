import { describe, expect, it } from 'vitest';
import { applyEffects, dawn, game, ids, info, illegal, outcome, resolve, seat, startNight, stepFor, toDay, toNight } from '../../test/util';
import { execute } from '../../engine/game';
import { deathHints, executionHints, standingHints } from '../../engine/hints';
import { makeCtx } from '../ctx';
import { proposeDeath, protections } from '../common';
import { rulesFor } from '../registry';
import type { Game } from '../../engine/types';
import type { Effect } from '../types';

const labels = (g: Game, name: string) => seat(g, name).reminders.map((r) => r.label);
const kills = (effects: Effect[]) => effects.filter((e) => e.type === 'kill').map((e) => (e as { seatId: string }).seatId);
const ctxFor = (g: Game, cid: string, name?: string) => makeCtx(g, cid, name ? seat(g, name) : null);
const prot = (g: Game, name: string, kind: 'demon' | 'night' | 'execution' | 'day' = 'demon') => protections(ctxFor(g, 'po'), seat(g, name), kind, 'po');
const dayExecute = (g: Game, name: string) => execute(g, seat(g, name).id);

// Base 7-player BMR game: Po demon, Godfather minion.
const base = (overrides: Record<string, string> = {}) => {
  const chars: [string, string][] = [
    ['Ana', 'po'],
    ['Ben', 'innkeeper'],
    ['Cat', 'godfather'],
    ['Dan', 'sailor'],
    ['Eve', 'fool'],
    ['Fay', 'chambermaid'],
    ['Gus', 'gambler'],
  ];
  return game(
    'bmr',
    chars.map(([n, c]) => [n, overrides[n] ?? c]),
  );
};

describe('Innkeeper', () => {
  it('places Safe x2 and one Drunk; Safe players cannot die tonight', () => {
    let g = toNight(base(), 2);
    g = resolve(g, stepFor(g, 'innkeeper'), { targets: ids(g, 'Fay', 'Gus'), yes: false });
    expect(labels(g, 'Fay')).toEqual(['Safe']);
    expect(labels(g, 'Gus')).toEqual(['Safe', 'Drunk']);
    const o = outcome(g, stepFor(g, 'po'), { targets: ids(g, 'Fay') });
    expect(kills(o.effects)).toEqual([]);
    expect(o.hints.some((h) => h.source === 'innkeeper')).toBe(true);
    g = dawn(g);
    expect(labels(g, 'Fay')).toEqual([]); // Safe gone at dawn
    expect(labels(g, 'Gus')).toEqual(['Drunk']); // Drunk until dusk
    g = startNight(g);
    expect(labels(g, 'Gus')).toEqual([]);
  });

  it('a drunk Innkeeper protects no one', () => {
    let g = toNight(base(), 2);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Ben').id, source: 'sailor', label: 'Drunk' }]);
    expect(outcome(g, stepFor(g, 'innkeeper'), { targets: ids(g, 'Fay', 'Gus') }).effects).toEqual([]);
  });

  it('an Innkeeper who makes themself drunk protects no one', () => {
    let g = toNight(base(), 2);
    g = resolve(g, stepFor(g, 'innkeeper'), { targets: ids(g, 'Ben', 'Fay') });
    expect(prot(g, 'Fay')).toEqual([]);
  });
});

describe('Tea Lady', () => {
  it('protects both alive neighbours only if both are good', () => {
    const g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'gambler'], ['Cat', 'tealady'], ['Dan', 'chambermaid'], ['Eve', 'godfather']]), 2);
    expect(prot(g, 'Ben').length).toBe(1);
    expect(prot(g, 'Dan', 'execution').length).toBe(1);
    expect(prot(g, 'Cat')).toEqual([]);
    const g2 = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'gambler'], ['Cat', 'tealady'], ['Dan', 'godfather'], ['Eve', 'chambermaid']]), 2);
    expect(prot(g2, 'Ben')).toEqual([]);
  });

  it('standing check keeps the Cannot Die markers in sync', () => {
    const g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'gambler'], ['Cat', 'tealady'], ['Dan', 'chambermaid'], ['Eve', 'godfather']]), 2);
    const h = standingHints(g).find((x) => x.source === 'tealady');
    expect(h?.effects).toBeTruthy();
    const g2 = applyEffects(g, h!.effects!);
    expect(labels(g2, 'Ben')).toEqual(['Cannot Die']);
    expect(standingHints(g2).some((x) => x.source === 'tealady')).toBe(false);
  });
});

describe('Sailor', () => {
  it("can't die while sober, can when drunk", () => {
    let g = toNight(base(), 2);
    expect(prot(g, 'Dan').length).toBe(1);
    expect(prot(g, 'Dan', 'execution').length).toBe(1);
    g = resolve(g, stepFor(g, 'sailor'), { targets: ids(g, 'Gus'), yes: true });
    expect(labels(g, 'Dan')).toEqual(['Drunk']);
    expect(prot(g, 'Dan')).toEqual([]);
  });

  it('otherwise drinks the chosen player', () => {
    let g = toNight(base(), 1);
    g = resolve(g, stepFor(g, 'sailor'), { targets: ids(g, 'Gus') });
    expect(labels(g, 'Gus')).toEqual(['Drunk']);
    expect(illegal(g, stepFor(g, 'sailor'), 'Gus')).toBeNull();
  });
});

describe('Fool', () => {
  it('survives the first death, then loses the ability', () => {
    let g = toDay(base(), 1);
    expect(prot(g, 'Eve', 'execution').length).toBe(1);
    const h = executionHints(g, seat(g, 'Eve').id).find((x) => x.source === 'fool');
    g = applyEffects(g, h!.effects!);
    expect(labels(g, 'Eve')).toEqual(['No Ability']);
    expect(prot(g, 'Eve', 'execution')).toEqual([]);
    // A spent Fool is not drunk.
    expect(ctxFor(g, 'fool', 'Eve').h.isDrunkOrPoisoned(seat(g, 'Eve'))).toBe(false);
  });

  it('a Demon attack proposes the Fool’s No Ability instead of the death; the second attack kills', () => {
    let g = toNight(base(), 2);
    let o = outcome(g, stepFor(g, 'po'), { targets: ids(g, 'Eve') });
    expect(kills(o.effects)).toEqual([]);
    expect(o.effects.filter((e) => e.type !== 'memory')).toEqual([{ type: 'reminder', seatId: seat(g, 'Eve').id, source: 'fool', label: 'No Ability' }]);
    g = dawn(resolve(g, stepFor(g, 'po'), { targets: ids(g, 'Eve') }));
    expect(seat(g, 'Eve').dead).toBe(false);
    g = toNight(g, 3);
    o = outcome(g, stepFor(g, 'po'), { targets: ids(g, 'Eve') });
    expect(kills(o.effects)).toEqual(ids(g, 'Eve'));
  });
});

describe("Devil's Advocate", () => {
  const da = () => game('bmr', [['Ana', 'po'], ['Ben', 'devilsadvocate'], ['Cat', 'gambler'], ['Dan', 'chambermaid'], ['Eve', 'pacifist']]);
  it('chosen player survives execution tomorrow; must differ from last night', () => {
    let g = toNight(da(), 1);
    g = resolve(g, stepFor(g, 'devilsadvocate'), { targets: ids(g, 'Cat') });
    g = dawn(g);
    const p = prot(g, 'Cat', 'execution');
    expect(p.some((x) => x.source === 'devilsadvocate')).toBe(true);
    g = startNight(g);
    expect(labels(g, 'Cat')).toEqual([]); // expired at dusk
    expect(illegal(g, stepFor(g, 'devilsadvocate'), 'Cat')).toBe('Chosen last night');
    expect(illegal(g, stepFor(g, 'devilsadvocate'), 'Ben')).toBeNull();
  });

  it('Pacifist hints only for good players', () => {
    const g = toDay(da(), 1);
    expect(prot(g, 'Cat', 'execution').some((x) => x.source === 'pacifist')).toBe(true);
    expect(prot(g, 'Ben', 'execution').some((x) => x.source === 'pacifist')).toBe(false);
    expect(prot(g, 'Cat', 'demon').some((x) => x.source === 'pacifist')).toBe(false);
  });
});

describe('Courtier', () => {
  it('drunk for 3 nights & days, then No Ability; once per game', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'courtier'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    g = resolve(g, stepFor(g, 'courtier'), { characters: ['godfather'] });
    expect(labels(g, 'Cat')).toEqual(['Drunk 3']);
    expect(seat(g, 'Cat').reminders.length).toBe(1);
    g = toNight(g, 2);
    expect(stepFor(g, 'courtier').wakes).toBe(true);
    g = resolve(g, stepFor(g, 'courtier'));
    expect(labels(g, 'Cat')).toEqual(['Drunk 2']);
    g = toNight(g, 3);
    g = resolve(g, stepFor(g, 'courtier'));
    expect(labels(g, 'Cat')).toEqual(['Drunk 1']);
    g = toNight(g, 4);
    g = resolve(g, stepFor(g, 'courtier'));
    expect(labels(g, 'Cat')).toEqual([]);
    expect(labels(g, 'Ben')).toEqual(['No Ability']);
    g = toNight(g, 5);
    expect(stepFor(g, 'courtier').wakes).toBe('Already used');
  });

  it('a character not in play spends the ability', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'courtier'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    g = resolve(g, stepFor(g, 'courtier'), { characters: ['sailor'] });
    expect(labels(g, 'Ben')).toEqual(['No Ability']);
    g = toNight(g, 2);
    expect(stepFor(g, 'courtier').wakes).toBe('Already used');
  });
});

describe('Lunatic', () => {
  const lg = () =>
    game('bmr', [['Ana', 'shabaloth'], ['Ben', 'lunatic', { perceived: 'po' }], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler'], ['Fay', 'sailor'], ['Gus', 'tealady']]);

  it('perceived pool is the Demons; setup sets the perceived Demon', () => {
    const g = game('bmr', [['Ana', 'shabaloth'], ['Ben', 'lunatic']]);
    const r = rulesFor('lunatic')!;
    expect(r.perceivedPool!(ctxFor(g, 'lunatic', 'Ben')).sort()).toEqual(['po', 'pukka', 'shabaloth', 'zombuul']);
    const task = r.setup![0];
    const g2 = applyEffects(g, task.resolve(ctxFor(g, 'lunatic', 'Ben'), { targets: [], characters: ['zombuul'] }));
    expect(seat(g2, 'Ben').perceived).toBe('zombuul');
    expect(task.done!(ctxFor(g2, 'lunatic', 'Ben'))).toBe(true);
  });

  it('first night: fake demon info + the real Demon learns the Lunatic', () => {
    const g = toNight(lg(), 1);
    const res = info(g, stepFor(g, 'lunatic'));
    expect(res?.cards?.find((c) => c.kind === 'theseAreYourMinions')?.players?.length).toBe(1);
    expect(res?.cards?.find((c) => c.kind === 'bluffs')?.characters?.length).toBe(3);
    const ev = rulesFor('lunatic')!.evilInfo!(ctxFor(g, 'lunatic', 'Ben'), 'demonInfo');
    expect(ev[0].text).toContain('Ben');
  });

  it('acting as the Po: Chosen markers, no deaths, the Demon is told; Po charge is kept', () => {
    let g = toNight(lg(), 2);
    const st = stepFor(g, 'po', 'Ben');
    expect(st.perceivedOnly).toBe(true);
    const o = outcome(g, st, { targets: ids(g, 'Dan') });
    expect(kills(o.effects)).toEqual([]);
    expect(o.hints.some((h) => h.text.includes('Wake Ana'))).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Dan') });
    expect(labels(g, 'Dan')).toEqual(['Chosen']);
    expect(g.night?.pendingDeaths).toEqual([]);
    // The real Demon's step reminds the storyteller of the Lunatic's choice.
    expect(outcome(g, stepFor(g, 'shabaloth'), {}).hints.some((h) => h.source === 'lunatic' && h.text.includes('Dan'))).toBe(true);
    // Lunatic-Po choosing no one is "charged" next night.
    g = toNight(g, 3);
    g = resolve(g, stepFor(g, 'po', 'Ben'), {});
    g = toNight(g, 4);
    expect(illegal(g, stepFor(g, 'po', 'Ben'), 'Eve', ['Dan'])).toBeNull();
  });
});

describe('Pukka', () => {
  it('poisons, then the previously poisoned player dies next night and is healthy', () => {
    let g = toNight(game('bmr', [['Ana', 'pukka'], ['Ben', 'gambler'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'sailor']]), 1);
    g = resolve(g, stepFor(g, 'pukka'), { targets: ids(g, 'Ben') });
    expect(labels(g, 'Ben')).toEqual(['Poisoned']);
    g = toNight(g, 2);
    g = resolve(g, stepFor(g, 'pukka'), { targets: ids(g, 'Dan') });
    expect(labels(g, 'Ben')).toEqual([]);
    expect(labels(g, 'Dan')).toEqual(['Poisoned']);
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Ben'));
  });

  it('protection stops the death but the victim still becomes healthy', () => {
    let g = toNight(game('bmr', [['Ana', 'pukka'], ['Ben', 'gambler'], ['Cat', 'godfather'], ['Dan', 'sailor'], ['Eve', 'chambermaid']]), 1);
    g = resolve(g, stepFor(g, 'pukka'), { targets: ids(g, 'Dan') });
    g = toNight(g, 2);
    // Dan, a sober Sailor? He's poisoned, so he CAN die.
    let o = outcome(g, stepFor(g, 'pukka'), { targets: ids(g, 'Ben') });
    expect(kills(o.effects)).toEqual(ids(g, 'Dan'));
    g = toNight(game('bmr', [['Ana', 'pukka'], ['Ben', 'godfather'], ['Cat', 'gambler'], ['Dan', 'tealady'], ['Eve', 'chambermaid']]), 1);
    g = resolve(g, stepFor(g, 'pukka'), { targets: ids(g, 'Eve') });
    g = toNight(g, 2);
    o = outcome(g, stepFor(g, 'pukka'), { targets: ids(g, 'Cat') });
    expect(kills(o.effects)).toEqual([]); // Eve protected by the Tea Lady
    expect(o.effects.some((e) => e.type === 'removeReminder' && e.seatId === seat(g, 'Eve').id)).toBe(true);
  });
});

describe('Po', () => {
  it('one kill normally; choosing no one charges 3 kills next night', () => {
    let g = toNight(base(), 2);
    const st = stepFor(g, 'po');
    expect(illegal(g, st, 'Gus', ['Fay'])).toBe('Only 1 player tonight');
    g = resolve(g, st, {});
    expect(labels(g, 'Ana')).toEqual(['3 Attacks']);
    expect(g.night?.pendingDeaths).toEqual([]);
    g = toNight(g, 3);
    const st3 = stepFor(g, 'po');
    expect(illegal(g, st3, 'Gus', ['Fay', 'Cat'])).toBeNull();
    expect(illegal(g, st3, 'Ben', ['Fay', 'Cat', 'Gus'])).toBe('Already 3 players');
    g = resolve(g, st3, { targets: ids(g, 'Fay', 'Cat', 'Gus') });
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Fay', 'Cat', 'Gus'));
    expect(labels(g, 'Ana')).toEqual([]);
    g = toNight(g, 4);
    expect(illegal(g, stepFor(g, 'po'), 'Gus', ['Fay'])).toBe('Only 1 player tonight');
  });

  it("Exorcised: doesn't act", () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'exorcist'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 2);
    const ex = stepFor(g, 'exorcist');
    expect(info(g, ex, { targets: ids(g, 'Ana') })?.cards?.[0].kind).toBe('thisCharacterSelectedYou');
    g = resolve(g, ex, { targets: ids(g, 'Ana') });
    expect(stepFor(g, 'po').wakes).toContain('Exorcised');
    // Even if the storyteller opens the step, the kill is blocked.
    expect(kills(outcome(g, stepFor(g, 'po'), { targets: ids(g, 'Dan') }).effects)).toEqual([]);
    g = toNight(g, 3);
    expect(illegal(g, stepFor(g, 'exorcist'), 'Ana')).toBe('Chosen last night');
    expect(stepFor(g, 'po').wakes).toBe(true);
  });

  it('an exorcised Pukka does not wake, but its poisoned player still dies', () => {
    let g = toNight(game('bmr', [['Ana', 'pukka'], ['Ben', 'gambler'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'exorcist']]), 1);
    g = resolve(g, stepFor(g, 'pukka'), { targets: ids(g, 'Ben') });
    g = toNight(g, 2);
    g = resolve(g, stepFor(g, 'exorcist'), { targets: ids(g, 'Ana') });
    const st = stepFor(g, 'pukka');
    expect(st.wakes).toBe(true); // the step stays: the Pukka's death still resolves
    expect(outcome(g, st).hints[0].text).toMatch(/Exorcised: don't wake the Pukka/);
    g = resolve(g, st, { targets: ids(g, 'Dan') });
    expect(labels(g, 'Ben')).toEqual([]);
    expect(labels(g, 'Dan')).toEqual([]); // no new poisoning
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Ben'));
  });
});

describe('Shabaloth', () => {
  it('kills 2 and may regurgitate one of last night’s choices', () => {
    let g = toNight(game('bmr', [['Ana', 'shabaloth'], ['Ben', 'gambler'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'sailor'], ['Fay', 'tinker']]), 2);
    g = resolve(g, stepFor(g, 'shabaloth'), { targets: ids(g, 'Ben', 'Dan') });
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Ben', 'Dan'));
    g = toNight(g, 3);
    expect(seat(g, 'Ben').dead).toBe(true);
    const h = outcome(g, stepFor(g, 'shabaloth'), {}).hints.find((x) => x.action === 'Regurgitate Ben');
    g = applyEffects(g, h!.effects!);
    expect(seat(g, 'Ben').dead).toBe(false);
    expect(labels(g, 'Ben')).toEqual(['Alive']);
  });
});

describe('Zombuul', () => {
  const zg = () => game('bmr', [['Ana', 'zombuul'], ['Ben', 'gambler'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'sailor'], ['Fay', 'tinker']]);
  it('only kills if no one died today', () => {
    let g = toNight(zg(), 2);
    expect(stepFor(g, 'zombuul').wakes).toBe(true);
    g = toDay(g, 2);
    g = dayExecute(g, 'Ben');
    g = startNight(g);
    expect(stepFor(g, 'zombuul').wakes).toContain('Ben died today');
  });

  it('first death fakes it (registers dead, keeps acting); then a second death is real', () => {
    let g = toDay(zg(), 1);
    g = dayExecute(g, 'Ana');
    const h = deathHints(g, seat(g, 'Ana').id, 'execution').find((x) => x.source === 'zombuul');
    expect(h?.action).toBe('Registers as dead');
    g = applyEffects(g, h!.effects!);
    expect(standingHints(g).some((x) => x.source === 'zombuul' && x.level === 'rule')).toBe(true);
    g = startNight(g);
    expect(stepFor(g, 'zombuul').wakes).toContain('Ana died today');
    g = toNight(g, 3);
    expect(stepFor(g, 'zombuul').wakes).toBe(true);
    g = toDay(g, 3);
    const ex = executionHints(g, seat(g, 'Ana').id).find((x) => x.source === 'zombuul');
    g = applyEffects(g, ex!.effects!);
    expect(standingHints(g).some((x) => x.source === 'zombuul')).toBe(false);
    expect(standingHints(g).some((x) => x.level === 'win' && x.effects?.[0]?.type === 'win')).toBe(true);
  });

  it('registering dead suppresses "good wins"; a night kill then kills for real', () => {
    let g = toDay(zg(), 1);
    g = dayExecute(g, 'Ana');
    g = applyEffects(g, deathHints(g, seat(g, 'Ana').id, 'execution').find((x) => x.source === 'zombuul')!.effects!);
    expect(standingHints(g).some((x) => x.level === 'win')).toBe(false);
    g = toNight(g, 2);
    const pd = proposeDeath(makeCtx(g, 'godfather', seat(g, 'Cat')), seat(g, 'Ana'), 'night');
    expect(pd.effects).toContainEqual({ type: 'memory', key: `zombuul:dead:${seat(g, 'Ana').id}`, value: true });
  });
});

describe('Godfather', () => {
  it('learns the Outsiders; kills only if an Outsider died today', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'godfather'], ['Cat', 'tinker'], ['Dan', 'chambermaid'], ['Eve', 'gambler'], ['Fay', 'moonchild']]), 1);
    expect(info(g, stepFor(g, 'godfather'))?.cards?.[0].characters?.sort()).toEqual(['moonchild', 'tinker']);
    g = toNight(g, 2);
    expect(stepFor(g, 'godfather').wakes).toBe('No Outsider died today');
    g = toDay(g, 2);
    g = dayExecute(g, 'Cat');
    expect(deathHints(g, seat(g, 'Cat').id, 'execution').some((x) => x.source === 'godfather')).toBe(true);
    g = startNight(g);
    expect(stepFor(g, 'godfather').wakes).toBe(true);
    const o = outcome(g, stepFor(g, 'godfather'), { targets: ids(g, 'Dan') });
    expect(kills(o.effects)).toEqual(ids(g, 'Dan'));
  });
});

describe('Mastermind', () => {
  it('Demon executed: one more day; an execution then loses for that team', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'mastermind'], ['Cat', 'gambler'], ['Dan', 'chambermaid'], ['Eve', 'sailor']]), 1);
    const h = executionHints(g, seat(g, 'Ana').id).find((x) => x.source === 'mastermind');
    g = applyEffects(dayExecute(g, 'Ana'), h!.effects!);
    expect(standingHints(g).some((x) => x.source === 'mastermind' && x.level === 'rule')).toBe(true);
    g = toDay(g, 2);
    const w = executionHints(g, seat(g, 'Cat').id).find((x) => x.source === 'mastermind');
    expect(w?.effects?.[0]).toMatchObject({ type: 'win', winner: 'evil' });
    // No execution on the extra day: good wins.
    g = startNight(g);
    expect(standingHints(g).some((x) => x.source === 'mastermind' && x.effects?.[0]?.type === 'win')).toBe(true);
  });

  it('replaces the generic "good wins" with the extra day', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'mastermind'], ['Cat', 'gambler'], ['Dan', 'chambermaid'], ['Eve', 'sailor']]), 1);
    g = dayExecute(g, 'Ana');
    const wins = standingHints(g).filter((x) => x.level === 'win');
    expect(wins).toEqual([]);
    const h = standingHints(g).find((x) => x.action === 'Play 1 more day')!;
    g = applyEffects(g, h.effects!);
    expect(g.memory['mastermind:extraDay']).toBe(2);
    expect(standingHints(g).filter((x) => x.level === 'win')).toEqual([]);
  });

  it('a Demon killed at night (not executed) still loses', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'mastermind'], ['Cat', 'gambler'], ['Dan', 'chambermaid'], ['Eve', 'sailor']]), 2);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Ana').id, cause: 'night', by: 'assassin' }]);
    expect(standingHints(g).some((x) => x.level === 'win')).toBe(true);
  });
});

describe('Assassin', () => {
  it('kills through protection, once per game', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'assassin'], ['Cat', 'sailor'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 2);
    g = resolve(g, stepFor(g, 'assassin'), { targets: ids(g, 'Cat') });
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Cat'));
    expect(labels(g, 'Ben')).toEqual(['No Ability']);
    expect(stepFor(g, 'assassin').wakes).toBe(true); // used tonight still "woke"
    g = toNight(g, 3);
    expect(stepFor(g, 'assassin').wakes).toBe('Already used');
  });
});

describe('Gambler', () => {
  it('wrong guess dies, right guess or drunk does not', () => {
    const g = toNight(base(), 2);
    const st = stepFor(g, 'gambler');
    expect(kills(outcome(g, st, { targets: ids(g, 'Ben'), characters: ['innkeeper'] }).effects)).toEqual([]);
    expect(kills(outcome(g, st, { targets: ids(g, 'Ben'), characters: ['sailor'] }).effects)).toEqual(ids(g, 'Gus'));
    const g2 = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Gus').id, source: 'sailor', label: 'Drunk' }]);
    expect(kills(outcome(g2, stepFor(g2, 'gambler'), { targets: ids(g2, 'Ben'), characters: ['sailor'] }).effects)).toEqual([]);
  });
});

describe('Gossip', () => {
  it('a true statement means a player dies tonight', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'gossip'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    const act = rulesFor('gossip')!.day![0];
    expect(act.available!(ctxFor(g, 'gossip', 'Ben'))).toBe(true);
    g = applyEffects(g, act.resolve(ctxFor(g, 'gossip', 'Ben'), { targets: [], characters: [], yes: true, note: 'Cat is the Godfather' }));
    expect(act.available!(ctxFor(g, 'gossip', 'Ben'))).not.toBe(true);
    g = startNight(g);
    expect(stepFor(g, 'gossip').wakes).toBe(true);
    expect(kills(outcome(g, stepFor(g, 'gossip'), { targets: ids(g, 'Eve') }).effects)).toEqual(ids(g, 'Eve'));
    g = toNight(g, 3);
    expect(stepFor(g, 'gossip').wakes).toBe('No statement today');
  });
});

describe('Grandmother', () => {
  it('learns the grandchild and dies if the Demon kills them', () => {
    let g = game('bmr', [['Ana', 'po'], ['Ben', 'grandmother'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]);
    const task = rulesFor('grandmother')!.setup![0];
    expect(task.choose.playerFilter!(ctxFor(g, 'grandmother', 'Ben'), seat(g, 'Cat'), [])).toBe('Evil');
    g = applyEffects(g, task.resolve(ctxFor(g, 'grandmother', 'Ben'), { targets: ids(g, 'Dan'), characters: [] }));
    g = toNight(g, 1);
    expect(info(g, stepFor(g, 'grandmother'))?.headline).toContain('Chambermaid');
    g = toNight(g, 2);
    expect(stepFor(g, 'grandmother').wakes).not.toBe(true);
    g = resolve(g, stepFor(g, 'po'), { targets: ids(g, 'Dan') });
    expect(stepFor(g, 'grandmother').wakes).toBe(true);
    g = resolve(g, stepFor(g, 'grandmother'));
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Dan', 'Ben'));
  });
});

describe('Moonchild', () => {
  it('on death chooses a player; a good choice dies that night', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'moonchild'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    g = dayExecute(g, 'Ben');
    expect(deathHints(g, seat(g, 'Ben').id, 'execution').some((h) => h.source === 'moonchild')).toBe(true);
    const act = rulesFor('moonchild')!.day![0];
    expect(act.available!(ctxFor(g, 'moonchild', 'Ben'))).toBe(true);
    g = applyEffects(g, act.resolve(ctxFor(g, 'moonchild', 'Ben'), { targets: ids(g, 'Dan'), characters: [] }));
    g = startNight(g);
    const st = stepFor(g, 'moonchild');
    expect(st.wakes).toBe(true);
    expect(kills(outcome(g, st).effects)).toEqual(ids(g, 'Dan'));
  });

  it('an evil choice does nothing', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'moonchild'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    g = dayExecute(g, 'Ben');
    g = applyEffects(g, rulesFor('moonchild')!.day![0].resolve(ctxFor(g, 'moonchild', 'Ben'), { targets: ids(g, 'Cat'), characters: [] }));
    g = startNight(g);
    expect(kills(outcome(g, stepFor(g, 'moonchild')).effects)).toEqual([]);
  });
});

describe('Professor', () => {
  it('resurrects a dead Townsfolk once', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'professor'], ['Cat', 'godfather'], ['Dan', 'chambermaid', { dead: true }], ['Eve', 'tinker', { dead: true }], ['Fay', 'gambler']]), 2);
    expect(illegal(g, stepFor(g, 'professor'), 'Fay')).toBe('Alive');
    const o = outcome(g, stepFor(g, 'professor'), { targets: ids(g, 'Eve') });
    expect(o.effects.some((e) => e.type === 'revive')).toBe(false);
    g = resolve(g, stepFor(g, 'professor'), { targets: ids(g, 'Dan') });
    expect(seat(g, 'Dan').dead).toBe(false);
    g = toNight(g, 3);
    expect(stepFor(g, 'professor').wakes).toBe('Already used');
  });
});

describe('Professor (same night)', () => {
  it('can resurrect a Townsfolk the Assassin killed earlier tonight', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'professor'], ['Cat', 'assassin'], ['Dan', 'fool'], ['Eve', 'gambler']]), 2);
    g = resolve(g, stepFor(g, 'assassin'), { targets: ids(g, 'Dan') });
    expect(g.night?.pendingDeaths.map((p) => p.seatId)).toEqual(ids(g, 'Dan'));
    expect(illegal(g, stepFor(g, 'professor'), 'Dan')).toBe(null);
    g = resolve(g, stepFor(g, 'professor'), { targets: ids(g, 'Dan') });
    g = dawn(g);
    expect(seat(g, 'Dan').dead).toBe(false);
  });
});

describe('Chambermaid', () => {
  it('counts players who wake for their own ability tonight (before or after)', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'innkeeper'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gossip'], ['Fay', 'tinker'], ['Gus', 'gambler']]), 2);
    const st = stepFor(g, 'chambermaid');
    expect(info(g, st, { targets: ids(g, 'Ben', 'Gus') })?.cards?.[0].number).toBe(2);
    // Godfather doesn't wake (no Outsider died); Tinker & Gossip never wake.
    expect(info(g, st, { targets: ids(g, 'Cat', 'Fay') })?.cards?.[0].number).toBe(0);
    expect(info(g, st, { targets: ids(g, 'Ana', 'Eve') })?.cards?.[0].number).toBe(1);
    expect(illegal(g, st, 'Dan')).toBe('Not themself');
  });

  it('an exorcised Demon did not wake for their ability', () => {
    let g = toNight(game('bmr', [['Ana', 'shabaloth'], ['Ben', 'exorcist'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 2);
    g = resolve(g, stepFor(g, 'exorcist'), { targets: ids(g, 'Ana') });
    expect(info(g, stepFor(g, 'chambermaid'), { targets: ids(g, 'Ana', 'Ben') })?.cards?.[0].number).toBe(1);
  });
});

describe('Goon', () => {
  it('the first chooser is drunk (their ability fails) and the Goon turns their alignment', () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'goon'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 2);
    const o = outcome(g, stepFor(g, 'po'), { targets: ids(g, 'Ben') });
    expect(o.hints.find((x) => x.source === 'goon')?.text).toContain('Ana');
    g = resolve(g, stepFor(g, 'po'), { targets: ids(g, 'Ben') });
    expect(labels(g, 'Ana')).toEqual(['Drunk']);
    expect(g.night?.pendingDeaths).toEqual([]);
    expect(seat(g, 'Ben').alignment).toBe('evil');
    expect(standingHints(g).some((x) => x.source === 'goon')).toBe(false);
  });
});

describe('Goon (second chooser)', () => {
  it("only the first chooser is affected: the Innkeeper is drunk, a later Devil's Advocate works", () => {
    let g = toNight(game('bmr', [['Ana', 'po'], ['Ben', 'goon'], ['Cat', 'devilsadvocate'], ['Dan', 'innkeeper'], ['Eve', 'gambler']]), 2);
    g = resolve(g, stepFor(g, 'innkeeper'), { targets: ids(g, 'Ben', 'Eve'), yes: false });
    expect(labels(g, 'Dan')).toEqual(['Drunk']);
    expect(labels(g, 'Ben')).toEqual([]);
    g = resolve(g, stepFor(g, 'devilsadvocate'), { targets: ids(g, 'Ben') });
    expect(labels(g, 'Ben')).toEqual(['Survives Execution']);
    expect(labels(g, 'Cat')).toEqual([]);
    expect(seat(g, 'Ben').alignment).toBe('good');
  });
});

describe('Minstrel', () => {
  it('a Minion executed makes everyone else drunk until dusk tomorrow', () => {
    let g = toDay(game('bmr', [['Ana', 'po'], ['Ben', 'minstrel'], ['Cat', 'godfather'], ['Dan', 'chambermaid'], ['Eve', 'gambler']]), 1);
    g = dayExecute(g, 'Cat');
    const h = deathHints(g, seat(g, 'Cat').id, 'execution').find((x) => x.source === 'minstrel');
    g = applyEffects(g, h!.effects!);
    expect(labels(g, 'Ben')).toEqual(['Everyone Is Drunk']);
    g = toDay(g, 2);
    expect(standingHints(g).some((x) => x.source === 'minstrel')).toBe(false);
    g = startNight(g);
    expect(standingHints(g).some((x) => x.source === 'minstrel')).toBe(true);
  });
});

describe('Tinker', () => {
  it('the storyteller may kill the Tinker, unless drunk or protected', () => {
    const g = toNight(base({ Gus: 'tinker' }), 2);
    expect(kills(outcome(g, stepFor(g, 'tinker'), { yes: true }).effects)).toEqual(ids(g, 'Gus'));
    expect(outcome(g, stepFor(g, 'tinker'), { yes: false }).effects).toEqual([]);
    const d = toDay(base({ Gus: 'tinker' }), 1);
    const act = rulesFor('tinker')!.day![0];
    expect(act.available!(ctxFor(d, 'tinker', 'Gus'))).toBe(true);
  });
});

describe('Godfather setup', () => {
  it('accepts -1 or +1 Outsider', async () => {
    const { checkBag } = await import('../../engine/setup');
    const s = game('bmr', []).script;
    const plus = ['po', 'godfather', 'devilsadvocate', 'lunatic', 'goon', 'moonchild', 'exorcist', 'innkeeper', 'courtier', 'gambler', 'grandmother', 'tealady'];
    expect(checkBag(s, 12, plus).ok).toBe(true);
    const minus = ['po', 'godfather', 'devilsadvocate', 'lunatic', 'exorcist', 'innkeeper', 'courtier', 'gambler', 'grandmother', 'tealady', 'fool', 'sailor'];
    expect(checkBag(s, 12, minus).ok).toBe(true);
    const none = ['po', 'godfather', 'devilsadvocate', 'lunatic', 'goon', 'exorcist', 'innkeeper', 'courtier', 'gambler', 'grandmother', 'tealady', 'fool'];
    expect(checkBag(s, 12, none).ok).toBe(false);
  });
});

describe('Execution triggers', () => {
  it("Devil's Advocate: executed player gets a one-tap survive; the execution still counts", async () => {
    const { executionDeathHints } = await import('../../engine/hints');
    let g = toNight(base({ Cat: 'devilsadvocate' }), 1);
    g = resolve(g, stepFor(g, 'devilsadvocate'), { targets: ids(g, 'Fay') });
    g = toDay(g, 1);
    const h = executionHints(g, seat(g, 'Fay').id).find((x) => x.source === 'devilsadvocate');
    expect(h?.effects?.length).toBeTruthy();
    g = dayExecute(g, 'Fay');
    expect(seat(g, 'Fay').dead).toBe(true);
    expect(executionDeathHints(g, seat(g, 'Fay').id)).toEqual([]);
    g = applyEffects(g, h!.effects!);
    expect(seat(g, 'Fay').dead).toBe(false);
    expect(g.executions.filter((e) => e.day === 1)).toMatchObject([{ seatId: seat(g, 'Fay').id, died: false }]);
  });
  it('executing an Outsider surfaces the Godfather and the Moonchild', async () => {
    const { executionDeathHints } = await import('../../engine/hints');
    let g = toDay(base({ Dan: 'moonchild' }), 1);
    g = dayExecute(g, 'Dan');
    const srcs = executionDeathHints(g, seat(g, 'Dan').id).map((x) => x.source);
    expect(srcs).toContain('godfather');
    expect(srcs).toContain('moonchild');
  });
});

describe('Audit: Exorcist & Godfather', () => {
  const ex = () => game('bmr', [['Ana', 'po'], ['Ben', 'exorcist'], ['Cat', 'godfather'], ['Dan', 'sailor'], ['Eve', 'fool'], ['Fay', 'spy'], ['Gus', 'gambler']]);
  it('Exorcist choosing the Demon: Demon is woken and does not act; not the same player twice', () => {
    let g = toNight(ex(), 2);
    const step = stepFor(g, 'exorcist');
    const i = info(g, step, { targets: ids(g, 'Ana') })!;
    expect(i.headline).toMatch(/Wake Ana/);
    const o = outcome(g, step, { targets: ids(g, 'Ana') });
    expect(o.effects.some((e) => e.type === 'memory' && e.key.startsWith('exorcist:night'))).toBe(true);
    g = resolve(g, step, { targets: ids(g, 'Ana') });
    g = dawn(g);
    g = startNight(g);
    expect(illegal(g, stepFor(g, 'exorcist'), 'Ana')).toBe('Chosen last night');
  });
  it('Exorcist choosing a non-Demon does nothing', () => {
    const g = toNight(ex(), 2);
    const i = info(g, stepFor(g, 'exorcist'), { targets: ids(g, 'Dan') })!;
    expect(i.headline).toMatch(/not the Demon/);
    expect(outcome(g, stepFor(g, 'exorcist'), { targets: ids(g, 'Dan') }).effects.some((e) => e.type === 'memory')).toBe(false);
  });
  it('a drunk Exorcist does not stop the Demon, and the headline says not to wake them', () => {
    let g = game('bmr', [['Ana', 'po'], ['Ben', 'exorcist'], ['Cat', 'godfather'], ['Dan', 'sailor'], ['Eve', 'fool'], ['Fay', 'spy'], ['Gus', 'gambler']]);
    g = toNight(g, 2);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Ben').id, source: 'sailor', label: 'Drunk' }]);
    const step = stepFor(g, 'exorcist');
    expect(info(g, step, { targets: ids(g, 'Ana') })!.headline).toMatch(/don’t wake/);
    expect(outcome(g, step, { targets: ids(g, 'Ana') }).effects.some((e) => e.type === 'memory')).toBe(false);
  });
  it('Godfather: a Spy may be shown as an extra Outsider (caveat)', () => {
    const g = toNight(ex(), 1);
    const cav = info(g, stepFor(g, 'godfather'))!.caveats ?? [];
    expect(cav.map((h) => h.text).join()).toMatch(/Fay \(Spy\) may register as an Outsider/);
  });
});

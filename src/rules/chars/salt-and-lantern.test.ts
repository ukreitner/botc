import { describe, expect, it } from 'vitest';
import { applyEffects, effects, game, hints, ids, illegal, info, outcome, resolve, seat, stepFor, steps, toDay, toNight, dawn, startNight, type SeatSpec } from '../../test/util';
import { execute, nominate, closeVote, recordShown, update } from '../../engine/game';
import { dawnHints, dayActionOutcome, dayActionsFor, deathHints, duskHints, executionHints, standingHints } from '../../engine/hints';
import { makeCtx } from '../ctx';
import { maxPlayers } from '../common';
import { rulesFor } from '../registry';
import type { Game } from '../../engine/types';

const SL = 'salt-and-lantern';

function dayAction(g: Game, cid: string, who: string, id: string) {
  const a = rulesFor(cid)!.day!.find((d) => d.id === id)!;
  const ctx = makeCtx(g, cid, seat(g, who));
  return {
    available: () => a.available?.(ctx) ?? true,
    illegal: (t: string) => a.choose?.playerFilter?.(ctx, seat(g, t), []) ?? null,
    hints: (targets: string[] = []) => a.hints?.(ctx, { targets: ids(g, ...targets), characters: [] }) ?? [],
    apply: (targets: string[] = []) => applyEffects(g, a.resolve(ctx, { targets: ids(g, ...targets), characters: [] })),
  };
}

const kill = (g: Game, name: string) => update(g, (d) => void ((seat(d, name).dead = true), d.deaths.push({ seatId: seat(d, name).id, phase: 'night', n: 1, cause: 'demon' })));

describe('Cartographer & Stowaway seat maths', () => {
  const base: SeatSpec[] = [
    ['Ana', 'cartographer'],
    ['Ben', 'chef'],
    ['Cat', 'stowaway'],
    ['Dan', 'wrecker'],
    ['Eve', 'empath'],
    ['Fay', 'siren'],
    ['Gus', 'fortuneteller'],
  ];

  it('counts seats to the nearest evil, skipping the Stowaway', () => {
    const g = toNight(game(SL, base), 1);
    // Ana -> Ben -> (Cat skipped) -> Dan = 2; other way Gus, Fay = 2.
    const r = info(g, stepFor(g, 'cartographer'))!;
    expect(r.cards?.[0].number).toBe(2);
    expect(r.detail).toContain('Cat');
  });

  it('a poisoned Stowaway counts as a seat', () => {
    const g = toNight(game(SL, base.map((s) => (s[1] === 'stowaway' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 1);
    expect(info(g, stepFor(g, 'cartographer'))!.cards?.[0].number).toBe(2);
    expect(info(g, stepFor(g, 'cartographer'))!.caveats?.some((c) => c.text.includes('Stowaway'))).toBe(true);
  });

  it('a neighbour is 1, and the Recluse misregistration is quantified', () => {
    const g = toNight(game(SL, [['Ana', 'cartographer'], ['Ben', 'recluse'], ['Cat', 'chef'], ['Dan', 'imp'], ['Eve', 'empath'], ['Fay', 'virgin']]), 1);
    const r = info(g, stepFor(g, 'cartographer'))!;
    expect(r.cards?.[0].number).toBe(3);
    expect(r.caveats?.some((c) => c.text.includes('would be 1'))).toBe(true);
  });

  it('Stowaway surfaces corrected Chef and Empath numbers', () => {
    // Dan (evil) - Cat (Stowaway) - ... Eve empath neighbours: Dan & Fay (both evil) -> 2 with skip.
    const g = toNight(game(SL, [['Ana', 'cartographer'], ['Ben', 'chef'], ['Dan', 'wrecker'], ['Cat', 'stowaway'], ['Fay', 'siren'], ['Eve', 'empath'], ['Gus', 'virgin']]), 1);
    const hs = standingHints(g).map((h) => h.text);
    // Dan, Cat, Fay: without skip 0 pairs, with skip 1 pair.
    expect(hs.some((t) => t.includes("Ben's Chef number is 1, not 0"))).toBe(true);
    const g2 = toNight(game(SL, [['Ana', 'cartographer'], ['Dan', 'wrecker'], ['Cat', 'stowaway'], ['Eve', 'empath'], ['Fay', 'siren'], ['Gus', 'virgin']]), 1);
    // Eve: without skip Cat & Fay -> 1; with skip Dan & Fay -> 2.
    expect(standingHints(g2).some((h) => h.text.includes("Eve's Empath number is 2, not 1"))).toBe(true);
  });
});

describe('Stowaway in the Chef & Empath info itself (QA)', () => {
  it('the Chef and Empath headlines skip the Stowaway seat', () => {
    const g = toNight(game(SL, [['Ana', 'cartographer'], ['Ben', 'chef'], ['Dan', 'wrecker'], ['Cat', 'stowaway'], ['Fay', 'siren'], ['Eve', 'empath'], ['Gus', 'virgin']]), 1);
    expect(outcome(g, stepFor(g, 'chef')).info!.cards?.[0].number).toBe(1);
    const g2 = toNight(game(SL, [['Ana', 'cartographer'], ['Dan', 'wrecker'], ['Cat', 'stowaway'], ['Eve', 'empath'], ['Fay', 'siren'], ['Gus', 'virgin']]), 1);
    const r = outcome(g2, stepFor(g2, 'empath')).info!;
    expect(r.cards?.[0].number).toBe(2);
    expect(r.detail).toContain('Dan and Fay');
  });

  it("a player killed earlier tonight doesn't wake and isn't an alive neighbour", () => {
    let g = toNight(game(SL, [['Ana', 'siren'], ['Ben', 'empath'], ['Cat', 'chef'], ['Dan', 'wrecker'], ['Eve', 'virgin'], ['Fay', 'pearldiver'], ['Gus', 'recluse']]), 2);
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') });
    // Ben's alive neighbours are now Ana (Siren) and Dan (Wrecker).
    expect(outcome(g, stepFor(g, 'empath')).info!.cards?.[0].number).toBe(2);
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Ben') });
    expect(stepFor(g, 'empath').wakes).toBe('Died tonight');
  });
});

describe('Wrecker redirects the Fortune Teller (QA)', () => {
  it("the Fortune Teller's Wrecked pick resolves on the other Wrecked player, with a hint", () => {
    let g = toNight(game(SL, [['Ana', 'lighthousekeeper'], ['Ben', 'chef'], ['Cat', 'wrecker'], ['Dan', 'siren'], ['Eve', 'pearldiver'], ['Fay', 'fortuneteller'], ['Gus', 'virgin']]), 1);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Gus') });
    // Fay picks Ben (Wrecked) + Ana: resolves Gus + Ana -> NO.
    const o = outcome(g, stepFor(g, 'fortuneteller'), { targets: ids(g, 'Ben', 'Ana') });
    expect(o.hints.some((h) => h.text.includes('Ben is Wrecked') && h.text.includes('Gus'))).toBe(true);
    expect(o.info!.cards?.[0].kind).toBe('no');
    // Without a Wrecked pick nothing changes.
    expect(outcome(g, stepFor(g, 'fortuneteller'), { targets: ids(g, 'Dan', 'Ana') }).hints.some((h) => h.source === 'wrecker')).toBe(false);
  });
});

describe('Wrecker', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'lighthousekeeper'],
    ['Ben', 'recluse'],
    ['Cat', 'wrecker'],
    ['Dan', 'imp'],
    ['Eve', 'pearldiver'],
    ['Fay', 'fortuneteller'],
    ['Gus', 'chef'],
  ];

  it('cannot choose a Demon character (even dead); the Recluse is legal', () => {
    let g = toNight(game(SL, seats), 1);
    const st = stepFor(g, 'wrecker');
    expect(illegal(g, st, 'Dan')).toBe('Demon character');
    expect(illegal(g, st, 'Ben')).toBeNull();
    g = update(g, (d) => void (seat(d, 'Dan').dead = true));
    expect(illegal(g, stepFor(g, 'wrecker'), 'Dan')).toBe('Demon character');
  });

  it('marks two Wrecked that expire at dawn; poisoned Wrecker marks nothing', () => {
    let g = toNight(game(SL, seats), 1);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Gus') });
    expect(g.seats.filter((s) => s.reminders.some((r) => r.label === 'Wrecked')).map((s) => s.name)).toEqual(['Ben', 'Gus']);
    expect(standingHints(g).some((h) => h.text.includes('Fay (Fortune Teller)'))).toBe(true);
    g = dawn(g);
    expect(g.seats.some((s) => s.reminders.length)).toBe(false);
    const p = toNight(game(SL, seats.map((s) => (s[1] === 'wrecker' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 1);
    expect(effects(p, stepFor(p, 'wrecker'), { targets: ids(p, 'Ben', 'Gus') }).some((e) => e.type === 'reminder')).toBe(false);
  });
});

describe('Lighthouse Keeper', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'lighthousekeeper'],
    ['Ben', 'chef'],
    ['Cat', 'wrecker'],
    ['Dan', 'kraken'],
    ['Eve', 'empath'],
    ['Fay', 'stowaway'],
  ];

  it('protects from the Demon and announces where the light fell (after a Wrecker redirect)', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Eve') });
    const st = stepFor(g, 'lighthousekeeper');
    expect(illegal(g, st, 'Ana')).toBe('Not themself');
    expect(hints(g, st, { targets: ids(g, 'Ben') }).some((h) => h.text.includes('chooses Eve instead'))).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Ben') });
    expect(seat(g, 'Eve').reminders.some((r) => r.label === 'Safe')).toBe(true);
    // Kraken on Eve fails.
    const k = outcome(g, stepFor(g, 'kraken'), { targets: ids(g, 'Eve') });
    expect(k.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(k.hints.some((h) => h.text.includes('Safe (Lighthouse Keeper)'))).toBe(true);
    g = dawn(g);
    const dh = dawnHints(g).map((h) => h.text);
    expect(dh.some((t) => t.includes('the lantern fell on Eve') && t.includes('Wrecker'))).toBe(true);
  });

  it('a poisoned Keeper protects nobody; the announcement may name anyone', () => {
    let g = toNight(game(SL, seats.map((s) => (s[0] === 'Ana' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 2);
    g = resolve(g, stepFor(g, 'lighthousekeeper'), { targets: ids(g, 'Ben') });
    expect(seat(g, 'Ben').reminders.length).toBe(0);
    g = dawn(g);
    expect(dawnHints(g).some((h) => h.text.includes('name any player'))).toBe(true);
  });

  it('a Wrecker redirect onto the Keeper themself does not happen', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ana', 'Ben') });
    g = resolve(g, stepFor(g, 'lighthousekeeper'), { targets: ids(g, 'Ben') });
    expect(seat(g, 'Ben').reminders.some((r) => r.label === 'Safe')).toBe(true);
  });
});

describe('Harbourmaster', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'harbourmaster'],
    ['Ben', 'chef'],
    ['Cat', 'albatross'],
    ['Dan', 'kraken'],
    ['Eve', 'empath'],
  ];

  it('closing the harbour stops every night death, once per game', () => {
    let g = toDay(game(SL, seats), 1);
    const a = dayAction(g, 'harbourmaster', 'Ana', 'close');
    expect(a.available()).toBe(true);
    g = a.apply();
    expect(seat(g, 'Ana').reminders.map((r) => r.label)).toEqual(['Closed']);
    expect(dayAction(g, 'harbourmaster', 'Ana', 'close').available()).toBe('Already used');
    g = startNight(g);
    expect(standingHints(g).some((h) => h.text.includes('harbour is closed'))).toBe(true);
    const k = outcome(g, stepFor(g, 'kraken'), { targets: ids(g, 'Ben') });
    expect(k.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(k.hints.some((h) => h.text.includes('harbour is closed'))).toBe(true);
    g = dawn(g);
    expect(seat(g, 'Ana').reminders).toEqual([]);
  });

  it('drunk or poisoned: the closure silently fails and is spent', () => {
    let g = toDay(game(SL, seats.map((s) => (s[0] === 'Ana' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 1);
    const a = dayAction(g, 'harbourmaster', 'Ana', 'close');
    expect(a.hints().some((h) => h.text.includes('silently fails'))).toBe(true);
    g = a.apply();
    expect(seat(g, 'Ana').reminders.some((r) => r.label === 'Closed')).toBe(false);
    expect(dayAction(g, 'harbourmaster', 'Ana', 'close').available()).toBe('Already used');
  });
});

describe('Pearl Diver', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'pearldiver'],
    ['Ben', 'drunk', { perceived: 'chef' }],
    ['Cat', 'wrecker'],
    ['Dan', 'imp'],
    ['Eve', 'empath'],
    ['Fay', 'virgin'],
  ];

  it('only night-dead players; shows the true character', () => {
    let g = toNight(game(SL, seats), 1);
    g = dawn(g);
    g = execute(g, seat(g, 'Fay').id);
    g = startNight(g);
    g = applyEffects(g, [{ type: 'kill', seatId: seat(g, 'Ben').id, cause: 'demon', by: 'imp', deferred: true }]);
    const st = stepFor(g, 'pearldiver');
    expect(illegal(g, st, 'Fay')).toBe('Executed / died by day');
    expect(illegal(g, st, 'Eve')).toBe('Alive');
    expect(illegal(g, st, 'Ben')).toBeNull(); // killed tonight
    expect(info(g, st, { targets: ids(g, 'Ben') })!.headline).toBe('Show the Drunk token');
  });

  it('nobody died at night: shake head', () => {
    const g = toNight(game(SL, seats), 2);
    expect(info(g, stepFor(g, 'pearldiver'))!.headline).toContain('Shake head');
  });

  it('Wrecker redirect only onto another night-dead player', () => {
    let g = toNight(game(SL, seats), 2);
    g = kill(g, 'Ben');
    g = kill(g, 'Eve');
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Eve') });
    expect(info(g, stepFor(g, 'pearldiver'), { targets: ids(g, 'Ben') })!.headline).toBe('Show the Empath token');
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Fay') });
    const st = stepFor(g, 'pearldiver');
    expect(info(g, st, { targets: ids(g, 'Ben') })!.headline).toBe('Show the Drunk token');
    expect(hints(g, st, { targets: ids(g, 'Ben') }).some((h) => h.text.includes('choice stands'))).toBe(true);
  });
});

describe('Navigator', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'navigator'],
    ['Ben', 'wrecker'],
    ['Cat', 'stowaway', { alignment: 'evil' }],
    ['Dan', 'chef'],
    ['Eve', 'siren'],
    ['Fay', 'empath'],
  ];

  it('counts alive evil strictly between, clockwise, skipping the Stowaway; once per game', () => {
    let g = toNight(game(SL, seats), 2);
    const st = stepFor(g, 'navigator');
    // Ana -> Fay clockwise: Ben (evil), Cat (Stowaway, skipped even though evil), Dan, Eve (evil) = 2
    expect(info(g, st, { targets: ids(g, 'Ana', 'Fay') })!.cards?.[0].number).toBe(2);
    // Fay -> Ben clockwise: Ana = 0
    expect(info(g, st, { targets: ids(g, 'Fay', 'Ben') })!.cards?.[0].number).toBe(0);
    g = resolve(g, st, { targets: ids(g, 'Ana', 'Fay') });
    g = toNight(g, 3);
    expect(stepFor(g, 'navigator').wakes).toBe('Already used');
  });

  it('declining keeps the ability', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'navigator'), { targets: [] });
    g = toNight(g, 3);
    expect(stepFor(g, 'navigator').wakes).toBe(true);
  });

  it('Wrecker swapping both endpoints reverses the walk', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ana', 'Dan') });
    const st = stepFor(g, 'navigator');
    // Ana -> Dan would be Ben (+ Cat skipped) = 1; swapped: Dan -> Ana: Eve, Fay = 1 ... use Fay endpoint instead
    // Picks Ana, Fay -> Dan, Fay: Eve = 1
    expect(info(g, st, { targets: ids(g, 'Ana', 'Fay') })!.cards?.[0].number).toBe(1);
    expect(hints(g, st, { targets: ids(g, 'Dan', 'Ana') }).some((h) => h.text.includes('other way'))).toBe(true);
    // Dan -> Ana clockwise would be Eve, Fay = 1; swapped (Ana -> Dan) = Ben = 1 (Cat skipped)
    expect(info(g, st, { targets: ids(g, 'Dan', 'Ana') })!.detail).toContain('Clockwise from Ana to Dan');
  });

  it('a Drunk-Navigator only gets one go too', () => {
    let g = toNight(game(SL, [['Ana', 'drunk', { perceived: 'navigator' }], ['Ben', 'wrecker'], ['Dan', 'chef'], ['Eve', 'siren'], ['Fay', 'empath']]), 2);
    g = resolve(g, stepFor(g, 'navigator'), { targets: ids(g, 'Ben', 'Fay') });
    g = toNight(g, 3);
    expect(stepFor(g, 'navigator').wakes).toBe('Already used');
  });
});

describe('Ferryman', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'saltlanternferryman'],
    ['Ben', 'chef'],
    ['Cat', 'wrecker'],
    ['Dan', 'kraken'],
    ['Eve', 'empath'],
    ['Fay', 'virgin'],
  ];

  function killedTonight(g: Game, ...who: string[]) {
    return applyEffects(g, who.map((w) => ({ type: 'kill' as const, seatId: seat(g, w).id, cause: 'demon' as const, by: 'kraken', deferred: true })));
  }

  it('killed at night: chooses another dead player; good returns', () => {
    let g = toNight(game(SL, seats), 2);
    g = kill(g, 'Ben');
    g = killedTonight(g, 'Ana');
    const st = stepFor(g, 'saltlanternferryman');
    expect(st.wakes).toBe(true);
    expect(illegal(g, st, 'Ana')).toBe('Not themself');
    expect(illegal(g, st, 'Eve')).toBe('Alive');
    g = resolve(g, st, { targets: ids(g, 'Ben') });
    expect(seat(g, 'Ben').dead).toBe(false);
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Crossing']);
    g = dawn(g);
    expect(dawnHints(g).some((h) => h.text.includes('Ben has returned'))).toBe(true);
    expect(seat(g, 'Ana').dead).toBe(true);
  });

  it('evil target or drunk/poisoned Ferryman: no crossing', () => {
    let g = toNight(game(SL, seats), 2);
    g = kill(g, 'Cat');
    g = killedTonight(g, 'Ana');
    expect(info(g, stepFor(g, 'saltlanternferryman'), { targets: ids(g, 'Cat') })!.headline).toContain('evil');
    let p = toNight(game(SL, seats.map((s) => (s[0] === 'Ana' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 2);
    p = kill(p, 'Ben');
    p = killedTonight(p, 'Ana');
    p = resolve(p, stepFor(p, 'saltlanternferryman'), { targets: ids(p, 'Ben') });
    expect(seat(p, 'Ben').dead).toBe(true);
  });

  it('nobody else dead: no crossing', () => {
    let g = toNight(game(SL, seats), 2);
    g = killedTonight(g, 'Ana');
    expect(stepFor(g, 'saltlanternferryman').wakes).toContain('Nobody else');
  });

  it('Wrecker jinx: both the chosen player and the dead Ferryman Wrecked → the Ferryman returns', () => {
    let g = toNight(game(SL, seats), 2);
    g = kill(g, 'Cat'); // the original choice may be evil
    g = killedTonight(g, 'Ana');
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ana', 'Cat') });
    const st = stepFor(g, 'saltlanternferryman');
    expect(hints(g, st, { targets: ids(g, 'Cat') }).some((h) => h.text.includes('Ferryman themself'))).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Cat') });
    g = dawn(g);
    expect(seat(g, 'Ana').dead).toBe(false);
    expect(seat(g, 'Cat').dead).toBe(true);
  });

  it('ordinary Wrecker swap between dead players; never onto a living one', () => {
    let g = toNight(game(SL, seats), 2);
    g = kill(g, 'Ben');
    g = kill(g, 'Fay');
    g = killedTonight(g, 'Ana');
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Fay') });
    expect(info(g, stepFor(g, 'saltlanternferryman'), { targets: ids(g, 'Ben') })!.headline).toBe('Fay is resurrected');
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ben', 'Eve') });
    expect(info(g, stepFor(g, 'saltlanternferryman'), { targets: ids(g, 'Ben') })!.headline).toBe('Ben is resurrected');
  });

  it('executed: day choice resolves tonight without a redirect; DA-survived execution makes no crossing', () => {
    let g = toDay(game(SL, seats), 1);
    g = update(g, (d) => void ((seat(d, 'Ben').dead = true), d.deaths.push({ seatId: seat(d, 'Ben').id, phase: 'night', n: 1, cause: 'demon' })));
    g = execute(g, seat(g, 'Ana').id);
    expect(deathHints(g, seat(g, 'Ana').id, 'execution').some((h) => h.text.includes('Ferryman day action'))).toBe(true);
    const a = dayAction(g, 'saltlanternferryman', 'Ana', 'crossing');
    expect(a.available()).toBe(true);
    g = a.apply(['Ben']);
    g = startNight(g);
    g = resolve(g, stepFor(g, 'wrecker'), { targets: ids(g, 'Ana', 'Ben') });
    const st = stepFor(g, 'saltlanternferryman');
    expect(st.wakes).toBe(true);
    // The night step needs no pick (the UI's Done button is enabled).
    expect(maxPlayers(makeCtx(g, 'saltlanternferryman', seat(g, 'Ana')), st.action?.choose)).toBe(0);
    g = resolve(g, st, {});
    expect(seat(g, 'Ben').dead).toBe(false);

    let s = toDay(game(SL, seats), 1);
    s = execute(s, seat(s, 'Ana').id, { dies: false });
    s = startNight(s);
    expect(stepFor(s, 'saltlanternferryman').wakes).not.toBe(true);
  });
});

describe('Albatross', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'albatross'],
    ['Ben', 'chef'],
    ['Cat', 'devilsadvocate'],
    ['Dan', 'kraken'],
    ['Eve', 'harbourmaster'],
  ];

  function executeAlbatross(g: Game, nominator: string, dies = true) {
    g = nominate(g, seat(g, nominator).id, seat(g, 'Ana').id);
    const nom = g.nominations.at(-1)!;
    g = closeVote(g, nom.id, ids(g, 'Ben', 'Cat', 'Dan'));
    return execute(g, seat(g, 'Ana').id, { dies, nominationId: nom.id });
  }

  it('executed → nominator Cursed, dies at dusk (immediately, before the Poisoner)', () => {
    let g = executeAlbatross(toDay(game(SL, seats), 1), 'Ben');
    const h = executionHints(g, seat(g, 'Ana').id).find((x) => x.action)!;
    expect(h.action).toBe('Curse Ben');
    g = applyEffects(g, h.effects!);
    g = startNight(g);
    const d = duskHints(g).find((x) => x.action === 'Ben dies')!;
    expect(d).toBeTruthy();
    const st = stepFor(g, 'albatross');
    expect(st.wakes).toBe(true);
    g = resolve(g, st);
    expect(seat(g, 'Ben').dead).toBe(true);
    expect(g.deaths.at(-1)).toMatchObject({ phase: 'night', by: 'albatross' });
    expect(seat(g, 'Ben').reminders).toEqual([]);
  });

  it('Devil\'s Advocate jinx: executed-but-alive Albatross still curses', () => {
    const g = executeAlbatross(toDay(game(SL, seats), 1), 'Ben', false);
    expect(executionHints(g, seat(g, 'Ana').id).some((x) => x.action === 'Curse Ben')).toBe(true);
  });

  it('the Demon nominating is flagged; a closed harbour blocks the curse', () => {
    let g = toDay(game(SL, seats), 1);
    g = dayAction(g, 'harbourmaster', 'Eve', 'close').apply();
    g = executeAlbatross(g, 'Dan');
    const h = executionHints(g, seat(g, 'Ana').id).find((x) => x.action)!;
    expect(h.text).toContain('good wins');
    g = applyEffects(g, h.effects!);
    g = startNight(g);
    const o = outcome(g, stepFor(g, 'albatross'));
    expect(o.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(o.hints.some((x) => x.text.includes('harbour is closed'))).toBe(true);
  });

  it('a drunk Albatross curses nobody', () => {
    const g = executeAlbatross(toDay(game(SL, seats.map((s) => (s[0] === 'Ana' ? [s[0], s[1], { reminders: [['generic', 'Poisoned']] }] : s)) as SeatSpec[]), 1), 'Ben');
    expect(executionHints(g, seat(g, 'Ana').id).some((x) => x.action)).toBe(false);
  });
});

describe('Harbourmaster (perceived)', () => {
  it('a Drunk who thinks they are the Harbourmaster sees the action, but the harbour stays open', () => {
    const g = toDay(game(SL, [['Ana', 'drunk', { perceived: 'harbourmaster' }], ['Ben', 'wrecker'], ['Dan', 'chef'], ['Eve', 'siren'], ['Fay', 'empath']]), 1);
    const [entry] = dayActionsFor(g, seat(g, 'Ana'));
    expect(entry.characterId).toBe('harbourmaster');
    expect(entry.suppressed).toMatch(/Drunk/);
    const o = dayActionOutcome(g, seat(g, 'Ana'), entry, { targets: [], characters: [] });
    expect(o.effects.some((e) => e.type === 'reminder')).toBe(false);
    expect(o.effects.some((e) => e.type === 'memory')).toBe(true);
  });
});

describe('Smuggler', () => {
  it('replays exactly what the target was shown tonight, minus their character card', () => {
    let g = toNight(game(SL, [['Ana', 'empath'], ['Ben', 'smuggler'], ['Cat', 'siren'], ['Dan', 'chef'], ['Eve', 'virgin']]), 1);
    g = update(g, (d) => {
      recordShown(d, seat(d, 'Ana').id, 'x', { kind: 'youAre', characters: ['empath'] });
      recordShown(d, seat(d, 'Ana').id, 'empath', { kind: 'number', number: 1 });
    });
    const r = info(g, stepFor(g, 'smuggler'), { targets: ids(g, 'Ana') })!;
    expect(r.cards).toEqual([{ kind: 'number', number: 1 }]);
    expect(r.headline).toContain('1 finger');
    expect(info(g, stepFor(g, 'smuggler'), { targets: ids(g, 'Dan') })!.headline).toContain('learned nothing');
  });

  it('replays what a Siren-converted Outsider was shown (recorded via shownTo)', () => {
    let g = toNight(game(SL, [['Ana', 'albatross'], ['Ben', 'smuggler'], ['Cat', 'siren'], ['Dan', 'chef'], ['Eve', 'virgin']]), 2);
    const o = outcome(g, stepFor(g, 'siren'), { targets: ids(g, 'Ana') });
    expect(o.shownTo.map((x) => x.card.kind)).toEqual(['thisCharacterSelectedYou', 'youAre', 'youAreEvil']);
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Ana') });
    const r = info(g, stepFor(g, 'smuggler'), { targets: ids(g, 'Ana') })!;
    expect(r.cards?.map((c) => c.kind)).toEqual(['thisCharacterSelectedYou', 'youAreEvil']);
  });
});

describe('Siren', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'lighthousekeeper'],
    ['Ben', 'drunk', { perceived: 'chef' }],
    ['Cat', 'albatross'],
    ['Dan', 'siren'],
    ['Eve', 'empath'],
  ];

  it('first Outsider converts (no death), Drunk learns; later Outsiders die', () => {
    let g = toNight(game(SL, seats), 2);
    const o = outcome(g, stepFor(g, 'siren'), { targets: ids(g, 'Ben') });
    expect(o.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(o.hints[0].text).toContain('Drunk');
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Ben') });
    expect(seat(g, 'Ben').alignment).toBe('evil');
    expect(seat(g, 'Ben').perceived).toBeNull();
    expect(seat(g, 'Dan').reminders.map((r) => r.label)).toEqual(['Sung']);
    g = toNight(dawn(g), 3);
    expect(effects(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') })).toContainEqual(expect.objectContaining({ type: 'kill', seatId: seat(g, 'Cat').id }));
  });

  it('Safe or Closed blocks the conversion without spending it', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'lighthousekeeper'), { targets: ids(g, 'Cat') });
    const o = outcome(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') });
    expect(o.effects).toEqual([]);
    expect(o.hints[0].text).toContain('NOT spent');
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') });
    g = toNight(dawn(g), 3);
    expect(effects(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') })).toContainEqual(expect.objectContaining({ type: 'setAlignment', alignment: 'evil' }));
  });

  it('no shownTo cards when the Siren kills instead of converting', () => {
    let g = toNight(game(SL, seats), 2);
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Ben') });
    g = toNight(dawn(g), 3);
    expect(outcome(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') }).shownTo).toEqual([]);
  });

  it('a converted Outsider registers evil to the Empath (via alignment)', () => {
    let g = toNight(game(SL, [['Ana', 'empath'], ['Cat', 'albatross'], ['Dan', 'siren'], ['Eve', 'chef'], ['Fay', 'virgin']]), 2);
    expect(info(g, stepFor(g, 'empath'))!.cards?.[0].number).toBe(0);
    g = resolve(g, stepFor(g, 'siren'), { targets: ids(g, 'Cat') });
    expect(info(g, stepFor(g, 'empath'))!.cards?.[0].number).toBe(1);
  });
});

describe('Kraken', () => {
  const seats: SeatSpec[] = [
    ['Ana', 'chef'],
    ['Ben', 'poisoner'],
    ['Cat', 'kraken'],
    ['Dan', 'empath'],
    ['Eve', 'virgin'],
    ['Fay', 'lighthousekeeper'],
  ];

  it('one kill without Thrash', () => {
    const g = toNight(game(SL, seats), 2);
    const st = stepFor(g, 'kraken');
    expect(illegal(g, st, 'Eve', ['Dan'])).toBe('No Thrash: one kill only');
    expect(effects(g, st, { targets: ids(g, 'Dan', 'Eve') }).filter((e) => e.type === 'kill')).toHaveLength(1);
  });

  it('a Minion died today → Thrash: 2nd kill, each checked for Safe', () => {
    let g = toDay(game(SL, seats), 1);
    g = execute(g, seat(g, 'Ben').id);
    const h = deathHints(g, seat(g, 'Ben').id, 'execution').find((x) => x.action === 'Mark Thrash')!;
    g = applyEffects(g, h.effects!);
    g = startNight(g);
    g = resolve(g, stepFor(g, 'lighthousekeeper'), { targets: ids(g, 'Eve') });
    const st = stepFor(g, 'kraken');
    expect(illegal(g, st, 'Eve', ['Dan'])).toBeNull();
    const o = outcome(g, st, { targets: ids(g, 'Dan', 'Eve') });
    expect(o.effects.filter((e) => e.type === 'kill').map((e) => (e as { seatId: string }).seatId)).toEqual(ids(g, 'Dan'));
    expect(o.hints.some((x) => x.text.includes('Eve is Safe'))).toBe(true);
    g = resolve(g, st, { targets: ids(g, 'Dan', 'Eve') });
    expect(seat(g, 'Cat').reminders).toEqual([]);
  });

  it('Devil\'s Advocate jinx: an executed-but-surviving Minion gives no Thrash', () => {
    let g = toDay(game(SL, seats), 1);
    g = execute(g, seat(g, 'Ben').id, { dies: false });
    g = startNight(g);
    expect(illegal(g, stepFor(g, 'kraken'), 'Eve', ['Dan'])).toBe('No Thrash: one kill only');
  });
});

describe('night order', () => {
  it('follows the S&L _meta order', () => {
    const g = toNight(
      game(SL, [['A', 'albatross'], ['B', 'wrecker'], ['C', 'lighthousekeeper'], ['D', 'siren'], ['E', 'saltlanternferryman'], ['F', 'pearldiver'], ['G', 'navigator'], ['H', 'smuggler']]),
      2,
    );
    const order = steps(g).map((s) => s.characterId ?? s.id);
    expect(order).toEqual(['DUSK', 'albatross', 'wrecker', 'lighthousekeeper', 'siren', 'saltlanternferryman', 'pearldiver', 'navigator', 'smuggler', 'DAWN']);
  });
});

describe('audit: Siren and the Spy', () => {
  it('choosing the Spy raises a registration hint', () => {
    const g = toNight(game(SL, [['Ana', 'empath'], ['Ben', 'spy'], ['Cat', 'lighthousekeeper'], ['Dan', 'siren'], ['Eve', 'chef']]), 2);
    const h = hints(g, stepFor(g, 'siren'), { targets: ids(g, 'Ben') });
    expect(h.some((x) => /Spy/.test(x.text))).toBe(true);
  });
});

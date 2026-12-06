import { describe, expect, it } from 'vitest';
import { applyEffects, game, ids, info, outcome, resolve, seat, stepFor, steps, toDay, toNight, startNight } from '../../test/util';
import type { SeatSpec } from '../../test/util';
import { execute, kill, nominate, update } from '../../engine/game';
import { protections } from '../common';
import type { Game, StepChoice } from '../../engine/types';
import { makeCtx } from '../ctx';
import { checkBag } from '../../engine/setup';
import { rulesFor } from '../registry';
import type { DayAction, Hint } from '../types';

const SEVEN: SeatSpec[] = [
  ['Ana', 'imp'],
  ['Ben', 'empath'],
  ['Cat', 'poisoner'],
  ['Dan', 'chef'],
  ['Eve', 'monk'],
  ['Fay', 'saint'],
  ['Gus', 'washerwoman'],
];

function withFabled(g: Game, ...fabled: string[]): Game {
  return update(g, (d) => {
    d.fabled.push(...fabled);
  });
}
const mk = (fabled: string[], seats: SeatSpec[] = SEVEN) => withFabled(game('tb', seats), ...fabled);
const ctx = (g: Game, id: string) => makeCtx(g, id, null);
const ch = (c: Partial<StepChoice> = {}): StepChoice => ({ targets: [], characters: [], ...c });
const day = (id: string, actionId?: string): DayAction => {
  const d = rulesFor(id)!.day!;
  return actionId ? d.find((a) => a.id === actionId)! : d[0];
};
const legal = (g: Game, a: DayAction, id: string, name: string, picked: string[] = []) =>
  a.choose!.playerFilter!(ctx(g, id), seat(g, name), picked.map((n) => seat(g, n)));
const texts = (hs: Hint[]) => hs.map((h) => h.text).join('\n');

describe('fabled night steps', () => {
  it('fabled steps are global and ordered before Minion info', () => {
    const g = toNight(mk(['angel', 'toymaker', 'stormcatcher']), 1);
    const order = steps(g).map((s) => s.characterId ?? s.id);
    expect(order.indexOf('angel')).toBeLessThan(order.indexOf('MINION_INFO'));
    expect(stepFor(g, 'angel').seatId).toBeUndefined();
  });

  it('Angel marks Protected players and flags whoever killed them', () => {
    let g = toNight(mk(['angel']), 1);
    const st = stepFor(g, 'angel');
    expect(info(g, st, { targets: ids(g, 'Ben', 'Dan') })?.headline).toContain('Ben & Dan');
    g = resolve(g, st, { targets: ids(g, 'Ben', 'Dan') });
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Protected']);
    // Demon kills a protected player: the Demon is most responsible.
    g = update(g, (d) => kill(d, seat(d, 'Ben').id, 'demon', 'imp'));
    const hs = rulesFor('angel')!.onDeath!(ctx(g, 'angel'), seat(g, 'Ben').id, 'demon');
    expect(hs[0].text).toContain('Ana');
    expect(hs[0].effects).toEqual([{ type: 'reminder', seatId: seat(g, 'Ana').id, source: 'angel', label: 'Something Bad' }]);
    // Unprotected deaths: nothing.
    expect(rulesFor('angel')!.onDeath!(ctx(g, 'angel'), seat(g, 'Cat').id, 'demon')).toEqual([]);
  });

  it('Angel: an executed protected player blames the nominator', () => {
    let g = toDay(mk(['angel']), 1);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Dan').id, source: 'angel', label: 'Protected' }]);
    g = nominate(g, seat(g, 'Gus').id, seat(g, 'Dan').id);
    g = execute(g, seat(g, 'Dan').id, { nominationId: g.nominations[0].id });
    const hs = rulesFor('angel')!.onDeath!(ctx(g, 'angel'), seat(g, 'Dan').id, 'execution');
    expect(hs[0].text).toContain('Gus');
  });

  it('Buddhist marks veterans Silent and reminds at dawn', () => {
    let g = toNight(mk(['buddhist']), 1);
    g = resolve(g, stepFor(g, 'buddhist'), { targets: ids(g, 'Cat', 'Eve') });
    expect(seat(g, 'Eve').reminders.map((r) => r.label)).toEqual(['Silent']);
    expect(texts(rulesFor('buddhist')!.atDawn!(ctx(g, 'buddhist')))).toContain('Cat & Eve');
  });

  it('Toymaker: Minion/Demon info under 7 players and the Final Night reminder', () => {
    const five: SeatSpec[] = [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']];
    let g = toNight(mk(['toymaker'], five), 1);
    const st = stepFor(g, 'toymaker');
    const res = info(g, st)!;
    expect(res.detail).toMatch(/fewer than 7/);
    // The engine's Minion & Demon info steps now wake despite 5 players.
    expect(steps(g).find((s) => s.id === 'MINION_INFO')?.wakes).toBe(true);
    expect(steps(g).find((s) => s.id === 'DEMON_INFO')?.wakes).toBe(true);
    expect(texts(rulesFor('toymaker')!.evilInfo!(ctx(g, 'toymaker'), 'minionInfo'))).toMatch(/anyway/);
    g = resolve(g, st);
    expect(seat(g, 'Ana').reminders.map((r) => r.label)).toEqual(['Final Night: No Attack']);

    // Night 2 with 5 alive: not a final night.
    g = toNight(g, 2);
    expect(stepFor(g, 'toymaker').wakes).toMatch(/Not a final night/);

    // 3 alive: a kill would end the game and the Demon still owes its no-attack night.
    g = update(g, (d) => {
      seat(d, 'Ben').dead = true;
      seat(d, 'Dan').dead = true;
    });
    const st2 = stepFor(g, 'toymaker');
    expect(st2.wakes).toBe(true);
    expect(info(g, st2)?.headline).toContain('Do NOT wake Ana');
    // Confirming it blocks every Demon kill tonight.
    g = resolve(g, st2);
    const imp = outcome(g, stepFor(g, 'imp'), { targets: ids(g, 'Eve') });
    expect(imp.effects.some((e) => e.type === 'kill')).toBe(false);
    expect(texts(imp.hints)).toMatch(/Toymaker/);
  });

  it('Toymaker: at dawn, a Demon who chose nobody has used its no-attack night', () => {
    let g = toNight(mk(['toymaker']), 1);
    g = resolve(g, stepFor(g, 'toymaker'));
    g = toNight(g, 2);
    g = resolve(g, stepFor(g, 'imp'), { targets: [] });
    g = toDay(g, 2);
    const hs = rulesFor('toymaker')!.atDawn!(ctx(g, 'toymaker'));
    expect(hs).toHaveLength(1);
    g = applyEffects(g, hs[0].effects!);
    expect(seat(g, 'Ana').reminders).toEqual([]);
  });

  it('Angel / Hell\'s Librarian "No Ability" takes the ability away (not drunkenness)', () => {
    let g = toDay(mk(['angel']), 1);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Ben').id, source: 'angel', label: 'No Ability' }]);
    const c = ctx(g, 'angel');
    expect(c.h.hasLostAbility(seat(g, 'Ben'))).toBe(true);
    expect(c.h.isDrunkOrPoisoned(seat(g, 'Ben'))).toBe(false);
    g = toNight(g, 2);
    expect(stepFor(g, 'empath').wakes).toMatch(/No ability/);
  });

  it('Toymaker with 7+ players: no evil-info note, but the Demon is still marked', () => {
    const g = toNight(mk(['toymaker']), 1);
    expect(rulesFor('toymaker')!.evilInfo!(ctx(g, 'toymaker'), 'minionInfo')).toEqual([]);
    expect(info(g, stepFor(g, 'toymaker'))?.cards).toBeUndefined();
    expect(steps(g).find((s) => s.id === 'DEMON_INFO')?.wakes).toBe(true);
  });

  it('Duchess: counts evil visitors; the False Info visitor gets a different number', () => {
    let g = toDay(mk(['duchess']), 1);
    const a = day('duchess');
    g = applyEffects(g, a.resolve(ctx(g, 'duchess'), ch({ targets: ids(g, 'Ana', 'Cat', 'Ben') })));
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['False Info']);
    g = startNight(g);
    const st = stepFor(g, 'duchess');
    expect(st.wakes).toBe(true);
    const res = info(g, st)!;
    expect(res.headline).toContain('Ana & Cat: show 2 fingers');
    expect(res.headline).toContain('Ben (False Info): any number but 2');
    g = resolve(g, st);
    g = toDay(g, 2);
    expect(seat(g, 'Ana').reminders).toEqual([]);
  });

  it('Duchess: no visitors — does not wake; Spy/Recluse visitor adds a caveat', () => {
    let g = toNight(mk(['duchess'], [['Ana', 'imp'], ['Ben', 'recluse'], ['Cat', 'spy'], ['Dan', 'chef'], ['Eve', 'monk'], ['Fay', 'saint'], ['Gus', 'washerwoman']]), 2);
    expect(stepFor(g, 'duchess').wakes).toMatch(/visitors/);
    g = applyEffects(g, [
      { type: 'reminder', seatId: seat(g, 'Ben').id, source: 'duchess', label: 'Visitor' },
      { type: 'reminder', seatId: seat(g, 'Dan').id, source: 'duchess', label: 'Visitor' },
      { type: 'reminder', seatId: seat(g, 'Eve').id, source: 'duchess', label: 'False Info' },
    ]);
    const o = outcome(g, stepFor(g, 'duchess'));
    expect(o.info?.cards?.find((c) => c.kind === 'number')?.number).toBe(0);
    expect(texts(o.hints)).toMatch(/Recluse may register as evil/);
  });

  it('Tor: skips evil info; newly dead players learn who they were', () => {
    let g = toNight(mk(['tor']), 1);
    expect(steps(g).find((s) => s.id === 'MINION_INFO')?.wakes).toMatch(/Tor/);
    expect(steps(g).find((s) => s.id === 'DEMON_INFO')?.wakes).toMatch(/Tor/);
    g = toDay(g, 1);
    g = execute(g, seat(g, 'Cat').id);
    g = startNight(g);
    g = update(g, (d) => kill(d, seat(d, 'Ben').id, 'demon', 'imp'));
    const st = stepFor(g, 'tor');
    expect(st.wakes).toBe(true);
    const h = info(g, st)!.headline;
    expect(h).toContain('Cat: YOU ARE Poisoner, thumbs down');
    expect(h).toContain('Ben: YOU ARE Empath, thumbs up');
    g = toNight(g, 3);
    expect(stepFor(g, 'tor').wakes).toMatch(/Nobody died/);
  });

  it('Storm Catcher: marks the holder, evil is shown them, only execution kills', () => {
    let g = toNight(mk(['stormcatcher']), 1);
    const st = stepFor(g, 'stormcatcher');
    const res = info(g, st, { characters: ['empath'] })!;
    expect(res.headline).toContain('point at Ben');
    expect(res.cards?.[0]).toMatchObject({ kind: 'thisPlayerIs', characters: ['empath'] });
    g = resolve(g, st, { characters: ['empath'] });
    expect(seat(g, 'Ben').reminders.map((r) => r.label)).toEqual(['Stormcaught']);
    const c = makeCtx(g, 'imp', seat(g, 'Ana'));
    expect(texts(protections(c, seat(g, 'Ben'), 'demon', 'imp'))).toMatch(/only die by execution/);
    expect(protections(c, seat(g, 'Ben'), 'execution', 'execution')).toEqual([]);
  });

  it('Storm Catcher: a character not in play is shown as not in play', () => {
    const g = toNight(mk(['stormcatcher']), 1);
    const res = info(g, stepFor(g, 'stormcatcher'), { characters: ['undertaker'] })!;
    expect(res.headline).toMatch(/NOT IN PLAY/);
    expect(res.cards?.[0]).toEqual({ kind: 'bluffs', characters: ['undertaker'] });
  });
});

describe('fabled day actions', () => {
  it('Doomsayer: caller alive & unused; storyteller picks a victim of the same alignment', () => {
    let g = toDay(mk(['doomsayer']), 1);
    const a = day('doomsayer');
    expect(a.available!(ctx(g, 'doomsayer'))).toBe(true);
    expect(legal(g, a, 'doomsayer', 'Cat', ['Ben'])).toMatch(/Not good/);
    expect(legal(g, a, 'doomsayer', 'Ben', ['Ben'])).toBeNull(); // may be the caller
    const eff = a.resolve(ctx(g, 'doomsayer'), ch({ targets: ids(g, 'Ben', 'Dan') }));
    expect(eff).toContainEqual({ type: 'kill', seatId: seat(g, 'Dan').id, cause: 'day', by: 'doomsayer' });
    g = applyEffects(g, eff);
    expect(seat(g, 'Dan').dead).toBe(true);
    expect(legal(g, a, 'doomsayer', 'Ben')).toBe('Already used');
  });

  it('Doomsayer: unavailable under 4 alive', () => {
    const g = mk(['doomsayer'], [['Ana', 'imp'], ['Ben', 'empath', { dead: true }], ['Cat', 'poisoner'], ['Dan', 'chef', { dead: true }], ['Eve', 'monk']]);
    expect(day('doomsayer').available!(ctx(toDay(g, 1), 'doomsayer'))).toMatch(/Fewer than 4/);
  });

  it('Fiddler: Demon vs an opposing player, one-tap win for either side, once per game', () => {
    let g = toDay(mk(['fiddler']), 1);
    const a = day('fiddler');
    expect(legal(g, a, 'fiddler', 'Cat')).toBe('Not the Demon');
    expect(legal(g, a, 'fiddler', 'Cat', ['Ana'])).toMatch(/Same alignment/);
    const c = ch({ targets: ids(g, 'Ana', 'Ben') });
    const hs = a.hints!(ctx(g, 'fiddler'), c);
    expect(hs.filter((h) => h.level === 'win').map((h) => h.effects?.[0])).toEqual([
      expect.objectContaining({ type: 'win', winner: 'evil' }),
      expect.objectContaining({ type: 'win', winner: 'good' }),
    ]);
    g = applyEffects(g, a.resolve(ctx(g, 'fiddler'), c));
    expect(a.available!(ctx(g, 'fiddler'))).toBe('Already used');
  });

  it('Revolutionary: pair must be neighbours of the same alignment', () => {
    const g = mk(['revolutionary']);
    const task = rulesFor('revolutionary')!.setup![0];
    const f = (name: string, picked: string[]) => task.choose.playerFilter!(ctx(g, 'revolutionary'), seat(g, name), picked.map((n) => seat(g, n)));
    expect(f('Dan', ['Ben'])).toMatch(/neighbour/);
    expect(f('Cat', ['Ben'])).toMatch(/Not good/);
    expect(f('Gus', ['Fay'])).toBeNull();
    const s = task.suggest!(ctx(g, 'revolutionary'))!;
    const [a, b] = s.targets.map((id) => g.seats.find((x) => x.id === id)!);
    expect(a.alignment).toBe(b.alignment);
    const g2 = applyEffects(g, task.resolve(ctx(g, 'revolutionary'), ch({ targets: ids(g, 'Fay', 'Gus') })));
    expect(task.done!(ctx(g2, 'revolutionary'))).toBe(true);
  });

  it('Hindu: the first 4 deaths reincarnate as Travellers of the same alignment', () => {
    let g = toDay(mk(['hindu']), 1);
    g = execute(g, seat(g, 'Cat').id);
    const hs = rulesFor('hindu')!.onDeath!(ctx(g, 'hindu'), seat(g, 'Cat').id, 'execution');
    expect(hs[0].text).toContain('evil Traveller');
    const a = day('hindu');
    expect(a.choose!.characterPool!(ctx(g, 'hindu'))).toContain('scapegoat');
    g = applyEffects(g, a.resolve(ctx(g, 'hindu'), ch({ targets: ids(g, 'Cat'), characters: ['thief'] })));
    expect(seat(g, 'Cat')).toMatchObject({ dead: false, character: 'thief', alignment: 'evil', isTraveller: true });
    // Fifth death: nothing.
    for (const n of ['Ben', 'Dan', 'Eve', 'Fay']) g = update(g, (d) => kill(d, seat(d, n).id, 'day'));
    expect(rulesFor('hindu')!.onDeath!(ctx(g, 'hindu'), seat(g, 'Fay').id, 'day')).toEqual([]);
  });

  it('Zenomancer: up to 3 goals; achieving one clears it', () => {
    let g = toDay(mk(['zenomancer']), 1);
    const give = day('zenomancer', 'zenomancer:goal');
    for (const n of ['Ben', 'Cat', 'Dan']) g = applyEffects(g, give.resolve(ctx(g, 'zenomancer'), ch({ targets: ids(g, n) })));
    expect(give.available!(ctx(g, 'zenomancer'))).toMatch(/All 3/);
    const done = day('zenomancer', 'zenomancer:achieved');
    expect(legal(g, done, 'zenomancer', 'Eve')).toBe('No goal');
    g = applyEffects(g, done.resolve(ctx(g, 'zenomancer'), ch({ targets: ids(g, 'Ben') })));
    expect(seat(g, 'Ben').reminders).toEqual([]);
  });

  it("Hell's Librarian / God of Ug place their reminders", () => {
    let g = toDay(mk(['hellslibrarian', 'godofug']), 1);
    const hl = day('hellslibrarian');
    g = applyEffects(g, hl.resolve(ctx(g, 'hellslibrarian'), ch({ targets: ids(g, 'Eve') })));
    expect(seat(g, 'Eve').reminders.map((r) => r.label)).toEqual(['Something Bad']);
    expect(hl.hints!(ctx(g, 'hellslibrarian'), ch({ targets: ids(g, 'Eve') }))[1].effects?.[0]).toMatchObject({ label: 'No Vote' });
    const ug = day('godofug');
    g = applyEffects(g, ug.resolve(ctx(g, 'godofug'), ch({ targets: ids(g, 'Ben') })));
    g = applyEffects(g, ug.resolve(ctx(g, 'godofug'), ch({ targets: ids(g, 'Dan') })));
    expect(g.seats.filter((s) => s.reminders.some((r) => r.label === 'Hat')).map((s) => s.name)).toEqual(['Dan']);
    expect(texts(rulesFor('godofug')!.onNominate!(ctx(g, 'godofug'), seat(g, 'Ana').id, seat(g, 'Ben').id))).toContain('Dan wears the Ug hat');
  });
});

describe('fabled standing checks & triggers', () => {
  it('Spirit of Ivory: one extra evil is fine (marked once), two is flagged', () => {
    let g = toDay(mk(['spiritofivory']), 1);
    const check = () => rulesFor('spiritofivory')!.check!(ctx(g, 'spiritofivory'));
    expect(check()).toEqual([]);
    g = applyEffects(g, [{ type: 'setAlignment', seatId: seat(g, 'Ben').id, alignment: 'evil' }]);
    const hs = check();
    expect(hs[0].level).toBe('warn');
    g = applyEffects(g, hs[0].effects!);
    expect(check()).toEqual([]);
    g = applyEffects(g, [{ type: 'setAlignment', seatId: seat(g, 'Dan').id, alignment: 'evil' }]);
    expect(check()[0]).toMatchObject({ level: 'rule' });
    expect(check()[0].text).toContain('2 extra evil');
  });

  it('Ferryman: on a final day, dead players get their vote tokens back', () => {
    let g = toDay(mk(['ferryman'], [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    const check = () => rulesFor('ferryman')!.check!(ctx(g, 'ferryman'));
    g = update(g, (d) => {
      for (const n of ['Dan', 'Eve']) {
        seat(d, n).dead = true;
        seat(d, n).ghostVote = false;
      }
    });
    const hs = check();
    expect(hs).toHaveLength(1);
    g = applyEffects(g, hs[0].effects!);
    expect(seat(g, 'Dan').ghostVote).toBe(true);
    expect(check()).toEqual([]);
  });

  it('Ventriloquist: Mad on nomination, hint on execution, expires at dusk', () => {
    let g = toDay(mk(['ventriloquist']), 1);
    const nh = rulesFor('ventriloquist')!.onNominate!(ctx(g, 'ventriloquist'), seat(g, 'Ana').id, seat(g, 'Ben').id);
    g = applyEffects(g, nh[0].effects!);
    expect(texts(rulesFor('ventriloquist')!.onExecute!(ctx(g, 'ventriloquist'), seat(g, 'Ben').id))).toMatch(/may decide they do not die/);
    g = startNight(g);
    expect(seat(g, 'Ben').reminders).toEqual([]);
  });

  it('Pope flags duplicated evil characters only', () => {
    const g = mk(['pope'], [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'empath'], ['Dan', 'poisoner'], ['Eve', 'poisoner']]);
    const hs = rulesFor('pope')!.check!(ctx(g, 'pope'));
    expect(hs).toHaveLength(1);
    expect(hs[0].text).toContain('Poisoner');
  });

  it('Knaves offers the once-per-game switch at dusk', () => {
    let g = toDay(mk(['knaves']), 1);
    const hs = rulesFor('knaves')!.atDusk!(ctx(g, 'knaves'));
    g = applyEffects(g, hs[0].effects!);
    expect(rulesFor('knaves')!.atDusk!(ctx(g, 'knaves'))).toEqual([]);
  });

  it('Deus ex Fiasco nags late in the game until the Whoopsie is used', () => {
    let g = toDay(mk(['deusexfiasco'], [['Ana', 'imp'], ['Ben', 'empath'], ['Cat', 'poisoner'], ['Dan', 'chef'], ['Eve', 'monk']]), 1);
    const check = () => rulesFor('deusexfiasco')!.check!(ctx(g, 'deusexfiasco'));
    expect(check()).toHaveLength(1);
    g = applyEffects(g, day('deusexfiasco').resolve(ctx(g, 'deusexfiasco'), ch({ targets: ids(g, 'Ben') })));
    expect(check()).toEqual([]);
  });

  it('setup-only reminders (Sentinel, Gardener, Djinn, Bootlegger) are silent once the game starts', () => {
    const g = mk(['sentinel', 'gardener', 'djinn', 'bootlegger']);
    for (const id of ['sentinel', 'gardener', 'djinn', 'bootlegger']) {
      expect(rulesFor(id)!.check!(ctx(g, id)).length, id).toBe(1);
      expect(rulesFor(id)!.check!(ctx(toDay(g, 1), id)), id).toEqual([]);
    }
  });

  it('Big Wig: every nomination reminds about the chosen speaker', () => {
    const g = toDay(mk(['bigwig']), 1);
    expect(texts(rulesFor('bigwig')!.onNominate!(ctx(g, 'bigwig'), seat(g, 'Ana').id, seat(g, 'Ben').id))).toContain('mad Ben is good');
  });

  it('every fabled & loric character has rules with tips', () => {
    const all = 'angel buddhist deusexfiasco djinn doomsayer duchess ferryman fibbin fiddler hellslibrarian revolutionary sentinel spiritofivory toymaker bigwig bootlegger gardener godofug hindu knaves pope stormcatcher tor ventriloquist zenomancer'.split(' ');
    for (const id of all) expect(rulesFor(id)?.tips?.length, id).toBeGreaterThan(0);
  });
});

describe('fabled audit additions', () => {
  it('Fiddler: only a living Demon may call it', () => {
    let g = toDay(mk(['fiddler']), 1);
    g = update(g, (d) => { seat(d, 'Ana').dead = true; });
    expect(legal(g, day('fiddler'), 'fiddler', 'Ana')).toBe('Dead');
  });

  it('Hindu: only dead, not-yet-reincarnated players; a reincarnated death is not offered again', () => {
    let g = toDay(mk(['hindu']), 1);
    const a = day('hindu');
    expect(legal(g, a, 'hindu', 'Cat')).toBe('Not dead');
    g = execute(g, seat(g, 'Cat').id);
    expect(legal(g, a, 'hindu', 'Cat')).toBeNull();
    g = applyEffects(g, a.resolve(ctx(g, 'hindu'), ch({ targets: ids(g, 'Cat'), characters: ['thief'] })));
    g = update(g, (d) => kill(d, seat(d, 'Cat').id, 'day'));
    expect(rulesFor('hindu')!.onDeath!(ctx(g, 'hindu'), seat(g, 'Cat').id, 'day')).toEqual([]);
  });

  it('God of Ug: a hat wearer who voted counts twice at vote close', () => {
    let g = toDay(mk(['godofug']), 1);
    g = applyEffects(g, day('godofug').resolve(ctx(g, 'godofug'), ch({ targets: ids(g, 'Dan') })));
    g = nominate(g, seat(g, 'Gus').id, seat(g, 'Ben').id);
    const n = { ...g.nominations[0], votes: ids(g, 'Dan', 'Eve'), closed: true };
    const hs = rulesFor('godofug')!.onVoteClosed!(ctx(g, 'godofug'), n);
    expect(hs[0].effects).toEqual([{ type: 'setVoteCount', nominationId: n.id, count: 3 }]);
    expect(rulesFor('godofug')!.onVoteClosed!(ctx(g, 'godofug'), { ...n, voteCount: 3 })).toEqual([]);
    expect(rulesFor('godofug')!.onVoteClosed!(ctx(g, 'godofug'), { ...n, votes: ids(g, 'Eve') })).toEqual([]);
  });

  it('Spirit of Ivory: records the starting evil count on night 1', () => {
    const g = toNight(mk(['spiritofivory']), 1);
    const hs = rulesFor('spiritofivory')!.check!(ctx(g, 'spiritofivory'));
    expect(hs[0].effects).toEqual([{ type: 'memory', key: 'spiritofivory:baseline', value: 2 }]);
  });

  it('Revolutionary: Register Falsely? gets a once-only action with a hint', () => {
    let g = toDay(mk(['revolutionary']), 1);
    g = applyEffects(g, [{ type: 'reminder', seatId: seat(g, 'Fay').id, source: 'revolutionary', label: 'Aligned' }]);
    const a = day('revolutionary', 'revolutionary:false');
    const c = ch({ targets: ids(g, 'Fay') });
    expect(texts(a.hints!(ctx(g, 'revolutionary'), c))).toMatch(/Fay may now register as evil/);
    g = applyEffects(g, a.resolve(ctx(g, 'revolutionary'), c));
    expect(a.available!(ctx(g, 'revolutionary'))).toBe('Already used');
  });

  it('Fibbin: once per game, only for good players', () => {
    let g = toDay(mk(['fibbin']), 1);
    const a = day('fibbin');
    expect(legal(g, a, 'fibbin', 'Cat')).toBe('Evil');
    g = applyEffects(g, a.resolve(ctx(g, 'fibbin'), ch({ targets: ids(g, 'Ben') })));
    expect(a.available!(ctx(g, 'fibbin'))).toBe('Already used');
  });

  it('Sentinel: the bag check accepts one extra or one fewer Outsider', () => {
    const script = game('tb', SEVEN).script;
    const base = ['imp', 'poisoner', 'empath', 'chef', 'monk', 'washerwoman', 'saint'];
    expect(checkBag(script, 7, [...base, 'sentinel']).ok).toBe(true);
    // +2 Outsiders is still wrong.
    expect(checkBag(script, 7, ['imp', 'poisoner', 'empath', 'chef', 'monk', 'saint', 'butler', 'sentinel']).ok).toBe(false);
    // Without the Sentinel, +1 Outsider is wrong.
    expect(checkBag(script, 7, base).ok).toBe(false);
  });
});

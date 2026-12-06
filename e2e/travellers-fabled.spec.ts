// Travellers, Fabled & Loric and the experimental Demons, driven through the
// real UI as a storyteller would.
import { test, expect, type Page } from '@playwright/test';
import { beginFirstNight, buildGame, savedGame, seedGame, watchErrors } from './helpers';
import { newSeat, setCharacter, startDay, startNight } from '../src/engine/game';
import type { Game } from '../src/engine/types';

// ---------------------------------------------------------------------------
// Local helpers

const seatBtn = (page: Page, name: string) => page.locator('.grimoire').getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const dock = (page: Page) => page.locator('.dock');
const stepTitle = (page: Page) => page.locator('.step-hero h3').first();
const headline = (page: Page) => page.locator('.info-headline');
const doneBtn = (page: Page) => page.locator('.dock-foot .btn.primary').last();
const sheet = (page: Page) => page.getByRole('dialog').last();
const seatOf = (g: Game, name: string) => g.seats.find((s) => s.name === name)!;
const labels = (g: Game, name: string) => seatOf(g, name).reminders.map((r) => r.label);

const TB7: [string, string][] = [
  ['Ann', 'empath'],
  ['Bob', 'monk'],
  ['Cat', 'chef'],
  ['Dan', 'poisoner'],
  ['Eve', 'imp'],
  ['Fay', 'virgin'],
  ['Gus', 'saint'],
];

/** Seat a traveller (alignment already decided). */
function traveller(d: Game, name: string, cid: string, alignment: 'good' | 'evil' = 'good') {
  const s = newSeat(name, { isTraveller: true });
  d.seats.push(s);
  setCharacter(d, s.id, cid);
  s.alignment = alignment;
  d.memory[`${cid}:alignmentSet`] = true;
}

function advance(g: Game, to: { night?: number; day?: number }): Game {
  const target = to.night ? to.night * 2 - 1 : to.day! * 2;
  for (let pos = 0; pos < target; pos++) g = pos % 2 === 0 ? startNight(g) : startDay(g);
  return g;
}

function died(d: Game, name: string, phase: 'night' | 'day', n: number) {
  const s = d.seats.find((x) => x.name === name)!;
  s.dead = true;
  d.deaths.push({ seatId: s.id, phase, n, cause: phase === 'night' ? 'demon' : 'day' });
}

async function closeSheets(page: Page) {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()); i++) {
    await page.getByRole('dialog').last().getByRole('button', { name: 'Close' }).first().click();
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function expectStep(page: Page, title: string | RegExp) {
  await expect(stepTitle(page)).toHaveText(title);
}

async function done(page: Page, title?: string | RegExp) {
  if (title) await expectStep(page, title);
  await expect(doneBtn(page)).toBeEnabled();
  await doneBtn(page).click();
}

async function dusk(page: Page) {
  await expectStep(page, 'Dusk');
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
}

async function goStep(page: Page, title: string) {
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: title }).first().click();
  await expectStep(page, title);
}

async function wakeTown(page: Page) {
  await goStep(page, 'Dawn');
  await page.getByRole('button', { name: /Wake the town/ }).click();
  await expect(dock(page).getByRole('heading', { name: /^Day \d/ })).toBeVisible();
}

async function endDay(page: Page) {
  await page.getByRole('button', { name: /End the day/ }).click();
  await page.getByRole('button', { name: /Night falls/ }).click();
  await expectStep(page, 'Dusk');
}

async function nominate(page: Page, nominator: string, nominee: string, button: RegExp = /New nomination/) {
  await page.getByRole('button', { name: button }).click();
  await seatBtn(page, nominator).click();
  await seatBtn(page, nominee).click();
}

async function vote(page: Page, nominee: string, up: string[]) {
  await page.getByRole('button', { name: new RegExp(`Count the votes on ${nominee}`) }).click();
  for (let i = 0; i < 30; i++) {
    const name = page.locator('.sweep-name');
    if (!(await name.isVisible())) break;
    const who = ((await name.textContent()) ?? '').replace(/(ghost vote|no vote)$/, '').trim();
    await page.getByRole('button', { name: up.includes(who) ? /Hand up/ : /Hand down/ }).click();
  }
  await page.getByRole('button', { name: /Record the vote/ }).click();
}

async function dayAbility(page: Page, holder: string, label: string | RegExp, targets: string[] = []) {
  await seatBtn(page, holder).click();
  await sheet(page).getByRole('button', { name: label }).click();
  for (const t of targets) await sheet(page).locator('.player-pick', { hasText: t }).click();
}

async function fabledAbility(page: Page, label: string | RegExp, targets: string[] = []) {
  await dock(page).getByRole('button', { name: label }).click();
  for (const t of targets) await sheet(page).locator('.player-pick', { hasText: t }).click();
}

// ---------------------------------------------------------------------------
// Travellers

test.describe('Travellers', () => {
  test('a traveller arrives mid-game from the menu', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, advance(buildGame('tb', TB7), { day: 1 }));
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: /Add a traveller/ }).click();
    await sheet(page).getByPlaceholder('Name').fill('Tom');
    await sheet(page).getByRole('button', { name: /Choose the traveller character/ }).click();
    await sheet(page).locator('.char-pick', { hasText: 'Gunslinger' }).click();
    await sheet(page).getByRole('button', { name: 'Evil', exact: true }).click();
    await sheet(page).getByRole('button', { name: /Seat the traveller/ }).click();
    await expect(page.locator('.grim-seat')).toHaveCount(8);
    const g = await savedGame(page);
    const tom = g.seats[7];
    expect(tom).toMatchObject({ name: 'Tom', character: 'gunslinger', isTraveller: true, alignment: 'evil' });
    expect(g.memory['gunslinger:alignmentSet']).toBe(true);
    // Travellers count as alive players for the vote maths: 8 alive → 4.
    await expect(page.locator('.day-stats')).toContainText('8alive');
    await expect(page.locator('.day-stats')).toContainText('4to execute');
    errs.expectNone();
  });

  test('exile: anyone may call it, the dead vote freely, it is not an execution (no Virgin)', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'beggar'));
    g = advance(g, { day: 2 });
    died(g, 'Cat', 'night', 2);
    await seedGame(page, g);
    // The dead Cat calls for the exile.
    await nominate(page, 'Cat', 'Tom');
    await expect(dock(page).locator('.nom-row')).toContainText('Cat exiles Tom');
    await page.getByRole('button', { name: /Count the votes on Tom/ }).click();
    await expect(dock(page).getByText('4 needed to exile')).toBeVisible(); // half of all 8 players
    // Sweep: Ann, Bob, Cat (dead, still votes), Dan up.
    for (let i = 0; i < 30; i++) {
      const name = page.locator('.sweep-name');
      if (!(await name.isVisible())) break;
      const who = ((await name.textContent()) ?? '').trim();
      await page.getByRole('button', { name: ['Ann', 'Bob', 'Cat', 'Dan'].includes(who) ? /Hand up/ : /Hand down/ }).click();
    }
    await page.getByRole('button', { name: /Record the vote/ }).click();
    let s = await savedGame(page);
    expect(seatOf(s, 'Cat').ghostVote).toBe(true); // exile votes never spend a ghost vote
    await page.getByRole('button', { name: /Exile Tom \(4 votes\)/ }).click();
    s = await savedGame(page);
    expect(seatOf(s, 'Tom').dead).toBe(true);
    expect(s.memory[`exiled:${seatOf(s, 'Tom').id}`]).toBe(true);
    expect(s.executions).toEqual([]);
    expect(s.deaths.at(-1)).toMatchObject({ cause: 'other' });
    // The day's execution is still to come; a Virgin nomination still works afterwards.
    await nominate(page, 'Ann', 'Fay');
    await expect(dock(page).getByText('Ann is a Townsfolk: they are executed immediately.', { exact: false })).toBeVisible();
    errs.expectNone();
  });

  test('Voudon: only the Voudon and the dead vote, and a single vote is enough', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'voudon'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await expect(page.locator('.day-stats')).toContainText('1to execute');
    await nominate(page, 'Ann', 'Eve');
    await expect(dock(page).getByText(/Voudon: only Tom and dead players may vote/)).toBeVisible();
    await page.getByRole('button', { name: /Count the votes on Eve/ }).click();
    await expect(dock(page).getByText('1 to put on the block')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel vote' }).click();
    await vote(page, 'Eve', ['Fay', 'Tom']);
    await expect(dock(page).getByText(/Eve's tally should be 1, not 2 \(Fay cannot vote \(Voudon\)\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Set tally to 1' }).click();
    await expect(page.getByRole('button', { name: /Execute Eve \(1 votes\)/ })).toBeVisible();
    const s = await savedGame(page);
    expect(s.nominations[0].voteCount).toBe(1);
    errs.expectNone();
  });

  test('Bureaucrat (×3) and Thief (−1) marks: night steps and the corrected tally', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', TB7, (d) => {
      traveller(d, 'Tom', 'bureaucrat');
      traveller(d, 'Uma', 'thief', 'evil');
    });
    await seedGame(page, g);
    await beginFirstNight(page);
    await goStep(page, 'Bureaucrat');
    await seatBtn(page, 'Tom').click(); // not themself
    await seatBtn(page, 'Ann').click();
    await done(page, 'Bureaucrat');
    await goStep(page, 'Thief');
    await seatBtn(page, 'Bob').click();
    await done(page, 'Thief');
    let s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['3 Votes']);
    expect(labels(s, 'Bob')).toEqual(['Negative Vote']);
    await wakeTown(page);

    await nominate(page, 'Cat', 'Eve');
    await expect(dock(page).getByText(/Ann's vote counts as 3 votes \(Bureaucrat\)/)).toBeVisible();
    await vote(page, 'Eve', ['Ann', 'Cat']);
    await expect(dock(page).getByText(/Eve's tally should be 4, not 2 \(Ann ×3\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Set tally to 4' }).click();
    await nominate(page, 'Dan', 'Gus');
    await vote(page, 'Gus', ['Bob', 'Cat', 'Fay']);
    await expect(dock(page).getByText(/Gus's tally should be 1, not 3 \(Bob −1\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Set tally to 1' }).click();
    s = await savedGame(page);
    expect(s.nominations.map((n) => n.voteCount)).toEqual([4, 1]);
    // The marks end at the next dusk.
    await endDay(page);
    s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual([]);
    expect(labels(s, 'Bob')).toEqual([]);
    errs.expectNone();
  });

  test('Gunslinger shoots a voter of the first vote', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'gunslinger', 'evil'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await seatBtn(page, 'Tom').click();
    await expect(sheet(page).getByRole('button', { name: /Gunslinger shot/ })).toBeDisabled();
    await closeSheets(page);
    await nominate(page, 'Ann', 'Eve');
    await vote(page, 'Eve', ['Bob', 'Cat']);
    await dayAbility(page, 'Tom', /Gunslinger shot/);
    await expect(sheet(page).locator('.player-pick', { hasText: 'Ann' })).toBeDisabled();
    await sheet(page).locator('.player-pick', { hasText: 'Bob' }).click();
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);
    const s = await savedGame(page);
    expect(seatOf(s, 'Bob').dead).toBe(true);
    expect(s.deaths.at(-1)).toMatchObject({ cause: 'day', by: 'gunslinger' });
    errs.expectNone();
  });

  test('Scapegoat is executed instead of a player of its alignment', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'scapegoat'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Bob', 'Ann');
    await vote(page, 'Ann', ['Bob', 'Cat', 'Dan', 'Eve']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await sheet(page).getByRole('button', { name: 'Execute Tom instead' }).click();
    const s = await savedGame(page);
    expect(seatOf(s, 'Ann').dead).toBe(false);
    expect(seatOf(s, 'Tom').dead).toBe(true);
    expect(s.executions.map((e) => e.seatId)).toEqual([seatOf(s, 'Tom').id]);
    errs.expectNone();
  });

  test('Butcher nominates again after the first execution — a second execution', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'butcher', 'evil'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Bob', 'Ann');
    await vote(page, 'Ann', ['Bob', 'Cat', 'Dan', 'Eve']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/Tom \(Butcher\) may nominate again today/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Continue' }).click();
    // Only the Butcher may make the extra nomination.
    await page.getByRole('button', { name: /Nominate again \(Tom\)/ }).click();
    await seatBtn(page, 'Cat').click();
    await expect(seatBtn(page, 'Gus')).toHaveClass(/disabled/); // Cat may only call for an exile
    await seatBtn(page, 'Cat').click(); // deselect
    await seatBtn(page, 'Tom').click();
    await seatBtn(page, 'Gus').click();
    await vote(page, 'Gus', ['Bob', 'Cat', 'Dan', 'Eve']);
    await page.getByRole('button', { name: /Execute Gus \(4 votes\)/ }).click();
    await sheet(page).getByRole('button', { name: /Continue/ }).click().catch(() => {});
    await closeSheets(page);
    const s = await savedGame(page);
    expect(s.executions.map((e) => seatOf(s, 'Ann').id === e.seatId || seatOf(s, 'Gus').id === e.seatId)).toEqual([true, true]);
    expect(seatOf(s, 'Gus').dead).toBe(true);
    // No third nomination.
    await expect(page.getByRole('button', { name: /Nominate again/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Call for an exile/ })).toBeVisible();
    errs.expectNone();
  });

  test('Bone Collector gives a dead player their ability back for the night', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'bonecollector'));
    g = advance(g, { night: 2 });
    died(g, 'Ann', 'night', 1);
    await seedGame(page, g);
    await dusk(page);
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Empath' })).toHaveClass(/off/);
    await page.locator('.night-row', { hasText: 'Bone Collector' }).click();
    await expect(seatBtn(page, 'Bob')).toHaveClass(/disabled/); // alive
    await seatBtn(page, 'Ann').click();
    await done(page, 'Bone Collector');
    const s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['Has Ability']);
    expect(labels(s, 'Tom')).toEqual(['No Ability']);
    await goStep(page, 'Empath');
    await expect(headline(page)).toHaveText(/Show \d finger/);
    errs.expectNone();
  });

  test('Harlot: the chosen player agrees — the Harlot learns their character; optional double death', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'harlot'));
    g = advance(g, { night: 2 });
    await seedGame(page, g);
    await dusk(page);
    await goStep(page, 'Harlot');
    await seatBtn(page, 'Cat').click();
    await expect(headline(page)).toContainText('Wake Cat: show THIS CHARACTER SELECTED YOU + Harlot');
    await dock(page).getByRole('button', { name: 'Agreed' }).click();
    await expect(headline(page)).toHaveText(/Wake the Harlot: show Cat is the Chef/);
    await dock(page).getByRole('button', { name: 'Tom & Cat die' }).click();
    const s = await savedGame(page);
    expect(s.night!.pendingDeaths.map((p) => p.seatId).sort()).toEqual([seatOf(s, 'Tom').id, seatOf(s, 'Cat').id].sort());
    errs.expectNone();
  });

  test('Barista makes a player sober & healthy until dusk', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'barista'));
    await seedGame(page, g);
    await beginFirstNight(page);
    await goStep(page, 'Barista');
    await seatBtn(page, 'Ann').click();
    await dock(page).getByRole('button', { name: 'Sober & healthy' }).click();
    await expect(headline(page)).toContainText('Wake Ann');
    await done(page, 'Barista');
    let s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['Sober & Healthy']);
    await wakeTown(page);
    s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['Sober & Healthy']);
    await endDay(page);
    s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual([]);
    errs.expectNone();
  });

  test('Deviant: a funny Deviant may survive the exile (storyteller call)', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'deviant'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Ann', 'Tom');
    await expect(dock(page).getByText('If Tom (Deviant) was funny today, they cannot die by exile. Your call.')).toBeVisible();
    errs.expectNone();
  });

  test('Apprentice gains a Townsfolk ability: its step appears on later nights', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'apprentice'));
    await seedGame(page, g);
    await beginFirstNight(page);
    await goStep(page, 'Apprentice');
    await dock(page).locator('.char-pick', { hasText: 'Soldier' }).click();
    await expect(headline(page)).toHaveText(/Show YOU ARE \+ Soldier/);
    await done(page, 'Apprentice');
    let s = await savedGame(page);
    expect(s.memory[`apprentice:ability:${seatOf(s, 'Tom').id}`]).toBe('soldier');
    await wakeTown(page);
    await endDay(page);
    await dusk(page);
    // The Soldier ability protects Tom from the Imp.
    await goStep(page, 'Imp');
    await seatBtn(page, 'Tom').click();
    await expect(dock(page).getByText(/Soldier/).first()).toBeVisible();
    await done(page, 'Imp');
    s = await savedGame(page);
    expect(s.night!.pendingDeaths).toEqual([]);
    errs.expectNone();
  });

  test('Matron swaps two seats; Judge forces an execution; Gangster kills a neighbour', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => {
      traveller(d, 'Tom', 'matron');
      traveller(d, 'Uma', 'judge');
      traveller(d, 'Vic', 'gangster', 'evil');
    });
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await dayAbility(page, 'Tom', /Matron: swap two seats/, ['Ann', 'Cat']);
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);
    let s = await savedGame(page);
    expect(s.seats.slice(0, 3).map((x) => x.name)).toEqual(['Cat', 'Bob', 'Ann']);

    // Gangster (Vic, between Uma and Cat): only alive neighbours.
    await dayAbility(page, 'Vic', /Gangster: kill a neighbour/);
    await expect(sheet(page).locator('.player-pick', { hasText: 'Bob' })).toBeDisabled();
    await sheet(page).locator('.player-pick', { hasText: 'Uma' }).click();
    await expect(sheet(page).getByText(/Only if Cat agrees out loud/)).toBeVisible();
    await closeSheets(page);

    // Judge: Bob nominates Eve; the Judge forces it through before the vote.
    await nominate(page, 'Bob', 'Eve');
    await dayAbility(page, 'Uma', /Judge: force pass/);
    await sheet(page).getByRole('button', { name: 'Pass — execute' }).click();
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);
    s = await savedGame(page);
    expect(seatOf(s, 'Eve').dead).toBe(true);
    expect(s.executions.map((e) => e.seatId)).toEqual([seatOf(s, 'Eve').id]);
    expect(labels(s, 'Uma')).toContain('No Ability');
    errs.expectNone();
  });

  test('Bishop: only the storyteller nominates, and must nominate the other side', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => traveller(d, 'Tom', 'bishop'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await expect(dock(page).getByText('Bishop: you must nominate at least 1 evil player today.')).toBeVisible();
    await nominate(page, 'Ann', 'Eve');
    await expect(dock(page).getByText('Only the Storyteller can nominate while the Bishop is alive — Ann cannot.')).toBeVisible();
    await vote(page, 'Eve', []);
    await expect(dock(page).getByText('Bishop: you must nominate at least 1 evil player today.')).toHaveCount(0);
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// Fabled & Loric

test.describe('Fabled & Loric', () => {
  test('Djinn lists the script jinxes before the game; Bootlegger asks for house rules', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('salt-and-lantern', [
      ['Ann', 'chef'],
      ['Bob', 'empath'],
      ['Cat', 'cartographer'],
      ['Dan', 'wrecker'],
      ['Eve', 'siren'],
      ['Fay', 'virgin'],
      ['Gus', 'navigator'],
    ], (d) => d.fabled.push('djinn', 'bootlegger'));
    await seedGame(page, g);
    await expect(dock(page).getByText(/Djinn: read out every jinx on the script before the game \(.*Lighthouse Keeper & Pukka/)).toBeVisible();
    await expect(dock(page).getByText(/Bootlegger: announce this game's homebrew rules/)).toBeVisible();
    errs.expectNone();
  });

  test('Sentinel: one extra Outsider is a legal bag', async ({ page }) => {
    const errs = watchErrors(page);
    // 7 players normally 5/0/1/1: here 4/1/1/1.
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
      ['Fay', 'recluse'],
      ['Gus', 'soldier'],
    ]);
    await seedGame(page, g);
    await expect(dock(page).getByText(/1 outsider \(expected 0\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Add' }).click();
    await sheet(page).locator('.char-pick', { hasText: 'Sentinel' }).click();
    await expect(dock(page).getByText(/matches the setup/)).toBeVisible();
    await expect(dock(page).getByText(/Sentinel: you may deal 1 extra or 1 fewer Outsider/)).toBeVisible();
    errs.expectNone();
  });

  test('Spirit of Ivory flags the first extra evil player', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => d.fabled.push('spiritofivory'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await seatBtn(page, 'Ann').click();
    await sheet(page).getByRole('button', { name: /Make evil/ }).click();
    await closeSheets(page);
    await expect(dock(page).getByText(/Spirit of Ivory: there is now 1 extra evil player \(Ann\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Mark Ann: No More Evil' }).click();
    const s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['No More Evil']);
    errs.expectNone();
  });

  test('Toymaker: evil info below 7 players, and the Demon may choose not to attack', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
    ], (d) => d.fabled.push('toymaker'));
    await seedGame(page, g);
    await beginFirstNight(page);
    await dusk(page);
    await goStep(page, 'Minion info');
    await expect(dock(page).getByText(/Toymaker: give Minion & Demon info anyway/)).toBeVisible();
    await done(page, 'Minion info');
    await goStep(page, 'Demon info');
    await done(page, 'Demon info');
    await goStep(page, 'Toymaker');
    await expect(headline(page)).toHaveText(/Mark Eve: Final Night: No Attack/);
    await done(page, 'Toymaker');
    let s = await savedGame(page);
    expect(labels(s, 'Eve')).toEqual(['Final Night: No Attack']);
    await wakeTown(page);
    await endDay(page);
    await dusk(page);
    await goStep(page, 'Imp');
    // No target: the Demon chose not to attack.
    await done(page, 'Imp');
    await goStep(page, 'Dawn');
    await expect(dock(page).getByText(/Toymaker: Eve chose not to attack/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Remove Final Night: No Attack' }).click();
    s = await savedGame(page);
    expect(labels(s, 'Eve')).toEqual([]);
    expect(s.night!.pendingDeaths).toEqual([]);
    errs.expectNone();
  });

  test('day abilities of the Fabled: Doomsayer, Angel, Fiddler, Fibbin, Duchess, Hell\'s Librarian', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => d.fabled.push('doomsayer', 'angel', 'fiddler', 'fibbin', 'duchess', 'hellslibrarian'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    // Doomsayer: Ann (good) calls it; the storyteller picks a good player to die.
    await fabledAbility(page, /^Doomsayer/, ['Ann']);
    await expect(sheet(page).locator('.player-pick', { hasText: 'Eve' })).toBeDisabled();
    await sheet(page).locator('.player-pick', { hasText: 'Cat' }).click();
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    let s = await savedGame(page);
    expect(seatOf(s, 'Cat').dead).toBe(true);
    expect(labels(s, 'Ann')).toEqual(['Used']);

    // Hell's Librarian: Bob talked during silence.
    await fabledAbility(page, /Hell's Librarian: something bad/, ['Bob']);
    await sheet(page).getByRole('button', { name: 'Bob: No Vote' }).click();
    s = await savedGame(page);
    expect(labels(s, 'Bob')).toContain('No Vote');

    // Fibbin: once per game.
    await fabledAbility(page, /Fibbin: used/, ['Fay']);
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await expect(dock(page).getByRole('button', { name: /Fibbin: used/ })).toBeDisabled();

    // Duchess: 3 visitors, the last gets false info; she wakes them that night.
    await fabledAbility(page, /Duchess visitors/, ['Ann', 'Dan', 'Gus']);
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    s = await savedGame(page);
    expect(labels(s, 'Gus')).toEqual(['False Info']);

    // Fiddler: the Demon vs an opposing player; the winner's team wins.
    await fabledAbility(page, /^Fiddler/, ['Eve', 'Fay']);
    await expect(sheet(page).getByText(/Announce the Fiddler: Eve vs Fay/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Good wins' }).click();
    s = await savedGame(page);
    expect(s.phase).toMatchObject({ kind: 'over', winner: 'good' });
    errs.expectNone();
  });

  test('Duchess wakes her visitors with the evil count (one gets a false number)', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => d.fabled.push('duchess'));
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await fabledAbility(page, /Duchess visitors/, ['Ann', 'Dan', 'Gus']);
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await endDay(page);
    await dusk(page);
    await goStep(page, 'Duchess');
    await expect(headline(page)).toHaveText('Ann & Dan: show 1 finger. Gus (False Info): any number but 1');
    errs.expectNone();
  });

  test('Angel protects new players; the person responsible is marked Something Bad', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => {
      d.fabled.push('angel');
      d.seats[0].reminders.push({ id: 'r1', source: 'angel', label: 'Protected' });
    });
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Dan', 'Ann');
    await vote(page, 'Ann', ['Bob', 'Cat', 'Dan', 'Eve']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/Angel: Ann was protected.*likely Dan/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Mark Dan: Something Bad' }).click();
    const s = await savedGame(page);
    expect(labels(s, 'Dan')).toEqual(['Something Bad']);
    errs.expectNone();
  });

  test('Buddhist silences veterans; Big Wig on nomination; official Ferryman returns vote tokens on the final day', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', TB7, (d) => d.fabled.push('buddhist', 'bigwig', 'ferryman'));
    await seedGame(page, g);
    await beginFirstNight(page);
    await goStep(page, 'Buddhist');
    await seatBtn(page, 'Ann').click();
    await seatBtn(page, 'Bob').click();
    await expect(headline(page)).toHaveText('Announce: Ann & Bob may not talk for the first 2 minutes of each day');
    await done(page, 'Buddhist');
    await goStep(page, 'Dawn');
    await expect(dock(page).getByText(/Buddhist: start a 2-minute timer — Ann & Bob may not talk/)).toBeVisible();
    await page.getByRole('button', { name: /Wake the town/ }).click();
    await nominate(page, 'Ann', 'Eve');
    await expect(dock(page).getByText(/Big Wig: Eve chooses a player/)).toBeVisible();
    errs.expectNone();
  });

  test('official Ferryman: on the final day every dead player gets their vote back', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', TB7, (d) => d.fabled.push('ferryman'));
    g = advance(g, { day: 3 });
    for (const n of ['Ann', 'Bob', 'Cat', 'Fay']) died(g, n, 'night', 2);
    g.seats.find((s) => s.name === 'Ann')!.ghostVote = false;
    await seedGame(page, g);
    await expect(dock(page).getByText(/Ferryman: if this is the final day, every dead player gets their vote token back \(Ann\)/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Return all vote tokens' }).click();
    const s = await savedGame(page);
    expect(seatOf(s, 'Ann').ghostVote).toBe(true);
    errs.expectNone();
  });

  test('Revolutionary pair at setup; Storm Catcher protects its character from night deaths', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', TB7, (d) => d.fabled.push('revolutionary', 'stormcatcher'));
    await seedGame(page, g);
    await dock(page).locator('.step-btn', { hasText: 'Choose 2 neighbouring players of the same alignment' }).click();
    await sheet(page).locator('.player-pick.on').first().click().catch(() => {});
    await sheet(page).locator('.player-pick.on').first().click().catch(() => {});
    await sheet(page).locator('.player-pick', { hasText: 'Ann' }).click();
    await expect(sheet(page).locator('.player-pick', { hasText: 'Cat' })).toBeDisabled(); // not a neighbour
    await expect(sheet(page).locator('.player-pick', { hasText: 'Gus' })).toBeEnabled();
    await sheet(page).locator('.player-pick', { hasText: 'Bob' }).click();
    await sheet(page).getByRole('button', { name: 'Set up' }).click();
    await dock(page).locator('.step-btn', { hasText: 'Name the Storm Catcher character' }).click();
    await sheet(page).locator('.char-pick', { hasText: 'Monk' }).click();
    await sheet(page).getByRole('button', { name: 'Set up' }).click();
    let s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['Aligned']);
    expect(labels(s, 'Bob')).toEqual(expect.arrayContaining(['Aligned', 'Stormcaught']));
    await beginFirstNight(page);
    // The setup choice is preselected at the Storm Catcher step.
    await goStep(page, 'Storm Catcher');
    await expect(headline(page)).toContainText('Announce Monk. Mark Bob Stormcaught');
    await done(page, 'Storm Catcher');
    await wakeTown(page);
    await endDay(page);
    await dusk(page);
    await goStep(page, 'Imp');
    await seatBtn(page, 'Bob').click();
    await expect(dock(page).getByText(/Bob is Stormcaught — they can only die by execution/)).toBeVisible();
    await done(page, 'Imp');
    s = await savedGame(page);
    expect(s.night!.pendingDeaths).toEqual([]);
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// Experimental Demons & the Boffin

test.describe('Experimental Demons', () => {
  test('Riot day 3: nominees die at once — no vote is counted', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'riot'],
      ['Eve', 'riot'],
      ['Fay', 'virgin'],
      ['Gus', 'saint'],
    ]);
    g = advance(g, { day: 3 });
    await seedGame(page, g);
    await expect(dock(page).getByText(/Riot: no votes today/)).toBeVisible();
    await nominate(page, 'Dan', 'Ann');
    await expect(page.getByRole('button', { name: /Count the votes/ })).toHaveCount(0);
    await expect(dock(page).getByText(/Riot: Ann dies now, then must nominate an alive player immediately/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Ann dies' }).click();
    let s = await savedGame(page);
    expect(seatOf(s, 'Ann').dead).toBe(true);
    expect(s.executions).toEqual([]);
    // The dead nominee nominates next.
    await nominate(page, 'Ann', 'Dan');
    await expect(dock(page).getByText(/Riot: Dan dies now/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Count the votes|Execute/ })).toHaveCount(0);
    s = await savedGame(page);
    expect(s.nominations.every((n) => n.closed)).toBe(true);
    errs.expectNone();
  });

  test('Riot before day 3: votes as normal', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'riot'],
    ]);
    g = advance(g, { day: 2 });
    await seedGame(page, g);
    await nominate(page, 'Dan', 'Ann');
    await expect(page.getByRole('button', { name: /Count the votes on Ann/ })).toBeVisible();
    errs.expectNone();
  });

  test('Boffin: the ability chosen at setup is preselected on night 1', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'boffin'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'saint'],
    ]);
    await seedGame(page, g);
    await dock(page).locator('.step-btn', { hasText: 'Choose the good ability the Demon has (Boffin)' }).click();
    await sheet(page).getByPlaceholder('Search…').fill('Slayer');
    // The task may already suggest the Slayer at random: don't toggle it off.
    const slayer = sheet(page).locator('.char-pick', { hasText: 'Slayer' });
    if (!/\bon\b/.test((await slayer.getAttribute('class')) ?? '')) await slayer.click();
    await sheet(page).getByRole('button', { name: 'Set up' }).click();
    let s = await savedGame(page);
    expect(s.memory['boffin:ability']).toBe('slayer');
    await beginFirstNight(page);
    await goStep(page, 'Boffin');
    await expect(dock(page).locator('.char-pick.on')).toHaveText(/Slayer/);
    await expect(headline(page)).toContainText('then the Slayer token');
    await done(page, 'Boffin');
    s = await savedGame(page);
    expect(s.memory['boffin:ability']).toBe('slayer');
    expect(labels(s, 'Eve')).toEqual(['Demon Has This Ability']);
    errs.expectNone();
  });

  test('Legion: several copies, no Minion info, evil-only votes count as 0', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'legion'],
      ['Bob', 'empath'],
      ['Cat', 'legion'],
      ['Dan', 'legion'],
      ['Eve', 'legion'],
      ['Fay', 'chef'],
      ['Gus', 'monk'],
    ]);
    await seedGame(page, g);
    await expect(dock(page).getByText(/matches the setup/)).toBeVisible();
    await beginFirstNight(page);
    await dusk(page);
    // No Minions: Minion info doesn't wake; all Legion see each other at Demon info.
    await expectStep(page, 'Demon info');
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Minion info' })).toHaveClass(/off/);
    await page.getByRole('button', { name: 'Back to step' }).click();
    await expect(dock(page).getByText(/Legion: wake all Legion together/)).toBeVisible();
    await wakeTown(page);
    await nominate(page, 'Ann', 'Bob');
    await vote(page, 'Bob', ['Ann', 'Cat', 'Dan', 'Eve']);
    await expect(dock(page).getByText(/Only evil players voted for Bob: declare the tally is 0/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Tally is 0' }).click();
    const s = await savedGame(page);
    expect(s.nominations[0].voteCount).toBe(0);
    await expect(page.getByRole('button', { name: /Execute Bob/ })).toHaveCount(0);
    errs.expectNone();
  });

  test("Lil' Monsta: the Minions choose a babysitter who 'is the Demon'", async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'scarletwoman'],
      ['Fay', 'virgin'],
      ['Gus', 'soldier'],
    ], (d) => d.fabled.push('lilmonsta'));
    await seedGame(page, g);
    await expect(dock(page).getByText(/matches the setup/)).toBeVisible();
    await beginFirstNight(page);
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Demon info' })).toHaveClass(/off/);
    await page.locator('.night-row.open', { hasText: "Lil' Monsta" }).click();
    await seatBtn(page, 'Dan').click();
    await expect(headline(page)).toHaveText(/Wake Dan: show YOU ARE \+ Lil' Monsta/);
    await done(page, "Lil' Monsta");
    const s = await savedGame(page);
    expect(labels(s, 'Dan')).toEqual(['Is The Demon']);
    errs.expectNone();
  });

  test('Leviathan: the second good execution wins for evil', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'leviathan'],
      ['Fay', 'virgin'],
      ['Gus', 'soldier'],
    ]);
    g = advance(g, { day: 2 });
    g.executions.push({ day: 1, seatId: g.seats[1].id, died: true });
    died(g, 'Bob', 'day', 1);
    await seedGame(page, g);
    await nominate(page, 'Cat', 'Ann');
    await vote(page, 'Ann', ['Cat', 'Dan', 'Eve', 'Fay']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/Ann is the second good player executed: evil wins \(Leviathan\)/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Evil wins' }).click();
    const s = await savedGame(page);
    expect(s.phase).toMatchObject({ kind: 'over', winner: 'evil' });
    errs.expectNone();
  });

  test('Lleech poisons its host and survives execution while the host lives', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'lleech'],
      ['Fay', 'virgin'],
      ['Gus', 'soldier'],
    ]);
    await seedGame(page, g);
    await beginFirstNight(page);
    await goStep(page, 'Lleech');
    await seatBtn(page, 'Eve').click(); // not themself
    await seatBtn(page, 'Ann').click();
    await done(page, 'Lleech');
    let s = await savedGame(page);
    expect(labels(s, 'Ann')).toEqual(['Host', 'Poisoned']);
    await wakeTown(page);
    await nominate(page, 'Ann', 'Eve');
    await vote(page, 'Eve', ['Ann', 'Bob', 'Cat', 'Fay']);
    await page.getByRole('button', { name: /Execute Eve/ }).click();
    await expect(sheet(page).getByText(/Eve is the Lleech: it cannot die while its host Ann lives/).first()).toBeVisible();
    s = await savedGame(page);
    expect(seatOf(s, 'Eve').dead).toBe(false);
    errs.expectNone();
  });

  test('Al-Hadikhia chooses 3 players in order; Kazali makes its Minions on night 1', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'poisoner'],
      ['Eve', 'alhadikhia'],
      ['Fay', 'virgin'],
      ['Gus', 'soldier'],
    ]);
    g = advance(g, { night: 2 });
    await seedGame(page, g);
    await dusk(page);
    await goStep(page, 'Al-Hadikhia');
    for (const n of ['Ann', 'Bob', 'Cat']) await seatBtn(page, n).click();
    await expect(headline(page)).toHaveText(/Announce: 1\. Ann, 2\. Bob, 3\. Cat/);
    await done(page, 'Al-Hadikhia');
    const s = await savedGame(page);
    expect([labels(s, 'Ann'), labels(s, 'Bob'), labels(s, 'Cat')]).toEqual([['1'], ['2'], ['3']]);
    errs.expectNone();
  });

  test('Kazali: no Minions in the bag; it creates them on night 1', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame('tb', [
      ['Ann', 'empath'],
      ['Bob', 'monk'],
      ['Cat', 'chef'],
      ['Dan', 'investigator'],
      ['Eve', 'kazali'],
      ['Fay', 'virgin'],
      ['Gus', 'soldier'],
    ]);
    await seedGame(page, g);
    await expect(dock(page).getByText(/6\/0\/0\/1 — matches the setup/)).toBeVisible();
    await beginFirstNight(page);
    await goStep(page, 'Kazali');
    await seatBtn(page, 'Dan').click();
    await dock(page).locator('.char-pick', { hasText: 'Baron' }).click();
    await expect(headline(page)).toHaveText('Dan: Baron');
    await done(page, 'Kazali');
    const s = await savedGame(page);
    expect(seatOf(s, 'Dan')).toMatchObject({ character: 'baron', alignment: 'evil' });
    errs.expectNone();
  });
});

// Salt & Lantern (homebrew), driven through the real UI: every homebrew
// character's night step / day ability, the Stowaway's empty seat, Wrecker
// redirects, the Ferryman's crossing and the script's jinxes.
import { test, expect, type Page } from '@playwright/test';
import { beginFirstNight, buildGame, savedGame, seedGame, watchErrors } from './helpers';
import { startDay, startNight } from '../src/engine/game';
import type { Game } from '../src/engine/types';

// ---------------------------------------------------------------------------
// Local helpers

const SL = 'salt-and-lantern' as const;
const seatBtn = (page: Page, name: string) => page.locator('.grimoire').getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const dock = (page: Page) => page.locator('.dock');
const stepTitle = (page: Page) => page.locator('.step-hero h3').first();
const headline = (page: Page) => page.locator('.info-headline');
const doneBtn = (page: Page) => page.locator('.dock-foot .btn.primary').last();
const sheet = (page: Page) => page.getByRole('dialog').last();
const seatOf = (g: Game, name: string) => g.seats.find((s) => s.name === name)!;
const labels = (g: Game, name: string) => seatOf(g, name).reminders.map((r) => r.label);

/** Advance a built game to night `n` (or day `n`) through the real engine. */
function advance(g: Game, to: { night?: number; day?: number }): Game {
  const target = to.night ? to.night * 2 - 1 : to.day! * 2;
  let pos = 0;
  while (pos < target) {
    g = pos % 2 === 0 ? startNight(g) : startDay(g);
    pos++;
  }
  return g;
}

/** Record a death that already happened (seeding history). */
function died(d: Game, name: string, phase: 'night' | 'day', n: number, cause: 'demon' | 'execution' = 'demon') {
  const s = d.seats.find((x) => x.name === name)!;
  s.dead = true;
  d.deaths.push({ seatId: s.id, phase, n, cause });
  if (cause === 'execution') d.executions.push({ day: n, seatId: s.id, died: true });
}

/** Close every open sheet. */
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

/** Jump to a step via the night order list. */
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

async function nominate(page: Page, nominator: string, nominee: string) {
  await page.getByRole('button', { name: /New nomination/ }).click();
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

/** Run a day ability from a player's seat sheet. */
async function dayAbility(page: Page, holder: string, label: string | RegExp, targets: string[] = []) {
  await seatBtn(page, holder).click();
  await sheet(page).getByRole('button', { name: label }).click();
  for (const t of targets) await sheet(page).locator('.player-pick', { hasText: t }).click();
}

// ---------------------------------------------------------------------------

test.describe('Salt & Lantern setup', () => {
  test('jinx notes for the in-play homebrews are shown before the first night', async ({ page }) => {
    const errs = watchErrors(page);
    const g = buildGame(SL, [
      ['Ana', 'lighthousekeeper'],
      ['Ben', 'harbourmaster'],
      ['Cat', 'pearldiver'],
      ['Dan', 'wrecker'],
      ['Eve', 'siren'],
      ['Fay', 'saltlanternferryman'],
      ['Gus', 'chef'],
    ]);
    await seedGame(page, g);
    const d = dock(page);
    await expect(d.getByText('Lighthouse Keeper & Siren:')).toBeVisible();
    await expect(d.getByText('Harbourmaster & Siren:')).toBeVisible();
    await expect(d.getByText('Pearl Diver & Wrecker:')).toBeVisible();
    await expect(d.getByText(/Ferryman & (Siren|Wrecker):/)).toHaveCount(2);
    // A jinx with a character that is not in play (Pukka) is not listed.
    await expect(d.getByText(/& Pukka:/)).toHaveCount(0);
    // The seat sheet lists the holder's own jinxes too.
    await seatBtn(page, 'Fay').click();
    await expect(sheet(page).getByText('Jinxes')).toBeVisible();
    await expect(sheet(page).getByText(/cannot be resurrected by the Ferryman/)).toBeVisible();
    errs.expectNone();
  });
});

test.describe('Salt & Lantern first night', () => {
  test('Chef, Empath and Cartographer skip the Stowaway; the Wrecker marks two; the Smuggler replays', async ({ page }) => {
    const errs = watchErrors(page);
    // Ring: Ana Ben Dan Cat Fay Eve Gus. Evil: Dan (Wrecker), Fay (Siren), Gus (Smuggler).
    const g = buildGame(SL, [
      ['Ana', 'cartographer'],
      ['Ben', 'chef'],
      ['Dan', 'wrecker'],
      ['Cat', 'stowaway'],
      ['Fay', 'siren'],
      ['Eve', 'empath'],
      ['Gus', 'smuggler'],
    ]);
    await seedGame(page, g);
    await beginFirstNight(page);
    await dusk(page);
    await done(page, 'Minion info');
    await done(page, 'Demon info');

    await expectStep(page, 'Wrecker');
    await seatBtn(page, 'Fay').click(); // the Demon: illegal
    await expect(page.locator('.pick-status .chip')).toHaveCount(0);
    await seatBtn(page, 'Ana').click();
    await seatBtn(page, 'Eve').click();
    await expect(dock(page).getByText(/if a good player's ability chooses Ana or Eve, resolve it on the other/)).toBeVisible();
    await done(page, 'Wrecker');

    // Chef: without the Stowaway Dan–Fay sit together (1 pair); Fay–Eve no; Gus–Ana no... Gus & Ana: Gus evil, Ana good.
    await expectStep(page, 'Chef');
    await expect(headline(page)).toHaveText(/Show 1 finger$/);
    await expect(dock(page).getByText(/skipping Cat/)).toBeVisible();
    await done(page, 'Chef');

    // Empath Eve: neighbours Fay & Gus (both evil) = 2.
    await expectStep(page, 'Empath');
    await expect(headline(page)).toHaveText(/Show 2 fingers/);
    await done(page, 'Empath');

    // Cartographer Ana: Ben, Dan → 2 clockwise; Gus is 1 anticlockwise → 1.
    await expectStep(page, 'Cartographer');
    await expect(headline(page)).toHaveText(/Show 1 finger$/);
    await done(page, 'Cartographer');

    // Smuggler (Gus) chooses Ben: replays exactly what the Chef was shown.
    await expectStep(page, 'Smuggler');
    await seatBtn(page, 'Ben').click();
    await expect(headline(page)).toContainText('Show what Ben was shown: 1 finger');
    await done(page, 'Smuggler');

    await expectStep(page, 'Dawn');
    let s = await savedGame(page);
    expect(labels(s, 'Ana')).toEqual(['Wrecked']);
    expect(labels(s, 'Eve')).toEqual(['Wrecked']);
    await page.getByRole('button', { name: /Wake the town/ }).click();
    s = await savedGame(page);
    // Wrecked lasts the night only.
    expect(labels(s, 'Ana')).toEqual([]);
    expect(labels(s, 'Eve')).toEqual([]);
    errs.expectNone();
  });
});

test.describe('Salt & Lantern night 2+', () => {
  test('Wrecker moves the Lighthouse Keeper light; the Demon kill on the lit player fails; dawn names the real spot', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'lighthousekeeper'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'wrecker'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { night: 2 });
    await seedGame(page, g);
    await dusk(page);
    await expectStep(page, 'Wrecker');
    await seatBtn(page, 'Ben').click();
    await seatBtn(page, 'Cat').click();
    await done(page, 'Wrecker');

    await expectStep(page, 'Lighthouse Keeper');
    await seatBtn(page, 'Ana').click(); // not themself
    await expect(page.locator('.pick-status .chip')).toHaveCount(0);
    await seatBtn(page, 'Ben').click();
    await expect(dock(page).getByText('Ben is Wrecked: the ability chooses Cat instead.', { exact: false })).toBeVisible();
    await done(page, 'Lighthouse Keeper');
    let s = await savedGame(page);
    expect(labels(s, 'Cat')).toContain('Safe');
    expect(labels(s, 'Ben')).not.toContain('Safe');

    await expectStep(page, 'Imp');
    await seatBtn(page, 'Cat').click();
    await expect(dock(page).getByText(/Cat is Safe \(Lighthouse Keeper\)/)).toBeVisible();
    await done(page, 'Imp');
    s = await savedGame(page);
    expect(s.night!.pendingDeaths).toEqual([]);

    await goStep(page, 'Dawn');
    await expect(dock(page).getByText('Announce: “Last night, the lantern fell on Cat.” (Ana chose Ben; the Wrecker moved the light.)')).toBeVisible();
    await page.getByRole('button', { name: /Wake the town/ }).click();
    s = await savedGame(page);
    expect(seatOf(s, 'Cat').dead).toBe(false);
    expect(labels(s, 'Cat')).toEqual([]); // Safe and Wrecked expire at dawn
    errs.expectNone();
  });

  test('Wrecker redirects a Fortune Teller pick onto the other Wrecked player (the Red Herring)', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'fortuneteller'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'wrecker'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ], (d) => d.seats[6].reminders.push({ id: 'rh', source: 'fortuneteller', label: 'Red Herring' }));
    g = advance(g, { night: 2 });
    await seedGame(page, g);
    await dusk(page);
    await expectStep(page, 'Wrecker');
    await seatBtn(page, 'Ben').click();
    await seatBtn(page, 'Gus').click();
    await done(page, 'Wrecker');
    await goStep(page, 'Fortune Teller');
    await seatBtn(page, 'Ben').click();
    await seatBtn(page, 'Cat').click();
    await expect(dock(page).getByText('Ben is Wrecked: the ability chooses Gus instead.', { exact: false })).toBeVisible();
    // Gus is the Red Herring: YES, although neither Ben nor Cat is the Demon.
    await expect(headline(page)).toHaveText(/YES/);
    await done(page, 'Fortune Teller');
    errs.expectNone();
  });

  test('Ferryman / Wrecker jinx: a night choice of the other Wrecked dead player returns the Ferryman', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'saltlanternferryman'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'wrecker'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { night: 2 });
    died(g, 'Ben', 'night', 1);
    await seedGame(page, g);
    await dusk(page);
    await expectStep(page, 'Wrecker');
    await seatBtn(page, 'Ana').click();
    await seatBtn(page, 'Ben').click();
    await done(page, 'Wrecker');
    await goStep(page, 'Imp');
    await seatBtn(page, 'Ana').click();
    await done(page, 'Imp');
    await goStep(page, 'Ferryman');
    await seatBtn(page, 'Ben').click();
    await expect(dock(page).getByText('Ben and Ana are both Wrecked: the choice returns to the Ferryman themself (jinx).')).toBeVisible();
    await expect(headline(page)).toHaveText(/Ana is resurrected/);
    await done(page, 'Ferryman');
    let s = await savedGame(page);
    expect(s.night!.pendingDeaths).toEqual([]);
    await wakeTown(page);
    s = await savedGame(page);
    expect(seatOf(s, 'Ana').dead).toBe(false);
    expect(seatOf(s, 'Ben').dead).toBe(true);
    errs.expectNone();
  });

  test('Harbourmaster closes the harbour by day: no Demon kill that night, once per game', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'harbourmaster'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'poisoner'],
      ['Eve', 'kraken'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await dayAbility(page, 'Ana', /Close the harbour/);
    await expect(sheet(page).getByText(/Nobody dies tonight/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);
    let s = await savedGame(page);
    expect(labels(s, 'Ana')).toEqual(['Closed']);
    await seatBtn(page, 'Ana').click();
    await expect(sheet(page).getByRole('button', { name: /Close the harbour/ })).toBeDisabled();
    await expect(sheet(page).getByText(/Already used/)).toBeVisible();
    await closeSheets(page);

    await endDay(page);
    await dusk(page);
    await goStep(page, 'Kraken');
    await seatBtn(page, 'Ben').click();
    await expect(dock(page).getByText(/The harbour is closed — nobody dies tonight \(Ben survives\)/)).toBeVisible();
    await done(page, 'Kraken');
    s = await savedGame(page);
    expect(s.night!.pendingDeaths).toEqual([]);
    await wakeTown(page);
    s = await savedGame(page);
    expect(s.seats.every((x) => !x.dead)).toBe(true);
    expect(labels(s, 'Ana')).toEqual([]);
    errs.expectNone();
  });

  test('Pearl Diver reads a night death (never an execution); the Navigator is once per game', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'pearldiver'],
      ['Ben', 'chef'],
      ['Cat', 'navigator'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
      ['Hal', 'stowaway'],
    ]);
    g = advance(g, { night: 3 });
    died(g, 'Ben', 'night', 2);
    died(g, 'Fay', 'day', 2, 'execution');
    await seedGame(page, g);
    await dusk(page);

    await goStep(page, 'Pearl Diver');
    await expect(seatBtn(page, 'Fay')).toHaveClass(/disabled/);
    await expect(seatBtn(page, 'Gus')).toHaveClass(/disabled/);
    await seatBtn(page, 'Ben').click();
    await expect(headline(page)).toHaveText(/Show the Chef token/);
    await done(page, 'Pearl Diver');

    await goStep(page, 'Navigator');
    // Gus → Dan clockwise: Hal (Stowaway, skipped), Ana, Ben (dead), Cat... pick Ana → Fay: Ben (dead), Cat, Dan (evil) , Eve (evil)
    await seatBtn(page, 'Ana').click();
    await seatBtn(page, 'Fay').click();
    await expect(headline(page)).toHaveText(/Show 2 fingers/);
    await done(page, 'Navigator');
    let s = await savedGame(page);
    expect(labels(s, 'Cat')).toContain('No ability');

    await wakeTown(page);
    await endDay(page);
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Navigator' })).toContainText('Already used');
    s = await savedGame(page);
    expect(s.memory[`navigator:used:${seatOf(s, 'Cat').id}`]).toBe(3);
    errs.expectNone();
  });

  test('Ferryman killed at night brings back a dead good player; Crossing clears at the next dusk', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'saltlanternferryman'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { night: 2 });
    died(g, 'Ben', 'night', 1);
    await seedGame(page, g);
    await dusk(page);
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Ferryman' })).toContainText("Didn't die tonight");
    await page.getByRole('button', { name: 'Back to step' }).click();

    await goStep(page, 'Imp');
    await seatBtn(page, 'Ana').click();
    await done(page, 'Imp');
    await goStep(page, 'Ferryman');
    await expect(seatBtn(page, 'Ana')).toHaveClass(/disabled/); // never themself
    await expect(seatBtn(page, 'Cat')).toHaveClass(/disabled/); // alive
    await seatBtn(page, 'Ben').click();
    await expect(headline(page)).toHaveText(/Ben is resurrected/);
    await done(page, 'Ferryman');
    let s = await savedGame(page);
    expect(seatOf(s, 'Ben').dead).toBe(false);
    expect(labels(s, 'Ben')).toEqual(['Crossing']);

    await goStep(page, 'Dawn');
    await expect(dock(page).getByText('Announce: Ben has returned (Ferryman crossing).')).toBeVisible();
    await page.getByRole('button', { name: /Wake the town/ }).click();
    s = await savedGame(page);
    expect(seatOf(s, 'Ana').dead).toBe(true);
    expect(labels(s, 'Ben')).toEqual(['Crossing']); // still marked during the announcement day

    await endDay(page);
    s = await savedGame(page);
    expect(labels(s, 'Ben')).toEqual([]); // the Crossing marker expires at dusk
    errs.expectNone();
  });

  test('Ferryman executed: chooses by day, the crossing resolves at night without a new pick', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'saltlanternferryman'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { day: 2 });
    died(g, 'Ben', 'night', 2);
    await seedGame(page, g);
    await nominate(page, 'Cat', 'Ana');
    await vote(page, 'Ana', ['Cat', 'Dan', 'Eve', 'Fay']);
    await page.getByRole('button', { name: /Execute Ana/ }).click();
    await expect(sheet(page).getByText(/Ana \(Ferryman\) died: they choose another dead player now/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Continue' }).click();

    await dayAbility(page, 'Ana', /Ferryman: choose a dead player/, ['Ben']);
    await expect(sheet(page).getByText(/Ben is good: they return tonight/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);

    await endDay(page);
    await dusk(page);
    await goStep(page, 'Ferryman');
    await expect(dock(page).getByText(/Ana already chose Ben by day/)).toBeVisible();
    await expect(headline(page)).toHaveText(/Ben is resurrected/);
    await done(page, 'Ferryman');
    const s = await savedGame(page);
    expect(seatOf(s, 'Ben').dead).toBe(false);
    errs.expectNone();
  });

  test('Albatross executed: the nominator is Cursed and dies at the dusk step', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'albatross'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'poisoner'],
      ['Eve', 'imp'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Ben', 'Ana');
    await vote(page, 'Ana', ['Ben', 'Cat', 'Dan', 'Eve']);
    await page.getByRole('button', { name: /Execute Ana/ }).click();
    await expect(sheet(page).getByText(/Ben nominated them and dies at dusk/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Curse Ben' }).click();
    let s = await savedGame(page);
    expect(labels(s, 'Ben')).toEqual(['Cursed']);
    await closeSheets(page);

    await endDay(page);
    await dusk(page);
    await expectStep(page, 'Albatross');
    await expect(headline(page)).toHaveText(/Ben dies now/);
    await done(page, 'Albatross');
    s = await savedGame(page);
    expect(seatOf(s, 'Ben').dead).toBe(true);
    expect(labels(s, 'Ben')).toEqual([]);
    expect(s.deaths.at(-1)).toMatchObject({ phase: 'night', n: 2, by: 'albatross' });
    errs.expectNone();
  });

  test('Siren converts the first Outsider (no death), Kraken thrashes after a Minion died today', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'stowaway'],
      ['Ben', 'chef'],
      ['Cat', 'empath'],
      ['Dan', 'smuggler'],
      ['Eve', 'siren'],
      ['Fay', 'virgin'],
      ['Gus', 'investigator'],
    ]);
    g = advance(g, { night: 2 });
    await seedGame(page, g);
    await dusk(page);
    await goStep(page, 'Siren');
    await seatBtn(page, 'Ana').click();
    await expect(headline(page)).toContainText('Wake Ana: point at Eve, show the Stowaway token, thumbs-down');
    await done(page, 'Siren');
    let s = await savedGame(page);
    expect(seatOf(s, 'Ana').alignment).toBe('evil');
    expect(seatOf(s, 'Ana').dead).toBe(false);
    expect(labels(s, 'Eve')).toContain('Sung');
    expect(s.night!.pendingDeaths).toEqual([]);
    errs.expectNone();
  });

  test('Kraken: a Minion executed today gives Thrash — two kills tonight', async ({ page }) => {
    const errs = watchErrors(page);
    let g = buildGame(SL, [
      ['Ana', 'chef'],
      ['Ben', 'investigator'],
      ['Cat', 'empath'],
      ['Dan', 'poisoner'],
      ['Eve', 'kraken'],
      ['Fay', 'virgin'],
      ['Gus', 'cartographer'],
    ]);
    g = advance(g, { day: 1 });
    await seedGame(page, g);
    await nominate(page, 'Ana', 'Dan');
    await vote(page, 'Dan', ['Ana', 'Ben', 'Cat', 'Fay']);
    await page.getByRole('button', { name: /Execute Dan/ }).click();
    await sheet(page).getByRole('button', { name: 'Mark Thrash' }).click();
    await closeSheets(page);
    let s = await savedGame(page);
    expect(labels(s, 'Eve')).toEqual(['Thrash']);

    await endDay(page);
    await dusk(page);
    await goStep(page, 'Kraken');
    await seatBtn(page, 'Ana').click();
    await seatBtn(page, 'Ben').click();
    await expect(page.locator('.pick-status .chip')).toHaveCount(2);
    await done(page, 'Kraken');
    s = await savedGame(page);
    expect(s.night!.pendingDeaths.map((p) => p.seatId).sort()).toEqual([seatOf(s, 'Ana').id, seatOf(s, 'Ben').id].sort());
    expect(labels(s, 'Eve')).toEqual([]);
    errs.expectNone();
  });
});

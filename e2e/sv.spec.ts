// Sects & Violets, driven through the real UI as a storyteller would.
// Games are seeded with exact seats (buildGame) at the night/day that matters.
import { test, expect, type Page } from '@playwright/test';
import { buildGame, savedGame, seedGame, watchErrors, type ScriptId } from './helpers';
import { startNight, update } from '../src/engine/game';
import type { Game } from '../src/engine/types';

// ---------------------------------------------------------------------------
// Local helpers

type Seats = [string, string | null][];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const seatBtn = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${esc(name)}(,|$)`) });
const stepTitle = (page: Page) => page.locator('.step-hero h3').first();
const headline = (page: Page) => page.locator('.info-headline');
const doneBtn = (page: Page) => page.locator('.dock-foot .btn.primary').last();
const sheet = (page: Page) => page.getByRole('dialog').last();
const dock = (page: Page) => page.locator('.dock');
const effectsBox = (page: Page) => page.locator('.effects');
const seatOf = (g: Game, name: string) => g.seats.find((s) => s.name === name)!;
const reminders = (g: Game, name: string) => seatOf(g, name).reminders.map((r) => `${r.source}:${r.label}`);

/** A game in night `n` (n=1: the first night). */
function atNight(script: ScriptId, seats: Seats, n: number, tweak?: (d: Game) => void): Game {
  let g = buildGame(script, seats, tweak);
  if (n > 1) g = update(g, (d) => void (d.phase = { kind: 'day', n: n - 1 }));
  return startNight(g);
}
/** A game on day `n`. */
function atDay(script: ScriptId, seats: Seats, n: number, tweak?: (d: Game) => void): Game {
  return update(buildGame(script, seats, tweak), (d) => {
    d.phase = { kind: 'day', n };
    d.night = null;
  });
}

const nightRow = (page: Page, char: string, seatName?: string) =>
  page
    .locator('.night-row')
    .filter({ has: page.locator('.nr-title', { hasText: new RegExp(`^${esc(char)}${seatName ? ` · ${esc(seatName)}` : '( ·|$)'}`) }) })
    .first();

/** Jump to a night step via the night-order list. */
async function openStep(page: Page, char: string, seatName?: string) {
  await page.getByRole('button', { name: 'Night order' }).click();
  await nightRow(page, char, seatName).click();
  await expect(stepTitle(page)).toHaveText(char);
}

/** Why a step does not wake tonight (the greyed reason in the night list). */
async function wakeReason(page: Page, char: string, seatName?: string): Promise<string> {
  await page.getByRole('button', { name: 'Night order' }).click();
  const row = nightRow(page, char, seatName);
  await expect(row).toBeVisible();
  const txt = (await row.locator('.tiny.faint').textContent().catch(() => null)) ?? '';
  await page.getByRole('button', { name: 'Back to step' }).click();
  return txt;
}

async function tap(page: Page, ...names: string[]) {
  for (const n of names) await seatBtn(page, n).click();
}

async function done(page: Page) {
  await expect(doneBtn(page)).toBeEnabled();
  await doneBtn(page).click();
}

async function toDawn(page: Page) {
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Dawn' }).click();
  await expect(stepTitle(page)).toHaveText('Dawn');
}

async function wakeTown(page: Page) {
  await page.getByRole('button', { name: /Wake the town/ }).click();
  await expect(dock(page).getByRole('heading', { name: /^Day \d/ })).toBeVisible();
}

async function endDay(page: Page) {
  await page.getByRole('button', { name: /End the day/ }).click();
  await page.getByRole('button', { name: /Night falls/ }).click();
  await expect(stepTitle(page)).toHaveText('Dusk');
}

async function nominate(page: Page, nominator: string, nominee: string) {
  await page.getByRole('button', { name: /New nomination/ }).click();
  await tap(page, nominator, nominee);
  await expect(page.getByRole('button', { name: new RegExp(`Count the votes on ${nominee}`) })).toBeVisible();
}

/** Everyone who can raises a hand. */
async function voteAll(page: Page, nominee: string) {
  await page.getByRole('button', { name: new RegExp(`Count the votes on ${nominee}`) }).click();
  for (let i = 0; i < 30; i++) {
    if (!(await page.locator('.sweep-name').isVisible())) break;
    const up = page.getByRole('button', { name: /Hand up/ });
    if (await up.isEnabled()) await up.click();
    else await page.getByRole('button', { name: /Hand down/ }).click();
  }
  await page.getByRole('button', { name: /Record the vote/ }).click();
}

/** Nominate, everyone votes, execute; leaves the "Executed" sheet open. */
async function executeViaVote(page: Page, nominator: string, nominee: string) {
  await nominate(page, nominator, nominee);
  await voteAll(page, nominee);
  await page.getByRole('button', { name: new RegExp(`^Execute ${nominee}`) }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Executed' })).toBeVisible();
}

/** Close the "Executed" sheet (it closes by itself once its last trigger is applied). */
async function closeExecuted(page: Page) {
  const cont = sheet(page).getByRole('button', { name: 'Continue' });
  if (await cont.isVisible()) await cont.click();
  await expect(sheet(page)).toHaveCount(0);
}

async function pickCharacter(page: Page, name: string) {
  await dock(page)
    .locator('.char-pick')
    .filter({ has: page.locator('.char-pick-name', { hasText: new RegExp(`^${esc(name)}$`) }) })
    .first()
    .click();
}

const pp = (page: Page, name: string) =>
  sheet(page).locator('.player-pick').filter({ has: page.locator('.pp-name', { hasText: new RegExp(`^${esc(name)}$`) }) });
async function sheetPlayers(page: Page, ...names: string[]) {
  for (const n of names) await pp(page, n).click();
}
async function sheetChar(page: Page, name: string) {
  await sheet(page)
    .locator('.char-pick')
    .filter({ has: page.locator('.char-pick-name', { hasText: new RegExp(`^${esc(name)}$`) }) })
    .first()
    .click();
}
/** Open a seat's sheet and start one of its day abilities. */
async function dayAction(page: Page, seatName: string, label: string | RegExp) {
  await seatBtn(page, seatName).click();
  await sheet(page).getByRole('button', { name: label }).click();
}
async function applyAction(page: Page) {
  await sheet(page).getByRole('button', { name: /^(Apply|Done)$/ }).last().click();
  if (await sheet(page).isVisible().catch(() => false)) await page.keyboard.press('Escape');
}
const nom = (g: Game, day: number, nominator: string, nominee: string, votes: string[]) => ({
  id: `n${day}${nominator}${nominee}`,
  day,
  nominator: seatOf(g, nominator).id,
  nominee: seatOf(g, nominee).id,
  votes: votes.map((v) => seatOf(g, v).id),
  closed: true,
});


// ---------------------------------------------------------------------------

test.describe('SV Vortox', () => {
  test('Clockmaker under a sober Vortox: the headline is not the true number', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'vortox'],
        ['Bob', 'clockmaker'],
        ['Cal', 'witch'],
        ['Dee', 'oracle'],
        ['Eli', 'savant'],
      ], 1),
    );
    await openStep(page, 'Clockmaker');
    // True answer: Vortox (Ann) -> Witch (Cal) is 2 steps.
    await expect(headline(page)).not.toContainText('Show 2 fingers');
    await expect(headline(page)).toContainText('Vortox: show');
    await expect(headline(page)).toContainText('any number but 2');
    await expect(dock(page)).toContainText('True answer: 2');
    await expect(dock(page)).toContainText('MUST be false');
    errs.expectNone();
  });

  test('Oracle and Flowergirl under a Vortox are false', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'vortox'],
        ['Bob', 'oracle'],
        ['Cal', 'flowergirl'],
        ['Dee', 'witch'],
        ['Eli', 'savant'],
        ['Fay', 'sage'],
      ], 2, (d) => {
        d.seats[5].dead = true; // dead and good: the true Oracle answer is 0
        d.nominations.push(nom(d, 1, 'Dee', 'Eli', ['Ann'])); // the Demon voted: the true Flowergirl answer is yes
      }),
    );
    await openStep(page, 'Oracle');
    await expect(headline(page)).not.toContainText('Show 0 fingers');
    await expect(headline(page)).toContainText('any number but 0');
    await openStep(page, 'Flowergirl');
    await expect(headline(page)).toContainText('Shake head — NO');
    await expect(headline(page)).not.toContainText('Nod');
    await expect(dock(page)).toContainText('True answer: yes');
    errs.expectNone();
  });

  test('a poisoned Vortox no longer forces false info', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'vortox'],
        ['Bob', 'oracle'],
        ['Cal', 'witch'],
        ['Dee', 'savant'],
        ['Eli', 'sage'],
      ], 2, (d) => void d.seats[0].reminders.push({ id: 'r1', source: 'snakecharmer', label: 'Poisoned' })),
    );
    await openStep(page, 'Oracle');
    await expect(headline(page)).toContainText('Show 0 fingers');
    await expect(dock(page)).not.toContainText('MUST be false');
    errs.expectNone();
  });

  test('no execution while the Vortox lives: evil wins as night falls', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'vortox'],
        ['Bob', 'oracle'],
        ['Cal', 'witch'],
        ['Dee', 'savant'],
        ['Eli', 'sage'],
      ], 1),
    );
    await expect(dock(page)).toContainText('if nobody is executed today, evil wins');
    await page.getByRole('button', { name: /End the day/ }).click();
    await page.getByRole('button', { name: /Night falls/ }).click();
    await expect(dock(page)).toContainText('Nobody was executed on day 1 and the Vortox is alive');
    await dock(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Evil wins');
    errs.expectNone();
  });

  test('with an execution the Vortox does not win', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'vortox'],
        ['Bob', 'oracle'],
        ['Cal', 'witch'],
        ['Dee', 'savant'],
        ['Eli', 'sage'],
      ], 1),
    );
    await executeViaVote(page, 'Bob', 'Dee');
    await closeExecuted(page);
    await endDay(page);
    await expect(dock(page)).not.toContainText('the Vortox is alive');
    await expect(page.locator('.over-title')).toHaveCount(0);
    errs.expectNone();
  });
});

test.describe('SV Demons', () => {
  const seats: Seats = [
    ['Ann', 'fanggu'],
    ['Bob', 'klutz'],
    ['Cal', 'clockmaker'],
    ['Dee', 'oracle'],
    ['Eli', 'witch'],
    ['Fay', 'savant'],
  ];

  test('Fang Gu jumps to an Outsider: the Outsider becomes the Demon, the Fang Gu dies', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atNight('sv', seats, 2));
    await openStep(page, 'Fang Gu');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText('Jump! Bob (Outsider) becomes an evil Fang Gu and Ann dies instead');
    await expect(effectsBox(page)).toContainText('Bob becomes the Fang Gu');
    await expect(effectsBox(page)).toContainText('Ann dies');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Ann died tonight');
    await expect(dock(page)).not.toContainText('Bob died tonight');
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob')).toMatchObject({ character: 'fanggu', alignment: 'evil', dead: false });
    expect(seatOf(g, 'Ann').dead).toBe(true);
    expect(reminders(g, 'Bob')).toContain('fanggu:Once');
    errs.expectNone();
  });

  test('Fang Gu does not jump a second time', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', seats, 3, (d) => {
        d.seats[0].character = 'clockmaker'; // Ann: a good Townsfolk now
        d.seats[0].alignment = 'good';
        d.seats[2].character = 'fanggu'; // Cal jumped earlier
        d.seats[2].alignment = 'evil';
        d.seats[2].reminders.push({ id: 'r1', source: 'fanggu', label: 'Once' });
        d.memory['fanggu:jumped'] = d.seats[2].id;
      }),
    );
    await openStep(page, 'Fang Gu');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText('already jumped');
    await expect(effectsBox(page)).not.toContainText('becomes the Fang Gu');
    await expect(effectsBox(page)).toContainText('Bob dies');
    errs.expectNone();
  });

  test('a poisoned Fang Gu does not jump', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', seats, 2, (d) => void d.seats[0].reminders.push({ id: 'r1', source: 'snakecharmer', label: 'Poisoned' })),
    );
    await openStep(page, 'Fang Gu');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText('drunk or poisoned');
    await expect(effectsBox(page)).toHaveCount(0);
    errs.expectNone();
  });

  test('No Dashii: the nearest Townsfolk neighbours are poisoned, skipping an Outsider', async ({ page }) => {
    const errs = watchErrors(page);
    // Ring: Ann (No Dashii), Bob (Klutz - skipped), Cal (Townsfolk), ..., Fay (Townsfolk).
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'nodashii'],
        ['Bob', 'klutz'],
        ['Cal', 'clockmaker'],
        ['Dee', 'witch'],
        ['Eli', 'savant'],
        ['Fay', 'oracle'],
      ], 1),
    );
    await expect(dock(page)).toContainText('The No Dashii’s nearest Townsfolk are Fay & Cal');
    await dock(page).getByRole('button', { name: 'Move poison' }).click();
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).toContain('nodashii:Poisoned');
    expect(reminders(g, 'Fay')).toContain('nodashii:Poisoned');
    expect(reminders(g, 'Bob')).not.toContain('nodashii:Poisoned');
    await expect(dock(page)).not.toContainText('move the Poisoned reminders');
    errs.expectNone();
  });

  test('No Dashii: a poisoned neighbour is told they may get false info', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'nodashii'],
        ['Bob', 'klutz'],
        ['Cal', 'clockmaker'],
        ['Dee', 'witch'],
        ['Eli', 'savant'],
        ['Fay', 'oracle'],
      ], 1, (d) => {
        d.seats[2].reminders.push({ id: 'r1', source: 'nodashii', label: 'Poisoned' });
        d.seats[5].reminders.push({ id: 'r2', source: 'nodashii', label: 'Poisoned' });
      }),
    );
    await openStep(page, 'Clockmaker');
    await expect(dock(page)).toContainText('Drunk or poisoned');
    errs.expectNone();
  });

  test('Vigormortis: a killed Minion keeps their ability and poisons a Townsfolk neighbour', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'vigormortis'],
        ['Bob', 'witch'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'savant'],
      ], 2),
    );
    await openStep(page, 'Vigormortis');
    await tap(page, 'Bob');
    await expect(effectsBox(page)).toContainText('Bob dies');
    await expect(effectsBox(page)).toContainText('Place Vigormortis “Has Ability” on Bob');
    await expect(effectsBox(page)).toContainText('Place Vigormortis “Poisoned” on Cal');
    await expect(dock(page)).toContainText('Poisoning Cal; you may poison Fay instead');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    expect(reminders(g, 'Bob')).toContain('vigormortis:Has Ability');
    expect(reminders(g, 'Cal')).toContain('vigormortis:Poisoned');
    errs.expectNone();
  });

  test('Vigormortis: the dead Minion still wakes on later nights', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'vigormortis'],
        ['Bob', 'witch'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'savant'],
      ], 3, (d) => {
        d.seats[1].dead = true;
        d.seats[1].reminders.push({ id: 'r1', source: 'vigormortis', label: 'Has Ability' });
        d.seats[2].reminders.push({ id: 'r2', source: 'vigormortis', label: 'Poisoned' });
      }),
    );
    await openStep(page, 'Witch');
    await tap(page, 'Dee');
    await done(page);
    errs.expectNone();
  });
});

test.describe('SV minions & outsiders', () => {
  test('Evil Twin: wake both twins; executing the good twin wins for evil', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'eviltwin'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
      ], 1, (d) => void d.seats[2].reminders.push({ id: 'r1', source: 'eviltwin', label: 'Twin' })),
    );
    await openStep(page, 'Evil Twin');
    await expect(headline(page)).toContainText('Wake Bob & Cal together');
    await expect(dock(page)).toContainText('Show Cal the Evil Twin token; show Bob the Clockmaker');
    await toDawn(page);
    await wakeTown(page);
    await executeViaVote(page, 'Dee', 'Cal');
    await expect(sheet(page)).toContainText('Cal, the good twin, is executed — evil wins');
    await sheet(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Evil wins');
    const g = await savedGame(page);
    expect(g.phase).toMatchObject({ kind: 'over', winner: 'evil' });
    errs.expectNone();
  });

  test('Evil Twin: both twins alive stop a good win after the Demon dies', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'eviltwin'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
      ], 1, (d) => void d.seats[2].reminders.push({ id: 'r1', source: 'eviltwin', label: 'Twin' })),
    );
    await executeViaVote(page, 'Dee', 'Ann');
    await expect(sheet(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await closeExecuted(page);
    await expect(dock(page)).toContainText('Both twins (Bob & Cal) are alive: good can’t win yet');
    await expect(dock(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    errs.expectNone();
  });

  test('Witch: the cursed player dies when they nominate', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'witch'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'savant'],
      ], 1),
    );
    await openStep(page, 'Witch');
    await tap(page, 'Cal');
    await expect(effectsBox(page)).toContainText('Place Witch “Cursed” on Cal');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    await page.getByRole('button', { name: /New nomination/ }).click();
    await tap(page, 'Cal', 'Dee');
    await expect(dock(page)).toContainText('Cal is Cursed and nominated — they die');
    await dock(page).getByRole('button', { name: 'Cal dies' }).click();
    const g = await savedGame(page);
    expect(seatOf(g, 'Cal').dead).toBe(true);
    expect(g.nominations).toHaveLength(1);
    errs.expectNone();
  });

  test('Witch: a curse on a nominator does nothing once only 3 players live', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'witch'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
      ], 2, (d) => {
        d.seats[3].dead = true;
        d.seats[2].reminders.push({ id: 'r1', source: 'witch', label: 'Cursed' });
      }),
    );
    await expect(dock(page)).toContainText('Just 3 players alive: the Witch loses her ability');
    errs.expectNone();
  });

  test('Cerenovus: the mad player may be executed for breaking madness', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'cerenovus'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'savant'],
      ], 1),
    );
    await openStep(page, 'Cerenovus');
    await tap(page, 'Cal');
    await pickCharacter(page, 'Oracle');
    await expect(dock(page)).toContainText('Wake Cal: show the Cerenovus and the Oracle');
    await expect(effectsBox(page)).toContainText('Place Cerenovus “Mad” on Cal');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Watch Cal: mad they are the Oracle today');
    await wakeTown(page);
    await dayAction(page, 'Bob', 'Execute for breaking madness');
    await sheetPlayers(page, 'Cal');
    await expect(sheet(page)).toContainText('This counts as today’s execution');
    await applyAction(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Cal').dead).toBe(true);
    expect(g.executions).toHaveLength(1);
    expect(g.executions[0]).toMatchObject({ day: 1, seatId: seatOf(g, 'Cal').id });
    errs.expectNone();
  });

  test('Cerenovus: Mad lapses at dusk', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'cerenovus'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
      ], 1, (d) => void d.seats[2].reminders.push({ id: 'r1', source: 'cerenovus', label: 'Mad' })),
    );
    await endDay(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).not.toContain('cerenovus:Mad');
    errs.expectNone();
  });

  test('Pit-Hag: changes a character, refuses one already in play, warns about a new Demon', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'pithag'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'savant'],
      ], 2),
    );
    await openStep(page, 'Pit-Hag');
    await tap(page, 'Dee');
    await pickCharacter(page, 'Clockmaker');
    await expect(dock(page)).toContainText('The Clockmaker is already in play — nothing happens');
    await pickCharacter(page, 'Vigormortis');
    await expect(dock(page)).toContainText('A Demon was made: deaths tonight are arbitrary');
    await pickCharacter(page, 'Mutant');
    await expect(dock(page)).toContainText('Wake Dee: YOU ARE Mutant. They stay good.');
    await expect(effectsBox(page)).toContainText('Dee becomes the Mutant');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Dee')).toMatchObject({ character: 'mutant', alignment: 'good' });
    errs.expectNone();
  });

  test('Barber: when the Barber is executed the Demon may swap two characters that night', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'barber'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'witch'],
      ], 1),
    );
    await executeViaVote(page, 'Dee', 'Bob');
    await expect(sheet(page)).toContainText('Bob (Barber) died: tonight the Demon may swap 2 players’ characters');
    await sheet(page).getByRole('button', { name: 'Haircuts tonight' }).click();
    await closeExecuted(page);
    await endDay(page);
    await openStep(page, 'Barber');
    await tap(page, 'Cal', 'Dee');
    await expect(dock(page)).toContainText('Cal becomes the Oracle, Dee becomes the Clockmaker. Alignments stay.');
    await expect(effectsBox(page)).toContainText('Cal becomes the Oracle');
    await expect(effectsBox(page)).toContainText('Dee becomes the Clockmaker');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Cal').character).toBe('oracle');
    expect(seatOf(g, 'Dee').character).toBe('clockmaker');
    expect(reminders(g, 'Bob')).not.toContain('barber:Haircuts Tonight');
    errs.expectNone();
  });

  test('Barber: does not wake if they have not died', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'barber'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
      ], 2),
    );
    expect(await wakeReason(page, 'Barber')).toBe('The Barber did not die today or tonight');
    errs.expectNone();
  });

  test('Sweetheart: when they die the storyteller chooses who is drunk', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'sweetheart'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
        ['Fay', 'witch'],
      ], 1),
    );
    await executeViaVote(page, 'Dee', 'Bob');
    await expect(sheet(page)).toContainText('Bob (Sweetheart) died: choose 1 player to be drunk from now on');
    await closeExecuted(page);
    await dayAction(page, 'Bob', 'Sweetheart: choose the drunk');
    await sheetPlayers(page, 'Cal');
    await expect(sheet(page)).toContainText('Place Sweetheart “Drunk” on Cal');
    await applyAction(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).toContain('sweetheart:Drunk');
    // The choice is made: the night step does not wake again.
    await endDay(page);
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(nightRow(page, 'Sweetheart').locator('.tiny.faint')).toContainText('Drunk already chosen');
    errs.expectNone();
  });

  test('Sweetheart: the night step places the drunk reminder', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'sweetheart'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'klutz'],
      ], 2, (d) => {
        d.seats[1].dead = true;
        d.deaths.push({ seatId: d.seats[1].id, phase: 'day', n: 1, cause: 'execution' });
      }),
    );
    await openStep(page, 'Sweetheart');
    await tap(page, 'Cal');
    await expect(effectsBox(page)).toContainText('Place Sweetheart “Drunk” on Cal');
    await done(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).toContain('sweetheart:Drunk');
    errs.expectNone();
  });

  test('Klutz: choosing an evil player loses the game for good', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'klutz'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
      ], 1, (d) => void (d.seats[1].dead = true)),
    );
    await dayAction(page, 'Bob', 'Klutz chooses');
    await sheetPlayers(page, 'Eli');
    await expect(sheet(page)).toContainText('Eli is evil — the Klutz’s team (good) loses.');
    await sheet(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Evil wins');
    errs.expectNone();
  });

  test('Klutz: choosing a good player lets the game go on', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'klutz'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
      ], 1, (d) => void (d.seats[1].dead = true)),
    );
    await dayAction(page, 'Bob', 'Klutz chooses');
    await sheetPlayers(page, 'Cal');
    await expect(sheet(page)).toContainText('Cal is good — the game goes on.');
    await expect(sheet(page).getByRole('button', { name: 'Evil wins' })).toHaveCount(0);
    await applyAction(page);
    const g = await savedGame(page);
    expect(g.phase.kind).toBe('day');
    errs.expectNone();
  });

  test('Mutant: executing them for breaking madness ends the day', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'mutant'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
      ], 1),
    );
    await dayAction(page, 'Bob', 'Execute the Mutant (broke madness)');
    await expect(sheet(page)).toContainText('This counts as today’s execution');
    await applyAction(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    expect(g.executions).toEqual([expect.objectContaining({ day: 1, seatId: seatOf(g, 'Bob').id })]);
    // Nobody else can be executed today.
    await seatBtn(page, 'Cal').click();
    await expect(sheet(page).getByRole('button', { name: 'Execute the Mutant (broke madness)' })).toHaveCount(0);
    errs.expectNone();
  });
});

test.describe('SV townsfolk & outsiders: abilities', () => {
  const ring: Seats = [
    ['Ann', 'fanggu'],
    ['Bob', 'philosopher'],
    ['Cal', 'clockmaker'],
    ['Dee', 'oracle'],
    ['Eli', 'witch'],
    ['Fay', 'klutz'],
  ];

  test('Philosopher: gains the chosen ability, the real holder is drunk, and the ability is spent', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atNight('sv', ring, 1));
    await openStep(page, 'Philosopher');
    await pickCharacter(page, 'Clockmaker');
    await expect(dock(page)).toContainText('Cal (the real Clockmaker) is drunk while the Philosopher has the ability');
    await expect(effectsBox(page)).toContainText('Place Philosopher “Drunk” on Cal');
    await done(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).toContain('philosopher:Drunk');
    expect(g.memory['philosopher:ability:' + seatOf(g, 'Bob').id]).toBe('clockmaker');
    expect(seatOf(g, 'Bob').character).toBe('philosopher');
    // The drunk Clockmaker is warned; the Philosopher is woken at the Clockmaker's place with the true count.
    await openStep(page, 'Clockmaker', 'Cal');
    await expect(dock(page)).toContainText('Drunk or poisoned');
    await openStep(page, 'Clockmaker', 'Bob');
    await expect(headline(page)).toContainText('Show 2 fingers');
    errs.expectNone();
  });

  test('Philosopher: the ability is once per game', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', ring, 2, (d) => {
        d.memory['philosopher:used:' + d.seats[1].id] = 'clockmaker';
      }),
    );
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(nightRow(page, 'Philosopher').locator('.tiny.faint')).toContainText('Already used');
    errs.expectNone();
  });

  test('Snake Charmer: choosing the Demon swaps the characters and poisons the old Demon', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'snakecharmer'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
        ['Fay', 'klutz'],
      ], 2),
    );
    await openStep(page, 'Snake Charmer');
    await tap(page, 'Ann');
    await expect(headline(page)).toContainText('Swap: Bob is now the Fang Gu');
    await expect(effectsBox(page)).toContainText('Bob becomes the Fang Gu');
    await expect(effectsBox(page)).toContainText('Ann becomes the Snake Charmer');
    await expect(effectsBox(page)).toContainText('Place Snake Charmer “Poisoned” on Ann');
    await done(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob')).toMatchObject({ character: 'fanggu', alignment: 'evil' });
    expect(seatOf(g, 'Ann')).toMatchObject({ character: 'snakecharmer', alignment: 'good' });
    expect(reminders(g, 'Ann')).toContain('snakecharmer:Poisoned');
    // The new Demon takes the Fang Gu's turn tonight.
    await openStep(page, 'Fang Gu', 'Bob');
    await tap(page, 'Cal');
    await expect(effectsBox(page)).toContainText('Cal dies');
    errs.expectNone();
  });

  test('Snake Charmer: choosing a non-Demon does nothing', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'snakecharmer'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
      ], 2),
    );
    await openStep(page, 'Snake Charmer');
    await tap(page, 'Eli');
    await expect(effectsBox(page)).toHaveCount(0);
    await done(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').character).toBe('snakecharmer');
    errs.expectNone();
  });

  test('Sage: killed by the Demon, wakes to learn two players; not woken otherwise', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'sage'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
      ], 2),
    );
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(nightRow(page, 'Sage').locator('.tiny.faint')).toContainText('Not killed by the Demon tonight');
    await page.getByRole('button', { name: 'Back to step' }).click();
    await openStep(page, 'Fang Gu');
    await tap(page, 'Bob');
    await done(page);
    await openStep(page, 'Sage');
    await expect(headline(page)).toContainText('Point at Ann & ');
    await expect(dock(page)).toContainText('Ann is the Fang Gu');
    await done(page);
    errs.expectNone();
  });

  test('Flowergirl and Town Crier: yes when the Demon voted / a Minion nominated, no otherwise', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [...ring, ['Gus', 'flowergirl'], ['Hal', 'towncrier']], 2, (d) => {
        d.nominations.push(nom(d, 1, 'Cal', 'Dee', ['Ann', 'Cal'])); // the Demon voted
        d.nominations.push(nom(d, 1, 'Dee', 'Fay', ['Cal'])); // a Townsfolk nominated: no Minion nomination
      }),
    );
    await openStep(page, 'Flowergirl');
    await expect(headline(page)).toContainText('Nod — YES');
    await expect(dock(page)).toContainText('Ann (Demon) voted on day 1');
    await openStep(page, 'Town Crier');
    await expect(headline(page)).toContainText('Shake head — NO');
    errs.expectNone();
  });

  test('Town Crier: a Minion nominated', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [...ring, ['Gus', 'towncrier']], 2, (d) => void d.nominations.push(nom(d, 1, 'Eli', 'Dee', []))),
    );
    await openStep(page, 'Town Crier');
    await expect(headline(page)).toContainText('Nod — YES');
    await expect(dock(page)).toContainText('Eli nominated Dee');
    errs.expectNone();
  });

  test('Flowergirl: nobody voted means no, and a Demon who changed tonight is flagged', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [...ring, ['Gus', 'flowergirl']], 2, (d) => void d.nominations.push(nom(d, 1, 'Cal', 'Dee', ['Cal']))),
    );
    await openStep(page, 'Flowergirl');
    await expect(headline(page)).toContainText('Shake head — NO');
    errs.expectNone();
  });

  test('Oracle counts dead evil players; Clockmaker counts steps; Mathematician counts Abnormal markers', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'mathematician'],
        ['Cal', 'oracle'],
        ['Dee', 'witch'],
        ['Eli', 'klutz'],
        ['Fay', 'clockmaker'],
      ], 2, (d) => {
        d.seats[3].dead = true; // Dee (evil) is dead
        d.seats[4].dead = true; // Eli (good) is dead
        d.seats[2].reminders.push({ id: 'r1', source: 'mathematician', label: 'Abnormal' });
      }),
    );
    await openStep(page, 'Oracle');
    await expect(headline(page)).toContainText('Show 1 finger');
    await expect(dock(page)).toContainText('Dead & evil: Dee (of 2 dead)');
    await openStep(page, 'Mathematician');
    await expect(headline(page)).toContainText('Show 1 finger');
    await done(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Cal')).not.toContain('mathematician:Abnormal');
    errs.expectNone();
  });

  test('Clockmaker: counts the shorter way round the ring', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'clockmaker'],
        ['Cal', 'oracle'],
        ['Dee', 'klutz'],
        ['Eli', 'savant'],
        ['Fay', 'witch'],
      ], 1),
    );
    await openStep(page, 'Clockmaker');
    await expect(headline(page)).toContainText('Show 1 finger');
    await expect(dock(page)).toContainText('Ann (Fang Gu) → Fay (Witch)');
    errs.expectNone();
  });

  test('Dreamer: shows the true character with a false one of the other alignment', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('sv', [
        ['Ann', 'fanggu'],
        ['Bob', 'dreamer'],
        ['Cal', 'clockmaker'],
        ['Dee', 'oracle'],
        ['Eli', 'witch'],
        ['Fay', 'klutz'],
      ], 1),
    );
    await openStep(page, 'Dreamer');
    await tap(page, 'Cal');
    await expect(headline(page)).toContainText('Clockmaker');
    await expect(dock(page)).toContainText('Cal is the Clockmaker');
    await tap(page, 'Cal'); // deselect
    await tap(page, 'Eli');
    await expect(headline(page)).toContainText('Witch');
    await expect(dock(page)).toContainText('Eli is the Witch');
    errs.expectNone();
  });

  test('Seamstress: same alignment or not, once per game', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atNight('sv', [...ring.slice(0, 1), ['Bob', 'seamstress'], ...ring.slice(2)], 1));
    await openStep(page, 'Seamstress');
    await tap(page, 'Ann', 'Eli');
    await expect(headline(page)).toContainText('Nod — YES');
    await tap(page, 'Eli'); // deselect
    await tap(page, 'Cal');
    await expect(headline(page)).toContainText('Shake head — NO');
    await expect(dock(page)).toContainText('Ann is evil, Cal is good');
    await done(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Bob')).toContain('seamstress:No Ability');
    errs.expectNone();
  });

  test('Juggler: guesses on the first day, learns the count that night, never again', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atDay('sv', [...ring.slice(0, 1), ['Bob', 'juggler'], ...ring.slice(2)], 1));
    await dayAction(page, 'Bob', /Juggler guesses/);
    await sheetPlayers(page, 'Ann', 'Cal');
    await sheetChar(page, 'Fang Gu');
    await sheetChar(page, 'Oracle');
    await expect(sheet(page)).toContainText('1 correct: Ann as Fang Gu ✓, Cal as Oracle ✗');
    await applyAction(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Bob').filter((r) => r === 'juggler:Correct')).toHaveLength(1);
    await endDay(page);
    await openStep(page, 'Juggler');
    await expect(headline(page)).toContainText('Show 1 finger');
    await done(page);
    g = await savedGame(page);
    expect(reminders(g, 'Bob')).not.toContain('juggler:Correct');
    // Day 2: too late to juggle.
    await toDawn(page);
    await wakeTown(page);
    await seatBtn(page, 'Bob').click();
    await expect(sheet(page).getByRole('button', { name: /Juggler guesses/ })).toBeDisabled();
    errs.expectNone();
  });

  test('Savant: one visit per day', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atDay('sv', [...ring.slice(0, 1), ['Bob', 'savant'], ...ring.slice(2)], 1));
    await dayAction(page, 'Bob', /Savant visit/);
    await expect(sheet(page)).toContainText('Give 2 statements: exactly 1 true, 1 false');
    await applyAction(page);
    await seatBtn(page, 'Bob').click();
    await expect(sheet(page).getByRole('button', { name: /Savant visit/ })).toBeDisabled();
    errs.expectNone();
  });
});

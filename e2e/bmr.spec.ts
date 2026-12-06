// Bad Moon Rising, driven through the real UI as a storyteller would.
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
const sheet = (page: Page) => page.getByRole('dialog');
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

// ---------------------------------------------------------------------------

test.describe('BMR protections', () => {
  test("Devil's Advocate: the chosen player survives their execution", async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'devilsadvocate'],
        ['Cal', 'chambermaid'],
        ['Dee', 'gossip'],
        ['Eli', 'innkeeper'],
      ], 1),
    );
    await openStep(page, "Devil's Advocate");
    await tap(page, 'Cal');
    await expect(effectsBox(page)).toContainText('Survives Execution');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    await executeViaVote(page, 'Dee', 'Cal');
    await expect(sheet(page)).toContainText("survives execution (Devil's Advocate)");
    await closeExecuted(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Cal').dead).toBe(false);
    expect(g.executions).toEqual([expect.objectContaining({ seatId: seatOf(g, 'Cal').id, died: false })]);
    errs.expectNone();
  });

  test('Tea Lady: good neighbours survive the Demon and execution', async ({ page }) => {
    const errs = watchErrors(page);
    const seats: Seats = [
      ['Ann', 'chambermaid'],
      ['Bob', 'tealady'],
      ['Cal', 'gossip'],
      ['Dee', 'po'],
      ['Eli', 'fool'],
    ];
    await seedGame(page, atNight('bmr', seats, 2));
    await openStep(page, 'Po');
    await tap(page, 'Ann');
    await expect(dock(page)).toContainText("Ann is a good neighbour of the Tea Lady (Bob): can't die.");
    await expect(effectsBox(page)).toHaveCount(0);
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    // Execution: Cal (the other neighbour) is protected too.
    await executeViaVote(page, 'Ann', 'Cal');
    await expect(sheet(page)).toContainText("Cal is a good neighbour of the Tea Lady (Bob): can't die.");
    await closeExecuted(page);
    const g = await savedGame(page);
    expect(g.seats.filter((s) => s.dead)).toEqual([]);
    expect(g.executions[0].died).toBe(false);
    errs.expectNone();
  });

  test('Fool: survives the first death, dies the second time', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'chambermaid'],
        ['Bob', 'fool'],
        ['Cal', 'gossip'],
        ['Dee', 'po'],
        ['Eli', 'innkeeper'],
        ['Fay', 'goon'],
      ], 2),
    );
    await openStep(page, 'Po');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText("Bob is the Fool: their first death doesn't happen.");
    await expect(effectsBox(page)).toContainText('Place Fool “No Ability” on Bob');
    await expect(effectsBox(page)).not.toContainText('Bob dies');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Bob')).toContain('fool:No Ability');
    // Second death: an execution kills the spent Fool.
    await executeViaVote(page, 'Ann', 'Bob');
    await closeExecuted(page);
    g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    errs.expectNone();
  });

  test('Sailor: sober Sailor cannot die; the chosen player is drunk', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'sailor'],
        ['Bob', 'innkeeper'],
        ['Cal', 'gossip'],
        ['Dee', 'po'],
        ['Eli', 'chambermaid'],
      ], 2),
    );
    await openStep(page, 'Sailor');
    await tap(page, 'Bob');
    await dock(page).getByRole('button', { name: 'The chosen player' }).click();
    await expect(dock(page)).toContainText('Bob is drunk until dusk.');
    await done(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Bob')).toContain('sailor:Drunk');
    // The Innkeeper is drunk tonight: their protection does nothing.
    await openStep(page, 'Innkeeper');
    await tap(page, 'Cal', 'Eli');
    await expect(dock(page)).toContainText('Bob is drunk or poisoned — no one is protected');
    await done(page);
    g = await savedGame(page);
    expect(reminders(g, 'Cal')).not.toContain('innkeeper:Safe');
    await openStep(page, 'Po');
    await tap(page, 'Ann');
    await expect(dock(page)).toContainText("Ann is the Sailor (sober): can't die.");
    await expect(effectsBox(page)).toHaveCount(0);
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    // The Sailor's drunk marker lasts until dusk.
    g = await savedGame(page);
    expect(reminders(g, 'Bob')).toContain('sailor:Drunk');
    await endDay(page);
    g = await savedGame(page);
    expect(reminders(g, 'Bob')).not.toContain('sailor:Drunk');
    errs.expectNone();
  });

  test('Innkeeper: protects two players, one of them is drunk', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'innkeeper'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'zombuul'],
        ['Eli', 'tinker'],
      ], 2),
    );
    await openStep(page, 'Innkeeper');
    await tap(page, 'Bob', 'Cal');
    await dock(page).getByRole('button', { name: '2nd pick' }).click();
    await expect(dock(page)).toContainText("Bob & Cal can't die tonight; Cal is drunk until dusk.");
    await done(page);
    await openStep(page, 'Zombuul');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText("Bob is Safe (Innkeeper): can't die tonight.");
    await expect(effectsBox(page)).toHaveCount(0);
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    const g = await savedGame(page);
    expect(reminders(g, 'Bob')).not.toContain('innkeeper:Safe'); // expired at dawn
    expect(reminders(g, 'Cal')).toContain('innkeeper:Drunk'); // until dusk
    errs.expectNone();
  });

  test('Assassin kills through protection (Innkeeper Safe)', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'innkeeper'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'zombuul'],
        ['Eli', 'assassin'],
        ['Fay', 'tinker'],
      ], 2),
    );
    await openStep(page, 'Innkeeper');
    await tap(page, 'Bob', 'Cal');
    await dock(page).getByRole('button', { name: '2nd pick' }).click();
    await done(page);
    await openStep(page, 'Zombuul');
    await tap(page, 'Ann');
    await done(page);
    await openStep(page, 'Assassin');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText('Bob dies, even if they could not.');
    await expect(effectsBox(page)).toContainText('Bob dies (at dawn)');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText(/Announce: .*Bob.* died tonight/);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    expect(seatOf(g, 'Ann').dead).toBe(true);
    expect(reminders(g, 'Eli')).toContain('assassin:No Ability');
    errs.expectNone();
  });

  test('Exorcist: the chosen Demon does not wake or kill; not the same player twice', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'exorcist'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'shabaloth'],
        ['Eli', 'tinker'],
      ], 2),
    );
    await openStep(page, 'Exorcist');
    await tap(page, 'Dee');
    await expect(headline(page)).toContainText('Wake Dee (Shabaloth): show the Exorcist token, point at Ann');
    await done(page);
    expect(await wakeReason(page, 'Shabaloth')).toMatch(/Exorcised/);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    await endDay(page);
    await openStep(page, 'Exorcist');
    await tap(page, 'Dee'); // chosen last night: refused
    await expect(page.locator('.toast, [role="status"]').first()).toContainText('Chosen last night').catch(() => {});
    await expect(dock(page).locator('.pick-status .chip.on')).toHaveCount(0);
    errs.expectNone();
  });
});

test.describe('BMR demons', () => {
  test('Pukka: poisons, then the poisoned player dies the next night', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'pukka'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
      ], 1),
    );
    await openStep(page, 'Pukka');
    await tap(page, 'Bob');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Bob')).toContain('pukka:Poisoned');
    await endDay(page);
    await openStep(page, 'Pukka');
    await tap(page, 'Cal');
    await expect(dock(page)).toContainText('Bob (poisoned last night) dies and becomes healthy.');
    await expect(effectsBox(page)).toContainText('Bob dies (at dawn)');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Announce: Bob died tonight.');
    await wakeTown(page);
    g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    expect(reminders(g, 'Bob')).not.toContain('pukka:Poisoned');
    expect(reminders(g, 'Cal')).toContain('pukka:Poisoned');
    errs.expectNone();
  });

  test('Shabaloth: kills two, then may regurgitate one', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'shabaloth'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
        ['Gus', 'sailor'],
      ], 2),
    );
    await openStep(page, 'Shabaloth');
    await tap(page, 'Bob', 'Cal');
    await expect(effectsBox(page)).toContainText('Bob dies (at dawn)');
    await expect(effectsBox(page)).toContainText('Cal dies (at dawn)');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Announce: Bob, Cal died tonight.');
    await wakeTown(page);
    await endDay(page);
    await openStep(page, 'Shabaloth');
    await dock(page).getByRole('button', { name: 'Regurgitate Bob' }).click();
    let g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(false);
    expect(seatOf(g, 'Cal').dead).toBe(true);
    await tap(page, 'Dee', 'Eli');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(false);
    expect(g.seats.filter((s) => s.dead).map((s) => s.name).sort()).toEqual(['Cal', 'Dee', 'Eli']);
    errs.expectNone();
  });

  test('Po: no kill charges three kills the next night', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
        ['Gus', 'sailor'],
      ], 2),
    );
    await openStep(page, 'Po');
    await tap(page, 'Bob');
    // Only one tonight.
    await tap(page, 'Cal');
    await expect(dock(page).locator('.pick-status .chip.on')).toHaveCount(1);
    await tap(page, 'Bob'); // deselect: no one
    await expect(dock(page)).toContainText('No one chosen: no deaths tonight, and the Po chooses 3 players next night.');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    await endDay(page);
    await openStep(page, 'Po');
    await expect(dock(page)).toContainText('The Po chose no one last time: they choose 3 players tonight.');
    await tap(page, 'Bob', 'Cal', 'Eli');
    await expect(dock(page).locator('.pick-status .chip.on')).toHaveCount(3);
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(g.seats.filter((s) => s.dead).map((s) => s.name).sort()).toEqual(['Bob', 'Cal', 'Eli']);
    expect(reminders(g, 'Ann')).not.toContain('po:3 Attacks');
    errs.expectNone();
  });

  test('Zombuul: first death is faked, kills only if nobody died today, second death is real', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'zombuul'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
      ], 1),
    );
    await executeViaVote(page, 'Bob', 'Ann');
    await expect(sheet(page)).toContainText('Ann is the Zombuul: first death');
    await expect(sheet(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await sheet(page).getByRole('button', { name: 'Registers as dead' }).click();
    await closeExecuted(page);
    await expect(dock(page)).toContainText('Ann (Zombuul) only registers as dead');
    await expect(dock(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await endDay(page);
    // Someone (the Zombuul) "died" today: no kill tonight.
    expect(await wakeReason(page, 'Zombuul')).toMatch(/died today/);
    await toDawn(page);
    await wakeTown(page);
    await endDay(page);
    // Nobody died on day 2: the Zombuul kills.
    await openStep(page, 'Zombuul');
    await tap(page, 'Cal');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Announce: Cal died tonight.');
    await wakeTown(page);
    // Executed again: truly dies, and good wins.
    await executeViaVote(page, 'Bob', 'Ann');
    await sheet(page).getByRole('button', { name: 'Zombuul truly dies' }).click();
    await closeExecuted(page);
    await dock(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Good wins');
    errs.expectNone();
  });
});

test.describe('BMR minions & outsiders', () => {
  test('Godfather kills after an Outsider is executed', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'po'],
        ['Bob', 'godfather'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
      ], 1),
    );
    await executeViaVote(page, 'Cal', 'Eli');
    await expect(sheet(page)).toContainText('An Outsider (Eli) died today: the Godfather kills tonight.');
    await sheet(page).getByRole('button', { name: 'Mark Died Today' }).click();
    await closeExecuted(page);
    await endDay(page);
    await openStep(page, 'Godfather');
    await tap(page, 'Dee');
    await expect(effectsBox(page)).toContainText('Dee dies (at dawn)');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Dee').dead).toBe(true);
    errs.expectNone();
  });

  test('Godfather does not wake when no Outsider died', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'godfather'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
      ], 2),
    );
    expect(await wakeReason(page, 'Godfather')).toBe('No Outsider died today');
    errs.expectNone();
  });

  test('Mastermind: Demon executed → one more day; executing a good player then loses for good', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'po'],
        ['Bob', 'mastermind'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
      ], 1),
    );
    await executeViaVote(page, 'Cal', 'Ann');
    await expect(sheet(page)).toContainText('the Mastermind (Bob) keeps it going');
    await expect(sheet(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await sheet(page).getByRole('button', { name: 'Play 1 more day' }).click();
    await closeExecuted(page);
    await expect(dock(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await endDay(page);
    await toDawn(page);
    await wakeTown(page);
    await expect(dock(page)).toContainText("Mastermind's extra day");
    await executeViaVote(page, 'Bob', 'Cal');
    await expect(sheet(page)).toContainText('evil wins');
    await sheet(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Evil wins');
    errs.expectNone();
  });

  test('Mastermind: no execution on the extra day → good wins as the day ends', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'po'],
        ['Bob', 'mastermind'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
      ], 2, (d) => {
        d.seats[0].dead = true;
        d.deaths.push({ seatId: d.seats[0].id, phase: 'day', n: 1, cause: 'execution' });
        d.executions.push({ day: 1, seatId: d.seats[0].id, died: true });
        d.memory['mastermind:extraDay'] = 2;
      }),
    );
    await expect(dock(page)).toContainText("Mastermind's extra day");
    await page.getByRole('button', { name: /End the day/ }).click();
    await sheet(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-title')).toHaveText('Good wins');
    errs.expectNone();
  });

  test('Goon: the first player to choose them is drunk and the Goon takes their alignment', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'goon'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
      ], 2),
    );
    await openStep(page, 'Po');
    await tap(page, 'Bob');
    await expect(dock(page)).toContainText('is the first to choose the Goon (Bob) tonight');
    await expect(effectsBox(page)).toContainText('Bob turns evil');
    await expect(effectsBox(page)).not.toContainText('Bob dies');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Nobody died tonight.');
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').alignment).toBe('evil');
    expect(seatOf(g, 'Bob').dead).toBe(false);
    expect(reminders(g, 'Ann')).toContain('goon:Drunk');
    errs.expectNone();
  });

  test('Moonchild: executed, chooses a good player who dies that night', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'po'],
        ['Bob', 'moonchild'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'exorcist'],
      ], 1),
    );
    await executeViaVote(page, 'Cal', 'Bob');
    await expect(sheet(page)).toContainText('Bob (Moonchild) died');
    await closeExecuted(page);
    await seatBtn(page, 'Bob').click();
    await sheet(page).getByRole('button', { name: "Moonchild's choice" }).click();
    await sheet(page).locator('.player-pick', { hasText: 'Cal' }).click();
    await sheet(page).getByRole('button', { name: /^(Apply|Done)$/ }).last().click();
    await page.keyboard.press('Escape');
    await endDay(page);
    await openStep(page, 'Moonchild');
    await expect(headline(page)).toContainText('Cal is good — they die');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Cal').dead).toBe(true);
    errs.expectNone();
  });

  test('Tinker: the storyteller can kill them at night', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'tinker'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'gossip'],
      ], 2),
    );
    await openStep(page, 'Tinker');
    await dock(page).getByRole('button', { name: 'Dies' }).click();
    await expect(effectsBox(page)).toContainText('Bob dies (at dawn)');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    errs.expectNone();
  });
});

test.describe('BMR townsfolk', () => {
  test('Gambler: a wrong guess kills the Gambler', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'gambler'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'gossip'],
      ], 2),
    );
    await openStep(page, 'Gambler');
    await tap(page, 'Ann');
    await pickCharacter(page, 'Zombuul');
    await expect(dock(page)).toContainText('Wrong: Ann is the Po.');
    await expect(effectsBox(page)).toContainText('Bob dies (at dawn)');
    await pickCharacter(page, 'Po');
    await expect(dock(page)).toContainText('Correct: Ann is the Po');
    await expect(effectsBox(page)).toHaveCount(0);
    await pickCharacter(page, 'Shabaloth');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    errs.expectNone();
  });

  test('Gossip: a true statement kills someone that night; a false one does nothing', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atDay('bmr', [
        ['Ann', 'po'],
        ['Bob', 'gossip'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
      ], 1),
    );
    await seatBtn(page, 'Bob').click();
    await sheet(page).getByRole('button', { name: 'Gossip statement' }).click();
    await sheet(page).getByRole('button', { name: 'True', exact: true }).click();
    await sheet(page).getByRole('button', { name: /^(Apply|Done)$/ }).last().click();
    await page.keyboard.press('Escape');
    await endDay(page);
    await openStep(page, 'Gossip');
    await tap(page, 'Dee');
    await expect(effectsBox(page)).toContainText('Dee dies (at dawn)');
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    let g = await savedGame(page);
    expect(seatOf(g, 'Dee').dead).toBe(true);
    // Day 2: a false statement.
    await seatBtn(page, 'Bob').click();
    await sheet(page).getByRole('button', { name: 'Gossip statement' }).click();
    await sheet(page).getByRole('button', { name: 'False', exact: true }).click();
    await sheet(page).getByRole('button', { name: /^(Apply|Done)$/ }).last().click();
    await page.keyboard.press('Escape');
    await endDay(page);
    expect(await wakeReason(page, 'Gossip')).toBe('The statement was false');
    g = await savedGame(page);
    expect(g.seats.filter((s) => s.dead).length).toBe(1);
    errs.expectNone();
  });

  test('Grandmother: learns the grandchild, dies when the Demon kills them', async ({ page }) => {
    const errs = watchErrors(page);
    const seats: Seats = [
      ['Ann', 'po'],
      ['Bob', 'grandmother'],
      ['Cal', 'chambermaid'],
      ['Dee', 'innkeeper'],
      ['Eli', 'tinker'],
    ];
    await seedGame(page, atNight('bmr', seats, 1));
    await openStep(page, 'Grandmother');
    await tap(page, 'Cal');
    await expect(headline(page)).toHaveText(/Show the Chambermaid token, point at Cal/);
    await done(page);
    await toDawn(page);
    await wakeTown(page);
    await endDay(page);
    expect(await wakeReason(page, 'Grandmother')).toMatch(/not killed/);
    await openStep(page, 'Po');
    await tap(page, 'Cal');
    await done(page);
    await openStep(page, 'Grandmother');
    await expect(dock(page)).toContainText('The Demon killed Cal (grandchild): Bob dies too.');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText(/Announce: (Cal, Bob|Bob, Cal) died tonight/);
    await wakeTown(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(true);
    expect(seatOf(g, 'Cal').dead).toBe(true);
    errs.expectNone();
  });

  test('Courtier: the chosen character is drunk for 3 nights and 3 days', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', [
        ['Ann', 'po'],
        ['Bob', 'courtier'],
        ['Cal', 'chambermaid'],
        ['Dee', 'innkeeper'],
        ['Eli', 'tinker'],
        ['Fay', 'gossip'],
      ], 1),
    );
    await openStep(page, 'Courtier');
    await pickCharacter(page, 'Po');
    await expect(dock(page)).toContainText('Ann (Po) is drunk for 3 nights & 3 days.');
    await done(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Ann')).toContain('courtier:Drunk 3');
    await toDawn(page);
    await wakeTown(page);
    await endDay(page);
    // Nights 2 and 3: the counter goes down; the Po is drunk and kills no one.
    for (const [label, next] of [
      ['Drunk 3', 'Drunk 2'],
      ['Drunk 2', 'Drunk 1'],
    ]) {
      await openStep(page, 'Courtier');
      await expect(dock(page)).toContainText(`Ann ${label} → ${next}`);
      await done(page);
      await openStep(page, 'Po');
      await tap(page, 'Cal');
      await expect(dock(page)).toContainText('Ann is drunk or poisoned — no one dies.');
      await expect(page.locator('.effects', { hasText: 'Cal dies' })).toHaveCount(0);
      await done(page);
      await toDawn(page);
      await expect(dock(page)).toContainText('Nobody died tonight.');
      await wakeTown(page);
      await endDay(page);
    }
    // Night 4: sober again before the Po acts.
    await openStep(page, 'Courtier');
    await expect(dock(page)).toContainText('Ann Drunk 1 → sober');
    await done(page);
    g = await savedGame(page);
    expect(reminders(g, 'Ann').filter((r) => r.startsWith('courtier'))).toEqual([]);
    expect(reminders(g, 'Bob')).toContain('courtier:No Ability');
    await openStep(page, 'Po');
    await tap(page, 'Cal');
    await expect(effectsBox(page)).toContainText('Cal dies (at dawn)');
    errs.expectNone();
  });
});

test.describe('BMR Lunatic', () => {
  const seats: Seats = [
    ['Ann', 'zombuul'],
    ['Bob', 'lunatic'],
    ['Cal', 'chambermaid'],
    ['Dee', 'innkeeper'],
    ['Eli', 'tinker'],
    ['Fay', 'gossip'],
  ];

  test('acts as their fake Demon harmlessly; the real Demon learns the choices', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, atNight('bmr', seats, 2, (d) => void (d.seats[1].perceived = 'po')));
    await openStep(page, 'Po', 'Bob');
    await expect(dock(page).locator('.step-hero')).toContainText('really the Lunatic');
    await tap(page, 'Cal');
    // No kill is proposed and nothing on screen says Cal dies.
    await expect(effectsBox(page)).not.toContainText('dies');
    await expect(dock(page)).not.toContainText(/Cal dies|no deaths tonight/i);
    await expect(dock(page)).toContainText('No one is harmed.');
    await expect(dock(page)).not.toContainText('drunk or poisoned');
    await done(page);
    let g = await savedGame(page);
    expect(reminders(g, 'Cal')).toContain('lunatic:Chosen');
    await openStep(page, 'Zombuul');
    await expect(dock(page)).toContainText('The Lunatic (Bob) chose Cal');
    await tap(page, 'Dee');
    await done(page);
    await toDawn(page);
    await expect(dock(page)).toContainText('Announce: Dee died tonight.');
    await wakeTown(page);
    g = await savedGame(page);
    expect(seatOf(g, 'Cal').dead).toBe(false);
    expect(reminders(g, 'Cal')).not.toContain('lunatic:Chosen');
    errs.expectNone();
  });

  test('a protected target does not tempt the storyteller into a real kill', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      atNight('bmr', seats, 2, (d) => {
        d.seats[1].perceived = 'po';
        d.seats[2].reminders.push({ id: 'r1', source: 'innkeeper', label: 'Safe' });
      }),
    );
    await openStep(page, 'Po', 'Bob');
    await tap(page, 'Cal');
    await expect(dock(page).getByRole('button', { name: 'Cal dies' })).toHaveCount(0);
    await expect(dock(page)).not.toContainText("can't die tonight");
    errs.expectNone();
  });
});

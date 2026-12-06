// Trouble Brewing, driven through the real UI as a storyteller would.
import { test, expect, type Page } from '@playwright/test';
import { beginFirstNight, buildGame, savedGame, seedGame, watchErrors } from './helpers';
import type { Game } from '../src/engine/types';
import { execute, startDay, startNight } from '../src/engine/game';

// ---------------------------------------------------------------------------
// Local helpers

/** The seat button in the circle (aria-label starts with the player's name). */
const seatBtn = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const dock = (page: Page) => page.locator('.dock');
const stepTitle = (page: Page) => page.locator('.step-hero h3').first();
const headline = (page: Page) => page.locator('.info-headline');
const doneBtn = (page: Page) => page.locator('.dock-foot .btn.primary').last();
const sheet = (page: Page) => page.getByRole('dialog');

async function expectStep(page: Page, title: string | RegExp) {
  await expect(stepTitle(page)).toHaveText(title);
}

/** Finish the current night step (after asserting which one it is). */
async function done(page: Page, title?: string | RegExp) {
  if (title) await expectStep(page, title);
  await expect(doneBtn(page)).toBeEnabled();
  await doneBtn(page).click();
}

/** Click "Everyone is asleep" at dusk. */
async function dusk(page: Page) {
  await expectStep(page, 'Dusk');
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
}

/** Click through every remaining step to dawn (skipping), then wake the town. */
async function toDawn(page: Page) {
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Dawn' }).click();
  await expectStep(page, 'Dawn');
}

async function wakeTown(page: Page) {
  await page.getByRole('button', { name: /Wake the town/ }).click();
  await expect(dock(page).getByRole('heading', { name: /^Day \d/ })).toBeVisible();
}

/** Nominate with two taps in the circle. */
async function nominate(page: Page, nominator: string, nominee: string) {
  await page.getByRole('button', { name: /New nomination/ }).click();
  await seatBtn(page, nominator).click();
  await seatBtn(page, nominee).click();
  await expect(page.getByRole('button', { name: new RegExp(`Count the votes on ${nominee}`) })).toBeVisible();
}

/** Run the clockwise sweep: `up` lists who raises a hand. */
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

async function endDay(page: Page) {
  await page.getByRole('button', { name: /End the day/ }).click();
  await page.getByRole('button', { name: /Night falls/ }).click();
  await expectStep(page, 'Dusk');
}

/** Close every open sheet with its X button. */
async function closeSheets(page: Page) {
  for (let i = 0; i < 5 && (await sheet(page).count()); i++) await sheet(page).last().getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
}

const seatOf = (g: Game, name: string) => g.seats.find((s) => s.name === name)!;

// ---------------------------------------------------------------------------
// 1. Setup

test.describe('TB setup', () => {
  test('named players, random bag, names are remembered next time', async ({ page }) => {
    const errs = watchErrors(page);
    await page.goto('./');
    await page.getByRole('button', { name: /New game/ }).first().click();
    await page.getByText('Trouble Brewing').first().click();
    const names = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus'];
    const input = page.getByPlaceholder(/Player \d+ name/);
    for (const n of names) {
      await input.fill(n);
      await input.press('Enter');
    }
    await expect(page.getByText('7 players')).toBeVisible();
    await page.getByRole('button', { name: /Next: choose characters for 7/ }).click();
    await page.getByRole('button', { name: 'Random bag' }).click();
    await expect(page.locator('.dist-cell.ok')).toHaveCount(4);
    await page.getByRole('button', { name: /Create the grimoire/ }).click();
    await expect(page.locator('.grim-seat')).toHaveCount(7);
    for (const n of names) await expect(seatBtn(page, n)).toBeVisible();
    await expect(page.getByText('Every seat has a character')).toBeVisible();
    // Bluffs were suggested automatically: three good characters not in play.
    const g = await savedGame(page);
    expect(g.bluffs.filter(Boolean)).toHaveLength(3);
    const inPlay = new Set(g.seats.flatMap((s) => [s.character, s.perceived]));
    for (const b of g.bluffs) expect(inPlay.has(b)).toBe(false);
    await expect(page.locator('.center-bluffs .center-token')).toHaveCount(3);

    // Next game: the names come back (prefilled from the last game, and as chips once cleared).
    await page.getByRole('button', { name: 'Home' }).click();
    await page.getByRole('button', { name: /New game/ }).first().click();
    await page.getByText('Trouble Brewing').first().click();
    await expect(page.getByText('7 players')).toBeVisible();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await sheet(page).getByRole('button', { name: 'Clear' }).click();
    for (const n of names) await expect(page.getByRole('button', { name: `+ ${n}` })).toBeVisible();
    await page.getByRole('button', { name: '+ Cat' }).click();
    await expect(page.locator('.name-row input').first()).toHaveValue('Cat');
    errs.expectNone();
  });
});

test.describe('TB setup: Drunk and Fortune Teller', () => {
  test('Drunk must believe something before hand-out; hand-out never shows the Drunk; red herring is good', async ({ page }) => {
    const errs = watchErrors(page);
    await page.goto('./');
    await page.getByRole('button', { name: /New game/ }).first().click();
    await page.getByText('Trouble Brewing').first().click();
    const names = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal'];
    const input = page.getByPlaceholder(/Player \d+ name/);
    for (const n of names) {
      await input.fill(n);
      await input.press('Enter');
    }
    await page.getByRole('button', { name: /Next: choose characters for 8/ }).click();
    for (const c of ['Imp', 'Poisoner', 'Drunk', 'Washerwoman', 'Empath', 'Fortune Teller', 'Monk', 'Chef'])
      await page.locator('.char-pick', { hasText: c }).first().click();
    await expect(page.locator('.dist-cell.ok')).toHaveCount(4);
    await page.getByRole('button', { name: /Create the grimoire/ }).click();
    await expect(page.locator('.grim-seat')).toHaveCount(8);

    let g = await savedGame(page);
    const drunk = g.seats.find((s) => s.character === 'drunk')!;
    expect(drunk.perceived).toBeFalsy();

    // Hand-out is blocked until the Drunk's perceived Townsfolk is chosen.
    const handOut = page.locator('.step-btn', { hasText: 'Hand out characters' });
    await expect(handOut).toBeDisabled();
    await expect(handOut).toContainText('First choose who the Drunk thinks they are');
    // Showing the Drunk their token from the seat sheet is blocked too.
    await seatBtn(page, drunk.name).click();
    await sheet(page).getByRole('button', { name: 'Show token' }).click();
    await expect(page.getByText('Choose who the Drunk thinks they are first')).toBeVisible();
    await expect(page.locator('.showcard')).toHaveCount(0);
    // It jumps straight to choosing what the Drunk thinks they are.
    await expect(page.getByRole('heading', { name: `${drunk.name} thinks they are…` })).toBeVisible();
    await closeSheets(page);

    // Setup task: the Drunk's character (a suggestion is preselected, only Townsfolk not in play).
    await page.locator('.step-btn', { hasText: 'Choose the Townsfolk the Drunk thinks they are' }).click();
    const runner = sheet(page);
    for (const inPlay of ['Washerwoman', 'Empath', 'Fortune Teller', 'Monk', 'Chef']) await expect(runner.locator('.char-pick', { hasText: inPlay })).toHaveCount(0);
    // A suggestion is preselected; tapping it again would deselect it.
    await expect(runner.getByRole('button', { name: 'Set up' })).toBeEnabled();
    await runner.locator('.char-pick', { hasText: 'Investigator' }).click();
    if (await runner.getByRole('button', { name: 'Set up' }).isDisabled()) await runner.locator('.char-pick', { hasText: 'Investigator' }).click();
    await runner.getByRole('button', { name: 'Set up' }).click();
    await expect(runner).toHaveCount(0);
    g = await savedGame(page);
    expect(seatOf(g, drunk.name).perceived).toBe('investigator');
    expect(g.bluffs).not.toContain('investigator');
    await expect(page.locator('.step-btn', { hasText: 'Choose the Townsfolk the Drunk thinks they are' }).locator('.check-step.done')).toBeVisible();

    // Red herring: evil players can't be chosen.
    await page.locator('.step-btn', { hasText: 'Red Herring' }).click();
    const evil = g.seats.filter((s) => s.alignment === 'evil').map((s) => s.name);
    for (const e of evil) await expect(sheet(page).locator('.player-pick', { hasText: e })).toBeDisabled();
    const good = g.seats.find((s) => s.alignment === 'good' && s.character !== 'fortuneteller')!;
    // A suggestion is preselected (a good player); choose ours unless it already is.
    const ours = sheet(page).locator('.player-pick', { hasText: good.name });
    // Let the preselected suggestion settle first, or the toggle below races it.
    await expect(sheet(page).locator('.player-pick.on')).toHaveCount(1);
    if (!/\bon\b/.test((await ours.getAttribute('class')) ?? '')) await ours.click();
    await expect(ours).toHaveClass(/\bon\b/);
    await sheet(page).getByRole('button', { name: 'Set up' }).click();
    await expect(page.getByRole('button', { name: `Red Herring reminder on ${good.name}` })).toBeVisible();

    // Hand-out: the Drunk sees the Investigator, never the Drunk.
    await expect(handOut).toBeEnabled();
    await handOut.click();
    await page.locator('.handout-player', { hasText: drunk.name }).click();
    await page.getByText('Tap to see your character').click();
    await expect(page.locator('.handout-reveal')).toContainText('Investigator');
    await expect(page.locator('.handout-reveal')).not.toContainText('Drunk');
    await page.getByRole('button', { name: /Hide & pass the phone back/ }).click();
    const imp = g.seats.find((s) => s.character === 'imp')!;
    await page.locator('.handout-player', { hasText: imp.name }).click();
    await page.getByText('Tap to see your character').click();
    await expect(page.locator('.handout-reveal')).toContainText('Imp');
    await page.getByRole('button', { name: /Hide & pass the phone back/ }).click();
    // The storyteller must hold to get back to the grimoire.
    const hold = page.getByRole('button', { name: /hold to return to the grimoire/ });
    await hold.dispatchEvent('pointerdown');
    await page.waitForTimeout(1100);
    await expect(page.locator('.handout')).toHaveCount(0);
    await expect(handOut).toContainText('2/8 players have looked');

    // Everything is ready: the night starts without a warning.
    await page.getByText('Begin the first night').click();
    await expect(page.getByText('Start anyway?')).toHaveCount(0);
    await expectStep(page, 'Dusk');
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// 2. First night

/** A 10-player TB town in seat order; see each test for the twists. */
const TOWN: [string, string][] = [
  ['Ann', 'imp'],
  ['Bob', 'poisoner'],
  ['Cat', 'washerwoman'],
  ['Dan', 'librarian'],
  ['Eve', 'investigator'],
  ['Fay', 'chef'],
  ['Gus', 'empath'],
  ['Hal', 'fortuneteller'],
  ['Ivy', 'butler'],
  ['Jon', 'saint'],
];

function firstNightGame() {
  return buildGame('tb', TOWN, (d) => {
    d.bluffs = ['monk', 'soldier', 'mayor'];
    d.seats[2].reminders.push({ id: 'rh', source: 'fortuneteller', label: 'Red Herring' });
  });
}

test.describe('TB first night', () => {
  test('wakes in order with true info; poisoned Empath gets a caveat', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, firstNightGame());
    await beginFirstNight(page);
    await dusk(page);

    // Minion info: the Demon is Ann.
    await expectStep(page, 'Minion info');
    await expect(page.locator('.evil-list')).toContainText('Demon Ann (Imp)');
    await expect(page.locator('.evil-list')).toContainText('Minions Bob (Poisoner)');
    await page.getByRole('button', { name: /This is the Demon/ }).click();
    await expect(page.locator('.showcard')).toContainText('This is the Demon');
    await expect(page.locator('.showcard')).toContainText('Ann');
    await page.locator('.showcard').click();
    await done(page, 'Minion info');

    // Demon info: minions and the three bluffs.
    await expectStep(page, 'Demon info');
    await page.getByRole('button', { name: /^Bluffs$/ }).click();
    await expect(page.locator('.showcard')).toContainText('These characters are not in play');
    for (const b of ['Monk', 'Soldier', 'Mayor']) await expect(page.locator('.showcard')).toContainText(b);
    await page.locator('.showcard').click();
    await done(page, 'Demon info');

    // Poisoner: picks the Empath in the circle.
    await expectStep(page, 'Poisoner');
    await expect(doneBtn(page)).toBeDisabled();
    await seatBtn(page, 'Gus').click();
    await expect(page.locator('.pick-status .chip.on')).toHaveText('Gus');
    await expect(page.locator('.effects')).toContainText('Poisoned');
    await done(page, 'Poisoner');
    await expect(page.getByRole('button', { name: 'Poisoned reminder on Gus' })).toBeVisible();

    // Washerwoman: one of two players is a Townsfolk (true).
    await expectStep(page, 'Washerwoman');
    let h = (await headline(page).textContent()) ?? '';
    let m = h.match(/Show the (.+) token, point at (\w+) & (\w+)/)!;
    expect(m, h).toBeTruthy();
    let g = await savedGame(page);
    expect([m[2], m[3]].map((n) => seatOf(g, n).character)).toContain(m[1].toLowerCase().replace(/ /g, ''));
    await done(page);

    // Librarian: the Butler or the Saint.
    await expectStep(page, 'Librarian');
    await expect(headline(page)).toHaveText(/Show the (Butler token, point at .*Ivy|Saint token, point at .*Jon)/);
    await done(page);

    // Investigator: the Poisoner is Bob.
    await expectStep(page, 'Investigator');
    await expect(headline(page)).toHaveText(/Show the Poisoner token, point at .*Bob/);
    await page.locator('.edit-card').first().getByRole('button', { name: 'Show' }).click();
    await expect(page.locator('.showcard')).toContainText('Bob');
    await page.locator('.showcard').click();
    await done(page);

    // Chef: Ann–Bob are the only evil neighbours.
    await expectStep(page, 'Chef');
    await expect(headline(page)).toHaveText('Show 1 finger');
    await expect(page.locator('.info-box')).toContainText('Ann–Bob');
    await done(page);

    // Empath: neighbours Fay and Hal are good → 0, but Gus is poisoned.
    await expectStep(page, 'Empath');
    await expect(headline(page)).toHaveText('Show 0 fingers');
    await expect(dock(page).getByText(/Drunk or poisoned — you may give false information/)).toBeVisible();
    await done(page);

    // Fortune Teller: the Imp → YES; then the Red Herring → YES; two good → NO.
    await expectStep(page, 'Fortune Teller');
    await seatBtn(page, 'Jon').click();
    await seatBtn(page, 'Dan').click();
    await expect(headline(page)).toHaveText('Shake head — NO');
    await seatBtn(page, 'Dan').click();
    await seatBtn(page, 'Cat').click();
    await expect(headline(page)).toHaveText('Nod — YES');
    await expect(page.locator('.info-box')).toContainText('Cat is the Red Herring');
    await seatBtn(page, 'Cat').click();
    await seatBtn(page, 'Ann').click();
    await expect(headline(page)).toHaveText('Nod — YES');
    await expect(page.locator('.info-box')).toContainText('Ann is the Demon');
    await done(page);

    // Butler: can't pick themself; chooses a master.
    await expectStep(page, 'Butler');
    await seatBtn(page, 'Ivy').click();
    await expect(page.locator('.pick-status .chip.on')).toHaveCount(0);
    await seatBtn(page, 'Fay').click();
    await done(page);
    await expect(page.getByRole('button', { name: 'Master reminder on Fay' })).toBeVisible();

    await expectStep(page, 'Dawn');
    await expect(dock(page).getByText('Nobody died tonight.')).toBeVisible();
    await wakeTown(page);
    g = await savedGame(page);
    expect(g.phase).toMatchObject({ kind: 'day', n: 1 });
    // The Poisoned reminder lasts through the day.
    expect(seatOf(g, 'Gus').reminders.map((r) => r.label)).toContain('Poisoned');
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// 3. The day

/** A game already at day 1 (first night done off-screen). */
function dayGame(seats: [string, string][], tweak?: (d: Game) => void): Game {
  return startDay(startNight(buildGame('tb', seats, tweak)));
}

const DAY_TOWN: [string, string][] = [
  ['Ann', 'imp'],
  ['Bob', 'poisoner'],
  ['Cat', 'virgin'],
  ['Dan', 'saint'],
  ['Eve', 'slayer'],
  ['Fay', 'monk'],
  ['Gus', 'soldier'],
];

test.describe('TB day', () => {
  test('nominations, clockwise vote with ghost votes, block tracking and execution', async ({ page }) => {
    const errs = watchErrors(page);
    const g0 = dayGame(DAY_TOWN, (d) => {
      // Fay died with her ghost vote already spent; Gus is dead with his ghost vote.
      d.seats[5].dead = true;
      d.seats[5].ghostVote = false;
      d.seats[6].dead = true;
    });
    await seedGame(page, g0);
    await expect(page.locator('.day-stats')).toContainText('5alive');
    await expect(page.locator('.day-stats')).toContainText('3to execute');

    // Dead players cannot nominate.
    await page.getByRole('button', { name: /New nomination/ }).click();
    await seatBtn(page, 'Gus').click();
    await expect(page.getByText('Gus: Dead players cannot nominate')).toBeVisible();
    await page.getByRole('button', { name: /Cancel nomination/ }).click();

    // Bob nominates Ann; the sweep starts left of Ann and skips Fay (no vote left).
    await nominate(page, 'Bob', 'Ann');
    await page.getByRole('button', { name: /Count the votes on Ann/ }).click();
    const seen: string[] = [];
    for (let i = 0; i < 10 && (await page.locator('.sweep-name').isVisible()); i++) {
      const t = ((await page.locator('.sweep-name').textContent()) ?? '').trim();
      seen.push(t);
      const who = t.replace(/(ghost vote|no vote)$/, '');
      await page.getByRole('button', { name: ['Bob', 'Cat', 'Gus'].includes(who) ? /Hand up/ : /Hand down/ }).click();
    }
    expect(seen).toEqual(['Bob', 'Cat', 'Dan', 'Eve', 'Gusghost vote', 'Ann']);
    await expect(page.locator('.vc-num')).toHaveText('3');
    await page.getByRole('button', { name: /Record the vote/ }).click();
    await expect(page.getByText('Ann is on the block with 3')).toBeVisible();
    await expect(page.locator('.nom-row.block')).toContainText('on the block');
    let g = await savedGame(page);
    expect(seatOf(g, 'Gus').ghostVote).toBe(false);
    await expect(page.locator('.day-stats')).toContainText('5votes');

    // Gus has spent his ghost vote: tapping him in the next vote is refused.
    await nominate(page, 'Cat', 'Dan');
    await page.getByRole('button', { name: /Count the votes on Dan/ }).click();
    await seatBtn(page, 'Gus').click();
    await expect(page.getByText('Gus has no ghost vote left')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel vote' }).click();
    // A tie at 3 takes Ann off the block.
    await vote(page, 'Dan', ['Eve', 'Ann', 'Bob']);
    await expect(page.getByText('Tied at 3 — nobody is on the block')).toBeVisible();
    await expect(page.locator('.nom-row.block')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Execute/ })).toHaveCount(0);

    // Bob can't nominate twice; Eve nominates Bob and beats the tie.
    await page.getByRole('button', { name: /New nomination/ }).click();
    await seatBtn(page, 'Bob').click();
    await expect(page.getByText('Bob: Already nominated today')).toBeVisible();
    await seatBtn(page, 'Eve').click();
    await seatBtn(page, 'Bob').click();
    await vote(page, 'Bob', ['Cat', 'Dan', 'Eve', 'Ann']);
    await expect(page.getByText('Bob is on the block with 4')).toBeVisible();
    await page.getByRole('button', { name: /Execute Bob \(4 votes\)/ }).click();
    await expect(sheet(page).getByText('Nothing special happens')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Continue' }).click();
    await expect(seatBtn(page, 'Bob')).toHaveAttribute('aria-label', /dead/);
    await expect(page.getByRole('button', { name: /Executed today/ })).toBeDisabled();
    g = await savedGame(page);
    expect(g.executions).toMatchObject([{ day: 1, seatId: seatOf(g, 'Bob').id, died: true }]);
    errs.expectNone();
  });

  test('Virgin nominated by a Townsfolk executes the nominator', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    await nominate(page, 'Eve', 'Cat');
    await expect(dock(page).getByText('Eve is a Townsfolk: they are executed immediately. The day ends.')).toBeVisible();
    await dock(page).getByRole('button', { name: 'Execute Eve' }).click();
    await expect(seatBtn(page, 'Eve')).toHaveAttribute('aria-label', /dead/);
    await expect(page.getByRole('button', { name: /Executed today/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Count the votes/ })).toHaveCount(0);
    const g = await savedGame(page);
    expect(g.executions).toMatchObject([{ seatId: seatOf(g, 'Eve').id, died: true }]);
    expect(seatOf(g, 'Cat').reminders.map((r) => r.label)).toContain('No Ability');
    errs.expectNone();
  });

  test('a Minion nominating the Virgin spends the ability and nothing happens', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    await nominate(page, 'Bob', 'Cat');
    await expect(dock(page).getByText('Bob is not a Townsfolk: nothing happens. The ability is spent.')).toBeVisible();
    await dock(page).getByRole('button', { name: 'Mark No Ability' }).click();
    await expect(page.getByRole('button', { name: /Count the votes on Cat/ })).toBeVisible();
    errs.expectNone();
  });

  test('executing the Saint ends the game for evil', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    await nominate(page, 'Ann', 'Dan');
    await vote(page, 'Dan', ['Ann', 'Bob', 'Cat', 'Eve']);
    await page.getByRole('button', { name: /Execute Dan/ }).click();
    await expect(sheet(page).getByText('Dan is the Saint and was executed: evil wins.')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Evil wins');
    await expect(page.locator('.over-banner')).toContainText('The Saint was executed');
    errs.expectNone();
  });

  test('Slayer shoots the Imp: the Imp dies and good wins', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    // A miss first on someone else? No: one shot per game. Shoot Ann.
    await seatBtn(page, 'Eve').click();
    await sheet(page).getByRole('button', { name: /Slayer shot/ }).click();
    const runner = sheet(page).last();
    await runner.locator('.player-pick', { hasText: 'Ann' }).click();
    await expect(runner.getByText('Ann is the Demon and dies.')).toBeVisible();
    await runner.getByRole('button', { name: 'Apply' }).click();
    await closeSheets(page);
    await expect(seatBtn(page, 'Ann')).toHaveAttribute('aria-label', /dead/);
    await expect(dock(page).getByText(/No Demon is alive/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Good wins');
    // The Slayer's ability is spent.
    await page.getByRole('button', { name: /Undo the ending/ }).click();
    await seatBtn(page, 'Eve').click();
    await expect(sheet(page).getByRole('button', { name: /Slayer shot/ })).toBeDisabled();
    errs.expectNone();
  });

  test('Slayer shooting a non-Demon: nothing happens', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    await seatBtn(page, 'Eve').click();
    await sheet(page).getByRole('button', { name: /Slayer shot/ }).click();
    const runner = sheet(page).last();
    await runner.locator('.player-pick', { hasText: 'Bob' }).click();
    await expect(runner.getByText('Nothing happens.')).toBeVisible();
    await runner.getByRole('button', { name: /Apply|Done/ }).click();
    await closeSheets(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').dead).toBe(false);
    expect(seatOf(g, 'Eve').reminders.map((r) => r.label)).toContain('No Ability');
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// 4. Later nights

/** A game at the start of night 2 (dusk), with an optional day-1 execution. */
function night2(seats: [string, string][], opts: { tweak?: (d: Game) => void; executed?: string } = {}): Game {
  let g = dayGame(seats, opts.tweak);
  if (opts.executed) g = execute(g, g.seats.find((s) => s.name === opts.executed)!.id);
  return startNight(g);
}

const NIGHT_TOWN: [string, string][] = [
  ['Ann', 'imp'],
  ['Bob', 'poisoner'],
  ['Cat', 'monk'],
  ['Dan', 'soldier'],
  ['Eve', 'ravenkeeper'],
  ['Fay', 'undertaker'],
  ['Gus', 'butler'],
  ['Hal', 'chef'],
];

/** Pick targets in the circle for the current step, then tap Done. */
async function act(page: Page, title: string, ...targets: string[]) {
  await expectStep(page, title);
  for (const t of targets) await seatBtn(page, t).click();
  await done(page);
}

test.describe('TB later nights', () => {
  test('Monk protection stops the Imp kill', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Hal');
    await expectStep(page, 'Monk');
    await seatBtn(page, 'Cat').click(); // not themself
    await expect(page.locator('.pick-status .chip.on')).toHaveCount(0);
    await act(page, 'Monk', 'Eve');
    await expect(page.getByRole('button', { name: 'Safe reminder on Eve' })).toBeVisible();
    await expectStep(page, 'Imp');
    await seatBtn(page, 'Eve').click();
    await expect(dock(page).getByText(/Eve is Safe \(Monk Cat\): the Demon’s kill fails/)).toBeVisible();
    await done(page);
    // Ravenkeeper does not wake; no deaths.
    await expect(page.locator('.pending-deaths')).toHaveCount(0);
    await expectStep(page, /Butler|Dawn/);
    if ((await stepTitle(page).textContent()) === 'Butler') await act(page, 'Butler', 'Ann');
    await expectStep(page, 'Dawn');
    await expect(dock(page).getByText('Nobody died tonight.')).toBeVisible();
    await wakeTown(page);
    const g = await savedGame(page);
    expect(g.seats.filter((s) => s.dead)).toHaveLength(0);
    expect(seatOf(g, 'Eve').reminders.map((r) => r.label)).not.toContain('Safe');
    errs.expectNone();
  });

  test('the Soldier survives the Imp', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Hal');
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Imp');
    await seatBtn(page, 'Dan').click();
    await expect(dock(page).getByText('Dan is the Soldier: the Demon’s kill fails.')).toBeVisible();
    await done(page);
    await toDawn(page);
    await expect(dock(page).getByText('Nobody died tonight.')).toBeVisible();
    errs.expectNone();
  });

  test('a poisoned Soldier dies to the Imp', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Dan');
    await act(page, 'Monk', 'Eve');
    await act(page, 'Imp', 'Dan');
    await expect(page.locator('.pending-deaths')).toContainText('Dan');
    await toDawn(page);
    await expect(dock(page).getByText('Announce: Dan died tonight.')).toBeVisible();
    await wakeTown(page);
    await expect(seatBtn(page, 'Dan')).toHaveAttribute('aria-label', /dead/);
    errs.expectNone();
  });

  test('the Ravenkeeper wakes when killed and learns a true character', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Hal');
    await act(page, 'Monk', 'Dan');
    await act(page, 'Imp', 'Eve');
    await expect(page.locator('.pending-deaths')).toContainText('Eve');
    await expectStep(page, 'Ravenkeeper');
    await seatBtn(page, 'Bob').click();
    await expect(headline(page)).toHaveText('Show the Poisoner token');
    await done(page);
    await toDawn(page);
    await expect(dock(page).getByText('Announce: Eve died tonight.')).toBeVisible();
    await wakeTown(page);
    await expect(seatBtn(page, 'Eve')).toHaveAttribute('aria-label', /dead/);
    await expect(dock(page).getByText('Last night: Eve died.')).toBeVisible();
    errs.expectNone();
  });

  test('Imp self-kill passes the star to the only Minion without extra taps', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Hal');
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Imp');
    await seatBtn(page, 'Ann').click();
    await expect(dock(page).getByText(/Star pass: Bob \(Poisoner\), the only alive Minion, becomes the Imp when you tap Done/)).toBeVisible();
    await done(page);
    let g = await savedGame(page);
    expect(seatOf(g, 'Ann').dead).toBe(true);
    expect(seatOf(g, 'Bob').character).toBe('imp');
    await expect(seatBtn(page, 'Bob')).toHaveAttribute('aria-label', 'Bob, Imp');
    await toDawn(page);
    await expect(dock(page).getByText('Announce: Ann died tonight.')).toBeVisible();
    await expect(dock(page).getByText(/No Demon is alive/)).toHaveCount(0);
    await wakeTown(page);
    await expect(dock(page).getByText(/No Demon is alive/)).toHaveCount(0);
    // The new Imp kills on night 3.
    await endDay(page);
    await dusk(page);
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Imp');
    await expect(page.locator('.step-hero')).toContainText('Bob');
    g = await savedGame(page);
    expect(g.phase).toMatchObject({ kind: 'night', n: 3 });
    errs.expectNone();
  });

  test('Imp self-kill with two Minions: the storyteller chooses who catches the star', async ({ page }) => {
    const errs = watchErrors(page);
    const town = NIGHT_TOWN.map(([n, c]) => [n, n === 'Hal' ? 'spy' : c] as [string, string]);
    await seedGame(page, night2(town));
    await dusk(page);
    await act(page, 'Poisoner', 'Cat');
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Imp');
    await seatBtn(page, 'Ann').click();
    // Done alone passes the star to Bob (first Minion clockwise); Hal is one tap away.
    await expect(dock(page).getByText(/Star pass: Bob \(Poisoner\) becomes the Imp when you tap Done/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Hal becomes the Imp instead' }).click();
    await expect(dock(page).getByText(/Hal is the new Imp; Ann dies when you tap Done/)).toBeVisible();
    await done(page, 'Imp');
    const g = await savedGame(page);
    expect(seatOf(g, 'Ann').dead).toBe(true);
    expect(seatOf(g, 'Hal').character).toBe('imp');
    expect(seatOf(g, 'Bob').character).toBe('poisoner');
    // Hal became the Imp tonight: no second kill.
    await toDawn(page);
    await expect(dock(page).getByText('Announce: Ann died tonight.')).toBeVisible();
    await expect(dock(page).getByText(/No Demon is alive/)).toHaveCount(0);
    errs.expectNone();
  });
});

test.describe('TB later nights: Scarlet Woman, Undertaker', () => {
  const SW_TOWN: [string, string][] = NIGHT_TOWN.map(([n, c]) => [n, n === 'Bob' ? 'scarletwoman' : c]);

  test('Imp executed at 5+ alive: the Scarlet Woman becomes the Imp and the game goes on', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(SW_TOWN));
    await nominate(page, 'Cat', 'Ann');
    await vote(page, 'Ann', ['Cat', 'Dan', 'Eve', 'Fay', 'Gus']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/Bob \(Scarlet Woman\) becomes the Imp/).first()).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await sheet(page).getByRole('button', { name: 'Bob becomes the Imp' }).first().click();
    await closeSheets(page);
    await expect(seatBtn(page, 'Bob')).toHaveAttribute('aria-label', 'Bob, Imp');
    await expect(dock(page).getByText(/No Demon is alive/)).toHaveCount(0);
    await expect(dock(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    // Night 2: the new Imp is told first, then kills.
    await endDay(page);
    await dusk(page);
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Imp');
    await expect(page.locator('.step-hero')).toContainText('Bob');
    await expect(dock(page).getByText(/Bob became the Imp today \(Scarlet Woman\): show YOU ARE \+ Imp first/)).toBeVisible();
    await seatBtn(page, 'Hal').click();
    await done(page, 'Imp');
    await expect(page.locator('.pending-deaths')).toContainText('Hal');
    errs.expectNone();
  });

  test('Imp executed without tapping the Scarlet Woman hint: the night step catches it', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(SW_TOWN));
    await nominate(page, 'Cat', 'Ann');
    await vote(page, 'Ann', ['Cat', 'Dan', 'Eve', 'Fay', 'Gus']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await sheet(page).getByRole('button', { name: 'Continue' }).click();
    await expect(dock(page).getByRole('button', { name: 'Good wins' })).toHaveCount(0);
    await endDay(page);
    await dusk(page);
    await act(page, 'Monk', 'Eve');
    await expectStep(page, 'Scarlet Woman');
    await expect(headline(page)).toHaveText('Show YOU ARE + the Imp token');
    await done(page);
    const g = await savedGame(page);
    expect(seatOf(g, 'Bob').character).toBe('imp');
    errs.expectNone();
  });

  test('Imp executed at 4 alive: the Scarlet Woman does not catch it and good wins', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      dayGame(SW_TOWN, (d) => {
        for (const i of [2, 3, 4, 5]) d.seats[i].dead = true;
      }),
    );
    await nominate(page, 'Gus', 'Ann');
    await vote(page, 'Ann', ['Gus', 'Hal']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/Only 4 players were alive/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Good wins');
    errs.expectNone();
  });

  test('the Undertaker learns the executed character', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN, { executed: 'Bob' }));
    await dusk(page);
    // The dead Poisoner doesn't wake.
    await act(page, 'Monk', 'Eve');
    await act(page, 'Imp', 'Hal');
    await expectStep(page, 'Undertaker');
    await expect(headline(page)).toHaveText('Show the Poisoner token');
    await page.locator('.edit-card').first().getByRole('button', { name: 'Show' }).click();
    await expect(page.locator('.showcard')).toContainText('Poisoner');
    await page.locator('.showcard').click();
    await done(page);
    errs.expectNone();
  });

  test('the Undertaker does not wake when nobody was executed', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await page.getByRole('button', { name: 'Night order' }).click();
    await expect(page.locator('.night-row', { hasText: 'Undertaker' })).toContainText('Nobody died by execution today');
    errs.expectNone();
  });
});

test.describe('TB Butler', () => {
  test('the Butler voting without their Master does not count', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      dayGame(NIGHT_TOWN, (d) => {
        d.seats[2].reminders.push({ id: 'm', source: 'butler', label: 'Master' }); // Cat
      }),
    );
    await nominate(page, 'Dan', 'Ann');
    await expect(dock(page).getByText('Gus (Butler) may only vote if Cat votes too.')).toBeVisible();
    await vote(page, 'Ann', ['Dan', 'Eve', 'Gus']);
    await expect(dock(page).getByText(/Gus \(Butler\) voted but their Master Cat did not/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Count 2 votes' }).click();
    await expect(page.locator('.nom-count')).toHaveText('2');
    const g = await savedGame(page);
    expect(g.nominations[0].voteCount).toBe(2);
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// 5. Win conditions

test.describe('TB wins', () => {
  test('executing the Imp (no Scarlet Woman): good wins', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, dayGame(DAY_TOWN));
    await nominate(page, 'Cat', 'Ann');
    await vote(page, 'Ann', ['Cat', 'Dan', 'Eve', 'Fay']);
    await page.getByRole('button', { name: /Execute Ann/ }).click();
    await expect(sheet(page).getByText(/No Demon is alive/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Good wins');
    await expect(page.locator('.over-banner')).toContainText('The Demon is dead');
    errs.expectNone();
  });

  test('the Imp kills down to 2 alive: evil wins', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(
      page,
      night2(NIGHT_TOWN, {
        tweak: (d) => {
          for (const i of [1, 2, 3, 4, 5]) d.seats[i].dead = true; // Ann, Gus, Hal alive
        },
      }),
    );
    await dusk(page);
    await act(page, 'Imp', 'Hal');
    await toDawn(page);
    // The storyteller sees it at dawn, before waking the town.
    await expect(dock(page).getByText(/Only 2 players are alive/)).toBeVisible();
    await dock(page).getByRole('button', { name: 'Evil wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Evil wins');
    await expect(seatBtn(page, 'Hal')).toHaveAttribute('aria-label', /dead/);
    errs.expectNone();
  });

  test('Mayor: 3 alive and no execution wins for good at the end of the day', async ({ page }) => {
    const errs = watchErrors(page);
    const town: [string, string][] = NIGHT_TOWN.map(([n, c]) => [n, n === 'Cat' ? 'mayor' : c]);
    await seedGame(
      page,
      dayGame(town, (d) => {
        for (const i of [1, 3, 4, 5, 7]) d.seats[i].dead = true; // Ann, Cat, Gus alive
      }),
    );
    await expect(dock(page).getByText(/Only 3 players live: if nobody is executed today, the Mayor’s team \(good\) wins/)).toBeVisible();
    await page.getByRole('button', { name: /End the day/ }).click();
    await expect(sheet(page).getByText(/nobody was executed: the Mayor’s team \(good\) wins/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Good wins' }).click();
    await expect(page.locator('.over-banner')).toContainText('Good wins');
    await expect(page.locator('.over-banner')).toContainText('Mayor');
    errs.expectNone();
  });
});

// ---------------------------------------------------------------------------
// 6. Undo

test.describe('TB undo', () => {
  test('undo during the night restores the step and the grimoire', async ({ page }) => {
    const errs = watchErrors(page);
    await seedGame(page, night2(NIGHT_TOWN));
    await dusk(page);
    await act(page, 'Poisoner', 'Hal');
    await act(page, 'Monk', 'Dan');
    await act(page, 'Imp', 'Eve');
    await expect(page.locator('.pending-deaths')).toContainText('Eve');
    await expectStep(page, 'Ravenkeeper');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.pending-deaths')).toHaveCount(0);
    await expectStep(page, 'Imp');
    let g = await savedGame(page);
    expect(g.night!.pendingDeaths).toEqual([]);
    expect(g.night!.done.some((id) => id.includes('imp'))).toBe(false);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expectStep(page, 'Monk');
    await expect(page.getByRole('button', { name: 'Safe reminder on Dan' })).toHaveCount(0);

    // Redo brings the Monk's choice back; a different Imp choice now.
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(page.getByRole('button', { name: 'Safe reminder on Dan' })).toBeVisible();
    await act(page, 'Imp', 'Fay');
    await expect(page.locator('.pending-deaths')).toContainText('Fay');
    await toDawn(page);
    await expect(dock(page).getByText('Announce: Fay died tonight.')).toBeVisible();
    g = await savedGame(page);
    expect(g.night!.pendingDeaths.map((p) => p.seatId)).toEqual([seatOf(g, 'Fay').id]);
    errs.expectNone();
  });
});

test('the Imp kills down to 2 alive: the day also shows evil wins', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(
    page,
    night2(NIGHT_TOWN, {
      tweak: (d) => {
        for (const i of [1, 2, 3, 4, 5]) d.seats[i].dead = true;
      },
    }),
  );
  await dusk(page);
  await act(page, 'Imp', 'Hal');
  await toDawn(page);
  await wakeTown(page);
  await expect(dock(page).getByText(/Only 2 players are alive/)).toBeVisible();
  await dock(page).getByRole('button', { name: 'Evil wins' }).click();
  await expect(page.locator('.over-banner')).toContainText('Evil wins');
  errs.expectNone();
});

// Saving, reloading, undo/redo, several games, Back/Escape and backups.
import { test, expect, type Page } from '@playwright/test';
import { beginFirstNight, buildGame, savedGame, seedApp, seedGame, watchErrors } from './helpers';
import { startDay, startNight } from '../src/engine/game';
import type { Game } from '../src/engine/types';
import { readFileSync } from 'node:fs';

const TB7: [string, string][] = [
  ['Ann', 'imp'],
  ['Bob', 'poisoner'],
  ['Cat', 'empath'],
  ['Dan', 'saint'],
  ['Eve', 'monk'],
  ['Fay', 'chef'],
  ['Gus', 'slayer'],
];
const tb7 = () => buildGame('tb', TB7, (d) => (d.bluffs = ['washerwoman', 'librarian', 'mayor']));
const day1 = () => startDay(startNight(tb7()));
const seatBtn = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const stepTitle = (page: Page) => page.locator('.step-hero h3').first();

test('undo and redo cross phases', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled();
  await beginFirstNight(page);
  await expect(page.locator('.phase-name')).toHaveText(/Night 1|First night/i);
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
  await expect(stepTitle(page)).not.toHaveText('Dusk');
  await undo.click();
  await expect(stepTitle(page)).toHaveText('Dusk');
  await undo.click();
  await expect(page.getByText('Before the first night')).toBeVisible();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(page.locator('.phase-name')).toHaveText(/Night 1|First night/i);
  await redo.click();
  await expect(stepTitle(page)).not.toHaveText('Dusk');
  await expect(redo).toBeDisabled();
  expect((await savedGame(page)).phase.kind).toBe('night');
  errs.expectNone();
});

test('a reload mid-night returns to the same step of the same game', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  await beginFirstNight(page);
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
  const title = await stepTitle(page).textContent();
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  await expect(page.locator('.phase-name')).toHaveText(/Night 1|First night/i);
  await expect(stepTitle(page)).toHaveText(title!);
  errs.expectNone();
});

test('a reload mid-vote keeps the nomination and the game', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, day1());
  await page.getByRole('button', { name: /New nomination/ }).click();
  await seatBtn(page, 'Cat').click();
  await seatBtn(page, 'Ann').click();
  const count = page.getByRole('button', { name: /Count the votes on Ann/ });
  await count.click();
  await page.getByRole('button', { name: /Hand up/ }).click();
  await page.getByRole('button', { name: /Hand up/ }).click();
  await expect(page.locator('.vote-count')).toContainText('2');
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  await expect(page.locator('.phase-name')).toHaveText(/Day 1/);
  // The sweep resumes where it was, hands already counted.
  await expect(page.locator('.vote-count')).toContainText('2');
  const g = await savedGame(page);
  expect(g.nominations).toHaveLength(1);
  errs.expectNone();
});

test('several saved games open the right one', async ({ page }) => {
  const errs = watchErrors(page);
  const a = tb7();
  const b = buildGame('bmr', [
    ['Hal', 'zombuul'],
    ['Ida', 'godfather'],
    ['Jo', 'grandmother'],
    ['Kim', 'sailor'],
    ['Lou', 'exorcist'],
  ]);
  b.updatedAt = a.updatedAt + 1000;
  await seedApp(page, { games: [a, b] });
  const cards = page.locator('.game-card');
  await expect(cards).toHaveCount(2);
  await cards.filter({ hasText: 'Bad Moon Rising' }).getByRole('button').first().click();
  await expect(page.locator('.grim-seat')).toHaveCount(5);
  await expect(seatBtn(page, 'Hal')).toBeVisible();
  await page.getByRole('button', { name: 'Home' }).click();
  await cards.filter({ hasText: 'Trouble Brewing' }).getByRole('button').first().click();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  await expect(seatBtn(page, 'Ann')).toBeVisible();
  // Undo history belongs to one game: nothing to undo after switching.
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await beginFirstNight(page);
  await page.getByRole('button', { name: 'Home' }).click();
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('grimoire.v2')!).games);
  expect(saved[a.id].phase.kind).toBe('night');
  expect(saved[b.id].phase.kind).toBe('setup');
  errs.expectNone();
});

test('Back and Escape close the top overlay first and never leave a game unexpectedly', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  // Menu → sub-panel: Escape closes it, Back closes the next.
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Game' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  // Escape with nothing open does nothing.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  // Seat sheet: Back closes it.
  await seatBtn(page, 'Cat').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  // Nested: menu → notes. Back closes notes, game stays.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /^Notes/ }).click();
  await expect(page.getByRole('dialog', { name: 'Notes' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  // With nothing open, Back goes to the home screen (the game is saved).
  await page.goBack();
  await expect(page.locator('.game-card')).toHaveCount(1);
  errs.expectNone();
});

test('the hand-out ignores Back and Escape; the storyteller holds to exit', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  await page.getByRole('button', { name: /Hand out characters/ }).click();
  const handout = page.getByRole('dialog', { name: 'Hand out characters' });
  await expect(handout).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(handout).toBeVisible();
  // A player reveals, Back still doesn't expose the grimoire.
  await handout.getByRole('button', { name: 'Cat' }).click();
  await handout.getByRole('button', { name: /Tap to see your character/ }).click();
  await expect(handout).toContainText('Empath');
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(handout).toBeVisible();
  await handout.getByRole('button', { name: /Hide & pass the phone back/ }).click();
  // A quick tap on the exit does nothing; holding exits.
  const hold = handout.getByRole('button', { name: /hold to return/ });
  await hold.click();
  await page.waitForTimeout(300);
  await expect(handout).toBeVisible();
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect(handout).toBeHidden();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  // History is consistent afterwards: Back now leaves the game normally.
  await page.goBack();
  await expect(page.locator('.game-card')).toHaveCount(1);
  errs.expectNone();
});

// ---------------------------------------------------------------------------
// Backups

async function restore(page: Page, content: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Restore/ }).click();
  await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) });
}

test('backup: export then restore into a fresh install', async ({ page, browser }) => {
  const errs = watchErrors(page);
  const g = tb7();
  await seedApp(page, { games: [g], names: ['Ann', 'Bob'] });
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: /Back up/ }).click();
  const file = await (await dl).path();
  const text = readFileSync(file, 'utf8');
  const data = JSON.parse(text);
  expect(Object.keys(data.games)).toEqual([g.id]);

  const ctx = await browser.newContext();
  const fresh = await ctx.newPage();
  await fresh.goto('./');
  await expect(fresh.locator('.game-card')).toHaveCount(0);
  await restore(fresh, text);
  await expect(fresh.getByText('Restored 1 game')).toBeVisible();
  await expect(fresh.locator('.game-card')).toHaveCount(1);
  await fresh.locator('.game-card').getByRole('button').first().click();
  await expect(fresh.locator('.grim-seat')).toHaveCount(7);
  await ctx.close();
  errs.expectNone();
});

test('backup: restoring garbage is rejected and keeps the saved games', async ({ page }) => {
  const errs = watchErrors(page);
  const g = tb7();
  await seedApp(page, { games: [g] });
  await expect(page.locator('.game-card')).toHaveCount(1);
  const bad = [
    'not json at all',
    '[]',
    '{"hello": "world"}',
    '{"games": "oops"}',
    '{"games": {"x": {"id": "x"}}}',
    '{"games": {}, "scripts": []}',
    '{"games": {"y": {"id": "y", "phase": {"kind": "day"}, "script": {"characters": []}, "seats": [1, 2]}}}',
  ];
  for (const b of bad) {
    await restore(page, b);
    await expect(page.locator('.toast')).toContainText(/not a grimoire backup|damaged|no games/);
    await expect(page.locator('.toast')).not.toContainText('Restored');
    await expect(page.locator('.game-card')).toHaveCount(1);
  }
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('grimoire.v2')!));
  expect(Object.keys(saved.games)).toEqual([g.id]);
  // The game still opens.
  await page.locator('.game-card').getByRole('button').first().click();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  errs.expectNone();
});

test('backup: a restored game that is already here is replaced, not duplicated', async ({ page }) => {
  const g = tb7();
  await seedApp(page, { games: [g] });
  const later: Game = { ...g, notes: 'from the backup' };
  await restore(page, JSON.stringify({ games: { [g.id]: later }, scripts: [], names: [] }));
  await expect(page.getByText('Restored 1 game')).toBeVisible();
  await expect(page.locator('.game-card')).toHaveCount(1);
});

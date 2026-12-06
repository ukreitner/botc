// The storyteller can change any suggested token or player before showing it.
import { test, expect } from '@playwright/test';
import { buildGame, savedGame, seedGame, watchErrors } from './helpers';
import { startNight } from '../src/engine/game';

test('Dreamer: the suggested false token can be swapped in one tap', async ({ page }) => {
  const errs = watchErrors(page);
  let g = buildGame('sv', [
    ['Ann', 'nodashii'],
    ['Bob', 'cerenovus'],
    ['Cat', 'seamstress'],
    ['Dan', 'clockmaker'],
    ['Eve', 'flowergirl'],
    ['Fay', 'dreamer'],
    ['Gus', 'sweetheart'],
  ]);
  g = startNight(g);
  await seedGame(page, g);
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Dreamer' }).click();
  await page.getByRole('button', { name: /^Cat(,|$)/ }).click();
  const card = page.locator('.edit-card').first();
  await expect(card.getByRole('button', { name: 'Change Seamstress' })).toBeVisible();
  // Swap the suggested evil token for the Witch... any evil token the storyteller likes.
  const evil = card.locator('.edit-token').nth(1);
  await evil.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.locator('.char-pick', { hasText: 'Witch' }).click();
  await expect(card.getByRole('button', { name: 'Change Witch' })).toBeVisible();
  await expect(page.locator('.info-headline')).toContainText("You'll show: Seamstress & Witch");
  // Back to the suggestion and change again.
  await card.getByRole('button', { name: /Suggested/ }).click();
  await expect(card.getByRole('button', { name: 'Change Witch' })).toHaveCount(0);
  await card.locator('.edit-token').nth(1).click();
  await page.getByRole('dialog').locator('.char-pick', { hasText: 'Pit-Hag' }).click();
  await card.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.showcard')).toContainText('Pit-Hag');
  await page.locator('.showcard').click();
  await page.locator('.dock-foot .btn.primary').last().click();
  const saved = await savedGame(page);
  const shown = saved.shown.find((s) => s.stepId.includes('dreamer'));
  expect(shown?.card.characters).toContain('pithag');
  errs.expectNone();
});

test('Washerwoman: swapping the decoy player moves the Wrong reminder too', async ({ page }) => {
  const errs = watchErrors(page);
  let g = buildGame('tb', [
    ['Ann', 'imp'],
    ['Bob', 'poisoner'],
    ['Cat', 'washerwoman'],
    ['Dan', 'chef'],
    ['Eve', 'empath'],
    ['Fay', 'monk'],
    ['Gus', 'saint'],
  ]);
  g = startNight(g);
  await seedGame(page, g);
  await page.getByRole('button', { name: /Everyone is asleep/ }).click();
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Washerwoman' }).click();
  const card = page.locator('.edit-card').first();
  const chips = card.locator('.chip');
  await expect(chips).toHaveCount(2);
  const names = await chips.allInnerTexts();
  const decoyIdx = names.findIndex((n) => !/Dan|Eve|Fay/.test(n)) >= 0 ? names.findIndex((n) => !/Dan|Eve|Fay/.test(n)) : 1;
  const target = names.some((n) => n.includes('Gus')) ? 'Bob' : 'Gus';
  await chips.nth(decoyIdx).click();
  await page.getByRole('dialog').locator('.player-pick', { hasText: target }).click();
  await expect(chips.nth(decoyIdx)).toContainText(target);
  await page.locator('.dock-foot .btn.primary').last().click();
  const saved = await savedGame(page);
  const moved = saved.seats.find((s) => s.name === target)!;
  expect(moved.reminders.some((r) => r.source === 'washerwoman')).toBe(true);
  errs.expectNone();
});

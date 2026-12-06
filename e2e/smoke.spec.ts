import { test, expect } from '@playwright/test';
import { beginFirstNight, buildGame, newGameViaUI, seedGame, watchErrors } from './helpers';

test('home loads with no errors', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('./');
  await expect(page.getByRole('button', { name: /New game/ }).first()).toBeVisible();
  errs.expectNone();
});

test('new TB game via the UI reaches the first night', async ({ page }) => {
  const errs = watchErrors(page);
  await newGameViaUI(page, 'Trouble Brewing', 7);
  await page.getByRole('button', { name: 'Random bag' }).click();
  await page.getByText(/Create the grimoire|Create anyway/).click();
  await expect(page.locator('.grim-seat')).toHaveCount(7);
  await beginFirstNight(page);
  await expect(page.getByText(/Night 1|First night/i).first()).toBeVisible();
  errs.expectNone();
});

test('seeded game opens on the grimoire', async ({ page }) => {
  const errs = watchErrors(page);
  const g = buildGame('tb', [
    ['Ann', 'imp'],
    ['Bob', 'poisoner'],
    ['Cat', 'empath'],
    ['Dan', 'saint'],
    ['Eve', 'monk'],
  ]);
  await seedGame(page, g);
  await expect(page.locator('.grim-seat')).toHaveCount(5);
  await expect(page.getByText('Before the first night')).toBeVisible();
  errs.expectNone();
});

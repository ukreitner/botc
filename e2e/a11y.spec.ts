// Accessibility: named controls, labelled dialogs, and axe on the main screens.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { beginFirstNight, buildGame, seedApp, seedGame, watchErrors } from './helpers';

const tb7 = () =>
  buildGame(
    'tb',
    [
      ['Ann', 'imp'],
      ['Bob', 'spy'],
      ['Cat', 'empath'],
      ['Dan', 'saint'],
      ['Eve', 'monk'],
      ['Fay', 'chef'],
      ['Gus', 'slayer'],
    ],
    (d) => (d.bluffs = ['washerwoman', 'librarian', 'mayor']),
  );

/** Every visible button / link / input has an accessible name. */
async function expectAllNamed(page: Page, where: string) {
  const unnamed = await page.evaluate(() => {
    const out: string[] = [];
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      const st = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const nameOf = (e: Element): string => {
      const lb = e.getAttribute('aria-labelledby');
      if (lb) return lb.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
      const al = e.getAttribute('aria-label');
      if (al) return al.trim();
      if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement) {
        if (e.labels?.length) return [...e.labels].map((l) => l.textContent).join(' ').trim();
        return (e.getAttribute('placeholder') ?? e.getAttribute('title') ?? '').trim();
      }
      const imgAlt = [...e.querySelectorAll('img[alt]')].map((i) => i.getAttribute('alt')).join(' ');
      return ((e as HTMLElement).innerText ?? e.textContent ?? '').trim() || imgAlt.trim() || (e.getAttribute('title') ?? '').trim();
    };
    for (const e of document.querySelectorAll('button, a[href], input:not([type=hidden]), textarea, select, [role=switch], [role=dialog]')) {
      if (!visible(e) && e.getAttribute('role') !== 'dialog') continue;
      if (!nameOf(e)) out.push(e.outerHTML.slice(0, 160));
    }
    return out;
  });
  expect(unnamed, `unnamed controls on ${where}:\n${unnamed.join('\n')}`).toEqual([]);
}

async function axe(page: Page, where: string) {
  const res = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // The dark parchment theme is a deliberate design choice; contrast is reviewed by eye.
    .disableRules(['color-contrast'])
    .analyze();
  // Seats are named "Ann, Imp": the visible name comes first (WCAG 2.5.3 is met), but axe
  // also counts the token's curved SVG caption as visible text and reads it in DOM order.
  for (const v of res.violations)
    if (v.id === 'label-content-name-mismatch') v.nodes = v.nodes.filter((n) => !n.html.includes('grim-seat'));
  const serious = res.violations.filter((v) => (v.impact === 'serious' || v.impact === 'critical') && v.nodes.length);
  expect(
    serious.map((v) => `${v.id}: ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n  ')}`),
    `axe on ${where}`,
  ).toEqual([]);
}

test('home, settings and library: named controls, labelled dialogs, axe clean', async ({ page }) => {
  const errs = watchErrors(page);
  await seedApp(page, { games: [tb7()] });
  await expectAllNamed(page, 'home');
  await axe(page, 'home');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  for (const name of ['Show computed answers', 'Bells', 'Vibration', 'Keep screen on', 'Large tokens'])
    await expect(page.getByRole('switch', { name: new RegExp(name) })).toBeVisible();
  await expectAllNamed(page, 'settings');
  await axe(page, 'settings');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Delete game' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this game?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Scripts & characters/ }).click();
  await expectAllNamed(page, 'library');
  await axe(page, 'library');
  await page.getByRole('button', { name: /All characters/ }).click();
  await expectAllNamed(page, 'character list');
  errs.expectNone();
});

test('new game wizard: the step indicator buttons are named', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  const stepper = page.locator('.stepper');
  await expect(stepper.getByRole('button', { name: /Script/ })).toBeVisible();
  await expect(stepper.getByRole('button', { name: /Players/ })).toBeVisible();
  await expect(stepper.getByRole('button', { name: /Characters/ })).toBeVisible();
  await expectAllNamed(page, 'wizard: script');
  await axe(page, 'wizard: script');
  await page.getByRole('button', { name: /Trouble Brewing/ }).first().click();
  await page.getByRole('button', { name: '7 unnamed', exact: true }).click();
  await expectAllNamed(page, 'wizard: players');
  await axe(page, 'wizard: players');
  await page.getByRole('button', { name: /Next: choose characters/ }).click();
  await expect(stepper.getByRole('button', { name: /Characters/ })).toHaveAttribute('aria-current', 'step');
  await expectAllNamed(page, 'wizard: characters');
  await axe(page, 'wizard: characters');
  await page.locator('.stepper').getByRole('button', { name: /Script/ }).click();
  await page.getByRole('button', { name: /Import script/ }).click();
  await expect(page.getByRole('dialog', { name: 'Import a script' })).toBeVisible();
  await expectAllNamed(page, 'import');
  errs.expectNone();
});

test('game screen: named controls in setup, night and the menu; axe clean', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  await expectAllNamed(page, 'setup');
  await axe(page, 'setup');
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Game' })).toBeVisible();
  await expectAllNamed(page, 'game menu');
  await page.getByRole('button', { name: /Town square/ }).click();
  await expect(page.getByRole('dialog', { name: 'Town square' })).toBeVisible();
  await expectAllNamed(page, 'town square');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Cat/ }).click();
  await expect(page.getByRole('dialog', { name: /Seat 3 of 7/ })).toBeVisible();
  await expectAllNamed(page, 'seat sheet');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Hand out characters/ }).click();
  await expect(page.getByRole('dialog', { name: 'Hand out characters' })).toBeVisible();
  await expectAllNamed(page, 'hand-out');
  const hold = page.getByRole('button', { name: /hold to return/ });
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await beginFirstNight(page);
  await expectAllNamed(page, 'night');
  await axe(page, 'night');
  errs.expectNone();
});

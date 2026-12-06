// Everything around the rules: home, library, settings, the new-game wizard,
// custom scripts, the public town square, layout and the PWA shell.
import { test, expect, type Page } from '@playwright/test';
import { beginFirstNight, buildGame, seedGame, watchErrors, seedApp } from './helpers';
import type { Game } from '../src/engine/types';

const SCRIPTS = ['Trouble Brewing', 'Bad Moon Rising', 'Sects & Violets', 'Salt & Lantern'];

const TB7: [string, string][] = [
  ['Ann', 'imp'],
  ['Bob', 'spy'],
  ['Cat', 'empath'],
  ['Dan', 'drunk'],
  ['Eve', 'monk'],
  ['Fay', 'chef'],
  ['Gus', 'slayer'],
];

function tb7(tweak?: (d: Game) => void) {
  return buildGame('tb', TB7, (d) => {
    d.seats[3].perceived = 'soldier';
    d.bluffs = ['washerwoman', 'librarian', 'mayor'];
    tweak?.(d);
  });
}

// ---------------------------------------------------------------------------
// Home, library, settings

test('library: browse scripts, a script reference and the character reference', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('./');
  await page.getByRole('button', { name: /Scripts & characters/ }).click();
  for (const s of SCRIPTS) await expect(page.getByRole('button', { name: new RegExp(s) })).toBeVisible();
  await page.getByRole('button', { name: /Trouble Brewing/ }).click();
  await expect(page.getByRole('heading', { name: 'Trouble Brewing' })).toBeVisible();
  await expect(page.getByText('Washerwoman').first()).toBeVisible();
  // Back closes the script first, not the library.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('button', { name: /All characters/ }).click();
  await page.getByRole('button', { name: /Fortune Teller/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Fortune Teller' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/Each night, choose 2 players/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: /New game/ }).first()).toBeVisible();
  errs.expectNone();
});

test('settings: toggles persist; large tokens make the circle bigger', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  const before = (await page.locator('.grim-seat').first().boundingBox())!.width;
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /^Settings/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Settings' });
  const big = dlg.getByRole('switch', { name: /Large tokens/ });
  await expect(big).toHaveAttribute('aria-checked', 'false');
  await big.click();
  await expect(big).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  const after = (await page.locator('.grim-seat').first().boundingBox())!.width;
  expect(after).toBeGreaterThanOrEqual(before);
  await expect(page.locator('.app')).toHaveClass(/big/);
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('grimoire.v2')!).settings);
  expect(saved.bigTokens).toBe(true);
  errs.expectNone();
});

test('settings: "show computed answers" off hides the answer until asked', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7(), { showSolutions: false });
  await beginFirstNight(page);
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Empath' }).click();
  await expect(page.locator('.step-hero h3')).toHaveText('Empath');
  await expect(page.locator('.info-headline')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the computed answer' }).click();
  await expect(page.locator('.info-headline')).toBeVisible();
  errs.expectNone();
});

test('settings: "show computed answers" on shows the answer straight away', async ({ page }) => {
  await seedGame(page, tb7(), { showSolutions: true });
  await beginFirstNight(page);
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Empath' }).click();
  await expect(page.locator('.info-headline')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show the computed answer' })).toHaveCount(0);
});

test('home: delete a game asks first', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByText('Games in progress')).toBeVisible();
  await page.getByRole('button', { name: 'Delete game' }).click();
  const dlg = page.getByRole('dialog', { name: 'Delete this game?' });
  await expect(dlg).toContainText('Trouble Brewing with 7 players');
  await dlg.getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByText('Games in progress')).toBeVisible();
  await page.getByRole('button', { name: 'Delete game' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Game deleted')).toBeVisible();
  await expect(page.getByText('Games in progress')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('grimoire.v2')!).games).length)).toBe(0);
  errs.expectNone();
});

// ---------------------------------------------------------------------------
// New game wizard

async function wizardPlayers(page: Page, script: string, n: number) {
  // A reload returns to the open game; start this round from the home screen.
  if (page.url().startsWith('http')) await page.evaluate(() => sessionStorage.removeItem('grimoire.route'));
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByRole('button', { name: new RegExp(script) }).first().click();
  // The last game's players are pre-filled: start from an empty list.
  if (await page.locator('.name-row').count()) {
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.getByRole('dialog', { name: 'Clear all players?' }).getByRole('button', { name: 'Clear' }).click();
  }
  const chips = [5, 7, 10, 12, 15];
  const base = [...chips].reverse().find((k) => k <= n)!;
  await page.getByRole('button', { name: `${base} unnamed`, exact: true }).click();
  const input = page.getByPlaceholder(/Player \d+ name/);
  for (let i = base; i < n; i++) {
    await input.fill(`Extra ${i + 1}`);
    await input.press('Enter');
  }
  await expect(page.getByText(new RegExp(`^${n} players`))).toBeVisible();
  await page.getByRole('button', { name: `Next: choose characters for ${n}` }).click();
}

for (const script of SCRIPTS) {
  test(`new game: ${script} with 5–15 players deals a legal bag`, async ({ page }) => {
    test.slow();
    const errs = watchErrors(page);
    for (let n = 5; n <= 15; n++) {
      await wizardPlayers(page, script, n);
      await page.getByRole('button', { name: 'Random bag' }).click();
      const create = page.locator('.wizard-foot .btn.primary.big');
      await expect(create).toHaveText(/Create the grimoire/);
      await create.click();
      await expect(page.locator('.grim-seat')).toHaveCount(n);
      // Every seat dealt a character.
      const labels = await page.locator('.grim-seat').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
      for (const l of labels) expect(l, `seat label ${l}`).toMatch(/, /);
      await expect(page.getByText('Before the first night')).toBeVisible();
    }
    errs.expectNone();
  });
}

test('new game: a traveller joins from the menu', async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Add a traveller/ }).click();
  const dlg = page.getByRole('dialog', { name: 'A traveller arrives' });
  await dlg.getByPlaceholder('Name').fill('Tess');
  await dlg.getByRole('button', { name: /Choose the traveller character/ }).click();
  await page.getByRole('dialog', { name: 'Traveller' }).getByRole('button', { name: /Scapegoat/ }).click();
  await dlg.getByRole('button', { name: 'Seat the traveller' }).click();
  await expect(page.locator('.grim-seat')).toHaveCount(8);
  await expect(page.getByRole('button', { name: /^Tess, Scapegoat/ })).toBeVisible();
  errs.expectNone();
});

test('new game: names are remembered and offered next time', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByRole('button', { name: /Trouble Brewing/ }).first().click();
  const input = page.getByPlaceholder(/Player \d+ name/);
  for (const n of ['Ann', 'Bob', 'Cat', 'Dan', 'Eve']) {
    await input.fill(n);
    await input.press('Enter');
  }
  // Reorder: move Bob up.
  await page.locator('.name-row').nth(1).getByRole('button', { name: 'Move up' }).click();
  await expect(page.locator('.name-row input').first()).toHaveValue('Bob');
  await page.getByRole('button', { name: 'Next: choose characters for 5' }).click();
  await page.getByRole('button', { name: /Start with an empty grimoire/ }).click();
  await expect(page.locator('.grim-seat')).toHaveCount(5);
  await expect(page.locator('.grim-seat').first()).toHaveAttribute('aria-label', /^Bob/);

  // Next game: the same players are pre-filled; clearing them offers chips.
  await page.getByRole('button', { name: 'Home' }).click();
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByRole('button', { name: /Bad Moon Rising/ }).first().click();
  await expect(page.locator('.name-row input')).toHaveCount(5);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('dialog', { name: 'Clear all players?' }).getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('.name-row')).toHaveCount(0);
  for (const n of ['Ann', 'Bob', 'Cat', 'Dan', 'Eve']) await expect(page.getByRole('button', { name: `+ ${n}` })).toBeVisible();
  await page.getByRole('button', { name: '+ Cat' }).click();
  await expect(page.locator('.name-row input').first()).toHaveValue('Cat');
  await expect(page.getByRole('button', { name: '+ Cat' })).toHaveCount(0);
  errs.expectNone();
});

test('new game: stepper goes back to earlier steps', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  await expect(page.getByRole('button', { name: /Players/ })).toBeDisabled();
  await page.getByRole('button', { name: /Trouble Brewing/ }).first().click();
  await page.getByRole('button', { name: '5 unnamed', exact: true }).click();
  await page.getByRole('button', { name: 'Next: choose characters for 5' }).click();
  await page.locator('.stepper').getByRole('button', { name: /Script/ }).click();
  await expect(page.locator('.script-grid')).toBeVisible();
  // Back on the first step leaves the wizard.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('.hero')).toBeVisible();
});

// ---------------------------------------------------------------------------
// Custom scripts

const HOMEBREW = JSON.stringify([
  { id: '_meta', name: 'Brewed Test', author: 'E2E' },
  'washerwoman',
  'librarian',
  'investigator',
  'chef',
  'empath',
  'butler',
  'poisoner',
  'imp',
  { id: 'e2e_baker', name: 'Baker', team: 'townsfolk', ability: 'Each night, you learn how many loaves were baked.' },
]);

async function openImport(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByRole('button', { name: /Import script/ }).click();
  return page.getByRole('dialog', { name: 'Import a script' });
}

test('custom script: paste JSON with a homebrew character, play it, remove with undo', async ({ page }) => {
  const errs = watchErrors(page);
  const dlg = await openImport(page);
  await dlg.locator('textarea').fill(HOMEBREW);
  await dlg.getByRole('button', { name: 'Import' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText(/Imported Brewed Test/)).toBeVisible();
  // Import jumps straight to the players step for that script.
  await page.getByRole('button', { name: '5 unnamed', exact: true }).click();
  await page.getByRole('button', { name: 'Next: choose characters for 5' }).click();
  await expect(page.locator('.char-pick', { hasText: 'Baker' })).toBeVisible();
  // Back to the script list: the custom script is there and removable.
  await page.locator('.stepper').getByRole('button', { name: /Script/ }).click();
  const card = page.locator('.script-card', { hasText: 'Brewed Test' });
  await expect(card).toContainText('1 homebrew');
  await card.getByRole('button', { name: /Remove/ }).click();
  await expect(card).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.script-card', { hasText: 'Brewed Test' })).toBeVisible();
  // The homebrew character shows up in the library.
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Scripts & characters/ }).click();
  await page.getByRole('button', { name: /Brewed Test/ }).click();
  await expect(page.getByText('Baker').first()).toBeVisible();
  errs.expectNone();
});

test('custom script: from a file', async ({ page }) => {
  const errs = watchErrors(page);
  const dlg = await openImport(page);
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: /File/ }).click();
  await (await chooser).setFiles({ name: 'script.json', mimeType: 'application/json', buffer: Buffer.from(HOMEBREW) });
  await expect(page.getByText(/Imported Brewed Test/)).toBeVisible();
  await expect(page.getByRole('button', { name: '5 unnamed', exact: true })).toBeVisible();
  errs.expectNone();
});

test('custom script: malformed input gives a friendly error', async ({ page }) => {
  const errs = watchErrors(page);
  const dlg = await openImport(page);
  const box = dlg.locator('textarea');
  for (const bad of ['{"id": "_meta", "name": ', '{"name": "nope"}', '[{"id":"_meta"}, "notacharacter"]', 'hello', '[1, 2, 3, 4, 5]']) {
    await box.fill(bad);
    await dlg.getByRole('button', { name: 'Import' }).click();
    await expect(dlg.locator('.hint.warn')).toBeVisible();
    await expect(dlg.locator('.hint.warn')).not.toContainText(/undefined|TypeError|Unexpected token|JSON\.parse/);
    await expect(dlg).toBeVisible();
  }
  // A broken file too.
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: /File/ }).click();
  await (await chooser).setFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
  await expect(dlg.locator('.hint.warn')).toContainText(/not valid JSON/);
  errs.expectNone();
});

// ---------------------------------------------------------------------------
// Secrets: the public town square and the Spy's look at the grimoire

test('town square shows no secret information', async ({ page }) => {
  const errs = watchErrors(page);
  const g = tb7((d) => {
    d.seats[0].reminders.push({ id: 'r1', source: 'imp', label: 'Dead' });
    d.seats[4].reminders.push({ id: 'r2', source: 'monk', label: 'Safe' });
  });
  await seedGame(page, g);
  // Add a traveller: travellers are public.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Add a traveller/ }).click();
  const dlg = page.getByRole('dialog', { name: 'A traveller arrives' });
  await dlg.getByPlaceholder('Name').fill('Tess');
  await dlg.getByRole('button', { name: /Choose the traveller character/ }).click();
  await page.getByRole('dialog', { name: 'Traveller' }).getByRole('button', { name: /Scapegoat/ }).click();
  await dlg.getByRole('button', { name: 'Seat the traveller' }).click();

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Town square/ }).click();
  const town = page.locator('.town');
  await expect(town).toBeVisible();
  for (const n of ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Tess']) await expect(town.getByText(n, { exact: true })).toBeVisible();
  const text = (await town.innerText()).toLowerCase();
  for (const secret of ['imp', 'spy', 'empath', 'drunk', 'soldier', 'monk', 'chef', 'slayer', 'washerwoman', 'librarian', 'mayor', 'safe']) {
    expect(text, `town square mentions ${secret}`).not.toContain(secret);
  }
  // No character art except the traveller's; no reminder tokens or bluffs.
  const imgs = await town.locator('img').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
  expect(imgs.every((s) => /scapegoat/i.test(s)), imgs.join()).toBe(true);
  await expect(town.locator('.grim-reminder, .center-bluffs, .token, .perceived')).toHaveCount(0);
  // Nothing of the grimoire is visible under the town square.
  const covered = await page.evaluate(() => {
    const r = document.querySelector('.grim-seat')!.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top?.closest('.town');
  });
  expect(covered).toBe(true);
  // Back closes the town square, not the game.
  await page.goBack();
  await expect(town).toBeHidden();
  await expect(page.locator('.grim-seat')).toHaveCount(8);
  errs.expectNone();
});

test("the Spy's look at the grimoire doesn't show the demon bluffs", async ({ page }) => {
  const errs = watchErrors(page);
  await seedGame(page, tb7());
  // Bluffs are shown to the storyteller in the circle during setup…
  await expect(page.locator('.center-bluffs')).toBeVisible();
  await beginFirstNight(page);
  await page.getByRole('button', { name: 'Night order' }).click();
  await page.locator('.night-row', { hasText: 'Spy' }).click();
  await expect(page.locator('.step-hero h3')).toHaveText('Spy');
  // …but not while the Spy is looking at it.
  await expect(page.locator('.center-bluffs')).toHaveCount(0);
  await expect(page.locator('.grim-wrap')).not.toContainText(/Washerwoman|Librarian|Mayor/);
  // Moving on brings them back for the storyteller.
  await page.getByRole('button', { name: 'Next step' }).click();
  await expect(page.locator('.step-hero h3')).not.toHaveText('Spy');
  await expect(page.locator('.center-bluffs')).toBeVisible();
  errs.expectNone();
});

// ---------------------------------------------------------------------------
// Layout

function names(n: number) {
  return Array.from({ length: n }, (_, i) => `Pl${i + 1}`);
}

async function checkCircle(page: Page, n: number) {
  await expect(page.locator('.grim-seat')).toHaveCount(n);
  await page.waitForTimeout(150);
  const boxes = await page.locator('.grim-seat').evaluateAll((els) =>
    els.map((e) => {
      const t = (e.querySelector('.grim-token') ?? e).getBoundingClientRect();
      const r = e.getBoundingClientRect();
      return { x: t.x, y: t.y, w: t.width, h: t.height, bw: r.width, bh: r.height };
    }),
  );
  // Tap targets.
  for (const b of boxes) {
    expect(b.bw, 'seat tap target width').toBeGreaterThanOrEqual(40);
    expect(b.bh, 'seat tap target height').toBeGreaterThanOrEqual(40);
  }
  // Tokens (discs) never overlap each other.
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const d = Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2));
      expect(d, `seats ${i + 1} and ${j + 1} overlap (${n} seats)`).toBeGreaterThanOrEqual((a.w + b.w) / 2 - 1);
    }
  // Seats stay inside the circle area, clear of the top bar and dock.
  const area = (await page.locator('.grim-wrap').boundingBox())!;
  for (const b of boxes) {
    expect(b.x).toBeGreaterThanOrEqual(area.x - 1);
    expect(b.y).toBeGreaterThanOrEqual(area.y - 1);
    expect(b.x + b.w).toBeLessThanOrEqual(area.x + area.width + 1);
    expect(b.y + b.h).toBeLessThanOrEqual(area.y + area.height + 1);
  }
  // No horizontal scrolling.
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(sw).toBeLessThanOrEqual(0);
}

for (const n of [5, 10, 15, 20]) {
  test(`layout: ${n} seats don't overlap and are tappable`, async ({ page }) => {
    const errs = watchErrors(page);
    const seats = names(n).map((p) => [p, null] as [string, null]);
    await seedGame(page, buildGame('tb', seats));
    await checkCircle(page, n);
    // Top-bar buttons don't overlap each other.
    const top = await page.locator('.game-top button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width, y: r.y, h: r.height })));
    for (let i = 1; i < top.length; i++) expect(top[i].x).toBeGreaterThanOrEqual(top[i - 1].x + top[i - 1].w - 1);
    errs.expectNone();
  });
}

test('layout: landscape phone keeps the circle and the dock usable', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone only');
  const errs = watchErrors(page);
  await page.setViewportSize({ width: 915, height: 412 });
  await seedGame(page, tb7());
  await checkCircle(page, 7);
  const dock = (await page.locator('.dock').boundingBox())!;
  const circle = (await page.locator('.grim-wrap').boundingBox())!;
  expect(dock.height).toBeGreaterThan(100);
  expect(circle.height).toBeGreaterThan(200);
  // Dock and circle side by side or stacked, but never on top of each other.
  const ox = Math.min(dock.x + dock.width, circle.x + circle.width) - Math.max(dock.x, circle.x);
  const oy = Math.min(dock.y + dock.height, circle.y + circle.height) - Math.max(dock.y, circle.y);
  expect(ox > 2 && oy > 2).toBe(false);
  await expect(page.getByRole('button', { name: /Begin the first night/ })).toBeInViewport();
  await page.getByRole('button', { name: /^Cat/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  errs.expectNone();
});

test('layout: no horizontal scrolling on home, wizard and library', async ({ page }) => {
  await seedApp(page, {});
  const noScroll = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await noScroll();
  await page.getByRole('button', { name: /New game/ }).first().click();
  await noScroll();
  await page.getByRole('button', { name: /Sects & Violets/ }).first().click();
  await page.getByRole('button', { name: '15 unnamed' }).click();
  await noScroll();
  await page.getByRole('button', { name: 'Next: choose characters for 15' }).click();
  await noScroll();
  await page.goto('./');
  await page.getByRole('button', { name: /Scripts & characters/ }).click();
  await page.getByRole('button', { name: /All characters/ }).click();
  await noScroll();
});

// ---------------------------------------------------------------------------
// PWA

test('pwa: the manifest is valid and its icons exist', async ({ page, request }) => {
  await page.goto('./');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m.name).toBeTruthy();
  expect(m.short_name).toBeTruthy();
  expect(['standalone', 'fullscreen']).toContain(m.display);
  expect(m.start_url).toBeTruthy();
  const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
  expect(sizes).toContain('192x192');
  expect(sizes).toContain('512x512');
  for (const icon of m.icons) {
    const r = await request.get(new URL(icon.src, res.url()).toString());
    expect(r.ok(), icon.src).toBe(true);
  }
});

test('pwa: the service worker installs and the app opens offline', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'phone', 'once is enough');
  await page.goto('./');
  await expect(page.getByRole('button', { name: /New game/ }).first()).toBeVisible();
  // The app only self-registers over https; register it by hand on localhost.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
  });
  // Load once under the worker so it caches everything the app needs.
  await page.reload();
  await expect(page.getByRole('button', { name: /New game/ }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.getByRole('button', { name: /Scripts & characters/ }).click();
  await page.waitForTimeout(500);
  await context.setOffline(true);
  await page.reload();
  // The reload lands back in the library (the tab remembers its route).
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByRole('button', { name: /Trouble Brewing/ }).first().click();
  await page.getByRole('button', { name: '5 unnamed', exact: true }).click();
  await expect(page.getByText(/^5 players/)).toBeVisible();
  await context.setOffline(false);
});

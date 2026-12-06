// Every character, through the real UI: setup, two nights and two days with
// the character in play. A storyteller-shaped robot clicks through each step
// (picking legal targets when a step needs them) and we assert that nothing
// throws, no step gets stuck, and no panel shows "undefined"/"NaN".
//
// Runs on the phone project only (it's long). Filter one character with:
//   npx playwright test e2e/sweep.spec.ts -g "sweep: Fang Gu"
import { test, expect, type Page } from '@playwright/test';
import { BUILTIN_SCRIPTS, OFFICIAL, parseScript } from '../src/engine/data';
import { createGame, setCharacter, update } from '../src/engine/game';
import type { Character, Game, Script } from '../src/engine/types';
import { seedGame, watchErrors } from './helpers';

const SL = BUILTIN_SCRIPTS.find((s) => s.id === 'salt-and-lantern')!;
const FILL_TOWN = ['washerwoman', 'chef', 'empath', 'monk', 'soldier', 'investigator', 'slayer'];

type Entry = { c: Character; homebrew: boolean };
const ENTRIES: Entry[] = [
  ...Object.values(OFFICIAL).map((c) => ({ c, homebrew: false })),
  ...SL.homebrew.map((c) => ({ c, homebrew: true })),
];

/** Seven players + the character under test, in a sensible spot. */
export function sweepGame({ c, homebrew }: Entry): Game {
  const team = c.team;
  const demon = team === 'demon' ? c.id : 'imp';
  const minion = team === 'minion' ? c.id : 'poisoner';
  const town = FILL_TOWN.filter((t) => t !== c.id);
  // Clockwise: tested character first so it has two real neighbours.
  const seats: string[] = [];
  if (team === 'townsfolk' || team === 'outsider') seats.push(c.id);
  seats.push(town[0], minion === c.id ? minion : town[1], town[2]);
  seats.push(demon, town[3]);
  if (minion !== c.id) seats.push(minion);
  while (seats.length < 8) seats.push(town.find((t) => !seats.includes(t))!);
  if (team === 'minion' && !seats.includes(c.id)) seats[0] = c.id;
  const isTrav = team === 'traveller';
  const fabled = team === 'fabled' || team === 'loric';
  const ids = [...new Set([...seats, c.id])];
  const script: Script = homebrew
    ? { ...SL, characters: [...new Set([...SL.characters, ...ids])] }
    : { ...parseScript([{ id: '_meta', name: `Sweep ${c.name}` }, ...ids], 'sweep'), id: 'sweep' };
  const names = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy'];
  let g = createGame(script, names.slice(0, seats.length + (isTrav ? 1 : 0)));
  g = update(g, (d) => {
    seats.forEach((id, i) => setCharacter(d, d.seats[i].id, id));
    if (isTrav) {
      const s = d.seats[seats.length];
      s.isTraveller = true;
      setCharacter(d, s.id, c.id);
    }
    if (fabled) d.fabled.push(c.id);
  });
  return g;
}

// ---------------------------------------------------------------------------
// The robot storyteller

const dock = (page: Page) => page.locator('.dock');
const title = (page: Page) => page.locator('.dock h3').first();

async function noGarbage(page: Page, where: string) {
  const text = await dock(page).innerText().catch(() => '');
  expect(text, `${where}: panel shows garbage`).not.toMatch(/\bundefined\b|\bNaN\b|\[object |\bnull\b/);
}

async function closeOverlays(page: Page) {
  for (let i = 0; i < 4; i++) {
    const card = page.locator('.showcard, .handout');
    const dlg = page.getByRole('dialog');
    if (!(await card.count()) && !(await dlg.count())) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
  }
}

/** Do whatever a step needs so Done becomes available. */
async function satisfyStep(page: Page) {
  const done = page.locator('.dock-foot .btn.primary').last();
  if (await done.isEnabled().catch(() => false)) return;
  // Characters to choose in the dock.
  const chars = dock(page).locator('.char-pick');
  if (await chars.count()) {
    for (let i = 0; i < Math.min(await chars.count(), 6) && !(await done.isEnabled()); i++) {
      const op = await chars.nth(i).evaluate((e) => getComputedStyle(e).opacity);
      if (op === '1') await chars.nth(i).click();
    }
  }
  // Players to choose in the circle.
  const seats = page.locator('.grim-seat:not(.disabled):not(.selected)');
  for (let i = 0; i < 4 && !(await done.isEnabled()); i++) {
    const n = await seats.count();
    if (!n) break;
    await seats.nth(i % n).click();
    // Not in pick mode: the tap opened the seat sheet instead.
    if (await page.getByRole('dialog').count()) {
      await closeOverlays(page);
      break;
    }
  }
  // Yes/no style choices.
  const seg = dock(page).locator('.segmented button');
  if (!(await done.isEnabled()) && (await seg.count())) await seg.first().click();
}

async function runNight(page: Page, label: string) {
  const seen = new Map<string, number>();
  for (let i = 0; i < 80; i++) {
    await closeOverlays(page);
    const t = ((await title(page).textContent()) ?? '').trim();
    if (process.env.SWEEP_DEBUG) console.log(label, i, t);
    seen.set(t, (seen.get(t) ?? 0) + 1);
    expect(seen.get(t)!, `${label}: stuck on "${t}"`).toBeLessThan(6);
    await noGarbage(page, `${label} / ${t}`);
    if (t === 'Dusk') {
      await page.getByRole('button', { name: /Everyone is asleep/ }).click();
      continue;
    }
    if (t === 'Dawn') {
      await page.getByRole('button', { name: /Wake the town/ }).click();
      return;
    }
    if (await page.locator('.over-dock, .game-over').count()) return;
    await satisfyStep(page);
    const done = page.locator('.dock-foot .btn.primary').last();
    if (await done.isEnabled().catch(() => false)) await done.click();
    else await page.locator('.dock-foot .btn', { hasText: 'Skip' }).click();
  }
  throw new Error(`${label}: never reached dawn`);
}

async function gameOver(page: Page) {
  return (await page.getByText(/wins!?$|Good wins|Evil wins/).count()) > 0 && !(await page.getByRole('button', { name: /End the day/ }).count());
}

async function runDay(page: Page, nominator: string, nominee: string, executeIt: boolean, label: string) {
  if (await gameOver(page)) return false;
  await noGarbage(page, `${label} start`);
  const nominate = page.getByRole('button', { name: /New nomination/ });
  if (await nominate.isVisible().catch(() => false)) {
    await nominate.click();
    await page.getByRole('button', { name: new RegExp(`^${nominator}(,|$)`) }).click();
    await page.getByRole('button', { name: new RegExp(`^${nominee}(,|$)`) }).click();
    await closeOverlays(page);
    const count = page.getByRole('button', { name: /Count the votes/ });
    if (await count.isVisible().catch(() => false)) {
      await count.click();
      for (let i = 0; i < 20; i++) {
        if (!(await page.locator('.sweep-name').isVisible().catch(() => false))) break;
        await page.getByRole('button', { name: executeIt ? /Hand up/ : /Hand down/ }).click();
      }
      await page.getByRole('button', { name: /Record the vote|Stop here and record/ }).click();
    }
    await closeOverlays(page);
    await noGarbage(page, `${label} after vote`);
    const ex = page.getByRole('button', { name: /^Execute / });
    if (executeIt && (await ex.isVisible().catch(() => false))) await ex.click();
    await closeOverlays(page);
  }
  if (await gameOver(page)) return false;
  await noGarbage(page, `${label} end`);
  await page.getByRole('button', { name: /End the day/ }).click();
  await page.getByRole('button', { name: /Night falls/ }).click();
  return true;
}

async function runSetup(page: Page) {
  // Every setup task: accept the suggestion, or pick something legal.
  for (let i = 0; i < 8; i++) {
    const open = page.locator('.step-btn:not([disabled])').filter({ has: page.locator('.check-step:not(.done)') }).filter({ hasNotText: /Hand out/ });
    if (!(await open.count())) break;
    await open.first().click();
    const sheet = page.getByRole('dialog');
    const setUp = sheet.getByRole('button', { name: /Set up/ });
    if (!(await setUp.isEnabled().catch(() => false))) {
      const picks = sheet.locator('.player-pick:not([disabled]), .char-pick');
      for (let k = 0; k < 3 && !(await setUp.isEnabled()); k++) if ((await picks.count()) > k) await picks.nth(k).click();
    }
    if (await setUp.isEnabled().catch(() => false)) await setUp.click();
    else await page.keyboard.press('Escape');
    await closeOverlays(page);
  }
  await noGarbage(page, 'setup');
  await page.getByText('Begin the first night').click();
  const anyway = page.getByText('Start the night');
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
}

for (const e of ENTRIES) {
  test(`sweep: ${e.c.name} (${e.c.team})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'phone only');
    const errs = watchErrors(page);
    const g = sweepGame(e);
    await seedGame(page, g);
    const me = g.seats.find((s) => s.character === e.c.id);
    // The seat sheet / reference renders.
    if (me) {
      await page.getByRole('button', { name: new RegExp(`^${me.name}(,|$)`) }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      const txt = await page.getByRole('dialog').innerText();
      expect(txt).not.toMatch(/\bundefined\b|\bNaN\b/);
      await closeOverlays(page);
    }
    await runSetup(page);
    await runNight(page, 'night 1');
    const other = g.seats.find((s) => s !== me && !s.isTraveller)!.name;
    const subject = me?.name ?? g.seats[0].name;
    if (await runDay(page, subject, other, false, 'day 1')) {
      await runNight(page, 'night 2');
      if (await runDay(page, other, subject, true, 'day 2')) await runNight(page, 'night 3');
    }
    errs.expectNone();
  });
}

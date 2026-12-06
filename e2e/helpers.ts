// Shared helpers for the end-to-end suite.
//
// Two ways into a game:
//  - newGameViaUI(): click through Home → New game like a real storyteller.
//  - seedGame(): build the grimoire with the real engine in Node and load the
//    app straight into it (fast, deterministic: exact seats and characters).
import { expect, type Page } from '@playwright/test';
import { BUILTIN_SCRIPTS } from '../src/engine/data';
import { createGame, setCharacter, update } from '../src/engine/game';
import type { Game } from '../src/engine/types';

export type ScriptId = 'tb' | 'bmr' | 'sv' | 'salt-and-lantern';

/** Collect uncaught page errors / console errors; assert none at the end. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|icons\//.test(m.text())) errors.push(m.text());
  });
  return {
    errors,
    expectNone: () => expect(errors, errors.join('\n')).toEqual([]),
  };
}

/**
 * Seats: [name, characterId] pairs in clockwise order.
 * `tweak` can adjust the game before it's loaded (perceived, bluffs, memory…).
 */
export function buildGame(script: ScriptId, seats: [string, string | null][], tweak?: (d: Game) => void): Game {
  const s = BUILTIN_SCRIPTS.find((x) => x.id === script)!;
  let g = createGame(s, seats.map(([n]) => n));
  g = update(g, (d) => {
    seats.forEach(([, c], i) => c && setCharacter(d, d.seats[i].id, c));
    tweak?.(d);
  });
  return g;
}

/** Load the app with `game` as the open game, on the game screen. */
export async function seedGame(page: Page, game: Game, settings: Record<string, unknown> = {}) {
  const persisted = {
    games: { [game.id]: game },
    currentId: game.id,
    scripts: [],
    names: game.seats.map((s) => s.name),
    settings: { sound: false, haptics: false, keepAwake: false, showSolutions: true, bigTokens: false, ...settings },
  };
  await page.addInitScript(
    ([state]) => {
      if (sessionStorage.getItem('e2e.seeded')) return; // keep state across reloads
      sessionStorage.setItem('e2e.seeded', '1');
      localStorage.setItem('grimoire.v2', state);
      sessionStorage.setItem('grimoire.route', 'game');
    },
    [JSON.stringify(persisted)],
  );
  await page.goto('./');
  await expect(page.locator('.grim-seat').first()).toBeVisible();
}

/** Read the persisted app state (waits for the debounced save). */
export async function savedGame(page: Page): Promise<Game> {
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('grimoire.v2')!);
    return p.games[p.currentId];
  });
}

export const seat = (page: Page, name: string) => page.locator('.grim-seat', { hasText: name }).first();

/** Click through Home → New game with N unnamed players and a random bag. */
export async function newGameViaUI(page: Page, script: string, players: number) {
  await page.goto('./');
  await page.getByRole('button', { name: /New game/ }).first().click();
  await page.getByText(script, { exact: false }).first().click();
  await page.getByText(`${players} unnamed`).click();
  await page.getByText(/Next: choose characters/).click();
}

/** Click "Begin the first night", confirming if the app warns. */
export async function beginFirstNight(page: Page) {
  await page.getByText('Begin the first night').click();
  const anyway = page.getByText('Start the night');
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
}

/**
 * Load the app with arbitrary persisted state (several games, custom scripts,
 * names, settings). `route` is the tab's remembered route ('home' by default).
 */
export async function seedApp(
  page: Page,
  state: { games?: Game[]; currentId?: string | null; names?: string[]; settings?: Record<string, unknown>; scripts?: unknown[] },
  route: 'home' | 'game' | 'library' = 'home',
) {
  const persisted = {
    games: Object.fromEntries((state.games ?? []).map((g) => [g.id, g])),
    currentId: state.currentId ?? null,
    scripts: state.scripts ?? [],
    names: state.names ?? [],
    settings: { sound: false, haptics: false, keepAwake: false, showSolutions: true, bigTokens: false, ...state.settings },
  };
  await page.addInitScript(
    ([s, r]) => {
      if (sessionStorage.getItem('e2e.seeded')) return; // keep state across reloads
      sessionStorage.setItem('e2e.seeded', '1');
      localStorage.setItem('grimoire.v2', s);
      sessionStorage.setItem('grimoire.route', r);
    },
    [JSON.stringify(persisted), route] as const,
  );
  await page.goto('./');
}

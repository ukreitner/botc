// App state: saved games, the active game with undo/redo, custom scripts,
// remembered player names, and settings. Persisted to localStorage.
import { create } from 'zustand';
import type { Game, Script } from './engine/types';

const KEY = 'grimoire.v2';

export interface Settings {
  sound: boolean;
  haptics: boolean;
  keepAwake: boolean;
  /** Show computed answers in the night panel. */
  showSolutions: boolean;
  /** Larger tokens & text for dim rooms. */
  bigTokens: boolean;
}

interface Persisted {
  games: Record<string, Game>;
  currentId: string | null;
  scripts: Script[];
  /** Recently used player names, most recent first. */
  names: string[];
  settings: Settings;
}

export interface AppState extends Persisted {
  past: Game[];
  future: Game[];
  /** Replace the current game (undoable). */
  commit: (next: Game, opts?: { undoable?: boolean }) => void;
  undo: () => void;
  redo: () => void;
  openGame: (id: string | null) => void;
  saveNewGame: (g: Game) => void;
  deleteGame: (id: string) => void;
  addScript: (s: Script) => void;
  removeScript: (id: string) => void;
  rememberNames: (names: string[]) => void;
  setSettings: (s: Partial<Settings>) => void;
}

const DEFAULT_SETTINGS: Settings = { sound: true, haptics: true, keepAwake: true, showSolutions: true, bigTokens: false };

function load(): Persisted {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Persisted;
      return { ...p, settings: { ...DEFAULT_SETTINGS, ...p.settings } };
    }
  } catch {
    /* ignore corrupt storage */
  }
  return { games: {}, currentId: null, scripts: [], names: [], settings: DEFAULT_SETTINGS };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist(s: Persisted) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const { games, currentId, scripts, names, settings } = s;
      localStorage.setItem(KEY, JSON.stringify({ games, currentId, scripts, names, settings }));
    } catch (e) {
      console.error('save failed', e);
    }
  }, 150);
}

const MAX_UNDO = 300;

export const useApp = create<AppState>((set, get) => ({
  ...load(),
  past: [],
  future: [],
  commit: (next, opts) => {
    const { currentId, games, past } = get();
    if (!currentId) return;
    const prev = games[currentId];
    const undoable = opts?.undoable ?? true;
    set({
      games: { ...games, [currentId]: next },
      past: undoable && prev ? [...past.slice(-MAX_UNDO), prev] : past,
      future: undoable ? [] : get().future,
    });
  },
  undo: () => {
    const { past, future, currentId, games } = get();
    if (!currentId || !past.length) return;
    const prev = past[past.length - 1];
    set({ games: { ...games, [currentId]: prev }, past: past.slice(0, -1), future: [games[currentId], ...future] });
  },
  redo: () => {
    const { past, future, currentId, games } = get();
    if (!currentId || !future.length) return;
    const [next, ...rest] = future;
    set({ games: { ...games, [currentId]: next }, past: [...past, games[currentId]], future: rest });
  },
  openGame: (id) => set({ currentId: id, past: [], future: [] }),
  saveNewGame: (g) => set({ games: { ...get().games, [g.id]: g }, currentId: g.id, past: [], future: [] }),
  deleteGame: (id) => {
    const games = { ...get().games };
    delete games[id];
    set({ games, currentId: get().currentId === id ? null : get().currentId });
  },
  addScript: (s) => set({ scripts: [...get().scripts.filter((x) => x.id !== s.id), s] }),
  removeScript: (id) => set({ scripts: get().scripts.filter((x) => x.id !== id) }),
  rememberNames: (names) => {
    // Placeholder names ("Player 3") are not worth remembering.
    const clean = names.map((n) => n.trim()).filter((n) => n && !/^Player \d+$/i.test(n));
    const merged = [...new Set([...clean, ...get().names])].slice(0, 60);
    set({ names: merged });
  },
  setSettings: (s) => set({ settings: { ...get().settings, ...s } }),
}));

useApp.subscribe((s) => persist(s));

export function useGame(): Game | null {
  return useApp((s) => (s.currentId ? s.games[s.currentId] ?? null : null));
}

/** Imperative access for event handlers. */
export function currentGame(): Game | null {
  const s = useApp.getState();
  return s.currentId ? s.games[s.currentId] ?? null : null;
}

export function commit(next: Game, opts?: { undoable?: boolean }) {
  useApp.getState().commit(next, opts);
}

// Ask the browser not to evict our storage (iOS Safari especially).
if (typeof navigator !== 'undefined' && navigator.storage?.persist) navigator.storage.persist().catch(() => {});

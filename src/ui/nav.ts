// Tiny navigation layer: a route plus a stack of overlays (sheets, cards).
// The hardware/browser Back button closes the top overlay first, then
// returns to the home screen — never exits mid-game by accident.
import { create } from 'zustand';
import { useEffect } from 'react';
import type { Script } from '../engine/types';

export type Route = 'home' | 'new' | 'game' | 'library';

interface Overlay {
  id: string;
  close: () => void;
  /** Back / Escape can't close it (the hand-out: players hold the phone). */
  locked?: boolean;
}

interface NavState {
  route: Route;
  overlays: Overlay[];
  go: (r: Route) => void;
  /** Start the new-game wizard at the characters step with this script and these players. */
  newGamePreset: { script: Script; names: string[] } | null;
}

// Remember the route for this tab, so a reload (or the OS killing the tab)
// lands back in the game instead of on the home screen.
const ROUTE_KEY = 'grimoire.route';
function saveRoute(r: Route) {
  try {
    sessionStorage.setItem(ROUTE_KEY, r);
  } catch {
    /* ignore */
  }
}
function savedRoute(): Route {
  try {
    const r = sessionStorage.getItem(ROUTE_KEY);
    return r === 'game' || r === 'library' ? r : 'home';
  } catch {
    return 'home';
  }
}

export const useNav = create<NavState>((set) => ({
  route: typeof window !== 'undefined' ? savedRoute() : 'home',
  overlays: [],
  newGamePreset: null,
  go: (route) => {
    set({ route });
    saveRoute(route);
    if (route !== 'home') history.pushState({ route }, '');
  },
}));

let ignorePop = 0;

if (typeof window !== 'undefined') {
  history.replaceState({ route: 'home' }, '');
  const r = useNav.getState().route;
  if (r !== 'home') history.pushState({ route: r }, '');
  window.addEventListener('popstate', () => {
    if (ignorePop > 0) {
      ignorePop--;
      return;
    }
    const { overlays, route } = useNav.getState();
    if (overlays.length) {
      const top = overlays[overlays.length - 1];
      if (top.locked) {
        // Put the entry back: only the overlay's own control may close it.
        history.pushState({ overlay: top.id }, '');
        return;
      }
      useNav.setState({ overlays: overlays.slice(0, -1) });
      top.close();
      return;
    }
    if (route !== 'home') {
      useNav.setState({ route: 'home' });
      saveRoute('home');
    }
  });
  // Escape (keyboards, tablets with covers) closes the top overlay, like Back,
  // but never leaves a screen.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const { overlays } = useNav.getState();
    const top = overlays[overlays.length - 1];
    if (!top || top.locked) return;
    e.preventDefault();
    history.back();
  });
}

/**
 * Register an open overlay so Back closes it. Call while mounted:
 * useOverlay(open, onClose).
 */
export function useOverlay(open: boolean, onClose: () => void, opts?: { locked?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const id = Math.random().toString(36).slice(2);
    let closedByBack = false;
    const entry: Overlay = {
      id,
      locked: opts?.locked,
      close: () => {
        closedByBack = true;
        onClose();
      },
    };
    useNav.setState((s) => ({ overlays: [...s.overlays, entry] }));
    history.pushState({ overlay: id }, '');
    return () => {
      const still = useNav.getState().overlays.some((o) => o.id === id);
      if (still) {
        useNav.setState((s) => ({ overlays: s.overlays.filter((o) => o.id !== id) }));
        if (!closedByBack) {
          // Closed from the UI: drop our history entry without triggering a close.
          ignorePop++;
          history.back();
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

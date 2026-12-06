// Tiny navigation layer: a route plus a stack of overlays (sheets, cards).
// The hardware/browser Back button closes the top overlay first, then
// returns to the home screen — never exits mid-game by accident.
import { create } from 'zustand';
import { useEffect } from 'react';

export type Route = 'home' | 'new' | 'game' | 'library';

interface Overlay {
  id: string;
  close: () => void;
}

interface NavState {
  route: Route;
  overlays: Overlay[];
  go: (r: Route) => void;
}

export const useNav = create<NavState>((set) => ({
  route: 'home',
  overlays: [],
  go: (route) => {
    set({ route });
    if (route !== 'home') history.pushState({ route }, '');
  },
}));

let ignorePop = 0;

if (typeof window !== 'undefined') {
  history.replaceState({ route: 'home' }, '');
  window.addEventListener('popstate', () => {
    if (ignorePop > 0) {
      ignorePop--;
      return;
    }
    const { overlays, route } = useNav.getState();
    if (overlays.length) {
      const top = overlays[overlays.length - 1];
      useNav.setState({ overlays: overlays.slice(0, -1) });
      top.close();
      return;
    }
    if (route !== 'home') useNav.setState({ route: 'home' });
  });
}

/**
 * Register an open overlay so Back closes it. Call while mounted:
 * useOverlay(open, onClose).
 */
export function useOverlay(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const id = Math.random().toString(36).slice(2);
    let closedByBack = false;
    const entry: Overlay = {
      id,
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

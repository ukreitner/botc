// Transient UI state for the game screen (not persisted, not undoable).
import { create } from 'zustand';
import type { Card, Seat } from '../engine/types';

export interface PickState {
  key: string; // which panel owns the pick
  max: number;
  selected: string[];
  /** reason a seat can't be picked, or null */
  filter?: (s: Seat, picked: string[]) => string | null;
  prompt?: string;
}

export interface VoteState {
  nominationId: string;
  /** seat ids with hands up */
  hands: string[];
  /** index into the clockwise voting order (for the sweep) */
  cursor: number;
  order: string[];
}

export interface ShowCardState {
  card: Card;
  /** Who it's shown to (for the night log / Smuggler replays). */
  seatId?: string;
  stepId?: string;
}

interface GameUI {
  pick: PickState | null;
  vote: VoteState | null;
  seatSheet: string | null;
  card: ShowCardState | null;
  /** Seat whose night step is current (glows). */
  acting: string | null;
  /** A player is looking at the grimoire (Spy, Widow): hide what isn't in it, e.g. the bluffs. */
  playerViewing: boolean;
  /** Hints raised when the last vote closed (Vizier, Organ Grinder, Bureaucrat...). */
  afterVote: import('../rules/types').Hint[] | null;
  dockOpen: boolean;
  setPick: (p: PickState | null) => void;
  togglePick: (seatId: string) => string | null;
  setVote: (v: VoteState | null) => void;
  openSeat: (id: string | null) => void;
  showCard: (c: ShowCardState | null) => void;
  setDockOpen: (o: boolean) => void;
}

// A vote in progress survives a reload (the phone locks, the tab is killed).
const VOTE_KEY = 'grimoire.vote';
function savedVote(): VoteState | null {
  try {
    return JSON.parse(sessionStorage.getItem(VOTE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export const useGameUI = create<GameUI>((set, get) => ({
  pick: null,
  vote: typeof window !== 'undefined' ? savedVote() : null,
  seatSheet: null,
  card: null,
  acting: null,
  playerViewing: false,
  afterVote: null,
  dockOpen: true,
  setPick: (pick) => set({ pick }),
  togglePick: (seatId) => {
    const p = get().pick;
    if (!p) return null;
    if (p.selected.includes(seatId)) {
      set({ pick: { ...p, selected: p.selected.filter((x) => x !== seatId) } });
      return null;
    }
    if (p.max === 1) {
      set({ pick: { ...p, selected: [seatId] } });
      return null;
    }
    if (p.selected.length >= p.max) {
      // replace the oldest pick
      set({ pick: { ...p, selected: [...p.selected.slice(1), seatId] } });
      return null;
    }
    set({ pick: { ...p, selected: [...p.selected, seatId] } });
    return null;
  },
  setVote: (vote) => set({ vote }),
  openSeat: (seatSheet) => set({ seatSheet }),
  showCard: (card) => set({ card }),
  setDockOpen: (dockOpen) => set({ dockOpen }),
}));

if (typeof window !== 'undefined')
  useGameUI.subscribe((s, prev) => {
    if (s.vote === prev.vote) return;
    try {
      if (s.vote) sessionStorage.setItem(VOTE_KEY, JSON.stringify(s.vote));
      else sessionStorage.removeItem(VOTE_KEY);
    } catch {
      /* ignore */
    }
  });

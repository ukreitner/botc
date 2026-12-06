// Haptics, sounds and screen wake lock.
import { useApp } from '../store';

export function buzz(pattern: number | number[] = 12) {
  if (!useApp.getState().settings.haptics) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (!useApp.getState().settings.sound) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** A soft synthesized bell. `low` for dusk, high for dawn. */
export function bell(kind: 'dusk' | 'dawn' | 'tick' | 'death' = 'dawn') {
  const a = audio();
  if (!a) return;
  const base = kind === 'dusk' ? 196 : kind === 'death' ? 110 : kind === 'tick' ? 880 : 392;
  const dur = kind === 'tick' ? 0.25 : 2.6;
  const t = a.currentTime;
  const master = a.createGain();
  master.gain.setValueAtTime(0.0001, t);
  master.gain.exponentialRampToValueAtTime(kind === 'tick' ? 0.12 : 0.22, t + 0.01);
  master.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  master.connect(a.destination);
  for (const [mult, gain] of [
    [1, 1],
    [2.76, 0.4],
    [5.4, 0.18],
    [8.9, 0.07],
  ] as const) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = 'sine';
    o.frequency.value = base * mult;
    g.gain.value = gain;
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur);
  }
}

let lock: WakeLockSentinel | null = null;
export async function keepAwake(on: boolean) {
  try {
    if (on && !lock && 'wakeLock' in navigator) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => (lock = null));
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    /* denied / unsupported */
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && useApp.getState().settings.keepAwake && useApp.getState().currentId) void keepAwake(true);
  });
}

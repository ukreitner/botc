import { useApp, type Settings } from '../../store';
import { Sheet } from '../kit';

const ROWS: { key: keyof Settings; title: string; sub: string }[] = [
  { key: 'showSolutions', title: 'Show computed answers', sub: 'Night steps show the true answer (Empath number, Fortune Teller yes/no, ...).' },
  { key: 'sound', title: 'Bells', sub: 'A soft bell at dusk and dawn, and when time runs out.' },
  { key: 'haptics', title: 'Vibration', sub: 'Subtle feedback on taps and votes.' },
  { key: 'keepAwake', title: 'Keep screen on', sub: 'Stops the phone sleeping during a game.' },
  { key: 'bigTokens', title: 'Large tokens', sub: 'Bigger tokens and names for tablets and dim rooms.' },
];

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const settings = useApp((s) => s.settings);
  const set = useApp((s) => s.setSettings);
  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <div className="col" style={{ gap: 4 }}>
        {ROWS.map((r) => (
          <label key={r.key} className="list-item" style={{ cursor: 'pointer' }}>
            <div className="grow">
              <div className="title">{r.title}</div>
              <div className="small muted">{r.sub}</div>
            </div>
            <Toggle on={settings[r.key]} onChange={(v) => set({ [r.key]: v })} label={r.title} />
          </label>
        ))}
      </div>
    </Sheet>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

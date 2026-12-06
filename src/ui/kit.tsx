// Shared UI primitives: tokens, sheets, hints, toasts.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { X, AlertTriangle, Info, Scale, Trophy } from 'lucide-react';
import type { Character } from '../engine/types';
import { iconUrl } from '../engine/data';
import type { Hint } from '../rules/types';
import { useOverlay } from './nav';

/** Shared SVG defs (gradients, text arcs) — rendered once at the app root. */
export function SvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <radialGradient id="parch" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stopColor="#f7efd9" />
          <stop offset="70%" stopColor="#e3d3ad" />
          <stop offset="100%" stopColor="#bba67a" />
        </radialGradient>
        <radialGradient id="parch-dim" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stopColor="#8f8a80" />
          <stop offset="100%" stopColor="#57524a" />
        </radialGradient>
        <radialGradient id="remind" cx="50%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#fbf6ea" />
          <stop offset="100%" stopColor="#d9cba8" />
        </radialGradient>
        <path id="tokenArc" d="M 12 57 A 38 38 0 0 0 88 57" />
        <path id="remindArc" d="M 14 52 A 36 36 0 0 0 86 52" />
      </defs>
    </svg>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

const failed = new Set<string>();

export function CharArt({ c, size, dim }: { c: Character | undefined; size: number; dim?: boolean }) {
  const url = iconUrl(c);
  const [, bump] = useState(0);
  const err = !url || failed.has(url);
  const setErr = (_: boolean) => bump((x) => x + 1);
  if (!c) return null;
  if (!url || err)
    return (
      <div aria-hidden="true" className={`t-${c.team}`} style={{ width: size, height: size, display: 'grid', placeItems: 'center', fontFamily: 'var(--display)', fontWeight: 700, fontSize: size * 0.38, color: 'var(--team)', opacity: dim ? 0.6 : 1 }}>
        {initials(c.name)}
      </div>
    );
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      width={size}
      height={size}
      style={{ width: size, height: size, objectFit: 'contain', filter: dim ? 'grayscale(0.85) brightness(0.8)' : undefined }}
      onError={() => {
        failed.add(url);
        setErr(true);
      }}
    />
  );
}

/** A character token: parchment disc, art, curved name, team ring. */
export function Token({
  c,
  size = 64,
  dim,
  showName = true,
  ring,
  className,
}: {
  c: Character | undefined;
  size?: number;
  dim?: boolean;
  showName?: boolean;
  ring?: string;
  className?: string;
}) {
  const url = iconUrl(c);
  const [, bump] = useState(0);
  const err = !url || failed.has(url);
  const setErr = (_: boolean) => bump((x) => x + 1);
  const team = c?.team ?? 'townsfolk';
  const name = c?.name ?? '';
  const long = name.length > 13;
  return (
    // Decorative: whatever holds the token carries its accessible name.
    <svg aria-hidden="true" viewBox="0 0 100 100" width={size} height={size} className={`token t-${team} ${className ?? ''}`} style={{ display: 'block', overflow: 'visible' }}>
      <circle cx="50" cy="50" r="48" fill={dim ? 'url(#parch-dim)' : 'url(#parch)'} />
      <circle cx="50" cy="50" r="47.5" fill="none" stroke={ring ?? (c ? 'var(--team)' : 'rgba(255,255,255,.25)')} strokeWidth="3" opacity={dim ? 0.5 : 0.95} />
      {c && url && !err ? (
        <image
          href={url}
          x={showName ? 15 : 10}
          y={showName ? 5 : 10}
          width={showName ? 70 : 80}
          height={showName ? 70 : 80}
          preserveAspectRatio="xMidYMid meet"
          style={{ filter: dim ? 'grayscale(0.9)' : undefined }}
          onError={() => {
            if (url) failed.add(url);
            setErr(true);
          }}
        />
      ) : c && !showName ? (
        // No art: initials, unless the curved caption already names it.
        <text aria-hidden="true" x="50" y={showName ? 52 : 60} textAnchor="middle" fontFamily="Cinzel, serif" fontWeight="700" fontSize="30" fill="#3b2a16">
          {initials(name)}
        </text>
      ) : c ? null : (
        <text aria-hidden="true" x="50" y="62" textAnchor="middle" fontFamily="Cinzel, serif" fontWeight="700" fontSize="36" fill="#6b5a3e">
          ?
        </text>
      )}
      {c && showName && (
        <text fontFamily="Cinzel, serif" fontWeight="700" fontSize={long ? 9.5 : 11.5} fill="#2a1c0c" letterSpacing="0.4">
          <textPath href="#tokenArc" startOffset="50%" textAnchor="middle">
            {name}
          </textPath>
        </text>
      )}
    </svg>
  );
}

/** A small reminder token. */
export function ReminderToken({ c, label, size = 34 }: { c: Character | undefined; label: string; size?: number }) {
  const url = iconUrl(c);
  const [, bump] = useState(0);
  const err = !url || failed.has(url);
  const setErr = (_: boolean) => bump((x) => x + 1);
  const short = label.length > 14;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} style={{ display: 'block', overflow: 'visible' }}>
      <circle cx="50" cy="50" r="48" fill="url(#remind)" stroke={c ? `var(--${c.team})` : '#888'} strokeWidth="3" />
      {c && url && !err ? (
        <image href={url} x="24" y="6" width="52" height="52" onError={() => {
          if (url) failed.add(url);
          setErr(true);
        }} />
      ) : (
        <circle cx="50" cy="30" r="9" fill={c ? `var(--${c.team})` : '#888'} opacity="0.6" />
      )}
      <text fontFamily="Inter Variable, sans-serif" fontWeight="750" fontSize={short ? 12 : 15} fill="#2a1c0c">
        <textPath href="#remindArc" startOffset="50%" textAnchor="middle">
          {label}
        </textPath>
      </text>
    </svg>
  );
}

/** Bottom sheet (dialog on wide screens). Registers with Back. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  full,
  headExtra,
  icon,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  full?: boolean;
  headExtra?: ReactNode;
  icon?: ReactNode;
}) {
  useOverlay(open, onClose);
  const titleId = useId();
  if (!open) return null;
  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <div className={`sheet ${full ? 'full' : ''}`} role="dialog" aria-modal aria-labelledby={title ? titleId : undefined}>
        <div className="sheet-handle" />
        {(title || headExtra) && (
          <div className="sheet-head">
            {icon}
            <h2 id={titleId}>{title}</h2>
            {headExtra}
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X />
            </button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </>
  );
}

export function HintView({ hint, onApply, lookup }: { hint: Hint; onApply?: (h: Hint) => void; lookup?: (id: string) => Character | undefined }) {
  const c = hint.source && lookup ? lookup(hint.source) : undefined;
  const Icon = hint.level === 'warn' ? AlertTriangle : hint.level === 'rule' ? Scale : hint.level === 'win' ? Trophy : Info;
  return (
    <div className={`hint ${hint.level}`}>
      {c ? (
        <div className="hint-icon">
          <CharArt c={c} size={26} />
        </div>
      ) : (
        <Icon className="hint-icon" style={{ padding: 3, color: hint.level === 'warn' ? 'var(--warn)' : hint.level === 'rule' ? 'var(--traveller)' : hint.level === 'win' ? 'var(--gold)' : 'var(--text-3)' }} />
      )}
      <div className="grow">
        <div>{hint.text}</div>
        {hint.effects?.length && onApply ? (
          <button className="btn small primary" style={{ marginTop: 8 }} onClick={() => onApply(hint)}>
            {hint.action ?? 'Apply'}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------- Toasts ----------
interface ToastState {
  msg: string | null;
  action?: { label: string; run: () => void };
  key: number;
  show: (msg: string, action?: { label: string; run: () => void }) => void;
  hide: () => void;
}
export const useToast = create<ToastState>((set) => ({
  msg: null,
  key: 0,
  show: (msg, action) => set((s) => ({ msg, action, key: s.key + 1 })),
  hide: () => set({ msg: null }),
}));
export const toast = (msg: string, action?: { label: string; run: () => void }) => useToast.getState().show(msg, action);

export function Toasts() {
  const { msg, action, key, hide } = useToast();
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(hide, action ? 5000 : 2600);
    return () => clearTimeout(t);
  }, [key, msg, action, hide]);
  if (!msg) return null;
  return (
    <div className="toast" key={key}>
      <span>{msg}</span>
      {action && (
        <button
          className="btn small primary"
          onClick={() => {
            action.run();
            hide();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A notes textarea that saves on blur *and* when it unmounts (closing a sheet
 * with Back doesn't blur, and the note must never be lost). `onSave` should
 * read the latest game itself (currentGame()), not a captured one.
 */
export function NoteField({ value, onSave, placeholder, style }: { value: string; onSave: (v: string) => void; placeholder?: string; style?: React.CSSProperties }) {
  const latest = useRef(value);
  const saved = useRef(value);
  const save = useRef(onSave);
  save.current = onSave;
  const flush = () => {
    if (latest.current !== saved.current) {
      saved.current = latest.current;
      save.current(latest.current);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => flush, []);
  return <textarea className="input" style={style} defaultValue={value} placeholder={placeholder} onChange={(e) => (latest.current = e.target.value)} onBlur={flush} />;
}

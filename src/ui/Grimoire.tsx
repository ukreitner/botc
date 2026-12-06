// The town square circle: seats on an ellipse, first seat at 12 o'clock,
// clockwise. Tokens scale with the room available and the number of seats.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Hand, Skull, Vote } from 'lucide-react';
import type { Game, Seat } from '../engine/types';
import { makeLookup, defaultAlignment } from '../engine/data';
import { CharArt, ReminderToken, Token } from './kit';

export interface SeatDecor {
  /** Dim the seat (illegal target) — with the reason on tap. */
  disabled?: string | null;
  /** Selected order (1-based) in pick mode. */
  selected?: number;
  /** Glow (e.g. the acting player). */
  glow?: 'act' | 'nominator' | 'nominee' | 'gold';
  /** Vote state in voting mode. */
  hand?: 'up' | 'down' | 'current' | null;
  badge?: ReactNode;
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export function layout(n: number, w: number, h: number, big = false) {
  const labelH = 18;
  let token: number = Math.min(big ? 110 : 96, w * 0.22, h * 0.2);
  let rx = 0;
  let ry = 0;
  for (let i = 0; i < 3; i++) {
    rx = Math.max(10, w / 2 - token / 2 - 6);
    ry = Math.max(10, h / 2 - token / 2 - labelH - 4);
    const perim = 2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2);
    token = Math.min(big ? 110 : 96, w * 0.22, h * 0.2, (perim / Math.max(n, 1)) * (big ? 0.8 : 0.74));
  }
  // Equal arc-length spacing around the ellipse (equal angles bunch seats
  // up on the long sides of a tall phone screen).
  const SAMPLES = 720;
  const pts: { x: number; y: number; a: number; d: number }[] = [];
  let total = 0;
  for (let k = 0; k <= SAMPLES; k++) {
    const a = -Math.PI / 2 + (k / SAMPLES) * Math.PI * 2;
    const x = w / 2 + rx * Math.cos(a);
    const y = h / 2 - labelH / 2 + ry * Math.sin(a);
    if (k > 0) total += Math.hypot(x - pts[k - 1].x, y - pts[k - 1].y);
    pts.push({ x, y, a, d: total });
  }
  const pos = Array.from({ length: n }, (_, i) => {
    const target = (i / n) * total;
    let k = 0;
    while (k < SAMPLES && pts[k + 1].d < target) k++;
    const p = pts[k];
    // direction from the centre, used to fan reminders inward
    return { x: p.x, y: p.y, a: Math.atan2(p.y - (h / 2 - labelH / 2), p.x - w / 2) };
  });
  const spacing = total / Math.max(n, 1);
  // On the sides of a tall circle neighbours stack vertically: leave room for the
  // name plate and the reminder badge that overlaps the token's top edge.
  token = Math.min(token, spacing * (big ? 0.8 : 0.74), Math.max(spacing * 0.6, spacing - labelH - 16));
  // Neighbours that sit roughly above one another need their real vertical gap
  // to fit a token, its name plate and the badge on the next token's rim.
  let minDy = Infinity;
  for (let i = 0; i < n && n > 1; i++) {
    const a = pos[i];
    const b = pos[(i + 1) % n];
    if (Math.abs(a.x - b.x) < token) minDy = Math.min(minDy, Math.abs(a.y - b.y));
  }
  if (minDy < Infinity) token = Math.min(token, Math.max(spacing * 0.55, minDy - labelH - 12));
  return { token, pos, rx, ry };
}

export function Grimoire({
  game,
  decor,
  onSeat,
  onSeatLong,
  center,
  big,
  hideReminders,
}: {
  game: Game;
  decor?: (s: Seat) => SeatDecor | undefined;
  onSeat?: (s: Seat) => void;
  onSeatLong?: (s: Seat) => void;
  center?: ReactNode;
  big?: boolean;
  hideReminders?: boolean;
}) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const lookup = makeLookup(game.script);
  const n = game.seats.length;
  const { token, pos } = layout(n, w, h, big);
  const rem = Math.max(22, Math.min(40, token * 0.42));

  return (
    <div ref={ref} className="grimoire">
      {w > 0 && (
        <>
          <div className="grim-center" style={{ left: w / 2, top: h / 2 - 9, maxWidth: Math.max(140, w - token * 2.8) }}>
            {center}
          </div>
          {game.seats.map((s, i) => {
            const p = pos[i];
            const d = decor?.(s);
            const c = lookup(s.character ?? '');
            const perceived = s.perceived ? lookup(s.perceived) : undefined;
            const alignOdd = c && s.alignment !== defaultAlignment(c.team) && c.team !== 'traveller';
            // reminders fan toward the centre
            const reminders = hideReminders ? [] : s.reminders;
            const dx = Math.cos(p.a);
            const dy = Math.sin(p.a);
            return (
              <div key={s.id}>
                {reminders.map((r, k) => {
                  const perRow = 2;
                  const row = Math.floor(k / perRow);
                  const colIdx = k % perRow;
                  const cnt = Math.min(perRow, reminders.length - row * perRow);
                  // Leave room for the name plate when the reminders fan downward (top seats).
                  const dist = token / 2 + rem * 0.55 + Math.max(0, -dy) * 18 + row * rem * 0.95;
                  const side = (colIdx - (cnt - 1) / 2) * rem * 1.02;
                  const x = p.x - dx * dist + -dy * side;
                  const y = p.y - dy * dist + dx * side;
                  return (
                    <button
                      key={r.id}
                      className="grim-reminder"
                      style={{ left: x - rem / 2, top: y - rem / 2, width: rem, height: rem }}
                      onClick={() => onSeat?.(s)}
                      aria-label={`${r.label} reminder on ${s.name}`}
                    >
                      <ReminderToken c={lookup(r.source)} label={r.label} size={rem} />
                    </button>
                  );
                })}
                <SeatLongPress
                  className={`grim-seat ${s.dead ? 'dead' : ''} ${d?.disabled ? 'disabled' : ''} ${d?.selected ? 'selected' : ''} ${d?.glow ? 'glow-' + d.glow : ''} ${d?.hand ? 'hand-' + d.hand : ''}`}
                  // The tap target is never narrower than 44px, even when 20 seats shrink the tokens.
                  style={{ left: p.x - Math.max(token, 44) / 2, top: p.y - token / 2, width: Math.max(token, 44) }}
                  onTap={() => onSeat?.(s)}
                  onLong={() => onSeatLong?.(s)}
                  label={`${s.name}${c ? ', ' + c.name : ''}${s.dead ? ', dead' : ''}`}
                >
                  <div className="grim-token" style={{ width: token, height: token }} aria-hidden>
                    <Token c={c} size={token} dim={s.dead} showName={token > 44} />
                    {s.dead && (
                      <div className="shroud">
                        <Skull size={token * 0.26} />
                      </div>
                    )}
                    {perceived && (
                      <div className="perceived" title={`Thinks they are the ${perceived.name}`} style={{ width: token * 0.42, height: token * 0.42 }}>
                        <CharArt c={perceived} size={token * 0.38} />
                      </div>
                    )}
                    {alignOdd && <div className={`align-badge ${s.alignment}`}>{s.alignment === 'good' ? 'G' : 'E'}</div>}
                    {s.dead && s.ghostVote && (
                      <div className="ghost-vote" title="Has ghost vote">
                        <Vote size={Math.max(12, token * 0.18)} />
                      </div>
                    )}
                    {d?.selected ? <div className="sel-badge">{d.selected}</div> : null}
                    {d?.hand === 'up' && (
                      // On the rim facing the centre, so it never covers a neighbour's name.
                      <div className="hand-badge" style={{ left: `${50 - Math.cos(p.a) * 40}%`, top: `${50 - Math.sin(p.a) * 40}%` }}>
                        <Hand size={Math.max(14, token * 0.26)} />
                      </div>
                    )}
                    {d?.badge}
                  </div>
                  <div className="grim-name" style={{ maxWidth: Math.max(token * 1.5, 64) }}>
                    {s.isTraveller && <span className="trav-dot" />}
                    {s.name}
                  </div>
                </SeatLongPress>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

function SeatLongPress({ children, onTap, onLong, className, style, label }: { children: ReactNode; onTap: () => void; onLong: () => void; className: string; style: React.CSSProperties; label: string }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  return (
    <button
      className={className}
      style={style}
      aria-label={label}
      onPointerDown={() => {
        fired.current = false;
        timer.current = setTimeout(() => {
          fired.current = true;
          onLong();
        }, 480);
      }}
      onPointerUp={() => timer.current && clearTimeout(timer.current)}
      onPointerLeave={() => timer.current && clearTimeout(timer.current)}
      onPointerCancel={() => timer.current && clearTimeout(timer.current)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (!fired.current) onTap();
      }}
    >
      {children}
    </button>
  );
}

// Script sheet: characters by team, night order (first/other), jinxes.
import { useMemo, useState } from 'react';
import type { Script, Team } from '../engine/types';
import { GUIDE, jinxesAmong, makeLookup, TEAM_LABEL, TEAM_ORDER } from '../engine/data';
import { buildNight } from '../engine/night';
import { createGame, update, setCharacter } from '../engine/game';
import { rulesFor } from '../rules/registry';
import { CharArt, Segmented } from './kit';

type Tab = 'characters' | 'first' | 'other' | 'jinxes';

export function ScriptReference({ script, inPlay }: { script: Script; inPlay?: string[] }) {
  const [tab, setTab] = useState<Tab>('characters');
  const [open, setOpen] = useState<string | null>(null);
  const lookup = makeLookup(script);
  const jinxes = useMemo(() => jinxesAmong(script.characters, script), [script]);

  const nightOrder = (first: boolean) => {
    // Build a hypothetical game with every script character seated, to reuse the real night order.
    const ids = script.characters.filter((id) => {
      const t = lookup(id)?.team;
      return t !== 'fabled' && t !== 'loric';
    });
    let g = createGame(script, ids.map((_, i) => `P${i + 1}`));
    g = update(g, (d) => ids.forEach((id, i) => setCharacter(d, d.seats[i].id, id)));
    const steps = buildNight(g, first ? 1 : 2);
    return steps.filter((s) => s.kind !== 'character' || s.reminder);
  };

  return (
    <div>
      <div style={{ marginBottom: 14, overflowX: 'auto' }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'characters', label: 'Characters' },
            { value: 'first', label: 'First night' },
            { value: 'other', label: 'Other nights' },
            { value: 'jinxes', label: `Jinxes${jinxes.length ? ` (${jinxes.length})` : ''}` },
          ]}
        />
      </div>
      {tab === 'characters' &&
        TEAM_ORDER.map((t: Team) => {
          const ids = script.characters.filter((id) => lookup(id)?.team === t);
          if (!ids.length) return null;
          return (
            <div key={t} style={{ marginBottom: 16 }}>
              <div className={`label t-${t}`} style={{ color: 'var(--team)', margin: '0 2px 6px' }}>
                {TEAM_LABEL[t]}
              </div>
              {ids.map((id) => {
                const c = lookup(id)!;
                const tips = rulesFor(id)?.tips ?? [];
                const guide = GUIDE[id];
                const expanded = open === id;
                return (
                  <button key={id} className={`ref-row ${inPlay?.includes(id) ? 'inplay' : ''}`} onClick={() => setOpen(expanded ? null : id)}>
                    <CharArt c={c} size={44} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className={`t-${t} team-text`} style={{ fontWeight: 700 }}>
                        {c.name}
                        {c.homebrew && <span className="tag">homebrew</span>}
                      </div>
                      <div className="small">{c.ability}</div>
                      {c.flavor && expanded && <div className="small faint" style={{ fontStyle: 'italic', marginTop: 4 }}>{c.flavor}</div>}
                      {expanded && (
                        <div className="small muted" style={{ marginTop: 6 }}>
                          {tips.map((tip, i) => (
                            <div key={i}>• {tip}</div>
                          ))}
                          {(guide?.setup?.instructions || guide?.reference?.instructions || guide?.day?.instructions) && (
                            <div style={{ marginTop: 6 }}>{guide?.setup?.instructions ?? guide?.day?.instructions ?? guide?.reference?.instructions}</div>
                          )}
                          {c.reminders.length > 0 && <div style={{ marginTop: 6 }}>Reminders: {[...new Set(c.reminders)].join(', ')}</div>}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          );
        })}
      {(tab === 'first' || tab === 'other') && (
        <div className="col" style={{ gap: 2 }}>
          {nightOrder(tab === 'first').map((s, i) => {
            const c = s.characterId ? lookup(s.characterId) : undefined;
            return (
              <div key={s.id} className="ref-night">
                <span className="faint tiny" style={{ width: 20 }}>
                  {i + 1}
                </span>
                {c ? <CharArt c={c} size={34} /> : <div className="marker-icon small">{s.kind === 'dawn' ? '☀' : s.kind === 'dusk' ? '☾' : s.kind === 'minionInfo' ? 'M' : 'D'}</div>}
                <div className="grow">
                  <div style={{ fontWeight: 650 }}>{c?.name ?? (s.kind === 'dusk' ? 'Dusk' : s.kind === 'dawn' ? 'Dawn' : s.kind === 'minionInfo' ? 'Minion info' : 'Demon info')}</div>
                  <div className="small muted">{s.reminder || (s.kind === 'dusk' ? 'Players close their eyes.' : s.kind === 'dawn' ? 'Wake everyone, announce deaths.' : '')}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {tab === 'jinxes' && (
        <div className="col" style={{ gap: 8 }}>
          {jinxes.length === 0 && <div className="empty">No jinxes on this script.</div>}
          {jinxes.map((j) => (
            <div key={j.a + j.b} className="hint rule">
              <div className="row" style={{ gap: 2, flex: 'none' }}>
                <CharArt c={lookup(j.a)} size={28} />
                <CharArt c={lookup(j.b)} size={28} />
              </div>
              <div className="small">
                <b>
                  {lookup(j.a)?.name} & {lookup(j.b)?.name}
                </b>
                <div className="muted">{j.reason}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

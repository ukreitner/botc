import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, Upload } from 'lucide-react';
import { allCharacters, BUILTIN_SCRIPTS, makeLookup, OFFICIAL, TEAM_LABEL, type GuideEntry, GUIDE } from '../../engine/data';
import type { Character, Script } from '../../engine/types';
import { useApp } from '../../store';
import { CharArt, Segmented, Sheet } from '../kit';
import { ScriptReference } from '../ScriptReference';
import { ScriptImport } from '../ScriptImport';
import { CharacterGrid } from '../game/pickers';
import { rulesFor } from '../../rules/registry';
import { useOverlay } from '../nav';

export function Library() {
  const custom = useApp((s) => s.scripts);
  const [tab, setTab] = useState<'scripts' | 'characters'>('scripts');
  const [script, setScript] = useState<Script | null>(null);
  const [char, setChar] = useState<Character | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  useOverlay(!!script, () => setScript(null));
  const all = useMemo(() => allCharacters(custom), [custom]);
  const lookupAll = useMemo(() => {
    const m = new Map(all.map((c) => [c.id, c]));
    return (id: string) => m.get(id);
  }, [all]);

  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" onClick={() => (script ? setScript(null) : history.back())} aria-label="Back">
          <ArrowLeft />
        </button>
        <h2 className="grow">{script ? script.name : 'Library'}</h2>
      </div>
      <div className="scroll pad">
        <div className="wizard">
          {script ? (
            <ScriptReference script={script} />
          ) : (
            <>
              <div style={{ marginBottom: 14 }}>
                <Segmented
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'scripts', label: 'Scripts' },
                    { value: 'characters', label: `All characters (${Object.keys(OFFICIAL).length})` },
                  ]}
                />
              </div>
              {tab === 'scripts' && (
                <div className="col" style={{ gap: 8 }}>
                  {[...BUILTIN_SCRIPTS, ...custom].map((s) => {
                    const lookup = makeLookup(s);
                    const demons = s.characters.filter((id) => lookup(id)?.team === 'demon');
                    return (
                      <button key={s.id} className="card list-item" onClick={() => setScript(s)}>
                        <div className="row" style={{ gap: 0 }}>
                          {demons.slice(0, 3).map((d) => (
                            <CharArt key={d} c={lookup(d)} size={34} />
                          ))}
                        </div>
                        <div className="grow">
                          <div className="title">{s.name}</div>
                          <div className="small muted">
                            {s.characters.length} characters{s.author ? ` · ${s.author}` : ''}
                          </div>
                        </div>
                        <ChevronRight className="faint" />
                      </button>
                    );
                  })}
                  <button className="btn block" onClick={() => setImportOpen(true)}>
                    <Upload size={17} /> Import a script
                  </button>
                </div>
              )}
              {tab === 'characters' && <CharacterGrid ids={all.map((c) => c.id)} lookup={lookupAll} onPick={(id) => setChar(lookupAll(id) ?? null)} size={56} />}
            </>
          )}
        </div>
      </div>
      <ScriptImport open={importOpen} onClose={() => setImportOpen(false)} onImported={(s) => setScript(s)} />
      <Sheet open={!!char} onClose={() => setChar(null)} title={char?.name}>
        {char && <CharacterDetail c={char} />}
      </Sheet>
    </div>
  );
}

export function CharacterDetail({ c }: { c: Character }) {
  const g = GUIDE[c.id] ?? {};
  const tips = rulesFor(c.id)?.tips ?? [];
  const section = (title: string, e?: GuideEntry) =>
    e?.instructions ? (
      <div style={{ marginTop: 12 }}>
        <div className="label">{title}</div>
        <div className="small muted" style={{ marginTop: 4 }}>
          {e.instructions}
        </div>
      </div>
    ) : null;
  return (
    <div>
      <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
        <CharArt c={c} size={80} />
        <div>
          <div className={`t-${c.team} team-text label`} style={{ color: 'var(--team)' }}>
            {TEAM_LABEL[c.team]} · {c.edition.toUpperCase()}
          </div>
          <div style={{ marginTop: 4 }}>{c.ability}</div>
          {c.flavor && <div className="small faint" style={{ fontStyle: 'italic', marginTop: 4 }}>{c.flavor}</div>}
        </div>
      </div>
      {tips.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="label">Storyteller tips</div>
          {tips.map((t, i) => (
            <div key={i} className="small muted" style={{ marginTop: 4 }}>
              • {t}
            </div>
          ))}
        </div>
      )}
      {section('Setup', g.setup)}
      {section('First night', g.first)}
      {section('Other nights', g.other)}
      {section('During the day', g.day)}
      {section('Notes', g.reference)}
      {c.reminders.length > 0 && (
        <div className="small muted" style={{ marginTop: 12 }}>
          Reminder tokens: {[...new Set([...c.reminders, ...c.remindersGlobal])].join(', ')}
        </div>
      )}
    </div>
  );
}

// New game: script → players → characters. Ends in the game screen's
// "before the first night" checklist (hand out, bluffs, setup tokens).
import { useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronUp, Dices, Plus, Shuffle, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { BUILTIN_SCRIPTS, jinxesAmong, makeLookup, TEAM_LABEL } from '../../engine/data';
import { checkBag, maxCopies, randomBag, shuffle, MIN_PLAYERS, MAX_PLAYERS, SEATLESS } from '../../engine/setup';
import { createGame, setCharacter, update } from '../../engine/game';
import type { Script, Team } from '../../engine/types';
import { useApp } from '../../store';
import { useNav } from '../nav';
import { CharArt, Sheet, Token, toast } from '../kit';
import { ScriptImport } from '../ScriptImport';
import { suggestBluffs } from '../setupHelpers';
import { rulesFor } from '../../rules/registry';

type Step = 0 | 1 | 2;
const TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'] as const satisfies readonly Team[];

export function NewGame() {
  const go = useNav((s) => s.go);
  const custom = useApp((s) => s.scripts);
  const remembered = useApp((s) => s.names);
  const rememberNames = useApp((s) => s.rememberNames);
  const saveNewGame = useApp((s) => s.saveNewGame);
  const lastGame = useApp((s) => Object.values(s.games).sort((a, b) => b.createdAt - a.createdAt)[0]);

  // "Same players, new game" jumps straight to the characters step.
  const [preset] = useState(() => {
    const p = useNav.getState().newGamePreset;
    if (p) useNav.setState({ newGamePreset: null });
    return p;
  });
  const [step, setStep] = useState<Step>(preset ? 2 : 0);
  const [script, setScript] = useState<Script | null>(preset?.script ?? null);
  const [names, setNames] = useState<string[]>(() => preset?.names ?? (lastGame ? lastGame.seats.filter((s) => !s.isTraveller).map((s) => s.name) : []));
  const [bag, setBag] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [deal, setDeal] = useState<'random' | 'manual'>('random');

  const scripts = [...BUILTIN_SCRIPTS, ...custom];
  const players = names.length;
  const lookup = script ? makeLookup(script) : null;
  const check = script ? checkBag(script, players, bag) : null;

  const chooseScript = (s: Script) => {
    setScript(s);
    setBag([]);
    setStep(1);
  };

  const start = () => {
    if (!script) return;
    const clean = names.map((n, i) => n.trim() || `Player ${i + 1}`);
    rememberNames(clean);
    let g = createGame(script, clean);
    // Seatless tokens (Lil' Monsta) are never dealt: they sit in the middle.
    const seatless = bag.filter((id) => SEATLESS.has(id));
    if (seatless.length)
      g = update(g, (d) => {
        d.fabled.push(...seatless.filter((id) => !d.fabled.includes(id)));
      });
    if (deal === 'random' && bag.length) {
      const dealt = shuffle(bag.filter((id) => !SEATLESS.has(id)));
      g = update(g, (d) => {
        d.seats.forEach((s, i) => {
          if (dealt[i]) setCharacter(d, s.id, dealt[i]);
        });
        const bl = suggestBluffs(d);
        d.bluffs = [bl[0] ?? null, bl[1] ?? null, bl[2] ?? null];
      });
    }
    g = update(g, (d) => {
      d.memory['setup:bag'] = bag;
    });
    saveNewGame(g);
    go('game');
  };

  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" onClick={() => (step === 0 ? history.back() : setStep((step - 1) as Step))} aria-label="Back">
          <ArrowLeft />
        </button>
        <h2 className="grow">New game</h2>
        <div className="stepper">
          {['Script', 'Players', 'Characters'].map((l, i) => (
            <button key={l} aria-current={i === step ? 'step' : undefined} className={`${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} disabled={i > step || (i > 0 && !script)} onClick={() => setStep(i as Step)}>
              {i < step ? <Check size={13} /> : i + 1}
              <span className="stepper-label">{l}</span>
            </button>
          ))}
        </div>
      </div>

      {step === 0 && (
        <div className="scroll pad">
          <div className="wizard">
            <div className="script-grid">
              {scripts.map((s) => (
                <ScriptCard key={s.id} s={s} selected={script?.id === s.id} onClick={() => chooseScript(s)} />
              ))}
              <button className="script-card add" onClick={() => setImportOpen(true)}>
                <Upload size={26} />
                <div style={{ fontWeight: 700 }}>Import script</div>
                <div className="small muted">JSON, link or file</div>
              </button>
            </div>
          </div>
          <ScriptImport open={importOpen} onClose={() => setImportOpen(false)} onImported={(s) => chooseScript(s)} />
        </div>
      )}

      {step === 1 && script && (
        <PlayersStep names={names} setNames={setNames} remembered={remembered} onNext={() => setStep(2)} />
      )}

      {step === 2 && script && lookup && check && (
        <>
          <div className="scroll pad">
            <div className="wizard">
              <div className="dist">
                {TEAMS.map((t) => (
                  <div key={t} className={`dist-cell t-${t} ${check.counts[t] === check.dist[t] ? 'ok' : check.counts[t] > check.dist[t] ? 'over' : ''}`}>
                    <div className="dist-num">
                      {check.counts[t]}
                      <span>/{check.dist[t]}</span>
                    </div>
                    <div className="dist-label">{TEAM_LABEL[t]}</div>
                  </div>
                ))}
              </div>
              {check.notes.length > 0 && (
                <div className="small" style={{ margin: '10px 2px 0', color: 'var(--gold-2)' }}>
                  {check.notes.join(' · ')}
                </div>
              )}
              <div className="row" style={{ margin: '14px 0', gap: 8 }}>
                <button className="btn primary grow" onClick={() => setBag(randomBag(script, players))}>
                  <Dices size={18} /> {bag.length ? 'Re-roll bag' : 'Random bag'}
                </button>
                {bag.length > 0 && (
                  <button className="btn" onClick={() => setBag([])}>
                    Clear
                  </button>
                )}
              </div>
              <JinxNotes ids={bag} script={script} />
              {TEAMS.map((t) => {
                const ids = script.characters.filter((id) => lookup(id)?.team === t);
                if (!ids.length) return null;
                return (
                  <div key={t} style={{ marginBottom: 18 }}>
                    <div className={`label t-${t}`} style={{ color: 'var(--team)', margin: '4px 2px 8px' }}>
                      {TEAM_LABEL[t]}
                    </div>
                    <div className="char-grid">
                      {ids.map((id) => {
                        const c = lookup(id)!;
                        const copies = bag.filter((x) => x === id).length;
                        const on = copies > 0;
                        // Legion / Village Idiot: each tap adds a copy, up to the maximum; then clears.
                        const max = maxCopies(id, check.dist);
                        return (
                          <button key={id} className={`char-pick ${on ? 'on' : ''} t-${t}`} onClick={() => setBag(!on ? [...bag, id] : copies < max ? [...bag, id] : bag.filter((x) => x !== id))}>
                            <Token c={c} size={62} dim={!on && bag.length > 0} />
                            <div className="char-pick-name">{c.name}</div>
                            {on && <div className="char-pick-check">{copies > 1 ? <span style={{ fontSize: 12, fontWeight: 800 }}>×{copies}</span> : <Check size={13} />}</div>}
                            {max > 1 && on && <div className="tiny faint">{copies < max ? 'tap: +1 copy' : 'tap: clear'}</div>}
                            {rulesFor(id)?.distribution || /\[/.test(c.ability) ? <div className="char-pick-mod">±</div> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="wizard-foot">
            {bag.length > 0 && (
              <div className="segmented" style={{ alignSelf: 'center' }}>
                <button className={deal === 'random' ? 'on' : ''} onClick={() => setDeal('random')}>
                  <Shuffle size={13} style={{ verticalAlign: -2 }} /> Deal at random
                </button>
                <button className={deal === 'manual' ? 'on' : ''} onClick={() => setDeal('manual')}>
                  I'll assign seats
                </button>
              </div>
            )}
            <button className="btn primary big block" onClick={start}>
              <Sparkles size={18} />
              {bag.length === 0 ? 'Start with an empty grimoire' : check.ok ? 'Create the grimoire' : `Create anyway (${check.problems[0]})`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ScriptCard({ s, selected, onClick }: { s: Script; selected: boolean; onClick: () => void }) {
  const lookup = makeLookup(s);
  const demons = s.characters.filter((id) => lookup(id)?.team === 'demon').slice(0, 4);
  const removeScript = useApp((st) => st.removeScript);
  return (
    <div className={`script-card ${selected ? 'selected' : ''}`}>
      <button className="script-card-main" onClick={onClick}>
        <div className="script-demons">
          {demons.map((d) => (
            <CharArt key={d} c={lookup(d)} size={40} />
          ))}
        </div>
        <div className="script-name">{s.name}</div>
        <div className="small muted">
          {s.author ? `${s.author} · ` : ''}
          {s.characters.length} characters{s.homebrew.length ? ` · ${s.homebrew.length} homebrew` : ''}
        </div>
      </button>
      {!s.builtin && (
        <button
          className="icon-btn script-remove"
          aria-label="Remove script"
          onClick={() => {
            removeScript(s.id);
            toast(`Removed ${s.name}`, { label: 'Undo', run: () => useApp.getState().addScript(s) });
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

function PlayersStep({ names, setNames, remembered, onNext }: { names: string[]; setNames: (n: string[]) => void; remembered: string[]; onNext: () => void }) {
  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const suggestions = remembered.filter((n) => !names.includes(n)).slice(0, 24);
  const add = (n: string) => {
    const v = n.trim();
    if (!v || names.length >= MAX_PLAYERS) return;
    setNames([...names, v]);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= names.length) return;
    const next = [...names];
    [next[i], next[j]] = [next[j], next[i]];
    setNames(next);
  };
  const ok = names.length >= MIN_PLAYERS && names.length <= MAX_PLAYERS;
  return (
    <>
      <div className="scroll pad">
        <div className="wizard">
          <p className="muted small" style={{ marginTop: 0 }}>
            Add players in seating order, clockwise. Travellers join from the grimoire later.
          </p>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              add(draft);
              setDraft('');
            }}
          >
            <input className="input grow" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Player ${names.length + 1} name`} enterKeyHint="next" autoFocus={names.length === 0} />
            <button className="btn primary" style={{ height: 46 }} type="submit" disabled={names.length >= MAX_PLAYERS} aria-label="Add player">
              <Plus size={18} />
            </button>
          </form>
          {suggestions.length > 0 && (
            <div className="name-chips">
              {suggestions.map((n) => (
                <button key={n} className="chip" onClick={() => add(n)}>
                  + {n}
                </button>
              ))}
            </div>
          )}
          <div className="row" style={{ margin: '16px 2px 6px' }}>
            <div className="label grow">
              {names.length} player{names.length === 1 ? '' : 's'} {names.length > 0 && names.length < MIN_PLAYERS ? `· need ${MIN_PLAYERS - names.length} more` : ''}
            </div>
            {names.length > 1 && (
              <button className="btn small ghost" onClick={() => setNames(shuffle(names))}>
                <Shuffle size={14} /> Shuffle seats
              </button>
            )}
            {names.length > 0 && (
              <button className="btn small ghost" onClick={() => setConfirmClear(true)}>
                Clear
              </button>
            )}
          </div>
          <div className="col" style={{ gap: 6 }}>
            {names.map((n, i) => (
              <div key={i} className="name-row">
                <span className="name-idx">{i + 1}</span>
                <input className="input grow" aria-label={`Player ${i + 1} name`} value={n} onChange={(e) => setNames(names.map((x, k) => (k === i ? e.target.value : x)))} />
                <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                  <ChevronUp size={18} />
                </button>
                <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === names.length - 1} aria-label="Move down">
                  <ChevronDown size={18} />
                </button>
                <button className="icon-btn" onClick={() => setNames(names.filter((_, k) => k !== i))} aria-label="Remove">
                  <Trash2 size={17} />
                </button>
              </div>
            ))}
            {names.length === 0 && (
              <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {[5, 7, 10, 12, 15].map((k) => (
                  <button key={k} className="chip" onClick={() => setNames(Array.from({ length: k }, (_, i) => `Player ${i + 1}`))}>
                    {k} unnamed
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="wizard-foot">
        <button className="btn primary big block" disabled={!ok} onClick={onNext}>
          {ok ? `Next: choose characters for ${names.length}` : `Add at least ${MIN_PLAYERS} players`}
        </button>
      </div>
      <Sheet
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Clear all players?"
        footer={
          <>
            <button className="btn block" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
            <button
              className="btn danger block"
              onClick={() => {
                setNames([]);
                setConfirmClear(false);
              }}
            >
              Clear
            </button>
          </>
        }
      >
        <p className="muted">Removes all {names.length} names from this list.</p>
      </Sheet>
    </>
  );
}

export function JinxNotes({ ids, script }: { ids: string[]; script: Script }) {
  const lookup = makeLookup(script);
  const jinxes = useMemo(() => jinxesAmong(ids, script), [ids, script]);
  if (!jinxes.length) return null;
  return (
    <div className="col" style={{ gap: 6, marginBottom: 16 }}>
      {jinxes.map((j) => (
        <div key={j.a + j.b} className="hint rule">
          <div className="row" style={{ gap: 2, flex: 'none' }}>
            <CharArt c={lookup(j.a)} size={24} />
            <CharArt c={lookup(j.b)} size={24} />
          </div>
          <div className="small">
            <b>
              {lookup(j.a)?.name} & {lookup(j.b)?.name}:
            </b>{' '}
            {j.reason}
          </div>
        </div>
      ))}
    </div>
  );
}

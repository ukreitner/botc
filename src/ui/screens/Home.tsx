import { useState } from 'react';
import { BookOpen, ChevronRight, Download, Moon, Plus, Settings2, Sun, Trash2, Upload } from 'lucide-react';
import { useApp } from '../../store';
import { useNav } from '../nav';
import { phaseLabel } from '../../engine/game';
import { makeLookup } from '../../engine/data';
import type { Game } from '../../engine/types';
import { CharArt, Sheet, toast } from '../kit';
import { SettingsSheet } from './Settings';

declare const __BUILD_SHA__: string;

function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function Home() {
  const games = useApp((s) => s.games);
  const openGame = useApp((s) => s.openGame);
  const deleteGame = useApp((s) => s.deleteGame);
  const go = useNav((s) => s.go);
  const [settings, setSettings] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Game | null>(null);
  const list = Object.values(games).sort((a, b) => b.updatedAt - a.updatedAt);
  const live = list.filter((g) => g.phase.kind !== 'over');
  const done = list.filter((g) => g.phase.kind === 'over');

  return (
    <div className="screen">
      <div className="scroll">
        <div className="home">
          <div className="hero">
            <div className="moon" />
            <h1>
              Clocktower
              <span>Grimoire</span>
            </h1>
            <p className="muted">The storyteller's companion for Blood on the Clocktower</p>
          </div>

          <div className="col" style={{ gap: 12 }}>
            <button className="btn primary big block" onClick={() => go('new')}>
              <Plus size={20} /> New game
            </button>
            <div className="row" style={{ gap: 12 }}>
              <button className="btn block" onClick={() => go('library')}>
                <BookOpen size={18} /> Scripts & characters
              </button>
              <button className="icon-btn" style={{ background: 'var(--panel-2)', flex: 'none' }} onClick={() => setSettings(true)} aria-label="Settings">
                <Settings2 />
              </button>
            </div>
          </div>

          {live.length > 0 && (
            <section>
              <div className="label" style={{ margin: '26px 4px 10px' }}>
                Games in progress
              </div>
              <div className="col" style={{ gap: 10 }}>
                {live.map((g) => (
                  <GameCard
                    key={g.id}
                    g={g}
                    onOpen={() => {
                      openGame(g.id);
                      go('game');
                    }}
                    onDelete={() => setConfirmDelete(g)}
                  />
                ))}
              </div>
            </section>
          )}
          {done.length > 0 && (
            <section>
              <div className="label" style={{ margin: '26px 4px 10px' }}>
                Finished
              </div>
              <div className="col" style={{ gap: 10 }}>
                {done.slice(0, 10).map((g) => (
                  <GameCard
                    key={g.id}
                    g={g}
                    onOpen={() => {
                      openGame(g.id);
                      go('game');
                    }}
                    onDelete={() => setConfirmDelete(g)}
                  />
                ))}
              </div>
            </section>
          )}
          <BackupRow />
          <div className="faint tiny center" style={{ marginTop: 28 }}>
            Unofficial fan-made tool · Blood on the Clocktower © The Pandemonium Institute · build {__BUILD_SHA__}
          </div>
        </div>
      </div>
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      <Sheet
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title="Delete this game?"
        footer={
          <>
            <button className="btn block" onClick={() => setConfirmDelete(null)}>
              Keep
            </button>
            <button
              className="btn danger block"
              onClick={() => {
                deleteGame(confirmDelete!.id);
                setConfirmDelete(null);
                toast('Game deleted');
              }}
            >
              Delete
            </button>
          </>
        }
      >
        <p className="muted">
          {confirmDelete?.script.name} with {confirmDelete?.seats.length} players. This can't be undone.
        </p>
      </Sheet>
    </div>
  );
}

function GameCard({ g, onOpen, onDelete }: { g: Game; onOpen: () => void; onDelete: () => void }) {
  const lookup = makeLookup(g.script);
  const alive = g.seats.filter((s) => !s.dead).length;
  const demons = g.seats.filter((s) => lookup(s.character ?? '')?.team === 'demon');
  const Icon = g.phase.kind === 'night' ? Moon : Sun;
  return (
    <div className="card game-card">
      <button className="grow row" style={{ gap: 12, textAlign: 'left', padding: 14 }} onClick={onOpen}>
        <div className="game-card-art">{demons[0] ? <CharArt c={lookup(demons[0].character!)} size={44} /> : <Icon size={26} color="var(--gold)" />}</div>
        <div className="grow">
          <div style={{ fontWeight: 700 }}>{g.script.name}</div>
          <div className="small muted">
            {phaseLabel(g)} · {alive}/{g.seats.length} alive · {ago(g.updatedAt)}
          </div>
          <div className="tiny faint" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {g.seats.map((s) => s.name).join(', ')}
          </div>
        </div>
        <ChevronRight className="faint" />
      </button>
      <button className="icon-btn" onClick={onDelete} aria-label="Delete game" style={{ margin: '0 6px' }}>
        <Trash2 size={18} />
      </button>
    </div>
  );
}

function BackupRow() {
  const exportAll = () => {
    const s = useApp.getState();
    const blob = new Blob([JSON.stringify({ games: s.games, scripts: s.scripts, names: s.names }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `grimoire-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importAll = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        const s = useApp.getState();
        useApp.setState({
          games: { ...s.games, ...(data.games ?? {}) },
          scripts: [...s.scripts, ...((data.scripts ?? []) as typeof s.scripts).filter((x) => !s.scripts.some((y) => y.id === x.id))],
          names: [...new Set([...s.names, ...(data.names ?? [])])],
        });
        toast(`Restored ${Object.keys(data.games ?? {}).length} games`);
      } catch {
        toast('That file is not a grimoire backup');
      }
    };
    input.click();
  };
  return (
    <div className="row" style={{ justifyContent: 'center', marginTop: 26, gap: 6 }}>
      <button className="btn ghost small" onClick={exportAll}>
        <Download size={15} /> Back up
      </button>
      <button className="btn ghost small" onClick={importAll}>
        <Upload size={15} /> Restore
      </button>
    </div>
  );
}

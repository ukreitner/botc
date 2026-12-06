import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Menu, Moon, Redo2, Sun, Undo2, Trophy, ScrollText } from 'lucide-react';
import { useApp, useGame } from '../../store';
import { phaseLabel, voteThreshold } from '../../engine/game';
import { makeLookup } from '../../engine/data';
import type { Game, Seat } from '../../engine/types';
import { Grimoire, type SeatDecor } from '../Grimoire';
import { useGameUI } from '../gameUi';
import { CharArt, toast } from '../kit';
import { SeatSheet } from '../game/SeatSheet';
import { ShowCard } from '../game/ShowCard';
import { SetupDock } from '../game/SetupDock';
import { NightDock } from '../game/NightDock';
import { DayDock } from '../game/DayDock';
import { OverDock } from '../game/OverDock';
import { GameMenu } from '../game/GameMenu';
import { buildNight } from '../../engine/night';
import { buzz } from '../feedback';

export function GameScreen() {
  const game = useGame()!;
  const undo = useApp((s) => s.undo);
  const redo = useApp((s) => s.redo);
  const canUndo = useApp((s) => s.past.length > 0);
  const canRedo = useApp((s) => s.future.length > 0);
  const big = useApp((s) => s.settings.bigTokens);
  const { pick, vote, togglePick, openSeat, seatSheet, setVote } = useGameUI();
  const [menu, setMenu] = useState(false);
  const dockOpen = useGameUI((s) => s.dockOpen);
  // Clear transient modes when the phase changes (not on mount: a vote in
  // progress is restored after a reload).
  const phaseKey = `${game.id}:${game.phase.kind}`;
  const lastPhase = useRef(phaseKey);
  useEffect(() => {
    if (lastPhase.current === phaseKey) return;
    lastPhase.current = phaseKey;
    useGameUI.setState({ pick: null, vote: null });
  }, [phaseKey]);

  const actingSeat = useGameUI((s) => (game.phase.kind === 'night' ? s.acting : null));

  const decor = (s: Seat): SeatDecor | undefined => {
    if (vote) {
      const nom = game.nominations.find((n) => n.id === vote.nominationId);
      const hand = vote.hands.includes(s.id) ? 'up' : vote.order[vote.cursor] === s.id ? 'current' : null;
      const canVote = !s.dead || s.ghostVote || !!nom?.exile || vote.hands.includes(s.id);
      return {
        hand,
        glow: nom?.nominee === s.id ? 'nominee' : nom?.nominator === s.id ? 'nominator' : undefined,
        disabled: canVote ? null : 'No ghost vote left',
      };
    }
    if (pick) {
      const idx = pick.selected.indexOf(s.id);
      const reason = idx >= 0 ? null : pick.filter?.(s, pick.selected) ?? null;
      return { selected: idx >= 0 ? idx + 1 : undefined, disabled: reason, glow: actingSeat === s.id ? 'act' : undefined };
    }
    if (actingSeat === s.id) return { glow: 'act' };
    return undefined;
  };

  const onSeat = (s: Seat) => {
    if (vote) {
      const has = vote.hands.includes(s.id);
      const isExile = !!game.nominations.find((n) => n.id === vote.nominationId)?.exile;
      if (!has && s.dead && !s.ghostVote && !isExile) {
        toast(`${s.name} has no ghost vote left`);
        return;
      }
      buzz(8);
      setVote({ ...vote, hands: has ? vote.hands.filter((x) => x !== s.id) : [...vote.hands, s.id] });
      return;
    }
    if (pick) {
      const reason = pick.selected.includes(s.id) ? null : pick.filter?.(s, pick.selected) ?? null;
      if (reason) {
        toast(`${s.name}: ${reason}`);
        return;
      }
      buzz(8);
      togglePick(s.id);
      return;
    }
    openSeat(s.id);
  };

  const alive = game.seats.filter((s) => !s.dead).length;
  const PhaseIcon = game.phase.kind === 'night' ? Moon : game.phase.kind === 'over' ? Trophy : game.phase.kind === 'day' ? Sun : ScrollText;
  const center = <Center game={game} />;

  return (
    <div className={`screen game phase-${game.phase.kind}`}>
      <div className="topbar game-top">
        <button className="icon-btn" onClick={() => history.back()} aria-label="Home">
          <ArrowLeft />
        </button>
        <div className="grow phase-title">
          <div className="row" style={{ gap: 6 }}>
            <PhaseIcon size={17} color={game.phase.kind === 'night' ? '#b9a6ff' : 'var(--gold)'} />
            <span className="phase-name">{phaseLabel(game)}</span>
          </div>
          <div className="tiny muted">
            {/* By day the vote threshold matters more than the script name, and both don't fit on a phone. */}
            {game.phase.kind === 'day' ? `${alive}/${game.seats.length} alive · ${voteThreshold(game)} votes to execute` : `${game.script.name} · ${alive}/${game.seats.length} alive`}
          </div>
        </div>
        <button className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo">
          <Undo2 />
        </button>
        <button className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo">
          <Redo2 />
        </button>
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Menu">
          <Menu />
        </button>
      </div>
      <div className="game-body">
        <div className="grim-wrap">
          {pick?.prompt && pick.key === 'nominate' && <div className="pick-banner">{pick.prompt}</div>}
          <Grimoire game={game} decor={decor} onSeat={onSeat} onSeatLong={(s) => openSeat(s.id)} center={center} big={big} />
        </div>
        <div className={`dock ${dockOpen ? '' : 'collapsed'}`}>
          <button className="dock-handle" onClick={() => useGameUI.setState({ dockOpen: !dockOpen })} aria-label={dockOpen ? 'Collapse panel' : 'Expand panel'}>
            <span />
          </button>
          {game.phase.kind === 'setup' && <SetupDock game={game} />}
          {game.phase.kind === 'night' && <NightDock game={game} />}
          {game.phase.kind === 'day' && <DayDock game={game} />}
          {game.phase.kind === 'over' && <OverDock game={game} />}
        </div>
      </div>
      <SeatSheet game={game} seatId={seatSheet} onClose={() => openSeat(null)} />
      <ShowCard game={game} />
      <GameMenu game={game} open={menu} onClose={() => setMenu(false)} />
    </div>
  );
}

function Center({ game }: { game: Game }) {
  const lookup = makeLookup(game.script);
  const bluffs = game.bluffs.filter((b): b is string => !!b);
  const night = game.phase.kind === 'night' ? buildNight(game) : null;
  const pending = game.night?.pendingDeaths ?? [];
  const playerViewing = useGameUI((s) => s.playerViewing);
  return (
    <>
      {game.fabled.length > 0 && (
        <div className="row" style={{ gap: 4 }}>
          {game.fabled.map((f) => (
            <div key={f} className="center-token">
              <CharArt c={lookup(f)} size={30} />
            </div>
          ))}
        </div>
      )}
      {night && game.night && (
        <div className="tiny muted">
          {game.night.done.length + game.night.skipped.length}/{night.filter((s) => s.wakes === true).length} steps
        </div>
      )}
      {pending.length > 0 && (
        <div className="pending-deaths small">
          Dies at dawn: {pending.map((p) => game.seats.find((s) => s.id === p.seatId)?.name).join(', ')}
        </div>
      )}
      {bluffs.length > 0 && game.phase.kind !== 'over' && !(playerViewing && game.phase.kind === 'night') && (
        <div className="center-bluffs" title="Demon bluffs">
          {bluffs.map((b) => (
            <div key={b} className="center-token">
              <CharArt c={lookup(b)} size={30} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

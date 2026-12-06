// Runs a rule-driven action (day ability, setup task) in a sheet:
// pick players / characters / yes-no → preview hints → apply effects.
import { useEffect, useMemo, useState } from 'react';
import type { Game, Seat, StepChoice } from '../../engine/types';
import type { ChooseSpec, Effect, Hint } from '../../rules/types';
import { makeCtx } from '../../rules/ctx';
import { maxPlayers } from '../../rules/common';
import { applyEffects } from '../../engine/game';
import { makeLookup } from '../../engine/data';
import { commit } from '../../store';
import { HintView, Sheet, toast } from '../kit';
import { CharacterGrid, PlayerList } from './pickers';
import { useApp } from '../../store';
import { followUpHints } from '../../engine/hints';
import { useGameUI } from '../gameUi';

export interface RunnableAction {
  title: string;
  characterId: string;
  seat: Seat | null;
  choose?: ChooseSpec;
  suggest?: StepChoice | null;
  resolve: (choice: StepChoice) => Effect[];
  hints?: (choice: StepChoice) => Hint[];
  applyLabel?: string;
}

export function ActionRunner({ game, action, onClose }: { game: Game; action: RunnableAction | null; onClose: () => void }) {
  const [choice, setChoice] = useState<StepChoice>({ targets: [], characters: [] });
  useEffect(() => {
    setChoice(action?.suggest ?? { targets: [], characters: [] });
  }, [action]);
  const lookup = makeLookup(game.script);
  const ctx = useMemo(() => (action ? makeCtx(game, action.characterId, action.seat) : null), [game, action]);
  const custom = useApp((s) => s.scripts);
  void custom;
  if (!action || !ctx) return <Sheet open={false} onClose={onClose}>{null}</Sheet>;
  const ch = action.choose;
  const maxP = maxPlayers(ctx, ch);
  const minP = Math.min(ch?.minPlayers ?? maxP, maxP);
  const maxC = ch?.characters ?? 0;
  const pool = ch?.characterPool ? safe(() => ch.characterPool!(ctx), game.script.characters) : game.script.characters;
  const ready = choice.targets.length >= minP && choice.characters.length >= (maxC ? 1 : 0);
  const hints = ready && action.hints ? safe(() => action.hints!(choice), []) : [];
  const effects = ready ? safe(() => action.resolve(choice), [] as Effect[]) : [];

  const apply = (fx: Effect[]) => {
    const next = applyEffects(game, fx);
    commit(next);
    toast('Done', { label: 'Undo', run: () => useApp.getState().undo() });
    // A madness execution / day death can trigger others (Evil Twin, Klutz, Sweetheart...): show them in the day dock.
    const follow = followUpHints(game, next, fx);
    if (follow.length) useGameUI.setState({ afterVote: follow });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={action.title}
      footer={
        <>
          <button className="btn block" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary block"
            disabled={!ready}
            onClick={() => {
              apply(effects);
              onClose();
            }}
          >
            {action.applyLabel ?? (effects.length ? 'Apply' : 'Done')}
          </button>
        </>
      }
    >
      {ch?.prompt && <p style={{ marginTop: 0, fontWeight: 600 }}>{ch.prompt}</p>}
      {ch?.yesNo && (
        <div className="segmented" style={{ marginBottom: 12 }}>
          <button className={choice.yes === true ? 'on' : ''} onClick={() => setChoice({ ...choice, yes: true })}>
            {ch.yesNo.yes ?? 'Yes'}
          </button>
          <button className={choice.yes === false ? 'on' : ''} onClick={() => setChoice({ ...choice, yes: false })}>
            {ch.yesNo.no ?? 'No'}
          </button>
        </div>
      )}
      {ch?.text && (
        <div style={{ marginBottom: 12 }}>
          <div className="small muted" style={{ marginBottom: 4 }}>
            {ch.text.prompt}
          </div>
          <input className="input" value={choice.note ?? ''} placeholder={ch.text.placeholder} onChange={(e) => setChoice({ ...choice, note: e.target.value })} />
        </div>
      )}
      {maxP > 0 && (
        <PlayerList
          game={game}
          selected={choice.targets}
          max={maxP}
          filter={ch?.playerFilter ? (s, picked) => safe(() => ch.playerFilter!(ctx, s, picked.map((id) => game.seats.find((x) => x.id === id)!)), null) : undefined}
          onChange={(targets) => setChoice({ ...choice, targets })}
        />
      )}
      {maxC > 0 && (
        <CharacterGrid
          ids={pool}
          lookup={lookup}
          selected={choice.characters}
          size={50}
          onPick={(id) => {
            const has = choice.characters.includes(id);
            const next = has ? choice.characters.filter((x) => x !== id) : maxC === 1 ? [id] : [...choice.characters, id].slice(-maxC);
            setChoice({ ...choice, characters: next });
          }}
        />
      )}
      {hints.length > 0 && (
        <div className="col" style={{ marginTop: 12 }}>
          {hints.map((h, i) => (
            <HintView key={i} hint={h} lookup={lookup} onApply={(hh) => (apply(hh.effects ?? []), onClose())} />
          ))}
        </div>
      )}
      {ready && effects.length > 0 && <EffectPreview game={game} effects={effects} />}
    </Sheet>
  );
}

export function EffectPreview({ game, effects }: { game: Game; effects: Effect[] }) {
  const lines = describeEffects(game, effects);
  if (!lines.length) return null;
  return (
    <div className="effects">
      <div className="label" style={{ marginBottom: 4 }}>
        Will happen
      </div>
      {lines.map((l, i) => (
        <div key={i} className="small">
          • {l}
        </div>
      ))}
    </div>
  );
}

export function describeEffects(game: Game, effects: Effect[]): string[] {
  const lookup = makeLookup(game.script);
  const nm = (id: string) => game.seats.find((s) => s.id === id)?.name ?? '?';
  const out: string[] = [];
  for (const e of effects) {
    switch (e.type) {
      case 'reminder':
        out.push(`Place ${lookup(e.source)?.name ?? ''} “${e.label}” on ${nm(e.seatId)}`);
        break;
      case 'removeReminder':
        if (e.seatId) out.push(`Remove “${e.label ?? lookup(e.source)?.name}” from ${nm(e.seatId)}`);
        break;
      case 'kill':
        out.push(`${nm(e.seatId)} dies${e.deferred ? ' (at dawn)' : ''}`);
        break;
      case 'cancelDeath':
        out.push(`${nm(e.seatId)} no longer dies tonight`);
        break;
      case 'revive':
        out.push(`${nm(e.seatId)} comes back to life`);
        break;
      case 'setCharacter':
        out.push(`${nm(e.seatId)} becomes the ${lookup(e.character)?.name ?? e.character}`);
        break;
      case 'setPerceived':
        out.push(e.character ? `${nm(e.seatId)} thinks they are the ${lookup(e.character)?.name}` : `${nm(e.seatId)} knows their true character`);
        break;
      case 'setAlignment':
        out.push(`${nm(e.seatId)} turns ${e.alignment}`);
        break;
      case 'ghostVote':
        out.push(`${nm(e.seatId)} ${e.has ? 'gets their ghost vote back' : 'loses their ghost vote'}`);
        break;
      case 'win':
        out.push(`${e.winner === 'good' ? 'Good' : 'Evil'} wins — ${e.reason}`);
        break;
      case 'log':
        out.push(e.text);
        break;
      case 'execute':
        out.push(`${nm(e.seatId)} is executed${e.dies === false ? ' (but survives)' : ''}`);
        break;
      case 'swapSeats':
        out.push(`${nm(e.a)} and ${nm(e.b)} swap seats`);
        break;
      case 'setVoteCount':
        out.push(`The vote count becomes ${e.count}`);
        break;
      case 'addBluff':
        out.push(`Add ${lookup(e.character)?.name} as a bluff`);
        break;
      default:
        break;
    }
  }
  return out;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (e) {
    console.error(e);
    return fallback;
  }
}

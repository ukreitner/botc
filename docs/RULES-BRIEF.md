# Brief: implementing character rules

The Clocktower Grimoire is being rebuilt as a TypeScript web app for a
Blood on the Clocktower **storyteller**. You implement the rules for a set of
characters so that running a game is easy and *correct*.

## Philosophy (read this twice)

The storyteller is always in charge. Rules never silently change the game.
For each character you:

* **Night steps** (`firstNight` / `otherNight: NightAction`):
  * `wake`: when the step is skipped (e.g. Ravenkeeper only if killed tonight,
    "once per game" already used, Slayer-style day-only abilities don't wake).
    Return `true` or a short reason string ("Already used", "Didn't die tonight").
    A dead holder is skipped automatically unless `worksWhenDead: true`.
  * `choose`: what the player picks (count, min, filter with a *reason* for each
    illegal seat, characters from a pool, optional yes/no). Prompt text is a
    short question: "Who does the Monk protect?"
  * `info`: the **TRUE** answer for information abilities, computed from the
    grimoire, as an `InfoResult` with a big `headline` ("Show 1 finger",
    "Nod YES", "Show the Monk token, point at Ana & Ben"), a short `detail`
    explaining the maths, ready-made `cards` the storyteller can flash to the
    player, and `caveats` (use `caveats(ctx)` from common.ts — drunk/poisoned,
    Vortox, Spy/Recluse misregistration — plus anything specific).
    If info needs choices first (Fortune Teller), return null until chosen.
  * `resolve`: proposed `Effect[]` applied when the storyteller confirms:
    reminders (use the character's official reminder labels from
    `src/data/characters.json` *exactly*), deferred deaths (always via
    `proposeDeath` from common.ts so protections are checked), character /
    alignment changes, memory.
    If the holder is drunk/poisoned (`isImpaired(ctx)`), an *action* ability
    should usually do nothing: return `[]` and add a hint saying so.
  * `hints`: anything the storyteller must not forget given this choice
    ("Ben is the Soldier — the Imp's kill fails", "Star pass: choose a
    Minion to become the Imp" with a one-tap `effects` + `action` label).
* **Protection** (`protects`): Monk/Soldier/Innkeeper/Tea Lady/Fool... answer
  "would this target survive this kind of death?" — `proposeDeath` asks every
  character in play, so the Imp file never needs to know about the Monk.
* **Reminder expiry** (`expires`): e.g. Poisoner `{ Poisoned: 'dusk' }`, Monk
  `{ Safe: 'dawn' }`. Removed automatically at that moment.
* **Setup** (`distribution` for [+N Outsiders]-style modifiers; `setup`
  tasks like "choose the Fortune Teller's red herring"; `perceivedPool` for
  characters who think they are something else — Drunk, Lunatic, Marionette).
* **Day** (`day: DayAction[]`): Slayer shot, Gossip statement, etc.
* **Triggers**: `onNominate`, `onExecute`, `onDeath`, `atDawn`, `atDusk`,
  `check` (ongoing win conditions / reminders), `evilInfo` (first night
  Minion/Demon info notes), `asPerceived` (what happens when the deluded
  holder "acts" — e.g. the Lunatic). Return `Hint`s; attach one-tap `effects`
  + an `action` label when the consequence is mechanical ("Saint executed —
  evil wins" → `{type:'win'}`; "Virgin: Ana is executed" → kill).
* `tips`: 1–3 short storyteller tips for tricky rulings (shown in the
  reference and seat sheet).

Quality bar: a seasoned storyteller would agree with every computed answer,
every legal-target filter and every hint. Use the official rules / almanac /
wiki rulings and jinxes (jinxes are in `src/data/night.json` and will be shown
by the UI generally, but implement any that change *your* character's
behaviour). Short, verb-first, storyteller-friendly text using player names.
Prefer fewer, high-value hints over noise.

## Files to read first

* `src/rules/types.ts` — the contract (AbilityRules, NightAction, Effect, Hint, RuleCtx, Helpers)
* `src/rules/common.ts` — shared helpers (choosePlayers, notSelf, aliveOnly,
  moveReminder, remindOnTargets, proposeDeath, protections, numberInfo,
  yesNoInfo, caveats, isImpaired)
* `src/rules/ctx.ts` — helper implementations (neighbours, alive neighbours,
  impairments, misregistration, diedTonight, executedOn, lastChoice, shownTo, memory)
* `src/engine/types.ts`, `src/engine/game.ts` (effects, phases, execution),
  `src/engine/night.ts` (night step building; perceived characters),
  `src/engine/resolve.ts` (stepOutcome — exactly what the UI shows),
  `src/engine/hints.ts` (how trigger hooks are run), `src/engine/setup.ts`
* `src/rules/chars/tb.ts` — the worked example (Poisoner, Empath)
* `src/test/util.ts` + `src/test/engine.test.ts` — test helpers & example tests
* Data: `src/data/characters.json` (ability text, reminder labels),
  `src/data/guide.json` (detailed storyteller instructions per character,
  per channel: first / other / setup / day / reference — great source),
  `src/data/night.json` (official night order + jinxes)

Memory conventions: `ctx.game.memory` is free-form; namespace keys with your
character id: `slayer:used:<seatId>`. The engine already records each night
choice under `choice:<charId>`, `choice:<charId>:<seatId>` and
`choice:<charId>:night<N>` (read with `ctx.h.lastChoice` or `ctx.h.mem`).

## Rules of engagement

* Edit ONLY your two files: `src/rules/chars/<group>.ts` and
  `src/rules/chars/<group>.test.ts`. Several agents work in parallel on the
  other group files. Do not edit shared files; if you need a helper, write it
  in your file. If the contract or engine is missing something you need,
  work around it locally and report the gap precisely.
* If `npx tsc --noEmit -p .` reports errors in files that are not yours,
  ignore them; your files must be clean. Run your tests with
  `npx vitest run src/rules/chars/<group>.test.ts`.
* Write tests for every character's key behaviour plus the important
  interactions (poisoned/drunk holder, protection, misregistration, deaths,
  once-per-game, star passes...). Tests document rulings — make them real.
* Do not commit. Do not touch git.
* Final report (≤ 300 words): what you implemented, rulings you decided on
  where the rules are ambiguous, and any engine/contract gaps (precise:
  what's missing, which character needs it, suggested API).

# Clocktower Grimoire

A storyteller's grimoire for running **Blood on the Clocktower** in person.
It runs in any browser, installs as an app (PWA) and is also packaged as an
Android APK. Everything works offline.

**Use it:** https://ukreitner.github.io/botc/ — or install the APK from the
[latest release](https://github.com/ukreitner/botc/releases/tag/latest-apk).

## What it does

**Set up in a minute**
- Pick a script (Trouble Brewing, Bad Moon Rising, Sects & Violets,
  Salt & Lantern, or import any script JSON / link / file, homebrew included).
- Add players in seating order; names are remembered for next time.
- Random legal bag with setup modifiers applied (Baron, Fang Gu, Vigormortis,
  Godfather notes, Kazali, Atheist...), or pick characters by hand.
- A checklist for everything before night one: the Drunk's fake character,
  the Fortune Teller's red herring, Evil Twin, Village Idiot, Lunatic,
  Marionette seating, Bounty Hunter, demon bluffs, fabled.
- Pass-the-phone hand-out so each player privately sees their token.

**The grimoire**
- The town square circle with official art, reminder tokens fanned toward the
  centre, shrouds, ghost votes, travellers, "thinks they are" badges.
- Tap a seat for everything about that player: kill/revive, alignment,
  character, reminders, day abilities (Slayer shot, Gossip, Psychopath...),
  storyteller tips, relevant jinxes, notes.
- Unlimited undo/redo, autosave, several games side by side, backup/restore.

**The night, step by step**
- The real wake order for the characters in play (including what a Drunk or
  Lunatic *thinks* they are, Ravenkeeper only when killed, once-per-game
  abilities only until used, dead seats skipped).
- Tap players in the circle to record choices; illegal targets are dimmed
  with the reason.
- The **true answer** for every information ability (Empath, Chef,
  Fortune Teller with red herring, Washerwoman/Librarian/Investigator pairs,
  Undertaker, Clockmaker, Oracle, Dreamer, Shugenja, Cartographer,
  Navigator, ...) with every reason you may or must lie: drunk, poisoned,
  Vortox, Spy/Recluse misregistration, jinxes.
- One tap applies the consequences: reminders placed, deaths queued for
  dawn, protections checked (Monk, Soldier, Innkeeper, Tea Lady, Fool,
  Lighthouse Keeper, Harbourmaster...), star passes, Scarlet Woman,
  Snake Charmer swaps, Pit-Hag, Siren conversions.
- Full-screen cards to show players: YOU ARE, THIS PLAYER IS, numbers,
  yes/no, bluffs, minions — or build any card yourself. Cards shown are
  remembered (the Smuggler replays them).

**The day**
- Nominations by tapping nominator then nominee; hints fire at the right
  moment (Virgin, Butler, Witch, Golem, Goblin...).
- A clockwise voting sweep that spends ghost votes, tracks who is on the
  block, ties, and the votes needed to beat.
- Execution with its consequences (Saint, Mastermind, Albatross...), win
  condition checks, discussion timer, end of day.

**And** a town-square public view for the players, the game log, notes,
travellers and fabled mid-game, a full character almanac with storyteller
guides, light bells at dusk and dawn, haptics, and keep-awake.

## How the rules work

The storyteller is always in charge: rules never silently change the game.
Each character's rules (in `src/rules/chars/`) describe what its night step
asks for, compute the true answer, propose effects you confirm with one tap,
and raise hints at nominations, executions, deaths, dusk and dawn. All 181
official characters, the travellers, fabled and loric, and the 12
Salt & Lantern homebrews are covered, with over 300 rules tests.

## Development

```sh
npm install
npm run icons     # fetch the official character art (not committed)
npm run dev       # http://localhost:5173
npm test          # rules tests
npm run build     # typecheck + production build in dist/
```

Android: `npm run android` builds the web bundle and syncs it into the
Capacitor project in `android/`; open that in Android Studio or run
`./gradlew assembleDebug` inside it. CI builds and publishes the APK, signed
with the same key as earlier releases so it updates in place.

Layout:
- `src/engine` — game state, effects, phases, night order, setup maths
- `src/rules` — the rules contract (`types.ts`), helpers and per-edition character rules + tests
- `src/ui` — React UI (grimoire, night/day panels, sheets, cards)
- `src/data` — official character data, night order, jinxes, storyteller guide, scripts
- `tools` — data regeneration (`DATA.md`), icon fetching

Blood on the Clocktower is a trademark of Steven Medway and The Pandemonium
Institute. This is an unofficial fan-made storyteller tool. Character art is
fetched at build time and not redistributed in this repository.

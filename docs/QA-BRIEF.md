# Brief: playtesting the Clocktower Grimoire as a storyteller

You are an experienced Blood on the Clocktower storyteller playtesting a
rebuilt grimoire web app before game night. Your job: run a **complete game**
through the real UI, find everything that is wrong, confusing or slow for a
storyteller, and fix what you can.

## Running the app

```sh
cd /Users/ukreitner/.t3/worktrees/botc/t3-66e32182
npx vite build && npx vite preview --port <your port> --strictPort &   # each agent uses its own port
node tools/qa/run.mjs <steps.mjs> http://localhost:<port>/ 412 915  # phone; use 1280 800 for tablet
```

`tools/qa/run.mjs` drives a headless Chrome with Playwright; your
`steps.mjs` exports `default async (page, shot) => {...}`; `shot('name')`
writes `/tmp/qa/<name>.png` (use a unique prefix per agent, e.g.
`shot('tb-12-dawn')`). Look at every screenshot with the Read tool —
that is how you see the app. Page errors are printed at the end of a run.
Each run starts with fresh storage, so script the whole flow from the home
screen (see `tools/qa/examples/*.mjs` for working examples, or read
`src/ui/screens/*.tsx` and `src/ui/game/*.tsx` for the labels to click).

## What to check

* Rules correctness of everything the app tells the storyteller: computed
  info, legal targets, hints, effects, night order, setup, win conditions —
  against the official rules (and docs/salt-and-lantern.md for S&L).
* The flow: could a storyteller run a real table with this, one-handed, in
  a dim room, without getting lost? Too many taps? Missing undo? Text that
  is wrong or unclear? Anything that leaks secrets on player-facing cards?
* Visual problems: overlap, clipping, unreadable text, broken art.
* Crashes and console errors.

## Fixing

* Rules bugs: fix in `src/rules/chars/<edition>.ts` (+ add a test in the
  matching `.test.ts`). Engine bugs: `src/engine/*`. UI bugs: `src/ui/*`.
* Other agents are fixing things in parallel. Keep changes focused and
  small; re-read a file right before editing it. Do not reformat files.
* Must stay green: `npx tsc --noEmit -p .` and `npx vitest run`.
* Do not commit or touch git.

## Report (≤ 300 words)

What you played, what you fixed (file + one line each), and what you found
but did not fix (with the exact repro), most important first.

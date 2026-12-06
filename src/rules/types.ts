// The contract every character's rules implement.
//
// Philosophy: the storyteller is always in charge. Rules never silently
// change the game. They
//   * describe what a night step asks for (who to pick, what to show),
//   * compute the TRUE answer for information abilities and flag every
//     reason the storyteller might/must deviate (drunk, poisoned,
//     misregistration, Vortox, jinxes, ...),
//   * propose Effects (place reminder, queue death, change character, ...)
//     which the storyteller confirms with one tap, and
//   * raise Hints at the moments that matter (nominations, executions,
//     deaths, dawn, dusk) so nothing is forgotten.
import type { Alignment, Card, Character, DeathCause, Game, Nomination, Seat, StepChoice, Team } from '../engine/types';

export type HintLevel = 'info' | 'warn' | 'rule' | 'win';

export interface Hint {
  level: HintLevel;
  text: string;
  /** Character id the hint is about (renders its token). */
  source?: string;
  /** Effects the storyteller can apply from the hint with one tap. */
  effects?: Effect[];
  /** Label for the apply button, e.g. "Mark Ben dead". */
  action?: string;
}

export type Effect =
  | { type: 'reminder'; seatId: string; source: string; label: string }
  | { type: 'removeReminder'; seatId?: string; source: string; label?: string } // seatId omitted = from everyone
  | { type: 'kill'; seatId: string; cause: DeathCause; by?: string; /** night: queue until dawn instead of now */ deferred?: boolean }
  | { type: 'cancelDeath'; seatId: string } // remove a queued (deferred) death
  | { type: 'revive'; seatId: string }
  | { type: 'setCharacter'; seatId: string; character: string; /** keep current alignment instead of the new team's default */ keepAlignment?: boolean }
  | { type: 'setPerceived'; seatId: string; character: string | null }
  | { type: 'setAlignment'; seatId: string; alignment: Alignment }
  | { type: 'ghostVote'; seatId: string; has: boolean }
  | { type: 'memory'; key: string; value: unknown }
  | { type: 'win'; winner: Alignment; reason: string }
  | { type: 'log'; text: string; seats?: string[] }
  | { type: 'addBluff'; character: string }
  /**
   * Execute a player outside (or as the result of) a vote: records
   * game.executions (so "was anyone executed today" rules see it) and kills
   * them unless `dies === false` (Fool, Zombuul, Devil's Advocate...).
   */
  | {
      type: 'execute';
      seatId: string;
      dies?: boolean;
      by?: string;
      nominationId?: string;
      /** Replace today's execution of this seat (Scapegoat): its execution & death records are removed and it is revived. */
      insteadOf?: string;
    }
  /** Override a nomination's tally (Bureaucrat, Thief, Legion, Voudon). null = back to the raw vote count. */
  | { type: 'setVoteCount'; nominationId: string; count: number | null }
  /** Swap two players' seats (Matron). Seat order drives neighbours. */
  | { type: 'swapSeats'; a: string; b: string };

/** What a protection hook may return besides a plain reason string. */
export interface ProtectResult {
  reason: string;
  /** Effects applied if the storyteller accepts the protection (Fool: No Ability). */
  effects?: Effect[];
  /**
   * false = a note only: the death still happens unless the storyteller
   * changes it (Mayor's redirect). Default true.
   */
  blocks?: boolean;
}

export interface ChooseSpec {
  /** Number of players to pick (max). 0 = none. */
  players?: number;
  /** Minimum players required (defaults to `players`). Use 0 for "may choose". */
  minPlayers?: number;
  /** Number of characters to pick from a list. */
  characters?: number;
  /** Which characters may be picked (defaults to script characters). */
  characterPool?: (ctx: RuleCtx) => string[];
  /** Returns null if the seat is a legal pick, or a short reason it isn't. */
  playerFilter?: (ctx: RuleCtx, seat: Seat, picked: Seat[]) => string | null;
  /** Prompt shown above the picker ("Who does the Poisoner choose?"). */
  prompt?: string;
  /** Offer a yes/no toggle (e.g. "Does the Gambler/Slayer use it?") */
  yesNo?: { prompt: string; yes?: string; no?: string };
  /** Offer a free-text field, stored in `choice.note` (Mezepheles word, Yaggababble phrase, Amnesiac guess). */
  text?: { prompt: string; placeholder?: string };
  /**
   * Dynamic maximum number of players, overriding `players` when present
   * (Al-Hadikhia, Kazali...). Use `maxPlayers(ctx, spec)` from common.ts to read it.
   */
  maxPlayersFn?: (ctx: RuleCtx) => number;
}

/** A computed piece of information to give a player. */
export interface InfoResult {
  /** Headline, e.g. "Show 1 finger", "Nod YES", "Show the Monk token and point at Ana & Ben". */
  headline: string;
  /** Short explanation of how it was computed. */
  detail?: string;
  /** Pre-filled card(s) to show. */
  cards?: Card[];
  /** Reasons the storyteller may or must give something else. */
  caveats?: Hint[];
  /** Effects to apply when the storyteller confirms this info (e.g. Washerwoman's Townsfolk/Wrong reminders). */
  effects?: Effect[];
  /**
   * Cards shown to players OTHER than the step's holder (Siren's convert,
   * Widow's "Know" player, Harpy's target...). confirmStep records them so
   * Widow/Smuggler-style replays and `h.shownTo` see them.
   */
  shownTo?: { seatId: string; card: Card }[];
}

export interface NightAction {
  /**
   * Should the holder wake? Return true, or a string explaining why not
   * (shown greyed out in the night list). Default: wakes if alive (or the
   * ability works when dead per `worksWhenDead`).
   */
  wake?: (ctx: RuleCtx) => true | string;
  /** What to pick. */
  choose?: ChooseSpec;
  /**
   * Preselected choice when the step opens (e.g. the ability already chosen
   * at setup — Boffin, Storm Catcher). The storyteller can still change it.
   */
  suggest?: (ctx: RuleCtx) => StepChoice | null;
  /** Computed info / answer, given the current choice. */
  info?: (ctx: RuleCtx, choice: StepChoice) => InfoResult | null;
  /** Effects proposed when the step is confirmed with this choice. */
  resolve?: (ctx: RuleCtx, choice: StepChoice) => Effect[];
  /** Warnings/notes about this choice (e.g. "Ben is Safe – the Imp's kill fails"). */
  hints?: (ctx: RuleCtx, choice: StepChoice) => Hint[];
  /** Cards to offer as quick buttons (even without computing info). */
  cards?: (ctx: RuleCtx, choice: StepChoice) => Card[];
  /**
   * Demon steps only: keep the step when the Exorcist chose this Demon (the
   * rule handles it itself — e.g. the Pukka's poisoned player still dies).
   */
  actsWhenExorcised?: boolean;
}

export interface SetupTask {
  id: string;
  /** e.g. "Choose the Fortune Teller's red herring" */
  label: string;
  choose: ChooseSpec;
  /** Suggested default choice (random legal option is fine). */
  suggest?: (ctx: RuleCtx) => StepChoice | null;
  resolve: (ctx: RuleCtx, choice: StepChoice) => Effect[];
  /** True if this task is already satisfied (e.g. token already placed). */
  done?: (ctx: RuleCtx) => boolean;
}

export interface DayAction {
  id: string;
  label: string; // "Slayer shot"
  /** Whether this can be used now; string = reason not. */
  available?: (ctx: RuleCtx) => true | string;
  choose?: ChooseSpec;
  resolve: (ctx: RuleCtx, choice: StepChoice) => Effect[];
  hints?: (ctx: RuleCtx, choice: StepChoice) => Hint[];
}

export interface Distribution {
  townsfolk: number;
  outsider: number;
  minion: number;
  demon: number;
}

export interface AbilityRules {
  id: string;
  /** Wakes / acts while dead (e.g. Ravenkeeper on death, Zombuul...). Default false. */
  worksWhenDead?: boolean;
  firstNight?: NightAction;
  otherNight?: NightAction;
  /** Setup modifiers to the bag distribution, given player count. */
  distribution?: (d: Distribution, players: number) => Distribution;
  /** Things the storyteller must do before night 1 (red herring, Drunk's character, ...). */
  setup?: SetupTask[];
  /**
   * Can a player who holds this character be given a different "perceived"
   * character (Drunk/Lunatic/Marionette)? Returns the pool of characters the
   * player may think they are.
   */
  perceivedPool?: (ctx: RuleCtx) => string[];
  /** Day abilities the storyteller can trigger (Slayer shot, ...). */
  day?: DayAction[];
  /** Hints when someone is nominated. ctx.seat = holder of this character. */
  onNominate?: (ctx: RuleCtx, nominatorId: string, nomineeId: string) => Hint[];
  /** Hints when a player is executed (or about to be). */
  onExecute?: (ctx: RuleCtx, executedId: string) => Hint[];
  /** Hints when a player dies (any cause). */
  onDeath?: (ctx: RuleCtx, deadId: string, cause: DeathCause) => Hint[];
  /** Hints at dawn (after deaths resolved). */
  atDawn?: (ctx: RuleCtx) => Hint[];
  /** Hints at dusk (start of a night). Include reminder cleanup here via effects. */
  atDusk?: (ctx: RuleCtx) => Hint[];
  /** Ongoing win-condition / state check, evaluated after every change. */
  check?: (ctx: RuleCtx) => Hint[];
  /**
   * Reminder lifetime: labels that should be removed automatically at the
   * given moment. 'dusk' = start of next night, 'dawn' = end of night.
   */
  expires?: Record<string, 'dusk' | 'dawn'>;
  /**
   * Protection this character's holder grants (Monk, Soldier, Innkeeper,
   * Tea Lady, Fool, Lighthouse Keeper...). ctx.seat = the protector's seat.
   * Return a short reason if `target` would not die from this kind of death,
   * else null. The engine asks every in-play character before proposing a
   * death, and shows the reasons as hints (the storyteller decides).
   */
  protects?: (ctx: RuleCtx, target: Seat, kind: 'demon' | 'night' | 'execution' | 'day', by: string) => string | ProtectResult | null;
  /** How this character registers by default to info abilities (Spy/Recluse handled by helpers). */
  misregisters?: boolean;
  /**
   * Notes for the first-night Minion info / Demon info steps (Snitch, Lunatic,
   * Marionette, Magician, Widow, Lil' Monsta, Kazali, Summoner...).
   * ctx.seat = holder of this character.
   */
  evilInfo?: (ctx: RuleCtx, step: 'minionInfo' | 'demonInfo') => Hint[];
  /**
   * Called when a seat holding THIS character runs a night step for a
   * character it only believes it has (Drunk-as-Empath, Lunatic-as-Imp,
   * Marionette-as-...). The perceived character's own `resolve` effects are
   * NOT applied in that case; return what should happen instead (e.g. the
   * Lunatic places Chosen reminders; the real Demon learns the choice).
   * ctx.seat = the deluded seat; ctx.characterId = this (actual) character.
   */
  asPerceived?: (ctx: RuleCtx, perceived: string, choice: StepChoice) => { effects: Effect[]; hints: Hint[] };
  /** Hints once a vote has been tallied (closeVote). ctx.seat = holder. */
  onVoteClosed?: (ctx: RuleCtx, nomination: Nomination) => Hint[];
  /**
   * Change the votes needed to put a nominee on the block (Voudon: 1).
   * `base` = the current threshold. Return undefined for no change.
   */
  voteThreshold?: (ctx: RuleCtx, nomination: Nomination, base: number) => number | undefined;
  /**
   * Nominations today are not voted on (Riot day 3: every nominee dies and
   * nominates again). Return the reason, or undefined when voting is normal.
   */
  noVote?: (ctx: RuleCtx) => string | undefined;
  /**
   * Seats that may still nominate after today's execution (Butcher: "after
   * the 1st execution, you may nominate again"). ctx.seat = holder.
   */
  nominatesAfterExecution?: (ctx: RuleCtx) => string[];
  /**
   * Override whether the first-night Minion info / Demon info step happens:
   * `true` forces it (Toymaker below 7 players), a string skips it with that
   * reason (Lil' Monsta, Kazali, Summoner, Poppy Grower...). undefined = no
   * opinion. Skips win over forces.
   */
  evilInfoWakes?: (ctx: RuleCtx, step: 'minionInfo' | 'demonInfo') => true | string | undefined;
  /**
   * Abilities this seat holds besides its own character (Philosopher's
   * chosen character, Cannibal's last executee, Pixie once it has the ability,
   * Boffin's Demon, Alchemist's Minion, Apprentice...). The engine adds their
   * night steps, day actions and trigger hooks for the seat (ctx.seat = this
   * seat, ctx.characterId = the gained character).
   */
  actsAs?: (ctx: RuleCtx) => string[];
  /**
   * Abilities this character gives to OTHER seats (Boffin: the Demon has a
   * good ability). Handled like actsAs on the receiving seat.
   */
  grants?: (ctx: RuleCtx) => { seatId: string; character: string }[];
  /**
   * The holder is marked dead but is really alive (Zombuul after its first
   * "death"). Return the effects of truly dying, or null when not faking.
   * proposeDeath uses it instead of saying "already dead".
   */
  fakeDeath?: (ctx: RuleCtx) => Effect[] | null;
  /**
   * Adjust the engine's generic win hint (no Demon alive / 2 players left).
   * Return undefined = no change, null = suppress it, or a replacement hint.
   * ctx.seat = holder. (Scarlet Woman, Zombuul, Mastermind, Lil' Monsta, Heretic, Mayor...)
   */
  modifyWin?: (ctx: RuleCtx, win: GenericWin) => Hint | null | undefined;
  /**
   * Rewrite ANOTHER character's night choice before it resolves (Wrecker
   * redirecting a Fortune Teller's pick). ctx.seat = holder of this
   * character; `actor` = the seat whose step is running. Return the choice to
   * resolve plus hints for the storyteller, or null for no change.
   */
  redirectChoice?: (ctx: RuleCtx, characterId: string, actor: Seat | null, choice: StepChoice) => { choice: StepChoice; hints: Hint[] } | null;
  /**
   * React to ANOTHER character's night choice (Goon: the first player to
   * choose them is drunk). ctx.seat = holder of this character; `actor` = the
   * seat whose step is running. `cancel` drops that step's effects (except
   * memory/log bookkeeping); `effects` are added either way.
   */
  chosenBy?: (ctx: RuleCtx, characterId: string, actor: Seat | null, choice: StepChoice) => { effects: Effect[]; hints: Hint[]; cancel?: boolean } | null;
  /** Storyteller tips shown in the reference sheet and seat sheet. */
  tips?: string[];
}

export interface GenericWin {
  kind: 'demonDead' | 'finalTwo';
  winner: Alignment;
  hint: Hint;
}

/** Everything a rule needs to look at. Built by the engine; pure & read-only. */
export interface RuleCtx {
  game: Game;
  /** The seat holding the character whose rule is running (null for fabled/global). */
  seat: Seat | null;
  /** The character id whose rule is running. */
  characterId: string;
  /** Night number (current night or day number). */
  n: number;
  isFirstNight: boolean;
  char: (id: string | null | undefined) => Character | undefined;
  h: Helpers;
}

export interface Helpers {
  seatById(id: string): Seat | undefined;
  name(id: string): string; // seat name
  charName(id: string | null | undefined): string;
  team(seat: Seat): Team | undefined; // actual team of the seat's character
  /** All seats in clockwise order (players only, travellers included). */
  seats(): Seat[];
  alive(): Seat[];
  /** Seats holding character id (actual). */
  holders(characterId: string): Seat[];
  /** True if the character is held by any seat (alive or dead). */
  inPlay(characterId: string): boolean;
  /** True if any alive seat holds it. */
  aliveInPlay(characterId: string): boolean;
  /** Alive neighbours (skipping dead), optionally skipping extra seats (Stowaway). */
  aliveNeighbours(seat: Seat, opts?: { skip?: (s: Seat) => boolean }): [Seat, Seat] | null;
  /** Immediate neighbours (dead or alive), optionally skipping. */
  neighbours(seat: Seat, opts?: { skip?: (s: Seat) => boolean }): [Seat, Seat] | null;
  /** Clockwise distance from a to b in seats (optionally skipping seats). */
  clockwise(a: Seat, b: Seat, opts?: { skip?: (s: Seat) => boolean }): Seat[]; // seats strictly between, clockwise from a to b
  isEvil(seat: Seat): boolean;
  isGood(seat: Seat): boolean;
  /**
   * True if the seat is drunk or poisoned: drunk/poisoned reminders, is the
   * Drunk, Minstrel's "Everyone Is Drunk"... A deluded seat (Lunatic,
   * Marionette) only counts while running the character it *thinks* it is.
   * Spent-ability markers ("No Ability" from its own character) do not count.
   */
  isDrunkOrPoisoned(seat: Seat): boolean;
  /** Reasons a seat is drunk/poisoned (for caveat text). */
  impairments(seat: Seat): string[];
  /** Why the seat has lost its ability (Preacher, Angel/Hell's Librarian "No Ability"...), or null. */
  lostAbility(seat: Seat): string | null;
  hasLostAbility(seat: Seat): boolean;
  /** Could this seat register as something it isn't (Spy, Recluse, ...)? Returns a description or null. */
  misregistration(seat: Seat): string | null;
  /** True if a reminder (source/label, label case-insensitive) sits on the seat. */
  hasReminder(seat: Seat, source: string, label?: string): boolean;
  /** Seats carrying a given reminder. */
  withReminder(source: string, label?: string): Seat[];
  /** Is the Vortox (alive, sober) in play – townsfolk info must be false. */
  vortoxActive(): boolean;
  /** Info caveats for a townsfolk info ability held by ctx.seat (drunk/poison/vortox). */
  infoCaveats(seat: Seat): Hint[];
  /** Characters on the script, by team. */
  scriptCharacters(team?: Team): string[];
  /** Characters in play (actual characters of seats). */
  inPlayCharacters(): string[];
  /** Characters on the script NOT in play. */
  notInPlay(team?: Team): string[];
  /** Deaths recorded this night (applied + queued). */
  diedTonight(): Seat[];
  /** Executions of a given day (default: the most recent day). */
  executedOn(day?: number): Seat | null;
  /** Last choice this character made on a previous night (by step id). */
  lastChoice(characterId: string, seatId?: string): StepChoice | null;
  /** Cards shown to a seat on a given night. */
  shownTo(seatId: string, night: number): Card[];
  /** Random pick helper (deterministic per call site is fine). */
  pick<T>(arr: T[]): T | undefined;
  /** Memory get/key helpers */
  mem<T = unknown>(key: string): T | undefined;
  /** Demon seats (actual demon team). */
  demons(): Seat[];
  minions(): Seat[];
  /** Number of alive players excluding travellers? (no: all alive incl. travellers) */
  aliveCount(): number;
}

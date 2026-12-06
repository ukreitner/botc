// Core data model for the grimoire. Everything here is plain JSON so a Game
// can be persisted, undone (snapshot) and shared without custom serialisers.

export type Team =
  | 'townsfolk'
  | 'outsider'
  | 'minion'
  | 'demon'
  | 'traveller'
  | 'fabled'
  | 'loric';

export type Alignment = 'good' | 'evil';

export interface Jinx {
  id: string; // the other character
  reason: string;
}

export interface Character {
  id: string;
  name: string;
  team: Team;
  edition: string; // tb | bmr | sv | exp | fabled | loric | homebrew
  ability: string;
  flavor?: string;
  setup: boolean; // ability text contains a [setup modifier]
  firstNightReminder: string;
  otherNightReminder: string;
  /** Reminder tokens this character's ability uses (copies repeated). */
  reminders: string[];
  /** Reminders that exist whenever the character is on the script (e.g. "Is The Drunk"). */
  remindersGlobal: string[];
  /** Night order position; 0 = does not wake. Higher = later. */
  firstNight: number;
  otherNight: number;
  image?: string; // relative URL for homebrew art
  homebrew?: boolean;
  jinxes?: Jinx[];
}

export interface Script {
  id: string;
  name: string;
  author?: string;
  /** Character ids on the script (official or homebrew), in sheet order. */
  characters: string[];
  /** Full definitions of any homebrew characters on the script. */
  homebrew: Character[];
  /** Optional explicit night orders (ids incl. DUSK/MINION_INFO/DEMON_INFO/DAWN markers). */
  firstNight?: string[];
  otherNight?: string[];
  builtin?: boolean;
  /** Script-specific jinxes (homebrew), merged with official ones. */
  jinxes?: { a: string; b: string; reason: string }[];
}

export interface Reminder {
  id: string;
  /** Character id whose token this is, or 'generic'. */
  source: string;
  label: string;
}

export interface Seat {
  id: string;
  name: string;
  /** The character actually held (what the grimoire shows). */
  character: string | null;
  /**
   * What the player believes they are, when different (Drunk, Lunatic,
   * Marionette, ...). Cards like "YOU ARE" show this.
   */
  perceived?: string | null;
  alignment: Alignment;
  dead: boolean;
  /** True while the dead player still has their ghost vote. */
  ghostVote: boolean;
  reminders: Reminder[];
  isTraveller: boolean;
  note: string;
}

export type Phase =
  | { kind: 'setup' }
  | { kind: 'night'; n: number }
  | { kind: 'day'; n: number }
  | { kind: 'over'; winner: Alignment | null; reason: string };

export interface Nomination {
  id: string;
  day: number;
  nominator: string; // seat id ('' = storyteller / unknown)
  nominee: string;
  /** Seat ids that raised a hand, in clockwise vote order. */
  votes: string[];
  /** Manual override of the vote count (e.g. Bureaucrat 3 votes). */
  voteCount?: number;
  exile?: boolean; // traveller exile
  closed: boolean; // voting finished
}

export type CardKind =
  | 'youAre' // YOU ARE + character(s)
  | 'thisPlayerIs' // THIS PLAYER IS + character
  | 'thisCharacterSelectedYou'
  | 'theseAreYourMinions'
  | 'thisIsTheDemon'
  | 'bluffs' // THESE CHARACTERS ARE NOT IN PLAY
  | 'youAreGood'
  | 'youAreEvil'
  | 'number'
  | 'yes'
  | 'no'
  | 'characters' // a set of characters with optional caption
  | 'custom'; // free text

export interface Card {
  kind: CardKind;
  characters?: string[];
  players?: string[]; // seat ids (rendered as names)
  number?: number;
  text?: string; // caption / custom text
}

/** A card shown to a player during the night (kept for Smuggler/Widow etc. replays). */
export interface ShownCard {
  night: number;
  seatId: string; // who it was shown to
  stepId: string;
  card: Card;
}

export type DeathCause =
  | 'execution'
  | 'demon'
  | 'night' // other night death
  | 'day' // other day death (Slayer, Virgin, ...)
  | 'other';

export interface DeathRecord {
  seatId: string;
  phase: 'night' | 'day';
  n: number;
  cause: DeathCause;
  by?: string; // character id that caused it
}

export interface Execution {
  day: number;
  seatId: string;
  died: boolean;
  nominationId?: string;
}

export interface LogEntry {
  id: string;
  at: number; // timestamp
  phase: 'setup' | 'night' | 'day' | 'over';
  n: number;
  text: string;
  /** Seat ids mentioned (for filtering by player). */
  seats?: string[];
  kind?: 'death' | 'revive' | 'execution' | 'nomination' | 'card' | 'choice' | 'character' | 'alignment' | 'phase' | 'note' | 'info';
}

export interface StepChoice {
  targets: string[]; // seat ids, in the order picked
  characters: string[];
  yes?: boolean; // an optional yes/no decision (e.g. "use ability tonight")
  note?: string;
}

/** A death or other consequence the storyteller has queued for dawn. */
export interface PendingDeath {
  seatId: string;
  by: string; // character id
  cause: DeathCause;
}

export interface NightProgress {
  n: number;
  /** Step ids the storyteller has marked done. */
  done: string[];
  /** Step ids explicitly skipped. */
  skipped: string[];
  choices: Record<string, StepChoice>;
  pendingDeaths: PendingDeath[];
  /** Seat ids that have died during this night so far (applied immediately). */
  diedTonight: string[];
}

export interface Game {
  version: 2;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  script: Script;
  seats: Seat[];
  fabled: string[]; // fabled + loric ids in play
  bluffs: (string | null)[];
  phase: Phase;
  night: NightProgress | null;
  nominations: Nomination[];
  executions: Execution[];
  deaths: DeathRecord[];
  shown: ShownCard[];
  log: LogEntry[];
  notes: string;
  /**
   * Free-form persistent per-character state, namespaced by character id:
   * e.g. memory['slayer:used:<seatId>'] = true, memory['devilsadvocate:last'] = seatId.
   */
  memory: Record<string, unknown>;
  /** Storyteller options */
  options: GameOptions;
}

export interface GameOptions {
  /** Show computed answers in night steps. */
  showSolutions: boolean;
}

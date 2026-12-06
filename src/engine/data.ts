// Bundled character data and script loading.
import rawCharacters from '../data/characters.json' with { type: 'json' };
import rawNight from '../data/night.json' with { type: 'json' };
import rawGuide from '../data/guide.json' with { type: 'json' };
import tb from '../data/scripts/tb.json' with { type: 'json' };
import bmr from '../data/scripts/bmr.json' with { type: 'json' };
import sv from '../data/scripts/sv.json' with { type: 'json' };
import saltAndLantern from '../data/scripts/salt-and-lantern.json' with { type: 'json' };
import type { Character, Script, Team } from './types';

interface RawCharacter {
  id: string;
  name: string;
  edition: string;
  team: string;
  ability: string;
  setup: boolean;
  firstNightReminder: string;
  otherNightReminder: string;
  reminders: string[];
  remindersGlobal: string[];
}

export interface GuideShow {
  label: string;
  kind: 'token' | 'message' | 'good' | 'evil';
  token: string;
  text: string;
}
export interface GuideEntry {
  instructions: string;
  shows: GuideShow[];
}
export type GuideChannel = 'first' | 'other' | 'setup' | 'day' | 'reference';
export const GUIDE = rawGuide as unknown as Record<string, Partial<Record<GuideChannel, GuideEntry>>>;

const NIGHT = rawNight as { firstNight: string[]; otherNight: string[]; jinxes: { id1: string; id2: string; reason: string }[] };

/** Official night order lists (with DUSK / MINION_INFO / DEMON_INFO / DAWN markers). */
export const OFFICIAL_FIRST_NIGHT = NIGHT.firstNight;
export const OFFICIAL_OTHER_NIGHT = NIGHT.otherNight;
export const NIGHT_MARKERS = ['DUSK', 'MINION_INFO', 'DEMON_INFO', 'DAWN'] as const;

function normaliseId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]/g, '');
}
export { normaliseId };

function normaliseTeam(t: string): Team {
  const s = t.toLowerCase();
  if (s === 'traveler' || s === 'traveller') return 'traveller';
  if (s === 'townsfolk' || s === 'outsider' || s === 'minion' || s === 'demon' || s === 'fabled' || s === 'loric') return s;
  return 'townsfolk';
}

const firstIndex = new Map(OFFICIAL_FIRST_NIGHT.map((id, i) => [id, i + 1]));
const otherIndex = new Map(OFFICIAL_OTHER_NIGHT.map((id, i) => [id, i + 1]));

/** All official characters, keyed by id. */
export const OFFICIAL: Record<string, Character> = {};
for (const c of rawCharacters as RawCharacter[]) {
  OFFICIAL[c.id] = {
    id: c.id,
    name: c.name,
    team: normaliseTeam(c.team),
    edition: c.edition,
    ability: c.ability,
    setup: c.setup,
    firstNightReminder: c.firstNightReminder,
    otherNightReminder: c.otherNightReminder,
    reminders: c.reminders ?? [],
    remindersGlobal: c.remindersGlobal ?? [],
    firstNight: firstIndex.get(c.id) ?? 0,
    otherNight: otherIndex.get(c.id) ?? 0,
  };
}

/** Official jinxes, indexed both ways. */
const JINX_INDEX = new Map<string, Map<string, string>>();
function addJinx(a: string, b: string, reason: string) {
  if (!JINX_INDEX.has(a)) JINX_INDEX.set(a, new Map());
  if (!JINX_INDEX.has(b)) JINX_INDEX.set(b, new Map());
  JINX_INDEX.get(a)!.set(b, reason);
  JINX_INDEX.get(b)!.set(a, reason);
}
for (const j of NIGHT.jinxes) addJinx(j.id1, j.id2, j.reason);

export interface JinxPair {
  a: string;
  b: string;
  reason: string;
}

/** Jinxes between characters of the given set (script or in-play). */
export function jinxesAmong(ids: string[], script?: Script): JinxPair[] {
  const set = new Set(ids);
  const out: JinxPair[] = [];
  const seen = new Set<string>();
  const push = (a: string, b: string, reason: string) => {
    const key = [a, b].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ a, b, reason });
  };
  for (const id of ids) {
    const m = JINX_INDEX.get(id);
    if (!m) continue;
    for (const [other, reason] of m) if (set.has(other)) push(id, other, reason);
  }
  for (const j of script?.jinxes ?? []) if (set.has(j.a) && set.has(j.b)) push(j.a, j.b, j.reason);
  return out;
}

// ---------------------------------------------------------------------------
// Scripts

type RawScriptEntry = string | ({ id: string } & Record<string, unknown>);

function interpolatePosition(n: number, list: string[], numericScale: number): number {
  // Homebrew characters carry numbers on the classic script-tool scale.
  // Our official positions are 1..N list indexes; the classic scale spans a
  // similar range, so map proportionally and offset by a fraction so the
  // homebrew never collides with an official position.
  if (!n) return 0;
  const len = list.length;
  return Math.max(0.5, Math.min(len + 0.5, (n / numericScale) * len)) + 0.01;
}

/** Parse a script in the official script-tool JSON format (incl. inline homebrew). */
export function parseScript(json: unknown, fallbackId = 'custom'): Script {
  let arr: RawScriptEntry[];
  if (Array.isArray(json)) arr = json as RawScriptEntry[];
  else if (json && typeof json === 'object' && Array.isArray((json as { characters?: unknown }).characters))
    arr = (json as { characters: RawScriptEntry[] }).characters;
  else throw new Error('A script is a JSON array of character ids (the official script tool format).');

  let name = 'Custom script';
  let author: string | undefined;
  let firstNight: string[] | undefined;
  let otherNight: string[] | undefined;
  const characters: string[] = [];
  const homebrew: Character[] = [];
  const jinxes: { a: string; b: string; reason: string }[] = [];

  for (const entry of arr) {
    if (typeof entry === 'string') {
      const id = normaliseId(entry);
      if (OFFICIAL[id]) characters.push(id);
      continue;
    }
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue;
    if (entry.id === '_meta') {
      if (typeof entry.name === 'string') name = entry.name;
      if (typeof entry.author === 'string') author = entry.author;
      if (Array.isArray(entry.firstNight)) firstNight = (entry.firstNight as string[]).map(normaliseNightId);
      if (Array.isArray(entry.otherNight)) otherNight = (entry.otherNight as string[]).map(normaliseNightId);
      continue;
    }
    const id = normaliseId(entry.id);
    if (!entry.team && OFFICIAL[id]) {
      characters.push(id);
      continue;
    }
    if (!entry.team || !entry.name) {
      if (OFFICIAL[id]) characters.push(id);
      continue;
    }
    const e = entry as Record<string, unknown>;
    const c: Character = {
      id,
      name: String(e.name),
      team: normaliseTeam(String(e.team)),
      edition: 'homebrew',
      ability: String(e.ability ?? ''),
      flavor: typeof e.flavor === 'string' ? e.flavor : undefined,
      setup: Boolean(e.setup) || /\[[^\]]*\]/.test(String(e.ability ?? '')),
      firstNightReminder: String(e.firstNightReminder ?? ''),
      otherNightReminder: String(e.otherNightReminder ?? ''),
      reminders: Array.isArray(e.reminders) ? (e.reminders as string[]) : [],
      remindersGlobal: Array.isArray(e.remindersGlobal) ? (e.remindersGlobal as string[]) : [],
      firstNight: interpolatePosition(Number(e.firstNight ?? 0), OFFICIAL_FIRST_NIGHT, 80),
      otherNight: interpolatePosition(Number(e.otherNight ?? 0), OFFICIAL_OTHER_NIGHT, 100),
      image: typeof e.image === 'string' ? e.image : Array.isArray(e.image) ? String(e.image[0]) : undefined,
      homebrew: true,
      jinxes: Array.isArray(e.jinxes) ? (e.jinxes as { id: string; reason: string }[]).map((j) => ({ id: normaliseId(j.id), reason: j.reason })) : undefined,
    };
    homebrew.push(c);
    characters.push(id);
    for (const j of c.jinxes ?? []) jinxes.push({ a: id, b: j.id, reason: j.reason });
  }
  if (characters.length === 0) throw new Error('No known characters found in that script.');
  const id = `${fallbackId}-${normaliseId(name) || 'script'}`;
  return { id, name, author, characters: dedupe(characters), homebrew, firstNight, otherNight, jinxes };
}

function normaliseNightId(id: string): string {
  const up = id.toUpperCase();
  if ((NIGHT_MARKERS as readonly string[]).includes(up)) return up;
  if (up === 'MINIONINFO') return 'MINION_INFO';
  if (up === 'DEMONINFO') return 'DEMON_INFO';
  return normaliseId(id);
}

function dedupe<T>(a: T[]): T[] {
  return [...new Set(a)];
}

export const BUILTIN_SCRIPTS: Script[] = [
  { ...parseScript(tb), id: 'tb', builtin: true },
  { ...parseScript(bmr), id: 'bmr', builtin: true },
  { ...parseScript(sv), id: 'sv', builtin: true },
  { ...parseScript(saltAndLantern), id: 'salt-and-lantern', builtin: true },
];

/** Every official traveller, fabled and loric character. */
export const TRAVELLERS = Object.values(OFFICIAL).filter((c) => c.team === 'traveller');
export const FABLED = Object.values(OFFICIAL).filter((c) => c.team === 'fabled' || c.team === 'loric');

/**
 * Character lookup for a script: homebrew definitions win over the official
 * roster (a homebrew may reuse an official id).
 */
export function makeLookup(script: Script): (id: string) => Character | undefined {
  const local = new Map(script.homebrew.map((c) => [c.id, c]));
  return (id: string) => local.get(id) ?? OFFICIAL[id];
}

/** Every character known to the app (official + all built-in homebrew). */
export function allCharacters(extra: Script[] = []): Character[] {
  const map = new Map<string, Character>(Object.entries(OFFICIAL));
  for (const s of [...BUILTIN_SCRIPTS, ...extra]) for (const h of s.homebrew) if (!map.has(h.id)) map.set(h.id, h);
  return [...map.values()];
}

export const TEAM_ORDER: Team[] = ['townsfolk', 'outsider', 'minion', 'demon', 'traveller', 'fabled', 'loric'];
export const TEAM_LABEL: Record<Team, string> = {
  townsfolk: 'Townsfolk',
  outsider: 'Outsiders',
  minion: 'Minions',
  demon: 'Demons',
  traveller: 'Travellers',
  fabled: 'Fabled',
  loric: 'Loric',
};

export function defaultAlignment(team: Team | undefined): 'good' | 'evil' {
  return team === 'minion' || team === 'demon' ? 'evil' : 'good';
}

/** Public URL for a character's token art (official art is fetched at build time). */
export function iconUrl(c: Character | undefined): string | undefined {
  if (!c) return undefined;
  const base = import.meta.env?.BASE_URL ?? '/';
  if (c.image) return /^https?:/.test(c.image) ? c.image : base + c.image.replace(/^\//, '');
  if (c.homebrew) return undefined;
  return `${base}icons/${c.id}.webp`;
}

// Collects every character's rules. Each edition file exports `rules: AbilityRules[]`.
import type { AbilityRules } from './types';
import { rules as tb } from './chars/tb';
import { rules as bmr } from './chars/bmr';
import { rules as sv } from './chars/sv';
import { rules as expTownsfolk } from './chars/exp-townsfolk';
import { rules as expEvil } from './chars/exp-outsiders-minions';
import { rules as expDemons } from './chars/exp-demons';
import { rules as travellers } from './chars/travellers';
import { rules as fabled } from './chars/fabled-loric';
import { rules as saltAndLantern } from './chars/salt-and-lantern';

let cache: Record<string, AbilityRules> | null = null;

export function allRules(): Record<string, AbilityRules> {
  if (cache) return cache;
  const out: Record<string, AbilityRules> = {};
  for (const list of [tb, bmr, sv, expTownsfolk, expEvil, expDemons, travellers, fabled, saltAndLantern]) {
    for (const r of list) {
      if (out[r.id]) console.warn(`Duplicate rules for ${r.id}`);
      out[r.id] = r;
    }
  }
  cache = out;
  return out;
}

export function rulesFor(id: string | null | undefined): AbilityRules | undefined {
  return id ? allRules()[id] : undefined;
}

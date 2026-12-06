// Trouble Brewing.
import type { AbilityRules } from '../types';
import { caveats, choosePlayers, moveReminder, numberInfo, isImpaired } from '../common';

export const rules: AbilityRules[] = [
  // --- EXAMPLE (pattern for every other character) ------------------------
  {
    id: 'poisoner',
    firstNight: {
      choose: choosePlayers(1, 'Who does the Poisoner poison?'),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Poisoned')),
    },
    otherNight: {
      choose: choosePlayers(1, 'Who does the Poisoner poison?'),
      resolve: (ctx, c) => (isImpaired(ctx) ? [] : moveReminder(ctx, c, 'Poisoned')),
    },
    expires: { Poisoned: 'dusk' },
  },
  {
    id: 'empath',
    firstNight: { info: (ctx) => empath(ctx) },
    otherNight: { info: (ctx) => empath(ctx) },
  },
];

function empath(ctx: Parameters<NonNullable<NonNullable<AbilityRules['firstNight']>['info']>>[0]) {
  const me = ctx.seat!;
  const nb = ctx.h.aliveNeighbours(me);
  if (!nb) return null;
  const n = nb.filter((s) => ctx.h.isEvil(s)).length;
  return numberInfo(n, `Alive neighbours: ${nb[0].name} and ${nb[1].name}`, caveats(ctx));
}

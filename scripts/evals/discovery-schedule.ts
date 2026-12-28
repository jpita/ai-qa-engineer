import { SEEDED } from "./discovery-fixture.js";

export const DEFAULT_SEED = 1;
const MAX_SEED = 4294967295;

export function parseSeed(text: string | undefined): number {
  if (text === undefined) return DEFAULT_SEED;
  const seed = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(seed >= 1 && seed <= MAX_SEED)) throw new Error(`Use a whole number from 1 to ${MAX_SEED} for --seed`);
  return seed;
}

// Whole-number arithmetic only (mulberry32), not Math.random, so that a seed gives
// the same sets on every Node version. Changing this changes every schedule.
function generator(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (state + 0x6D2B79F5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

// The defects that are on in the broken app of a trial. Trials come in pairs
// (1 and 2, 3 and 4): a pair splits the pool in two sets of 3 to 5, so each
// defect is on in exactly one trial of the pair.
export function scheduledDefects(seed: number, trial: number): string[] {
  if (!Number.isInteger(trial) || trial < 1) throw new Error("A trial is a whole number from 1 up");
  const next = generator(seed);
  const pair = Math.ceil(trial / 2);
  let order: string[] = [], size = 0;
  for (let current = 1; current <= pair; current++) {
    order = [...SEEDED];
    for (let last = order.length - 1; last > 0; last--) {
      const other = next(last + 1);
      [order[last], order[other]] = [order[other]!, order[last]!];
    }
    size = 3 + next(3);
  }
  const set = trial % 2 ? order.slice(0, size) : order.slice(size);
  return SEEDED.filter(id => set.includes(id));
}

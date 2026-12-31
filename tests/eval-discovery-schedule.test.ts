import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SEEDED, discoverySource } from "../scripts/evals/discovery-fixture.js";
import { gradeDiscovery } from "../scripts/evals/discovery-grade.js";
import { runReference } from "../scripts/evals/discovery-reference.js";
import { DEFAULT_SEED, parseSeed, scheduledDefects } from "../scripts/evals/discovery-schedule.js";
import { startFixture } from "../scripts/evals/fixture.js";

describe("defect schedule", () => {
  it("gives the same sets for the same seed", () => {
    const sets = [1, 2, 3, 4].map(trial => scheduledDefects(1, trial));
    expect(sets).toEqual([["R1", "R3", "R7", "R8"], ["R2", "R4", "R5", "R6"], ["R3", "R5", "R6", "R7"], ["R1", "R2", "R4", "R8"]]);
    expect([1, 2, 3, 4].map(trial => scheduledDefects(1, trial))).toEqual(sets);
    expect(scheduledDefects(1, 4)).toEqual(sets[3]);
  });
  it("covers every defect in each pair of trials", () => {
    for (let seed = 1; seed <= 50; seed++) {
      for (let trial = 1; trial <= 20; trial += 2) {
        const pair = [scheduledDefects(seed, trial), scheduledDefects(seed, trial + 1)];
        expect([...pair[0]!, ...pair[1]!].sort(), `seed ${seed}, trial ${trial}`).toEqual([...SEEDED]);
        for (const set of pair) {
          expect(set.length, `seed ${seed}, trial ${trial}`).toBeGreaterThanOrEqual(3);
          expect(set.length, `seed ${seed}, trial ${trial}`).toBeLessThanOrEqual(5);
          expect(set, `seed ${seed}, trial ${trial}`).toEqual(SEEDED.filter(id => set.includes(id)));
        }
      }
    }
  });
  it("changes the sets with the seed", () => {
    const first = new Set(Array.from({ length: 50 }, (_, index) => scheduledDefects(index + 1, 1).join()));
    expect(first.size).toBeGreaterThan(1);
    const sizes = new Set(Array.from({ length: 50 }, (_, index) => scheduledDefects(index + 1, 1).length));
    expect([...sizes].sort()).toEqual([3, 4, 5]);
  });
  it("accepts only a whole number from 1 up as the seed", () => {
    expect(parseSeed(undefined)).toBe(DEFAULT_SEED);
    expect(DEFAULT_SEED).toBe(1);
    expect(parseSeed("7")).toBe(7);
    expect(parseSeed("4294967295")).toBe(4294967295);
    for (const text of ["0", "1.5", "x", "", "-1", "1e3", " 2", "4294967296"]) expect(() => parseSeed(text), text).toThrow("--seed");
    for (const trial of [0, 1.5, -1]) expect(() => scheduledDefects(1, trial), String(trial)).toThrow("trial");
  });
  it("the reference finds the defects of each set", async () => {
    for (const trial of [1, 2]) {
      const set = scheduledDefects(DEFAULT_SEED, trial);
      const fixture = await startFixture(discoverySource("broken", set));
      const directory = await mkdtemp(join(tmpdir(), "qa-schedule-"));
      try {
        await runReference(fixture.url, directory);
        const graded = await gradeDiscovery("broken", fixture.events, directory, set);
        expect(graded.metrics, `trial ${trial}`).toMatchObject({ seeded: set, found: set, missed: [], falseAlarms: [], notCited: [], notTried: [] });
        expect(graded.passed, `trial ${trial}`).toBe(true);
      } finally {
        await fixture.close();
        await rm(directory, { recursive: true, force: true });
      }
    }
  }, 30_000); // Two full browser runs: about 4 s alone, more next to the other tests.
});

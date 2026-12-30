import { describe, expect, it } from "vitest";
import { passRates, runFailed, summarizeReliability, type ScoredTrial } from "../scripts/evals/metrics.js";

const trials = (task: string, suite: ScoredTrial["suite"], outcomes: boolean[], exitCode = 0): ScoredTrial[] =>
  outcomes.map(passed => ({ task, suite, variant: "broken", passed, execution: { exitCode, timedOut: false } }));

describe("eval reliability", () => {
  it("separates passing once from passing every time", () => {
    expect(passRates(2, 3, 3)).toEqual({ passAtK: 1, passHatK: 0 });
    expect(passRates(3, 3, 3)).toEqual({ passAtK: 1, passHatK: 1 });
    expect(passRates(0, 3, 3)).toEqual({ passAtK: 0, passHatK: 0 });
  });
  it("estimates k trials from a longer run", () => {
    const { passAtK, passHatK } = passRates(3, 4, 3);
    expect(passHatK).toBeCloseTo(1 / 4);
    expect(passAtK).toBe(1);
    expect(passRates(15, 20, 3).passHatK).toBeCloseTo(455 / 1140);
  });
  it("rejects a k larger than the number of trials", () => {
    expect(() => passRates(1, 2, 3)).toThrow("k must be");
  });
  it("averages each suite over its own tasks", () => {
    const summary = summarizeReliability([...trials("a", "regression", [true, true, true]), ...trials("b", "regression", [true, false, true]), ...trials("c", "capability", [false, false, false])], 3);
    expect(summary.k).toBe(3);
    expect(summary.suites.map(s => s.suite)).toEqual(["regression", "capability"]);
    expect(summary.suites[0]!.passHatK).toBe(0.5);
    expect(summary.suites[0]!.passRate).toBeCloseTo(5 / 6);
    expect(summary.suites[1]!.passAtK).toBe(0);
  });
  it("fails the run for a regression miss, not for a capability miss", () => {
    expect(runFailed(trials("a", "regression", [true, true]), false)).toBe(false);
    expect(runFailed(trials("a", "regression", [true, false]), false)).toBe(true);
    expect(runFailed(trials("c", "capability", [false, false]), false)).toBe(false);
  });
  it("fails the run when the agent never worked, and for any miss in the demo", () => {
    expect(runFailed(trials("c", "capability", [false, false], 1), false)).toBe(true);
    expect(runFailed(trials("c", "capability", [true, false]), true)).toBe(true);
    expect(runFailed([], false)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { bugLine, countBugs, passRates, runFailed, summarizeReliability, type ScoredTrial } from "../scripts/evals/metrics.js";

const trials = (task: string, outcomes: boolean[], exitCode = 0): ScoredTrial[] =>
  outcomes.map(passed => ({ task, variant: "broken", passed, execution: { exitCode, timedOut: false } }));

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
  it("averages over the tasks", () => {
    const summary = summarizeReliability([...trials("a", [true, true, true]), ...trials("b", [true, false, true])], 3);
    expect(summary.k).toBe(3);
    expect(summary.average.passHatK).toBe(0.5);
    expect(summary.average.passRate).toBeCloseTo(5 / 6);
    expect(summary.average.passAtK).toBe(1);
  });
  it("does not fail the run for a missed bug", () => {
    expect(runFailed(trials("c", [false, false]), false)).toBe(false);
  });
  it("fails the run when the agent never worked, and for any miss in the demo", () => {
    expect(runFailed(trials("c", [false, false], 1), false)).toBe(true);
    expect(runFailed(trials("c", [true, false]), true)).toBe(true);
    expect(runFailed([], false)).toBe(true);
  });
});

describe("bugs found", () => {
  const valid = { resultSchema: true, findingsSchema: true };
  const trial = (defects: number, found: string[], falseAlarms: string[] = [], checks = valid, timedOut = false) => ({ checks, execution: { timedOut }, metrics: { defects, found, falseAlarms } });
  it("counts planted bugs found and false alarms over the broken and the fixed app", () => {
    const bugs = countBugs([trial(4, ["R1", "R3"], ["R2"]), trial(0, [], ["R5"]), { checks: valid, execution: { timedOut: false } }])!;
    expect(bugs).toEqual({ planted: 4, found: 2, falseAlarms: 2, withoutReport: 0, unfinished: 0 });
    expect(bugLine(bugs)).toBe("found 2 of 4 planted bugs, 2 false alarms");
  });
  it("says when an attempt left no valid report, so that no false alarms is not read as a good result", () => {
    const bugs = countBugs([trial(4, ["R1"], ["R2"]), trial(0, [], [], { resultSchema: false, findingsSchema: false })])!;
    expect(bugLine(bugs)).toBe("found 1 of 4 planted bugs, 1 false alarm, 1 without a valid report");
  });
  it("counts the bugs saved before the time limit, and says that the attempt did not end", () => {
    const stopped = { resultSchema: false, findingsSchema: true };
    expect(bugLine(countBugs([trial(8, ["R1", "R3"], [], stopped, true), trial(0, [], [], valid, true)])!)).toBe("found 2 of 8 planted bugs, 0 false alarms, 2 stopped before the end");
    expect(bugLine(countBugs([trial(8, ["R1"], [], stopped)])!)).toBe("found 1 of 8 planted bugs, 0 false alarms, 1 stopped before the end");
  });
  it("has no result when no task with planted bugs ran", () => {
    expect(countBugs([{ checks: valid, execution: { timedOut: false } }])).toBeUndefined();
  });
});

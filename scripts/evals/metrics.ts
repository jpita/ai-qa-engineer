export type Suite = "regression" | "capability";
export interface ScoredTrial {
  task: string;
  variant: string;
  suite: Suite;
  passed: boolean;
  execution: { exitCode: number | null; timedOut: boolean };
}

function choose(n: number, k: number): number {
  if (k > n) return 0;
  let result = 1;
  for (let i = 1; i <= k; i++) result = result * (n - k + i) / i;
  return result;
}

// Chance that k trials drawn from the recorded ones include at least one pass
// (pass@k) or are all passes (pass^k). With k equal to the number of trials,
// both are simply 0 or 1 for that task and app state.
export function passRates(passed: number, total: number, k: number) {
  if (!total || k < 1 || k > total) throw new Error("k must be between 1 and the number of trials");
  return {
    passAtK: 1 - choose(total - passed, k) / choose(total, k),
    passHatK: choose(passed, k) / choose(total, k),
  };
}

export function summarizeReliability(rows: ScoredTrial[], trials: number) {
  const k = Math.min(3, trials);
  const groups = new Map<string, ScoredTrial[]>();
  for (const row of rows) {
    const key = `${row.task}/${row.variant}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const states = [...groups.values()].map(group => {
    const passed = group.filter(row => row.passed).length;
    return { task: group[0]!.task, variant: group[0]!.variant, suite: group[0]!.suite, passed, total: group.length,
      passRate: passed / group.length, ...passRates(passed, group.length, k) };
  });
  const suites = (["regression", "capability"] as const).flatMap(suite => {
    const selected = states.filter(state => state.suite === suite);
    if (!selected.length) return [];
    const mean = (pick: (state: typeof states[number]) => number) => selected.reduce((sum, state) => sum + pick(state), 0) / selected.length;
    return [{ suite, passRate: mean(s => s.passRate), passAtK: mean(s => s.passAtK), passHatK: mean(s => s.passHatK) }];
  });
  return { k, states, suites };
}

export interface BugTrial {
  checks: Record<string, boolean>;
  metrics?: Record<string, unknown>;
}

// The main result of the discovery task: the planted bugs that the agent found and
// the bugs that it reported but that are not there. Undefined when that task did not run.
// An attempt without a valid report has no false alarms either, so it is counted apart.
export function countBugs(rows: BugTrial[]) {
  const scored = rows.filter(row => row.metrics);
  if (!scored.length) return undefined;
  const sum = (count: (metrics: Record<string, unknown>) => number) => scored.reduce((total, row) => total + count(row.metrics!), 0);
  return {
    planted: sum(m => m.defects as number), found: sum(m => (m.found as string[]).length), falseAlarms: sum(m => (m.falseAlarms as string[]).length),
    withoutReport: scored.filter(row => !row.checks.resultSchema || !row.checks.findingsSchema).length,
  };
}

export const bugLine = (bugs: NonNullable<ReturnType<typeof countBugs>>) =>
  `found ${bugs.found} of ${bugs.planted} planted bugs, ${bugs.falseAlarms} false alarm${bugs.falseAlarms === 1 ? "" : "s"}${bugs.withoutReport ? `, ${bugs.withoutReport} without a valid report` : ""}`;

// Regression tasks must hold. Capability tasks are a target to climb towards, so
// a miss there is a score, not a broken build. An agent that never ran is an error.
export function runFailed(rows: ScoredTrial[], demo: boolean): boolean {
  if (!rows.length) return true;
  if (demo) return rows.some(row => !row.passed);
  return rows.some(row => row.suite === "regression" && !row.passed)
    || rows.every(row => row.execution.exitCode !== 0 && !row.execution.timedOut);
}

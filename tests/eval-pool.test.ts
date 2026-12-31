import { describe, expect, it } from "vitest";
import { runPool } from "../scripts/evals/pool.js";

const track = (count: number, failing = -1) => {
  const seen = { started: [] as number[], finished: [] as number[], most: 0 };
  let running = 0;
  const jobs = Array.from({ length: count }, (_, index) => async () => {
    seen.started.push(index);
    seen.most = Math.max(seen.most, ++running);
    await new Promise(resolve => setTimeout(resolve, index === failing ? 1 : 10));
    running--;
    if (index === failing) throw new Error(`job ${index}`);
    seen.finished.push(index);
  });
  return { jobs, seen };
};

describe("running trials in parallel", () => {
  it("runs one at a time and in order with a limit of 1", async () => {
    const { jobs, seen } = track(4);
    await runPool(jobs, 1);
    expect(seen).toEqual({ started: [0, 1, 2, 3], finished: [0, 1, 2, 3], most: 1 });
  });
  it("runs every job once and never more than the limit together", async () => {
    const { jobs, seen } = track(7);
    await runPool(jobs, 3);
    expect(seen.most).toBe(3);
    expect(seen.finished.toSorted()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  it("lets the running jobs finish after an error and starts no other", async () => {
    const { jobs, seen } = track(5, 0);
    await expect(runPool(jobs, 2)).rejects.toThrow("job 0");
    expect(seen.started).toEqual([0, 1]);
    expect(seen.finished).toEqual([1]);
  });
});

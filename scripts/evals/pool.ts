/** Runs every job, at most `limit` at a time. After an error it starts no new job, lets the running ones finish and then throws. */
export async function runPool(jobs: (() => Promise<void>)[], limit: number) {
  const waiting = [...jobs];
  const errors: unknown[] = [];
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, async () => {
    while (waiting.length > 0 && errors.length === 0) {
      try { await waiting.shift()!(); } catch (error) { errors.push(error); }
    }
  }));
  if (errors.length > 0) throw errors[0];
}

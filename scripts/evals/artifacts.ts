import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { z } from "zod";

// Each file is read on its own. An agent that was stopped at the time limit has findings and
// no result, and its findings still count.
export async function readReports(directory: string) {
  const errors: string[] = [];
  const read = async (name: string): Promise<unknown> => {
    try { return JSON.parse(await readFile(resolve(directory, name), "utf8")); } catch (e) { errors.push(String(e)); }
  };
  const [result, findings] = [await read("result.json"), await read("findings.json")];
  return { result, findings, error: errors.length ? errors.join("\n") : null };
}

// Shared artifact checks; each task independently checks its claims and evidence.
export async function gradeArtifacts(directory: string, evaluate: (result: unknown, findings: unknown) => Record<string, boolean>) {
  const { result, findings, error: unread } = await readReports(directory);
  let error = unread;
  const checks = { ...evaluate(result, findings), screenshot: false };
  const parsed = z.object({ screenshot: z.string().min(1) }).safeParse(result);
  if (parsed.success) {
    try {
      const root = await realpath(directory);
      const path = await realpath(resolve(directory, parsed.data.screenshot));
      if (!path.startsWith(root + sep)) throw new Error("Screenshot must be inside this trial");
      const bytes = await readFile(path);
      checks.screenshot = bytes.length > 100 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    } catch (e) { error = String(e); }
  }
  return { passed: Object.values(checks).every(Boolean), checks, error };
}

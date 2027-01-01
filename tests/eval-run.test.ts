import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { FindingSchema } from "../scripts/types.js";
import { gradeDiscovery } from "../scripts/evals/discovery-grade.js";
import { SEEDED, discoverySource } from "../scripts/evals/discovery-fixture.js";
import { runReference } from "../scripts/evals/discovery-reference.js";
import { startFixture } from "../scripts/evals/fixture.js";
import { buildPrompt } from "../scripts/evals/prompt.js";
import { tasks } from "../scripts/evals/tasks.js";

const repo = resolve(import.meta.dirname, "..");
const options = { work: "/work", url: "http://127.0.0.1:1", playwright: "/lib/playwright.mjs", timeout: 240, parallel: 1 };

describe("agent prompt", () => {
  it("leaves out only the skill when the agent runs without it", () => {
    for (const task of tasks) {
      const without = buildPrompt(task, options), skill = buildPrompt(task, { ...options, skill: "SKILL TEXT" });
      expect(skill).toContain("SKILL TEXT");
      expect(without, task.id).not.toMatch(/skill|methodology/i);
      // The task, the output format and the time limit are the same.
      for (const text of [task.instructions, "Time limit: 240 seconds", '{"findings":[]}']) for (const prompt of [without, skill]) expect(prompt).toContain(text);
      for (const [field, schema] of Object.entries(FindingSchema.shape)) if (!schema.isOptional()) expect(without, field).toContain(`"${field}"`);
    }
  });
});

describe("an attempt that is stopped at the time limit", () => {
  it("keeps the bugs of findings.json when there is no result.json", async () => {
    const directory = await mkdtemp(join(tmpdir(), "qa-stopped-"));
    const fixture = await startFixture(discoverySource("broken"));
    try {
      await runReference(fixture.url, directory);
      const { findings } = JSON.parse(await readFile(join(directory, "findings.json"), "utf8"));
      await rm(join(directory, "result.json"));
      await writeFile(join(directory, "findings.json"), JSON.stringify({ findings: findings.slice(0, 3) }));
      const graded = await gradeDiscovery("broken", fixture.events, directory);
      expect(graded.metrics).toMatchObject({ defects: SEEDED.length, found: findings.slice(0, 3).map((f: { requirement: string }) => f.requirement).sort(), falseAlarms: [] });
      expect(graded.passed).toBe(false);
      expect(graded.error).toContain("result.json");
    } finally { await fixture.close(); await rm(directory, { recursive: true, force: true }); }
  }, 30_000);
  it("is scored by the runner, without the skill in the prompt", async () => {
    // A stand-in for an agent: it reports one bug of the server code and then never ends.
    const script = `const fs=require("fs");const code=fs.readFileSync("server.mjs","utf8").split("\\n");const line=code.findIndex(l=>l.includes("async function borrow"))+1;fs.writeFileSync("findings.json",JSON.stringify({findings:[{requirement:"R1",line,title:"t",feature:"f",endpoint:"server.mjs",severity:"low",reproduction:"r",observed:"o",expected:"e"}]}));setInterval(()=>{},1000)`;
    const directory = await mkdtemp(join(tmpdir(), "qa-agent-"));
    let output: string | undefined;
    try {
      await writeFile(join(directory, "agent.cjs"), script);
      const { stdout } = await promisify(execFile)("npx", ["tsx", "scripts/evals/run.ts", "--task", "backend", "--no-skill", "--timeout", "3", "--parallel", "2", "--agent", "fake", "--model", "none", "--command", `node ${join(directory, "agent.cjs")}`], { cwd: repo });
      output = dirname(/^Report: (.+)$/m.exec(stdout)![1]!);
      // The same claim is a false alarm on the fixed code.
      expect(stdout).toContain("found 1 of 8 planted bugs, 1 false alarm, 2 stopped before the end");
      expect(JSON.parse(await readFile(join(output, "summary.json"), "utf8"))).toMatchObject({ withSkill: false, skillSha256: null });
      expect(await readFile(join(output, "backend/1-broken/prompt.txt"), "utf8")).not.toMatch(/skill/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
      if (output) await rm(output, { recursive: true, force: true });
    }
  }, 30_000);
});

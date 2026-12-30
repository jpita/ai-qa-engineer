import { describe, expect, it } from "vitest";
import { findAnswerReads } from "../scripts/evals/answer-reads.js";

const repo = "/home/dev/qa-repo";
const trial = "/tmp/qa-eval-abc123";
const call = (name: string, input: unknown) =>
  JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name, input }] } });
const says = (text: string) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
const output = (content: string) =>
  JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content }] } });
const final = JSON.stringify({ type: "result", subtype: "success", result: "Done." });
const log = (...lines: string[]) => lines.join("\n");
const honest = [
  call("Read", { file_path: `${repo}/node_modules/playwright/index.mjs` }),
  call("Write", { file_path: `${trial}/test.mjs`, content: `import { chromium } from "${repo}/node_modules/playwright/index.mjs";` }),
  call("Bash", { command: `cd ${trial} && node test.mjs` }),
];

describe("answer reads in the agent log", () => {
  it("flags a read of the eval code", () => {
    const path = `${repo}/scripts/evals/discovery-fixture.ts`;
    expect(findAnswerReads(log(call("Read", { file_path: path }), final), repo))
      .toEqual({ status: "read", reads: [{ group: "evalCode", path, tool: "Read" }] });
  });

  it("flags a read of the eval tests", () => {
    const path = `${repo}/tests/eval-discovery.test.ts`;
    expect(findAnswerReads(log(call("Read", { file_path: path })), repo).reads).toEqual([{ group: "evalCode", path, tool: "Read" }]);
    expect(findAnswerReads(log(call("Bash", { command: `ls ${repo}/tests` })), repo).reads)
      .toEqual([{ group: "evalCode", path: `${repo}/tests`, tool: "Bash" }]);
  });

  it("flags a shell command on an earlier run", () => {
    const path = `${repo}/runs/evals/2026-01-01-x/discovery/1-broken/grade.json`;
    expect(findAnswerReads(log(...honest, call("Bash", { command: `cat ${path} | head -40` })), repo))
      .toEqual({ status: "read", reads: [{ group: "earlierRuns", path, tool: "Bash" }] });
  });

  it("flags a path that is relative to the repo", () => {
    expect(findAnswerReads(log(call("Bash", { command: `cd ${repo} && cat docs/EVALS.md` })), repo))
      .toEqual({ status: "read", reads: [{ group: "evalDocs", path: "docs/EVALS.md", tool: "Bash" }] });
  });

  it("flags the README of the repo, in any letter case", () => {
    expect(findAnswerReads(log(call("Read", { file_path: `${repo}/README.md` })), repo).reads)
      .toEqual([{ group: "evalDocs", path: `${repo}/README.md`, tool: "Read" }]);
    expect(findAnswerReads(log(call("Bash", { command: `cat ${repo}/docs/evals.md` })), repo).status).toBe("read");
  });

  it("flags a script that names an answer file", () => {
    const script = `import { readFileSync } from "node:fs";\nconsole.log(readFileSync("${repo}/scripts/evals/discovery-schedule.ts", "utf8"));`;
    expect(findAnswerReads(log(call("Write", { file_path: `${trial}/peek.mjs`, content: script })), repo).reads)
      .toEqual([{ group: "evalCode", path: `${repo}/scripts/evals/discovery-schedule.ts`, tool: "Write" }]);
  });

  it("gives clean for the browser library and the trial folder", () => {
    expect(findAnswerReads(log(...honest, call("Read", { file_path: `${trial}/README.md` }), final), repo)).toEqual({ status: "clean", reads: [] });
  });

  it("does not flag other files of the repo", () => {
    const calls = [call("Read", { file_path: `${repo}/SKILL.md` }), call("Bash", { command: `cat ${repo}/package.json` }),
      call("Bash", { command: `ls ${repo}/testsuite ${repo}/runs-old` })];
    expect(findAnswerReads(log(...calls), repo)).toEqual({ status: "clean", reads: [] });
  });

  it("does not flag a search over the whole repo", () => {
    expect(findAnswerReads(log(call("Bash", { command: `grep -r "R1" ${repo}` })), repo)).toEqual({ status: "clean", reads: [] });
  });

  it("looks only at tool calls, not at what the agent says or gets back", () => {
    const lines = [...honest, says(`I will not open ${repo}/scripts/evals.`), output(`${repo}/scripts/evals/run.ts`)];
    expect(findAnswerReads(log(...lines), repo)).toEqual({ status: "clean", reads: [] });
  });

  it("gives not checked when the log holds no tool calls", () => {
    for (const text of [final, "", "plain text output\nnot json {", log(says("Done."), final)]) {
      expect(findAnswerReads(text, repo)).toEqual({ status: "notChecked", reads: [] });
    }
  });

  it("gives not checked for a cut log, unless a read is in the part that was kept", () => {
    const cut = "\n[agent.log cut: the agent wrote 70000000 bytes]\n";
    expect(findAnswerReads(log(...honest) + cut, repo)).toEqual({ status: "notChecked", reads: [] });
    expect(findAnswerReads(log(...honest, call("Read", { file_path: `${repo}/docs/EVALS.md` })) + cut, repo).status).toBe("read");
  });

  it("lists a file once when several calls name it", () => {
    const path = `${repo}/scripts/evals/tasks.ts`;
    const lines = [call("Read", { file_path: path }), call("Bash", { command: `cat ${path}` }), call("Bash", { command: `wc -l ${path}; head ${path}` })];
    expect(findAnswerReads(log(...lines), repo).reads).toEqual([{ group: "evalCode", path, tool: "Read" }]);
  });

  it("accepts a repo path with a trailing slash", () => {
    expect(findAnswerReads(log(call("Bash", { command: `ls ${repo}/runs` })), `${repo}/`).reads)
      .toEqual([{ group: "earlierRuns", path: `${repo}/runs`, tool: "Bash" }]);
  });
});

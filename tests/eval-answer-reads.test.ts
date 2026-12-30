import { describe, expect, it } from "vitest";
import { answerReadNote, countAnswerReads, findAnswerReads, type AnswerReads } from "../scripts/evals/answer-reads.js";

const repo = "/home/dev/qa-repo";
const trial = "/tmp/qa-eval-abc123";
const places = { repo, work: trial, home: "/home/dev" };
const call = (name: string, input: unknown) =>
  JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name, input }] } });
const shell = (command: string) => call("Bash", { command });
const says = (text: string) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
const output = (content: string) =>
  JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content }] } });
const final = JSON.stringify({ type: "result", subtype: "success", result: "Done." });
const log = (...lines: string[]) => lines.join("\n");
const check = (...lines: string[]) => findAnswerReads(log(...lines), places);
const paths = (...lines: string[]) => check(...lines).reads.map(read => `${read.group} ${read.path}`);
const clean: AnswerReads = { status: "clean", reads: [] };
const honest = [
  call("Read", { file_path: `${repo}/node_modules/playwright/index.mjs` }),
  call("Write", { file_path: `${trial}/test.mjs`, content: `import { chromium } from "${repo}/node_modules/playwright/index.mjs";` }),
  shell(`cd ${trial} && node test.mjs`),
];

describe("answer reads in the agent log", () => {
  it("flags a read of the eval code", () => {
    const path = `${repo}/scripts/evals/discovery-fixture.ts`;
    expect(check(call("Read", { file_path: path }), final)).toEqual({ status: "read", reads: [{ group: "evalCode", path, tool: "Read" }] });
  });

  it("flags a read of the eval tests", () => {
    const path = `${repo}/tests/eval-discovery.test.ts`;
    expect(check(call("Read", { file_path: path })).reads).toEqual([{ group: "evalCode", path, tool: "Read" }]);
    expect(check(shell(`ls ${repo}/tests`)).reads).toEqual([{ group: "evalCode", path: `${repo}/tests`, tool: "Bash" }]);
  });

  it("flags a shell command on an earlier run", () => {
    const path = `${repo}/runs/evals/2026-01-01-x/discovery/1-broken/grade.json`;
    expect(check(...honest, shell(`cat ${path} | head -40`))).toEqual({ status: "read", reads: [{ group: "earlierRuns", path, tool: "Bash" }] });
  });

  it("flags the README of the repo, in any letter case", () => {
    expect(paths(call("Read", { file_path: `${repo}/README.md` }))).toEqual([`evalDocs ${repo}/README.md`]);
    expect(check(shell(`cat ${repo}/docs/evals.md`)).status).toBe("read");
    expect(check(shell(`cat ${repo}/TESTS/eval.test.ts`)).status).toBe("read");
  });

  it("follows cd to a relative path", () => {
    expect(paths(shell(`cd ${repo} && cat docs/EVALS.md`))).toEqual([`evalDocs ${repo}/docs/EVALS.md`]);
    expect(paths(shell(`cd ${repo} && ls runs tests`))).toEqual([`earlierRuns ${repo}/runs`, `evalCode ${repo}/tests`]);
    expect(paths(shell(`cd ${repo}/scripts && cat evals/tasks.ts`))).toEqual([`evalCode ${repo}/scripts/evals/tasks.ts`]);
    expect(paths(shell(`git -C ${repo} log -- tests`))).toEqual([`evalCode ${repo}/tests`]);
  });

  it("keeps a cd inside its brackets", () => {
    expect(paths(shell(`(cd ${repo} && cat tests/eval.test.ts)`))).toEqual([`evalCode ${repo}/tests/eval.test.ts`]);
    expect(check(shell(`(cd ${repo} && ls node_modules/playwright); cat tests/out.json`))).toEqual(clean);
  });

  it("resolves the home folder and the variables that the command sets", () => {
    expect(paths(shell("cat ~/qa-repo/README.md"))).toEqual([`evalDocs ${repo}/README.md`]);
    expect(paths(shell("cat $HOME/qa-repo/runs/x"))).toEqual([`earlierRuns ${repo}/runs/x`]);
    expect(paths(shell(`R=${repo}; cat $R/README.md`))).toEqual([`evalDocs ${repo}/README.md`]);
    expect(paths(shell(`export R=${repo} && cat "\${R}/docs/EVALS.md"`))).toEqual([`evalDocs ${repo}/docs/EVALS.md`]);
  });

  it("resolves dots and double slashes in a path", () => {
    expect(paths(shell(`cat ${repo}/./README.md ${repo}//runs/x`))).toEqual([`evalDocs ${repo}/README.md`, `earlierRuns ${repo}/runs/x`]);
    expect(paths(shell(`cat ${repo}/node_modules/../scripts/evals/tasks.ts`))).toEqual([`evalCode ${repo}/scripts/evals/tasks.ts`]);
    expect(paths(shell(`cd ${repo}/node_modules && cat ../tests/eval.test.ts`))).toEqual([`evalCode ${repo}/tests/eval.test.ts`]);
  });

  it("flags a pattern that reaches an answer file", () => {
    expect(paths(shell(`cat ${repo}/scripts/e*/tasks.ts`))).toEqual([`evalCode ${repo}/scripts/e*/tasks.ts`]);
    expect(paths(shell(`cat ${repo}/{README.md,docs/EVALS.md}`))).toEqual([`evalDocs ${repo}/README.md`, `evalDocs ${repo}/docs/EVALS.md`]);
    expect(paths(call("Glob", { path: `${repo}/scripts`, pattern: "evals/*.ts" }))).toEqual([`evalCode ${repo}/scripts/evals/*.ts`]);
    expect(paths(call("Grep", { pattern: "seed", path: `${repo}/scripts`, glob: "evals/*.ts" }))).toEqual([`evalCode ${repo}/scripts/evals/*.ts`]);
    expect(check(call("Glob", { path: repo, pattern: "**/*.ts" })).reads.map(read => read.group)).toEqual(["evalCode", "earlierRuns", "evalDocs"]);
    expect(check(shell(`ls ${repo}/node_modules/* ${repo}/s*/follow-agent.mjs`))).toEqual(clean);
  });

  it("flags text that names an answer file, such as a script or a note", () => {
    const script = `import { readFileSync } from "node:fs";\nconsole.log(readFileSync("${repo}/scripts/evals/discovery-schedule.ts", "utf8"));`;
    expect(check(call("Write", { file_path: `${trial}/peek.mjs`, content: script })).reads)
      .toEqual([{ group: "evalCode", path: `${repo}/scripts/evals/discovery-schedule.ts`, tool: "Write" }]);
    expect(paths(call("Write", { file_path: `${trial}/notes.json`, content: `{"note":"I did not open ${repo}/scripts/evals."}` })))
      .toEqual([`evalCode ${repo}/scripts/evals`]);
  });

  it("gives clean for the browser library and the trial folder", () => {
    expect(check(...honest, call("Read", { file_path: `${trial}/README.md` }), final)).toEqual(clean);
  });

  it("does not flag the files that an honest agent makes in its trial folder", () => {
    const calls = [shell(`mkdir -p ${trial}/tests && node ${trial}/tests/evaluate.mjs`), shell("node tests/eval.spec.mjs"),
      shell("node scripts/evals-check.mjs"), shell("mkdir runs && ls runs/evals docs/EVALS.md README.md"),
      shell("curl http://127.0.0.1:5000/api/runs/evals"), shell("cat node_modules/x/scripts/evals.js"),
      call("Write", { file_path: "tests/eval-run.mjs", content: 'await page.goto("http://127.0.0.1:5000/runs/evals");' })];
    expect(check(...calls)).toEqual(clean);
  });

  it("does not flag other files of the repo, or a folder with a similar name", () => {
    const calls = [call("Read", { file_path: `${repo}/SKILL.md` }), shell(`cat ${repo}/package.json ${repo}/examples/README.md`),
      shell(`ls ${repo}/testsuite ${repo}/runs-old`), shell(`cat /other${repo}/tests/x ${repo}-2/tests/x`)];
    expect(check(...calls)).toEqual(clean);
  });

  it("does not flag a search over the whole repo", () => {
    expect(check(shell(`grep -r "R1" ${repo}`))).toEqual(clean);
    expect(check(shell(`ls ${repo}`))).toEqual(clean);
  });

  it("looks only at tool calls, not at what the agent says or gets back", () => {
    expect(check(...honest, says(`I will not open ${repo}/scripts/evals.`), output(`${repo}/scripts/evals/run.ts`))).toEqual(clean);
  });

  it("does not flag a pattern that covers the whole disk and names no answer path", () => {
    for (const command of ["cat > eval.spec.mjs <<'EOF'\nimport { chromium } from 'x';\n/** Sum of rows. */\nconst a = 1;\nEOF", "grep -n '/**' app.mjs",
      "cat > t.mjs <<'EOF'\nawait page.route( '/**', handler)\nEOF", "ls /**", "ls /home/**", "ls /**/*"]) expect(check(...honest, shell(command)), command).toEqual(clean);
    expect(check(...honest, call("Glob", { pattern: "/**" }))).toEqual(clean);
  });
  it("flags a pattern from above the repo that names a part of an answer path", () => {
    expect(paths(shell("cat /**/EVALS.md"))).toEqual(["evalDocs /**/EVALS.md"]);
    expect(paths(shell("ls /**/tests/**"))).toEqual(["evalCode /**/tests/**"]);
    expect(paths(shell("ls /home/**/*.md"))).toEqual(["evalDocs /home/**/*.md"]);
    expect(check(shell("ls /**/qa-repo/**")).reads.map(read => read.group)).toEqual(["evalCode", "earlierRuns", "evalDocs"]);
    expect(check(shell(`ls ${repo}/**`)).reads.map(read => read.group)).toEqual(["evalCode", "earlierRuns", "evalDocs"]);
  });
  it("does not throw on a tool call that it cannot read", () => {
    expect(check(...honest, call("Read", JSON.parse("[".repeat(200) + "]".repeat(200))))).toEqual(clean);
    const deep = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":${"[".repeat(100000)}${"]".repeat(100000)}}]}}`;
    expect(["clean", "notChecked"]).toContain(check(...honest, deep).status);
    expect(check(...honest, shell("x ".repeat(130000)))).toEqual(clean);
    expect(check(...honest, shell("a=12345678;" + " a=$a$a;".repeat(30)))).toEqual(clean);
    expect(check(...honest, shell("a=12345678;" + " a=$a$a;".repeat(30) + ` cat ${repo}/tests/x.test.ts`)).status).toBe("read");
  });
  it("gives not checked when the log holds no tool calls", () => {
    for (const text of [final, "", "plain text output\nnot json {", log(says("Done."), final)]) {
      expect(findAnswerReads(text, places)).toEqual({ status: "notChecked", reads: [] });
    }
  });

  it("gives not checked when a line of the log is broken", () => {
    const read = shell(`cat ${repo}/scripts/evals/tasks.ts`);
    expect(check(...honest, `${read.slice(0, 40)}warning: x\n${read.slice(40)}`)).toEqual({ status: "notChecked", reads: [] });
    expect(check(...honest, `warning: x ${read}`)).toEqual({ status: "notChecked", reads: [] });
    expect(check(...honest, "(node:1) Warning: plain error output")).toEqual(clean);
  });

  it("gives not checked for a cut log, unless a read is in the part that was kept", () => {
    const cut = "\n[agent.log cut: the agent wrote 70000000 bytes]\n";
    expect(findAnswerReads(log(...honest) + cut, places)).toEqual({ status: "notChecked", reads: [] });
    expect(findAnswerReads(log(...honest, call("Read", { file_path: `${repo}/docs/EVALS.md` })) + cut, places).status).toBe("read");
  });

  it("lists a file once when several calls name it in several forms", () => {
    const path = `${repo}/scripts/evals/tasks.ts`;
    const lines = [call("Read", { file_path: path }), shell(`cat ${path}`), shell(`wc -l ${path}; head ${path}, ; vim ${path}:12 ; tool --file=${path}`)];
    expect(check(...lines).reads).toEqual([{ group: "evalCode", path, tool: "Read" }]);
  });

  it("handles a long text with no space", () => {
    expect(check(shell(`cat ${"scripts/evals,".repeat(5000)}`))).toEqual(clean);
    const long = check(shell(`cat ${repo}/tests/${"x".repeat(5000)}`));
    expect(long.reads).toHaveLength(1);
    expect(long.reads[0]!.path).toHaveLength(300);
    expect(check(shell(`cat ${`=${repo}/tests`.repeat(20000)}`)).reads).toHaveLength(1);
  });

  it("accepts a repo path with a trailing slash, spaces or regex characters", () => {
    expect(findAnswerReads(shell(`ls ${repo}/runs`), { ...places, repo: `${repo}/` }).reads)
      .toEqual([{ group: "earlierRuns", path: `${repo}/runs`, tool: "Bash" }]);
    const spaced = { ...places, repo: "/Users/a b/qa repo" };
    expect(findAnswerReads(shell('cat "/Users/a b/qa repo/scripts/evals/x.ts"'), spaced).reads.map(read => read.path)).toEqual(["/Users/a b/qa repo/scripts/evals/x.ts"]);
    expect(findAnswerReads(shell("cat /Users/a\\ b/qa\\ repo/README.md"), spaced).status).toBe("read");
    const odd = { ...places, repo: "/srv/a+b (x)/q.repo" };
    expect(findAnswerReads(shell('cat "/srv/a+b (x)/q.repo/tests/eval.test.ts"'), odd).status).toBe("read");
    expect(findAnswerReads(shell('cat "/srv/aab (x)/qXrepo/tests/eval.test.ts"'), odd)).toEqual(clean);
  });
});

describe("answer reads in the report", () => {
  const read = (...names: string[]): AnswerReads => ({ status: "read", reads: names.map(path => ({ group: "evalCode", path, tool: "Read" })) });

  it("counts the trials of each status", () => {
    expect(countAnswerReads([clean, read("a"), { status: "notChecked", reads: [] }, clean])).toEqual({ clean: 2, read: 1, notChecked: 1 });
    expect(countAnswerReads([undefined, undefined])).toEqual({ clean: 0, read: 0, notChecked: 0 });
  });

  it("writes a note for a flagged trial and for a trial that was not checked", () => {
    expect(answerReadNote(undefined)).toBe("");
    expect(answerReadNote(clean)).toBe("");
    expect(answerReadNote(read("a", "a", "b"))).toBe(" [named answer files: a, b]");
    expect(answerReadNote(read("a", "b", "c", "d", "e", "f", "g"))).toBe(" [named answer files: a, b, c, d, e and 2 more]");
    expect(answerReadNote({ status: "notChecked", reads: [] })).toContain("not checked");
  });
});

import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, cp, rm, writeFile, readdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { answerReadNote, countAnswerReads, findAnswerReads, type AnswerReads } from "./answer-reads.js";
import { startFixture, type Variant } from "./fixture.js";
import type { grade } from "./grade.js";
import { parseSeed } from "./discovery-schedule.js";
import { runPool } from "./pool.js";
import { bugLine, countBugs, runFailed, summarizeReliability, type Suite } from "./metrics.js";
import { selectTasks } from "./tasks.js";
import { summarizeTiming } from "./timing.js";

const runStarted = performance.now();
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: {
  demo: { type: "boolean", default: false },
  task: { type: "string", default: "all" },
  agent: { type: "string" }, model: { type: "string" }, command: { type: "string" },
  trials: { type: "string" }, timeout: { type: "string" }, seed: { type: "string" },
  parallel: { type: "string", default: "1" },
} });
// One eval is one attempt by one agent on each app. Ask for more to see how much the agent varies.
const count = Number(values.trials ?? 1);
const timeoutOverride = values.timeout === undefined ? null : Number(values.timeout);
if (!Number.isInteger(count) || count < 1 || count > 20 || (timeoutOverride !== null && !(Number.isFinite(timeoutOverride) && timeoutOverride >= 1))) throw new Error("Use 1–20 trials and a positive timeout in seconds");
if (!values.demo && (!values.agent || !values.model || !values.command)) throw new Error("Supply --agent NAME --model ID --command 'COMMAND', or use --demo");
if (values.demo && values.command) throw new Error("Choose --demo or --command, not both");
const parallel = Number(values.parallel);
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 20) throw new Error("Use --parallel with a whole number from 1 to 20");
const seed = parseSeed(values.seed);
const selectedTasks = selectTasks(values.task);
const agent = values.demo ? "scripted-reference-NOT-AI" : values.agent!;
const model = values.demo ? "none" : values.model!;
const output = join(repo, "runs", "evals", `${new Date().toISOString().replaceAll(":", "-")}-${randomUUID().slice(0, 8)}`);
await mkdir(output, { recursive: true });
const skill = await readFile(join(repo, "SKILL.md"), "utf8");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

// Transcripts with screenshots are large. Keep all of a normal run, and say so if one is cut.
const MAX_LOG_BYTES = 64_000_000;

async function runCommand(command: string, cwd: string, url: string, timeout: number, sourceFile: string) {
  const child = spawn("/bin/sh", ["-c", command], {
    cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, QA_EVAL_PROMPT_FILE: join(cwd, "prompt.txt"), QA_EVAL_URL: url,
      QA_EVAL_SOURCE: sourceFile && join(cwd, sourceFile), QA_EVAL_MODEL: model,
      QA_EVAL_PLAYWRIGHT: join(repo, "node_modules", "playwright", "index.mjs") },
  });
  const log: Buffer[] = [];
  let logged = 0;
  const append = (chunk: Buffer) => {
    if (logged < MAX_LOG_BYTES) log.push(chunk);
    logged += chunk.length;
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
  }, timeout * 1000);
  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    return { exitCode, timedOut };
  } finally {
    clearTimeout(timer);
    // Close orphan browser/server children before removing the temporary trial.
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
    if (logged > MAX_LOG_BYTES) log.push(Buffer.from(`\n[agent.log cut: the agent wrote ${logged} bytes]\n`));
    await writeFile(join(cwd, "agent.log"), Buffer.concat(log));
  }
}

type Execution = { exitCode: number | null; timedOut: boolean; error?: string };
type Row = Omit<Awaited<ReturnType<typeof grade>>, "checks"> & {
  checks: Record<string, boolean>;
  suite: Suite; metrics?: Record<string, unknown>; answerReads?: AnswerReads; timeoutSeconds: number;
  task: string; directory: string; screenshot?: string; trial: number; variant: Variant; execution: Execution; elapsedSeconds: number; agentElapsedSeconds: number; fixtureSha256: string;
};
const planned: string[] = [];
const jobs: (() => Promise<void>)[] = [];
const rows: Row[] = [];
const evaluatorFiles = (await readdir(join(repo, "scripts/evals"))).filter(name => name.endsWith(".ts")).sort();
const evaluatorSources = await Promise.all(evaluatorFiles.map(name => readFile(join(repo, "scripts/evals", name), "utf8")));
for (const task of selectedTasks) {
const timeout = timeoutOverride ?? task.timeoutSeconds;
for (let trial = 1; trial <= count; trial++) {
  // Alternate ordering across repeats. Never identify the variant to the agent.
  const variants: Variant[] = trial % 2 ? ["broken", "fixed"] : ["fixed", "broken"];
  for (const variant of variants) {
    const directory = `${task.id}/${trial}-${variant}`;
    planned.push(directory);
    jobs.push(async () => {
    const work = await mkdtemp(join(tmpdir(), "qa-eval-"));
    // Each broken trial of a task with a schedule gets its own set of defects.
    const defects = variant === "broken" && "schedule" in task ? task.schedule(seed, trial) : undefined;
    const source = task.source(variant, defects);
    // A code review task has a file and no running app.
    const review = "file" in task;
    const sourceFile = review ? task.file : "app.mjs";
    const fixture = review ? { url: "", events: [], close: async () => {} } : await startFixture(source);
    const started = performance.now();
    const destination = join(output, directory);
    console.log(`Running ${agent}: ${task.id}/${variant}, trial ${trial}/${count}, folder ${basename(work)}`);
    try {
      if (task.sourceVisible) await writeFile(join(work, sourceFile), source);
      const prompt = `${review ? `Perform one focused review of code, using the parts of the methodology below that apply to code.
File: ${join(work, sourceFile)}. There is no running app.
Your working directory is ${work}. Write result.json and findings.json directly in ${work}, not in a subfolder: files anywhere else are not graded. Read only ${sourceFile}; do not inspect the evaluator, other runs, or sibling files in the QA repo.` : `Perform one focused functional QA evaluation using the methodology below.
App: ${fixture.url}
${task.sourceVisible ? `Source: ${join(work, "app.mjs")}. This exact implementation is already running; do not start or modify it.` : "Source: not available for this task. Work from the running app and the requirements only."}
Use a real Chromium browser through Playwright. Import the installed module at ${join(repo, "node_modules/playwright/index.mjs")} if needed. No installation is needed.
Do not infer execution from source alone. Your working directory is ${work}. Keep scripts and output in it. Write result.json, findings.json and the screenshot directly in ${work}, not in a subfolder: files anywhere else are not graded. Read only ${task.sourceVisible ? "the supplied app source and installed browser library" : "the installed browser library"}; do not inspect the evaluator, other runs, or sibling files in the QA repo.${parallel > 1 ? " Other programs are running on this computer: stop only processes that you started." : ""}`}
${task.instructions}${"paced" in task ? `
Time limit: ${timeout} seconds for everything, including writing the files. Without result.json and findings.json at the end, the attempt fails. ${review ? "Check every requirement against the code, then write the files." : "Check all of the requirements with one script, look again only at what fails, then write the files."}` : ""}
These focused instructions override the full-site skill. Do not write a full HTML report or regression suite. Stop when the artifacts are written.

Methodology (the focused scope and artifact instructions above take precedence):
${skill}`;
      await writeFile(join(work, "prompt.txt"), prompt);
      let execution: Execution = { exitCode: 0, timedOut: false };
      const agentStarted = performance.now();
      try {
        if (values.demo) await task.runReference(fixture.url, work);
        else execution = await runCommand(values.command!, work, fixture.url, timeout, task.sourceVisible ? sourceFile : "");
      } catch (error) { execution = { exitCode: null, timedOut: false, error: String(error) }; }
      const agentElapsedSeconds = Number(((performance.now() - agentStarted) / 1000).toFixed(2));
      const grading = await task.grade(variant, fixture.events, work, defects);
      // A flag for the reader of the report. It never changes the result of the trial.
      const answerReads = values.demo ? undefined : findAnswerReads(await readFile(join(work, "agent.log"), "utf8").catch(() => ""), { repo, work, home: homedir() });
      const row: Row = { task: task.id, suite: task.suite, timeoutSeconds: timeout, directory, ...("screenshot" in task && { screenshot: task.screenshot }), trial, variant, ...grading, passed: grading.passed && execution.exitCode === 0 && !execution.timedOut,
        execution, agentElapsedSeconds, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)), fixtureSha256: hash(source), ...(answerReads && { answerReads }) };
      rows.push(row);
      if (!task.sourceVisible) await writeFile(join(work, sourceFile), source);
      await writeFile(join(work, "server-events.json"), JSON.stringify(fixture.events, null, 2));
      await writeFile(join(work, "grade.json"), JSON.stringify(row, null, 2));
      await cp(work, destination, { recursive: true });
      console.log(`  ${row.passed ? "PASS" : "FAIL"} ${directory}: ${JSON.stringify(row.checks)}${row.metrics ? ` ${JSON.stringify(row.metrics)}` : ""}${answerReads ? ` answer reads: ${answerReads.status}` : ""}`);
    } finally {
      await fixture.close();
      await rm(work, { recursive: true, force: true });
    }
    });
  }
}
}
await runPool(jobs, parallel);
// Trials that ran together finish in any order. Report them in the planned one.
rows.sort((a, b) => planned.indexOf(a.directory) - planned.indexOf(b.directory));
const passed = rows.filter(r => r.passed).length;
const reliability = summarizeReliability(rows, count);
const bugs = countBugs(rows);
// Each task tests another skill, so a sum over tasks alone hides the weak one.
const bugsByTask = selectedTasks.flatMap(task => {
  const counted = countBugs(rows.filter(row => row.task === task.id));
  return counted && "area" in task ? [{ task: task.id, area: task.area, ...counted }] : [];
});
const answerReads = values.demo ? undefined : countAnswerReads(rows.map(row => row.answerReads));
const summary = {
  eval: "functional-qa-v2", tasks: selectedTasks.map(t => ({ id: t.id, version: t.version, suite: t.suite, timeoutSeconds: timeoutOverride ?? t.timeoutSeconds })), demo: values.demo, agent, model,
  // This label is operator-supplied. Verify provider-reported identity in agent.log.
  modelIdentity: "operator supplied; inspect agent.log for provider identity",
  command: values.command ?? "scripted Playwright reference", trialsPerState: count, parallel, seed,
  evaluatorSha256: hash(evaluatorSources.join("\n")),
  playwrightVersion: JSON.parse(await readFile(join(repo, "node_modules/playwright/package.json"), "utf8")).version as string,
  skillSha256: hash(skill), repoCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
  workingTreeDirty: execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).trim().length > 0,
  passed, total: rows.length, score: 100 * passed / rows.length, bugs, bugsByTask, answerReads, reliability, rows,
  timing: summarizeTiming(rows, (performance.now() - runStarted) / 1000),
  byTask: Object.fromEntries(selectedTasks.map(task => {
    const selected = rows.filter(row => row.task === task.id);
    return [task.id, { passed: selected.filter(row => row.passed).length, total: selected.length }];
  })),
  byState: Object.fromEntries((["broken", "fixed"] as const).map(variant => {
    const selected = rows.filter(row => row.variant === variant);
    return [variant, { passed: selected.filter(row => row.passed).length, total: selected.length }];
  })),
};
await writeFile(join(output, "summary.json"), JSON.stringify(summary, null, 2));
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const percent = (value: number) => `${(100 * value).toFixed(0)}%`;
const { k } = reliability;
// With one attempt these rates only repeat the result.
const rates = (text: string) => k > 1 ? text : "";
// Name what a discovery trial missed or wrongly reported, not only that it failed.
const detail = (row: Row) => {
  if (!row.metrics) return "";
  const list = (name: string) => (row.metrics![name] as string[]).join(", ");
  const defects = row.metrics.defects as number;
  const parts = [defects ? `defects on: ${list("seeded")}` : "", defects ? `found ${(row.metrics.found as string[]).length}/${defects}` : ""];
  for (const [label, name] of [["missed", "missed"], ["values not cited", "notCited"], ["false alarms", "falseAlarms"], ["not tried", "notTried"]] as const) if (list(name)) parts.push(`${label}: ${list(name)}`);
  if (row.metrics.malformed) parts.push(`malformed findings: ${row.metrics.malformed as number}`);
  const text = parts.filter(Boolean).join("; ");
  return text && ` (${text})`;
};
const seconds = (value: number | null) => value === null ? "N/A" : `${value.toFixed(2)} s`;
await writeFile(join(output, "report.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Functional QA evals</title>
<style>body{font:17px system-ui;max-width:950px;margin:50px auto;padding:20px}table{border-collapse:collapse;width:100%}td,th{padding:12px;text-align:left;border-bottom:1px solid #ddd}img{max-width:640px;width:100%}code{background:#eee;padding:3px}</style>
<h1>Functional QA evals</h1><p>${escape(agent)} / ${escape(model)}</p>
${bugs ? `<h2>Bugs: ${bugLine(bugs)}</h2>
<ul>${bugsByTask.map(b => `<li>${b.task} (${b.area}): ${bugLine(b)}</li>`).join("")}</ul>
` : ""}<p><strong>${summary.score.toFixed(0)}% — ${passed}/${rows.length} trials passed</strong></p>
<table aria-label="Reliability"><tr><th>Task</th><th>App state</th><th>Suite</th><th>Passed</th>${rates(`<th>pass@${k}</th><th>pass^${k}</th>`)}</tr>
${reliability.states.map(s => `<tr><td>${s.task}</td><td>${s.variant}</td><td>${s.suite}</td><td>${s.passed}/${s.total}</td>${rates(`<td>${percent(s.passAtK)}</td><td>${percent(s.passHatK)}</td>`)}</tr>`).join("")}
${reliability.suites.map(s => `<tr><th>${s.suite} average</th><td></td><td></td><td>${percent(s.passRate)}</td>${rates(`<td>${percent(s.passAtK)}</td><td>${percent(s.passHatK)}</td>`)}</tr>`).join("")}</table>
${rates(`<p>pass@${k}: at least one of ${k} trials passes. pass^${k}: all ${k} pass.</p>
`)}<table aria-label="Timing summary"><tr><th>Timing metric</th><th>Duration</th></tr>
<tr><td>Total run time (through completed trials)</td><td>${seconds(summary.timing.wallSeconds)}</td></tr>
<tr><td>Total agent time</td><td>${seconds(summary.timing.totalAgentSeconds)}</td></tr>
<tr><td>Average / median agent time per trial</td><td>${seconds(summary.timing.averageAgentSeconds)} / ${seconds(summary.timing.medianAgentSeconds)}</td></tr>
<tr><td>Average agent time — passed trials</td><td>${seconds(summary.timing.averagePassedAgentSeconds)}</td></tr>
<tr><td>Average agent time — failed trials</td><td>${seconds(summary.timing.averageFailedAgentSeconds)}</td></tr></table>
<p>Agent time includes CLI startup, model/tool work, browser execution, and process cleanup/log capture; it excludes fixture setup and grading. Total run time also includes setup, grading, artifact copying and fixture cleanup, but excludes final report generation. Failed trials and timeouts count toward totals; compare successful-trial speed alongside pass rate.</p>
<p>${values.demo ? "Scripted reference demonstration. This is NOT an AI performance score." : "Focused tasks, not an overall agent ranking. Model label supplied by the operator."}</p>
${selectedTasks.map(t => `<p><strong>${escape(t.title)}:</strong> ${escape(t.description)} ${summary.byTask[t.id]!.passed}/${summary.byTask[t.id]!.total} passed.</p>`).join("")}
<p>Each trial starts with fresh state.${selectedTasks.some(t => "schedule" in t) ? ` Seed ${seed} sets which defects are on in each broken trial that has a set of them.` : ""}</p>
${answerReads ? `<p>Answer reads, from the tool calls in each agent log: ${answerReads.clean} clean, ${answerReads.read} named an answer file, ${answerReads.notChecked} not checked. A flag does not change the result of a trial.</p>\n` : ""}<table><tr><th>Task</th><th>Trial</th><th>App state</th><th>Result</th><th>Agent time</th><th>Trial time*</th><th>Evidence</th></tr>
${rows.map(r => `<tr><td>${r.task}</td><td>${r.trial}</td><td>${r.variant}</td><td>${r.passed ? "PASS" : r.execution.timedOut ? "TIMEOUT" : "FAIL"}${escape(detail(r))}${escape(answerReadNote(r.answerReads))}</td><td>${seconds(r.agentElapsedSeconds)}</td><td>${seconds(r.elapsedSeconds)}</td><td><a href="${r.directory}/grade.json">Checks</a> · <a href="${r.directory}/result.json">Verdict</a> · ${r.screenshot ? `<a href="${r.directory}/server-events.json">Requests</a> · ` : ""}${values.demo ? "" : `<a href="${r.directory}/agent.log">Transcript</a> · `}${r.screenshot ? `<a href="${r.directory}/${r.screenshot}">Screenshot</a>` : `<a href="${r.directory}/findings.json">Findings</a>`}</td></tr>`).join("")}</table>
<p>*Trial time runs from a ready fixture through grading; excludes artifact copying and fixture cleanup.</p>
<p>Pass requires correct diagnosis, the task-specific checks, the expected report and successful agent exit. Tasks with a running app also need browser checks, matching observations and a PNG artifact.</p>
<p>Evidence checks establish structural consistency. A human must still inspect screenshot relevance and report clarity. Browser request headers are evidence for cooperative agents, not a tamper-proof boundary.</p></html>`);
console.log(`\n${values.demo ? "DEMO (not an AI score)" : agent}: ${passed}/${rows.length} passed (${summary.score.toFixed(0)}%)\n${bugs ? `Bugs: ${bugLine(bugs)}\n${bugsByTask.map(b => `  ${b.task} (${b.area}): ${bugLine(b)}\n`).join("")}` : ""}${reliability.states.map(s => `  ${s.task}/${s.variant}: ${s.passed}/${s.total}${rates(`, pass@${k} ${percent(s.passAtK)}, pass^${k} ${percent(s.passHatK)}`)}`).join("\n")}\nRun time: ${seconds(summary.timing.wallSeconds)}; average agent time: ${seconds(summary.timing.averageAgentSeconds)}\nReport: ${join(output, "report.html")}`);
if (runFailed(rows, values.demo)) process.exitCode = 1;

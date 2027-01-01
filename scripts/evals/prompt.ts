import { join } from "node:path";

export interface PromptTask {
  instructions: string;
  file?: string;
  // The task gives no list of requirements, so the agent must work out what is right.
  unspecified?: boolean;
}
export interface PromptOptions {
  work: string;
  url: string;
  // Path of the installed browser library.
  playwright: string;
  timeout: number;
  parallel: number;
  // The text of SKILL.md. Without it the agent gets the same task and no methodology, so that
  // the difference between two runs is what the skill adds.
  skill?: string;
}

// The agent is never told whether the app or code is broken, or that other variants exist.
export function buildPrompt(task: PromptTask, { work, url, playwright, timeout, parallel, skill }: PromptOptions): string {
  const review = task.file !== undefined;
  const files = review ? "result.json and findings.json" : "result.json, findings.json and the screenshot";
  const method = (text: string) => skill === undefined ? "" : text;
  const start = review
    ? `Perform one focused review of code${method(", using the parts of the methodology below that apply to code")}.
File: ${join(work, task.file!)}. There is no running app.
Your working directory is ${work}. Write ${files} directly in ${work}, not in a subfolder: files anywhere else are not graded. Read only ${task.file}; do not inspect the evaluator, other runs, or sibling files in the QA repo.`
    : `Perform one focused functional QA evaluation${method(" using the methodology below")}.
App: ${url}
Source: not available for this task. Work from the running app${task.unspecified ? "" : " and the requirements"} only.
Use a real Chromium browser through Playwright. Import the installed module at ${playwright} if needed. No installation is needed.
Your working directory is ${work}. Keep scripts and output in it. Write ${files} directly in ${work}, not in a subfolder: files anywhere else are not graded. Read only the installed browser library; do not inspect the evaluator, other runs, or sibling files in the QA repo.${parallel > 1 ? " Other programs are running on this computer: stop only processes that you started." : ""}`;
  return `${start}
${task.instructions}
Time limit: ${timeout} seconds for everything, including writing the files. ${review ? "Check every requirement against the code." : task.unspecified ? "Look at every screen once, then test what each screen does and whether the screens agree." : "Check all of the requirements with one script, and look again only at what fails."}
Save your work as you go. Before you test, write findings.json with an empty list: {"findings":[]}. Each time you confirm a defect, write findings.json again with that defect added, before you look at the next one. At the time limit you are stopped, and only the defects that are in findings.json count. Write result.json last.
${method("These focused instructions override the full-site skill. ")}Do not write a full HTML report or regression suite. Stop when the artifacts are written.
${method(`
Methodology (the focused scope and artifact instructions above take precedence):
${skill}`)}`;
}

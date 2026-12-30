import { posix } from "node:path";

export type AnswerGroup = "evalCode" | "earlierRuns" | "evalDocs";
export type AnswerRead = { group: AnswerGroup; path: string; tool: string };
export type AnswerReads = { status: "clean" | "read" | "notChecked"; reads: AnswerRead[] };
export type Places = { repo: string; work: string; home: string };

const CUT_MARK = "[agent.log cut:";
const MAX_WORD = 4096;
const MAX_SHOWN = 300;
const ANSWERS: [AnswerGroup, string][] = [
  ["evalCode", "scripts/evals"], ["evalCode", "tests"], ["earlierRuns", "runs"], ["evalDocs", "docs/EVALS.md"], ["evalDocs", "README.md"],
];
const EDGE = /[\s"'`;|&()<>\\:=]/;
const WILD = /^[*?]+$/;
const MAX_DEPTH = 32;
const parts = (path: string) => path.split("/").filter(Boolean);

function texts(value: unknown, depth = 0): string[] {
  if (typeof value === "string") return [value];
  if (depth > MAX_DEPTH || !value || typeof value !== "object") return [];
  return Object.values(value).flatMap(item => texts(item, depth + 1));
}

function toolCalls(log: string) {
  const calls: { tool: string; input: unknown }[] = [];
  let broken = false;
  for (const line of log.split("\n")) {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch {
      // Error output can land inside a line. A tool call in that line is then lost.
      if (/[{}]/.test(line) && !line.includes(CUT_MARK)) broken = true;
      continue;
    }
    const content = (entry as { message?: { content?: unknown } } | null)?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as { type?: unknown; name?: unknown; input?: unknown }[]) {
      if (block?.type === "tool_use") calls.push({ tool: typeof block.name === "string" ? block.name : "unknown", input: block.input });
    }
  }
  return { calls, broken };
}

function sameSegment(named: string, real: string): boolean {
  if (!/[*?[]/.test(named)) return named.toLowerCase() === real.toLowerCase();
  if (named.split(/[*?]+/).length > 8) return true;
  const source = named.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*+/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\[!/g, "[^");
  try { return new RegExp(`^${source}$`, "i").test(real); } catch { return false; }
}

function groupsOf(path: string, repo: string): AnswerGroup[] {
  const named = parts(path), root = parts(repo).length;
  const reaches = (place: string[]) => {
    for (const [index, real] of place.entries()) {
      if (named[index] === undefined) return false;
      // Above the repo, "**" covers the whole disk: source text such as "/**" would flag every trial.
      // It counts there only when a later part names a part of the answer path.
      if (named[index] === "**") {
        return index >= root || named.slice(index + 1).some(part => !WILD.test(part) && place.slice(index).some(below => sameSegment(part, below)));
      }
      if (!sameSegment(named[index], real)) return false;
    }
    return true;
  };
  return [...new Set(ANSWERS.filter(([, place]) => reaches([...parts(repo), ...parts(place)])).map(([group]) => group))];
}

const expand = (word: string, vars: Map<string, string>, home: string) =>
  word.replace(/^~(?=\/|$)/, home).replace(/\$\{(\w+)\}|\$(\w+)/g, (whole, braced?: string, bare?: string) => vars.get(braced ?? bare ?? "") ?? whole);

function shellWords(command: string): ({ word: string } | { mark: string })[] {
  const words: ({ word: string } | { mark: string })[] = [];
  let word = "", open = false, quote = "";
  const flush = () => { if (open) words.push({ word }); word = ""; open = false; };
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!;
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && at + 1 < command.length) word += command[++at];
      else word += char;
    } else if (char === "'" || char === '"') { quote = char; open = true; }
    else if (char === "\\" && at + 1 < command.length) { word += command[++at]; open = true; }
    else if (/\s/.test(char)) { flush(); if (char === "\n") words.push({ mark: char }); }
    else if (";|&()<>`".includes(char)) { flush(); words.push({ mark: char }); }
    else { word += char; open = true; }
  }
  flush();
  return words;
}

function braces(word: string, budget = { left: 64 }): string[] {
  const found = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word);
  if (!found || budget.left <= 0) return [word];
  return found[2]!.split(",").flatMap(option => (budget.left--, braces(found[1] + option + found[3], budget)));
}

function namedByShell(command: string, { work, home }: Places): string[] {
  const vars = new Map([["HOME", home]]);
  const named: string[] = [];
  const outer: string[] = [];
  let cwd = work, base: string | null = null, next: "cd" | "-C" | null = null;
  for (const token of shellWords(command)) {
    if ("mark" in token) {
      if (token.mark === "(") outer.push(cwd);
      if (token.mark === ")") cwd = outer.pop() ?? cwd;
      else if (next === "cd") cwd = home;
      base = null; next = null;
      continue;
    }
    if (token.word.length > MAX_WORD) { next = null; continue; }
    let word = expand(token.word, vars.set("PWD", cwd), home);
    if (word.length > MAX_WORD) { next = null; continue; }
    const assigned = /^([A-Za-z_]\w*)=(.*)$/.exec(word);
    if (assigned) { vars.set(assigned[1]!, assigned[2]!); word = assigned[2]!; }
    if (word.includes("$")) { next = null; continue; }
    if (next) {
      if (next === "cd" && word.startsWith("-")) { if (word === "-") next = null; continue; }
      const target = posix.resolve(base ?? cwd, word);
      if (next === "cd") cwd = target; else base = target;
      next = null;
      named.push(target);
      continue;
    }
    if (word === "cd" || word === "pushd") { next = "cd"; continue; }
    if (word === "-C") { next = "-C"; continue; }
    if (word.startsWith("-")) {
      if (!word.includes("=")) continue;
      word = word.slice(word.indexOf("=") + 1);
    }
    if (word.includes("://")) continue;
    for (const part of new Set(braces(word).flatMap(one => one.split(/[:,]/)))) {
      if (part) named.push(posix.resolve(base ?? cwd, part));
    }
  }
  return named;
}

function namedOutright(text: string, repo: string): string[] {
  const named: string[] = [];
  const lower = text.toLowerCase(), root = repo.toLowerCase();
  for (let at = lower.indexOf(root), end = 0; at >= 0; at = lower.indexOf(root, Math.max(end, at + 1))) {
    if (at > 0 && /[\w.\-/]/.test(text[at - 1]!)) continue;
    end = at + root.length;
    while (end < text.length && end - at < MAX_WORD && !EDGE.test(text[end]!)) end++;
    named.push(...braces(text.slice(at, end).replace(/[.,]+$/, "")).map(path => posix.resolve("/", path)));
  }
  return named;
}

function namedBy(tool: string, input: unknown, places: Places): string[] {
  const fields = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const at = (value: string, base = places.work) => posix.resolve(base, expand(value, new Map(), places.home));
  const named: string[] = [];
  for (const key of ["file_path", "notebook_path", "path"]) if (typeof fields[key] === "string") named.push(at(fields[key]));
  const folder = typeof fields.path === "string" ? at(fields.path) : places.work;
  if (tool === "Glob" && typeof fields.pattern === "string") named.push(at(fields.pattern, folder));
  if (tool === "Grep" && typeof fields.glob === "string") named.push(at(fields.glob, folder));
  if (tool === "Bash" && typeof fields.command === "string") for (const path of namedByShell(fields.command, places)) named.push(path);
  for (const text of texts(input)) for (const path of namedOutright(text, places.repo)) named.push(path);
  return named;
}

// Reads the tool calls of a Claude stream-json log. Any other log format has no tool calls here.
// A log that the check cannot read must not stop the run.
export function findAnswerReads(log: string, where: Places): AnswerReads {
  try { return readsIn(log, where); } catch { return { status: "notChecked", reads: [] }; }
}

function readsIn(log: string, where: Places): AnswerReads {
  const places = { repo: posix.resolve(where.repo), work: posix.resolve(where.work), home: posix.resolve(where.home) };
  const { calls, broken } = toolCalls(log);
  const reads = new Map<string, AnswerRead>();
  for (const { tool, input } of calls) {
    for (const path of namedBy(tool, input, places)) {
      for (const group of groupsOf(path, places.repo)) {
        const key = `${group}:${path.toLowerCase()}`;
        if (!reads.has(key)) reads.set(key, { group, path: path.slice(0, MAX_SHOWN), tool });
      }
    }
  }
  if (reads.size) return { status: "read", reads: [...reads.values()] };
  return { status: calls.length && !broken && !log.includes(CUT_MARK) ? "clean" : "notChecked", reads: [] };
}

export function countAnswerReads(trials: (AnswerReads | undefined)[]) {
  const count = (status: AnswerReads["status"]) => trials.filter(trial => trial?.status === status).length;
  return { clean: count("clean"), read: count("read"), notChecked: count("notChecked") };
}

export function answerReadNote(trial: AnswerReads | undefined): string {
  if (trial?.status === "notChecked") return " [answer files not checked: the log has no tool calls, a broken line, a cut or a tool call that the check cannot read]";
  if (trial?.status !== "read") return "";
  const paths = [...new Set(trial.reads.map(read => read.path))];
  return ` [named answer files: ${paths.slice(0, 5).join(", ")}${paths.length > 5 ? ` and ${paths.length - 5} more` : ""}]`;
}

export type AnswerGroup = "evalCode" | "earlierRuns" | "evalDocs";
export type AnswerRead = { group: AnswerGroup; path: string; tool: string };
export type AnswerReads = { status: "clean" | "read" | "notChecked"; reads: AnswerRead[] };

const CUT_MARK = "[agent.log cut:";
const EDGE = /[\s"'`;|&()<>]/;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function texts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(texts);
  if (value && typeof value === "object") return Object.values(value).flatMap(texts);
  return [];
}

function toolCalls(log: string): { tool: string; input: unknown }[] {
  const calls: { tool: string; input: unknown }[] = [];
  for (const line of log.split("\n")) {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { continue; }
    const content = (entry as { message?: { content?: unknown } } | null)?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as { type?: unknown; name?: unknown; input?: unknown }[]) {
      if (block?.type === "tool_use") calls.push({ tool: typeof block.name === "string" ? block.name : "unknown", input: block.input });
    }
  }
  return calls;
}

// Reads the tool calls of a Claude stream-json log. Any other log format has no tool calls here.
export function findAnswerReads(log: string, repo: string): AnswerReads {
  const root = literal(repo.replace(/\/+$/, ""));
  const groups: [AnswerGroup, RegExp][] = [
    ["evalCode", new RegExp(`scripts/evals|${root}/tests(?![\\w.-])|tests/eval`, "gi")],
    ["earlierRuns", new RegExp(`runs/evals|${root}/runs(?![\\w.-])`, "gi")],
    ["evalDocs", new RegExp(`docs/EVALS\\.md|${root}/README\\.md`, "gi")],
  ];
  const calls = toolCalls(log);
  const reads = new Map<string, AnswerRead>();
  for (const { tool, input } of calls) {
    for (const text of texts(input)) {
      for (const [group, pattern] of groups) {
        for (const match of text.matchAll(pattern)) {
          let start = match.index, end = start + match[0].length;
          while (start > 0 && !EDGE.test(text[start - 1]!)) start--;
          while (end < text.length && !EDGE.test(text[end]!)) end++;
          const path = text.slice(start, end);
          // The prompt tells the agent to import Playwright from node_modules.
          if (path.includes("/node_modules/")) continue;
          const key = `${group}:${path}`;
          if (!reads.has(key)) reads.set(key, { group, path, tool });
        }
      }
    }
  }
  const found = [...reads.values()];
  if (found.length) return { status: "read", reads: found };
  return { status: calls.length && !log.includes(CUT_MARK) ? "clean" : "notChecked", reads: [] };
}

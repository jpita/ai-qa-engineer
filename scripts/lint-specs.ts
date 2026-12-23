import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface SpecProblem {
  file: string;
  line: number;
  rule: string;
  text: string;
  blocking: boolean;
}

interface Rule {
  rule: string;
  blocking: boolean;
  matches: (line: string) => boolean;
}

const DEFAULT_TEST_TIMEOUT_MS = 30_000;
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sh"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", "test-results", "playwright-report"]);
const MAX_FILE_BYTES = 1_000_000;

const raisedTimeout = (line: string): boolean => {
  const match = /\b(?:timeout\s*:|test\.setTimeout\s*\()\s*(\d[\d_]*)/.exec(line);
  return match?.[1] !== undefined && Number(match[1].replaceAll("_", "")) > DEFAULT_TEST_TIMEOUT_MS;
};

export const RULES: Rule[] = [
  {
    rule: "No sleeps. Wait for a response or an element, not for time (waitForTimeout).",
    blocking: true,
    matches: (line) => /\bwaitForTimeout\s*\(/.test(line),
  },
  {
    rule: "No idle waits. Wait for one named response or element (networkidle).",
    blocking: true,
    matches: (line) => /networkidle/.test(line),
  },
  {
    rule: "Never write to the app's database. Create and remove data through the UI or the API.",
    blocking: true,
    matches: (line) => /sqlite|\b(DELETE\s+FROM|INSERT\s+INTO|DROP\s+TABLE|UPDATE\s+\w+\s+SET)\b/i.test(line),
  },
  {
    rule: "No retries. Keep retries at 0.",
    blocking: true,
    matches: (line) => /\bretries\s*:\s*[1-9]/.test(line),
  },
  {
    rule: "No focused tests (.only).",
    blocking: true,
    matches: (line) => /\b(test|it|describe)(\.describe)?\.only\s*\(/.test(line),
  },
  {
    rule: "No skipped tests. Record the case in automation-gaps.json.",
    blocking: false,
    matches: (line) => /\b(test|it|describe)(\.describe)?\.(skip|fixme)\s*\(/.test(line),
  },
  {
    rule: "No serial mode. One failed test stops the group and the later cases do not run.",
    blocking: false,
    matches: (line) => /mode\s*:\s*['"`]serial['"`]|\bdescribe\.serial\s*\(/.test(line),
  },
  {
    rule: "No timer sleeps (setTimeout). Wait for a response or an element.",
    blocking: false,
    matches: (line) => /\bsetTimeout\s*\(/.test(line),
  },
  {
    rule: "Use an assertion that retries, for example await expect(locator).toHaveText(...).",
    blocking: false,
    matches: (line) =>
      /expect\(\s*await\s+.*\.(isVisible|isHidden|isEnabled|isChecked|innerText|textContent|inputValue|count)\(\s*\)/.test(line),
  },
  {
    rule: "Find elements by role, label or text, not by XPath.",
    blocking: false,
    matches: (line) => /xpath=|locator\(\s*['"`]\/\//.test(line),
  },
  {
    rule: "Keep the default timeout of 30 seconds per test, or write the measured number in a comment.",
    blocking: false,
    matches: raisedTimeout,
  },
];

async function sourceFiles(root: string): Promise<string[]> {
  const info = await stat(root).catch(() => undefined);
  if (info === undefined) return [];
  if (info.isFile()) return SOURCE_EXTENSIONS.has(path.extname(root)) ? [root] : [];
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await sourceFiles(full)));
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) found.push(full);
  }
  return found;
}

const isComment = (line: string): boolean => /^\s*(\/\/|\*|\/\*|#)/.test(line);

export function lintSource(file: string, source: string): SpecProblem[] {
  const problems: SpecProblem[] = [];
  source.split("\n").forEach((line, index) => {
    if (isComment(line)) return;
    for (const rule of RULES) {
      if (!rule.matches(line)) continue;
      problems.push({ file, line: index + 1, rule: rule.rule, text: line.trim().slice(0, 160), blocking: rule.blocking });
    }
  });
  return problems;
}

export async function lintSpecs(roots: string[]): Promise<SpecProblem[]> {
  const files = new Set<string>();
  for (const root of roots) for (const file of await sourceFiles(path.resolve(root))) files.add(file);
  const problems: SpecProblem[] = [];
  for (const file of [...files].sort()) {
    const info = await stat(file);
    if (info.size > MAX_FILE_BYTES) continue;
    problems.push(...lintSource(file, await readFile(file, "utf8")));
  }
  return problems;
}

export function specRoots(specs: string, config?: string): string[] {
  return config === undefined ? [specs] : [specs, path.dirname(path.resolve(config))];
}

export function formatProblems(problems: SpecProblem[], base = process.cwd()): string {
  const blocking = problems.filter((problem) => problem.blocking);
  const lines = problems.map(
    (problem) =>
      `${problem.blocking ? "BLOCKED" : "warning"} ${path.relative(base, problem.file)}:${problem.line} ${problem.rule}\n    ${problem.text}`,
  );
  lines.push(`spec check: ${blocking.length} blocking, ${problems.length - blocking.length} warnings`);
  return lines.join("\n");
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { parseArgs } = await import("node:util");
  const { values } = parseArgs({ options: { specs: { type: "string" }, config: { type: "string" } } });
  if (values.specs === undefined) {
    process.stderr.write("usage: npm run lint-specs -- --specs <spec-directory> [--config <playwright-config>]\n");
    process.exit(1);
  }
  const problems = await lintSpecs(specRoots(values.specs, values.config));
  process.stdout.write(`${formatProblems(problems)}\n`);
  if (problems.some((problem) => problem.blocking)) process.exitCode = 1;
}

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatProblems, lintSpecs, specRoots } from "./lint-specs.js";
import { TestEvidenceSchema, type RunResult } from "./types.js";

const SLOW_PASS_MS = 10_000;

export async function run(
  outDir: string,
  specDir: string,
  baseUrl: string,
  options: { config?: string } = {},
): Promise<RunResult[]> {
  await mkdir(outDir, { recursive: true });
  const problems = await lintSpecs(specRoots(specDir, options.config));
  if (problems.length > 0) process.stderr.write(`${formatProblems(problems)}\n`);
  if (problems.some((problem) => problem.blocking)) {
    throw new Error(
      "The spec check blocked the run. Fix the BLOCKED lines above, then run the suite again. " +
        "The rules are in \"Test automation good practices\" in SKILL.md.",
    );
  }
  const runDir = await mkdtemp(path.join(path.resolve(outDir), "automation-"));
  const evidenceDir = path.join(runDir, "evidence");
  await mkdir(evidenceDir);
  const results = await runPlaywright(runDir, evidenceDir, specDir, baseUrl, options.config);
  if (!results.some((result) => result.status !== "skipped")) {
    throw new Error("No automated tests executed. Check the spec selection and runner output.");
  }
  const byCase = new Map<string, NonNullable<RunResult["evidence"]>>();
  for (const file of (await readdir(evidenceDir)).sort()) {
    if (!file.endsWith(".json")) continue;
    const evidence = TestEvidenceSchema.parse(JSON.parse(await readFile(path.join(evidenceDir, file), "utf8")));
    const entries = byCase.get(evidence.caseId) ?? [];
    entries.push(evidence);
    byCase.set(evidence.caseId, entries);
  }
  for (const result of results) {
    const evidence = byCase.get(result.caseId);
    if (evidence !== undefined && result.status !== "skipped") result.evidence = evidence;
  }
  for (const caseId of byCase.keys()) {
    if (!results.some((result) => result.caseId === caseId && result.status !== "skipped")) {
      throw new Error(`Coverage evidence could not be matched to an executed test for ${caseId}.`);
    }
  }
  return results;
}

async function runPlaywright(
  outDir: string, evidenceDir: string, specDir: string, baseUrl: string, config?: string,
): Promise<RunResult[]> {
  const reportFile = path.join(outDir, "playwright-report.json");

  // SPEC_DIR sets playwright's testDir. Passing specDir positionally makes playwright
  // treat it as a filename regex, which silently matches nothing.
  const code = await new Promise<number>((resolve, reject) => {
    const args = ["playwright", "test", "--reporter", "json", "--output", path.join(outDir, "test-results")];
    if (config !== undefined) args.push("--config", path.resolve(config), specDir);
    const proc = spawn("npx", args, {
      env: {
        ...process.env,
        SPEC_DIR: path.resolve(specDir),
        BASE_URL: baseUrl,
        QA_EVIDENCE_DIR: evidenceDir,
        PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile,
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    proc.on("error", reject);
    proc.on("close", (c) => resolve(c ?? 1));
  });

  let raw: PlaywrightJson;
  try {
    raw = JSON.parse(await readFile(reportFile, "utf8")) as PlaywrightJson;
  } catch {
    throw new Error(
      `playwright exited ${code} and wrote no readable report at ${reportFile}. ` +
        `Check that ${specDir} contains spec files.`,
    );
  }

  const results = flatten(raw);
  if (raw.errors?.length) {
    throw new Error(raw.errors.map((error) => error.message ?? "Playwright runner error").join("\n"));
  }
  if (results.length === 0) {
    throw new Error(
      `No tests ran. ${specDir} matched no spec files (playwright exited ${code}). ` +
        `A run that executes nothing is a failure, not a pass.`,
    );
  }
  return results;
}

interface PlaywrightJson {
  suites: Suite[];
  errors?: { message?: string }[];
}
interface Suite {
  suites?: Suite[];
  specs?: Spec[];
}
interface Spec {
  title: string;
  tests: {
    annotations?: { type: string; description?: string }[];
    results: {
      status: string;
      duration: number;
      error?: { message?: string };
      attachments?: { name: string; path?: string }[];
    }[];
  }[];
}

function flatten(json: PlaywrightJson): RunResult[] {
  const out: RunResult[] = [];

  const walk = (suite: Suite): void => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const result = test.results.at(-1);
        if (result === undefined) continue;
        const caseId =
          test.annotations?.find((a) => a.type === "caseId")?.description ?? caseIdFromTitle(spec.title);
        out.push({
          caseId,
          status: normalise(result.status),
          durationMs: result.duration,
          error: result.error?.message ?? null,
          attachments: test.results.flatMap((attempt) => attempt.attachments ?? [])
            .filter((a): a is { name: string; path: string } => a.path !== undefined)
            .map((a) => ({ name: a.name, path: a.path })),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };

  for (const suite of json.suites) walk(suite);
  return out;
}

function caseIdFromTitle(title: string): string {
  return /^([\w.-]+):\s/.exec(title)?.[1] ?? title;
}

function normalise(status: string): RunResult["status"] {
  if (status === "passed" || status === "failed" || status === "timedOut" || status === "skipped") {
    return status;
  }
  return "failed";
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { parseArgs } = await import("node:util");
  const { writeFile } = await import("node:fs/promises");
  const path = (await import("node:path")).default;
  const { values } = parseArgs({
    options: {
      specs: { type: "string" }, url: { type: "string" }, out: { type: "string" },
      config: { type: "string" },
    },
  });
  if (values.specs === undefined || values.url === undefined || values.out === undefined) {
    process.stderr.write("usage: npm run run-specs -- --specs <spec-directory-or-filter> --url <url> --out <file> " +
      "[--config <playwright-config>]\n");
    process.exit(1);
  }
  const results = await run(path.dirname(values.out), values.specs, values.url, values);
  await writeFile(values.out, JSON.stringify(results, null, 2), "utf8");
  const passed = results.filter((r) => r.status === "passed").length;
  for (const slow of results.filter((r) => r.status === "passed" && r.durationMs > SLOW_PASS_MS)) {
    process.stderr.write(`slow: ${slow.caseId} passed in ${(slow.durationMs / 1000).toFixed(1)} s. Find the slow step in its trace.\n`);
  }
  process.stderr.write(`${passed}/${results.length} passed -> ${values.out}\n`);
  if (results.some((r) => r.status === "failed" || r.status === "timedOut")) process.exitCode = 1;
}

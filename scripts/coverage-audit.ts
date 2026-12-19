import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { matches } from "./coverage.js";
import { canonical } from "./crawl.js";
import {
  ApiSurfaceSchema, TestEvidenceSchema, TestPlanSchema, UiMapSchema,
  type ApiSurface, type RunResult, type TestPlan, type UiMap,
} from "./types.js";

const counts = z.object({ covered: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
  .refine(({ covered, total }) => covered <= total, "Covered count exceeds total");
const unitReport = z.object({ command: z.string().min(1), report: z.string().min(1) });
const unitMetrics = z.object({ lines: counts, branches: counts });
const blocked = z.object({ blocked: z.string().min(1) });
const unitArea = z.union([
  unitReport.extend({ format: z.literal("istanbul") }),
  unitReport.extend(unitMetrics.shape),
  blocked,
]);

async function readUnitCoverage(dir: string, raw: unknown) {
  const input = z.object({ frontend: unitArea, backend: unitArea }).parse(raw);
  const resolve = async (entry: z.infer<typeof unitArea>) => {
    if ("blocked" in entry) return entry;
    const file = path.resolve(dir, entry.report);
    if ("format" in entry) {
      const { total } = z.object({ total: unitMetrics }).parse(JSON.parse(await readFile(file, "utf8")));
      return { ...entry, ...total };
    }
    if (!(await stat(file)).isFile()) throw new Error(`Unit coverage report is not a file: ${file}`);
    return entry;
  };
  const [frontend, backend] = await Promise.all([resolve(input.frontend), resolve(input.backend)]);
  return { frontend, backend };
}
const runResults = z.array(z.object({
  caseId: z.string().min(1),
  status: z.enum(["passed", "failed", "timedOut", "skipped"]),
  durationMs: z.number().nonnegative(),
  error: z.string().nullable(),
  attachments: z.array(z.object({ name: z.string(), path: z.string() })),
  evidence: z.array(TestEvidenceSchema).optional(),
}));

export function auditCoverage(
  ui: UiMap, api: ApiSurface, plan: TestPlan, results: RunResult[], blockers: Record<string, string> = {},
) {
  const controlKey = (page: string, selector: string) => JSON.stringify([canonical(new URL(page, ui.target).href), selector]);
  const controls = new Map<string, { page: string; selector: string; name: string; cases: Set<string> }>();
  for (const page of ui.pages) {
    for (const control of page.elements) {
      const key = controlKey(page.url, control.selector);
      controls.set(key, { page: page.url, selector: control.selector, name: control.name, cases: new Set() });
    }
  }
  const endpoints = new Map(api.endpoints.map((endpoint) => [
    `${endpoint.method.toUpperCase()} ${endpoint.path}`,
    { reachedBy: new Set<string>(), verifiedBy: new Set<string>(), failedChecks: new Set<string>(),
      integrationVerifiedBy: new Set<string>() },
  ]));
  const executed = results.filter((result) => result.status !== "skipped");
  const cases = new Map(plan.cases.map((test) => [test.id, test]));
  const unmatchedControls = new Set<string>();
  const unmatchedRequests = new Set<string>();
  for (const result of executed) {
    for (const evidence of result.evidence ?? []) {
      if (evidence.caseId !== result.caseId) throw new Error(`Evidence does not belong to ${result.caseId}.`);
      for (const control of evidence.controls) {
        const entry = controls.get(controlKey(control.page, control.selector));
        if (entry) entry.cases.add(result.caseId);
        else unmatchedControls.add(`${control.page} ${control.selector}`);
      }
      for (const request of evidence.requests) {
        if (request.kind !== "real") continue;
        const key = `${request.method.toUpperCase()} ${request.path.split("?", 1)[0]}`;
        const candidates = endpoints.has(key) ? [key] : api.endpoints
          .filter((route) => matches(route.method, route.path, key))
          .map((route) => `${route.method.toUpperCase()} ${route.path}`);
        const entry = candidates.length === 1 ? endpoints.get(candidates[0]!) : undefined;
        if (!entry) {
          unmatchedRequests.add(key);
          continue;
        }
        entry.reachedBy.add(result.caseId);
        if (request.assertion === "failed") entry.failedChecks.add(result.caseId);
        if (request.assertion === "passed") {
          entry.verifiedBy.add(result.caseId);
          if (cases.get(result.caseId)?.layer === "api") entry.integrationVerifiedBy.add(result.caseId);
        }
      }
    }
  }
  const uiRows = [...controls.values()].map(({ cases: hits, ...control }) => ({ ...control, cases: [...hits] }));
  const apiRows = [...endpoints].map(([route, hits]) => ({
    route, reachedBy: [...hits.reachedBy], verifiedBy: [...hits.verifiedBy], failedChecks: [...hits.failedChecks],
    integrationVerifiedBy: [...hits.integrationVerifiedBy],
  }));
  const instrumented = executed.filter((result) => (result.evidence?.length ?? 0) > 0);
  return {
    ui: {
      measured: instrumented.some((result) => cases.get(result.caseId)?.layer?.startsWith("ui") ||
        result.evidence?.some((entry) => entry.controls.length > 0)),
      total: uiRows.length,
      interacted: uiRows.filter((row) => row.cases.length > 0).length,
      controls: uiRows,
      unmatched: [...unmatchedControls],
      notes: ui.notes ?? [],
    },
    api: {
      measured: instrumented.some((result) => cases.get(result.caseId)?.layer === "api" ||
        result.evidence?.some((entry) => entry.requests.length > 0)),
      total: apiRows.length,
      reached: apiRows.filter((row) => row.reachedBy.length > 0).length,
      verified: apiRows.filter((row) => row.verifiedBy.length > 0).length,
      integrationVerified: apiRows.filter((row) => row.integrationVerifiedBy.length > 0).length,
      endpoints: apiRows,
      unmatched: [...unmatchedRequests],
      notes: api.notes,
    },
    automation: {
      passed: executed.filter((result) => result.status === "passed").length,
      failed: executed.filter((result) => result.status !== "passed").length,
      skipped: results.length - executed.length,
      casesWithoutExecution: plan.cases.filter((test) => !executed.some((result) => result.caseId === test.id))
        .map((test) => test.id),
      casesWithoutEvidence: [...new Set(executed.filter((result) => !instrumented.includes(result))
        .map((result) => result.caseId))],
      blockers,
    },
  };
}

export type CoverageAudit = ReturnType<typeof auditCoverage> & { unit: Awaited<ReturnType<typeof readUnitCoverage>> };

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { dir: { type: "string", default: "." } } });
  const load = async (file: string): Promise<unknown> => JSON.parse(await readFile(path.join(values.dir, file), "utf8"));
  const [ui, api, plan, results, unit, blockers] = await Promise.all([
    load("ui-map.json"), load("api-surface.json"), load("test-plan.json"), load("results.json"), load("unit-coverage.json"),
    load("automation-gaps.json").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return {};
      throw error;
    }),
  ]);
  const audit: CoverageAudit = {
    ...auditCoverage(UiMapSchema.parse(ui), ApiSurfaceSchema.parse(api), TestPlanSchema.parse(plan), runResults.parse(results),
      z.record(z.string(), z.string().min(1)).parse(blockers)),
    unit: await readUnitCoverage(values.dir, unit),
  };
  const file = path.join(values.dir, "coverage-audit.json");
  await writeFile(file, JSON.stringify(audit, null, 2) + "\n", "utf8");
  process.stdout.write(`${file}\n`);
}

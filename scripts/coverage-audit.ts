import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { matches } from "./coverage.js";
import { canonical } from "./crawl.js";
import { auditFeatures, type TestOutcome } from "./feature-coverage.js";
import {
  ApiSurfaceSchema, FeatureInventorySchema, TestEvidenceSchema, TestPlanSchema, TriageSchema, UiMapSchema,
  type ApiSurface, type FeatureInventory, type RunResult, type TestPlan, type Triage, type UiMap,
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
const unitResults = z.array(z.object({
  caseId: z.string().regex(/^[\w.-]+$/),
  status: z.enum(["passed", "failed", "skipped"]),
  report: z.string().min(1),
}));

async function readUnitResults(dir: string, raw: unknown) {
  const logs = new Map<string, Promise<string>>();
  const reports = unitResults.parse(raw);
  for (const row of reports) {
    const relative = path.relative(dir, path.resolve(dir, row.report));
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`)) {
      throw new Error(`Unit runner report for ${row.caseId} must be inside the QA output directory.`);
    }
    const file = path.resolve(dir, relative);
    if (!logs.has(file)) logs.set(file, readFile(file, "utf8"));
    if (!(await logs.get(file))?.includes(`${row.caseId}:`)) {
      throw new Error(`Unit runner report is missing test ${row.caseId}.`);
    }
  }
  return reports;
}

async function validateWalkthroughEvidence(dir: string, plan: TestPlan) {
  const files = new Map<string, Promise<boolean>>();
  const cases = await Promise.all(plan.cases.map(async (test) => {
    if (!test.walkthrough) return test;
    const available = await Promise.all(test.walkthrough.evidence.map((file) => {
      const relative = path.relative(dir, path.resolve(dir, file));
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`)) return false;
      const artifact = path.resolve(dir, relative);
      if (!files.has(artifact)) files.set(artifact, stat(artifact).then((s) => s.isFile() && s.size > 0, () => false));
      return files.get(artifact);
    }));
    return available.every(Boolean) ? test : { ...test, walkthrough: undefined };
  }));
  return { ...plan, cases };
}

interface FeatureEvidence {
  inventory: FeatureInventory;
  unitResults: z.infer<typeof unitResults>;
  triage: Triage;
}

export function auditCoverage(
  ui: UiMap, api: ApiSurface, plan: TestPlan, results: RunResult[], blockers: Record<string, string> = {},
  featureEvidence?: FeatureEvidence,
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
  if (featureEvidence && cases.size !== plan.cases.length) throw new Error("Duplicate test case ID in the plan.");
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
  const features = featureEvidence && (() => {
    const confirmed = new Set(featureEvidence.triage.verdicts.filter((v) => v.verdict === "product_bug" && v.evidence.some((item) => item.trim()))
      .map(({ caseId }) => caseId));
    const outcomes = new Map<string, TestOutcome>();
    const coveredRoutes = new Set<string>();
    const appOrigin = new URL(ui.target).origin;
    for (const row of featureEvidence.unitResults) {
      if (cases.get(row.caseId)?.layer !== "unit") throw new Error(`Unknown unit test case: ${row.caseId}`);
      if (row.status === "passed") outcomes.set(row.caseId, "passed");
      if (row.status === "failed" && confirmed.has(row.caseId)) outcomes.set(row.caseId, "product_bug");
    }
    for (const result of executed) {
      const test = cases.get(result.caseId);
      const status = result.status;
      if (!test || (status !== "passed" && !(status === "failed" && confirmed.has(test.id)))) continue;
      if (test.layer === "api") {
        const route = apiRows.find(({ route }) => route === test.endpoint);
        const matchingCases = status === "passed" ? route?.integrationVerifiedBy : route?.failedChecks;
        if (!route || !matchingCases?.includes(test.id)) continue;
        coveredRoutes.add(route.route);
      } else {
        if (test.layer === "unit" || !result.evidence?.some(({ uiAssertion }) =>
          uiAssertion?.status === status && URL.canParse(uiAssertion.page, ui.target) &&
          new URL(uiAssertion.page, ui.target).origin === appOrigin)) continue;
      }
      outcomes.set(test.id, status === "passed" ? "passed" : "product_bug");
    }
    const coverage = auditFeatures(featureEvidence.inventory, plan, outcomes);
    const untestedRoutes = apiRows.filter(({ route }) => !coveredRoutes.has(route)).map(({ route }) => route);
    const unplannedResults = results.filter(({ caseId }) => !cases.has(caseId)).map(({ caseId }) => caseId);
    return {
      ...coverage, untestedRoutes, unplannedResults,
      complete: coverage.complete && untestedRoutes.length === 0 && unplannedResults.length === 0,
    };
  })();
  const instrumented = executed.filter((result) => (result.evidence?.length ?? 0) > 0);
  return {
    features,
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
      casesWithoutExecution: plan.cases.filter((test) => test.layer !== "unit" && !executed.some((result) => result.caseId === test.id))
        .map((test) => test.id),
      casesWithoutEvidence: [...new Set(executed.filter((result) => !instrumented.includes(result))
        .map((result) => result.caseId))],
      blockers,
    },
  };
}

export type CoverageAudit = ReturnType<typeof auditCoverage> & { unit: Awaited<ReturnType<typeof readUnitCoverage>> };

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { dir: { type: "string", default: "." }, check: { type: "boolean" } } });
  const load = async (file: string): Promise<unknown> => JSON.parse(await readFile(path.join(values.dir, file), "utf8"));
  const optional = (file: string) => load(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const [ui, api, plan, results, unit, blockers, inventory] = await Promise.all([
    load("ui-map.json"), load("api-surface.json"), load("test-plan.json"), load("results.json"), load("unit-coverage.json"),
    optional("automation-gaps.json"), optional("feature-inventory.json"),
  ]);
  const featureEvidence = inventory === undefined ? undefined : {
    inventory: FeatureInventorySchema.parse(inventory),
    unitResults: await readUnitResults(values.dir, (await optional("unit-test-results.json")) ?? []),
    triage: TriageSchema.parse(await load("triage.json")),
  };
  const parsedPlan = TestPlanSchema.parse(plan);
  const checkedPlan = featureEvidence ? await validateWalkthroughEvidence(values.dir, parsedPlan) : parsedPlan;
  const coverage = auditCoverage(UiMapSchema.parse(ui), ApiSurfaceSchema.parse(api), checkedPlan, runResults.parse(results),
    z.record(z.string(), z.string().min(1)).parse(blockers ?? {}), featureEvidence);
  const audit: CoverageAudit = { ...coverage, unit: await readUnitCoverage(values.dir, unit) };
  if (audit.features && parsedPlan.cases.some(({ layer }) => layer === "unit") &&
    !Object.values(audit.unit).some((area) => !("blocked" in area) && area.lines.total > 0)) {
    audit.features.complete = false;
    audit.features.unresolved = [...audit.features.unresolved, "Unit cases are planned, but no source code coverage was measured."];
  }
  const file = path.join(values.dir, "coverage-audit.json");
  await writeFile(file, JSON.stringify(audit, null, 2) + "\n", "utf8");
  process.stdout.write(`${file}\n`);
  if (values.check && !audit.features?.complete) {
    const summary = audit.features ? `${audit.features.tested}/${audit.features.total} features with full automated evidence, ` +
      `${audit.features.uiTested}/${audit.features.uiTotal} user-facing features with full browser evidence, ` +
      `${audit.features.walkthroughComplete}/${audit.features.walkthroughTotal} features with complete walkthroughs.` : "feature inventory missing.";
    process.stderr.write(`QA coverage incomplete: ${summary} See ${file} for gaps.\n`);
    process.exitCode = 1;
  }
}

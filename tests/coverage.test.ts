import { describe, expect, it } from "vitest";
import { matches } from "../scripts/coverage.js";
import { canonical } from "../scripts/crawl.js";
import { findCoverageGaps } from "../scripts/coverage-gate.js";
import { auditCoverage } from "../scripts/coverage-audit.js";
import type { ApiSurface, CoverageMap, FeatureInventory, RunResult, TestPlan, Triage } from "../scripts/types.js";

describe("matches", () => {
  it("matches an exact path", () => {
    expect(matches("GET", "/rest/products", "GET /rest/products")).toBe(true);
  });

  it("ignores a trailing slash", () => {
    expect(matches("GET", "/rest/products", "GET /rest/products/")).toBe(true);
  });

  it("does not match a different method", () => {
    expect(matches("GET", "/rest/products", "POST /rest/products")).toBe(false);
  });

  it("matches an express style parameter", () => {
    expect(matches("GET", "/api/users/:id", "GET /api/users/42")).toBe(true);
  });

  it("matches a brace style parameter", () => {
    expect(matches("GET", "/api/users/{id}", "GET /api/users/42")).toBe(true);
  });

  it("does not let a parameter swallow a path segment", () => {
    expect(matches("GET", "/api/users/:id", "GET /api/users/42/orders")).toBe(false);
  });

  it("does not treat a dot as a wildcard", () => {
    expect(matches("GET", "/a.c", "GET /abc")).toBe(false);
  });
});

const coverage = (endpoint: string, callerPages: string[]): CoverageMap => ({
  links: [{ endpoint, callerFiles: [], callerPages, source: "observed" }],
  endpointsWithNoUiCaller: [],
  callsWithNoKnownEndpoint: [],
});

const planWith = (layers: TestPlan["cases"][number]["layer"][], endpoint: string): TestPlan => ({
  summary: "",
  riskAreas: [],
  cases: layers.map((layer, i) => ({
    id: `c${i}`,
    title: `case ${i}`,
    layer,
    endpoint,
    risk: "high" as const,
    why: "",
    steps: [],
    expected: "",
  })),
});

describe("findCoverageGaps", () => {
  const endpoint = "POST /rest/basket";
  const pages = ["http://app/basket"];

  it("reports nothing when both layers cover the endpoint", () => {
    expect(findCoverageGaps(coverage(endpoint, pages), planWith(["api", "ui"], endpoint))).toEqual([]);
  });

  it("accepts a mocked ui case as ui coverage", () => {
    expect(
      findCoverageGaps(coverage(endpoint, pages), planWith(["api", "ui_mocked"], endpoint)),
    ).toEqual([]);
  });

  it("reports the missing ui layer when only the api was tested", () => {
    const gaps = findCoverageGaps(coverage(endpoint, pages), planWith(["api"], endpoint));
    expect(gaps).toEqual([{ endpoint, callerPages: pages, missingLayer: "ui" }]);
  });

  it("reports the missing api layer when only the browser was driven", () => {
    const gaps = findCoverageGaps(coverage(endpoint, pages), planWith(["ui"], endpoint));
    expect(gaps).toEqual([{ endpoint, callerPages: pages, missingLayer: "api" }]);
  });

  it("ignores an endpoint with no UI caller, since one layer is enough there", () => {
    expect(findCoverageGaps(coverage(endpoint, []), planWith(["api"], endpoint))).toEqual([]);
  });
});

describe("canonical", () => {
  it("treats a bare origin and a trailing slash as the same page", () => {
    expect(canonical("http://app:80/")).toBe(canonical("http://app:80"));
  });

  it("strips a trailing slash from a path", () => {
    expect(canonical("http://app/about/")).toBe(canonical("http://app/about"));
  });

  it("strips the fragment", () => {
    expect(canonical("http://app/about#team")).toBe(canonical("http://app/about"));
  });

  it("keeps different paths apart", () => {
    expect(canonical("http://app/about")).not.toBe(canonical("http://app/contact"));
  });
});

describe("canonical with hash routing", () => {
  it("keeps a hash route, since it is a real page", () => {
    expect(canonical("http://app/#/login")).not.toBe(canonical("http://app/"));
  });

  it("keeps two hash routes apart", () => {
    expect(canonical("http://app/#/login")).not.toBe(canonical("http://app/#/search"));
  });

  it("still strips a plain anchor fragment", () => {
    expect(canonical("http://app/about#team")).toBe(canonical("http://app/about"));
  });

  it("ignores a trailing slash inside a hash route", () => {
    expect(canonical("http://app/#/login/")).toBe(canonical("http://app/#/login"));
  });
});

describe("feature coverage", () => {
  const ui = { target: "http://app", crawledAt: "", pages: [] };
  const api: ApiSurface = {
    endpoints: [{
      method: "PUT", path: "/api/profile", handlerFile: "profile.ts", purpose: "Save a profile",
      requiredFields: [], statusCodes: [200], validationRules: [], authRequired: true,
    }],
    notes: [],
  };
  const inventory: FeatureInventory = {
    features: [{
      id: "profile", title: "Edit profile", userFacing: true, source: ["profile.ts"],
      scenarios: [
        { id: "save", title: "Save changes", layers: ["ui", "api"] },
        { id: "validate", title: "Reject blank names", layers: ["unit"] },
      ],
    }],
    unresolved: [],
  };
  const plan: TestPlan = {
    ...planWith(["ui", "api", "unit"], "PUT /api/profile"),
    cases: planWith(["ui", "api", "unit"], "PUT /api/profile").cases.map((test) => ({
      ...test, featureId: "profile", scenarioId: test.layer === "unit" ? "validate" : "save", result: "pass",
      steps: ["Submit the profile form."], expected: "The submitted behavior matches the rule.",
      walkthrough: { observed: "The profile shows the saved name.", evidence: ["walkthrough/profile.json"] },
    })),
  };
  const unit = { caseId: "c2", status: "passed" as const, report: "unit.json" };
  const uiResult = (status: RunResult["status"], assertion?: "passed" | "failed"): RunResult => ({
    caseId: "c0", status, durationMs: 20, error: null, attachments: [],
    evidence: [{
      caseId: "c0", controls: [{ page: "/settings", selector: "button" }], requests: [],
      uiAssertion: assertion ? { page: "/settings", status: assertion } : undefined,
    }],
  });
  const apiResult: RunResult = {
    caseId: "c1", status: "passed", durationMs: 20, error: null, attachments: [],
    evidence: [{
      caseId: "c1", controls: [], requests: [{ method: "PUT", path: "/api/profile", kind: "real", assertion: "passed" }],
    }],
  };
  const check = (result: RunResult, triage: Triage = { verdicts: [] }) => auditCoverage(
    ui, api, plan, [result, apiResult], {}, { inventory, triage, unitResults: [unit] },
  ).features;

  it("credits the feature only when each required layer supplies evidence", () => {
    expect(check(uiResult("passed", "passed"))).toMatchObject({
      total: 1, planned: 1, tested: 1, uiTotal: 1, uiTested: 1, complete: true,
    });
    expect(check(uiResult("passed"))).toMatchObject({ planned: 1, tested: 0, uiTested: 0, complete: false });
  });

  it("keeps a copied walkthrough verdict separate from automated proof", () => {
    const noWalkthrough = { ...plan, cases: plan.cases.map((test) => ({ ...test, walkthrough: undefined })) };
    const result = auditCoverage(ui, api, noWalkthrough, [uiResult("passed", "passed"), apiResult], {}, {
      inventory, triage: { verdicts: [] }, unitResults: [unit],
    }).features;
    expect(result).toMatchObject({ tested: 1, uiTested: 1, walkthroughComplete: 0, complete: false });
  });

  it("keeps independently inventoried behaviors and unresolved scope visible", () => {
    const feature = inventory.features[0]!;
    const expanded = {
      features: [...inventory.features, {
        ...feature, id: "logout", title: "Sign out", scenarios: [{ id: "clear", title: "Clear session", layers: ["ui" as const] }],
      }],
      unresolved: ["Mobile navigation could not be inspected"],
    };
    const result = auditCoverage(ui, api, plan, [uiResult("passed", "passed"), apiResult], {}, {
      inventory: expanded, triage: { verdicts: [] }, unitResults: [],
    }).features;
    expect(result).toMatchObject({ total: 2, planned: 1, tested: 0, uiTested: 1, complete: false });
    expect(result?.rows[1]?.scenarios[0]?.caseIds).toEqual([]);
  });

  it("credits a failed browser assertion only with a confirmed product defect", () => {
    expect(check(uiResult("failed", "failed"))?.complete).toBe(false);
    const triage: Triage = { verdicts: [{
      caseId: "c0", verdict: "product_bug", confidence: "high", evidence: ["screenshot.png"],
      reasoning: "The saved value is missing after a reload.", suggestedFix: null,
    }] };
    expect(check(uiResult("failed", "failed"), triage)?.complete).toBe(true);
    expect(check(uiResult("timedOut", "failed"), triage)?.complete).toBe(false);
  });

  it("does not use API, mocked UI, or an unplanned result as the real browser case", () => {
    const mockedPlan = { ...plan, cases: plan.cases.map((test) =>
      test.id === "c0" ? { ...test, layer: "ui_mocked" as const } : test) };
    const result = auditCoverage(ui, api, mockedPlan, [uiResult("passed", "passed"), apiResult, {
      ...apiResult, caseId: "unplanned", evidence: [],
    }], {}, { inventory, triage: { verdicts: [] }, unitResults: [unit] }).features;
    expect(result).toMatchObject({ planned: 0, uiTested: 0, complete: false, unplannedResults: ["unplanned"] });
  });
});

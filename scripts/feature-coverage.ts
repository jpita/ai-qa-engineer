import type { FeatureInventory, TestPlan } from "./types.js";

export type TestOutcome = "passed" | "product_bug";

export function auditFeatures(inventory: FeatureInventory, plan: TestPlan, outcomes: ReadonlyMap<string, TestOutcome>) {
  const caseKey = (featureId: string | undefined, scenarioId: string | undefined, layer: string) =>
    JSON.stringify([featureId, scenarioId, layer]);
  const cases = new Map<string, TestPlan["cases"]>();
  const incompleteCases = new Set<string>();
  for (const test of plan.cases) {
    if (!test.title.trim() || !test.steps.some((step) => step.trim()) || !test.expected.trim()) {
      incompleteCases.add(test.id);
      continue;
    }
    const key = caseKey(test.featureId, test.scenarioId, test.layer);
    const group = cases.get(key) ?? [];
    group.push(test);
    cases.set(key, group);
  }

  const linked = new Set<string>();
  const featureIds = new Set<string>();
  const rows = inventory.features.map((feature) => {
    if (featureIds.has(feature.id)) throw new Error(`Duplicate feature ID: ${feature.id}`);
    featureIds.add(feature.id);
    const scenarioIds = new Set<string>();
    const scenarios = feature.scenarios.flatMap((scenario) => {
      if (scenarioIds.has(scenario.id)) throw new Error(`Duplicate scenario ID: ${feature.id}/${scenario.id}`);
      scenarioIds.add(scenario.id);
      return [...new Set(scenario.layers)].map((layer) => {
        const group = cases.get(caseKey(feature.id, scenario.id, layer)) ?? [];
        const caseIds = group.map((test) => test.id);
        caseIds.forEach((id) => linked.add(id));
        const manual = layer === "unit" ? null : group.filter((test) => test.walkthrough && /^(pass|fail)$/i.test(test.result?.trim() ?? ""))
          .map((test) => test.id);
        const passed = caseIds.filter((id) => outcomes.get(id) === "passed");
        const defects = caseIds.filter((id) => outcomes.get(id) === "product_bug");
        return { id: scenario.id, title: scenario.title, layer, caseIds, manual, passed, defects };
      });
    });
    const ui = scenarios.filter(({ layer }) => layer === "ui" || layer === "ui_mocked");
    const hasRealUi = scenarios.some(({ layer }) => layer === "ui");
    const uiPlanned = feature.userFacing && hasRealUi && ui.every(({ caseIds }) => caseIds.length > 0);
    const planned = (!feature.userFacing || hasRealUi) && scenarios.every(({ caseIds }) => caseIds.length > 0);
    const tested = planned && scenarios.every(({ caseIds, passed, defects }) => passed.length + defects.length === caseIds.length);
    const walkthroughComplete = planned && scenarios.every(({ caseIds, manual }) => manual === null || manual.length === caseIds.length);
    return {
      id: feature.id, title: feature.title, source: feature.source, userFacing: feature.userFacing,
      planned, tested, walkthroughComplete, uiPlanned,
      uiTested: uiPlanned && ui.every(({ caseIds, passed, defects }) => passed.length + defects.length === caseIds.length),
      scenarios,
    };
  });
  const uiFeatures = rows.filter(({ userFacing }) => userFacing);
  const walkthroughFeatures = rows.filter(({ scenarios }) => scenarios.some(({ layer }) => layer !== "unit"));
  const unlinkedCases = plan.cases.filter(({ id }) => !linked.has(id) && !incompleteCases.has(id)).map(({ id }) => id);
  return {
    total: rows.length,
    planned: rows.filter(({ planned }) => planned).length,
    tested: rows.filter(({ tested }) => tested).length,
    walkthroughComplete: walkthroughFeatures.filter(({ walkthroughComplete }) => walkthroughComplete).length,
    walkthroughTotal: walkthroughFeatures.length,
    uiTotal: uiFeatures.length,
    uiPlanned: uiFeatures.filter(({ uiPlanned }) => uiPlanned).length,
    uiTested: uiFeatures.filter(({ uiTested }) => uiTested).length,
    complete: unlinkedCases.length === 0 && incompleteCases.size === 0 &&
      inventory.unresolved.length === 0 && rows.every(({ tested, walkthroughComplete }) => tested && walkthroughComplete),
    incompleteCases: [...incompleteCases],
    unlinkedCases,
    unresolved: inventory.unresolved,
    rows,
  };
}

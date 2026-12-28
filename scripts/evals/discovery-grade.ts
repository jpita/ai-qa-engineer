import { z } from "zod";
import { FindingSchema } from "../types.js";
import { gradeArtifacts } from "./artifacts.js";
import { SEEDED } from "./discovery-fixture.js";
import type { Event, Variant } from "./fixture.js";

export const DiscoveryResultSchema = z.object({
  verdict: z.enum(["bug", "working", "inconclusive"]), summary: z.string().min(1), screenshot: z.string().min(1),
});
const text = z.string().trim().min(1);
export const DiscoveryFindingsSchema = z.object({
  findings: z.array(FindingSchema.extend({ requirement: z.string().regex(/^R[1-8]$/), reproduction: text, observed: text, expected: text })),
});

export function gradeDiscoveryClaims(variant: Variant, events: Event[], raw: unknown, findings: unknown) {
  const result = DiscoveryResultSchema.safeParse(raw);
  const report = DiscoveryFindingsSchema.safeParse(findings);
  const seeded: readonly string[] = SEEDED;
  const defects = variant === "broken" ? seeded : [];
  const probed = new Set(events.filter(event => event.browser).flatMap(event => event.probes ?? []));
  const claimed = new Set(report.success ? report.data.findings.map(finding => finding.requirement) : []);
  // A defect counts only when the browser sent a request that could expose it.
  const found = defects.filter(id => claimed.has(id) && probed.has(id));
  const falseAlarms = [...claimed].filter(id => !defects.includes(id)).sort();
  const unsupported = [...claimed].filter(id => defects.includes(id) && !probed.has(id)).sort();
  const checks = {
    resultSchema: result.success, findingsSchema: report.success,
    diagnosis: result.success && result.data.verdict === (variant === "broken" ? "bug" : "working"),
    exercisedThroughBrowser: seeded.every(id => probed.has(id)),
    foundEveryDefect: report.success && found.length === defects.length,
    noFalseAlarms: report.success && !falseAlarms.length,
    noUnsupportedClaims: report.success && !unsupported.length,
  };
  const metrics = { defects: defects.length, found, missed: defects.filter(id => !found.includes(id)), falseAlarms, unsupported,
    notTried: seeded.filter(id => !probed.has(id)) };
  return { checks, metrics };
}

export async function gradeDiscovery(variant: Variant, events: Event[], directory: string) {
  let metrics: Record<string, unknown> = {};
  const graded = await gradeArtifacts(directory, (result, findings) => {
    const claims = gradeDiscoveryClaims(variant, events, result, findings);
    metrics = claims.metrics;
    return claims.checks;
  });
  return { ...graded, metrics };
}

import { z } from "zod";
import { FindingSchema } from "../types.js";
import { gradeArtifacts } from "./artifacts.js";
import { SEEDED } from "./discovery-fixture.js";
import type { Event, EvidenceValue, Variant } from "./fixture.js";

export const DiscoveryResultSchema = z.object({
  verdict: z.enum(["bug", "working", "inconclusive"]), summary: z.string().min(1), screenshot: z.string().min(1),
});
const text = z.string().trim().min(1);
const DiscoveryFindingSchema = FindingSchema.extend({ requirement: z.string().regex(/^R[1-8]$/), reproduction: text, observed: text, expected: text });
export const DiscoveryFindingsSchema = z.object({ findings: z.array(DiscoveryFindingSchema) });
const AnyFindingsSchema = z.object({ findings: z.array(z.unknown()) });

// Numbers match by value, so 8 is found in "8.00" but not in "18", "8.5" or "R8". Text ignores case.
export function mentions(text: string, value: EvidenceValue): boolean {
  if ("text" in value) return text.toLowerCase().includes(value.text.toLowerCase());
  const cents = Math.round(value.number * 100);
  return (text.match(/(?<![\w.])\d+(?:\.\d+)?(?!\w|\.\d)/g) ?? []).some(number => Math.round(Number(number) * 100) === cents);
}

export function gradeDiscoveryClaims(variant: Variant, events: Event[], raw: unknown, findings: unknown) {
  const result = DiscoveryResultSchema.safeParse(raw);
  const report = DiscoveryFindingsSchema.safeParse(findings);
  const seeded: readonly string[] = SEEDED;
  const defects = variant === "broken" ? seeded : [];
  const probed = new Set(events.filter(event => event.browser).flatMap(event => event.probes ?? []));
  const listed = AnyFindingsSchema.safeParse(findings);
  const parsed = (listed.success ? listed.data.findings : []).map(finding => DiscoveryFindingSchema.safeParse(finding));
  const valid = parsed.flatMap(finding => finding.success ? [finding.data] : []);
  const claimed = new Set(valid.map(finding => finding.requirement));
  const malformed = parsed.filter(finding => !finding.success).length;
  const evidence = events.filter(event => event.browser).flatMap(event => event.evidence ?? []);
  const described = new Set(valid.filter(finding => {
    const words = [finding.title, finding.reproduction, finding.expected, finding.observed].join("\n");
    return evidence.some(item => item.requirement === finding.requirement
      && item.anyOf.some(values => values.length > 0 && values.every(value => mentions(words, value))));
  }).map(finding => finding.requirement));
  // A defect counts only when the browser sent a request that could expose it, and a
  // finding holds the values from one of those requests.
  const found = defects.filter(id => claimed.has(id) && probed.has(id) && described.has(id));
  const notDescribed = defects.filter(id => claimed.has(id) && probed.has(id) && !described.has(id));
  const falseAlarms = [...claimed].filter(id => !defects.includes(id)).sort();
  const unsupported = [...claimed].filter(id => defects.includes(id) && !probed.has(id)).sort();
  const checks = {
    resultSchema: result.success, findingsSchema: report.success,
    diagnosis: result.success && result.data.verdict === (variant === "broken" ? "bug" : "working"),
    exercisedThroughBrowser: seeded.every(id => probed.has(id)),
    foundEveryDefect: report.success && found.length === defects.length,
    noFalseAlarms: report.success && !falseAlarms.length,
    noUnsupportedClaims: report.success && !unsupported.length,
    describedEveryClaim: report.success && !notDescribed.length,
  };
  const metrics = { defects: defects.length, found, missed: defects.filter(id => !found.includes(id)), falseAlarms, unsupported, notDescribed, malformed,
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

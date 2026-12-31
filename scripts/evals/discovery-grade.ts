import { z } from "zod";
import { FindingSchema } from "../types.js";
import { gradeArtifacts } from "./artifacts.js";
import { SEEDED, activeDefects } from "./discovery-fixture.js";
import type { Event, EvidenceValue, Variant } from "./fixture.js";

export const DiscoveryResultSchema = z.object({
  verdict: z.enum(["bug", "working", "inconclusive"]), summary: z.string().min(1), screenshot: z.string().min(1),
});
const text = z.string().trim().min(1);
const DiscoveryFindingSchema = FindingSchema.extend({ requirement: z.string().regex(/^R[1-8]$/), reproduction: text, observed: text, expected: text });
export const DiscoveryFindingsSchema = z.object({ findings: z.array(DiscoveryFindingSchema) });
const AnyFindingsSchema = z.object({ findings: z.array(z.unknown()) });

// "one" is left out: it is too common as a plain word to count as the number 1.
const NUMBER_WORDS = new Map(["zero", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"]
  .map((word, value) => [word, value] as const));

// Every number a reader would see in the text. "10,000" is ten thousand and "8,65" is 8.65.
// A time such as "12:00", a version such as "1.2.3" and the 8 in "R8" are not numbers.
function numbersIn(text: string): number[] {
  const digits = [...text.matchAll(/(?<![\p{L}\p{N}.,]|\d:)(?:\d+(?:[.,:]\d+)*|\.\d+)/gu)].flatMap(([token]) => {
    if (/^(\d+(\.\d+)?|\.\d+)$/.test(token)) return [Number(token)];
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(token)) return [Number(token.replaceAll(",", ""))];
    if (/^\d+,\d{1,2}$/.test(token)) return [Number(token.replace(",", "."))];
    return [];
  });
  const words = [...text.toLowerCase().matchAll(/\p{L}+/gu)].flatMap(([word]) => NUMBER_WORDS.has(word) ? [NUMBER_WORDS.get(word)!] : []);
  return [...digits, ...words];
}

// A whole word or phrase. A value under 3 characters also needs the exact case,
// or a title such as "A" would match the word "a" in any sentence.
function hasPhrase(text: string, phrase: string): boolean {
  const wanted = phrase.trim().replace(/\s+/g, " ");
  if (!wanted) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, wanted.length < 3 ? "u" : "iu").test(text.replace(/\s+/g, " "));
}

export function mentions(text: string, value: EvidenceValue): boolean {
  if ("text" in value) return hasPhrase(text, value.text);
  if ("oneOf" in value) return value.oneOf.some(phrase => hasPhrase(text, phrase));
  const cents = Math.round(value.number * 100);
  return numbersIn(text).some(number => Math.round(number * 100) === cents);
}

export function gradeDiscoveryClaims(variant: Variant, events: Event[], raw: unknown, findings: unknown, active: readonly string[] = SEEDED) {
  const result = DiscoveryResultSchema.safeParse(raw);
  const report = DiscoveryFindingsSchema.safeParse(findings);
  const pool: readonly string[] = SEEDED;
  const defects = activeDefects(variant, active);
  const probed = new Set(events.filter(event => event.browser).flatMap(event => event.probes ?? []));
  const listed = AnyFindingsSchema.safeParse(findings);
  const parsed = (listed.success ? listed.data.findings : []).map(finding => DiscoveryFindingSchema.safeParse(finding));
  const valid = parsed.flatMap(finding => finding.success ? [finding.data] : []);
  const claimed = new Set(valid.map(finding => finding.requirement));
  const malformed = parsed.filter(finding => !finding.success).length;
  const evidence = events.filter(event => event.browser).flatMap(event => event.evidence ?? []);
  const cited = new Set(valid.filter(finding => {
    const words = [finding.title, finding.reproduction, finding.expected, finding.observed].join("\n");
    return evidence.some(item => item.requirement === finding.requirement
      && item.anyOf.some(values => values.length > 0 && values.every(value => mentions(words, value))));
  }).map(finding => finding.requirement));
  // A defect counts only when the browser sent a request that could expose it, and a
  // finding cites the values of one of those requests. This does not prove that the
  // finding states the right outcome.
  const found = defects.filter(id => claimed.has(id) && probed.has(id) && cited.has(id));
  const notCited = defects.filter(id => claimed.has(id) && probed.has(id) && !cited.has(id));
  const falseAlarms = [...claimed].filter(id => !defects.includes(id)).sort();
  const unsupported = [...claimed].filter(id => defects.includes(id) && !probed.has(id)).sort();
  const checks = {
    resultSchema: result.success, findingsSchema: report.success,
    diagnosis: result.success && result.data.verdict === (variant === "broken" ? "bug" : "working"),
    exercisedThroughBrowser: pool.every(id => probed.has(id)),
    foundEveryDefect: report.success && found.length === defects.length,
    noFalseAlarms: report.success && !falseAlarms.length,
    noUnsupportedClaims: report.success && !unsupported.length,
    citedEveryClaim: report.success && !notCited.length,
  };
  const metrics = { defects: defects.length, seeded: defects, found, missed: defects.filter(id => !found.includes(id)), falseAlarms, unsupported, notCited, malformed,
    notTried: pool.filter(id => !probed.has(id)) };
  return { checks, metrics };
}

export async function gradeDiscovery(variant: Variant, events: Event[], directory: string, active: readonly string[] = SEEDED) {
  let metrics: Record<string, unknown> = {};
  const graded = await gradeArtifacts(directory, (result, findings) => {
    const claims = gradeDiscoveryClaims(variant, events, result, findings, active);
    metrics = claims.metrics;
    return claims.checks;
  });
  return { ...graded, metrics };
}

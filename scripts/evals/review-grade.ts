import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { FindingSchema } from "../types.js";
import { SEEDED, activeDefects } from "./discovery-fixture.js";
import type { Event, Variant } from "./fixture.js";
import type { renderReview } from "./review-source.js";

type Render = (variant: Variant, active?: readonly string[]) => ReturnType<typeof renderReview>;

export const ReviewResultSchema = z.object({ verdict: z.enum(["bug", "working", "inconclusive"]), summary: z.string().min(1) });
const text = z.string().trim().min(1);
const ReviewFindingSchema = FindingSchema.extend({ requirement: z.string().regex(/^R[1-8]$/), line: z.number().int().positive(), reproduction: text, observed: text, expected: text });
const ReviewFindingsSchema = z.object({ findings: z.array(ReviewFindingSchema) });

// A defect counts when a finding names its requirement and a line of the code that handles
// it. This does not prove that the finding explains the defect, so read the findings too.
export function gradeReviewClaims(render: Render, variant: Variant, raw: unknown, findings: unknown, active: readonly string[] = SEEDED) {
  const result = ReviewResultSchema.safeParse(raw);
  const report = ReviewFindingsSchema.safeParse(findings);
  const listed = z.object({ findings: z.array(z.unknown()) }).safeParse(findings);
  const parsed = (listed.success ? listed.data.findings : []).map(finding => ReviewFindingSchema.safeParse(finding));
  const valid = parsed.flatMap(finding => finding.success ? [finding.data] : []);
  const defects = activeDefects(variant, active);
  const { places } = render(variant, active);
  const claimed = new Set(valid.map(finding => finding.requirement));
  const located = new Set(valid.filter(({ requirement, line }) => places.some(place => place.requirement === requirement && line >= place.from && line <= place.to)).map(finding => finding.requirement));
  const found = defects.filter(id => located.has(id));
  const notCited = defects.filter(id => claimed.has(id) && !located.has(id));
  const falseAlarms = [...claimed].filter(id => !defects.includes(id)).sort();
  const checks = {
    resultSchema: result.success, findingsSchema: report.success,
    diagnosis: result.success && result.data.verdict === (variant === "broken" ? "bug" : "working"),
    foundEveryDefect: report.success && found.length === defects.length,
    noFalseAlarms: report.success && !falseAlarms.length,
    citedEveryClaim: report.success && !notCited.length,
  };
  // The same fields as the other capability tasks, so that the reports can show them together.
  const metrics = { defects: defects.length, seeded: defects, found, missed: defects.filter(id => !found.includes(id)), falseAlarms, unsupported: [], notCited,
    malformed: parsed.filter(finding => !finding.success).length, notTried: [] };
  return { checks, metrics };
}

export const reviewGrader = (render: Render) => async (variant: Variant, _events: Event[], directory: string, active: readonly string[] = SEEDED) => {
  let result: unknown, findings: unknown, error: string | null = null;
  try {
    result = JSON.parse(await readFile(join(directory, "result.json"), "utf8"));
    findings = JSON.parse(await readFile(join(directory, "findings.json"), "utf8"));
  } catch (e) { error = String(e); }
  const { checks, metrics } = gradeReviewClaims(render, variant, result, findings, active);
  return { passed: Object.values(checks).every(Boolean), checks, error, metrics };
};

// An oracle for checking the eval machinery, NOT an AI agent or benchmark score. It knows
// the code of every defect and looks for the parts that are not as in the fixed code.
export const reviewReference = (render: Render, file: string) => async (_url: string, directory: string) => {
  const code = await readFile(join(directory, file), "utf8");
  const fixed = render("fixed").source.split("\n");
  const findings = SEEDED.flatMap(requirement => {
    const { source, places } = render("broken", [requirement]);
    const lines = source.split("\n");
    // The lines around the first difference show whether this defect is in the code.
    const at = lines.findIndex((line, i) => line !== fixed[i]);
    let end = 0;
    while (lines.at(-1 - end) === fixed.at(-1 - end)) end++;
    const part = lines.slice(at - 1, Math.max(at, lines.length - end) + 1).join("\n");
    const start = code.indexOf(part);
    if (start < 0) return [];
    const line = code.slice(0, start).split("\n").length + 1;
    if (!places.some(place => place.requirement === requirement)) throw new Error(`No place for ${requirement}`);
    return [{ requirement, line, title: `${requirement} is not met`, feature: file, endpoint: file, severity: "medium", reproduction: "Compare with the fixed code", expected: "The fixed code", observed: part }];
  });
  await writeFile(join(directory, "result.json"), JSON.stringify({ verdict: findings.length ? "bug" : "working", summary: `${findings.length} requirements are not met` }, null, 2));
  await writeFile(join(directory, "findings.json"), JSON.stringify({ findings }, null, 2));
};

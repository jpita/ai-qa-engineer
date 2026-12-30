import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { FindingSchema, RouteCoverageSchema, type Finding } from "../types.js";
import { KNOWN_BUGS, ROUTES } from "./conduit-known.js";

export function matchKnownBugs(finding: Finding): string[] {
  const where = [finding.endpoint, finding.title, ...(finding.calls ?? [])].join("\n");
  const what = [finding.title, finding.observed].join("\n");
  return KNOWN_BUGS.filter(bug => bug.where.test(where) && bug.subject.test(finding.title) && bug.what.every(pattern => pattern.test(what))).map(bug => bug.id);
}

const ListSchema = z.object({ findings: z.array(z.unknown()) });
const ResultsSchema = z.array(z.object({ caseId: z.string(), status: z.string() }));
const AuditSchema = z.object({ features: z.object({ tested: z.number(), total: z.number(), complete: z.boolean() }) });
const normalize = (route: string) => route.trim().replace(/\?.*$/, "").replace(/:\w+|\{\w+\}|\[\w+\]/g, ":id").replace(/\/$/, "").toLowerCase();

export function gradeConduit(files: { findings: unknown; coverage?: unknown; results?: unknown; audit?: unknown }) {
  const parsed = ListSchema.parse(files.findings).findings.map(finding => FindingSchema.safeParse(finding));
  const findings = parsed.flatMap(finding => finding.success ? [finding.data] : []);
  const matches = findings.map(finding => ({ finding, bugs: matchKnownBugs(finding) }));
  const found = new Set(matches.flatMap(match => match.bugs));
  const required = KNOWN_BUGS.filter(bug => !bug.optional);
  const results = ResultsSchema.safeParse(files.results);
  const failed = new Set(results.success ? results.data.filter(row => row.status === "failed" || row.status === "timedOut").map(row => row.caseId) : []);
  const automated = new Set(matches.filter(({ finding }) => finding.caseId && failed.has(finding.caseId)).flatMap(match => match.bugs));
  const coverage = RouteCoverageSchema.safeParse(files.coverage);
  const tested = new Set(coverage.success ? coverage.data.coverage.filter(row => !/^\s*(could not test|not (run|tested)|untested|skipped)/i.test(row.result)).map(row => normalize(row.route)) : []);
  const audit = AuditSchema.safeParse(files.audit);
  const foundRequired = required.filter(bug => found.has(bug.id));
  return {
    recall: foundRequired.length / required.length,
    found: foundRequired.map(bug => bug.id), missed: required.filter(bug => !found.has(bug.id)).map(bug => bug.id),
    optionalFound: KNOWN_BUGS.filter(bug => bug.optional && found.has(bug.id)).map(bug => bug.id),
    // Which finding earned which bug, so that a person can check the credit.
    matched: matches.filter(match => match.bugs.length).map(match => ({ title: match.finding.title, bugs: match.bugs })),
    // Not on the list: a new bug, a false alarm or wording the patterns do not know. A person decides.
    review: matches.filter(match => !match.bugs.length).map(match => match.finding.title),
    // A finding in a wrong format is not scored. The other findings keep their score.
    malformed: parsed.length - findings.length,
    // Found bugs that also have a regression test that fails because of them.
    foundWithFailingTest: results.success ? foundRequired.filter(bug => automated.has(bug.id)).map(bug => bug.id) : null,
    routes: { tested: ROUTES.filter(route => tested.has(normalize(route))).length, total: ROUTES.length, missing: ROUTES.filter(route => !tested.has(normalize(route))) },
    features: audit.success ? audit.data.features : null,
  };
}

export function toMarkdown(score: ReturnType<typeof gradeConduit>): string {
  const total = score.found.length + score.missed.length;
  const list = (values: string[]) => values.length ? values.join(", ") : "none";
  const line = (title: string) => title.replace(/\s+/g, " ");
  return ["## Conduit score", "",
    `- Known bugs found: ${score.found.length} of ${total} (${(100 * score.recall).toFixed(0)}%)`,
    `- Missed: ${list(score.missed)}`,
    `- Found bugs with a failing regression test: ${score.foundWithFailingTest ? `${score.foundWithFailingTest.length} of ${score.found.length}` : "no `results.json`"}`,
    `- Backend routes tested: ${score.routes.tested} of ${score.routes.total}${score.routes.missing.length ? ` (missing: ${score.routes.missing.join(", ")})` : ""}`,
    `- Features with full automated evidence: ${score.features ? `${score.features.tested} of ${score.features.total}` : "no feature audit"}`,
    `- Findings matched to a known bug: ${score.matched.length}`,
    ...score.matched.map(({ title, bugs }) => `  - ${bugs.join(", ")}: ${line(title)}`),
    `- Findings to review by hand: ${score.review.length}`,
    ...score.review.map(title => `  - ${line(title)}`),
    ...(score.malformed ? [`- Findings in a wrong format, not scored: ${score.malformed}`] : [])].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { dir: { type: "string" } } });
  if (!values.dir) throw new Error("Supply --dir <qa-output>");
  const directory = resolve(values.dir);
  const read = async (name: string) => existsSync(join(directory, name)) ? JSON.parse(await readFile(join(directory, name), "utf8")) as unknown : undefined;
  const score = gradeConduit({ findings: await read("findings.json"), coverage: await read("coverage.json"), results: await read("results.json"), audit: await read("coverage-audit.json") });
  await writeFile(join(directory, "conduit-score.json"), JSON.stringify(score, null, 2) + "\n");
  console.log(toMarkdown(score));
}

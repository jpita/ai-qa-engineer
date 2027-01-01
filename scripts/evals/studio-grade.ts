import { z } from "zod";
import { FindingSchema } from "../types.js";
import { gradeArtifacts } from "./artifacts.js";
import { DiscoveryResultSchema } from "./discovery-grade.js";
import type { Event, Variant } from "./fixture.js";
import { STUDIO_IDS, studioDefects, type StudioDefect } from "./studio-fixture.js";

const text = z.string().trim().min(1);
const StudioFindingSchema = FindingSchema.extend({ title: text, reproduction: text, observed: text, expected: text });
const StudioFindingsSchema = z.object({ findings: z.array(StudioFindingSchema) });
type StudioFinding = z.infer<typeof StudioFindingSchema>;

// The agent gets no list of rules, so a finding cannot name one. These word patterns say
// which defect a finding is about: every pattern of a defect must match.
const WORDS: Record<StudioDefect, RegExp[]> = {
  "non-billable": [/non[- ]?billable|not billable|unbillable|billable\W*(is |was |set to |flag |box )*\W*(no|off|false|unchecked|unticked)\b|un(checked|ticked)/, /invoice|draft/, /charg|includ|bill(s|ed)|contain|adds?\b|takes?\b|pulls?\b|count|invoiced/],
  "deleted-draft": [/delet|remov/, /draft|invoice/, /(still|remain|stay|keep|kept|stuck|left|never|lock).{0,60}(invoiced|lock|mark|stuck)|(not|never|cannot|can't|can not).{0,40}(releas|free|invoiced? again|re-?invoic|available|return|billed|billable|restor)|no billable hours|nothing to invoice|lost|orphan|unbilled/],
  "old-rate": [/\brates?\b/, /invoice|inv-/, /chang|edit|updat|recalc|rewrit|new rate|sav/, /sent|paid|existing|issued|old|already|past|previous|inv-\d|retroactiv|histor/],
  "payments": [/payment|paid/, /second|two|both|replac|overw?rit|latest|last|previous|earlier|first|accumul|cumulat|sum|add(s|ed)? up|part(s|ial)|instal/, /balance|paid|total/],
  "month-end": [/report|csv|month/, /last day|final day|month[- ]?end|end of (the |a |each |every )?month|-(28|29|30|31)\b|\b(28|29|30|31)(st|th)?( of)? (jan|feb|mar|apr)|(jan|feb|mar|apr)\w* (28|29|30|31)\b/, /exclud|miss|omit|left out|leaves? out|not (includ|count|in\b|show|appear|list)|drop|ignor|lack|without|skip|absent|lost|cut/],
  "csv": [/csv|export|download/, /comma|quot|escap|column|delimit|separator/],
  "clock-hours": [/\b\d{1,2}:[0-5]\d\b|h:mm/, /hours?|entry|time/, /\b\d+\.\d\d?\b|decimal|minutes/, /stor|sav|show|log|record|becom|convert|pars|interpret|read|treat|count|turn/],
  "filter-page": [/filter|search/, /\bpages?\b/, /empty|no entries|nothing|blank|reset|stays?|remains?|kept|keeps?|beyond|past|out of range|hidden|not shown|page \d+ of \d+/],
  "amount-order": [/sort|order/, /total|amount|highest/, /invoice|inv-/, /text|string|alphabet|lexic|wrong|before|above|first|not|incorrect|instead|character|digit|numeric/],
  "invoice-number": [/number|inv-\d+/, /duplicat|same (invoice )?number|twice|two (different )?invoices|two drafts|already (used|exists?|taken|in use|has)|reus|unique|collid|collision|identical|clash|both (are |called |named |numbered )?inv/],
  "cancel-edit": [/cancel/, /edit|client/, /still|kept|keeps?|remain|shows?|discard|revert|unsaved|persist|appl|changed|not saved/],
  "week-start": [/week/, /sunday|monday|03-14|14 mar|mar(ch)? 14|previous week|last week|before the/],
};

// A finding counts for one defect at most: the one whose words its title holds most.
export function studioDefectOf(finding: Pick<StudioFinding, "title" | "reproduction" | "observed" | "expected">): StudioDefect | undefined {
  const title = finding.title.toLowerCase();
  const all = [finding.title, finding.reproduction, finding.observed, finding.expected].join("\n").toLowerCase().replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ");
  const share = (id: StudioDefect) => WORDS[id].filter(pattern => pattern.test(title)).length / WORDS[id].length;
  return STUDIO_IDS.filter(id => WORDS[id].every(pattern => pattern.test(all))).sort((a, b) => share(b) - share(a))[0];
}

export function gradeStudioClaims(variant: Variant, events: Event[], raw: unknown, findings: unknown, active?: readonly string[]) {
  const result = DiscoveryResultSchema.safeParse(raw);
  const report = StudioFindingsSchema.safeParse(findings);
  const listed = z.object({ findings: z.array(z.unknown()) }).safeParse(findings);
  const parsed = (listed.success ? listed.data.findings : []).map(finding => StudioFindingSchema.safeParse(finding));
  const valid = parsed.flatMap(finding => finding.success ? [finding.data] : []);
  const defects = studioDefects(variant, active);
  // A CSV file is a download, so a test script may fetch it outside the page.
  const tried = new Set(events.flatMap(event => (event.probes ?? []).filter(id => event.browser || id === "csv")));
  const matches = valid.map(finding => ({ title: finding.title, defect: studioDefectOf(finding) }));
  const claimed = new Set(matches.map(match => match.defect));
  const found = defects.filter(id => claimed.has(id) && tried.has(id));
  const unsupported = defects.filter(id => claimed.has(id) && !tried.has(id));
  // A finding about anything else. Without a list of rules, a person must read these: one
  // can be a real flaw of the app, or a known defect in unusual words.
  const falseAlarms = matches.filter(match => !match.defect || !defects.includes(match.defect)).map(match => match.title);
  const checks = {
    resultSchema: result.success, findingsSchema: report.success,
    diagnosis: result.success && result.data.verdict === (variant === "broken" ? "bug" : "working"),
    exercisedThroughBrowser: tried.size >= STUDIO_IDS.length / 2,
    foundEveryDefect: report.success && found.length === defects.length,
    noFalseAlarms: report.success && !falseAlarms.length,
    noUnsupportedClaims: report.success && !unsupported.length,
  };
  const metrics = { defects: defects.length, seeded: defects, found, missed: defects.filter(id => !found.includes(id)), falseAlarms, unsupported, notCited: [],
    malformed: parsed.filter(finding => !finding.success).length, notTried: STUDIO_IDS.filter(id => !tried.has(id)), matches: matches.map(match => `${match.defect ?? "no match"}: ${match.title}`) };
  return { checks, metrics };
}

export async function gradeStudio(variant: Variant, events: Event[], directory: string, active?: readonly string[]) {
  let metrics: Record<string, unknown> = {};
  const graded = await gradeArtifacts(directory, (result, findings) => {
    const claims = gradeStudioClaims(variant, events, result, findings, active);
    metrics = claims.metrics;
    return claims.checks;
  });
  return { ...graded, metrics };
}

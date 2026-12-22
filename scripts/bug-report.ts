import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { CoverageAudit } from "./coverage-audit.js";
import type { RunResult } from "./types.js";

const { values } = parseArgs({
  options: {
    findings: { type: "string" },
    plan: { type: "string" },
    audit: { type: "string" },
    results: { type: "string" },
    model: { type: "string" },
    app: { type: "string" },
    url: { type: "string" },
    out: { type: "string" },
  },
});

if (values.findings === undefined || values.model === undefined) {
  process.stderr.write(
    "usage: tsx scripts/bug-report.ts --findings <findings.json> --model <model-id> [--plan <test-plan.json>] " +
    "[--audit <coverage-audit.json>] [--results <results.json>] [--app <name>] [--url <target>] [--out <dir>]\n",
  );
  process.exit(1);
}

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(values.findings, "utf8")) as unknown;
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  process.stderr.write(
    err.code === "ENOENT"
      ? `no findings file at ${values.findings}\n`
      : `${values.findings} is not valid JSON: ${err.message}\n`,
  );
  process.exit(1);
}
const findings = (Array.isArray(raw) ? raw : (raw as { findings?: unknown[] }).findings ?? []) as Finding[];

interface Finding {
  caseId?: string;
  title?: string;
  feature?: string;
  endpoint?: string;
  severity?: string;
  reproduction?: string | string[];
  steps?: string | string[];
  calls?: unknown[];
  observed?: string;
  expected?: string;
  screenshot?: string;
}

interface PlanCase {
  id?: string;
  title?: string;
  layer?: string;
  risk?: string;
  result?: string;
  preconditions?: string[];
  steps?: string[];
  expected?: string;
}
let plan: { summary?: string; cases?: PlanCase[] } | undefined;
if (values.plan !== undefined) {
  try {
    plan = JSON.parse(readFileSync(values.plan, "utf8")) as typeof plan;
  } catch (e) {
    process.stderr.write(`cannot read test plan ${values.plan}: ${(e as Error).message}\n`);
    process.exit(1);
  }
}

const slugModel = values.model.replace(/[^A-Za-z0-9._-]+/g, "-");
const stamp = new Date().toISOString().replace(/:/g, "-").replace(/\..+/, "");
const outDir = values.out ?? path.dirname(values.findings);
const file = path.join(outDir, `bug-report-${stamp}-${slugModel}.html`);

const rank = (s?: string): number => ({ high: 0, critical: 0, medium: 1, low: 2 })[s ?? ""] ?? 3;
findings.sort((a, b) => rank(a.severity) - rank(b.severity));

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function artifactLink(filePath: string, label: string): string {
  const relative = path.relative(outDir, filePath);
  if (relative === ".." || relative.startsWith(`..${path.sep}`)) return esc(label);
  const href = relative.split(path.sep).map(encodeURIComponent).join("/");
  return `<a href="${esc(href)}">${esc(label)}</a>`;
}

function coverageSection(audit: CoverageAudit, auditPath: string): string {
  const rate = (covered: number, total: number, measured = true) => measured && total > 0
    ? `${covered}/${total} (${((covered / total) * 100).toFixed(1)}%)`
    : measured ? "No items in inventory" : "No execution evidence";
  const rows = [
    ...Object.entries(audit.unit).flatMap(([area, unit]) => "blocked" in unit
      ? [[`${area} unit tests`, unit.blocked]]
      : [[`${area} unit line coverage`, rate(unit.lines.covered, unit.lines.total)],
        [`${area} unit branch coverage`, rate(unit.branches.covered, unit.branches.total)]]),
    ["UI controls interacted with", rate(audit.ui.interacted, audit.ui.total, audit.ui.measured)],
    ["API endpoints reached", rate(audit.api.reached, audit.api.total, audit.api.measured)],
    ["API endpoints verified", rate(audit.api.verified, audit.api.total, audit.api.measured)],
    ["Endpoints verified by direct API tests", rate(audit.api.integrationVerified, audit.api.total, audit.api.measured)],
  ];
  const gaps = [
    ...audit.ui.notes, ...audit.api.notes,
    ...audit.ui.unmatched.map((item) => `Interaction outside inventory: ${item}`),
    ...audit.api.unmatched.map((item) => `Request without a unique inventoried route: ${item}`),
    ...audit.automation.casesWithoutExecution.map((id) => {
      const reason = audit.automation.blockers[id];
      return reason ? `No automated execution for ${id}: ${reason}` : `No automated execution for ${id}`;
    }),
    ...audit.automation.casesWithoutEvidence.map((id) => `No coverage evidence for ${id}`),
  ];
  return `<h2>Coverage</h2><p>${artifactLink(auditPath, "Open coverage details")}</p>
<table class="summary"><thead><tr><th>Measure</th><th>Result</th></tr></thead><tbody>${rows
  .map(([label, result]) => `<tr><td>${esc(label)}</td><td>${esc(result)}</td></tr>`).join("")}</tbody></table>
${gaps.length ? `<details><summary>Inventory and execution gaps (${gaps.length})</summary><ul>${gaps
  .map((gap) => `<li>${esc(gap)}</li>`).join("")}</ul></details>` : ""}`;
}

function featureSection(features: CoverageAudit["features"]): string {
  if (!features) return "";
  const issues = [
    ...features.unresolved,
    ...features.untestedRoutes.map((route) => `Direct API evidence missing for ${route}`),
    ...features.unlinkedCases.map((id) => `Case ${id} needs a feature and scenario`),
    ...features.incompleteCases.map((id) => `Case ${id} needs a title, steps, and an expected result`),
    ...features.unplannedResults.map((id) => `Automated result ${id} has no case in the plan`),
  ];
  const caseLinks = (ids: string[]) => ids.map((id) => `<a href="#case-${esc(id)}">${esc(id)}</a>`).join(", ");
  return `<h2 id="feature-coverage">Feature coverage</h2>
<p>${features.planned}/${features.total} features have all required cases.
${features.tested}/${features.total} have all required automated evidence.
${features.uiPlanned}/${features.uiTotal} user-facing features have all required browser cases.
${features.uiTested}/${features.uiTotal} have evidence from all those browser checks.
${features.walkthroughComplete}/${features.walkthroughTotal} applicable features have complete walkthroughs.</p>
${issues.length ? `<ul>${issues.map((issue) => `<li>${esc(issue)}</li>`).join("")}</ul>` : ""}
${features.rows.map((feature) => `<details${feature.tested && feature.walkthroughComplete ? "" : " open"}>
<summary>${esc(feature.title)} · ${feature.tested && feature.walkthroughComplete ? "Tested" : "Incomplete"}</summary>
${feature.userFacing && !feature.scenarios.some(({ layer }) => layer === "ui") ? "<p>Needs a browser scenario against the real app.</p>" : ""}
<table class="summary"><thead><tr><th>Scenario</th><th>Layer</th><th>Cases</th><th>Walkthrough</th><th>Automated evidence</th></tr></thead>
<tbody>${feature.scenarios.map(({ title, layer, caseIds, manual, passed, defects }) =>
    `<tr><td>${esc(title)}</td><td>${esc(layer)}</td><td>${caseLinks(caseIds) || "Missing"}</td>
<td>${manual === null ? "Unit runner" : `${manual.length}/${caseIds.length} run`}</td>
<td>${caseIds.length ? `${passed.length}/${caseIds.length} passed` : "—"}${defects.length ? ` · ${defects.length} confirmed defects` : ""}</td></tr>`).join("")}</tbody></table></details>`).join("")}`;
}

function automationSection(results: RunResult[]): string {
  const rows = results.map((result) => `<tr><td><a href="#case-${esc(result.caseId)}">${esc(result.caseId)}</a></td>
<td>${esc(result.status)}</td><td>${result.attachments.map((artifact) => artifactLink(artifact.path, artifact.name)).join(" · ")}</td></tr>`);
  return `<h2>Automated test results</h2>${results.length === 0 ? "<p>No automated tests ran.</p>" :
    `<table class="summary"><thead><tr><th>Case</th><th>Status</th><th>Artifacts</th></tr></thead><tbody>${rows.join("")}</tbody></table>`}`;
}

const audit = values.audit === undefined ? undefined : JSON.parse(readFileSync(values.audit, "utf8")) as CoverageAudit;
const auditSection = audit && values.audit ? coverageSection(audit, values.audit) : "";
const automatedSection = values.results === undefined ? "" : automationSection(
  JSON.parse(readFileSync(values.results, "utf8")) as RunResult[],
);

const asList = (v: string | string[] | undefined): string[] =>
  (v === undefined ? [] : Array.isArray(v) ? v : String(v).split(/\n|(?<=\.)\s+(?=[A-Z0-9])/))
    .map((x) => x.trim().replace(/^\d+[.)]\s+/, ""))
    .filter((x) => x);

let missingShots = 0;

// Screenshot paths in findings.json are relative to the run directory. Try the output
// dir first, then the findings file's own directory, so this works whether it runs from
// the run dir or is pointed at one from elsewhere.
function embedShot(p: string | undefined): string {
  if (p === undefined || p === "") return `<div class="noshot">no screenshot captured</div>`;
  const findingsDir = path.dirname(path.resolve(values.findings as string));
  const abs = path.isAbsolute(p)
    ? p
    : ([path.resolve(outDir, p), path.resolve(findingsDir, p)].find((c) => existsSync(c)) ??
      path.resolve(outDir, p));
  if (!existsSync(abs)) {
    missingShots += 1;
    return `<div class="noshot">screenshot not found: ${esc(p)}</div>`;
  }
  const ext = (path.extname(abs).slice(1) || "png").toLowerCase();
  const b64 = readFileSync(abs).toString("base64");
  return `<img alt="screenshot" src="data:image/${ext};base64,${b64}" />`;
}

function callsBlock(calls: unknown[] | undefined): string {
  if (calls === undefined || calls.length === 0) return "";
  const body = calls
    .map((c) => (typeof c === "string" ? c : JSON.stringify(c, null, 2)))
    .join("\n");
  return `<div class="lbl">API calls</div><pre class="calls">${esc(body)}</pre>`;
}

const counts = { high: 0, medium: 0, low: 0 };
for (const f of findings) {
  const s = f.severity === "critical" ? "high" : (f.severity ?? "low");
  counts[(s as keyof typeof counts)] = (counts[s as keyof typeof counts] ?? 0) + 1;
}

const cards = findings
  .map((f, i) => {
    const steps = asList(f.reproduction ?? f.steps);
    return `<details class="card ${esc(f.severity)}" id="bug-${i + 1}">
  <summary><span class="badge ${esc(f.severity)}">${esc(f.severity ?? "?")}</span>
    <span class="sumtitle">#${i + 1} ${esc(f.title)}</span>${f.feature ? `<span class="sumfeat">${esc(f.feature)}</span>` : ""}</summary>
  <div class="body">
  <div class="meta">${f.caseId ? `<span><b>Test case:</b> <a href="#case-${esc(f.caseId)}">${esc(f.caseId)}</a></span>` : ""}${f.endpoint ? `<span><b>Endpoint:</b> <code>${esc(f.endpoint)}</code></span>` : ""}</div>
  <div class="grid">
    <div class="col">
      ${steps.length ? `<div class="lbl">Steps to replicate</div><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}
      ${callsBlock(f.calls)}
      ${f.expected ? `<div class="lbl">Expected</div><p>${esc(f.expected)}</p>` : ""}
      ${f.observed ? `<div class="lbl">Observed</div><p>${esc(f.observed)}</p>` : ""}
    </div>
    <div class="col shot">${embedShot(f.screenshot)}</div>
  </div>
  </div>
</details>`;
  })
  .join("\n");

const summaryRows = findings
  .map((f, i) => `<tr class="row-${esc(f.severity)}"><td>${i + 1}</td><td><span class="badge ${esc(f.severity)}">${esc(f.severity ?? "?")}</span></td><td>${esc(f.feature ?? "")}</td><td><a href="#bug-${i + 1}">${esc(f.title)}</a></td></tr>`)
  .join("");
const summaryTable = `<table class="summary"><thead><tr><th>#</th><th>Severity</th><th>Feature</th><th>Bug</th></tr></thead><tbody>${summaryRows}</tbody></table>`;

const planCases = plan?.cases ?? [];
const walkthroughCases = new Set(audit?.features?.rows.flatMap(({ scenarios }) =>
  scenarios.flatMap(({ manual }) => manual ?? [])));
const walkthroughResult = (test: PlanCase) => audit?.features && !walkthroughCases.has(test.id ?? "")
  ? "no walkthrough evidence" : test.result;
const outcome = (r?: string): "pass" | "fail" | "notrun" =>
  r?.trim().toLowerCase() === "pass" ? "pass" : r?.trim().toLowerCase() === "fail" ? "fail" : "notrun";
const planCounts = { pass: 0, fail: 0, notrun: 0 };
const unitCaseCount = planCases.filter(({ layer }) => layer === "unit").length;
for (const c of planCases) if (c.layer !== "unit") planCounts[outcome(walkthroughResult(c))]++;
const bugForCase = new Map<string, number>();
findings.forEach((f, i) => {
  if (f.caseId && !bugForCase.has(f.caseId)) bugForCase.set(f.caseId, i + 1);
});
const planRows = planCases
  .map((c) => {
    const result = walkthroughResult(c);
    const o = outcome(result);
    const bug = c.id ? bugForCase.get(c.id) : undefined;
    const label = c.layer === "unit" ? "See unit runner" : o === "pass" ? "pass" : o === "fail" ? "fail" : esc(result || "not run");
    const res = bug ? `<a href="#bug-${bug}">${label}, bug #${bug}</a>` : label;
    const details = c.steps?.length ? `<details><summary>${esc(c.title)}</summary>
${c.preconditions?.length ? `<p>Setup</p><ul>${c.preconditions.map((step) => `<li>${esc(step)}</li>`).join("")}</ul>` : ""}
<ol>${c.steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol><p><b>Expected</b> ${esc(c.expected)}</p></details>` : esc(c.title);
    return `<tr id="case-${esc(c.id)}"><td><code>${esc(c.id)}</code></td><td><span class="badge ${esc(c.risk)}">${esc(c.risk ?? "?")}</span></td><td>${details}</td><td>${esc(c.layer ?? "")}</td><td class="res ${o}">${res}</td></tr>`;
  })
  .join("");
const planSection = plan
  ? `<h2>Test plan</h2>${plan.summary ? `<p class="plansum">${esc(plan.summary)}</p>` : ""}
<details class="plan"${planCases.length <= 40 ? " open" : ""}><summary>${planCases.length} test cases${unitCaseCount ? `, including ${unitCaseCount} unit cases` : ""} · Walkthrough ${planCounts.pass} passed, ${planCounts.fail} failed, ${planCounts.notrun} not run</summary>
<table class="summary"><thead><tr><th>ID</th><th>Risk</th><th>Test case</th><th>Layer</th><th>Walkthrough result</th></tr></thead><tbody>${planRows}</tbody></table></details>
`
  : "";

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Bug report — ${esc(values.model)} — ${stamp}</title>
<style>
  :root{color-scheme:light dark}
  body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#0d1117;color:#e6edf3}
  header.top{padding:24px 28px;background:#161b22;border-bottom:1px solid #30363d}
  header.top h1{margin:0 0 6px;font-size:20px}
  header.top .sub{color:#8b949e;font-size:13px}
  .tallies{margin-top:12px;display:flex;gap:8px;flex-wrap:wrap}
  .pill{padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600}
  .pill.high{background:#4a1414;color:#ff9c9c}.pill.medium{background:#4a3a14;color:#ffd479}.pill.low{background:#1c3a4a;color:#8fd4ff}.pill.total{background:#21262d;color:#e6edf3}
  main{max-width:1000px;margin:0 auto;padding:20px}
  table.summary{width:100%;border-collapse:collapse;margin:8px 0 20px;font-size:14px}
  table.summary th,table.summary td{text-align:left;padding:7px 10px;border-bottom:1px solid #30363d}
  table.summary th{color:#8b949e;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
  table.summary a{color:#58a6ff;text-decoration:none}table.summary a:hover{text-decoration:underline}
  .card{background:#161b22;border:1px solid #30363d;border-left-width:4px;border-radius:8px;margin:12px 0}
  .card.high,.card.critical{border-left-color:#f85149}.card.medium{border-left-color:#d29922}.card.low{border-left-color:#388bfd}
  .card>summary{display:flex;align-items:center;gap:10px;padding:14px 18px;cursor:pointer;list-style:none}
  .card>summary::-webkit-details-marker{display:none}
  .card>summary::before{content:"▶";color:#8b949e;font-size:11px;transition:transform .15s}
  .card[open]>summary::before{transform:rotate(90deg)}
  .sumtitle{font-weight:600}.sumfeat{color:#8b949e;font-size:13px;margin-left:auto}
  .card .body{padding:0 18px 16px}
  .card:target{outline:2px solid #58a6ff}
  .badge{font-size:11px;font-weight:700;text-transform:uppercase;padding:2px 8px;border-radius:4px}
  .badge.high,.badge.critical{background:#f85149;color:#fff}.badge.medium{background:#d29922;color:#000}.badge.low{background:#388bfd;color:#fff}
  .meta{display:flex;gap:16px;flex-wrap:wrap;color:#8b949e;font-size:13px;margin-bottom:12px}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
  @media(max-width:720px){.grid{grid-template-columns:1fr}}
  .lbl{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#8b949e;margin:10px 0 4px}
  ol{margin:0;padding-left:20px}li{margin:2px 0}
  code{background:#21262d;padding:1px 5px;border-radius:4px;font-size:13px}
  pre.calls{background:#0b0f14;border:1px solid #30363d;border-radius:6px;padding:10px;overflow-x:auto;font-size:12px;white-space:pre-wrap}
  .shot img{width:100%;border:1px solid #30363d;border-radius:6px}
  h2{font-size:17px;margin:24px 0 8px}
  .plansum{color:#8b949e;margin:0 0 10px}
  details.plan>summary{cursor:pointer;color:#e6edf3;font-weight:600;padding:6px 0}
  td.res.pass{color:#3fb950}td.res.fail,td.res.fail a{color:#f85149}td.res.notrun{color:#8b949e}
  tr:target{outline:2px solid #58a6ff}
  .meta a{color:#58a6ff;text-decoration:none}
  .noshot{color:#6e7681;font-style:italic;border:1px dashed #30363d;border-radius:6px;padding:20px;text-align:center}
</style></head><body>
<header class="top">
  <h1>QA bug report</h1>
  <div class="sub">Model: <b>${esc(values.model)}</b> &nbsp;·&nbsp; App: ${esc(values.app ?? "—")} ${values.url ? `(${esc(values.url)})` : ""} &nbsp;·&nbsp; ${stamp}</div>
  <div class="tallies">
    ${plan ? `<span class="pill total">${planCases.length} test cases</span>` : ""}
    <span class="pill total">${findings.length} bugs</span>
    <span class="pill high">${counts.high} high</span>
    <span class="pill medium">${counts.medium} medium</span>
    <span class="pill low">${counts.low} low</span>
  </div>
</header>
<main>${featureSection(audit?.features)}${planSection}${automatedSection}${auditSection}<h2>Bugs</h2>${findings.length ? summaryTable : ""}${cards || "<p>No findings.</p>"}</main>
<script>
  // open a card when its summary-table link is clicked, and on load if URL has a hash
  function openHash(){var h=location.hash&&document.querySelector(location.hash);if(!h)return;if(h.tagName==='DETAILS')h.open=true;var p=h.closest('details');if(p)p.open=true;}
  document.querySelectorAll('table.summary a[href^="#bug-"], .meta a').forEach(function(a){a.addEventListener('click',function(){var t=document.querySelector(this.getAttribute('href'));if(t)t.open=true;});});
  addEventListener('hashchange',openHash);openHash();
</script>
</body></html>`;

writeFileSync(file, html, "utf8");
if (missingShots > 0) {
  process.stderr.write(
    `warning: ${missingShots} screenshot(s) not found, so the report has gaps.\n` +
      `Paths in findings.json are relative to the run directory. Run this from there, ` +
      `or pass --out <the run directory>.\n`,
  );
}
process.stderr.write(`bug report: ${plan ? `${planCases.length} test cases, ` : ""}${findings.length} bugs -> ${file}\n`);
process.stdout.write(file + "\n");

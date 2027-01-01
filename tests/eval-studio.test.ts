import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFixture, type Variant } from "../scripts/evals/fixture.js";
import { STUDIO_IDS, studioSource } from "../scripts/evals/studio-fixture.js";
import { gradeStudio, gradeStudioClaims, studioDefectOf } from "../scripts/evals/studio-grade.js";
import { runReference } from "../scripts/evals/studio-reference.js";
import { buildPrompt } from "../scripts/evals/prompt.js";
import { selectTasks } from "../scripts/evals/tasks.js";

const finding = (title: string, more = {}) => ({ title, feature: "App", endpoint: "GET /api", severity: "medium", reproduction: "Steps", observed: "A", expected: "B", ...more });

describe("studio app", () => {
  const apps: [string, Variant, readonly string[]][] = [...STUDIO_IDS.map(id => [id, "broken", [id]] as [string, Variant, string[]]), ["all", "broken", STUDIO_IDS], ["none", "fixed", STUDIO_IDS]];
  it.concurrent.each(apps)("shows exactly the seeded defects to the scripted reference (%s)", async (_, variant, active) => {
    const directory = await mkdtemp(join(tmpdir(), "qa-studio-"));
    const fixture = await startFixture(studioSource(variant, active));
    try {
      await runReference(fixture.url, directory);
      const graded = await gradeStudio(variant, fixture.events, directory, active);
      expect(graded.metrics).toMatchObject({ found: variant === "fixed" ? [] : [...active], missed: [], falseAlarms: [], malformed: 0, notTried: [] });
      expect(graded.passed).toBe(true);
    } finally { await fixture.close(); await rm(directory, { recursive: true, force: true }); }
  }, 60_000);
  // Things that are not planted. An agent that reports one of them on the fixed app would be right.
  it("has no other flaw in these places", async () => {
    const fixture = await startFixture(studioSource("fixed"));
    const call = async (method: string, path: string, body?: object) => (await fetch(new URL(path, fixture.url), { method, body: body && JSON.stringify(body) })).json() as Promise<any>;
    const entry = { date: "2027-03-17", person: "Ana", project: 3, note: "x", billable: true };
    try {
      for (const hours of ["0:10", "1.3", "-1", "abc", "", "24:15"]) expect((await call("POST", "/api/entries", { ...entry, hours })).error, hours).toMatch(/quarters/);
      expect(await call("POST", "/api/entries", { ...entry, hours: "24:00" })).toEqual({ message: "Time logged" });
      expect((await call("POST", "/api/entries", { ...entry, hours: ".25" })).error).toMatch(/24 hours a day/);
      // A new name or new terms leave the invoices alone, and the screen says so.
      const before = await call("GET", "/api/invoices/1");
      await call("PUT", "/api/clients/3", { name: "New name", email: "a@b.example", terms: 5 });
      expect(await call("GET", "/api/invoices/1")).toEqual(before);
      // The figures of the screens agree.
      const list = await call("GET", "/api/invoices"), home = await call("GET", "/api/home");
      expect(Number(home.outstanding)).toBeCloseTo(list.reduce((total: number, i: { balance: string }) => total + Number(i.balance), 0));
      // The number of a deleted draft is not used again, and the last payment closes the invoice.
      const { id } = await call("POST", "/api/invoices", { client: 2 });
      await call("DELETE", `/api/invoices/${id}`);
      const made = await call("POST", "/api/invoices", { client: 2 });
      const invoice = `/api/invoices/${made.id}`, { number, total } = await call("GET", invoice);
      expect(number).toBe("INV-005");
      await call("POST", `${invoice}/send`);
      expect((await call("POST", `${invoice}/payments`, { amount: "9999999" })).error).toMatch(/above the balance/);
      await call("POST", `${invoice}/payments`, { amount: total });
      expect(await call("GET", invoice)).toMatchObject({ status: "paid", balance: "0.00" });
    } finally { await fixture.close(); }
  });
  it("does not tell the agent what to look for", () => {
    const { instructions } = selectTasks("studio")[0]!;
    const prompt = buildPrompt(selectTasks("studio")[0]!, { work: "/work", url: "http://127.0.0.1:1", playwright: "/p.mjs", timeout: 300, parallel: 1 });
    expect(prompt).not.toMatch(/requirement/i);
    expect(instructions).not.toMatch(/broken|planted|seeded|\b12\b|R\d|sort|filter|csv|cancel|week|payment|draft|rate\b/i);
  });
});

describe("studio grader", () => {
  it.each([
    ["non-billable", "Non-billable hours are charged on new invoices"],
    ["non-billable", "Create draft includes entries with Billable = no"],
    ["deleted-draft", "Deleting a draft invoice does not release its hours"],
    ["deleted-draft", "After deleting a draft, its time entries stay marked as invoiced"],
    ["old-rate", "Changing a project rate rewrites the totals of invoices already sent"],
    ["payments", "Recording a second payment overwrites the first one, so Paid is too low"],
    ["payments", "Partial payments are not added up: Paid only shows the latest payment"],
    ["month-end", "The February report leaves out time logged on 28 February"],
    ["month-end", "Monthly report excludes entries on the last day of the month"],
    ["csv", "Notes with a comma are not quoted in the CSV export"],
    ["clock-hours", "Logging 1:30 stores 1.30 hours instead of 1.50"],
    ["filter-page", "Filtering from page 3 shows No entries although there are matches"],
    ["amount-order", "Sort by Total, highest first puts INV-002 (798.00) above INV-003 (1488.00)"],
    ["invoice-number", "Two invoices get the same number INV-005 after a draft is deleted"],
    ["invoice-number", "Duplicate invoice number after deleting a draft"],
    ["cancel-edit", "Cancel in Edit client does not discard the changes"],
    ["week-start", "Hours this week includes Sunday 14 March, which is in the previous week"],
  ])("matches %s: %s", (id, title) => { expect(studioDefectOf(finding(title))).toBe(id); });
  it.each(["The app has no delete button for clients", "VAT is rounded down on invoices", "Project hours are wrong after a new entry", "The home page shows the wrong date", "Something is wrong"])("matches nothing: %s", title => {
    expect(studioDefectOf(finding(title))).toBeUndefined();
  });
  it("counts a defect once, and only after the agent tried it", () => {
    const events = [{ method: "GET", path: "/api/report.csv", browser: false, probes: ["csv", "month-end"] }];
    const twice = [finding("Notes with a comma are not quoted in the CSV export"), finding("CSV columns shift when a note has a comma"), finding("The February report leaves out the last day of the month"), finding("The logo is ugly")];
    const { metrics } = gradeStudioClaims("broken", events, { verdict: "bug", summary: "Tested", screenshot: "evidence.png" }, { findings: twice });
    expect(metrics).toMatchObject({ found: ["csv"], unsupported: ["month-end"], falseAlarms: ["The logo is ugly"] });
    expect(metrics.missed).toHaveLength(11);
    const fixed = gradeStudioClaims("fixed", events, { verdict: "working", summary: "Tested", screenshot: "evidence.png" }, { findings: twice });
    expect(fixed.metrics.falseAlarms).toHaveLength(4);
    expect(fixed.checks.exercisedThroughBrowser).toBe(false);
  });
});

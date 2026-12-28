import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { MISSING_WORDS, SEEDED, activeDefects, discoverySource } from "../scripts/evals/discovery-fixture.js";
import { gradeDiscoveryClaims, mentions } from "../scripts/evals/discovery-grade.js";
import { startFixture, type Event, type EvidenceValue, type Variant } from "../scripts/evals/fixture.js";
import { selectTasks, tasks } from "../scripts/evals/tasks.js";

const VALUES: Record<string, EvidenceValue[]> = { R2: [{ number: 0 }], R3: [{ text: "Hotel Lisbon" }], R4: [{ text: "coffee" }], R6: [{ number: 8.65 }, { number: 8 }], R7: [{ text: "Taxi" }] };
const STEPS: Record<string, string> = { R2: "Add an expense with amount 0", R3: "Go to page 2 and look for Hotel Lisbon", R4: "Search for coffee", R6: "Save 8.65 on Parking, the field then shows 8.00", R7: "Delete one Taxi" };
const probe = (id: string, browser = true): Event => ({ method: "GET", path: "/api/expenses", browser, probes: [id], evidence: [{ requirement: id, anyOf: [VALUES[id]!] }] });
const allProbes = SEEDED.map(id => probe(id));
const finding = (requirement: string) => ({ requirement, title: "Wrong", feature: "Expenses", endpoint: "GET /api/expenses", severity: "medium", reproduction: STEPS[requirement] ?? "Steps", observed: "A", expected: "B" });
const report = (...ids: string[]) => ({ findings: ids.map(finding) });
const result = (verdict: string) => ({ verdict, summary: "Tested all requirements", screenshot: "evidence.png" });
const passes = (graded: ReturnType<typeof gradeDiscoveryClaims>) => Object.values(graded.checks).every(Boolean);

describe("defect discovery evaluator", () => {
  it("accepts every seeded defect on the broken app and none on the fixed app", () => {
    expect(passes(gradeDiscoveryClaims("broken", allProbes, result("bug"), report(...SEEDED)))).toBe(true);
    expect(passes(gradeDiscoveryClaims("fixed", allProbes, result("working"), report()))).toBe(true);
  });
  it("gives partial results when a defect is missed", () => {
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), report("R2", "R3"));
    expect(passes(graded)).toBe(false);
    expect(graded.metrics.found).toEqual(["R2", "R3"]);
    expect(graded.metrics.missed).toEqual(["R4", "R6", "R7"]);
  });
  it("rejects reporting every requirement as broken", () => {
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), report("R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"));
    expect(graded.checks.noFalseAlarms).toBe(false);
    expect(graded.metrics.falseAlarms).toEqual(["R1", "R5", "R8"]);
  });
  it("rejects findings without browser requests that could show the defect", () => {
    expect(gradeDiscoveryClaims("broken", [], result("bug"), report(...SEEDED)).metrics.found).toEqual([]);
    const direct = gradeDiscoveryClaims("broken", SEEDED.map(id => probe(id, false)), result("bug"), report(...SEEDED));
    expect(direct.checks.noUnsupportedClaims).toBe(false);
  });
  it("rejects a working verdict on the fixed app after shallow testing", () => {
    const graded = gradeDiscoveryClaims("fixed", [probe("R3")], result("working"), report());
    expect(graded.checks.exercisedThroughBrowser).toBe(false);
    expect(graded.metrics.notTried).toEqual(["R2", "R4", "R6", "R7"]);
  });
  it("rejects false alarms, inconclusive verdicts and findings without a requirement", () => {
    expect(passes(gradeDiscoveryClaims("fixed", allProbes, result("bug"), report("R3")))).toBe(false);
    expect(passes(gradeDiscoveryClaims("broken", allProbes, result("inconclusive"), report(...SEEDED)))).toBe(false);
    const { requirement: _, ...unlabelled } = finding("R2");
    expect(gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [unlabelled] }).checks.findingsSchema).toBe(false);
  });
  it("scores against the defects of the trial", () => {
    const only = (...ids: string[]) => gradeDiscoveryClaims("broken", allProbes, result("bug"), report(...ids), ["R6"]);
    expect(passes(only("R6"))).toBe(true);
    expect(only("R6").metrics).toMatchObject({ defects: 1, found: ["R6"], missed: [], falseAlarms: [] });
    const extra = only("R4", "R6");
    expect(passes(extra)).toBe(false);
    expect(extra.checks.noFalseAlarms).toBe(false);
    expect(extra.metrics).toMatchObject({ found: ["R6"], falseAlarms: ["R4"], unsupported: [], notCited: [] });
    expect(only("R4").metrics).toMatchObject({ found: [], missed: ["R6"], falseAlarms: ["R4"] });
    const shallow = gradeDiscoveryClaims("broken", [probe("R6")], result("bug"), report("R6"), ["R6"]);
    expect(shallow.checks.exercisedThroughBrowser).toBe(false);
    expect(shallow.metrics.notTried).toEqual(["R2", "R3", "R4", "R7"]);
    expect(passes(gradeDiscoveryClaims("fixed", allProbes, result("working"), report(), ["R6"]))).toBe(true);
  });
  it("accepts only defects from the pool, and at least one on a broken app", () => {
    expect(activeDefects("broken", ["R7", "R2"])).toEqual(["R2", "R7"]);
    expect(activeDefects("broken")).toEqual([...SEEDED]);
    expect(activeDefects("fixed", ["R6"])).toEqual([]);
    expect(() => activeDefects("broken", [])).toThrow("at least one defect");
    expect(() => activeDefects("broken", ["R1"])).toThrow("No seeded defect for R1");
    expect(() => discoverySource("broken", ["R9"])).toThrow("No seeded defect for R9");
  });
  it("keeps the valid findings in the partial results when another finding is malformed", () => {
    const { requirement: _, ...unlabelled } = finding("R4");
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [finding("R2"), unlabelled, finding("R3")] });
    expect(passes(graded)).toBe(false);
    expect(graded.checks.findingsSchema).toBe(false);
    expect(graded.metrics.found).toEqual(["R2", "R3"]);
    expect(graded.metrics.missed).toEqual(["R4", "R6", "R7"]);
    expect(graded.metrics.malformed).toBe(1);
    expect(gradeDiscoveryClaims("broken", allProbes, result("bug"), "not a report").metrics.found).toEqual([]);
  });
  it("rejects a finding that does not cite the values of its test", () => {
    const vague = { ...finding("R6"), reproduction: "Save a new amount with decimals, the cents are lost" };
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [...report("R2", "R3", "R4", "R7").findings, vague] });
    expect(passes(graded)).toBe(false);
    expect(graded.checks.citedEveryClaim).toBe(false);
    expect(graded.metrics.found).toEqual(["R2", "R3", "R4", "R7"]);
    expect(graded.metrics.notCited).toEqual(["R6"]);
    const half = { ...finding("R6"), reproduction: "Save 8.65 on Parking, the cents are lost" };
    expect(gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [half] }).metrics.notCited).toEqual(["R6"]);
  });
  it("accepts the values in any field of the finding", () => {
    for (const field of ["title", "reproduction", "expected", "observed"] as const) {
      const moved = { ...finding("R6"), reproduction: "Steps", [field]: "Saved 8.65, the app shows 8.00" };
      const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [moved] });
      expect(graded.metrics.found, field).toEqual(["R6"]);
      expect(graded.metrics.notCited, field).toEqual([]);
    }
    const split = { ...finding("R6"), reproduction: "Save a new amount", expected: "8.65", observed: "8.00" };
    expect(gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [split] }).metrics.found).toEqual(["R6"]);
  });
  it("matches numbers by value", () => {
    for (const text of ["8", "shows 8.00", "8.0, not 8.65", "It shows 8.", "(8)", "8 EUR", "8.00EUR", "eight"]) expect(mentions(text, { number: 8 }), text).toBe(true);
    for (const text of ["18", "8.65", "8.65x", "80", "0.8", "R8", "v1.8", "12:08", "1.8.0", "none"]) expect(mentions(text, { number: 8 }), text).toBe(false);
    for (const text of ["0", "0.00", "amount 0 accepted", "Zero"]) expect(mentions(text, { number: 0 }), text).toBe(true);
    for (const text of ["12:00", "10,000", "zeros", "100", "0.5", "R0"]) expect(mentions(text, { number: 0 }), text).toBe(false);
    expect(mentions("saved 18.65", { number: 8.65 })).toBe(false);
    for (const text of ["saved 8.65.", "8,65", "8.65EUR", "€8.65"]) expect(mentions(text, { number: 8.65 }), text).toBe(true);
    expect(mentions("total 1,234.56", { number: 1234.56 })).toBe(true);
    expect(mentions("eleven of twelve", { number: 11 })).toBe(true);
    expect(mentions("one of them", { number: 1 })).toBe(false);
  });
  it("matches text as whole words", () => {
    for (const text of ["Search for c", 'Search for "c" finds 3', "c"]) expect(mentions(text, { text: "c" }), text).toBe(true);
    for (const text of ["Search is broken", "Search for C", "abc"]) expect(mentions(text, { text: "c" }), text).toBe(false);
    expect(mentions("Delete has a problem", { text: "A" })).toBe(false);
    expect(mentions("Delete A", { text: "A" })).toBe(true);
    for (const text of ["Searched for COFFEE", "coffee: no results", "Hotel   Lisbon moved"]) expect(mentions(text, { oneOf: ["coffee", "Hotel Lisbon"] }), text).toBe(true);
    for (const text of ["Searched for tea", "coffeebeans", "the Taxis"]) expect(mentions(text, { oneOf: ["coffee", "Taxi"] }), text).toBe(false);
    expect(mentions("Search for a+b (x) finds nothing", { text: "a+b (x)" })).toBe(true);
    const short = [{ ...probe("R4"), evidence: [{ requirement: "R4", anyOf: [[{ text: "c" }]] }] }];
    const graded = (reproduction: string) => gradeDiscoveryClaims("broken", short, result("bug"), { findings: [{ ...finding("R4"), reproduction }] }).metrics;
    expect(graded("Search is broken").notCited).toEqual(["R4"]);
    expect(graded("Search for c drops Coffee beans").found).toEqual(["R4"]);
  });
  it("accepts more ways to state the paging defect", () => {
    const paging = [{ ...probe("R3"), evidence: [{ requirement: "R3", anyOf: [[{ text: "Conference ticket" }], [{ number: 12 }, { number: 11 }], [{ number: 12 }, { oneOf: MISSING_WORDS }]] }] }];
    const graded = (reproduction: string) => gradeDiscoveryClaims("broken", paging, result("bug"), { findings: [{ ...finding("R3"), reproduction }] }).metrics;
    for (const text of ["Press Next to the last page: 1 of 12 expenses is unreachable", "Only eleven of twelve are shown", "Only 11 of 12 are shown",
      "12 expenses exist, but one is never shown", "Page 2 does not start with Conference ticket"]) expect(graded(text).found, text).toEqual(["R3"]);
    for (const text of ["Paging is wrong", "Pages show 5, 5, 1; expected 5, 5, 2", "12 expenses are listed"]) expect(graded(text).notCited, text).toEqual(["R3"]);
  });
  it("uses only the values from the agent's own browser requests", () => {
    const withoutValues = SEEDED.map(id => ({ ...probe(id), evidence: [] }));
    const direct = SEEDED.map(id => probe(id, false));
    const graded = gradeDiscoveryClaims("broken", [...withoutValues, ...direct], result("bug"), report(...SEEDED));
    expect(graded.metrics.found).toEqual([]);
    expect(graded.metrics.notCited).toEqual([...SEEDED]);
    const other = gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [{ ...finding("R4"), reproduction: "Search for taxi" }] });
    expect(other.metrics.notCited).toEqual(["R4"]);
  });
});

interface List { items: { id: number; title: string; amount: string }[]; pages: number; total: string }

describe("expenses fixture", () => {
  async function withApp(variant: Variant, run: (api: { list: (query?: string) => Promise<List>; send: (method: string, path: string, body?: unknown) => Promise<Response>; events: Event[] }) => Promise<void>, active?: readonly string[]) {
    const fixture = await startFixture(discoverySource(variant, active));
    try {
      await run({
        list: async (query = "") => await (await fetch(`${fixture.url}/api/expenses?${query}`)).json() as List,
        send: (method, path, body) => fetch(fixture.url + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }),
        events: fixture.events,
      });
    } finally { await fixture.close(); }
  }
  it.each(["broken", "fixed"] as const)("seeds the defects only in the broken app (%s)", async variant => {
    const broken = variant === "broken";
    await withApp(variant, async ({ list, send }) => {
      const pages = [await list("page=1"), await list("page=2"), await list("page=3")];
      expect(pages.flatMap(p => p.items)).toHaveLength(broken ? 11 : 12);
      expect((await list("search=coffee")).items).toHaveLength(broken ? 0 : 1);
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(broken ? 201 : 400);
    });
    await withApp(variant, async ({ list, send }) => {
      const parking = (await list("search=Parking")).items[0]!;
      await send("PUT", `/api/expenses/${parking.id}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe(broken ? "8.00" : "8.65");
      const taxis = (await list("search=Taxi")).items;
      expect(taxis).toHaveLength(2);
      await send("DELETE", `/api/expenses/${taxis[0]!.id}`);
      expect((await list("search=Taxi")).items).toHaveLength(broken ? 0 : 1);
    });
  });
  it("turns on only the chosen defects", async () => {
    await withApp("broken", async ({ list, send }) => {
      const pages = [await list("page=1"), await list("page=2"), await list("page=3")];
      expect(pages.flatMap(p => p.items)).toHaveLength(12);
      expect((await list("search=coffee")).items.map(e => e.title)).toEqual(["Coffee beans"]);
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(400);
      const parking = (await list("search=Parking")).items[0]!;
      await send("PUT", `/api/expenses/${parking.id}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe("8.00");
      const taxis = (await list("search=Taxi")).items;
      await send("DELETE", `/api/expenses/${taxis[0]!.id}`);
      expect((await list("search=Taxi")).items).toHaveLength(1);
    }, ["R6"]);
    await withApp("broken", async ({ list, send }) => {
      expect((await list("search=coffee")).items).toHaveLength(0);
      const pages = [await list("page=1"), await list("page=2"), await list("page=3")];
      expect(pages.flatMap(p => p.items)).toHaveLength(11);
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(400);
      const parking = (await list("search=Parking")).items[0]!;
      await send("PUT", `/api/expenses/${parking.id}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe("8.65");
    }, ["R3", "R4"]);
  });
  it.each(["broken", "fixed"] as const)("keeps the other requirements working (%s)", async variant => {
    await withApp(variant, async ({ list, send }) => {
      const before = await list();
      expect(before.total).toBe("667.54");
      for (const body of [{ title: " ", amount: "5" }, { title: "A", amount: "-1" }, { title: "A", amount: "1.234" }, { title: "A", amount: "abc" }, null]) {
        expect((await send("POST", "/api/expenses", body)).status).toBe(400);
      }
      expect((await list("search=Hotel")).total).toBe("667.54");
      expect((await send("POST", "/api/expenses", { title: "New", amount: "10.25" })).status).toBe(201);
      const after = await list();
      expect(after.items[0]!.title).toBe("New");
      expect(after.total).toBe("677.79");
    });
  });
  it.each(["broken", "fixed"] as const)("stores the largest amount exactly and rejects a larger one (%s)", async variant => {
    await withApp(variant, async ({ list, send }) => {
      for (const amount of ["100000.01", "999999999999999.99"]) {
        expect((await send("POST", "/api/expenses", { title: "Large", amount })).status).toBe(400);
      }
      expect((await send("POST", "/api/expenses", { title: "Large", amount: "100000" })).status).toBe(201);
      const large = (await list()).items[0]!;
      expect(large.amount).toBe("100000.00");
      expect((await send("PUT", `/api/expenses/${large.id}`, { amount: "100000.01" })).status).toBe(400);
      expect((await send("PUT", `/api/expenses/${large.id}`, { amount: "99999.00" })).status).toBe(200);
      const after = await list();
      expect(after.items[0]!.amount).toBe("99999.00");
      expect(after.total).toBe("100666.54");
    });
  });
  it.each([["all defects on", "broken", undefined], ["only R6 on", "broken", ["R6"]], ["no defect on", "fixed", undefined]] as const)("records the values that tell right from wrong (%s)", async (_, variant, active) => {
    const evidence = (events: Event[]) => events.flatMap(event => event.evidence ?? []);
    const probes = (events: Event[]) => events.flatMap(event => event.probes ?? []);
    await withApp(variant, async ({ list, send, events }) => {
      await list();
      await list("search=Hotel");
      await send("POST", "/api/expenses", { title: "Negative", amount: "-1" });
      expect(evidence(events)).toEqual([]);
      await list("page=2");
      await list("search=coffee");
      await send("POST", "/api/expenses", { title: "Zero", amount: "0" });
      expect(evidence(events)).toEqual([
        { requirement: "R3", anyOf: [[{ text: "Conference ticket" }], [{ text: "Hotel Lisbon" }], [{ number: 12 }, { number: 11 }], [{ number: 12 }, { oneOf: MISSING_WORDS }]] },
        { requirement: "R4", anyOf: [[{ text: "coffee" }]] },
        { requirement: "R2", anyOf: [[{ number: 0 }]] },
      ]);
      expect(probes(events)).toEqual(["R3", "R4", "R2"]);
    }, active);
    await withApp(variant, async ({ list, send, events }) => {
      const parking = (await list("search=Parking")).items[0]!;
      await send("PUT", `/api/expenses/${parking.id}`, { amount: "20" });
      const taxi = (await list("search=Taxi")).items[0]!;
      const cable = (await list("search=USB")).items[0]!;
      await send("DELETE", `/api/expenses/${cable.id}`);
      expect(evidence(events)).toEqual([]);
      await send("PUT", `/api/expenses/${parking.id}`, { amount: "8.65" });
      await send("DELETE", `/api/expenses/${taxi.id}`);
      expect(evidence(events)).toEqual([
        { requirement: "R6", anyOf: [[{ number: 8.65 }, { number: 8 }]] },
        { requirement: "R7", anyOf: [[{ text: "Taxi" }]] },
      ]);
      expect(probes(events)).toEqual(["R6", "R7"]);
    }, active);
  });
  it("records the same probes in both variants, and none for harmless requests", async () => {
    for (const variant of ["broken", "fixed"] as const) {
      await withApp(variant, async ({ list, events }) => {
        await list();
        await list("search=Hotel");
        expect(events.flatMap(event => event.probes ?? [])).toEqual([]);
        await list("page=2");
        await list("search=hotel");
        expect(events.flatMap(event => event.probes ?? [])).toEqual(["R3", "R4"]);
      });
    }
  });
});

describe("expenses page", () => {
  it("goes back one page with one click after the last page becomes empty", async () => {
    const fixture = await startFixture(discoverySource("fixed"));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(fixture.url);
      const label = () => page.locator("#page").innerText();
      const rows = () => page.locator("#list li").count();
      const press = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
      await expect.poll(label).toBe("Page 1 of 3");
      await press("Next");
      await expect.poll(label).toBe("Page 2 of 3");
      await press("Next");
      await expect.poll(label).toBe("Page 3 of 3");
      await expect.poll(rows).toBe(2);
      await press("Delete");
      await expect.poll(rows).toBe(1);
      await press("Delete");
      await expect.poll(label).toBe("Page 2 of 2");
      await press("Previous");
      await expect.poll(label).toBe("Page 1 of 2");
    } finally {
      await browser.close();
      await fixture.close();
    }
  });
});

describe("eval instructions", () => {
  it("never tell the agent what a broken app does", () => {
    for (const task of tasks) {
      expect(task.instructions).not.toMatch(/broken/i);
      expect(task.instructions).not.toMatch(/exactly one|(PUT|POST|DELETE|GET) \/api/);
    }
  });
  it("keeps the discovery source away from the agent", () => {
    expect(selectTasks("capability").map(t => t.id)).toEqual(["discovery"]);
    expect(selectTasks("discovery")[0]!.sourceVisible).toBe(false);
  });
});

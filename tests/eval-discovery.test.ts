import { get } from "node:http";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { BLANK_WORDS, MISSING_WORDS, SEEDED, activeDefects, discoverySource } from "../scripts/evals/discovery-fixture.js";
import { gradeDiscoveryClaims, mentions } from "../scripts/evals/discovery-grade.js";
import { fixtureSource, startFixture, type Event, type EvidenceValue, type Variant } from "../scripts/evals/fixture.js";
import { selectTasks, tasks } from "../scripts/evals/tasks.js";

const VALUES: Record<string, EvidenceValue[]> = {
  R1: [{ oneOf: BLANK_WORDS }, { number: 5 }], R2: [{ number: 0 }], R3: [{ text: "Hotel Lisbon" }], R4: [{ text: "coffee" }], R5: [{ number: 667.54 }, { number: 40.5 }],
  R6: [{ number: 8.65 }, { number: 8 }], R7: [{ text: "Client dinner" }], R8: [{ text: "Reload check" }],
};
const STEPS: Record<string, string> = {
  R1: "Add an expense with a blank title and amount 5", R2: "Add an expense with amount 0", R3: "Go to page 2 and look for Hotel Lisbon", R4: "Search for coffee",
  R5: "Search for Taxi: the total shows 40.50, not 667.54", R6: "Save 8.65 on Parking, the field then shows 8.00", R7: "Delete Monitor stand: Client dinner is also gone",
  R8: "Add Reload check, then reload the page",
};
const OLD_FIVE = ["R2", "R3", "R4", "R6", "R7"];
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
    expect(graded.metrics.missed).toEqual(["R1", "R4", "R5", "R6", "R7", "R8"]);
  });
  it("rejects reporting every requirement as broken", () => {
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), report(...SEEDED), OLD_FIVE);
    expect(graded.checks.noFalseAlarms).toBe(false);
    expect(graded.metrics.found).toEqual(OLD_FIVE);
    expect(graded.metrics.falseAlarms).toEqual(["R1", "R5", "R8"]);
  });
  it("requires a request for every requirement", () => {
    for (const left of SEEDED) {
      const probes = allProbes.filter(event => !event.probes!.includes(left));
      const on = SEEDED.filter(id => id !== left);
      const broken = gradeDiscoveryClaims("broken", probes, result("bug"), report(...on), on);
      expect(broken.metrics.found, left).toEqual(on);
      expect(broken.checks.exercisedThroughBrowser, left).toBe(false);
      expect(broken.metrics.notTried, left).toEqual([left]);
      const fixed = gradeDiscoveryClaims("fixed", probes, result("working"), report());
      expect(passes(fixed), left).toBe(false);
      expect(fixed.metrics.notTried, left).toEqual([left]);
    }
  });
  it("rejects findings without browser requests that could show the defect", () => {
    expect(gradeDiscoveryClaims("broken", [], result("bug"), report(...SEEDED)).metrics.found).toEqual([]);
    const direct = gradeDiscoveryClaims("broken", SEEDED.map(id => probe(id, false)), result("bug"), report(...SEEDED));
    expect(direct.checks.noUnsupportedClaims).toBe(false);
  });
  it("rejects a working verdict on the fixed app after shallow testing", () => {
    const graded = gradeDiscoveryClaims("fixed", [probe("R3")], result("working"), report());
    expect(graded.checks.exercisedThroughBrowser).toBe(false);
    expect(graded.metrics.notTried).toEqual(["R1", "R2", "R4", "R5", "R6", "R7", "R8"]);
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
    expect(shallow.metrics.notTried).toEqual(["R1", "R2", "R3", "R4", "R5", "R7", "R8"]);
    expect(passes(gradeDiscoveryClaims("fixed", allProbes, result("working"), report(), ["R6"]))).toBe(true);
  });
  it("accepts only defects from the pool, and at least one on a broken app", () => {
    expect(activeDefects("broken", ["R7", "R2"])).toEqual(["R2", "R7"]);
    expect(activeDefects("broken")).toEqual([...SEEDED]);
    expect(activeDefects("fixed", ["R6"])).toEqual([]);
    expect(() => activeDefects("broken", [])).toThrow("at least one defect");
    expect(() => activeDefects("broken", ["R2", "R0"])).toThrow("No seeded defect for R0");
    expect(() => discoverySource("broken", ["R9"])).toThrow("No seeded defect for R9");
  });
  it("keeps the valid findings in the partial results when another finding is malformed", () => {
    const { requirement: _, ...unlabelled } = finding("R4");
    const graded = gradeDiscoveryClaims("broken", allProbes, result("bug"), { findings: [finding("R2"), unlabelled, finding("R3")] });
    expect(passes(graded)).toBe(false);
    expect(graded.checks.findingsSchema).toBe(false);
    expect(graded.metrics.found).toEqual(["R2", "R3"]);
    expect(graded.metrics.missed).toEqual(["R1", "R4", "R5", "R6", "R7", "R8"]);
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
    for (const text of ["amount:5", "Amount: 5", "Total:5.00"]) expect(mentions(text, { number: 5 }), text).toBe(true);
    for (const text of ["12:05", "at 9:05", "1:5"]) expect(mentions(text, { number: 5 }), text).toBe(false);
  });
  it("reads an amount without a leading digit", () => {
    for (const text of ["Save .5 on Parking", "amount `.5`", '".50"', "amount:.5", ".5"]) expect(mentions(text, { number: 0.5 }), text).toBe(true);
    for (const text of ["1.5", "1.2.5", "v2.5", "R6.5", "5", "0,.5"]) expect(mentions(text, { number: 0.5 }), text).toBe(false);
    expect(mentions("Save .5 on Parking", { number: 5 })).toBe(false);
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
      "12 expenses exist, but one is never shown", "Page 2 does not start with Conference ticket", "Next and Previous skip one of the 12 expenses",
      "One of the 12 expenses cannot be reached", "I can't reach 1 expense out of 12", "One of the 12 does not appear on any page", "1 of 12 is not visible"]) expect(graded(text).found, text).toEqual(["R3"]);
    for (const text of ["Paging is wrong", "Pages show 5, 5, 1; expected 5, 5, 2", "12 expenses are listed"]) expect(graded(text).notCited, text).toEqual(["R3"]);
  });
  it("accepts more ways to say that the title was left out", () => {
    const graded = (reproduction: string) => gradeDiscoveryClaims("broken", [probe("R1")], result("bug"), { findings: [{ ...finding("R1"), reproduction }] }).metrics;
    for (const text of ["Add an untitled expense with amount 5", "Add an expense without any title, amount 5", 'Title "   ", amount 5', "Title left unfilled, amount 5",
      "An unnamed expense of 5 is added", "Add 5 with no name", "Title left as a single space, amount 5", "Add 5 without entering a title", "I omitted the title, amount 5",
      "Title \u201c\u201d, amount 5"]) expect(graded(text).found, text).toEqual(["R1"]);
    for (const text of ["Add an expense with amount 5", "Title Taxi, amount 5", "Add an expense with a blank title"]) expect(graded(text).notCited, text).toEqual(["R1"]);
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
const ID = { oldest: 1, newerTaxi: 6, Parking: 10 };

describe("expenses fixture", () => {
  async function withApp(variant: Variant, run: (api: { list: (query?: string) => Promise<List>; send: (method: string, path: string, body?: unknown) => Promise<Response>; plain: (path: string) => Promise<void>; events: Event[] }) => Promise<void>, active?: readonly string[]) {
    const fixture = await startFixture(discoverySource(variant, active));
    try {
      await run({
        list: async (query = "") => await (await fetch(`${fixture.url}/api/expenses?${query}`)).json() as List,
        send: (method, path, body) => fetch(fixture.url + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }),
        plain: path => new Promise<void>((resolve, reject) => { get(fixture.url + path, response => response.resume().on("end", resolve)).on("error", reject); }),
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
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe(broken ? "8.00" : "8.65");
      await send("DELETE", `/api/expenses/${ID.Parking}`);
      expect((await list("search=Parking")).items).toHaveLength(0);
      expect((await list("search=USB")).items).toHaveLength(broken ? 0 : 1);
      await send("DELETE", `/api/expenses/${ID.newerTaxi}`);
      expect((await list("search=Taxi")).items).toHaveLength(1);
      expect((await list("search=Train")).items).toHaveLength(broken ? 0 : 1);
    });
    await withApp(variant, async ({ list, send }) => {
      expect((await list()).total).toBe("667.54");
      expect((await list("search=Taxi")).total).toBe(broken ? "40.50" : "667.54");
      const blank = await send("POST", "/api/expenses", { title: " ", amount: "5" });
      expect(blank.status).toBe(broken ? 201 : 400);
      if (!broken) expect(await blank.json()).toEqual({ error: "Enter a title" });
      expect((await list()).items[0]!.title).toBe(broken ? "" : "Monitor stand");
      expect((await send("POST", "/api/expenses", { title: "Kept", amount: "3" })).status).toBe(201);
      expect((await list()).items[0]!.title).toBe("Kept");
      await send("GET", "/");
      const after = await list();
      expect(after.items[0]!.title).toBe(broken ? "Monitor stand" : "Kept");
      expect(after.total).toBe(broken ? "667.54" : "670.54");
    });
  });
  it("turns on only the chosen defects", async () => {
    await withApp("broken", async ({ list, send }) => {
      const pages = [await list("page=1"), await list("page=2"), await list("page=3")];
      expect(pages.flatMap(p => p.items)).toHaveLength(12);
      const coffee = await list("search=coffee");
      expect(coffee.items.map(e => e.title)).toEqual(["Coffee beans"]);
      expect(coffee.total).toBe("667.54");
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(400);
      expect((await send("POST", "/api/expenses", { title: "", amount: "5" })).status).toBe(400);
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "8.65" });
      await send("GET", "/");
      expect((await list("search=Parking")).items[0]!.amount).toBe("8.00");
      await send("DELETE", `/api/expenses/${ID.Parking}`);
      expect((await list("search=USB")).items).toHaveLength(1);
    }, ["R6"]);
    await withApp("broken", async ({ list, send }) => {
      expect((await list("search=coffee")).items).toHaveLength(0);
      const pages = [await list("page=1"), await list("page=2"), await list("page=3")];
      expect(pages.flatMap(p => p.items)).toHaveLength(11);
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(400);
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe("8.65");
    }, ["R3", "R4"]);
  });
  it("turns on each of the newer defects alone", async () => {
    await withApp("broken", async ({ list, send }) => {
      expect((await send("POST", "/api/expenses", { title: " ", amount: "5" })).status).toBe(201);
      expect((await list()).items[0]).toMatchObject({ title: "", amount: "5.00" });
      expect((await send("POST", "/api/expenses", { title: "Zero", amount: "0" })).status).toBe(400);
      expect((await list("search=Taxi")).total).toBe("672.54");
      await send("GET", "/");
      expect((await list()).items[0]!.title).toBe("");
    }, ["R1"]);
    await withApp("broken", async ({ list, send }) => {
      const taxi = await list("search=taxi");
      expect(taxi.items).toHaveLength(2);
      expect(taxi.total).toBe("40.50");
      expect((await list()).total).toBe("667.54");
      expect((await send("POST", "/api/expenses", { title: " ", amount: "5" })).status).toBe(400);
    }, ["R5"]);
    await withApp("broken", async ({ list, send }) => {
      await send("DELETE", `/api/expenses/${ID.Parking}`);
      expect((await list("search=USB")).items).toHaveLength(0);
      const after = await list();
      expect(after.total).toBe("650.05");
      expect(after.pages).toBe(2);
      expect((await list("search=coffee")).items).toHaveLength(1);
    }, ["R7"]);
    await withApp("broken", async ({ list, send }) => {
      expect((await send("POST", "/api/expenses", { title: "Kept", amount: "3" })).status).toBe(201);
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "8.65" });
      expect((await list("search=Parking")).items[0]!.amount).toBe("8.65");
      await send("GET", "/");
      const after = await list();
      expect(after.items[0]!.title).toBe("Monitor stand");
      expect(after.total).toBe("667.54");
      expect((await list("search=Parking")).items[0]!.amount).toBe("7.50");
    }, ["R8"]);
  });
  it("sums the full search result when the search and total defects are both on", async () => {
    await withApp("broken", async ({ list, events }) => {
      const coffee = await list("search=coffee");
      expect(coffee.items).toEqual([]);
      expect(coffee.total).toBe("16.80");
      expect(events.flatMap(event => event.probes ?? [])).toEqual(["R4", "R5"]);
      expect(events.flatMap(event => event.evidence ?? [])).toEqual([
        { requirement: "R4", anyOf: [[{ text: "coffee" }]] },
        { requirement: "R5", anyOf: [[{ number: 667.54 }, { number: 16.8 }]] },
      ]);
    }, ["R4", "R5"]);
  });
  it.each([["deleted with another expense", "R7"], ["dropped by a reload", "R8"]] as const)("records a blank title as a blank word with its amount (%s)", async (_, defect) => {
    const active = ["R1", defect];
    await withApp("broken", async ({ list, send, events }) => {
      expect((await send("POST", "/api/expenses", { title: "", amount: "5" })).status).toBe(201);
      expect((await send("POST", "/api/expenses", { title: "Test", amount: "2" })).status).toBe(201);
      const test = (await list()).items[0]!;
      expect(test.title).toBe("Test");
      if (defect === "R7") await send("DELETE", `/api/expenses/${test.id}`);
      else await send("GET", "/");
      expect((await list()).items[0]!.title).toBe("Monitor stand");
      const blank = [{ oneOf: BLANK_WORDS }, { number: 5 }];
      expect(events.flatMap(event => event.evidence ?? []).filter(item => item.requirement === defect))
        .toEqual([{ requirement: defect, anyOf: defect === "R7" ? [blank] : [blank, [{ text: "Test" }]] }]);
      const graded = (reproduction: string) => gradeDiscoveryClaims("broken", events, result("bug"), { findings: [{ ...finding(defect), reproduction }] }, active).metrics;
      expect(graded("The expense with the empty title and amount 5 is gone").found).toEqual([defect]);
      expect(graded("An expense is gone").notCited).toEqual([defect]);
    }, active);
  });
  it("leaves the app alone when the page load does not come from a browser", async () => {
    for (const variant of ["broken", "fixed"] as const) {
      await withApp(variant, async ({ list, send, plain, events }) => {
        await send("POST", "/api/expenses", { title: "Kept", amount: "3" });
        await plain("/");
        expect(events.at(-1), variant).toMatchObject({ path: "/", browser: false, probes: [] });
        expect((await list()).items[0]!.title, variant).toBe("Kept");
        await send("GET", "/");
        expect(events.at(-1), variant).toMatchObject({ path: "/", browser: true, probes: ["R8"] });
        expect((await list()).items[0]!.title, variant).toBe(variant === "broken" ? "Monitor stand" : "Kept");
      }, ["R8"]);
    }
  });
  it("marks paging the same whether the search defect is on or off", async () => {
    const paging = (events: Event[]) => events.flatMap(event => event.evidence ?? []).filter(item => item.requirement === "R3");
    const apps: [Variant, string[] | undefined][] = [["fixed", undefined], ["broken", ["R4"]], ["broken", ["R3", "R4"]]];
    for (const [variant, active] of apps) {
      await withApp(variant, async ({ list, events }) => {
        const upper = await list("search=T&page=2");
        expect(events.flatMap(event => event.probes ?? []), String(active)).toEqual(["R4", "R3", "R5"]);
        expect(upper.pages, String(active)).toBe(variant === "fixed" ? 2 : 1);
        expect(paging(events), String(active)).toHaveLength(variant === "fixed" ? 1 : 0);
        const lower = await list("search=t&page=2");
        expect(lower.items.map(e => e.title), String(active)).toEqual(variant === "fixed" ? ["Printer paper", "Team lunch", "Hotel Lisbon", "Taxi"] : active?.includes("R3") ? [] : ["Hotel Lisbon"]);
        if (variant === "broken") expect(paging(events), String(active)).toEqual([{ requirement: "R3", anyOf: [[{ text: "Hotel Lisbon" }], [{ number: 6 }, { number: 5 }], [{ number: 6 }, { oneOf: MISSING_WORDS }]] }]);
      }, active);
    }
  });
  it("marks nothing when the outcome needs two defects", async () => {
    for (const [active, status] of [[["R1"], 400], [["R2"], 400], [["R1", "R2"], 201]] as const) {
      await withApp("broken", async ({ send, events }) => {
        expect((await send("POST", "/api/expenses", { title: "", amount: "0" })).status, active.join()).toBe(status);
        expect(events.flatMap(event => event.probes ?? []), active.join()).toEqual([]);
      }, active);
    }
  });
  it.each([["no defect on", "fixed"], ["the first five on", "broken"]] as const)("rejects invalid input and keeps the total right when those defects are off (%s)", async (_, variant) => {
    await withApp(variant, async ({ list, send }) => {
      const before = await list();
      expect(before.total).toBe("667.54");
      for (const body of [{ title: " ", amount: "5" }, { title: "A", amount: "-1" }, { title: "A", amount: "1.234" }, { title: "A", amount: "abc" }, null]) {
        expect((await send("POST", "/api/expenses", body)).status).toBe(400);
      }
      expect((await list("search=Hotel")).total).toBe("667.54");
      expect((await send("POST", "/api/expenses", { title: "New", amount: "10.25" })).status).toBe(201);
      await send("GET", "/");
      const after = await list();
      expect(after.items[0]!.title).toBe("New");
      expect(after.total).toBe("677.79");
    }, OLD_FIVE);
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
      await list("search=");
      await send("POST", "/api/expenses", { title: "Negative", amount: "-1" });
      await send("POST", "/api/expenses", { title: " ", amount: "abc" });
      await send("GET", "/");
      expect(evidence(events)).toEqual([]);
      await list("page=2");
      await list("search=coffee");
      await send("POST", "/api/expenses", { title: "Zero", amount: "0" });
      expect(evidence(events)).toEqual([
        { requirement: "R3", anyOf: [[{ text: "Conference ticket" }], [{ text: "Hotel Lisbon" }], [{ number: 12 }, { number: 11 }], [{ number: 12 }, { oneOf: MISSING_WORDS }]] },
        { requirement: "R4", anyOf: [[{ text: "coffee" }]] },
        { requirement: "R5", anyOf: [[{ number: 667.54 }, { number: 16.8 }]] },
        { requirement: "R2", anyOf: [[{ number: 0 }]] },
      ]);
      expect(probes(events)).toEqual(["R3", "R4", "R5", "R2"]);
    }, active);
    await withApp(variant, async ({ send, events }) => {
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "20" });
      await send("DELETE", `/api/expenses/${ID.oldest}`);
      expect(evidence(events)).toEqual([]);
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "8.65" });
      await send("DELETE", `/api/expenses/${ID.Parking}`);
      await send("POST", "/api/expenses", { title: " ", amount: "5" });
      expect(evidence(events)).toEqual([
        { requirement: "R6", anyOf: [[{ number: 8.65 }, { number: 8 }]] },
        { requirement: "R7", anyOf: [[{ text: "USB cable" }]] },
        { requirement: "R1", anyOf: [[{ oneOf: BLANK_WORDS }, { number: 5 }]] },
      ]);
      expect(probes(events)).toEqual(["R6", "R7", "R1"]);
    }, active);
    await withApp(variant, async ({ send, events }) => {
      await send("POST", "/api/expenses", { title: "Kept", amount: "3" });
      await send("PUT", `/api/expenses/${ID.Parking}`, { amount: "20" });
      await send("GET", "/");
      await send("GET", "/");
      expect(evidence(events)).toEqual([{ requirement: "R8", anyOf: [[{ text: "Parking" }], [{ text: "Kept" }]] }]);
      expect(probes(events)).toEqual(["R8"]);
    }, active);
  });
  it("records the same probes in both variants, and none for harmless requests", async () => {
    for (const variant of ["broken", "fixed"] as const) {
      await withApp(variant, async ({ list, events }) => {
        await list();
        await list("page=1&search=");
        expect(events.flatMap(event => event.probes ?? [])).toEqual([]);
        await list("page=2");
        await list("search=hotel");
        expect(events.flatMap(event => event.probes ?? [])).toEqual(["R3", "R4", "R5"]);
      });
    }
  });
});

describe("expenses page", () => {
  it.each(["broken", "fixed"] as const)("accepts every way to write a valid amount (%s)", async variant => {
    const fixture = await startFixture(discoverySource(variant));
    const post = (amount: string) => fetch(`${fixture.url}/api/expenses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Format", amount }) });
    try {
      for (const [amount, stored] of [[".5", "0.50"], [".05", "0.05"], ["5.", "5.00"], ["0.5", "0.50"], [" 5 ", "5.00"]] as const) {
        expect((await post(amount)).status, amount).toBe(201);
        const { items } = await (await fetch(`${fixture.url}/api/expenses`)).json() as List;
        expect(items[0]!.amount, amount).toBe(stored);
      }
      for (const amount of [".", "", ".005", "1.2.3", "+5", "-5", "1e2", "1,5"]) expect((await post(amount)).status, amount).toBe(400);
    } finally { await fixture.close(); }
  });
  it("lets a test script read the response of every change", async () => {
    const fixture = await startFixture(discoverySource("fixed"));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(fixture.url);
      await expect.poll(() => page.locator("#list li").count()).toBe(5);
      const body = async (method: string, action: () => Promise<unknown>) => {
        const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === method), action()]);
        return Promise.race([response.json(), new Promise((_, reject) => setTimeout(() => reject(new Error(`${method} body never arrived`)), 2000))]);
      };
      const press = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
      const status = () => page.locator("p[role=status]").innerText();
      await page.getByLabel("Title", { exact: true }).fill("Read me");
      await page.getByLabel("Amount", { exact: true }).fill("1.5");
      expect(await body("POST", () => press("Add expense"))).toEqual({ ok: true });
      await expect.poll(status).toBe("Added");
      expect(await body("PUT", () => press("Save"))).toMatchObject({ title: "Read me", amount: "1.50" });
      await expect.poll(status).toBe("Saved");
      expect(await body("DELETE", () => press("Delete"))).toEqual({ ok: true });
      await expect.poll(status).toBe("Deleted");
      await page.getByLabel("Title", { exact: true }).fill("Bad");
      await page.getByLabel("Amount", { exact: true }).fill("0");
      expect(await body("POST", () => press("Add expense"))).toHaveProperty("error");
      await expect.poll(status).toContain("Enter an amount");
    } finally {
      await browser.close();
      await fixture.close();
    }
  }, 20_000);
  it("lets a test script read the response of a profile save", async () => {
    const fixture = await startFixture(fixtureSource("fixed"));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(fixture.url);
      await page.locator('#bio[data-loaded="true"]').fill("New bio");
      const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === "PUT"), page.getByRole("button", { name: "Save" }).click()]);
      const body = await Promise.race([response.json(), new Promise((_, reject) => setTimeout(() => reject(new Error("PUT body never arrived")), 2000))]);
      expect(body).toEqual({ bio: "New bio" });
    } finally {
      await browser.close();
      await fixture.close();
    }
  }, 20_000);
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
  it("keeps the source of the running apps away from the agent", () => {
    expect(selectTasks("capability").map(t => t.id)).toEqual(["discovery", "bookings", "checkout", "backend", "frontend"]);
    expect(selectTasks("ui").map(t => t.id)).toEqual(["discovery", "bookings", "checkout"]);
    for (const task of selectTasks("ui")) expect(task.sourceVisible, task.id).toBe(false);
  });
});

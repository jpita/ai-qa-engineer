import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKEND_TEMPLATE, backendReview } from "../scripts/evals/backend-fixture.js";
import { SEEDED } from "../scripts/evals/discovery-fixture.js";
import { FRONTEND_HTML, FRONTEND_TEMPLATE, frontendReview } from "../scripts/evals/frontend-fixture.js";
import { gradeReviewClaims } from "../scripts/evals/review-grade.js";
import { selectTasks } from "../scripts/evals/tasks.js";

const cases = [["none", []], ...SEEDED.map(id => [id, [id]]), ["all", [...SEEDED]]] as [string, string[]][];
const code = (render: typeof backendReview, active: string[]) => render(active.length ? "broken" : "fixed", active.length ? active : undefined).source;

// Runs one check for each requirement on the real code. Each returns true when it is met.
type Check = () => Promise<boolean>;
const broken = async (checks: Record<string, Check>) => {
  const failed: string[] = [];
  for (const [id, check] of Object.entries(checks)) if (!await check()) failed.push(id);
  return failed;
};

async function library(source: string, options: { copies?: number; pay?: () => Promise<void> } = {}) {
  const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${crypto.randomUUID()}`);
  let day = "2027-03-01";
  const ids = Array.from({ length: 13 }, (_, i) => `m${i}`);
  const { handle } = module.createLibrary({
    members: [...ids.map(id => ({ id, role: "member" })), { id: "desk", role: "staff" }],
    books: Array.from({ length: 8 }, (_, i) => ({ id: `b${i}`, title: `Book ${i}`, copies: options.copies ?? 1 })),
    today: () => day, pay: options.pay ?? (async () => {}), audit: () => new Promise(done => setTimeout(done, 1)),
  });
  return { setDay: (value: string) => { day = value; }, call: async (user: string, request: string) => {
    const [method, path] = request.split(" ");
    return handle(user, method, path) as Promise<{ status: number; data: any }>;
  } };
}

describe("backend review code", () => {
  it.each(cases)("breaks only the requirement of its defect (%s)", async (_, active) => {
    const source = code(backendReview, active);
    const failed = await broken({
      R1: async () => {
        const { call } = await library(source);
        for (let i = 0; i < 5; i++) await call("m1", `POST /books/b${i}/loans`);
        if ((await call("m1", "POST /books/b5/loans")).status !== 409) return false;
        await call("m1", "POST /loans/1/return");
        return (await call("m1", "POST /books/b5/loans")).status === 200;
      },
      R2: async () => {
        const { call, setDay } = await library(source);
        await call("m1", "POST /books/b0/loans");
        setDay("2027-03-10");
        return (await call("m1", "POST /loans/1/renewals")).data.due === "2027-04-12";
      },
      R3: async () => {
        const { call } = await library(source);
        await call("m1", "POST /books/b0/loans");
        const { ticket } = (await call("m2", "POST /books/b0/reservations")).data;
        if ((await call("m1", "POST /loans/1/renewals")).status !== 409) return false;
        await call("m2", `DELETE /reservations/${ticket}`);
        return (await call("m1", "POST /loans/1/renewals")).status === 200;
      },
      R4: async () => {
        const { call, setDay } = await library(source);
        await call("m1", "POST /books/b0/loans");
        await call("m1", "POST /books/b1/loans");
        setDay("2027-03-24");
        if ((await call("m1", "GET /members/m1")).data.owed !== 80) return false;
        setDay("2027-12-01");
        return (await call("m1", "GET /members/m1")).data.owed === 2000;
      },
      R5: async () => {
        const { call } = await library(source);
        await call("m0", "POST /books/b0/loans");
        for (let i = 1; i <= 8; i++) await call(`m${i}`, "POST /books/b1/reservations");
        for (const member of ["m9", "m10"]) await call(member, "POST /books/b0/reservations");
        await call("m0", "POST /loans/1/return");
        return (await call("m9", "POST /books/b0/loans")).status === 200;
      },
      R6: async () => {
        const { call } = await library(source);
        await call("m1", "POST /books/b0/loans");
        if ((await call("desk", "GET /loans/1")).status !== 200 || (await call("m1", "GET /loans/1")).status !== 200) return false;
        return (await call("m2", "GET /loans/1")).status === 403 && (await call("m2", "GET /members/m1")).status === 403;
      },
      R7: async () => {
        const { call } = await library(source, { copies: 1 });
        const answers = await Promise.all(["m1", "m2"].map(member => call(member, "POST /books/b0/loans")));
        return answers.filter(answer => answer.status === 200).length === 1;
      },
      R8: async () => {
        let works = false;
        const { call, setDay } = await library(source, { pay: async () => { if (!works) throw new Error("No"); } });
        await call("m1", "POST /books/b0/loans");
        setDay("2027-03-25");
        await call("m1", "POST /loans/1/return");
        if ((await call("m1", "POST /fines/payments")).status !== 402 || (await call("m1", "GET /members/m1")).data.owed !== 60) return false;
        works = true;
        return (await call("m1", "POST /fines/payments")).data.paid === 60 && (await call("m1", "GET /members/m1")).data.owed === 0;
      },
    });
    expect(failed).toEqual(active);
  });
});

describe("frontend review code", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(async () => { await browser.close(); });

  // A stand-in for the server: `calls` holds each request until the check answers it.
  async function open(source: string, run: (page: Page) => Promise<boolean>) {
    const context = await browser.newContext({ timezoneId: "America/Fortaleza" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(2_000);
      await page.clock.install({ time: new Date("2027-03-01T12:00:00-03:00") });
      await page.setContent(FRONTEND_HTML.replace(/<script.*/, ""));
      await page.evaluate(() => {
        const w = window as any;
        w.calls = [];
        w.fetch = (path: string, init?: { body: string }) => new Promise(done => w.calls.push({ path, body: init?.body, answer: (data: unknown, ok = true) => done({ ok, json: async () => data }) }));
        w.list = (...ids: number[]) => ({ pages: 3, items: ids.map(id => ({ id, title: `Book ${id}`, member: "Ana", due: "2027-03-01", notes: ["<b>bold</b>"] })) });
      });
      await page.addScriptTag({ content: source, type: "module" });
      await page.waitForFunction(() => (window as any).calls.length === 1);
      await page.evaluate(() => { const w = window as any; w.calls[0].answer(w.list(1, 2)); });
      await page.getByText("Book 2").waitFor();
      return await run(page);
    } finally { await context.close(); }
  }
  // Answers a request, the last one unless `at` says another, and lets the page handle it.
  const answer = (page: Page, data: string, ok = true, at = -1) => page.evaluate(async ([data, ok, at]) => {
    const w = window as any;
    w.calls.at(at).answer(data.startsWith("list") ? w.list(...JSON.parse(`[${data.slice(5)}]`)) : JSON.parse(data), ok);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }, [data, ok, at] as const);
  const calls = (page: Page) => page.evaluate(() => (window as any).calls.map(({ path, body }: any) => ({ path, body }))) as Promise<{ path: string; body?: string }[]>;

  it.each(cases)("breaks only the requirement of its defect (%s)", async (_, active) => {
    const source = code(frontendReview, active);
    const failed = await broken({
      R1: () => open(source, async page => {
        await page.getByRole("button", { name: "Next" }).click();
        await page.getByLabel("Filter").selectOption("late");
        await answer(page, "list 5", true, -1);
        await answer(page, "list 6", true, -2);
        return await page.locator("#loans strong").innerText() === "Book 5";
      }),
      R2: () => open(source, async page => {
        await page.getByRole("button", { name: "Notes (1)" }).first().click();
        return await page.locator("#loans ul").innerText() === "<b>bold</b>";
      }),
      R3: () => open(source, async page => {
        await page.getByLabel("Select Book 1").check();
        const button = page.locator("#return");
        await button.click();
        if (await button.isEnabled()) return false;
        await answer(page, '{"error":"No"}', false);
        return button.isEnabled();
      }),
      R4: () => open(source, async page => {
        await page.getByRole("button", { name: "Notes (1)" }).first().click();
        const note = page.getByLabel("Note for Book 1");
        await note.fill("Torn page");
        await page.getByRole("button", { name: "Save note" }).click();
        await answer(page, '{"error":"Too long"}', false);
        return await note.inputValue() === "Torn page" && await page.locator("#message").innerText() === "Too long";
      }),
      R5: () => open(source, async page => (await page.locator("#loans li").first().innerText()).includes("Due 1 March 2027") && !(await page.locator("#loans").innerText()).includes("(late)")),
      R6: () => open(source, async page => {
        await page.getByRole("button", { name: "Next" }).click();
        await answer(page, "list 3");
        await page.getByLabel("Filter").selectOption("late");
        return (await calls(page)).at(-1)!.path.endsWith("page=1");
      }),
      R7: () => open(source, async page => {
        await page.getByLabel("Select Book 1").check();
        await page.getByRole("button", { name: "Next" }).click();
        await answer(page, "list 3");
        await page.getByLabel("Select Book 3").check();
        await page.locator("#return").click();
        return (await calls(page)).at(-1)!.body === '{"ids":[3]}';
      }),
      R8: () => open(source, async page => {
        await page.getByLabel("Refresh every 30 seconds").check();
        await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
        await page.clock.runFor(30_000);
        const once = (await calls(page)).length === 2;
        await page.getByLabel("Refresh every 30 seconds").uncheck();
        await page.clock.runFor(60_000);
        return once && (await calls(page)).length === 2;
      }),
    });
    expect(failed).toEqual(active);
  }, 60_000);
  it("keeps one note form for each loan and empties it after a save", async () => {
    await open(code(frontendReview, []), async page => {
      await page.getByRole("button", { name: "Notes (1)" }).first().click();
      const note = page.getByLabel("Note for Book 1"), save = page.getByRole("button", { name: "Save note" });
      await note.fill("Torn page");
      await save.click();
      await page.getByRole("button", { name: "Next" }).click();
      await answer(page, "list 1,2");
      expect(await note.inputValue()).toBe("Torn page");
      expect(await save.isDisabled()).toBe(true);
      await answer(page, "{}", true, -2);
      expect(await note.inputValue()).toBe("");
      expect(await save.isEnabled()).toBe(true);
      return true;
    });
  });
});

describe.each([["backend", backendReview, BACKEND_TEMPLATE], ["frontend", frontendReview, FRONTEND_TEMPLATE]] as const)("%s review grader", (id, render, template) => {
  const task = selectTasks(id)[0]!;
  const finding = (requirement: string, line: number) => ({ requirement, line, title: "Wrong", feature: "Loans", endpoint: "file", severity: "medium", reproduction: "Case", observed: "A", expected: "B" });
  const result = (verdict: string) => ({ verdict, summary: "Read the code" });
  it("has one defect for each requirement, and no marks in the code", () => {
    expect([...template.matchAll(/\/\/<(R\d)/g)].map(match => match[1]).sort()).toEqual([...SEEDED]);
    for (const variant of ["broken", "fixed"] as const) {
      expect(render(variant).source).not.toMatch(/\/\/[<>()|]|R\d|defect|seeded/i);
      expect(new Set(render(variant).places.map(place => place.requirement)).size).toBe(8);
    }
  });
  it.each(cases)("accepts the scripted reference (%s)", async (_, active) => {
    const directory = await mkdtemp(join(tmpdir(), "qa-review-"));
    const variant = active.length ? "broken" : "fixed";
    try {
      await writeFile(join(directory, id === "backend" ? "server.mjs" : "page.js"), code(render, active));
      await task.runReference("", directory);
      const graded = await (task.grade as any)(variant, [], directory, active);
      expect(graded.metrics).toMatchObject({ found: active, missed: [], falseAlarms: [], notCited: [], malformed: 0 });
      expect(graded.passed).toBe(true);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it("rejects a wrong place, a false alarm and a finding without a line", () => {
    const place = render("broken", ["R4"]).places.find(item => item.requirement === "R4")!;
    const grade = (...findings: unknown[]) => gradeReviewClaims(render, "broken", result("bug"), { findings }, ["R4"]);
    expect(grade(finding("R4", place.from)).metrics.found).toEqual(["R4"]);
    expect(grade(finding("R4", place.to + 1)).metrics).toMatchObject({ found: [], missed: ["R4"], notCited: ["R4"] });
    expect(grade(finding("R4", place.to), finding("R5", 50)).metrics).toMatchObject({ found: ["R4"], falseAlarms: ["R5"] });
    const { line: _, ...without } = finding("R4", 1);
    expect(grade(without).metrics).toMatchObject({ found: [], malformed: 1 });
    expect(Object.values(gradeReviewClaims(render, "fixed", result("working"), { findings: [] }).checks).every(Boolean)).toBe(true);
    expect(gradeReviewClaims(render, "fixed", result("bug"), { findings: [finding("R1", 1)] }).checks.noFalseAlarms).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bookingsSource } from "../scripts/evals/bookings-fixture.js";
import { checkoutSource } from "../scripts/evals/checkout-fixture.js";
import { SEEDED } from "../scripts/evals/discovery-fixture.js";
import { gradeDiscoveryClaims } from "../scripts/evals/discovery-grade.js";
import { startFixture, type Event, type Variant } from "../scripts/evals/fixture.js";
import { selectTasks } from "../scripts/evals/tasks.js";

type Send = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>;
async function withApp(source: string, run: (send: Send, probes: () => string[], events: Event[]) => Promise<void>) {
  const fixture = await startFixture(source);
  try {
    await run(async (method, path, body) => {
      const response = await fetch(fixture.url + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }, () => [...new Set(fixture.events.flatMap(event => event.probes ?? []))].sort(), fixture.events);
  } finally { await fixture.close(); }
}
const slot = (room: string, date: string, start: string, end: string, organiser = "Test", more = {}) => ({ room, date, start, end, organiser, people: 1, weeks: 1, ...more });

describe.each(["bookings", "checkout"])("scripted reference of %s", id => {
  const task = selectTasks(id)[0]!;
  // One browser run per app: every defect alone, all together, and none.
  const apps: [string, Variant, readonly string[]][] = [...SEEDED.map(defect => [defect, "broken", [defect]] as [string, Variant, string[]]), ["all", "broken", SEEDED], ["none", "fixed", SEEDED]];
  it.concurrent.each(apps)("finds exactly the seeded defects (%s)", async (_, variant, active) => {
    const directory = await mkdtemp(join(tmpdir(), "qa-seeded-"));
    const fixture = await startFixture((task.source as typeof bookingsSource)(variant, active));
    try {
      await task.runReference(fixture.url, directory);
      const graded = await (task.grade as any)(variant, fixture.events, directory, active);
      expect(graded.metrics).toMatchObject({ found: variant === "fixed" ? [] : [...active], missed: [], falseAlarms: [], notCited: [], notTried: [], malformed: 0 });
      expect(graded.passed).toBe(true);
      if (variant === "broken") {
        const { findings } = JSON.parse(await readFile(join(directory, "findings.json"), "utf8"));
        const vague = findings.map((finding: object) => ({ ...finding, reproduction: "Use the app", expected: "Right", observed: "Wrong" }));
        const result = { verdict: "bug", summary: "Vague", screenshot: "evidence.png" };
        expect(gradeDiscoveryClaims(variant, fixture.events, result, { findings: vague }, active).metrics.found).toEqual([]);
      }
    } finally { await fixture.close(); await rm(directory, { recursive: true, force: true }); }
  }, 60_000);
});

describe("bookings fixture", () => {
  it("shows no defect to a plain walk through the app", async () => {
    await withApp(bookingsSource("broken"), async (send, probes) => {
      expect((await send("GET", "/api/bookings?date=2027-03-01")).data.booked).toEqual([{ room: "Oak", time: "2 h 30 min" }, { room: "Elm", time: "1 h 0 min" }, { room: "Pine", time: "0 h 0 min" }]);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-02", "09:00", "10:00", "Test", { weeks: 2 }))).status).toBe(201);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-02", "09:30", "10:30"))).status).toBe(400);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-02", "10:00", "11:00"))).status).toBe(201);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-02", "12:00", "13:00", "Test", { people: 5 }))).status).toBe(400);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-02", "12:00", "17:00"))).status).toBe(400);
      expect((await send("PUT", "/api/bookings/1", slot("Pine", "2027-03-02", "09:00", "10:00"))).status).toBe(200);
      expect((await send("DELETE", "/api/bookings/2")).status).toBe(200);
      expect((await send("GET", "/api/bookings?search=marta")).data.items).toHaveLength(2);
      expect(probes()).toEqual([]);
    });
  });
  it("refuses only what the requirements refuse in the fixed app", async () => {
    await withApp(bookingsSource("fixed"), async send => {
      const post = async (...args: Parameters<typeof slot>) => (await send("POST", "/api/bookings", slot(...args))).status;
      const date = "2027-05-03";
      expect(await post("Oak", date, "09:00", "09:15")).toBe(201);
      expect(await post("Oak", date, "09:15", "09:29")).toBe(400);
      expect(await post("Oak", date, "10:00", "14:00")).toBe(201);
      expect(await post("Oak", date, "14:00", "18:01")).toBe(400);
      expect(await post("Oak", date, "20:00", "19:00")).toBe(400);
      expect(await post("Elm", date, "09:00", "10:00", "Full", { people: 8, weeks: 8 })).toBe(201);
      for (const more of [{ people: 0 }, { people: 9 }, { people: 1.5 }, { weeks: 0 }, { weeks: 9 }]) expect(await post("Elm", date, "11:00", "12:00", "Test", more), JSON.stringify(more)).toBe(400);
      expect((await send("GET", "/api/bookings?search=full")).data.items.map((b: any) => b.date)).toEqual(["2027-05-03", "2027-05-10", "2027-05-17", "2027-05-24", "2027-05-31", "2027-06-07", "2027-06-14", "2027-06-21"]);
      expect(await post("Elm", "2027-04-26", "09:30", "10:30", "Clash", { weeks: 2 })).toBe(400);
      expect((await send("GET", "/api/bookings?search=clash")).data.items).toEqual([]);
    });
  });
  it("marks nothing when a second rule refuses the booking too", async () => {
    await withApp(bookingsSource("fixed"), async (send, probes) => {
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-05-03", "08:00", "12:00", "Test", { people: 5 }))).status).toBe(400);
      expect((await send("POST", "/api/bookings", slot("Oak", "2027-03-01", "08:30", "13:00"))).status).toBe(400);
      expect(probes()).toEqual([]);
    });
  });
  it("accepts dates, times and lengths in the usual ways of writing", async () => {
    await withApp(bookingsSource("broken", ["R3", "R6"]), async (send, _, events) => {
      await send("POST", "/api/bookings", slot("Pine", "2027-02-23", "14:00", "14:45", "Series", { weeks: 2 }));
      await send("GET", "/api/bookings?date=2027-02-23");
      const found = (requirement: string, observed: string) => gradeDiscoveryClaims("broken", events, {}, { findings: [{ requirement, title: "Wrong", feature: "Bookings", endpoint: "/", severity: "medium", reproduction: "Steps", expected: "Other", observed }] }, ["R3", "R6"]).metrics.found;
      for (const text of ["2027-02-23 is kept", "23 February is kept", "Feb 23 is kept", "2 weeks from 14:00"]) expect(found("R3", text), text).toEqual(["R3"]);
      expect(found("R3", "The series is kept")).toEqual([]);
      for (const text of ["Pine: 0 h 30 min", "0h 30m", "30 minutes", "0.5 h"]) expect(found("R6", text), text).toEqual(["R6"]);
      expect(found("R6", "Pine: 0 h 45 min")).toEqual([]);
    });
  });
});

describe("checkout fixture", () => {
  const add = (send: Send, name: string, quantity: unknown) => send("POST", "/api/basket", { name, quantity });
  const shop = async (send: Send) => (await send("GET", "/api/shop")).data;
  it("shows no defect to a plain purchase", async () => {
    await withApp(checkoutSource("broken"), async (send, probes) => {
      expect((await shop(send)).total).toBe("0.00");
      await add(send, "Green tea", 3);
      await add(send, "Teapot", 1);
      expect(await shop(send)).toMatchObject({ goods: "33.20", discount: "0.00", delivery: "4.95", total: "38.15" });
      await send("POST", "/api/coupon", { code: "FIVE" });
      expect(await shop(send)).toMatchObject({ discount: "5.00", total: "33.15" });
      await send("DELETE", "/api/basket", { name: "Teapot" });
      await send("POST", "/api/undo");
      await send("POST", "/api/coupon", { code: "TENOFF" });
      expect(await shop(send)).toMatchObject({ coupon: "TENOFF", discount: "3.32" });
      expect(probes()).toEqual([]);
    });
  });
  it("follows the price rules at their limits in the fixed app", async () => {
    await withApp(checkoutSource("fixed"), async send => {
      for (const quantity of [0, -1, 1.5, "", "two", 5]) expect((await add(send, "Teapot", quantity)).status, String(quantity)).toBe(400);
      await send("POST", "/api/coupon", { code: "FIVE" });
      await add(send, "Teapot", 1);
      expect(await shop(send)).toMatchObject({ coupon: "FIVE", discount: "0.00", total: "29.45" });
      await add(send, "Teapot", 1);
      expect(await shop(send)).toMatchObject({ goods: "49.00", discount: "5.00", delivery: "4.95", total: "48.95" });
      await add(send, "Honey", 1);
      expect(await shop(send)).toMatchObject({ goods: "55.15", delivery: "0.00", total: "50.15" });
      await send("DELETE", "/api/basket", { name: "Honey" });
      await send("DELETE", "/api/basket", { name: "Teapot" });
      expect(await shop(send)).toMatchObject({ coupon: "FIVE", discount: "0.00", total: "0.00", undo: true });
      await send("POST", "/api/undo");
      const back = await shop(send);
      expect(back).toMatchObject({ goods: "49.00", undo: false });
      expect(back.lines).toMatchObject([{ name: "Teapot", quantity: 2 }]);
      expect((await send("POST", "/api/coupon", { code: "five" })).status).toBe(400);
      expect((await send("POST", "/api/order")).status).toBe(200);
      const after = await shop(send);
      expect(after).toMatchObject({ lines: [], coupon: "", undo: false, total: "0.00" });
      expect(after.products.find((p: any) => p.name === "Teapot").stock).toBe(2);
    });
  });
});

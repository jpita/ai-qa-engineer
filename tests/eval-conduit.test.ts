import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { gradeConduit, matchKnownBugs, toMarkdown } from "../scripts/evals/conduit-grade.js";
import { FindingsSchema, type Finding } from "../scripts/types.js";

const read = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, "../examples/conduit", name), "utf8")) as unknown;
const example = FindingsSchema.parse(read("findings.json"));
const make = (endpoint: string, title: string, observed: string): Finding =>
  ({ endpoint, title, observed, feature: "Feature", severity: "medium", reproduction: "Steps", expected: "It works" });

describe("Conduit scoring", () => {
  it("matches each published finding to exactly its own known bug", () => {
    expect(example.findings.map(matchKnownBugs)).toEqual([["password-wiped"], ["missing-tags-crash"], ["duplicate-username"], ["duplicate-slug"], ["tag-edit-ignored"],
      ["short-tag-dropped"], ["favorited-unknown-user"], ["bad-limit"], ["malformed-token"], ["self-follow"], ["signup-format"]]);
  });
  it.each([
    ["password-wiped", make("PUT /api/user", "Saving my bio with an empty password field locks me out", "Login with the old password returns 422")],
    ["duplicate-username", make("POST /api/users", "Signup allows a username that is already taken", "Second account created with 201")],
    ["duplicate-slug", make("PUT /api/articles/:slug", "Changing a title to that of another article gives both the same URL", "Two articles share one slug")],
    ["tag-edit-ignored", make("PUT /api/articles/:slug", "Changes to tags are ignored on update", "The old tags are still displayed")],
    ["short-tag-dropped", make("POST /api/articles", "Two-letter tag is lost on a new article", "Only the longer tag is stored")],
    ["bad-limit", make("GET /api/articles", "limit=abc returns 500", "SQL error in the response")],
  ] as const)("recognizes %s in other words", (id, finding) => {
    expect(matchKnownBugs(finding)).toEqual([id]);
  });
  it.each([
    make("PUT /api/user", "Settings accepts a one-character password", "The password was changed to x"),
    make("POST /api/articles/:slug/comments", "Comment button stays disabled", "Nothing happens on click"),
    make("DELETE /api/articles/:slug", "Deleted article stays on the home page", "The card is still visible until a reload"),
  ])("leaves an unknown finding for review", finding => {
    const score = gradeConduit({ findings: { findings: [finding] } });
    expect(score.found).toEqual([]);
    expect(score.review).toEqual([finding.title]);
  });
  it("scores recall, missed bugs, routes and regression tests", () => {
    const [password, tags] = example.findings;
    const score = gradeConduit({
      findings: { findings: [{ ...password, caseId: "settings-01" }, { ...tags, caseId: "article-02" }] },
      coverage: { coverage: [{ route: "GET /api/articles/{slug}", feature: "Article", cases: [], result: "ok" }, { route: "GET /api/tags", feature: "Tags", cases: [], result: "could not test: no data" }] },
      results: [{ caseId: "settings-01", status: "failed" }, { caseId: "article-02", status: "passed" }],
    });
    expect(score.recall).toBeCloseTo(2 / 9);
    expect(score.missed).toHaveLength(7);
    expect(score.foundWithFailingTest).toEqual(["password-wiped"]);
    expect(score.routes.tested).toBe(1);
    expect(score.routes.missing).toContain("GET /api/tags");
    expect(toMarkdown(score)).toContain("Known bugs found: 2 of 9 (22%)");
  });
  it("does not count debatable findings as missed or as false alarms", () => {
    const score = gradeConduit({ findings: example, coverage: read("coverage.json") });
    expect(score.recall).toBe(1);
    expect(score.optionalFound).toEqual(["self-follow", "signup-format"]);
    expect(score.review).toEqual([]);
    expect(score.routes.missing).toEqual([]);
  });
  it("rejects a run without findings", () => {
    expect(() => gradeConduit({ findings: undefined })).toThrow();
  });
});

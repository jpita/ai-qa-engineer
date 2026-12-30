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
    ["password-wiped", make("PUT /api/user", "Saving settings erases the password", "Only the bio was changed, then login fails")],
    ["duplicate-slug", make("PUT /api/articles/:slug", "Two articles share a URL after a title edit", "Both use one slug; the second can't be opened")],
    ["favorited-unknown-user", make("GET /api/articles", "favorited=nobody returns 500", "Cannot read properties of null")],
    ["malformed-token", make("GET /api/user", "Bad Authorization header gives 500", "Expected 401")],
    ["tag-edit-ignored", make("PUT /api/articles/:slug", "Tags can't be edited", "After saving, the original tags are still there")],
    ["bad-limit", make("GET /api/articles", "limit=abc returns 500", "SQL error in the response")],
  ] as const)("recognizes %s in other words", (id, finding) => {
    expect(matchKnownBugs(finding)).toEqual([id]);
  });
  it.each([
    make("PUT /api/user", "Settings accepts a one-character password", "The password was changed to x"),
    make("POST /api/articles/:slug/comments", "Comment button stays disabled", "Nothing happens on click"),
    make("DELETE /api/articles/:slug", "Deleted article stays on the home page", "The card is still visible until a reload"),
    // Each of these mentions a detail of a known bug, but reports something else.
    make("POST /api/users/login", "Login without a password returns 500", "Server error 500, no token is returned"),
    make("POST /api/articles/:slug/comments", "Empty comment returns 500", "The request with a valid token and a missing body returns 500"),
    make("POST /api/users", "Signup with a registered email shows a raw error", "The message says email must be unique; the username field keeps its value"),
    make("PUT /api/user", "Settings accepts a blank username", "The username is saved as empty; the password still works"),
    make("PUT /api/user", "Updating the email without a password confirmation is allowed", "The email changes with no password prompt"),
    make("GET /api/articles", "Clicking a popular tag shows articles in the wrong order", "Short articles come first in the tag feed"),
    make("PUT /api/articles/:slug", "Editing an article body to blank is not saved", "The old body stays; tags are shown as before"),
    make("POST /api/articles", "Article with an existing title returns 500 instead of 422", "No article is created and the tags are lost"),
    make("GET /api/articles", "Pagination shows the same article on two pages", "With limit 10 and offset 10 an invalid duplicate appears"),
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
  it("shows which finding earned each known bug", () => {
    const score = gradeConduit({ findings: { findings: [make("GET /api/articles", "limit=abc returns\n500", "SQL error")] } });
    expect(score.matched).toEqual([{ title: "limit=abc returns\n500", bugs: ["bad-limit"] }]);
    expect(toMarkdown(score)).toContain("  - bad-limit: limit=abc returns 500");
  });
  it.each([["ok", 1], ["bug (see findings; offset not tested)", 1], ["could not test: no data", 0], ["Not tested", 0], ["skipped", 0]] as const)(
    "reads the coverage result %s", (result, tested) => {
      const coverage = { coverage: [{ route: "GET /api/tags", feature: "Tags", cases: [], result }] };
      expect(gradeConduit({ findings: { findings: [] }, coverage }).routes.tested).toBe(tested);
    });
  it("does not count debatable findings as missed or as false alarms", () => {
    const score = gradeConduit({ findings: example, coverage: read("coverage.json") });
    expect(score.recall).toBe(1);
    expect(score.optionalFound).toEqual(["self-follow", "signup-format"]);
    expect(score.review).toEqual([]);
    expect(score.routes.missing).toEqual([]);
  });
  it("keeps the score when one finding has a wrong format", () => {
    const good = make("GET /api/articles", "limit=abc returns 500", "SQL error");
    const score = gradeConduit({ findings: { findings: [good, { ...good, severity: "critical" }, { title: "No other field" }] } });
    expect(score.found).toEqual(["bad-limit"]);
    expect(score.malformed).toBe(2);
    expect(toMarkdown(score)).toContain("- Findings in a wrong format, not scored: 2");
    expect(toMarkdown(gradeConduit({ findings: { findings: [good] } }))).not.toContain("wrong format");
  });
  it("rejects a run without findings", () => {
    expect(() => gradeConduit({ findings: undefined })).toThrow();
  });
});

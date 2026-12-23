import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lintSource, lintSpecs, specRoots } from "../scripts/lint-specs.js";

const rulesFor = (source: string) => lintSource("a.spec.ts", source).map((problem) => [problem.blocking, problem.rule.split(".")[0]]);

describe("lintSource", () => {
  it("accepts a test that waits for a response and an element", () => {
    const source = [
      "test('settings-03: saving keeps the bio', async ({ page }) => {",
      "  const saved = page.waitForResponse((r) => r.url().endsWith('/api/user'));",
      "  await page.getByRole('button', { name: 'Update Settings' }).click();",
      "  await saved;",
      "  await expect(page.getByLabel('Bio')).toHaveValue('new bio');",
      "});",
    ].join("\n");
    expect(lintSource("a.spec.ts", source)).toEqual([]);
  });

  it("blocks a sleep loop and reports its line", () => {
    const problems = lintSource("flows.js", "const a = 1;\nfor (let i = 0; i < 160; i++) { await page.waitForTimeout(50); }");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ file: "flows.js", line: 2, blocking: true });
  });

  it("blocks an idle wait", () => {
    expect(rulesFor("await page.waitForLoadState('networkidle');")).toEqual([[true, "No idle waits"]]);
  });

  it("blocks a write to the app's database", () => {
    expect(rulesFor("execFileSync('python3', ['cleanup.py', '../conduit/backend/dev.sqlite']);")).toEqual([
      [true, "Never write to the app's database"],
    ]);
    expect(rulesFor('c.execute("delete from Articles where userId is null")')).toEqual([
      [true, "Never write to the app's database"],
    ]);
  });

  it("blocks retries and focused tests", () => {
    expect(rulesFor("  retries: 2,")).toEqual([[true, "No retries"]]);
    expect(rulesFor("  retries: 0,")).toEqual([]);
    expect(rulesFor("test.only('x', async () => {});")).toEqual([[true, "No focused tests ("]]);
  });

  it("warns on a raised timeout and accepts a lower one", () => {
    expect(rulesFor("  timeout: 45000,")).toEqual([[false, "Keep the default timeout of 30 seconds per test, or write the measured number in a comment"]]);
    expect(rulesFor("  timeout: 45_000,")).toHaveLength(1);
    expect(rulesFor("await button.click({ timeout: 6000 });")).toEqual([]);
  });

  it("warns on an assertion that reads one time", () => {
    expect(rulesFor("expect(await page.locator('.error').innerText()).toBe('x');")).toEqual([
      [false, "Use an assertion that retries, for example await expect(locator)"],
    ]);
  });

  it("warns on serial mode and accepts a shared page in the default mode", () => {
    expect(rulesFor("test.describe.configure({ mode: 'serial' });")).toEqual([[false, "No serial mode"]]);
    expect(rulesFor("test.describe.serial('settings', () => {});")).toEqual([[false, "No serial mode"]]);
    expect(rulesFor("test.beforeAll(async ({ browser }) => { page = await browser.newPage(); });")).toEqual([]);
  });

  it("ignores a rule word inside a comment", () => {
    expect(lintSource("a.spec.ts", "// do not use waitForTimeout here\n# sqlite is the app's store")).toEqual([]);
  });
});

describe("lintSpecs", () => {
  it("reads spec folders, skips node_modules, and reads the config folder", async () => {
    const root = mkdtempSync(join(tmpdir(), "lint-specs-"));
    mkdirSync(join(root, "specs", "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(root, "config"));
    writeFileSync(join(root, "specs", "ui.spec.ts"), "await page.waitForTimeout(500);\n");
    writeFileSync(join(root, "specs", "node_modules", "pkg", "index.js"), "await page.waitForTimeout(500);\n");
    writeFileSync(join(root, "specs", "notes.md"), "waitForTimeout(1)\n");
    writeFileSync(join(root, "config", "playwright.config.js"), "module.exports = { retries: 1 };\n");

    const problems = await lintSpecs(specRoots(join(root, "specs"), join(root, "config", "playwright.config.js")));

    expect(problems.map((problem) => [problem.file.slice(root.length + 1), problem.line])).toEqual([
      [join("config", "playwright.config.js"), 1],
      [join("specs", "ui.spec.ts"), 1],
    ]);
  });

  it("returns nothing for a folder that does not exist", async () => {
    expect(await lintSpecs([join(tmpdir(), "no-such-spec-folder")])).toEqual([]);
  });
});

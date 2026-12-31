import { chromium, type Page } from "playwright";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export type Check = (requirement: string, reproduction: string, expected: string, observed: string) => void;

// Wait for the page to load its data again after an action, not for a fixed time.
export async function act(page: Page, action: () => Promise<unknown>) {
  const before = Number(await page.locator("body").getAttribute("data-loads"));
  await action();
  await page.waitForFunction(count => Number(document.body.dataset.loads) > count, before);
}
export const click = (page: Page, name: string) => act(page, () => page.getByRole("button", { name, exact: true }).click());

// Opens the app, runs the scripted checks and writes the files an agent would write.
export async function runChecks(url: string, directory: string, endpoint: string, checks: (page: Page, check: Check) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(url);
    await page.waitForFunction(() => Number(document.body.dataset.loads) > 0);
    const findings: Record<string, string>[] = [];
    await checks(page, (requirement, reproduction, expected, observed) => {
      if (expected !== observed) findings.push({ requirement, title: `${requirement} is not met`, feature: "App", endpoint, severity: "medium", reproduction, expected, observed });
    });
    await page.screenshot({ path: join(directory, "evidence.png") });
    await writeFile(join(directory, "result.json"), JSON.stringify({
      verdict: findings.length ? "bug" : "working", summary: `${findings.length} requirements are not met`, screenshot: "evidence.png",
    }, null, 2));
    await writeFile(join(directory, "findings.json"), JSON.stringify({ findings }, null, 2));
  } finally { await browser.close(); }
}

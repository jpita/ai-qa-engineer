import { chromium, type Page } from "playwright";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

// Known contents of a fresh app, newest first. This does not import the fixture.
const TITLES = ["Monitor stand", "Client dinner", "Parking", "USB cable", "Coffee beans", "Conference ticket", "Taxi", "Train to Porto", "Printer paper", "Team lunch", "Hotel Lisbon", "Taxi"];

// Wait for the list to reload after an action, not for a fixed time.
async function act(page: Page, action: () => Promise<unknown>) {
  const before = Number(await page.locator("body").getAttribute("data-loads"));
  await action();
  await page.waitForFunction(count => Number(document.body.dataset.loads) > count, before);
}
const click = (page: Page, name: string) => act(page, () => page.getByRole("button", { name, exact: true }).click());
const titles = (page: Page) => page.getByRole("list", { name: "Expenses" }).locator("strong").allInnerTexts();

async function everyTitle(page: Page) {
  const all = await titles(page);
  while (await page.getByRole("button", { name: "Next", exact: true }).isEnabled()) {
    await click(page, "Next");
    all.push(...await titles(page));
  }
  return all;
}
async function search(page: Page, text: string) {
  await page.getByLabel("Search", { exact: true }).fill(text);
  await click(page, "Search");
}

// An oracle for checking the eval machinery, NOT an AI agent or benchmark score.
export async function runReference(url: string, directory: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForFunction(() => Number(document.body.dataset.loads) > 0);
    const findings: Record<string, string>[] = [];
    const check = (requirement: string, endpoint: string, reproduction: string, expected: string, observed: string) => {
      if (expected !== observed) findings.push({ requirement, title: `${requirement} is not met`, feature: "Expenses", endpoint, severity: "medium", reproduction, expected, observed });
    };

    check("R3", "GET /api/expenses", "Open the list and press Next until the last page", TITLES.join(", "), (await everyTitle(page)).join(", "));

    await search(page, "coffee");
    check("R4", "GET /api/expenses", "Search for coffee in lower case", "Coffee beans", (await titles(page)).join(", ") || "no results");

    await search(page, "Parking");
    await page.getByLabel("Amount for Parking").fill("8.65");
    await click(page, "Save");
    check("R6", "PUT /api/expenses/:id", "Change the Parking amount to 8.65 and save", "8.65", await page.getByLabel("Amount for Parking").inputValue());

    await search(page, "Taxi");
    await act(page, () => page.getByRole("button", { name: "Delete", exact: true }).first().click());
    check("R7", "DELETE /api/expenses/:id", "Delete one of the two Taxi expenses", "1 Taxi expense left", `${(await titles(page)).length} Taxi expense left`);

    await search(page, "");
    await page.getByLabel("Title", { exact: true }).fill("Zero amount");
    await page.getByLabel("Amount", { exact: true }).fill("0");
    await click(page, "Add expense");
    check("R2", "POST /api/expenses", "Add an expense with amount 0", "Rejected", (await titles(page)).includes("Zero amount") ? "Added" : "Rejected");

    await page.screenshot({ path: join(directory, "evidence.png") });
    await writeFile(join(directory, "result.json"), JSON.stringify({
      verdict: findings.length ? "bug" : "working", summary: `${findings.length} requirements are not met`, screenshot: "evidence.png",
    }, null, 2));
    await writeFile(join(directory, "findings.json"), JSON.stringify({ findings }, null, 2));
  } finally { await browser.close(); }
}

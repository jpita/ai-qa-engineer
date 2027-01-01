import type { Page } from "playwright";
import { act, click, runChecks } from "./seeded-reference.js";

const open = (page: Page, name: string) => act(page, () => page.getByRole("navigation").getByRole("link", { name, exact: true }).click());
const row = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });
const figure = (page: Page, name: string) => row(page, name).getByRole("cell").last().innerText();

async function log(page: Page, hours: string, note: string) {
  await page.getByLabel("Hours", { exact: true }).fill(hours);
  await page.getByLabel("Note", { exact: true }).fill(note);
  await click(page, "Log time");
}
async function draft(page: Page, client: string) {
  await open(page, "Invoices");
  await page.locator("select[name=client]").selectOption({ label: client });
  await click(page, "Create draft");
  return page.getByRole("heading", { level: 2 }).innerText();
}

// An oracle for checking the eval machinery, NOT an AI agent or benchmark score.
export function runReference(url: string, directory: string) {
  return runChecks(url, directory, "/api", async (page, check) => {
    const week = await figure(page, "Hours this week");
    check("week-start", "Hours this week counts the entry of Sunday 2027-03-14", "7.50", week);

    await open(page, "Invoices");
    await act(page, () => page.getByLabel("Sort by").selectOption("total"));
    check("amount-order", "Invoices sorted by total, highest first, are in the wrong order", "INV-003, INV-001, INV-002", (await page.getByRole("row").getByRole("link").allInnerTexts()).join(", "));

    await act(page, () => page.getByRole("link", { name: "INV-001" }).click());
    await page.getByLabel("Amount").fill("100");
    await click(page, "Record payment");
    check("payments", "The second payment on INV-001 replaces the first payment of 500.00. Paid:", "600.00", await figure(page, "Paid"));

    const total = await figure(page, "Total");
    await open(page, "Projects");
    await page.getByLabel("Rate of Season poster").fill("75");
    await act(page, () => row(page, "Season poster").getByRole("button").click());
    await open(page, "Invoices");
    await act(page, () => page.getByRole("link", { name: "INV-001" }).click());
    check("old-rate", "Change the rate of Season poster. The total of INV-001, which was already sent, is", total, await figure(page, "Total"));

    const first = await draft(page, "Northwind Dental");
    check("non-billable", "The new invoice of Northwind Dental includes the non-billable Hosting call. Hours:", "18.50", await row(page, "Website").getByRole("cell").nth(1).innerText());
    await draft(page, "Lumen Theatre");
    await open(page, "Invoices");
    await act(page, () => page.getByRole("link", { name: first.replace("Invoice ", "") }).click());
    await act(page, () => page.getByRole("button", { name: "Delete draft" }).click());
    await open(page, "Time");
    const entry = async () => {
      while (!await row(page, "Launch list").count()) await click(page, "Next");
      return (await row(page, "Launch list").innerText()).includes("invoiced") ? "is still invoiced" : "can be invoiced again";
    };
    check("deleted-draft", "Delete the draft invoice. The entry Launch list", "can be invoiced again", await entry());
    const next = await draft(page, "Harbor Cafe");
    check("invoice-number", "Create two drafts, delete the first one and create another invoice. Two invoices have the same number if it is not INV-006:", "Invoice INV-006", next);

    await open(page, "Time");
    await log(page, "1:30", "Half");
    check("clock-hours", "Log 1:30 hours. The entry shows, in decimal hours,", "1.50", await row(page, "Half").getByRole("cell").nth(3).innerText());
    await click(page, "Next");
    await click(page, "Next");
    await page.getByLabel("Search notes").fill("logo");
    await click(page, "Filter");
    check("filter-page", "Go to page 3, then filter on logo. The page stays the same. The list shows", "1 row", `${await row(page, "Logo, second round").count()} row`);

    await open(page, "Clients");
    await act(page, () => row(page, "Harbor Cafe").getByRole("button", { name: "Edit" }).click());
    await page.getByLabel("Name", { exact: true }).fill("Changed name");
    await click(page, "Cancel");
    check("cancel-edit", "Edit the client Harbor Cafe and press Cancel. The list still shows the changed name:", "0 times", `${await row(page, "Changed name").count()} times`);

    await open(page, "Reports");
    await page.getByLabel("Month").fill("2027-02");
    await click(page, "Show report");
    check("month-end", "The report of February misses the last day of the month, 2027-02-28. Hours:", "29.75", await row(page, "Total").getByRole("cell").nth(1).innerText());
    const href = await page.getByRole("link", { name: "Download the entries as CSV" }).getAttribute("href");
    const csv = await page.evaluate(async path => (await fetch(path)).text(), href!);
    check("csv", "The CSV file has a comma in the note Logo, second round without quotes", '"Logo, second round"', /"?Logo, second round"?/.exec(csv)![0]);
  });
}

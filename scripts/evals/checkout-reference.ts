import type { Page } from "playwright";
import { click, runChecks } from "./seeded-reference.js";

async function add(page: Page, name: string, quantity: number) {
  await page.getByLabel(`Quantity of ${name}`, { exact: true }).fill(String(quantity));
  await click(page, `Add ${name}`);
}
async function apply(page: Page, code: string) {
  await page.getByLabel("Coupon code").fill(code);
  await click(page, "Apply");
}
const value = (page: Page, id: string) => page.locator(`#${id}`).innerText();
const cell = (page: Page, table: string, name: string, column: number) => page.getByRole("table", { name: table }).getByRole("row").filter({ hasText: name }).getByRole("cell").nth(column).innerText();

// An oracle for checking the eval machinery, NOT an AI agent or benchmark score.
export function runReference(url: string, directory: string) {
  return runChecks(url, directory, "/api/shop", async (page, check) => {
    await add(page, "Mug", 4);
    await add(page, "Mug", 3);
    check("R1", "Mug has 6 in stock. Add 4, then add 3 more", "Mug: 4 in the basket", `Mug: ${await cell(page, "Basket", "Mug", 1)} in the basket`);
    await click(page, "Remove Mug");

    await add(page, "Green tea", 6);
    check("R2", "Add 6 Green tea", "17.40", await cell(page, "Basket", "Green tea", 2));
    await click(page, "Remove Green tea");

    await add(page, "Teapot", 1);
    await add(page, "Honey", 1);
    await apply(page, "FIVE");
    await click(page, "Remove Honey");
    check("R3", "Apply FIVE with Teapot and Honey in the basket, then remove Honey. Goods is 24.50. Total:", "29.45", await value(page, "total"));

    await apply(page, "TENOFF");
    await apply(page, "NOPE");
    check("R6", "Apply TENOFF, then apply NOPE", "TENOFF", await page.getByLabel("Current coupon").innerText());

    await apply(page, "TENOFF");
    await click(page, "Remove Teapot");
    await add(page, "Mug", 1);
    check("R4", "Apply TENOFF with 1 Mug of 8.95. Discount:", "0.90", await value(page, "discount"));
    await click(page, "Remove Mug");

    await apply(page, "FIVE");
    await add(page, "Teapot", 2);
    await add(page, "Green tea", 1);
    check("R7", "Apply FIVE with Goods 53.35. Total:", "53.30", await value(page, "total"));
    await click(page, "Remove Green tea");

    await click(page, "Remove Teapot");
    await click(page, "Undo");
    check("R8", "Remove a line of 2 Teapot, then press Undo", "Teapot: 2", `Teapot: ${await cell(page, "Basket", "Teapot", 1)}`);

    await click(page, "Remove Teapot");
    await add(page, "Honey", 3);
    await click(page, "Place order");
    check("R5", "Order 3 Honey. The stock was 12", "Honey: 9 left", `Honey: ${await cell(page, "Products", "Honey", 2)} left`);
  });
}

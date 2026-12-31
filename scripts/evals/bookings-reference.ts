import type { Page } from "playwright";
import { act, click, runChecks } from "./seeded-reference.js";

interface Booking { room: string; date: string; start: string; end: string; organiser: string; people?: number; weeks?: number }

async function book(page: Page, b: Booking) {
  await page.getByLabel("Room", { exact: true }).selectOption(b.room);
  for (const [label, value] of [["Date", b.date], ["Start", b.start], ["End", b.end], ["Organiser", b.organiser], ["People", String(b.people ?? 1)], ["Weeks", String(b.weeks ?? 1)]] as const) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await click(page, "Book");
  return page.getByRole("status").innerText();
}
async function day(page: Page, date: string) {
  await page.getByLabel("Day", { exact: true }).fill(date);
  await click(page, "Show day");
}
const row = (page: Page, organiser: string) => page.getByRole("list", { name: "Bookings" }).getByRole("listitem").filter({ hasText: organiser });
async function change(page: Page, organiser: string, values: Record<string, string>) {
  const item = row(page, organiser);
  for (const [name, value] of Object.entries(values)) {
    if (name === "room") await item.getByLabel("Change room").selectOption(value);
    else await item.getByLabel(`Change ${name}`).fill(value);
  }
  await act(page, () => item.getByRole("button", { name: "Save" }).click());
  return page.getByRole("status").innerText();
}

// An oracle for checking the eval machinery, NOT an AI agent or benchmark score.
export function runReference(url: string, directory: string) {
  return runChecks(url, directory, "/api/bookings", async (page, check) => {
    const taken = "That time is already booked";
    check("R1", "Elm on 2027-03-01 is booked 10:00 to 11:00. Book Elm from 09:30 to 11:30", taken,
      await book(page, { room: "Elm", date: "2027-03-01", start: "09:30", end: "11:30", organiser: "Around" }));

    await book(page, { room: "Elm", date: "2027-04-05", start: "09:00", end: "10:00", organiser: "Big group", people: 8 });
    check("R2", "Change a booking of 8 people from Elm to Oak", "The room holds 1 to 4 people", await change(page, "Big group", { room: "Oak" }));

    await book(page, { room: "Pine", date: "2027-04-20", start: "09:00", end: "10:00", organiser: "Blocker" });
    await book(page, { room: "Pine", date: "2027-04-06", start: "09:00", end: "10:00", organiser: "Series", weeks: 3 });
    await day(page, "2027-04-06");
    check("R3", "Book Pine 09:00 to 10:00 for 3 weeks from 2027-04-06. The week of 2027-04-20 is taken", "0 bookings on 2027-04-06", `${await row(page, "Series").count()} bookings on 2027-04-06`);

    check("R4", "Book Pine from 08:00 to 12:00", "Booked", await book(page, { room: "Pine", date: "2027-04-07", start: "08:00", end: "12:00", organiser: "Four hours" }));

    await book(page, { room: "Oak", date: "2027-04-08", start: "09:00", end: "10:00", organiser: "Cancelled" });
    await act(page, () => row(page, "Cancelled").getByRole("button", { name: "Cancel booking" }).click());
    check("R5", "Book Oak 09:00 to 10:00, cancel it, then book the same time again", "Booked", await book(page, { room: "Oak", date: "2027-04-08", start: "09:00", end: "10:00", organiser: "Again" }));

    await book(page, { room: "Oak", date: "2027-04-09", start: "09:00", end: "09:45", organiser: "Short" });
    check("R6", "Book Oak from 09:00 to 09:45", "Oak: 0 h 45 min", await page.getByRole("list", { name: "Booked time" }).getByRole("listitem").filter({ hasText: "Oak" }).innerText());
    check("R7", "Move the booking of 09:00 to 09:45 to 09:30 to 10:15", "Saved", await change(page, "Short", { start: "09:30", end: "10:15" }));

    await book(page, { room: "Elm", date: "2027-04-12", start: "15:00", end: "16:00", organiser: "Order late" });
    await book(page, { room: "Elm", date: "2027-04-12", start: "09:00", end: "10:00", organiser: "Order early" });
    await page.getByLabel("Search organiser").fill("order");
    await click(page, "Search");
    check("R8", "Book 15:00 and then 09:00 on one day, and search for order", "Order early, Order late", (await page.getByRole("list", { name: "Bookings" }).locator("strong").allInnerTexts()).join(", "));
  });
}

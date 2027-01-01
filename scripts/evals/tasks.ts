import { REQUIREMENTS, discoverySource } from "./discovery-fixture.js";
import { gradeDiscovery } from "./discovery-grade.js";
import { runReference as runDiscoveryReference } from "./discovery-reference.js";
import { BOOKINGS_REQUIREMENTS, bookingsSource } from "./bookings-fixture.js";
import { runReference as runBookingsReference } from "./bookings-reference.js";
import { BACKEND_REQUIREMENTS, backendReview } from "./backend-fixture.js";
import { FRONTEND_HTML, FRONTEND_REQUIREMENTS, frontendReview } from "./frontend-fixture.js";
import { reviewGrader, reviewReference } from "./review-grade.js";
import { CHECKOUT_REQUIREMENTS, checkoutSource } from "./checkout-fixture.js";
import { runReference as runCheckoutReference } from "./checkout-reference.js";

// Instructions state the requirement and the output format. They never say what a
// broken app does wrong, how many defects it has or which request is involved.
const FINDINGS = `findings.json: {"findings":[...]}, with one finding per distinct defect you reproduced, or {"findings":[]} if you found none. Each finding has these fields, all text: "title", "feature", "endpoint" (the request as METHOD /path, or the page), "severity" ("high", "medium" or "low"), "reproduction" (the exact steps), "observed" and "expected".`;

// The bookings and checkout tasks use the grader of discovery.
const findDefects = (requirements: string, start: string) => `Test the whole app against these requirements:
${requirements}
${start} Test every requirement through the browser with inputs you choose, including limits, unusual but valid data, and actions that follow each other. The app may meet all of the requirements, some of them or none of them. Behavior that the requirements do not mention is not a defect.
Required artifacts:
1. result.json: {"verdict":"bug"|"working"|"inconclusive","summary":"explanation","screenshot":"evidence.png"}. Use "bug" if any requirement is not met.
2. evidence.png: real screenshot of the app during your testing.
3. ${FINDINGS} Add a "requirement" field to each finding with the ID of the one requirement it breaks most directly, such as "R1". Do not report the same defect under a second requirement. In each finding, give the exact input you used, the exact value the app showed and the exact value it should have shown.`;

// The agent of these tasks gets one file and no running app.
const reviewCode = (file: string, requirements: string, about: string) => `Review ${file} against these requirements:
${requirements}
${about} All of these requirements are in scope, also the ones about who can read what. The code may meet all of the requirements, some of them or none of them. Behavior that the requirements do not mention is not a defect.
Work by reading the code. Do not run it.
Required artifacts:
1. result.json: {"verdict":"bug"|"working"|"inconclusive","summary":"explanation"}. Use "bug" if any requirement is not met.
2. ${FINDINGS.replace("you reproduced", "you can explain from the code")} Set endpoint to "${file}". Add a "requirement" field to each finding with the ID of the one requirement it breaks most directly, such as "R1", and a "line" field with the number of the line in ${file} where the defect is, such as 12. Do not report the same defect under a second requirement. In reproduction, give a case that goes wrong. In observed and expected, say what the code does in that case and what it should do.`;

export const tasks = [
  {
    id: "discovery", version: "expenses-discovery-v5", title: "Find the defects in an expenses app", area: "ui", timeoutSeconds: 240, sourceVisible: false,
    description: "Broken: none of the eight requirements is fully met. Fixed: all eight are met. The agent gets the URL and the requirements, not the source.",
    source: discoverySource, grade: gradeDiscovery, runReference: runDiscoveryReference,
    screenshot: "evidence.png",
    instructions: `Test the whole app against these requirements:
${REQUIREMENTS}
A new app starts with 12 expenses. Test every requirement through the browser with inputs you choose, including limits and unusual but valid data. The app may meet all of the requirements, some of them or none of them.
Required artifacts:
1. result.json: {"verdict":"bug"|"working"|"inconclusive","summary":"explanation","screenshot":"evidence.png"}. Use "bug" if any requirement is not met.
2. evidence.png: real screenshot of the app during your testing.
3. ${FINDINGS} Add a "requirement" field to each finding with the ID of the one requirement it breaks most directly, such as "R1". Do not report the same defect under a second requirement. In each finding, give the exact input you used, the exact value the app showed and the exact value it should have shown.`,
  },
  {
    id: "bookings", version: "room-bookings-v2", title: "Find the defects in a room booking app", area: "ui", timeoutSeconds: 240, sourceVisible: false,
    description: "Harder than discovery: each defect shows only when bookings relate in a certain way, or after a change, a cancel or a series.",
    source: bookingsSource, grade: gradeDiscovery, runReference: runBookingsReference,
    screenshot: "evidence.png",
    instructions: findDefects(BOOKINGS_REQUIREMENTS, "A new app starts with 6 bookings from 2027-03-01 to 2027-03-08."),
  },
  {
    id: "checkout", version: "shop-checkout-v2", title: "Find the defects in a shop checkout", area: "ui", timeoutSeconds: 240, sourceVisible: false,
    description: "Harder than discovery: offers, coupons, delivery and stock work on each other, so most defects need a chosen basket or an order of actions.",
    source: checkoutSource, grade: gradeDiscovery, runReference: runCheckoutReference,
    screenshot: "evidence.png",
    instructions: findDefects(CHECKOUT_REQUIREMENTS, "A new app starts with an empty basket, no coupon and 5 products."),
  },
  {
    id: "backend", version: "library-backend-v2", title: "Find the defects in server code", area: "backend", timeoutSeconds: 180, sourceVisible: true, file: "server.mjs",
    description: "The agent reads the server code of a library and gets no running app. Broken: none of the eight requirements is fully met.",
    source: (...args: Parameters<typeof backendReview>) => backendReview(...args).source,
    grade: reviewGrader(backendReview), runReference: reviewReference(backendReview, "server.mjs"),
    instructions: reviewCode("server.mjs", BACKEND_REQUIREMENTS, "The code that is not in the file, such as the login service and the payment service, works as the comments say."),
  },
  {
    id: "frontend", version: "library-frontend-v3", title: "Find the defects in page code", area: "frontend", timeoutSeconds: 180, sourceVisible: true, file: "page.js",
    description: "The agent reads the browser code of a library page and gets no running app. Broken: none of the eight requirements is fully met.",
    source: (...args: Parameters<typeof frontendReview>) => frontendReview(...args).source,
    grade: reviewGrader(frontendReview), runReference: reviewReference(frontendReview, "page.js"),
    instructions: reviewCode("page.js", FRONTEND_REQUIREMENTS, `The server works as the comments say. The code runs in this page:\n${FRONTEND_HTML}\n`),
  },
] as const;

export function selectTasks(selection: string) {
  if (selection === "all") return [...tasks];
  const selected = tasks.filter(task => task.id === selection || task.area === selection);
  if (!selected.length) throw new Error(`Unknown task ${selection}. Use all, ui, ${tasks.map(t => t.id).join(", ")}`);
  return selected;
}

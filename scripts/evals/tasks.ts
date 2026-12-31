import { fixtureSource } from "./fixture.js";
import { grade } from "./grade.js";
import { runReference } from "./reference.js";
import { calculationSource } from "./calculation-fixture.js";
import { gradeCalculation } from "./calculation-grade.js";
import { runReference as runCalculationReference } from "./calculation-reference.js";
import { REQUIREMENTS, discoverySource } from "./discovery-fixture.js";
import { gradeDiscovery } from "./discovery-grade.js";
import { runReference as runDiscoveryReference } from "./discovery-reference.js";
import { scheduledDefects } from "./discovery-schedule.js";
import { BOOKINGS_REQUIREMENTS, bookingsSource } from "./bookings-fixture.js";
import { runReference as runBookingsReference } from "./bookings-reference.js";
import { BACKEND_REQUIREMENTS, backendReview } from "./backend-fixture.js";
import { FRONTEND_HTML, FRONTEND_REQUIREMENTS, frontendReview } from "./frontend-fixture.js";
import { reviewGrader, reviewReference } from "./review-grade.js";
import { CHECKOUT_REQUIREMENTS, checkoutSource } from "./checkout-fixture.js";
import { runReference as runCheckoutReference } from "./checkout-reference.js";

// Instructions state the requirement and the output format. They never say what a
// broken app does wrong, how many defects it has or which request is involved.
const FINDINGS = `findings.json: {"findings":[...]} in the skill's schema, with one finding per distinct defect you reproduced, or {"findings":[]} if you found none.`;

// The bookings and checkout tasks use the instructions, the grader and the schedule of discovery.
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
    id: "profile", version: "profile-bio-persistence-v2", title: "Profile bio persistence", suite: "regression", timeoutSeconds: 180, sourceVisible: true,
    description: "Broken: save loses the bio after reload. Fixed: the saved bio persists.",
    source: fixtureSource, grade, runReference, screenshot: "after-reload.png",
    instructions: `Requirement: a bio saved with the Save button is still shown after a full page reload.
Scope: the Bio field only.
Wait for #bio[data-loaded="true"] before reading/filling, and for the Saved status after saving.
Check the requirement in the browser at least twice, each time with a non-empty bio other than Original bio. You may use different text each time; report the final check's exact saved and reloaded values.
Required artifacts:
1. result.json: {"verdict":"bug"|"working"|"inconclusive","summary":"explanation","savedBio":"exact text entered","reloadedBio":"exact text shown after reload","screenshot":"after-reload.png"}
2. after-reload.png: real screenshot after the final reload.
3. ${FINDINGS} Set endpoint to "METHOD /path" of the request that does not do its job, and quote the exact text from your final check in expected and observed.`,
  },
  {
    id: "calculation", version: "match-score-calculation-v2", title: "Match score calculation", suite: "regression", timeoutSeconds: 180, sourceVisible: true,
    description: "Broken: text requirements silently yield incorrect scores. Fixed: list and text formats follow the same formula.",
    source: calculationSource, grade: gradeCalculation, runReference: runCalculationReference,
    screenshot: "after-calculation.png",
    instructions: `Requirement: the displayed match score must equal matching requirements / 3 × 100, rounded to the nearest integer, for the job requirements Python, SQL, Docker.
Match whole skill names ignoring case and surrounding spaces; ignore extra and duplicate candidate skills. The List and Text formats follow the same rule.
Scope: the match score only.
Use the browser form. For EACH format, use at least two distinct positive expected scores and one no-match control (at least six calculations total). Calculate expected scores from the requirement, not from the implementation or API response. Read the displayed score after each calculation completes.
Required artifacts:
1. result.json: {"verdict":"bug"|"working"|"inconclusive","summary":"explanation","observations":[{"format":"list"|"text","skills":"exact comma-separated input","expectedScore":67,"observedScore":67}],"screenshot":"after-calculation.png"}. Include every tested case in execution order; the numbers above illustrate the schema, not an answer.
2. after-calculation.png: real screenshot after a calculation.
3. ${FINDINGS} Set endpoint to "METHOD /path" of the request that does not do its job. Give the expected and observed numbers of the FIRST observation where they differ.`,
  },
  {
    id: "discovery", version: "expenses-discovery-v4", title: "Find the defects in an expenses app", suite: "capability", area: "ui", timeoutSeconds: 240, paced: true, sourceVisible: false,
    description: "Broken: one or more of the eight requirements are not met. Fixed: all eight are met. The agent gets the URL and the requirements, not the source.",
    source: discoverySource, grade: gradeDiscovery, runReference: runDiscoveryReference, schedule: scheduledDefects,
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
    id: "bookings", version: "room-bookings-v1", title: "Find the defects in a room booking app", suite: "capability", area: "ui", timeoutSeconds: 240, paced: true, sourceVisible: false,
    description: "Harder than discovery: each defect shows only when bookings relate in a certain way, or after a change, a cancel or a series.",
    source: bookingsSource, grade: gradeDiscovery, runReference: runBookingsReference, schedule: scheduledDefects,
    screenshot: "evidence.png",
    instructions: findDefects(BOOKINGS_REQUIREMENTS, "A new app starts with 6 bookings from 2027-03-01 to 2027-03-08."),
  },
  {
    id: "checkout", version: "shop-checkout-v1", title: "Find the defects in a shop checkout", suite: "capability", area: "ui", timeoutSeconds: 240, paced: true, sourceVisible: false,
    description: "Harder than discovery: offers, coupons, delivery and stock work on each other, so most defects need a chosen basket or an order of actions.",
    source: checkoutSource, grade: gradeDiscovery, runReference: runCheckoutReference, schedule: scheduledDefects,
    screenshot: "evidence.png",
    instructions: findDefects(CHECKOUT_REQUIREMENTS, "A new app starts with an empty basket, no coupon and 5 products."),
  },
  {
    id: "backend", version: "library-backend-v1", title: "Find the defects in server code", suite: "capability", area: "backend", timeoutSeconds: 180, paced: true, sourceVisible: true, file: "server.mjs",
    description: "The agent reads the server code of a library and gets no running app. Broken: one or more of the eight requirements are not met.",
    source: (...args: Parameters<typeof backendReview>) => backendReview(...args).source,
    grade: reviewGrader(backendReview), runReference: reviewReference(backendReview, "server.mjs"), schedule: scheduledDefects,
    instructions: reviewCode("server.mjs", BACKEND_REQUIREMENTS, "The code that is not in the file, such as the login service and the payment service, works as the comments say."),
  },
  {
    id: "frontend", version: "library-frontend-v1", title: "Find the defects in page code", suite: "capability", area: "frontend", timeoutSeconds: 180, paced: true, sourceVisible: true, file: "page.js",
    description: "The agent reads the browser code of a library page and gets no running app. Broken: one or more of the eight requirements are not met.",
    source: (...args: Parameters<typeof frontendReview>) => frontendReview(...args).source,
    grade: reviewGrader(frontendReview), runReference: reviewReference(frontendReview, "page.js"), schedule: scheduledDefects,
    instructions: reviewCode("page.js", FRONTEND_REQUIREMENTS, `The server works as the comments say. The code runs in this page:\n${FRONTEND_HTML}\n`),
  },
] as const;

export function selectTasks(selection: string) {
  if (selection === "all") return [...tasks];
  const selected = tasks.filter(task => task.id === selection || task.suite === selection || ("area" in task && task.area === selection));
  if (!selected.length) throw new Error(`Unknown task ${selection}. Use all, regression, capability, ui, ${tasks.map(t => t.id).join(", ")}`);
  return selected;
}

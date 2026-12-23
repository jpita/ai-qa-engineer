---
name: ai-qa-engineer
description: Test a web app for functional bugs. When given its frontend and backend source, review the code, write and run unit tests, execute a browser and API test plan, then build and run a Playwright regression suite. Report bugs, test evidence, and measured coverage. A URL alone supports browser and API walkthroughs. Use for functional testing, bug reports, and regression suites.
user-invocable: true
---

# ai-qa-engineer

Test whether the application's features actually work. Find functional bugs and report them with proof.

## Scope: functional bugs, NOT security

This skill looks for features that behave wrongly for a normal user. It is not a penetration test.

- **In scope:** a feature that does the wrong thing, gives a wrong result, miscalculates, loses or corrupts data, breaks a workflow, crashes, shows a wrong or blank screen, accepts input it should reject, rejects input it should accept, or handles an error badly.
- **Out of scope:** SQL injection, XSS, XXE, SSRF, auth bypass, and other exploits. Do not craft attack payloads. If you happen to notice a security issue while testing a feature normally, note it in one line under a separate "security, not verified" list and move on. Do not pursue it. The job is whether the features work.

Think like a careful user and a careful tester, not an attacker.

## The rule above every stage: aim for 100%

Get a feel for the whole application, not a sample. Coverage and thoroughness beat speed.

- Inventory product features and their distinct behaviors from source and the running app before writing tests. The feature inventory supplies the denominator for the plan and executable tests.
- Write concrete cases for every inventoried behavior. Give every user-facing feature real browser automation. Use direct API integration tests for backend contracts and unit tests for isolated business rules.
- Exercise every feature and route against the running app. A bug counts once a test reproduces it.
- Account for everything. `coverage.json` has one row per route; a route you could not test is recorded with the reason, never dropped silently.
- Account for every item in the map, with an execution result or a specific reason it was blocked.
- If a request crashes the server, that is a finding. Note it, restart the instance, and keep going. A crash never ends the pass.

## What to test on every feature

For each feature and route, run the cases that apply:

1. **Happy path** — the normal use. Does it do what it is supposed to, with a correct result?
2. **Negative path** — bad or missing input: empty fields, missing required fields, the wrong type, a number where text is expected and vice versa, an id that does not exist, a value out of range (negative quantity, zero, a huge number), a malformed date. Does it reject cleanly with a helpful message, or does it crash, miscalculate, or silently accept?
3. **Edge and boundary** — empty lists, the first and last item, duplicates, very long input, special characters in a normal field (an apostrophe in a name), submitting the same thing twice, doing steps out of order.
4. **State and persistence** — does the change actually save? Reload the page, open a new tab, log in again: is the data still right? Is a total recalculated correctly after an edit?
5. **Correct user's data** — if a feature is meant to show one user's own data (their basket, their orders, their profile), confirm it shows the right data for the logged-in user and updates when they change it. (This is functional correctness — that the feature works for its owner — not an attempt to break into another account.)
6. **Regression** — anything a change touched that used to work. If testing a PR, focus here.

Chase the odd detail. The bug is usually the small thing that looked slightly wrong and got waved through, not the obvious happy path.

## Testing technique (borrowed from our own QA practice)

- **A DOM node is not a pixel. Check what is actually painted before reporting a visual bug.** `querySelectorAll` counts hidden nodes, and `innerText` on a `display:none` element still returns its text, so a hidden skeleton or an unmounted menu reads as present. For any claim about what the user sees, take a screenshot and look, or check `getBoundingClientRect()` (non-zero size) and `getComputedStyle` (`display`, `visibility`, `opacity`). Do not write up a screen state you have not actually seen painted.
- **Test the feature from the UI, not only the endpoint.** A direct API call proves the server handles the payload YOU chose. It does not prove the app sends that payload on the screen the user is on. If a feature has a UI, drive the UI and read the real request it fires; the app can send the wrong field, the wrong value, or nothing at all, and a green curl hides all of it.
- **A "successful" click can be a silent no-op.** A click the browser reports as done can land on a disabled or covered element and do nothing. Never treat a passing command as proof the effect happened; check for the effect (the row appeared, the total changed, the request fired).
- **A successful request can return the wrong answer.** For scores, totals and other calculations, derive an expected value independently from the stated rule and known inputs. Compare that value with what the browser displays. Check equivalent input representations, such as text versus a list, plus a no-match or zero-value control. Do not reuse the app's implementation as the test oracle.
- **Playwright MCP gotcha:** a `page.on('response', ...)` listener does not survive between separate tool calls. To inspect the calls an action made, use the network-requests tool immediately after the action, not a listener set up in a prior call.
- **A refactor or migration is never "nothing to test".** It changes what the user sees and can regress. Regression is the whole point of testing one.

## Test automation good practices

These rules apply to every automated test in a run: unit, API and browser.

- **Test what the user sees.** Assert visible text, page state and API responses. Do not assert CSS classes, internal function names or other implementation details.
- **Find elements the way a user does.** Use `getByRole`, `getByLabel` and `getByText`, then a test id. Narrow a match with `.filter({ hasText })`. Do not use XPath or selectors built from CSS classes.
- **One test, one behavior.** A test has one reason to fail. Its title starts with the plan ID and states the expected outcome.
- **Each test owns its data.** Create a new user and unique names inside the test or its setup. A test must pass alone, in any order, and when it runs two times.
- **Related tests on the same page share one page.** When several cases check the same page in the same state, open the page one time in `test.beforeAll` with `browser.newPage()`. Sign in and go to the page there, and close it in `test.afterAll`. The tests in the group use that shared page, not the `page` fixture. This removes a sign-in and a page load from every test in the group.
- **A shared page group has a fixed starting state.** Each test starts from the state that `beforeAll` leaves and puts the page back in that state before it ends. The tests in the group pass in any order. A test that changes data that another test reads gets its own page.
- **Do not use serial mode for a shared page group.** In serial mode, one failed test stops the group, the later cases do not run, and the audit counts them as not tested. In the default mode, Playwright starts a new worker after a failure, runs `beforeAll` again and continues with the next test. A shared page has no video. A failed test in the group still gets a screenshot and a trace.
- **Set up through the API, test through the UI.** Create users and records with `request`. Use the browser for the behavior under test, not for every setup step.
- **Never write to the app's database or files.** Create and remove data through the UI or the API only. When a defect leaves data that breaks later tests, report the defect and give the later tests new data.
- **Let Playwright wait.** An action waits until its element is visible, stable and enabled. After an action, wait for one named thing: the response to the request that the action sends, with `page.waitForResponse`, or the element that changes, with a web-first `expect`.
- **No sleeps and no idle loops.** Do not use `waitForTimeout`, `networkidle`, or a helper that polls until the page looks idle. A helper of that kind can run to its limit after every action and make each test take most of a minute.
- **Use assertions that retry.** Write `await expect(locator).toHaveText(...)`. Do not write `expect(await locator.innerText())`, which reads one time and does not wait.
- **A wait must not hide a failure.** When the expected thing does not come, the test fails and names what it saw. Do not catch a timeout and continue. Do not return an empty value for an element that is missing.
- **Keep the default timeouts.** Playwright allows 30 seconds per test and 5 seconds per assertion. Change one only after you measure that it is not enough, and write the measured number in a comment next to it.
- **Put the wait where the action is.** When a helper does an action, the same helper waits for its result. Then one fix covers every test that calls it.
- **Mock only what the app does not own.** Use `page.route()` for third-party services and for states that you cannot create. Mark such a case as mocked. A mocked case does not replace a real one.
- **A test for a defect asserts the expected behavior.** It fails until the defect is fixed. Do not change the assertion to match the bug.
- **No retries and no skips to get a green run.** Keep `retries: 0`. A test that passes only some of the time is a test bug: fix it or record it in `automation-gaps.json`.
- **Keep the suite fast.** A passing browser test against a local app takes a few seconds. If one takes more than 10 seconds, find the slow step in its trace and fix the test before you run the full suite.

## Required tooling: eyes on the UI, not just the API

Every agent in a run must have the SAME tools, or the comparison measures the setup, not the agent. Testing frontend features needs a real browser. A **Playwright MCP server** (or equivalent) is required, not optional:

- Backend routes: plain HTTP (curl/fetch).
- Frontend features: drive a real browser — navigate, click, type, read what the user actually sees. An agent with no browser can only guess at the UI from code, which is not testing it.
- Provision the browser tool for every agent and confirm it (`<cli> mcp list`).

## What you need to be told

Accept a running URL, a source checkout, or both.

**The app under test.**
- A URL that is already serving, or
- a local project you boot yourself. Read its README or package.json, start it (`npm run dev`, `docker compose up`, whatever it uses), and wait until it answers.

Confirm it responds before you test anything. Pointed at a dead app you will produce a confident empty report.

**The optional source.**
- A local folder, or
- a git URL. Clone it, then work from the clone.

Run all six stages when the frontend and backend source are available. For a URL-only run, inventory and test what you can observe, skip the unit and regression stages unless regression tests were requested, and mark source-based coverage unknown. If only one part of the source is available, run the applicable stages and name the missing scope.

Optionally a pull request URL, which aims the run at regression around that change.

Use Playwright Test for automated UI and API tests. Reuse the app's Playwright setup when available. For a URL-only run, `--tests playwright` requests automated regression tests as well.

Work in the current directory. Write the output files there.

## Tools every run uses

The methodology is what matters, not the exact tool:

- **API layer** — any HTTP client (`curl`, `fetch`).
- **UI layer** — a real browser via Playwright MCP (required, see above).
- Run the repository helpers from the directory containing this skill's `package.json`. Pass absolute paths for the target checkout, test specs, and output files. Use `crawl` to seed the UI inventory, `run-specs` to run Playwright Test, `coverage-audit` to calculate coverage, and `bug-report` to render the final HTML.

---

## Stage 1 — Review the source and map the app

Review frontend and backend business rules, rendering conditions, handlers, and persistence. Record suspected functional defects with their source location and expected behavior. Use them to choose unit tests and live cases. Build the inventory independently of the automated suite:

- **Feature list** — every action or outcome the app supports. List create, edit, delete, filtering, pagination, toggles, and other independently testable behaviors. Read route registration, UI components and conditions, and backend rules. Trace each editable field to its save and read-back behavior. Check logged-out and logged-in navigation, ownership, empty and populated states, confirmation and cancellation, and conditional interactions. Use both source and browser evidence to reconcile the inventory. Record inaccessible states, uncertain requirements, and unexplained omissions under `unresolved`.
- **Route list** — every backend route the server registers. Read the entry file plus every handler. Enumerate ALL of them; the count is your denominator. A quick way to get the full count before reading handlers, adapt to the framework:

```bash
# rough count — catches app.get(...) and router.post(...) in .js and .ts
grep -rhoE '\.(get|post|put|patch|delete|all)\([^,)]*' <dir> \
  --include='*.js' --include='*.ts' | sort -u | wc -l
```

This is a starting number, not the answer. It over-counts chained calls and misses
routes built dynamically. The real denominator comes from reading the route files.

Map controls from frontend source, including reusable components. Compare against the running UI across routes, authenticated roles, dialogs, and relevant feature states. Record a stable selector per control on each page. Prefer a unique test ID or element ID and scope repeated controls to a form or row pattern. Keep unreachable controls with known selectors in the inventory and list unresolved controls, inaccessible states, and crawl limits in `notes`. Capture the API calls each page fires (method, path, status) for discovery.

Write `ui-map.json` (pages, elements, observed calls) and `api-surface.json` (one entry per route: method, path, what it does, required fields, the status codes the handler can really return, whether it needs auth). Do not invent a status code or a validation rule you did not read in the handler; leave it blank and note the gap.

Write `feature-inventory.json` with a stable ID, short title, and repo-relative source references for each feature. For each feature, record its specific scenarios and the layers needed to test them. Include the normal workflow and the applicable invalid input, boundary, persistence, and ownership cases. Use `ui` for behaviors a user can exercise in the real app, `api` for direct endpoint checks, `unit` for isolated rules, and `ui_mocked` for conditions that require a substitute response. Every `userFacing` feature needs a real `ui` scenario. Use separate scenarios for distinct expected outcomes, including failures that a user should see.

```json
{
  "features": [{
    "id": "profile-bio",
    "title": "Edit and save a profile bio",
    "source": ["src/pages/ProfileSettings.tsx", "server/profile.ts"],
    "userFacing": true,
    "scenarios": [{ "id": "save-and-reload", "title": "The new bio survives a reload", "layers": ["ui", "api"] }]
  }],
  "unresolved": []
}
```

## Stage 2 — Write and run unit tests

Use the test runner and coverage tooling for each source project's stack. Add focused tests for business rules, validation, calculations, boundaries, and suspected defects. Derive expected results from the requirements and inputs. Write reusable tests in the test checkout and run them with isolated fixtures or test doubles. Collect line and branch coverage from the unit run and keep the runner's raw reports with the QA results. Include eligible source files the suite never imports if the coverage tool supports it.

Give each unit test a stable case ID and prefix its runner-visible test name with that ID followed by a colon. Preserve the native report with test names and verdicts. Write `unit-test-results.json` as an array such as `[{"caseId":"bio-unit-01","status":"passed","report":"unit/vitest-results.json"}]`. Each `report` points to the raw runner result inside the QA output directory. Include the corresponding `unit` cases in the plan. Review the per-file coverage and add meaningful tests for uncovered app rules and branches, then rerun and keep the final reports.

Write `unit-coverage.json` with `frontend` and `backend` entries. For an Istanbul JSON summary, use `{"command":"…","report":"relative/path/to/coverage-summary.json","format":"istanbul"}` and let the audit read its totals. For another format, include `lines` and `branches` with the runner's measured `covered` and `total` counts alongside `command` and `report`. If a component cannot produce coverage, use `{"blocked":"specific reason"}`. Leave a failing test for a confirmed defect and preserve its runner output.

## Stage 3 — Write the test plan

Before the live walkthrough, write `test-plan.json` so a person can execute each case from its setup, specific inputs, ordered steps, and expected outcome.

- Link every case by `featureId` and `scenarioId`. Write cases for every layer listed for each scenario and direct API cases for each inventoried endpoint. Put the API method and templated path from `api-surface.json` in each API case's `endpoint`. Review the inventory against the plan before the walkthrough.
- For each feature, write the cases from "What to test" above that apply: happy path, negative path, edge, state and persistence, correct user's data, regression.
- Pick the layer per case: `ui` for a flow a user performs, `api` for bad payloads and status codes, `ui_mocked` for a server failure the real backend will not produce on demand.
- Rank by risk. `high` is a feature where a bug loses data, blocks a core flow, or affects every user.
- Each case is concrete: the exact steps and the exact expected result. "Check login works" is not a test case.

```
{ "summary": "what the app is, what this plan covers, and what it does not",
  "riskAreas": [ { "area": "Settings", "risk": "high", "reason": "saves the account password" } ],
  "cases": [ {
    "id": "settings-03",
    "title": "Saving a new profile bio survives a reload",
    "feature": "Profile settings",
    "featureId": "profile-bio",
    "scenarioId": "save-and-reload",
    "preconditions": ["A disposable test account exists with a known password"],
    "layer": "ui",
    "endpoint": "PUT /api/user",
    "risk": "high",
    "why": "every profile edit goes through this form",
    "steps": ["Log in", "Open Settings", "Set Bio to 'I write test cases' and click Update", "Reload Settings"],
    "expected": "The Bio field still shows 'I write test cases'"
  } ] }
```

Leave `result` empty now. Stage 4 fills it.

## Stage 4 — Test every feature

Walk through every browser and API case in `test-plan.json` against the running app. Drive the browser for user workflows and use HTTP for direct API checks. Unit cases use the stack's unit runner in Stage 2.

After each case, set its `result` to `pass`, `fail`, or `not run: <reason>`. For a completed walkthrough case, add `walkthrough` with `observed` (the actual visible behavior or HTTP outcome) and `evidence` (relative paths to saved snapshots, screenshots, or sanitized request/response records). Leave these fields out for cases you could not walk through. Playwright Test results belong in `results.json`. Record reproduced product defects in `findings.json` using the case ID. Use a disposable app instance and isolated test data.

When testing shows something the plan missed, add it to `feature-inventory.json` and `test-plan.json`, run it, and record the result. Record walkthrough results from the walkthrough itself.

A bug counts only if you reproduced it live. Capture the evidence as you go:

- **Screenshot every bug.** The moment you see a bug on screen, take a screenshot with the browser tool and save it to a file. Put that file path in the finding's `screenshot` field. For an API-only bug with no screen, screenshot is optional.
- **Record the relevant calls.** For an API bug, put the method, path, status, and relevant request and response fields in `calls`. Remove authorization headers, cookies, tokens, and private data before saving evidence. Use disposable test data for screenshots and recordings.
- Also record the human `reproduction` steps and the `expected` vs `observed`.

## Stage 5 — Build and run the regression suite

Automate the browser and API cases in `test-plan.json` with Playwright Test. Use UI tests for user flows and direct API integration tests for response and persistence behavior. Record a reason in `automation-gaps.json` keyed by case ID for any case you cannot automate. Keep app setup and data isolation repeatable. Use one reason to fail per test and prefix titles with the plan ID, such as `settings-03: saving the profile keeps the old password`. Tests for confirmed defects assert the expected behavior.

Follow the rules in "Test automation good practices" for every test in the suite. The `run-specs` helper checks the spec files against those rules before it starts Playwright. It stops when it finds a sleep, an idle wait, a write to the app's database, a retry setting or a focused test, and it prints each line to fix. Run the check alone with `npm run lint-specs -- --specs <absolute-spec-directory>`. After a run, the helper lists each passing test that took more than 10 seconds.

Use role and label locators for UI cases, `request` for direct API calls, and `page.route()` for mocked UI cases. Assert status, response data, and state as appropriate. Set `retries: 0`, `screenshot: "only-on-failure"`, `video: "on"`, and `trace: "retain-on-failure"` in the Playwright config.

Enable runtime coverage while generating the tests. Write one JSON document per case or observed action into the directory given by `process.env.QA_EVIDENCE_DIR`. Each file needs a unique name so parallel tests can write independently. Skip writing evidence when the variable is unset so the suite can run independently of the audit helper.

```json
{
  "caseId": "settings-03",
  "controls": [{ "page": "/settings", "selector": "#bio" }],
  "requests": [{ "method": "PUT", "path": "/api/user", "kind": "real", "assertion": "passed" }],
  "uiAssertion": { "page": "/settings", "status": "passed" }
}
```

Emit a case record when its test body starts. Record a control after its click, fill, selection, or toggle executes, using the matching page and selector from `ui-map.json`. Record actual first-party responses as `real`, `mocked`, or `setup`. Use the observed request method and URL path. Add `assertion: "passed"` or `"failed"` only after a response or persisted-state assertion executes. Save interaction and request evidence as it happens so an ensuing assertion failure preserves earlier evidence. Keep request bodies, tokens, and test input values out of coverage evidence.

For each UI case, record `uiAssertion` from the live page after evaluating the case's expected visible behavior. Record `failed` when that assertion fails, then rethrow so the runner records the failure. For each direct API case, record the assertion result on the real request to its planned endpoint. A setup action, navigation by itself, or a test that never reached its assertion does not satisfy the feature audit. A failing case can satisfy it when the assertion ran and triage independently confirmed a product defect.

Before the full run, run two or three browser cases that you expect to pass. If one takes more than 10 seconds, find the slow step in its trace and fix the test first.

Run the suite with the helper to keep its output, screenshots, videos, and traces under the QA output directory. Run it one time, as one command that you wait for, and send its output to `playwright-run.log` in the QA output directory so that a person who follows the run sees the progress.

```bash
npm run run-specs -- --specs <absolute-spec-directory> --url <app-url> --out <qa-output>/results.json > <qa-output>/playwright-run.log 2>&1
```

Do not start the suite in the background and wait for `results.json` in a loop. If the command ends before the suite does, read `playwright-run.log` and the saved traces for the slow or stuck cases and fix them. Do not start the same suite again without a change.

For a custom Playwright config, pass `--config <path>` and provide the spec selection as Playwright's positional path filter. A failed test yields a nonzero exit and still writes its result. If setup prevents any test from running, record the specific blocker and use `[]` in `results.json` so the audit shows missing execution. Triage failures as `product_bug`, `test_bug`, `environment`, or `inconclusive` and save the evidence in `triage.json`.

## Stage 6 — Publish the report and coverage

Write `findings.json` and `coverage.json` using the execution evidence. Fill every result in `test-plan.json`.

`findings.json`:
```
{ "findings": [ {
  "caseId": "the test-plan case that found it, e.g. settings-03",
  "title": "short description of the wrong behaviour",
  "feature": "the feature it belongs to",
  "endpoint": "METHOD /path or the UI page",
  "severity": "high | medium | low",
  "reproduction": "the exact steps or request",
  "calls": ["METHOD /path -> status, and the request/response detail (API bugs)"],
  "screenshot": "relative/path/to/screenshot.png (the wrong screen; omit for pure API bugs)",
  "observed": "what actually happened, with status code / screen state",
  "expected": "what should have happened"
} ] }
```

`coverage.json`, one row per route inventoried in Stage 1:
```
{ "coverage": [ {
  "route": "METHOD /path",
  "feature": "which feature",
  "cases": ["the test-plan case ids that exercise this route"],
  "result": "ok | bug (see findings) | could not test: <reason>"
} ] }
```

The number of coverage rows must equal the number of routes the server registers. Fewer means you missed routes; go back to Stage 1.

For a source-backed run, run `npm run coverage-audit -- --dir <qa-output> --check`. Review the feature rows and fix gaps by adding or correcting the plan, tests, or evidence. Run the affected tests again and regenerate the audit from the resulting files. Finish with a complete audit or report exactly which items are blocked. Include feature coverage, unit line and branch coverage, UI control interactions, and endpoints reached and verified. After a URL-only walkthrough, report source-backed coverage as unknown.

Build the HTML from the plan, findings, and available automated results. The HTML opens locally, embeds finding screenshots, and links to the audit and the automation artifacts beside the report. Include any blockers and reasons for uncovered features in the delivered files.

The filename MUST carry the date, timestamp and the model that ran it, so reports can be compared later:
`bug-report-<YYYY-MM-DDTHH-MM-SS>-<model>.html`

You build this yourself. The generator is provided; run it from the skill's repo:

```
npm run bug-report -- \
  --findings <path>/findings.json --plan <path>/test-plan.json --model "<the model label you were told you are running as>" \
  --audit <path>/coverage-audit.json --results <path>/results.json \
  --app "<app name>" --url "<target url>" --out <path>
```

Omit `--audit` and `--results` if those stages did not apply. If the generator is unavailable, build an equivalent HTML file with the same evidence and artifact links.

---

## What never goes in the report

- A cause you did not confirm. No "possible cause", no "likely mechanism", not even labelled as a guess. A labelled guess still steers the reader away from the evidence.
- A conclusion dressed as an observation. Write what you saw, not what you concluded from it.
- Anything you cannot point at a request, a screen, or a screenshot for.

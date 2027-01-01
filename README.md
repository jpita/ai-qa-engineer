<div align="center">

# ai-qa-engineer

**Build and run a comprehensive functional test suite for a web app.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Playwright](https://img.shields.io/badge/browser-Playwright-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev)
[![Agent launchers](https://img.shields.io/badge/agent%20launchers-7-8A2BE2)](#supported-agents)

[Example report](https://jpita.github.io/ai-qa-engineer/examples/conduit/bug-report-2026-09-02T19-22-17-claude-sonnet-5.html) · [Quickstart](#quickstart) · [Supported agents](#supported-agents) · [Evaluate an agent](#evaluate-an-agent)

</div>

Give your coding agent a web app’s source code and a running test instance. It
maps the app, writes and runs unit tests, works through a browser and API test
plan, and generates and runs a Playwright regression suite. You get reusable
tests, a bug report with evidence, and an audit of what the tests covered.

The benchmark goal is to complete the same first-pass scope as a five-person QA
team in under an hour. A comparison on the same app and test scope would measure
elapsed time, confirmed defects, and remaining coverage gaps.

Use it to check sign-up, forms, search, saved data, calculations, and other features
that should work for a user. It focuses on functional correctness. Security testing
requires a separate workflow.

## What you get

- **A test plan:** cases with inputs, actions, expected results, and risk levels.
- **A bug report:** reproduced failures with expected and observed behavior,
  screenshots, and relevant server requests.
- **A coverage audit:** unit line and branch coverage, UI controls exercised, and
  API endpoints reached and verified. The audit lists gaps in the tested scope.
- **Regression tests:** reusable Playwright UI and API tests for source-backed runs,
  with evidence explaining failed tests.

The skill requires the agent to reproduce a bug before reporting it. Review the
report and its evidence to confirm that the conclusions match what was tested.

[![Example bug report with severity, test results, and coverage](docs/images/bug-report-summary.png)](https://jpita.github.io/ai-qa-engineer/examples/conduit/bug-report-2026-09-02T19-22-17-claude-sonnet-5.html)

## Quickstart

This example uses Claude Code. Before starting, you need:

- Git, Node.js 20 or later, and npm.
- Claude Code installed and signed in.
- A running web app and access to its frontend and backend source code.

### 1. Install the repository helpers

```bash
git clone https://github.com/jpita/ai-qa-engineer.git
cd ai-qa-engineer
npm install
npx playwright install chromium
```

### 2. Connect a browser to Claude Code

The Playwright MCP server gives the agent tools to open pages, click, type, and
inspect browser requests. User scope makes the browser tools available when you
open Claude Code in the report folder.

```bash
claude mcp add --scope user playwright -- npx -y @playwright/mcp@latest --headless --isolated
```

### 3. Install the skill

From the repository root, link the skill into Claude Code's skills directory:

```bash
mkdir -p ~/.claude/skills/ai-qa-engineer
ln -s "$PWD/SKILL.md" ~/.claude/skills/ai-qa-engineer/SKILL.md
```

### 4. Ask the agent to test your app

Create a folder for the reports and open Claude Code there:

```bash
mkdir -p qa-results
cd qa-results
claude
```

In Claude Code, enter the following request. Replace the URL and source path with
your running app's address and the absolute path to its code:

```text
/ai-qa-engineer --url http://localhost:3000 --source /absolute/path/to/your-app
```

The source can also be a Git repository URL. If you provide only a source folder
or repository URL, the skill directs the agent to start the app before testing.
Setup still depends on the app's dependencies and configuration.

Runs with source include a code review, unit tests, a browser and API walkthrough,
and automated UI and API integration tests in Playwright. With just a URL, the
skill runs a walkthrough and marks source-based coverage unknown. Add
`--tests playwright` to also request regression tests for that URL.

### 5. Open the report

Look in the folder where you started Claude Code for
`bug-report-<date>-<model>.html`. Open it in a browser. The file contains the test
results, bug details, and embedded screenshots. Keep the output directory together
so the coverage details, videos, screenshots, and traces stay linked. Before
sharing the report, check the evidence for credentials, personal data, and other
private information.

Agents can run commands with your configured permissions. Use a disposable test
app and read the [macOS sandbox guide](docs/SANDBOX-MACOS.md) when you need to
restrict access to local files.

## Supported agents

The repository includes launchers for Claude Code, Codex, Grok, Kimi,
DeepSeek through Reasonix, Antigravity, and GitHub Copilot. Each agent needs a
supported model, authentication, and working browser tools.

For another agent, supply [SKILL.md](SKILL.md) as its instructions and follow the
[agent setup guide](docs/QUICKSTART.md). Launcher model defaults and environment
overrides are configured in [scripts/models.env](scripts/models.env).

Before using a launcher, check that the agent can reach the target app through its
browser tools. The [browser preflight](docs/QUICKSTART.md#comparing-full-site-runs)
checks this against a running app. Launcher support alone does not establish that
an agent completed a QA assessment.

## How testing works

The agent reviews the source for functional defects and inventories features, UI
controls, and HTTP endpoints. It writes and runs unit tests using the app's test
stack, then writes a test plan covering ordinary use, invalid input, boundaries,
and persistence. It executes the plan with Playwright MCP and direct HTTP calls.

For a suspected bug, it repeats the behavior and records the evidence. The report
states what happened, what should have happened, and how to reproduce it. Routes
that could not be tested remain visible as coverage gaps.

The agent turns the plan into reusable Playwright UI and API integration tests,
runs them, and triages failures. Playwright keeps browser videos for passing and
failing tests, plus screenshots on failure. The audit checks every inventoried
feature for planned cases and execution evidence. Each user-facing feature needs a
real browser test. The report also shows unit coverage, API checks, and the UI
controls the tests used.

## Output files

| File | Contents |
| --- | --- |
| `test-plan.json` | Test cases, expected results, risk levels, and execution results |
| `findings.json` | Reproduced bugs and supporting evidence |
| `coverage.json` | Backend routes, test status, and reasons for gaps |
| `unit-coverage.json` | Frontend and backend unit coverage and links to the raw reports |
| `feature-inventory.json` | Source-backed features, scenarios, and the test layers they require |
| `unit-test-results.json` | Unit case outcomes and paths to native runner results |
| `results.json` | Automated test outcomes, artifact paths, and recorded coverage evidence |
| `coverage-audit.json` | Planned and tested features, browser coverage by feature, and unit, UI interaction, and API coverage |
| `bug-report-<date>-<model>.html` | Standalone report with embedded screenshots |
| `specs/` | Automated Playwright UI and API integration tests |
| `triage.json` | Explanations and evidence for failed regression tests |

Focused agent evaluations use a smaller [output contract](docs/EVALS.md#trial-artifacts).

## Examples

- [Conduit report](https://jpita.github.io/ai-qa-engineer/examples/conduit/bug-report-2026-09-02T19-22-17-claude-sonnet-5.html):
  inspect the report layout, reproduction steps, and screenshots. The underlying
  [findings and coverage files](examples/conduit) are included in the repository.
- [OWASP Juice Shop](examples/juice-shop): inspect a test plan, generated Playwright
  tests, and explanations of failed tests. This example covers part of the app.

## Evaluate an agent

The evaluation tools check whether an agent can find planted defects and correctly
recognize working behavior. Each one has a broken and a fixed version:

- **Defect discovery:** finding the seeded defects in an expenses app from its
  requirements, without the source or a hint about what is wrong. Two harder apps, room
  bookings and a shop checkout, work the same way.
- **Discovery without requirements:** finding 12 seeded defects in a studio app with six
  screens, from a short product description only.
- **Backend code:** finding the seeded defects by reading server code, with no running app.
- **Frontend code:** finding the seeded defects by reading page code, with no running app.

A passing assessment requires the correct conclusion and matching findings. With a running
app it also requires recorded browser activity and a screenshot.

To inspect the workflow without calling an AI model, run the scripted browser
reference from the repository root:

```bash
npm run eval:demo
```

Open the `report.html` path printed by the command to inspect the conclusions and
evidence. This checks the evaluation tools; it does not measure an AI model.

| Goal | Guide |
| --- | --- |
| Evaluate an installed agent CLI | [Local evaluation setup and scoring](docs/EVALS.md) |
| Score a full QA pass against known bugs | [Conduit scoring](docs/EVALS.md#score-a-full-qa-pass-on-conduit) |
| Inspect scores, evidence, and timings | [Local reports](docs/EVALS.md#timings-in-the-report) |

One eval is one attempt by one agent. The report shows how many of the planted
bugs it found (8 in most tasks, 12 in `studio`) and how many false alarms it raised. The tasks do not score report quality or the generated test code.
Add `--no-skill` to see what the agent does [without the QA skill](docs/EVALS.md#does-the-skill-help).

## Documentation

- [Full setup guide](docs/QUICKSTART.md): agent setup, target apps, and launchers.
- [Run it unattended](docs/QUICKSTART.md#run-it-unattended): CI jobs and Claude scheduled tasks.
- [QA skill](SKILL.md): testing instructions and report requirements.
- [Evaluation guide](docs/EVALS.md): local agent assessments and evidence checks.
- [Sandbox guide](docs/SANDBOX-MACOS.md): restricting local file access on macOS.

## License

[MIT](LICENSE).

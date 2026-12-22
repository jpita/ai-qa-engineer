# Quickstart

Point an agent at a running app, get back a bug report with screenshots and repro steps.

## Choose a workflow

| Goal | Start here |
| --- | --- |
| Test your own app and produce a full QA report | Follow this guide below. |
| Check the eval without calling a model | Install the repo dependencies and Playwright Chromium, then run `npm run eval:demo`. See [EVALS.md](EVALS.md). |
| Score a local agent on the broken/fixed QA tasks | [Local eval runner](EVALS.md#run-a-real-agent). |
| Compare Claude Code and Codex in fresh Docker containers | [Harbor setup and comparisons](HARBOR.md). |

## Requirements

- Node 20+
- An agent CLI you are logged into. Claude Code, Codex, Grok, Kimi, DeepSeek (the `reasonix` CLI), Antigravity (`agy`) and Copilot can use the skill — it is plain markdown.
- A real browser. The full-site commands below use Playwright MCP; the focused evals execute Playwright code directly and do not require MCP setup.
- Docker with Compose v2 if you use `npm run app:up` for Juice Shop. Harbor additionally needs Buildx and the [pinned Harbor runner](HARBOR.md#setup). The local eval needs no Docker.
- This repo cloned with `npm install` run in it, if you want the `npm run *` helpers.

## Agent and model snapshot

Checked 9 October 2026 against installed CLIs and the latest
[job toolkit evaluations](https://github.com/jpita/job-hunt-kit-template/blob/4582b18/evals/BENCHMARKS.md).
These are observed host versions, not automatic installation pins.

| Agent | Observed CLI version | Full-site default selector |
| --- | --- | --- |
| Claude Code | `2.1.289` | `claude-haiku-5-5` |
| Codex | `0.160.0` | `gpt-6-luna` |
| Grok Build | `1.0.46` | `grok-4.7` |
| Kimi Code | `0.40.1` | `moonshotai/kimi-k3` |
| DeepSeek / Reasonix | `1.36.0` | `deepseek-pro` → `deepseek-v4-pro` |
| Antigravity | `1.2.14` | `gemini-3.8-flash-low`, low effort |
| GitHub Copilot | `1.0.93-1` | `auto` |

The toolkit evaluated text classification, not browser QA. Gemini has no completed
result there. Reasonix Pro produced ten valid answers but reported successful
completion on only four; Flash's compatibility check returned exit 1. Both
launchers preserve command failure even when output looks correct. A successful
launcher exit alone still does not validate QA artifacts.

Copilot Auto served Luna in one toolkit check; it can choose another model on the
next run. Kimi needs the provider prefix, and Reasonix needs its configured alias.
Confirm the served model in logs and run the browser preflight before a comparison.
Model overrides such as `MODEL_CLAUDE=claude-sonnet-5-5` are preserved.
`KIMI_BIN` and `ANTIGRAVITY_BIN` can override the launchers' executable paths.
Reasoning settings are CLI defaults unless explicitly passed, except Antigravity's
configured effort. The toolkit's verified low-effort runs are not reproduced by
changing a model selector alone. See [official Codex configuration](https://developers.openai.com/codex/config-reference)
and [Claude model configuration](https://code.claude.com/docs/en/model-config).

## 1. Wire the browser

```bash
claude   mcp add playwright -- npx -y @playwright/mcp@latest --headless --isolated
codex    mcp add playwright -- npx -y @playwright/mcp@latest --headless --isolated
reasonix mcp add playwright -- npx -y @playwright/mcp@latest --headless --isolated
agy      mcp add playwright npx -y @playwright/mcp@latest --headless --isolated
```

Grok and Kimi read JSON instead (`~/.kimi-code/mcp.json`):

```json
{ "mcpServers": { "playwright": { "command": "npx",
  "args": ["-y", "@playwright/mcp@latest", "--headless", "--isolated"] } } }
```

Confirm with `claude mcp list` before running anything.

## 2. Start a target

Two apps this has been run against. Pick either — the skill is the same. Note where you cloned it; step 3 needs the source path.

| | Stack | Why |
| --- | --- | --- |
| **Conduit** (RealWorld) | React + Express + Sequelize | register, login, articles, comments, follows, favourites. Small enough to read in full |
| **OWASP Juice Shop** | Angular + Express | bigger surface, 100+ routes, one Docker command |

### Juice Shop

```bash
npm run app:up          # docker compose, pinned to v20.2.0, waits for healthy
```

Runs on `:3000`. A committed example run is in [`examples/juice-shop/`](../examples/juice-shop).

### Conduit

```bash
git clone https://github.com/TonyMckes/conduit-realworld-example-app.git conduit
cd conduit && npm install && npm install -w backend sqlite3

cat > backend/.env <<'EOF'
PORT=3001
JWT_KEY=local_dev_only
DEV_DB_DIALECT=sqlite
DEV_DB_STORAGE=./dev.sqlite
EOF
```

Add `storage: process.env.DEV_DB_STORAGE,` to the `development` block of `backend/config/config.js` — the repo does not read it.

```bash
npm run sqlz -- db:migrate
npm run dev                      # frontend :3000, backend :3001
npm run sqlz -- db:seed:all      # second terminal, AFTER the app boots
```

Seed order matters: `backend/index.js` runs `sequelize.sync({ alter: true })` at boot, and that adds the columns the seeders need. Seeding first fails with `table Articles has no column named userId`.

### Either way

Check it answers before running an agent. Pointed at a dead app, the agent produces a confident empty report.

```bash
curl -o /dev/null -w '%{http_code}\n' http://localhost:3000/
```

## 3. Run

Inline the skill. A path is a file the agent may not open; inlining guarantees every agent got identical instructions.

```bash
mkdir -p ~/qa-run && cd ~/qa-run
SKILL="$(cat /path/to/ai-qa-engineer/SKILL.md)"   # wherever you cloned it
APP=http://localhost:3000
SRC=/path/to/the/app/source          # the checkout you are running, or a git URL to clone

TASK="Follow the QA skill below EXACTLY.
The running app is at: $APP
The app source is at: $SRC
Review the code and inventory features, controls, and endpoints. Run the unit tests, live walkthrough, and automated UI and API suites before producing the report and coverage audit.
Use HTTP for the API layer and the Playwright MCP browser for the UI layer.
Requested model selector: claude-haiku-5-5
Use the helper scripts in /path/to/ai-qa-engineer for test execution, coverage, and the final report.

===== SKILL =====
$SKILL"

claude -p "$TASK" --model claude-haiku-5-5 --effort high --permission-mode bypassPermissions
```

`--effort high` buys more reasoning per step. A thorough run is long: it reads the
whole codebase and exercises every route, so expect it to keep working for a while.

If the app proxies its API through the frontend port (Conduit does: Vite forwards
`/api` to `:3001`), one URL is enough. If not, tell the agent both.

| CLI | Command |
| --- | --- |
| Codex | `codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -m gpt-6-luna -c model_reasoning_effort=high "$TASK"` |
| Grok | `grok -p "$TASK" -m grok-4.7 --always-approve --no-plan` |
| Kimi | `~/.kimi-code/bin/kimi -p "$TASK" -m moonshotai/kimi-k3` |
| DeepSeek | `reasonix -p "$TASK" --model deepseek-pro` |
| Antigravity | `agy -p "$TASK" --model gemini-3.8-flash-low --effort low --dangerously-skip-permissions` |
| Copilot | `copilot -p "$TASK" --model auto --allow-all-tools --allow-all-urls` |

One-shot is the intended mode.

## Output

| File | Contents |
| --- | --- |
| `feature-inventory.json` | Features and scenarios discovered from source, with the layers required for each |
| `test-plan.json` | every test case: steps, expected result, risk, and the result once run |
| `findings.json` | one entry per bug: steps, expected vs observed, API calls, screenshot path |
| `coverage.json` | one row per backend route, with the result or why it could not be tested |
| `unit-coverage.json` | line and branch coverage for each source project |
| `unit-test-results.json` | Unit case IDs, outcomes, and paths to the native runner reports |
| `results.json` | automated test results with evidence and recording paths |
| `coverage-audit.json` | Feature and scenario coverage, unit coverage, UI interactions, and endpoints reached and verified |
| `bug-report-<timestamp>-<model>.html` | self-contained, screenshots embedded, opens with no server |

The filename carries the timestamp and model so runs stay comparable.

Focused evals instead write `result.json`, `findings.json` and a screenshot per trial, plus runner-generated grades and timing data. They do not create the full-site test plan or bug report. See the [eval output contract](EVALS.md#trial-artifacts).

## Checking the run

Open **Feature coverage** in the HTML report to see which behaviors have cases,
which were checked in the browser or over HTTP, and which still need evidence.
For a source-backed run, the launcher checks the inventory against the plan and
test results. An incomplete run still leaves a report. Each user-facing feature
requires a real browser check. A confirmed product defect can show that a case
was exercised even though the case failed.

Coverage rows must equal the routes the server registers:

```bash
# rough count — catches app.get(...) and router.post(...) in .js and .ts
grep -rhoE '\.(get|post|put|patch|delete|all)\([^,)]*' <dir> \
  --include='*.js' --include='*.ts' | sort -u | wc -l
```

This is a starting number, not the answer. It over-counts chained calls and misses
routes built dynamically. The real denominator comes from reading the route files.

Use the API results to see which inventoried routes had a direct integration check.

## Gotchas

| Symptom | Fix |
| --- | --- |
| UI bugs the agent never saw | no browser — check `mcp list` |
| `Target crashed` | add `--no-sandbox` to the MCP args |
| MCP path-length error | `export PWTEST_SOCKETS_DIR=/tmp/pw` (macOS 104-char socket limit) |
| Grok exits clean, no output | add `--always-approve --no-plan` |
| Empty report | curl the URL yourself; the app was probably down |

## Comparing full-site runs

Use [EVALS.md](EVALS.md) or [HARBOR.md](HARBOR.md) for a scored comparison against known broken/fixed behavior. The launcher below collects full-site QA reports for manual comparison; it does not grade them against known answers.

For a run across several agents, `scripts/run-agent.sh` does what step 3 does by
hand, plus a per-agent sandbox (see [SANDBOX-MACOS.md](SANDBOX-MACOS.md)).

```bash
BASE_URL=http://localhost:3000 APP_NAME=conduit ./scripts/run-agent.sh claude --source /path/to/app
```

The full-site launcher reads model selections from [`scripts/models.env`](../scripts/models.env). Choose IDs supported by your CLI and account, and confirm the model actually served in the logs. Automatic selections and provider aliases are not immutable model versions. Harbor's eval comparison has its own portable defaults and environment overrides, documented in [HARBOR.md](HARBOR.md#compare-agents).

Before a comparison run, prove every agent can actually reach its model and drive
the browser:

```bash
BASE_URL=http://localhost:3000 ./scripts/preflight.sh all
```

It asks each agent for the page `<title>`, which only comes back right with a
working model and a working browser. Run it after any change to `models.env`.

## Warning

Every command here bypasses approval prompts: the agent gets your shell, your permissions, for the length of the run. Fine on a personal machine with a throwaway app. Not fine where `$HOME` holds SSH keys and cloud credentials — see [SANDBOX-MACOS.md](SANDBOX-MACOS.md).

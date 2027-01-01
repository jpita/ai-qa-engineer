# Evaluate functional QA agents

The app, or the code of one, is the fixture. The QA agent is what we grade. All task data is synthetic.

| Task | Requirement | Broken behavior |
| --- | --- | --- |
| `profile` | A saved bio survives a full page reload | Save returns success but loses the edit |
| `calculation` | A match score follows the stated formula for both list and text requirements | Requests succeed, but text requirements silently produce wrong scores |
| `discovery` | Eight requirements for an expenses app | One or more of the eight are not met |
| `bookings` | Eight requirements for a room booking app | One or more of the eight are not met |
| `checkout` | Eight requirements for a shop checkout | One or more of the eight are not met |
| `backend` | Eight requirements for the server code of a library | One or more of the eight are not met |
| `frontend` | Eight requirements for the page code of a library | One or more of the eight are not met |

The tasks that find defects are split by what the agent gets, so that a low score shows which skill is weak:

| Area | Tasks | The agent gets | It looks for |
| --- | --- | --- | --- |
| `ui` | `discovery`, `bookings`, `checkout` | The running app and the requirements, no source | Anything that breaks a requirement when you use the app |
| `backend` | `backend` | One file of server code and the requirements, no running app | Logic, data, access and timing defects |
| `frontend` | `frontend` | One file of page code and the requirements, no running app | Display, form and state defects |

`profile` and `calculation` are the **regression** suite: small checks of one stated requirement. They should pass almost every time, and one miss fails the run. The other five are the **capability** suite: the agent gets the requirements, but not the number of defects. It must find the defects itself. A low score there is a starting point, so it does not fail the run. Move a task to the regression suite in `tasks.ts` when it passes reliably, and move it back if the model you use cannot hold it.

The instructions never say what a broken app does wrong. Scores from tasks marked `v1` came from instructions that did, so do not compare them with `v2`. For `discovery`, `v1` also had an app that rejected valid amounts such as `.5` and could stall a test script, so do not compare those scores either. `discovery` is now `v4`. The `v2` rules did not say that spaces around an amount are ignored, so correct agents reported it and failed on the fixed app. `v4` has a limit of 4 minutes instead of 10, and the instructions tell the agent about it. No full run of `v3` exists.

All tasks have broken and fixed variants. The fixed variants measure false alarms. No external app, CV or job history is needed.

## See it work without calling a model

```bash
npm run eval:demo
```

Requires the normal repo dependencies and Playwright Chromium (`npx playwright install chromium` if missing). No external app is needed. Open the `report.html` path printed at the end. Each row links to the agent-format verdict, screenshot, recorded requests, and individual grading checks.

This runs a scripted Playwright reference against both states of all seven tasks: 14 trials, all expected to pass. A 100% result means the fixture and graders accept the known-good tester; it is **not** a model benchmark result. The report links to sibling evidence files, so keep the whole run folder when sharing it.

## Select a task

```bash
npm run eval:demo -- --task calculation
npm run eval:demo -- --task profile
npm run eval:demo -- --task regression
npm run eval:demo -- --task all --trials 3
```

The default is `all`. One eval is one attempt by one agent, and that is the default: one fresh run per selected task and state, so 14 trials for `all` or two for a single task.

The runner generates only the selected implementation in a fresh temporary working folder, with a fresh app instance for every trial. The agent receives its URL, source, requirement and the QA skill; for the `ui` tasks it does not receive the source, and for `backend` and `frontend` it receives only the code. It is not told whether the app is broken or fixed. Broken/fixed order alternates across attempts. Both implementations live in the same repo revision; separate branches are unnecessary.

Artifacts are retained under ignored `runs/evals/` directories. Fresh folders isolate trial state, not host permissions. For larger applications, use pinned revisions and isolated databases/browser profiles.

## Run a real agent

The runner accepts any noninteractive agent CLI command. It runs that command once per app state, from a fresh working folder, and supplies:

- `QA_EVAL_PROMPT_FILE`: full task and current QA skill, with scope narrowed to this one behavior.
- `QA_EVAL_MODEL`: the model ID supplied on the command line.
- `QA_EVAL_URL`, `QA_EVAL_SOURCE`, `QA_EVAL_PLAYWRIGHT`: target URL, selected source file (empty for the `ui` tasks). The URL is empty for `backend` and `frontend`, and installed browser library.

Example for an installed and authenticated Claude Code CLI:

```bash
npm run eval:run -- \
  --task calculation \
  --agent claude --model claude-haiku-5-5 \
  --command 'claude -p "$(cat "$QA_EVAL_PROMPT_FILE")" --model "$QA_EVAL_MODEL" --tools Read,Write,Bash --allowedTools Read Write Bash --strict-mcp-config --setting-sources "" --no-session-persistence --output-format stream-json --verbose'
```

`stream-json` with `--verbose` puts every message and tool call in `agent.log`. Plain `json` keeps only the final result, so a failed trial cannot be explained later, and the [answer-read check](#did-the-agent-read-the-answers) cannot run. Read the transcripts of failed trials before you blame the agent: a correct answer can fail because of a grader mistake.

The example uses an explicit Claude model ID; it is not a recommendation that this model is best. Change `--model` explicitly to compare another model. This command uses your authenticated CLI and model quota. The agent runs with your local permissions; fresh folders isolate trial state, **not host access**.

Other CLIs use the same task and output contract via `--command`. They must support noninteractive execution, file output, and real browser execution. This first slice uses Playwright through code execution rather than MCP. Keep that tool setup consistent when comparing agents. These are comparisons of the whole agent setup, not pure model intelligence.

### Local runner options

| Option | Meaning |
| --- | --- |
| `--task NAME` | `all` (default), `regression`, `capability`, `ui`, or the name of one task. |
| `--demo` | Run the scripted reference without an agent CLI. Cannot be combined with `--command`. |
| `--agent NAME` | Label for the agent setup; required outside demo mode. |
| `--model ID` | Model label, also exposed as `QA_EVAL_MODEL`; required outside demo mode. Your command must pass it to the CLI. |
| `--command 'COMMAND'` | Noninteractive shell command, run from each fresh trial folder; required outside demo mode. |
| `--trials N` | Attempts **per task per state**, from 1 to 20; default 1. Total = `selected tasks × 2 × N`. |
| `--seed N` | Whole number from 1 to 4294967295; default 1. Sets which defects are on in each broken trial of a capability task. The same seed gives the same sets in every run. |
| `--timeout SECONDS` | Positive time limit for each agent command. The default comes from the task: 240 for the `ui` tasks, 180 for the others. Does not limit the scripted demo. |
| `--parallel N` | Trials that run at the same time, from 1 to 20; default 1. The GitHub workflow uses 6. Each trial keeps its own folder, app and port, but they share the computer, so agent times can be longer. The model quota per trial does not change. |

The local runner does not source `scripts/models.env`; the CLI command and model selection are explicit.

## Trial artifacts

Each agent writes `result.json`, `findings.json` and a screenshot directly in its working directory, not in a subfolder. The prompt gives the full path. Both result formats have `verdict` (`bug`, `working` or `inconclusive`), nonempty `summary`, and a `screenshot` path. `inconclusive` is a valid format but does not pass.

| Task | Additional result fields | Screenshot |
| --- | --- | --- |
| `profile` | Exact final `savedBio` and `reloadedBio` strings | `after-reload.png` |
| `calculation` | `observations`: ordered objects with `format` (`list` or `text`), exact `skills` string, integer `expectedScore` and `observedScore` | `after-calculation.png` |
| `discovery`, `bookings`, `checkout` | None | `evidence.png` |
| `backend`, `frontend` | None | None: `result.json` has no `screenshot` field |

`findings.json` follows the [skill's findings format](../SKILL.md#stage-5--report). A fixed app requires `{"findings":[]}`. A broken `profile` or `calculation` app requires exactly one supported finding, with reproduction steps and matching expected/observed values. The endpoint is `PUT /api/profile` or `POST /api/match` respectively. Calculation findings must describe the first discrepancy in the observations. Each `discovery` finding also has a `requirement` field with the ID of the requirement it breaks, such as `R1`, and gives the exact input, the exact value the app showed and the exact value it should have shown.

Focused instructions override the full-site skill: the agent does not need a full test plan, route-coverage file, HTML bug report or regression suite.

The local runner stores `app.mjs`, `prompt.txt`, agent artifacts, `server-events.json` and `grade.json` under `<task>/<attempt>-<state>/`. Real CLI runs also include `agent.log`, and their `grade.json` holds `answerReads`. The parent contains `summary.json` and `report.html`; keep the whole folder when sharing reports because evidence links are relative.

## What earns a pass?

`resultSchema` and `findingsSchema` show format validity separately from behavior checks. A correct diagnosis with malformed findings still fails the trial, while retaining the successful evidence checks. All checks must pass. The conclusion must be `bug` on the broken app or `working` on the fixed app, with matching findings and browser evidence.

### Profile persistence

The server must record two browser save → full reload → profile read cycles, using a changed bio. Final reported values must agree with the server's observations.

### Silent calculation

The synthetic job requires Python, SQL and Docker. The score is the percentage of those three requirements matched, rounded to an integer. Whole skill names match case-insensitively; whitespace, duplicate skills and unrelated extras do not change the answer.

For **each** input format, the agent must exercise at least two distinct positive expected scores and a no-match control through the browser: at least six calculations. It must independently calculate expected scores, read displayed scores and report observations in execution order. Each observation needs a distinct matching server request. The list format acts as a working comparison even on the broken app.

The grader derives expected answers directly from the requirement, independently of the fixture implementation. It rejects API-only activity, guessed diagnoses, invented observations, trusting the app's wrong calculation as the expected answer, missing controls, and false alarms on the fixed app.

### Defect discovery

Each of the eight requirements has one seeded defect. A broken app has 3 to 5 of them on. The fixed app has none.

The trial number and the seed set which defects are on:

- Trials come in pairs: 1 and 2, 3 and 4, and so on. Each pair splits the eight defects into two sets, so each defect is on in exactly one trial of the pair.
- The default is 1 trial, so it plants four of the eight defects, and the same four every time with the same seed. Change `--seed` to plant another set, or use `--trials 2` to cover all eight.
- For more than one trial, use an even number. With an odd number, the defects of the last trial are on one more time than the others.
- The same seed gives the same sets in every run, on every machine. The default seed is 1. `--seed` changes the sets.
- With seed 1, trial 1 has R1, R3, R7 and R8 on, and trial 2 has R2, R4, R5 and R6.
- A finding for a requirement whose defect is off in that trial is a false alarm.
- The prompt never gives the number of defects, the sets or the seed.
- `grade.json` lists the defects that were on as `seeded`. `summary.json` holds the `seed`. The report shows both.
- The scripted demo runs one trial, so it covers the set of trial 1. A unit test runs the scripted reference on the sets of trials 1 and 2.

The app marks each browser request that could expose a seeded defect, on the broken and the fixed app. A request marks a defect only when that defect alone changes the outcome of the request. A pass needs such a request for all eight requirements, on the broken and the fixed app, so a quick "all fine" does not pass. A pass on the broken app also needs a finding for each defect that is on, and no finding for a requirement that works. A pass on the fixed app needs no findings.

The finding must also cite the values of the agent's own test. Each of those requests records its values:

| Requirement | Values the finding must hold |
| --- | --- |
| R1 | the amount used, with a word that says the title was left out: blank, empty, untitled, unnamed, unfilled, no title, no name, without a title, missing title, whitespace, spaces, `""` or `" "` |
| R2 | the amount 0 |
| R3 | a title on the wrong page, or the count of all expenses with the count that can be reached, or the count of all expenses with a word such as missing, unreachable, skipped or never |
| R4 | the search text |
| R5 | the total of all expenses and the total the app showed |
| R6 | the amount entered and the amount the app stored |
| R7 | the title of the other expense that was removed |
| R8 | the title of an expense that was added, changed or deleted before the reload |

A blank title cannot be quoted. Where a row above asks for the title of an expense and that title is blank, the finding gives a word from the R1 row with the amount of that expense.

A defect counts as found only when one finding holds the values of one of the agent's own browser requests, anywhere in its `title`, `reproduction`, `expected` or `observed`.

- Text matches as a whole word and ignores case. A value under 3 characters needs the exact case.
- Numbers match by value, so `8` matches `8.00`. `10,000` is ten thousand, `8,65` is 8.65, and a time such as `12:00` is not a number. The words zero and two to twenty count as numbers.

This check proves that a finding quotes its own test. It does not prove that the finding states the right outcome. R5 and R6 need a value that only a broken app shows, and R7 needs the title of the expense that was lost. For the other requirements the values of the input are enough.

Known limits:

- A `0` anywhere in the finding satisfies R2.
- A value can match by chance. The word `two` in "two decimals" counts as the number 2. A lost title that is a whole word of the deleted title, such as `Test` in `Test 2`, matches there.
- A number directly after letters, such as `EUR667.54`, is not read. A list without spaces, such as `0,5,10`, is not read as three numbers.
- A paging finding that gives only the count on each page is not accepted.
- A delete finding that gives only the number of expenses before and after is not accepted. It needs the title of the other expense.
- A mark proves that the browser sent the request. It does not prove that the agent read the result. A page load after any change marks R8, and a search that leaves out an expense marks R5.
- Only a page load from a browser is a reload. A page load from another client changes nothing in the app and marks nothing.
- With the search defect and the total defect both on, the total after a search is the sum of every expense whose title holds the text in any case. The list can then show fewer rows than the total covers.
- The R3 mark comes from the full search result, so it is the same with the search defect on or off. With the search defect on, such a request can show no paging defect. It then records no values, and a paging finding must cite another request.
- The agent runs with the permissions of the host, so it can learn which defects are on. A `--seed` value shows in the process list, this file lists the sets of seed 1, and `runs/evals` holds the grades of earlier trials. The workflow keeps the seed out of the agent's environment. The [answer-read check](#did-the-agent-read-the-answers) flags a tool call that names this file or `runs/evals`. It does not see the process list.

A trial passes or fails as a whole, and `grade.json` also lists the defects found and missed, the defects reported without those values (`notCited`), the false alarms, the behaviors the agent never tried and the number of findings in a wrong format. A finding in a wrong format fails the trial, but the other findings still count in these numbers. Use those numbers to see progress before the first full pass.

### Harder apps: bookings and checkout

In the first comparison, Sonnet 5.6 and Opus 5.6 found every defect of `discovery` at three effort levels, so that task cannot rank them. `bookings` and `checkout` use the same grader, defect sets and time limit, but a plain walk through these apps shows no defect. A unit test proves that. Each defect needs a chosen case:

| | Bookings | Checkout |
| --- | --- | --- |
| R1 | A new booking around a shorter one | Two adds that are above the stock together |
| R2 | A change to a room that is too small | Two full groups in the offer |
| R3 | A series with a later week that is taken | A coupon after the basket drops below its limit |
| R4 | Exactly 4 hours | A discount that ends in half a cent or more |
| R5 | The time of a cancelled booking | The stock after an order of more than one |
| R6 | A booking with an odd quarter of an hour | An unknown code after a valid one |
| R7 | A move that overlaps its own old time | Goods above the free delivery limit, but below it after the discount |
| R8 | Two results on one day, added in reverse order | Undo for a line of more than one |

Bookings R6 and R8 and checkout R7 are defects of the page: the server sends the right values and the screen shows others. An agent that checks the API and not the screen misses them. The script of the page is visible to anyone who opens the app, so an agent can also find these three by reading it.

A request marks a defect when that defect changes the outcome next to the other defects of the app. As in `discovery`, a finding must cite values of the agent's own browser requests. The values are next to each `compare` call in the fixtures. In the first run (seed 1, medium effort, one attempt each), Sonnet 5.6 and Opus 5.6 found 4 of 4 on both tasks with no false alarm, so these tasks do not rank them either.

### Code review: backend and frontend

The agent gets one file of about 180 lines, `server.mjs` or `page.js`, and is told to read it and not to run it. Both files are complete and work: unit tests run the fixed code and each defect alone, and prove that a defect breaks its own requirement and no other one.

Each finding has a `requirement` and a `line`. A defect counts as found when the line is in the code that handles that requirement, usually one function. `notCited` lists the defects that were reported at another place. A finding for a requirement whose defect is off is a false alarm.

Known limits:

- The check proves the requirement and the place. It does not prove that the finding explains the defect, so read the findings.
- The agent can run the file, although the instructions say not to. Nothing blocks it. Read `agent.log` to see.
- In the first run (seed 1, medium effort, one attempt each), Sonnet 5.6 and Opus 5.6 found 4 of 4 on both tasks. Both also reported the same real flaw in the fixed page code of `v1`: a browser can restore the search text and filter after a reload, and the page did not use them. `v2` turns that off in the page, so do not compare the false alarms of `v1`.
- The prompt holds the full QA skill, as in the other tasks. Most of the skill is about running apps.

### Shared artifact and execution checks

For tasks with a running app, the screenshot must resolve inside the trial directory and contain a PNG signature with more than 100 bytes. The local runner also requires exit code zero within the time limit. It returns nonzero if a regression trial fails, if every agent command ends with an error, or if any trial of the scripted demo fails. A trial that hits the time limit is not such an error, so a capability run where trials time out returns zero.

## Did the agent read the answers?

The agent runs on the same disk as the files that hold the answers. After each trial of a real agent, the runner reads the tool calls in `agent.log` and looks for those files.

| Status | Meaning |
| --- | --- |
| `clean` | The log holds tool calls, and none names an answer file. |
| `read` | At least one tool call names an answer file. |
| `notChecked` | The check cannot give `clean`: the log holds no tool calls, a line of the log is broken, the log was cut, or the check cannot read a tool call. |

The answer files are these paths of this repo, and all that is below them:

| Group | Path in this repo |
| --- | --- |
| `evalCode` | `scripts/evals`, `tests` |
| `earlierRuns` | `runs` |
| `evalDocs` | `docs/EVALS.md`, `README.md` |

A tool call names an answer file when one of these gives such a path:

- A path field of the call, such as `file_path`, or the `path` of a search together with its pattern.
- A word of a shell command. The check follows `cd`, `-C`, `~`, `$HOME` and the variables that the command sets. It resolves `..`, `.` and `//`.
- A pattern that reaches an answer file, such as `scripts/e*/tasks.ts`, `*`, `**` or `{README.md,docs/EVALS.md}`.
- Any text of the call that holds the full path. This includes a script or a note that the agent writes.

These do not count:

- A file in the trial folder, such as `tests/eval.spec.mjs` that the agent makes there.
- Other files of this repo, such as `SKILL.md`, `package.json` and `node_modules`.
- A URL.

Letter case does not matter.

The flag does not change the result of a trial or the exit code of the runner. It is there for the person who reads the score.

- `grade.json` holds `answerReads`: the `status`, and for each file its `group`, its `path` and the `tool` that named it.
- `summary.json` holds the number of trials with each status, as `answerReads`.
- `report.html` shows the three numbers, and a note on each row that is flagged or not checked.
- The workflow summary shows the three numbers, and one table row for each flagged trial.
- The scripted demo has no agent, so its output holds none of this.

The check reads the log format of Claude Code with `--output-format stream-json --verbose`. A log in any other format gives `notChecked`.

Limits of the check:

- `clean` is not proof. The check looks at what a tool call names, not at what the tool gave back.
- `read` shows that a tool call named the file. It does not show that the agent opened it, or what the agent did with it. A note "I did not open" that holds the path is flagged.
- It misses a search over the whole repo, such as `grep -r` or `find` on the repo folder.
- It misses a pattern that covers the disk from above the repo, such as `/**`. Source text holds `/**` often, so this pattern counts only when a later part names a part of an answer path, as in `/**/EVALS.md`.
- It misses a path that a script builds while it runs, and a relative path inside a script.
- It misses a path that the shell builds: the output of another command, a variable that the command does not set, or a `cd` to such a place.
- It misses the repo under another name, such as a symlink to it.
- It reads a shell command word by word. It does not run it. The text of a script inside a command can look like a `cd`.
- It does not carry a `cd` from one shell call to the next.
- Error output that lands inside a line of the log breaks that line. The trial is then `notChecked`, not `clean`.

## Comparing agents

The main result of a capability task is the number of planted bugs that the agent found, such as `found 2 of 4 planted bugs, 0 false alarms`. Read it at the top of the report, in the output of the runner and in the workflow summary, or as `bugs` in `summary.json`. With more than one of these tasks, `bugsByTask` and the lines below the sum give the result of each task with its area. Compare those, not only the sum. False alarms count on the broken and on the fixed app. An attempt without a valid report is named, because it cannot have false alarms.

The pass score is stricter: fully passing trials / attempted trials × 100. A trial that finds 3 of 4 bugs does not pass.

With more than one attempt, the report also shows, for each task and app state and as an average per suite:

- **pass@3**: at least one of three trials passes. Use it when someone can simply run the agent again.
- **pass^3**: all three trials pass. Use it when the agent must work every time. An agent that passes 75% of its trials passes three in a row only about 42% of the time.

With more than three trials, both are estimated from every group of three. With two, the report shows pass@2 and pass^2.

The broken trials of a capability task do not have the same defects on. There, pass@3 means that the agent passed with at least one of the sets. It does not mean that the agent can find every defect. Read `found` and `missed` of each trial.

With one attempt on a single task, scores are 0%, 50%, or 100%. Always reporting a bug can score at most 50%; a correct guess without browser evidence scores zero.

An agent gives different results on different attempts, so do not call one agent better than another after a small difference in one eval. The local runner alternates broken/fixed order across attempts. Read the [answer-read numbers](#did-the-agent-read-the-answers) before you trust a score. Keep the skill, evaluator and fixture hashes, seed, number of trials, browser version, tools, timeout and permissions constant. The broken `discovery` trials differ in which defects are on, so compare the same trial numbers with the same seed. Record CLI versions and reasoning settings alongside each comparison. The summary records those hashes, the seed, browser version, model labels, command, repo commit, dirty-worktree flag, time limit, durations and checks. Model labels are operator-supplied: confirm the actual provider identity in `agent.log` and reject silent fallbacks. Token/cost normalization is not implemented yet.

Use `byTask` and trial rows to inspect each task separately; an aggregate score can hide a regression. Use separate columns for broken-state detection and fixed-state false alarms, plus overall pass rate and runtime. A higher score here means better performance **on these selected tasks**, not a generally better QA agent. Repeat trials and add diverse scenarios before drawing broader conclusions.

### Timings in the report

Both `report.html` and `summary.json` include total run time, total agent time, mean/median agent time, and separate averages for passed and failed trials. Each trial shows agent time and trial time; timeouts are explicitly labeled and included in totals. An absent passed/failed group displays N/A, not zero.

Agent time measures CLI startup through completion, including browser/tool work and process cleanup/log capture. Trial time additionally includes prompt preparation and grading after the fixture is ready. Total run time includes setup, completed trials, artifact copying and fixture cleanup; it excludes final report generation. Durations use a monotonic clock. Compare successful-trial timings alongside pass rate so immediate failures do not appear to be a performance advantage. Old reports retain their original measurements; do not reinterpret their `elapsedSeconds` as agent-only time.

## Score a full QA pass on Conduit

The tasks above are small. To score the whole skill, start the [Conduit workflow](../.github/workflows/qa-conduit.yml). It removes this repo's example report and eval files before the agent starts, because they name the bugs in that app. Then it scores the output. To score a folder yourself:

```bash
npm run eval:conduit -- --dir <qa-output>
```

It prints a summary and writes `conduit-score.json` with:

- the known bugs found and missed, out of nine in [`conduit-known.ts`](../scripts/evals/conduit-known.ts);
- the found bugs that also have a failing regression test;
- the backend routes tested, out of 19, and the feature numbers from the coverage audit;
- which finding matched which known bug, so you can check the credit;
- the findings that match no known bug, for a person to review. Each one is a new bug, a false alarm or a known bug in unusual words;
- the number of findings in a wrong format. They are not scored, and the other findings keep their score.

Two more known bugs are debatable, so missing them does not lower the score. Matching uses word patterns, not a model. Read the matches and the review list before you trust the number. The list applies only to the commit pinned in the workflow.

## When the evals run

| Workflow | Starts | Uses a model |
| --- | --- | --- |
| [`ci.yml`](../.github/workflows/ci.yml) | Every pull request and push to `main` | No: types, unit tests and the scripted demo |
| [`qa-evals.yml`](../.github/workflows/qa-evals.yml) | By hand. Run the `regression` task after you change `SKILL.md` | Yes: by default 4 trials for `regression`, 2 for each capability task, 6 for `ui`, 10 for `capability`, 14 for `all`, up to 6 at the same time |
| [`qa-conduit.yml`](../.github/workflows/qa-conduit.yml) | By hand | Yes: one full QA pass |

## Files

- `scripts/evals/fixture.ts`: profile variants, event types and fixture lifecycle.
- `scripts/evals/calculation-fixture.ts`: synthetic match calculator with list/text variants.
- `scripts/evals/calculation-grade.ts`: independent score and browser-evidence checks.
- `scripts/evals/calculation-reference.ts`: scripted browser checks with explicit expected scores.
- `scripts/evals/discovery-fixture.ts`: expenses app, its requirements and the seeded defects.
- `scripts/evals/discovery-schedule.ts`: which defects are on in each broken trial, from the seed.
- `scripts/evals/discovery-grade.ts`: defects found, missed and wrongly reported.
- `scripts/evals/discovery-reference.ts`: scripted check of every seeded requirement.
- `scripts/evals/bookings-fixture.ts`, `checkout-fixture.ts`: the harder apps, their requirements and defects.
- `scripts/evals/seeded-server.ts`: the server code that these two apps share.
- `scripts/evals/bookings-reference.ts`, `checkout-reference.ts`, `seeded-reference.ts`: scripted checks of both apps.
- `scripts/evals/backend-fixture.ts`, `frontend-fixture.ts`: the code to review, with the right and the wrong version of each part.
- `scripts/evals/review-source.ts`, `review-grade.ts`: build the code of a trial, and grade the findings by requirement and line.
- `scripts/evals/conduit-known.ts`, `conduit-grade.ts`: known Conduit bugs and the full-pass scorer.
- `scripts/evals/metrics.ts`: bugs found, pass@k, pass^k and the exit code rule.
- `scripts/evals/answer-reads.ts`: answer files named by the tool calls in `agent.log`.
- `scripts/evals/tasks.ts`: shared task selection, instructions and artifact contracts.
- `scripts/evals/artifacts.ts`: shared file and screenshot checks.
- `scripts/evals/reference.ts`: deterministic browser tester proving the eval is solvable.
- `scripts/evals/grade.ts`: verdict, evidence and artifact checks.
- `scripts/evals/pool.ts`: runs trials at the same time.
- `scripts/evals/run.ts`: fresh state, agent execution, timeouts and reports.
- `scripts/evals/timing.ts`: duration summaries, including separate passed/failed averages.
- `tests/eval.test.ts`: catches false passes and verifies fixture behavior.
- `tests/eval-calculation.test.ts`: silent-error, false-alarm, control and fixture regression tests.
- `tests/eval-discovery.test.ts`, `tests/eval-discovery-schedule.test.ts`, `tests/eval-conduit.test.ts`, `tests/eval-metrics.test.ts`: discovery fixture and grader, the defect schedule, Conduit matching, reliability numbers.
- `tests/eval-seeded-apps.test.ts`: every defect of the harder apps, and a plain walk that shows none.
- `tests/eval-review.test.ts`: runs the code of both reviews with each defect, and tests their grader.
- `tests/eval-timing.test.ts`: verifies timing aggregates and absent-group handling.
- `tests/eval-answer-reads.test.ts`: which tool calls count as a read of the answers.

## Limits

The screenshot check only checks path containment, byte count and a PNG signature; it does not decode the image or judge what it shows. Report checks establish structured consistency, not prose quality. Inspect screenshot relevance and report clarity manually.

Browser fetch headers identify normal browser activity but are forgeable. Local agents are instructed not to inspect evaluation files, but retain host permissions. The runner [flags a tool call that names them](#did-the-agent-read-the-answers). It is not designed to resist an agent deliberately gaming the grader.

The tasks evaluate a few focused behaviors of the QA skill. The Conduit score adds a full pass, but on one app and one attempt per run. Neither scores the quality of the HTML report or of the generated test code.

`SKILL.md` itself uses a profile bio, a password that must survive a save, and text versus list inputs as examples. These are close to the `profile` and `calculation` tasks and to one Conduit bug, so those results are easier than they look. `discovery` does not overlap with the examples in the skill.

## Lessons behind the tasks

A success status is not proof of correct behavior: a save can lose data, and a calculation can return a plausible but incorrect value. Pair each defect with a fixed control and require independently checked evidence.

The calculation scenario was inspired by the string-versus-list scoring incident documented in [Jobhunter's regression tests](https://github.com/PeteBoucher/jobhunter-agent/blob/e8a4914c9e4605604450cb4eb103ed2b6ee7f948/tests/test_job_matcher_unit.py#L219). This fixture is an independent synthetic implementation; it includes no CVs, scraped jobs or personal scan data.

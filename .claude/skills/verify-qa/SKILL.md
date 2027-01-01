---
name: verify-qa
description: Pick and run the right check after a change in this repo (scripts, eval fixtures and graders, the root SKILL.md, launchers, docs), then report the evidence. Use before reporting any change here as done, and when asked "verify", "check your work" or "does it still work". Not for testing another web app, that is the ai-qa-engineer skill.
---

# Verify a change in this repo

This file says which command proves which change.

## 1. List what changed

```bash
git status --short
git diff --stat main...HEAD
```

## 2. Run the free checks

Standing permission: run these without asking. They call no model. CI runs the same three.

| Changed | Command | Pass |
|---|---|---|
| Any `.ts` file | `npm run typecheck` | Exit 0 |
| `scripts/`, `tests/` | `npm test` | All tests pass |
| `scripts/evals/` | `npm run eval:demo` | Every trial passes |

`eval:demo` runs a scripted tester. A pass proves the fixtures and graders work. It says nothing about a real agent or about the root `SKILL.md`.

For a new or changed grader, also show that it rejects a wrong answer. Add or point to a unit test that feeds it one.

## 3. Ask before these

Say what the run costs, then wait for a yes. Each run needs its own yes.

**The root `SKILL.md` changed.** No free check covers it. Only a real agent run does:

```bash
npm run eval:run -- \
  --task discovery --trials 1 --parallel 2 \
  --agent claude --model claude-haiku-5-5 \
  --command 'claude -p "$(cat "$QA_EVAL_PROMPT_FILE")" --model "$QA_EVAL_MODEL" --tools Read,Write,Bash --allowedTools Read Write Bash --strict-mcp-config --setting-sources "" --no-session-persistence --output-format stream-json --verbose'
```

- `--trials 1` is 2 agent runs of at most 4 minutes each: one on a broken and one on a fixed app. It is the default: one eval is one attempt. Report the bugs found and the false alarms, such as "5 of 8, 0 false alarms".
- `--task all` is 10 agent runs. Propose it for a change to how the agent finds bugs in code as well as in a running app.
- To see what the skill adds, propose a second run with `--no-skill`. It costs the same again.
- `--parallel N` runs that many attempts at the same time. It does not change the quota per attempt.
- One attempt is weak evidence. Compare with an earlier run of the same model, task and trial count.
- Read `agent.log` of a failed trial before you blame the agent. The grader can be wrong.

**Live or shared targets.** The `Agent evals` and `qa-conduit` workflows on GitHub also need a yes.

## 4. Check what the tests cannot see

- `docs/` or `README.md`: run each command you changed, or say it was not run.
- Report HTML: open the `report.html` path that the eval prints and look at the changed part.

## 5. Report

One table: what changed, the command, the result line it printed.

- List each check that did not run, and why.
- If the root `SKILL.md` changed and no agent run happened, say "not tested with a real agent".

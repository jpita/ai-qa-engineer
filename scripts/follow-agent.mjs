#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    root: { type: "string" },
    since: { type: "string" },
    once: { type: "boolean" },
    status: { type: "boolean" },
    watch: { type: "string" },
    logs: { type: "string" },
  },
});
const root = values.root ?? path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"), "projects");
const watch = values.watch ?? process.env.OUT_DIR;
const logRoot = values.logs ?? tmpdir();
const since = values.since === undefined ? Date.now() : Number(values.since);
const quietAfterMs = 30_000;
const logExtensions = new Set([".log", ".txt", ".out", ".output"]);
const secrets = [process.env.CLAUDE_CODE_OAUTH_TOKEN, process.env.ANTHROPIC_API_KEY].filter((value) => value && value.length >= 8);
const files = new Map();
const seen = new Set();
const pending = new Map();
let lastStep = Date.now();
let lastNotice = Date.now();

const stamp = () => new Date().toISOString().slice(11, 19);
const plain = (text) => String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
const clean = (text, limit) => {
  let line = plain(text);
  for (const secret of secrets) line = line.split(secret).join("[token]");
  line = line
    .replace(/sk-ant-[\w-]+/g, "[token]")
    .replace(/\s+/g, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .trim();
  return line.length > limit ? `${line.slice(0, limit)}...` : line;
};
const lastLines = (text, count) =>
  plain(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-count)
    .join(" | ");
const describe = (input) => {
  if (!input || typeof input !== "object") return "";
  const value = input.command ?? input.file_path ?? input.path ?? input.url ?? input.pattern ?? input.query ?? input.prompt;
  return value === undefined ? JSON.stringify(input) : value;
};
const resultText = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
};

function transcripts(dir, depth = 0) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return depth < 4 ? transcripts(full, depth + 1) : [];
    if (!entry.name.endsWith(".jsonl")) return [];
    try {
      return statSync(full).mtimeMs >= since ? [full] : [];
    } catch {
      return [];
    }
  });
}

function showResult(block, who, at) {
  const key = `result:${block.tool_use_id}`;
  if (seen.has(key)) return false;
  seen.add(key);
  const call = pending.get(block.tool_use_id);
  pending.delete(block.tool_use_id);
  const seconds = call ? Math.max(0, Math.round((at - call.at) / 1000)) : 0;
  const isShell = call?.name === "Bash";
  if (!isShell && !block.is_error && seconds < 10) return false;
  const took = call ? ` after ${seconds} s` : "";
  const failed = block.is_error ? " with an error" : "";
  const output = isShell || block.is_error ? `: ${clean(lastLines(resultText(block.content), 3), 300) || "(no output)"}` : "";
  console.log(`[${stamp()}] ${who} ${call?.name ?? "tool"} ended${took}${failed}${output}`);
  return true;
}

function show(line, file) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return;
  }
  const role = entry.message?.role;
  const content = entry.message?.content;
  if (!Array.isArray(content)) return;
  // Eval trials can run together, so name the trial folder of each line.
  const trial = file.match(/qa-eval-(\w+)/)?.[1];
  const who = `${entry.isSidechain ? "subagent" : "agent"}${trial ? ` ${trial}` : ""}`;
  const at = Date.parse(entry.timestamp) || Date.now();
  for (const [index, block] of content.entries()) {
    if (role === "user" && block.type === "tool_result") {
      if (showResult(block, who, at)) lastStep = Date.now();
      continue;
    }
    if (role !== "assistant") continue;
    const key = block.id ?? `${entry.sessionId ?? file}:${block.type}:${block.text ?? index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (block.type === "text" && block.text.trim()) {
      console.log(`[${stamp()}] ${who} says: ${clean(block.text, 240)}`);
    } else if (block.type === "tool_use") {
      const what = clean(describe(block.input), 180);
      pending.set(block.id, { who, name: block.name, what, at });
      console.log(`[${stamp()}] ${who} ${block.name}: ${what}`);
    } else {
      continue;
    }
    lastStep = Date.now();
  }
}

function readNew(file) {
  const state = files.get(file) ?? { offset: 0, rest: "" };
  let size;
  try {
    size = statSync(file).size;
  } catch {
    return;
  }
  if (size <= state.offset) return;
  const buffer = Buffer.alloc(size - state.offset);
  const handle = openSync(file, "r");
  try {
    readSync(handle, buffer, 0, buffer.length, state.offset);
  } finally {
    closeSync(handle);
  }
  const lines = (state.rest + buffer.toString("utf8")).split("\n");
  files.set(file, { offset: size, rest: lines.pop() ?? "" });
  lines.forEach((line) => show(line, file));
}

function walk(dir, maxDepth, maxFiles, found = [], depth = 0) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (found.length >= maxFiles) break;
    if (entry.isSymbolicLink() || entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth < maxDepth) walk(full, maxDepth, maxFiles, found, depth + 1);
    } else if (entry.isFile()) {
      try {
        const { mtimeMs, size } = statSync(full);
        found.push({ full, mtimeMs, size });
      } catch {
        continue;
      }
    }
  }
  return found;
}

function processes() {
  let output;
  try {
    output = execFileSync("ps", ["-eo", "pid=,etime=,args="], { encoding: "utf8", timeout: 5000 });
  } catch {
    return [];
  }
  return output
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/))
    .filter((match) => match && Number(match[1]) !== process.pid)
    .filter((match) => /playwright|vitest|jest|mocha|tsx|npm (run|test|exec)|run-specs|crawl|coverage/.test(match[3]))
    .filter((match) => !/follow-agent|mcp|claude-code|claude(\.js)? -p/.test(match[3]))
    .slice(0, 4)
    .map((match) => `${match[2]} ${clean(match[3], 110)}`);
}

function tail(file, size) {
  const length = Math.min(size, 4096);
  const buffer = Buffer.alloc(length);
  let handle;
  try {
    handle = openSync(file, "r");
    readSync(handle, buffer, 0, length, size - length);
  } catch {
    return "";
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
  return lastLines(buffer.toString("utf8"), 2);
}

function status(now) {
  const quiet = Math.round((now - lastStep) / 1000);
  const open = [...pending.values()].sort((a, b) => b.at - a.at).slice(0, 2);
  if (open.length === 0) {
    console.log(`[${stamp()}] no open command, ${quiet} s without a new step from the model`);
  }
  for (const call of open) {
    console.log(`[${stamp()}] ${call.who} waits ${Math.round((now - call.at) / 1000)} s for ${call.name}: ${clean(call.what, 110)}`);
  }
  for (const line of processes()) console.log(`[${stamp()}]   process: ${line}`);
  const watched = watch ? walk(watch, 6, 30_000) : [];
  if (watch) {
    const changed = watched.filter((file) => now - file.mtimeMs <= quietAfterMs);
    const newest = watched.reduce((best, file) => (!best || file.mtimeMs > best.mtimeMs ? file : best), null);
    const where = newest ? `, newest ${path.relative(watch, newest.full)} (${Math.max(0, Math.round((now - newest.mtimeMs) / 1000))} s ago)` : "";
    console.log(`[${stamp()}]   files: ${changed.length} of ${watched.length} changed in the last ${quietAfterMs / 1000} s${where}`);
  }
  const logs = [...watched, ...walk(logRoot, 6, 5000)]
    .filter((file) => logExtensions.has(path.extname(file.full)) && file.size > 0 && now - file.mtimeMs <= 2 * quietAfterMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 2);
  for (const file of logs) {
    const text = clean(tail(file.full, file.size), 260);
    if (text) console.log(`[${stamp()}]   ${path.basename(file.full)}: ${text}`);
  }
}

function poll() {
  transcripts(root).forEach(readNew);
  const now = Date.now();
  if (now - lastStep >= quietAfterMs && now - lastNotice >= quietAfterMs) {
    status(now);
    lastNotice = now;
  }
}

if (values.once) {
  poll();
  if (values.status) status(Date.now());
} else {
  console.log(`[${stamp()}] following agent transcripts under ${root}`);
  setInterval(poll, 2000);
}

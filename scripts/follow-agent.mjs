#!/usr/bin/env node
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { root: { type: "string" }, since: { type: "string" }, once: { type: "boolean" } },
});
const root = values.root ?? path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"), "projects");
const since = values.since === undefined ? Date.now() : Number(values.since);
const quietAfterMs = 60_000;
const files = new Map();
const seen = new Set();
let lastStep = Date.now();
let lastNotice = Date.now();

const stamp = () => new Date().toISOString().slice(11, 19);
const clean = (text, limit) => {
  const line = String(text).replace(/\s+/g, " ").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]").trim();
  return line.length > limit ? `${line.slice(0, limit)}...` : line;
};
const describe = (input) => {
  if (!input || typeof input !== "object") return "";
  const value = input.command ?? input.file_path ?? input.path ?? input.url ?? input.pattern ?? input.query ?? input.prompt;
  return value === undefined ? JSON.stringify(input) : value;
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

function show(line, file) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return;
  }
  if (entry.message?.role !== "assistant" || !Array.isArray(entry.message.content)) return;
  const who = entry.isSidechain ? "subagent" : "agent";
  for (const [index, block] of entry.message.content.entries()) {
    const key = block.id ?? `${entry.sessionId ?? file}:${block.type}:${block.text ?? index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (block.type === "text" && block.text.trim()) {
      console.log(`[${stamp()}] ${who} says: ${clean(block.text, 240)}`);
    } else if (block.type === "tool_use") {
      console.log(`[${stamp()}] ${who} ${block.name}: ${clean(describe(block.input), 180)}`);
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

function poll() {
  transcripts(root).forEach(readNew);
  const now = Date.now();
  if (now - lastStep >= quietAfterMs && now - lastNotice >= quietAfterMs) {
    console.log(`[${stamp()}] no new agent step for ${Math.round((now - lastStep) / 1000)} s`);
    lastNotice = now;
  }
}

if (values.once) {
  poll();
} else {
  console.log(`[${stamp()}] following agent transcripts under ${root}`);
  setInterval(poll, 2000);
}

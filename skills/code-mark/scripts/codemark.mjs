#!/usr/bin/env node
// Adds, lists and removes Code Mark highlights from the command line.
// The Code Mark Highlighter extension watches the file this writes. No dependencies.

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const COLORS = {
  yellow: "#FFD700", green: "#50FA7B", pink: "#FF6EB4", blue: "#87CEEB",
  red: "#FF6B6B", purple: "#C9B8E8", orange: "#FF9F43", cyan: "#62D6E8",
};
const TAG_COLORS = {
  bug: "red", risk: "orange", todo: "orange", question: "purple",
  note: "blue", logic: "blue", done: "green", changed: "green",
};
const CONTEXT_LENGTH = 120;
const USAGE = `Usage:
  codemark.mjs add --file <path> (--lines <from>[-<to>] | --text <code>) --tag <note> [--color <name|#RRGGBB>]
  codemark.mjs list [--file <path>]
  codemark.mjs remove --id <id> [--id <id> ...]
Options: --root <project folder>`;

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

/** The folder with highlights, or else the closest one that looks like a project. */
function findRoot() {
  const folders = [process.cwd()];
  while (path.dirname(folders.at(-1)) !== folders.at(-1)) { folders.push(path.dirname(folders.at(-1))); }
  const having = (name) => folders.find((folder) => fs.existsSync(path.join(folder, name)));
  return having(".vscode/codemark.json") ?? having(".git") ?? process.cwd();
}

/** Honors the codemark.storageFile workspace setting. */
function findStore(root) {
  try {
    const settings = fs.readFileSync(path.join(root, ".vscode/settings.json"), "utf8");
    const custom = /^\s*"codemark\.storageFile"\s*:\s*("(?:[^"\\]|\\.)*")/m.exec(settings);
    if (custom) { return path.join(root, JSON.parse(custom[1])); }
  } catch { /* no settings */ }
  return path.join(root, ".vscode/codemark.json");
}

function readStore(file) {
  if (!fs.existsSync(file)) { return { version: 1, highlights: [] }; }
  const raw = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  if (!raw.trim()) { return { version: 1, highlights: [] }; }
  try {
    const store = JSON.parse(raw);
    if (Array.isArray(store.highlights)) { return store; }
  } catch { /* reported below */ }
  return fail(`The highlights file ${file} is damaged, possibly by a Git merge conflict. Nothing was changed.`);
}

function writeStore(file, store) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2));
}

function readCode(file) {
  try {
    return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return fail(`Can't read ${file}.`);
  }
}

const lineAt = (text, offset) => text.slice(0, offset).split("\n").length;

/** Offsets of the requested code, without surrounding whitespace. */
function findRange(text, { lines, text: code }) {
  if (!lines === !code) { fail("Give either --lines or --text."); }
  let start;
  let end;
  if (code) {
    start = text.indexOf(code);
    if (start === -1) { fail("That code is not in the file. Copy it exactly, or use --lines."); }
    if (text.indexOf(code, start + 1) !== -1) { fail("That code occurs more than once. Use --lines instead."); }
    end = start + code.length;
  } else {
    const match = /^(\d+)(?:-(\d+))?$/.exec(lines);
    const from = Number(match?.[1]);
    const to = Number(match?.[2] ?? match?.[1]);
    const all = text.split("\n");
    if (!match || from < 1 || to < from || to > all.length) {
      fail(`Invalid --lines "${lines}". The file has ${all.length} lines.`);
    }
    start = all.slice(0, from - 1).reduce((sum, line) => sum + line.length + 1, 0);
    end = start + all.slice(from - 1, to).join("\n").length;
  }
  const picked = text.slice(start, end);
  if (!picked.trim()) { fail("There is no code there."); }
  return { start: end - picked.trimStart().length, end: start + picked.trimEnd().length };
}

function pickColor(color, tag) {
  if (!color) { return COLORS[TAG_COLORS[/^\w+/.exec(tag)?.[0].toLowerCase()] ?? "yellow"]; }
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) { return color; }
  return COLORS[color.toLowerCase()] ??
    fail(`Unknown color "${color}". Use ${Object.keys(COLORS).join(", ")} or #RRGGBB.`);
}

function toStoredPath(root, file) {
  const relative = path.relative(root, path.resolve(file));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    fail(`${file} is outside the project folder ${root}. Use --root to choose another one.`);
  }
  return relative.replace(/\\/g, "/");
}

function add(root, storeFile, options) {
  if (!options.file || !options.tag?.trim()) { fail(`--file and --tag are required.\n${USAGE}`); }
  const filePath = toStoredPath(root, options.file);
  const store = readStore(storeFile);
  const text = readCode(options.file);
  const { start, end } = findRange(text, options);
  const codeSnippet = text.slice(start, end);
  const contextBefore = text.slice(Math.max(0, start - CONTEXT_LENGTH), start);
  const tag = options.tag.trim();
  const place = `${filePath}:${lineAt(text, start)}`;

  const same = store.highlights.find((h) => h?.filePath === filePath && h.tag === tag &&
    h.codeSnippet === codeSnippet && h.contextBefore === contextBefore);
  if (same) { return console.log(`Already highlighted: ${place} [${tag}] id ${same.id}`); }

  const collapse = (s) => s.trim().replace(/\s+/g, " ");
  const now = new Date().toISOString();
  const highlight = {
    id: randomUUID(),
    filePath,
    codeSnippet,
    contextBefore,
    contextAfter: text.slice(end, end + CONTEXT_LENGTH),
    duplicated: collapse(text).split(collapse(codeSnippet)).length > 2,
    codeHash: createHash("sha256").update(codeSnippet, "utf8").digest("hex"),
    tag,
    color: pickColor(options.color, tag),
    createdAt: now,
    updatedAt: now,
  };
  store.highlights.push(highlight);
  writeStore(storeFile, store);
  console.log(`Highlighted ${place} [${tag}] id ${highlight.id}`);
}

function list(root, storeFile, options) {
  const filePath = options.file && toStoredPath(root, options.file);
  const found = readStore(storeFile).highlights.filter((h) => h?.id && (!filePath || h.filePath === filePath));
  if (found.length === 0) { return console.log("No highlights."); }
  for (const h of found) {
    let line = "?";
    try {
      const text = fs.readFileSync(path.resolve(root, h.filePath), "utf8").replace(/^\uFEFF/, "");
      const at = text.indexOf((h.contextBefore ?? "") + h.codeSnippet);
      const offset = at === -1 ? text.indexOf(h.codeSnippet) : at + (h.contextBefore ?? "").length;
      if (offset !== -1) { line = lineAt(text, offset); }
    } catch { /* file is gone */ }
    console.log(`${h.id}  ${h.filePath}:${line}  [${h.tag || "No tag"}]`);
  }
}

function remove(storeFile, ids = []) {
  if (ids.length === 0) { fail("--id is required. Use list to see ids."); }
  const store = readStore(storeFile);
  const unknown = ids.filter((id) => !store.highlights.some((h) => h?.id === id));
  if (unknown.length > 0) { fail(`No highlight with id ${unknown.join(", ")}. Nothing was removed.`); }
  store.highlights = store.highlights.filter((h) => !ids.includes(h?.id));
  writeStore(storeFile, store);
  console.log(`Removed ${ids.length} highlight(s).`);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" }, lines: { type: "string" }, text: { type: "string" },
      tag: { type: "string" }, color: { type: "string" }, root: { type: "string" },
      id: { type: "string", multiple: true },
    },
  });
} catch (err) {
  fail(`${err.message}\n${USAGE}`);
}
const { values, positionals: [command] } = parsed;
const root = path.resolve(values.root ?? findRoot());
const storeFile = findStore(root);
if (command === "add") {
  add(root, storeFile, values);
} else if (command === "list") {
  list(root, storeFile, values);
} else if (command === "remove") {
  remove(storeFile, values.id);
} else {
  fail(USAGE);
}

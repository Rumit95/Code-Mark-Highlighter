// src/storage.ts
// Handles reading/writing highlights to .vscode/codemark.json.
// workspaceState holds a copy, used when no folder is open or the file is unreadable.

import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { Highlight, HighlightStore } from "./types";
import { highlightsInFile } from "./workspace";

const STORE_VERSION = 1;
const WS_STATE_KEY = "codemark.highlights";

interface Loaded {
  highlights: Highlight[];
  /** Entries we can't use but must not delete from the user's file. */
  unusable: unknown[];
  /** Set when the file exists but can't be read; it must not be overwritten. */
  problem?: string;
}

let lastRead: { filePath: string; raw: string; loaded: Loaded } | undefined;
let reportedProblem: string | undefined;

export function getStorageFilePath(): string | null {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) { return null; }
  const cfg = vscode.workspace.getConfiguration("codemark");
  const rel = cfg.get<string>("storageFile", ".vscode/codemark.json");
  return path.join(folders[0].uri.fsPath, rel);
}

function load(context: vscode.ExtensionContext): Loaded {
  const cachedCopy = () => context.workspaceState.get<Highlight[]>(WS_STATE_KEY) ?? [];
  const filePath = getStorageFilePath();
  if (!filePath) { return { highlights: cachedCopy(), unusable: [] }; }

  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      // Deleted (or never created): there are no highlights.
      lastRead = undefined;
      return { highlights: [], unusable: [] };
    }
    return { highlights: cachedCopy(), unusable: [], problem: "Your highlights file can't be opened." };
  }

  if (lastRead?.filePath === filePath && lastRead.raw === raw) { return lastRead.loaded; }

  let loaded: Loaded;
  try {
    loaded = parseStore(raw);
    reportedProblem = undefined;
    void context.workspaceState.update(WS_STATE_KEY, loaded.highlights);
  } catch {
    loaded = {
      highlights: cachedCopy(),
      unusable: [],
      problem: "Your highlights file is damaged, possibly by a Git merge conflict.",
    };
  }
  lastRead = { filePath, raw, loaded };
  return loaded;
}

function parseStore(raw: string): Loaded {
  if (!raw.trim()) { return { highlights: [], unusable: [] }; }
  const store = JSON.parse(raw) as Partial<HighlightStore> | null;
  if (!Array.isArray(store?.highlights)) {
    throw new Error('"highlights" list is missing');
  }
  const highlights: Highlight[] = [];
  const unusable: unknown[] = [];
  for (const entry of store.highlights) {
    (isHighlight(entry) ? highlights : unusable).push(entry);
  }
  return { highlights, unusable };
}

function isHighlight(entry: Highlight | null): entry is Highlight {
  const optionalText = (value: unknown) => value === undefined || typeof value === "string";
  return !!entry &&
    typeof entry.id === "string" &&
    typeof entry.filePath === "string" &&
    typeof entry.codeSnippet === "string" &&
    typeof entry.color === "string" &&
    /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(entry.color) &&
    optionalText(entry.tag) &&
    optionalText(entry.contextBefore) &&
    optionalText(entry.contextAfter);
}

/** Tell the user about an unreadable storage file, once per problem unless `always`. */
function reportProblem(problem: string, always: boolean): void {
  if (!always && reportedProblem === problem) { return; }
  reportedProblem = problem;
  const filePath = getStorageFilePath();
  void vscode.window.showErrorMessage(
    `Code Mark: ${problem} Changes won't be saved until you fix it.`,
    "Open File"
  ).then((choice) => {
    if (choice && filePath) {
      void vscode.window.showTextDocument(vscode.Uri.file(filePath));
    }
  });
}

export function loadHighlights(context: vscode.ExtensionContext): Highlight[] {
  const { highlights, problem } = load(context);
  if (problem) { reportProblem(problem, false); }
  return highlights;
}

/** Returns false (after telling the user) when nothing was saved. */
function changeHighlights(
  context: vscode.ExtensionContext,
  change: (highlights: Highlight[]) => Highlight[],
  automatic = false
): boolean {
  const { highlights, unusable, problem } = load(context);
  if (problem) {
    reportProblem(problem, !automatic);
    return false;
  }
  const updated = change(highlights);

  const filePath = getStorageFilePath();
  if (filePath) {
    const store = { version: STORE_VERSION, highlights: [...updated, ...unusable] };
    const raw = JSON.stringify(store, null, 2);
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, raw, "utf-8");
    } catch (err) {
      void vscode.window.showErrorMessage(`Code Mark: Failed to save highlights — ${err}`);
      return false;
    }
    lastRead = { filePath, raw, loaded: { highlights: updated, unusable } };
  }
  void context.workspaceState.update(WS_STATE_KEY, updated);
  return true;
}

export function getHighlightsForFile(
  context: vscode.ExtensionContext,
  uri: vscode.Uri
): Highlight[] {
  return highlightsInFile(loadHighlights(context), uri);
}

export function addHighlight(
  context: vscode.ExtensionContext,
  highlight: Highlight
): boolean {
  return changeHighlights(context, (all) => [...all, highlight]);
}

export function removeHighlights(
  context: vscode.ExtensionContext,
  ids: string[]
): boolean {
  return changeHighlights(context, (all) => all.filter((h) => !ids.includes(h.id)));
}

export function updateHighlight(
  context: vscode.ExtensionContext,
  id: string,
  patch: Partial<Highlight>
): boolean {
  return updateHighlights(context, new Map([[id, patch]]));
}

/** `automatic` marks background updates, which shouldn't repeat error messages. */
export function updateHighlights(
  context: vscode.ExtensionContext,
  patches: Map<string, Partial<Highlight>>,
  automatic = false
): boolean {
  if (patches.size === 0) { return true; }
  const updatedAt = new Date().toISOString();
  return changeHighlights(context, (all) => all.map((h) => {
    const patch = patches.get(h.id);
    return patch ? { ...h, ...patch, updatedAt } : h;
  }), automatic);
}

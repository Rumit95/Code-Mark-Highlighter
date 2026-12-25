// src/highlightStatus.ts
// Tells the sidebar where highlights are, or that they can't be found, also in closed files.

import * as vscode from "vscode";
import * as fs from "fs";
import { Highlight } from "./types";
import { findMatch } from "./highlightMatcher";
import { locateHighlight } from "./highlightLocator";
import { fromStoredPath, getFuzzyThreshold } from "./workspace";

export interface HighlightLocation {
  status: "found" | "missing" | "noFile";
  /** One-based line number and character offset, when found. */
  line?: number;
  offset?: number;
}

const MAX_FILE_SIZE = 5 * 1024 * 1024;

/** Results for closed files, valid while file, highlight and threshold are unchanged. */
const cache = new Map<string, { key: string; location: HighlightLocation }>();

export async function getLocations(
  highlights: Highlight[]
): Promise<Record<string, HighlightLocation>> {
  const byFile = new Map<string, Highlight[]>();
  for (const h of highlights) {
    byFile.set(h.filePath, [...(byFile.get(h.filePath) ?? []), h]);
  }

  const locations: Record<string, HighlightLocation> = {};
  for (const [filePath, group] of byFile) {
    const uri = fromStoredPath(filePath);
    if (!uri) { continue; }
    const open = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.fsPath === uri.fsPath && doc.uri.scheme === "file"
    );
    if (open) {
      for (const h of group) {
        const start = locateHighlight(open, h)?.start;
        locations[h.id] = start
          ? { status: "found", line: start.line + 1, offset: open.offsetAt(start) }
          : { status: "missing" };
      }
    } else {
      await checkClosedFile(uri, group, locations);
    }
  }
  return locations;
}

async function checkClosedFile(
  uri: vscode.Uri,
  group: Highlight[],
  locations: Record<string, HighlightLocation>
): Promise<void> {
  let version: string;
  try {
    const stat = await fs.promises.stat(uri.fsPath);
    if (stat.size > MAX_FILE_SIZE) { return; }
    version = `${uri.fsPath}:${stat.mtimeMs}:${stat.size}:${getFuzzyThreshold()}`;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      for (const h of group) { locations[h.id] = { status: "noFile" }; }
    }
    return;
  }

  let text: string | undefined;
  for (const h of group) {
    const key = `${version}:${h.updatedAt}`;
    const known = cache.get(h.id);
    if (known?.key === key) {
      locations[h.id] = known.location;
      continue;
    }
    try {
      text ??= await fs.promises.readFile(uri.fsPath, "utf-8");
    } catch {
      return;
    }
    const start = findMatch(text, h, getFuzzyThreshold())?.start;
    // Not UTF-8: we can't tell without opening the file in the editor.
    if (start === undefined && text.includes("\uFFFD")) { continue; }
    const location: HighlightLocation = start === undefined
      ? { status: "missing" }
      : { status: "found", line: text.slice(0, start).split("\n").length, offset: start };
    cache.set(h.id, { key, location });
    locations[h.id] = location;
  }
}

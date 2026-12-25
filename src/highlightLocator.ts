// src/highlightLocator.ts
// Knows where each highlight currently is in open documents.
// A highlight is searched for once, then its range simply follows the user's edits,
// so typing neither loses highlights nor triggers new searches.

import * as vscode from "vscode";
import { Highlight } from "./types";
import { TextRange, createAnchor, findMatch, hashText, similarity } from "./highlightMatcher";
import { TrackedRange, shiftRange } from "./rangeTracking";
import { getFuzzyThreshold } from "./workspace";

interface TrackedDocument {
  eol: vscode.EndOfLine;
  /** By highlight id. `hash` tells whether the stored code changed meanwhile. */
  ranges: Map<string, TrackedRange & { hash: string }>;
}

const tracked = new Map<string, TrackedDocument>();

/** Forget positions of one document, or of all of them. */
export function forgetPositions(document?: vscode.TextDocument): void {
  if (document) {
    tracked.delete(document.uri.toString());
  } else {
    tracked.clear();
  }
}

/** Must be called for every change event, before positions are looked up again. */
export function trackChanges(event: vscode.TextDocumentChangeEvent): void {
  const entry = tracked.get(event.document.uri.toString());
  if (!entry) { return; }
  if (entry.eol !== event.document.eol) {
    // Switching CRLF/LF moves everything without being reported as edits.
    forgetPositions(event.document);
    return;
  }
  for (const [id, range] of entry.ranges) {
    const shifted = shiftRange(range, event.contentChanges);
    if (shifted) {
      entry.ranges.set(id, { ...shifted, hash: range.hash });
    } else {
      entry.ranges.delete(id);
    }
  }
}

function locateOffsets(document: vscode.TextDocument, h: Highlight): TextRange | null {
  const key = document.uri.toString();
  let entry = tracked.get(key);
  if (!entry) {
    entry = { eol: document.eol, ranges: new Map() };
    tracked.set(key, entry);
  }
  const hash = hashText(h.codeSnippet);
  const text = document.getText();
  const known = entry.ranges.get(h.id);
  if (known && known.hash === hash && isMeaningful(text.slice(known.start, known.end), h)) {
    const restored = findRestored(text, h.codeSnippet, known);
    if (!restored) { return known; }
    entry.ranges.set(h.id, { ...restored, hash });
    return restored;
  }
  const found = findMatch(text, h, getFuzzyThreshold());
  if (found) {
    entry.ranges.set(h.id, { ...found, hash });
  } else {
    entry.ranges.delete(h.id);
  }
  return found;
}

/** If undo brought back the stored code reaching beyond the tracked range, use that. */
function findRestored(text: string, snippet: string, range: TextRange): TextRange | null {
  const searchFrom = Math.max(0, range.start - snippet.length);
  const start = text.slice(searchFrom, range.end + snippet.length).indexOf(snippet) + searchFrom;
  const end = start + snippet.length;
  const found = start >= searchFrom && start <= range.end;
  return found && (start < range.start || end > range.end) &&
    start <= range.start && end >= range.end
    ? { start, end }
    : null;
}

/** After deleting nearly everything, a leftover such as "}" is not the highlight. */
function isMeaningful(text: string, h: Highlight): boolean {
  const length = text.trim().length;
  return length >= Math.min(3, h.codeSnippet.trim().length);
}

export function locateHighlight(
  document: vscode.TextDocument,
  h: Highlight
): vscode.Range | null {
  const range = locateOffsets(document, h);
  return range && new vscode.Range(
    document.positionAt(range.start),
    document.positionAt(range.end)
  );
}

/** The innermost highlight around the cursor, if any. */
export function findHighlightAtCursor(
  editor: vscode.TextEditor,
  highlights: Highlight[]
): Highlight | undefined {
  const cursor = editor.document.offsetAt(editor.selection.active);
  let best: { highlight: Highlight; length: number } | undefined;
  for (const highlight of highlights) {
    const range = locateOffsets(editor.document, highlight);
    if (!range || cursor < range.start || cursor > range.end) { continue; }
    const length = range.end - range.start;
    if (!best || length < best.length) { best = { highlight, length }; }
  }
  return best?.highlight;
}

/** What has to be stored so that the current version of the code is found next time. */
export function getAnchorUpdates(
  document: vscode.TextDocument,
  highlights: Highlight[]
): Map<string, Partial<Highlight>> {
  const updates = new Map<string, Partial<Highlight>>();
  const text = document.getText();
  for (const h of highlights) {
    const range = locateOffsets(document, h);
    if (!range) { continue; }
    const anchor = createAnchor(text, range);
    if (
      sameIgnoringLineEndings(anchor.codeSnippet, h.codeSnippet) &&
      anchor.duplicated === !!h.duplicated &&
      similarity(anchor.contextBefore, h.contextBefore ?? "") >= 0.7 &&
      similarity(anchor.contextAfter, h.contextAfter ?? "") >= 0.7
    ) { continue; }

    const codeHash = hashText(anchor.codeSnippet);
    updates.set(h.id, { ...anchor, codeHash });
    // Same place, new stored code: no need to search again.
    tracked.get(document.uri.toString())?.ranges.set(h.id, { ...range, hash: codeHash });
  }
  return updates;
}

function sameIgnoringLineEndings(a: string, b: string): boolean {
  return a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");
}

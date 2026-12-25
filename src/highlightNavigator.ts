// src/highlightNavigator.ts
// Jump to next/previous highlight in the current file

import * as vscode from "vscode";
import { Highlight } from "./types";
import { locateHighlight } from "./highlightLocator";
import { getHighlightsForFile } from "./storage";
import { fromStoredPath } from "./workspace";

interface ResolvedHighlight {
  highlight: Highlight;
  range: vscode.Range;
}

function resolveHighlightsInEditor(
  editor: vscode.TextEditor,
  highlights: Highlight[]
): ResolvedHighlight[] {
  const resolved: ResolvedHighlight[] = [];
  for (const h of highlights) {
    const range = locateHighlight(editor.document, h);
    if (range) {
      resolved.push({ highlight: h, range });
    }
  }
  // Sort by start position
  return resolved.sort((a, b) =>
    a.range.start.line - b.range.start.line ||
    a.range.start.character - b.range.start.character
  );
}

export async function nextHighlight(
  context: vscode.ExtensionContext
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { return; }

  const fileHighlights = getHighlightsForFile(context, editor.document.uri);

  if (fileHighlights.length === 0) {
    vscode.window.setStatusBarMessage("$(bookmark) Code Mark: No highlights in this file.", 2500);
    return;
  }

  const resolved = resolveHighlightsInEditor(editor, fileHighlights);
  if (resolved.length === 0) {
    vscode.window.setStatusBarMessage(
      "$(warning) Code Mark: No matches could be resolved in this file. The code may have changed significantly.",
      3500
    );
    return;
  }

  const cursor = editor.selection.active;

  // Find first highlight after cursor
  let target = resolved.find(
    (r) => r.range.start.isAfter(cursor)
  );

  // Wrap around to beginning
  if (!target) { target = resolved[0]; }

  revealHighlight(editor, target);

  const tag = target.highlight.tag || "No tag";
  vscode.window.setStatusBarMessage(`$(arrow-down) Code Mark: → [${tag}]`, 2500);
}

export async function prevHighlight(
  context: vscode.ExtensionContext
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { return; }

  const fileHighlights = getHighlightsForFile(context, editor.document.uri);

  if (fileHighlights.length === 0) {
    vscode.window.setStatusBarMessage("$(bookmark) Code Mark: No highlights in this file.", 2500);
    return;
  }

  const resolved = resolveHighlightsInEditor(editor, fileHighlights);
  if (resolved.length === 0) {
    vscode.window.setStatusBarMessage(
      "$(warning) Code Mark: No matches could be resolved in this file. The code may have changed significantly.",
      3500
    );
    return;
  }

  const cursor = editor.selection.active;

  // Find last highlight before cursor (in reverse)
  const beforeCursor = resolved.filter((r) => r.range.end.isBefore(cursor));
  const target = beforeCursor.length > 0
    ? beforeCursor[beforeCursor.length - 1]
    : resolved[resolved.length - 1]; // wrap to end

  revealHighlight(editor, target);

  const tag = target.highlight.tag || "No tag";
  vscode.window.setStatusBarMessage(`$(arrow-up) Code Mark: ← [${tag}]`, 2500);
}

export async function jumpToHighlight(highlight: Highlight): Promise<void> {
  const uri = fromStoredPath(highlight.filePath);
  let editor: vscode.TextEditor;
  try {
    if (!uri) { throw new Error("No folder is open."); }
    editor = await vscode.window.showTextDocument(uri);
  } catch {
    vscode.window.showWarningMessage(
      `Code Mark: Could not open "${highlight.filePath}". The file may have been moved, renamed or deleted outside VS Code. The highlight remains saved for reference.`
    );
    return;
  }

  const range = locateHighlight(editor.document, highlight);
  if (!range) {
    vscode.window.showWarningMessage(
      "Code Mark: Could not locate this highlight in the file. The code may have changed, been moved, or been edited significantly. The highlight remains saved for reference."
    );
    return;
  }
  revealHighlight(editor, { highlight, range });
}

function revealHighlight(
  editor: vscode.TextEditor,
  resolved: ResolvedHighlight
): void {
  editor.selection = new vscode.Selection(
    resolved.range.start,
    resolved.range.end
  );
  editor.revealRange(
    resolved.range,
    vscode.TextEditorRevealType.InCenterIfOutsideViewport
  );
}

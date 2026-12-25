// src/commands.ts
// Implements all Code Mark commands

import * as vscode from "vscode";
import * as crypto from "crypto";
import { Highlight, PRESET_COLORS, DEFAULT_TAGS } from "./types";
import {
  loadHighlights,
  addHighlight,
  removeHighlights,
  updateHighlight,
  getHighlightsForFile,
} from "./storage";
import { createAnchor, hashText } from "./highlightMatcher";
import { findHighlightAtCursor, locateHighlight } from "./highlightLocator";
import { toStoredPath } from "./workspace";

/** Redraws all visible editors and the sidebar. */
export type Refresh = () => void;

/** Is this very piece of code (not just identical code elsewhere) already highlighted? */
function isAlreadyHighlighted(
  context: vscode.ExtensionContext,
  document: vscode.TextDocument,
  selection: vscode.Range
): boolean {
  const trimmed = (range: vscode.Range): string => {
    const text = document.getText(range);
    const start = document.offsetAt(range.start) + text.length - text.trimStart().length;
    return `${start}:${text.trim().length}`;
  };
  return getHighlightsForFile(context, document.uri).some((h) => {
    const range = locateHighlight(document, h);
    return !!range && trimmed(range) === trimmed(selection);
  });
}

async function showDuplicateHighlightNotice(
  context: vscode.ExtensionContext,
  refresh: Refresh,
  id: string
): Promise<void> {
  const choice = await vscode.window.showWarningMessage(
    "Code Mark: This code was already highlighted, so it now has two highlights.",
    "Remove the New One"
  );
  if (choice && removeHighlights(context, [id])) { refresh(); }
}

/** Prompt user to choose a color from presets or enter custom hex */
async function pickColor(currentColor?: string): Promise<string | undefined> {
  const isCurrent = (hex: string) => hex.toLowerCase() === currentColor?.toLowerCase();
  const presets = PRESET_COLORS.map((c) => ({
    label: `${c.emoji}  ${c.label}`,
    description: isCurrent(c.hex) ? `${c.hex} — current` : c.hex,
    hex: c.hex,
  }));
  // The current color comes first, so it is preselected.
  const items = [
    ...presets.filter((item) => isCurrent(item.hex)),
    ...presets.filter((item) => !isCurrent(item.hex)),
  ];
  if (currentColor && !PRESET_COLORS.some((c) => isCurrent(c.hex))) {
    items.unshift({
      label: "✏️  Custom color",
      description: `${currentColor} — current`,
      hex: currentColor,
    });
  }
  items.push({
    label: "✏️  Custom color…",
    description: "Enter a hex color code",
    hex: "__custom__",
  });

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: "Choose a highlight color",
    title: "Code Mark — Pick Color",
  });

  if (!picked) { return undefined; }

  if (picked.hex === "__custom__") {
    const custom = await vscode.window.showInputBox({
      prompt: "Enter a hex color (e.g. #FF6B6B or #FF6B6B80)",
      value: currentColor ?? "#FFD700",
      validateInput: (v) =>
        /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/.test(v)
          ? undefined
          : "Use #RRGGBB or #RRGGBBAA, such as #FF6B6B80",
    });
    return custom;
  }

  return picked.hex;
}

/**
 * Prompt user to choose or enter a tag.
 * Returns "" for no tag and undefined when cancelled.
 */
async function pickTag(currentTag?: string): Promise<string | undefined> {
  type TagItem = vscode.QuickPickItem & { tag: string };
  return new Promise((resolve) => {
    const quickPick = vscode.window.createQuickPick<TagItem>();
    const noTag: TagItem = { label: currentTag ? "$(close) Remove tag" : "$(dash) No tag", tag: "" };
    const suggestions: TagItem[] = DEFAULT_TAGS
      .filter((tag) => tag !== currentTag)
      .map((tag) => ({ label: tag, tag }));
    const fixedItems = currentTag
      ? [{ label: currentTag, description: "Current tag", tag: currentTag }, noTag, ...suggestions]
      : [noTag, ...suggestions];

    quickPick.items = fixedItems;
    quickPick.placeholder = "Choose a tag, or type your own and press Enter";
    quickPick.title = "Code Mark — Set Tag or Note";
    quickPick.onDidChangeValue((value) => {
      // Offer the typed text itself first, so Enter never picks a similar suggestion.
      const typed = value.trim();
      const existing = fixedItems.find((item) => item.tag.toLowerCase() === typed.toLowerCase());
      if (!typed || existing) {
        quickPick.items = fixedItems;
        if (typed && existing) { quickPick.activeItems = [existing]; }
        return;
      }
      const custom: TagItem = {
        label: typed,
        description: "Use this text",
        tag: typed,
        alwaysShow: true,
      };
      quickPick.items = [custom, ...fixedItems];
      quickPick.activeItems = [custom];
    });
    quickPick.onDidAccept(() => {
      resolve(quickPick.selectedItems[0]?.tag ?? quickPick.value.trim());
      quickPick.hide();
    });
    quickPick.onDidHide(() => {
      quickPick.dispose();
      resolve(undefined);
    });
    quickPick.show();
  });
}

// ─── Command: Highlight Code ──────────────────────────────────────────────────

export async function highlightCode(
  context: vscode.ExtensionContext,
  refresh: Refresh
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage("Code Mark: No active editor.");
    return;
  }

  const selection = editor.selection;
  if (selection.isEmpty) {
    vscode.window.showWarningMessage("Code Mark: Please select some code first.");
    return;
  }

  const snippet = editor.document.getText(selection);
  if (!snippet.trim()) {
    vscode.window.showWarningMessage("Code Mark: Selection is empty.");
    return;
  }

  const document = editor.document;
  const anchor = createAnchor(document.getText(), {
    start: document.offsetAt(selection.start),
    end: document.offsetAt(selection.end),
  });
  const warnAboutDuplicate = vscode.workspace
    .getConfiguration("codemark")
    .get<boolean>("duplicateHighlightWarning", true) &&
    isAlreadyHighlighted(context, document, selection);

  const color = await pickColor();
  if (!color) { return; }

  const tag = await pickTag();
  if (tag === undefined) { return; }

  const now = new Date().toISOString();
  const highlight: Highlight = {
    id: crypto.randomUUID(),
    filePath: toStoredPath(document.uri),
    ...anchor,
    codeHash: hashText(anchor.codeSnippet),
    tag,
    color,
    createdAt: now,
    updatedAt: now,
  };
  if (!addHighlight(context, highlight)) { return; }

  refresh();
  vscode.window.setStatusBarMessage(`$(bookmark) Code Mark: Highlight added — [${tag || "No tag"}]`, 3000);
  if (warnAboutDuplicate) {
    void showDuplicateHighlightNotice(context, refresh, highlight.id);
  }
}

// ─── Command: Remove Highlight ────────────────────────────────────────────────

export async function removeHighlightCmd(
  context: vscode.ExtensionContext,
  refresh: Refresh
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { return; }

  const target = findHighlightAtCursor(
    editor,
    getHighlightsForFile(context, editor.document.uri)
  );

  if (!target) {
    vscode.window.showInformationMessage(
      "Code Mark: No highlight was found at the cursor. Move onto a highlighted section or use the sidebar to choose a match."
    );
    return;
  }

  removeWithUndo(context, refresh, target);
}

/** Remove one highlight right away and offer to bring it back. */
export function removeWithUndo(
  context: vscode.ExtensionContext,
  refresh: Refresh,
  highlight: Highlight
): void {
  if (!removeHighlights(context, [highlight.id])) { return; }
  refresh();
  const name = highlight.tag ? `Highlight "${highlight.tag}"` : "Highlight";
  void vscode.window.showInformationMessage(`Code Mark: ${name} removed.`, "Undo").then((choice) => {
    const exists = loadHighlights(context).some((h) => h.id === highlight.id);
    if (choice && !exists && addHighlight(context, highlight)) { refresh(); }
  });
}

/** The highlight with the given id (sidebar), or else the one at the cursor. */
function findTarget(
  context: vscode.ExtensionContext,
  highlightId?: string
): Highlight | undefined {
  if (highlightId) {
    return loadHighlights(context).find((h) => h.id === highlightId);
  }
  const editor = vscode.window.activeTextEditor;
  const target = editor && findHighlightAtCursor(
    editor,
    getHighlightsForFile(context, editor.document.uri)
  );
  if (!target) {
    vscode.window.showInformationMessage(
      "Code Mark: No highlight was found at the cursor. Move onto a highlighted section or use the sidebar to choose a match."
    );
  }
  return target;
}

// ─── Command: Edit Tag ────────────────────────────────────────────────────────

export async function editTagCmd(
  context: vscode.ExtensionContext,
  refresh: Refresh,
  highlightId?: string
): Promise<void> {
  const target = findTarget(context, highlightId);
  if (!target) { return; }

  const newTag = await pickTag(target.tag);
  if (newTag === undefined) { return; }

  if (!updateHighlight(context, target.id, { tag: newTag })) { return; }
  refresh();
  vscode.window.setStatusBarMessage(`$(tag) Code Mark: ${newTag ? `Tag updated to "${newTag}"` : "Tag removed"}.`, 3000);
}

// ─── Command: Change Color ────────────────────────────────────────────────────

export async function changeColorCmd(
  context: vscode.ExtensionContext,
  refresh: Refresh,
  highlightId?: string
): Promise<void> {
  const target = findTarget(context, highlightId);
  if (!target) { return; }

  const newColor = await pickColor(target.color);
  if (!newColor) { return; }

  if (!updateHighlight(context, target.id, { color: newColor })) { return; }
  refresh();
  vscode.window.setStatusBarMessage("$(symbol-color) Code Mark: Color updated.", 3000);
}

// ─── Command: Clear All Highlights in File ────────────────────────────────────

export async function clearAllHighlightsCmd(
  context: vscode.ExtensionContext,
  refresh: Refresh
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { return; }

  const fileHighlights = getHighlightsForFile(context, editor.document.uri);

  if (fileHighlights.length === 0) {
    vscode.window.showInformationMessage("Code Mark: No highlights in this file.");
    return;
  }

  const confirm = await vscode.window.showQuickPick(
    ["Yes, clear all", "Cancel"],
    {
      placeHolder: `Clear all ${fileHighlights.length} highlight(s) in this file?`,
      title: "Code Mark — Clear All",
    }
  );
  if (confirm !== "Yes, clear all") { return; }

  if (!removeHighlights(context, fileHighlights.map((h) => h.id))) { return; }
  refresh();
  vscode.window.setStatusBarMessage("$(clear-all) Code Mark: All highlights cleared.", 3000);
}

// src/decorationManager.ts
// Manages TextEditorDecorationType lifecycle — one type per style, reused across editors.

import * as vscode from "vscode";
import { Highlight } from "./types";
import { locateHighlight } from "./highlightLocator";
import { getDefaultOpacity } from "./workspace";

// Cache of decoration types keyed by color, opacity, and background visibility.
const decorationTypeCache = new Map<string, vscode.TextEditorDecorationType>();

/**
 * Get or create the decoration type for a style.
 * Decoration types are expensive — we reuse them.
 */
function getOrCreateDecorationType(
  key: string,
  color: string,
  opacity: number,
  backgroundVisible: boolean
): vscode.TextEditorDecorationType {
  const cached = decorationTypeCache.get(key);
  if (cached) { return cached; }

  const decorationType = vscode.window.createTextEditorDecorationType({
    backgroundColor: backgroundVisible ? hexToRgba(color, opacity) : "transparent",
    border: backgroundVisible ? `1px solid ${hexToRgba(color, opacity)}` : "none",
    borderRadius: "2px",
    overviewRulerColor: hexToRgba(color, 1),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
  decorationTypeCache.set(key, decorationType);
  return decorationType;
}

/** Draw the given highlights in an editor, replacing what was drawn before. */
export function applyHighlightsToEditor(
  editor: vscode.TextEditor,
  highlights: Highlight[]
): void {
  const byType = new Map<vscode.TextEditorDecorationType, vscode.DecorationOptions[]>();
  const defaultOpacity = getDefaultOpacity();

  for (const h of highlights) {
    const range = locateHighlight(editor.document, h);
    if (!range) { continue; }

    const opacity = h.opacity ?? defaultOpacity;
    const backgroundVisible = h.backgroundVisible !== false;
    const type = getOrCreateDecorationType(
      `${h.color}:${opacity}:${backgroundVisible}`,
      h.color,
      opacity,
      backgroundVisible
    );
    if (!byType.has(type)) { byType.set(type, []); }
    byType.get(type)!.push({ range, hoverMessage: createHover(h) });
  }

  for (const type of decorationTypeCache.values()) {
    editor.setDecorations(type, byType.get(type) ?? []);
  }
}

/**
 * Tags can come from a shared codemark.json, so they are escaped and the hover is
 * not trusted: otherwise a tag could contain links that run VS Code commands.
 */
export function createHover(h: Highlight): vscode.MarkdownString {
  const hover = new vscode.MarkdownString("**Code Mark** — ");
  hover.appendText(h.tag || "No tag");
  const created = new Date(h.createdAt);
  if (!isNaN(created.getTime())) {
    hover.appendMarkdown(`\n\n*${created.toLocaleDateString()}*`);
  }
  return hover;
}

/** Dispose all decoration types. */
export function disposeAllDecorations(): void {
  for (const type of decorationTypeCache.values()) { type.dispose(); }
  decorationTypeCache.clear();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  const colorAlpha = clean.length === 8
    ? parseInt(clean.substring(6, 8), 16) / 255
    : 1;
  return `rgba(${r}, ${g}, ${b}, ${alpha * colorAlpha})`;
}

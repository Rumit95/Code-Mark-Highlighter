// src/workspace.ts
// Settings and path helpers shared by the rest of the extension.

import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { Highlight } from "./types";

export function getFuzzyThreshold(): number {
  return vscode.workspace
    .getConfiguration("codemark")
    .get<number>("fuzzyMatchThreshold", 0.75);
}

export function getDefaultOpacity(): number {
  return vscode.workspace
    .getConfiguration("codemark")
    .get<number>("highlightOpacity", 0.28);
}

/**
 * The path a highlight is stored under: relative to the first workspace folder,
 * which also holds the storage file. Files in other folders of a multi-root
 * workspace become e.g. "../backend/src/app.ts", so equal names can't collide.
 */
export function toStoredPath(uri: vscode.Uri): string {
  const first = vscode.workspace.workspaceFolders?.[0];
  const folder = first && vscode.workspace.getWorkspaceFolder(uri);
  if (!first || !folder) { return uri.fsPath; }
  if (folder.index === 0) { return vscode.workspace.asRelativePath(uri, false); }
  const relative = path.relative(first.uri.fsPath, uri.fsPath);
  return path.isAbsolute(relative) ? uri.fsPath : relative.replace(/\\/g, "/");
}

/**
 * Versions up to 1.0.1 stored files of every folder relative to their own folder.
 * Returns that older path, unless it really names a file in the first folder.
 */
function toLegacyPath(uri: vscode.Uri): string | undefined {
  const first = vscode.workspace.workspaceFolders?.[0];
  const folder = first && vscode.workspace.getWorkspaceFolder(uri);
  if (!first || !folder || folder.index === 0) { return undefined; }
  const relative = vscode.workspace.asRelativePath(uri, false);
  return fs.existsSync(path.join(first.uri.fsPath, relative)) ? undefined : relative;
}

/** All stored paths that refer to this file or folder. */
export function storedPathsFor(uri: vscode.Uri): string[] {
  const legacy = toLegacyPath(uri);
  return legacy === undefined ? [toStoredPath(uri)] : [toStoredPath(uri), legacy];
}

export function highlightsInFile(highlights: Highlight[], uri: vscode.Uri): Highlight[] {
  const paths = storedPathsFor(uri);
  return highlights.filter((h) => paths.includes(h.filePath));
}

/** Inverse of toStoredPath. */
export function fromStoredPath(filePath: string): vscode.Uri | undefined {
  if (path.isAbsolute(filePath)) { return vscode.Uri.file(filePath); }
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) { return undefined; }
  const uris = folders.map((folder) => vscode.Uri.joinPath(folder.uri, filePath));
  return (folders.length > 1 && uris.find((uri) => fs.existsSync(uri.fsPath))) || uris[0];
}

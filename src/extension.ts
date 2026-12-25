// src/extension.ts
// Extension entry point — wires everything together.

import * as vscode from "vscode";
import * as path from "path";
import { Highlight } from "./types";
import { setUpAiAssistants } from "./aiSkill";
import { SidebarMessage, SidebarProvider } from "./sidebarProvider";
import { applyHighlightsToEditor, disposeAllDecorations } from "./decorationManager";
import { forgetPositions, getAnchorUpdates, trackChanges } from "./highlightLocator";
import {
  getHighlightsForFile,
  getStorageFilePath,
  loadHighlights,
  updateHighlight,
  updateHighlights,
} from "./storage";
import {
  highlightCode,
  removeHighlightCmd,
  removeWithUndo,
  editTagCmd,
  changeColorCmd,
  clearAllHighlightsCmd,
} from "./commands";
import { nextHighlight, prevHighlight, jumpToHighlight } from "./highlightNavigator";
import { storedPathsFor, toStoredPath } from "./workspace";

async function openCodeMarkSettingsMenu(): Promise<void> {
  const action = await vscode.window.showQuickPick([
    "Adjust fuzzy match threshold",
    "Open keyboard shortcuts",
    "Let AI assistants highlight code",
    "Cancel",
  ], {
    placeHolder: "Code Mark settings",
    title: "Code Mark — Settings",
  });

  if (action === "Adjust fuzzy match threshold") {
    await vscode.commands.executeCommand(
      "workbench.action.openSettings",
      "@ext:KSHYKR.code-mark-highlighter codemark.fuzzyMatchThreshold"
    );
  } else if (action === "Open keyboard shortcuts") {
    await vscode.commands.executeCommand("workbench.action.openGlobalKeybindings");
  } else if (action === "Let AI assistants highlight code") {
    await vscode.commands.executeCommand("codemark.setUpAiAssistants");
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const applyForEditor = (editor: vscode.TextEditor): void =>
    applyHighlightsToEditor(editor, getHighlightsForFile(context, editor.document.uri));

  const applyToVisibleEditors = (): void =>
    vscode.window.visibleTextEditors.forEach(applyForEditor);

  // The context menu only offers actions on highlights where there are some
  const updateMenu = (): void => {
    const uri = vscode.window.activeTextEditor?.document.uri;
    void vscode.commands.executeCommand(
      "setContext",
      "codemark.fileHasHighlights",
      !!uri && getHighlightsForFile(context, uri).length > 0
    );
  };

  const refresh = (): void => {
    applyToVisibleEditors();
    updateMenu();
    sidebar.refresh();
  };

  // ── Sidebar Provider ──────────────────────────────────────────────────────
  const onSidebarAction = async (msg: SidebarMessage): Promise<void> => {
    switch (msg.command) {
      case "toggleBackground":
        await vscode.commands.executeCommand("codemark.toggleHighlightBackground");
        return;
      case "openSettings":
        await openCodeMarkSettingsMenu();
        return;
    }

    const highlight = loadHighlights(context).find((h) => h.id === msg.id);
    if (!highlight) { return; }
    switch (msg.command) {
      case "jumpTo":
        await jumpToHighlight(highlight);
        break;
      case "editTag":
        await editTagCmd(context, refresh, highlight.id);
        break;
      case "changeColor":
        await changeColorCmd(context, refresh, highlight.id);
        break;
      case "delete":
        removeWithUndo(context, refresh, highlight);
        break;
      case "setBackgroundVisible":
        updateHighlight(context, highlight.id, {
          backgroundVisible: msg.backgroundVisible === "true",
        });
        refresh();
        break;
      case "setOpacity": {
        const opacity = Number(msg.opacity);
        if (!Number.isFinite(opacity)) { break; }
        updateHighlight(context, highlight.id, {
          opacity: Math.max(0, Math.min(1, opacity)),
        });
        refresh();
        break;
      }
    }
  };

  const sidebar = new SidebarProvider(
    context.extensionUri,
    context,
    (msg) => void onSidebarAction(msg)
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      SidebarProvider.VIEW_ID,
      sidebar,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // ── Commands ──────────────────────────────────────────────────────────────
  const toggleBackgrounds = (): void => {
    const highlights = loadHighlights(context);
    const visible = highlights.some((h) => h.backgroundVisible === false);
    // Only touch entries that change, to keep diffs of a shared file small.
    const patches = new Map<string, Partial<Highlight>>(highlights
      .filter((h) => (h.backgroundVisible !== false) !== visible)
      .map((h) => [h.id, { backgroundVisible: visible }]));
    if (!updateHighlights(context, patches)) { return; }
    refresh();
    vscode.window.setStatusBarMessage(
      `Code Mark: Highlight backgrounds ${visible ? "shown" : "hidden"}.`,
      2500
    );
  };

  const commands: Record<string, () => unknown> = {
    highlightCode: () => highlightCode(context, refresh),
    removeHighlight: () => removeHighlightCmd(context, refresh),
    editTag: () => editTagCmd(context, refresh),
    changeColor: () => changeColorCmd(context, refresh),
    clearAllHighlights: () => clearAllHighlightsCmd(context, refresh),
    toggleHighlightBackground: toggleBackgrounds,
    nextHighlight: () => nextHighlight(context),
    prevHighlight: () => prevHighlight(context),
    openSidebarSettings: openCodeMarkSettingsMenu,
    setUpAiAssistants: () => setUpAiAssistants(context),
    showPanel: () => {
      sidebar.reveal();
      return vscode.commands.executeCommand("codemark.highlightsPanel.focus");
    },
  };
  for (const [name, run] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(`codemark.${name}`, run));
  }

  // ── Editor Event Listeners ────────────────────────────────────────────────

  // Debounced reapply on text changes, separately for each document
  const pending = new Map<vscode.TextDocument, NodeJS.Timeout>();
  const reapplySoon = (document: vscode.TextDocument): void => {
    clearTimeout(pending.get(document));
    pending.set(document, setTimeout(() => {
      pending.delete(document);
      if (getHighlightsForFile(context, document.uri).length === 0) { return; }
      vscode.window.visibleTextEditors
        .filter((editor) => editor.document === document)
        .forEach(applyForEditor);
      void sidebar.refreshLocations();
    }, 400));
  };

  context.subscriptions.push(
    vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach(applyForEditor)),

    vscode.window.onDidChangeActiveTextEditor(updateMenu),

    vscode.workspace.onDidChangeTextDocument((event) => {
      trackChanges(event);
      if (vscode.window.visibleTextEditors.some((e) => e.document === event.document)) {
        reapplySoon(event.document);
      }
    }),

    // Store the current version of edited code, so it is still found after a restart
    vscode.workspace.onDidSaveTextDocument((document) => {
      const highlights = getHighlightsForFile(context, document.uri);
      if (highlights.length === 0) { return; }
      updateHighlights(context, getAnchorUpdates(document, highlights), true);
      refresh();
    }),

    vscode.workspace.onDidCloseTextDocument((document) => {
      clearTimeout(pending.get(document));
      pending.delete(document);
      forgetPositions(document);
    }),

    vscode.workspace.onDidRenameFiles((event) => {
      if (followRenames(context, event.files)) { refresh(); }
    }),

    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("codemark")) { return; }
      if (event.affectsConfiguration("codemark.storageFile")) { watchStorageFile(); }
      forgetPositions();
      disposeAllDecorations();
      refresh();
    }),

    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      watchStorageFile();
      refresh();
    }),

    { dispose: () => pending.forEach((timer) => clearTimeout(timer)) }
  );

  // ── Storage File ──────────────────────────────────────────────────────────

  // Pick up changes made by others: git pull, manual edits, another window
  let watcher: vscode.Disposable | undefined;
  const watchStorageFile = (): void => {
    watcher?.dispose();
    watcher = undefined;
    const filePath = getStorageFilePath();
    if (!filePath) { return; }
    const fileWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(filePath)), path.basename(filePath))
    );
    let known = loadHighlights(context);
    const reload = (): void => {
      const current = loadHighlights(context);
      if (current !== known) {
        known = current;
        refresh();
      }
    };
    fileWatcher.onDidChange(reload);
    fileWatcher.onDidCreate(reload);
    fileWatcher.onDidDelete(reload);
    watcher = fileWatcher;
  };
  context.subscriptions.push({ dispose: () => watcher?.dispose() });
  watchStorageFile();

  applyToVisibleEditors();
  updateMenu();
}

/** Point highlights at the new location of renamed or moved files and folders. */
function followRenames(
  context: vscode.ExtensionContext,
  files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[]
): boolean {
  const patches = new Map<string, Partial<Highlight>>();
  for (const { oldUri, newUri } of files) {
    const oldPaths = storedPathsFor(oldUri);
    const newPath = toStoredPath(newUri);
    for (const h of loadHighlights(context)) {
      const oldPath = oldPaths.find((p) => h.filePath === p || h.filePath.startsWith(`${p}/`));
      if (oldPath !== undefined) {
        patches.set(h.id, { filePath: newPath + h.filePath.slice(oldPath.length) });
      }
    }
  }
  return patches.size > 0 && updateHighlights(context, patches);
}

export function deactivate(): void {
  disposeAllDecorations();
}

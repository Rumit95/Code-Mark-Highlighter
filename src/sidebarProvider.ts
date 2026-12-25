// src/sidebarProvider.ts
// Sidebar webview panel — shows all highlights with filter, navigation and CRUD actions.

import * as vscode from "vscode";
import { loadHighlights } from "./storage";
import { getLocations } from "./highlightStatus";
import { getDefaultOpacity } from "./workspace";

/** Message sent by the webview; also what the extension receives as an action. */
export interface SidebarMessage {
  command: string;
  id?: string;
  backgroundVisible?: string;
  opacity?: string;
}

export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly VIEW_ID = "codemark.highlightsPanel";
  private _view?: vscode.WebviewView;
  private _locationRequest = 0;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _context: vscode.ExtensionContext,
    private readonly _onAction: (message: SidebarMessage) => void
  ) {}

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _ctx: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this._buildHtml();
    this._setMessageListener(webviewView.webview);
    this.refresh();
  }

  public refresh(): void {
    if (!this._view) { return; }
    const highlights = loadHighlights(this._context);
    this._view.webview.postMessage({
      type: "update",
      highlights,
      backgroundsState: highlights.length === 0 || highlights.every((h) => h.backgroundVisible !== false)
        ? "on"
        : highlights.every((h) => h.backgroundVisible === false)
          ? "off"
          : "mixed",
      defaultOpacity: getDefaultOpacity(),
    });
    void this.refreshLocations();
  }

  /** Update line numbers and "missing" badges, leaving the rest of the list as it is. */
  public async refreshLocations(): Promise<void> {
    if (!this._view) { return; }
    const request = ++this._locationRequest;
    const locations = await getLocations(loadHighlights(this._context));
    if (request !== this._locationRequest) { return; }
    void this._view.webview.postMessage({ type: "locations", locations });
  }

  public reveal(): void {
    this._view?.show?.(true);
  }

  private _setMessageListener(webview: vscode.Webview): void {
    webview.onDidReceiveMessage(
      (msg: SidebarMessage) => {
        if (msg.command === "ready") {
          this.refresh();
        } else {
          this._onAction(msg);
        }
      },
      undefined,
      this._context.subscriptions
    );
  }

  private _buildHtml(): string {
    const nonce = getNonce();
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <title>Code Mark Highlighter</title>
  <style nonce="${nonce}">
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    [hidden] { display: none !important; }

    :root {
      --dm-bg: var(--vscode-sideBar-background, #1e1e2e);
      --dm-fg: var(--vscode-foreground, #cdd6f4);
      --dm-muted: var(--vscode-descriptionForeground, #7f849c);
      --dm-border: var(--vscode-panel-border, #313244);
      --dm-input-bg: var(--vscode-input-background, #181825);
      --dm-hover: var(--vscode-list-hoverBackground, #2a2a3c);
      --dm-accent: var(--vscode-focusBorder, #89b4fa);
      --dm-font: var(--vscode-font-family, 'Segoe UI', system-ui, sans-serif);
      --dm-mono: var(--vscode-editor-font-family, 'Cascadia Code', 'Fira Code', monospace);
    }

    body {
      font-family: var(--dm-font);
      font-size: 13px;
      color: var(--dm-fg);
      background: var(--dm-bg);
      overflow: hidden;
      height: 100vh;
      display: flex;
      flex-direction: column;
    }
    button { font: inherit; color: inherit; cursor: pointer; }
    :focus-visible { outline: 1px solid var(--dm-accent); outline-offset: -1px; }

    /* ── Header ── */
    .header {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 8px 8px 6px 12px;
      flex-shrink: 0;
    }
    .header-title {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .header-count {
      font-size: 11px;
      color: var(--dm-muted);
      margin: 0 auto 0 4px;
    }

    .icon-btn {
      flex-shrink: 0;
      width: 24px;
      height: 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: none;
      border-radius: 4px;
      background: transparent;
    }
    .icon-btn:hover { background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.25)); }
    .icon-btn.off { color: var(--dm-muted); }
    .icon-btn.mixed { opacity: 0.6; }
    .icon-btn svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    /* ── Filter Bar ── */
    .filter-bar {
      padding: 0 8px 8px;
      display: flex;
      gap: 6px;
      flex-shrink: 0;
      border-bottom: 1px solid var(--dm-border);
    }
    .filter-bar input, .filter-bar select {
      min-width: 0;
      background: var(--dm-input-bg);
      border: 1px solid var(--dm-border);
      border-radius: 4px;
      color: var(--dm-fg);
      font-family: var(--dm-font);
      font-size: 12px;
      padding: 4px 6px;
    }
    .filter-bar input { flex: 1 1 60%; }
    .filter-bar select { flex: 0 1 auto; max-width: 40%; text-overflow: ellipsis; cursor: pointer; }

    /* ── List ── */
    .list {
      flex: 1;
      overflow-y: auto;
      padding-bottom: 8px;
    }
    .group {
      position: sticky;
      top: 0;
      z-index: 2;
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding: 8px 12px 4px;
      background: var(--dm-bg);
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    .group-file { overflow: hidden; text-overflow: ellipsis; }
    .group-folder {
      flex: 1 1 0;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 11px;
      font-weight: 400;
      color: var(--dm-muted);
    }
    .group-count { font-size: 11px; font-weight: 400; color: var(--dm-muted); }

    /* ── Highlight Card ── */
    .card {
      position: relative;
      margin: 0 8px 4px;
      background: var(--dm-input-bg);
      border: 1px solid var(--dm-border);
      border-left-width: 3px;
      border-radius: 4px;
      overflow: hidden;
    }
    .card:hover, .card:focus-within { background: var(--dm-hover); }
    .card-main {
      display: block;
      width: 100%;
      padding: 5px 8px 6px;
      border: none;
      background: transparent;
      text-align: left;
    }
    .card-top {
      display: flex;
      align-items: center;
      gap: 6px;
      height: 18px;
    }
    .card-tag {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11px;
      font-weight: 600;
      padding: 0 6px;
      border-radius: 3px;
    }
    .card-line {
      flex-shrink: 0;
      margin-left: auto;
      font-size: 11px;
      color: var(--dm-muted);
    }
    .card-status {
      display: block;
      margin-top: 2px;
      font-size: 11px;
      color: var(--vscode-editorWarning-foreground, #cca700);
    }
    .card-snippet {
      display: block;
      margin-top: 3px;
      font-family: var(--dm-mono);
      font-size: 11px;
      line-height: 15px;
      color: var(--dm-muted);
    }
    .card-snippet span {
      display: block;
      white-space: pre;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Shown on hover and keyboard focus; always reachable with Tab. */
    .card-actions {
      position: absolute;
      top: 2px;
      right: 2px;
      display: flex;
      border-radius: 4px;
      background: var(--dm-input-bg);
      opacity: 0;
      pointer-events: none;
    }
    .card:hover .card-actions, .card:focus-within .card-actions { opacity: 1; pointer-events: auto; }
    @media (hover: none) {
      .card-actions { opacity: 1; pointer-events: auto; }
    }
    .btn-delete:hover { color: var(--vscode-errorForeground, #f38ba8); }

    .opacity-control {
      display: grid;
      grid-template-columns: auto minmax(40px, 1fr) 34px;
      align-items: center;
      gap: 7px;
      padding: 0 8px 6px;
      color: var(--dm-muted);
      font-size: 11px;
    }
    .opacity-control input {
      width: 100%;
      min-width: 0;
      accent-color: var(--dm-accent);
      cursor: pointer;
    }
    .opacity-value {
      color: var(--dm-fg);
      text-align: right;
      font-variant-numeric: tabular-nums;
    }

    /* ── Empty State ── */
    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 40px 20px;
      color: var(--dm-muted);
      text-align: center;
    }
    .empty-title { font-weight: 600; }
    .empty-sub { font-size: 12px; line-height: 1.5; }
  </style>
</head>
<body>

  <div class="header">
    <span class="header-title">Code Mark</span>
    <span class="header-count" id="count"></span>
    <button class="icon-btn" id="background-toggle" type="button"></button>
    <button class="icon-btn" id="settings-button" type="button" title="Code Mark settings" aria-label="Code Mark settings"></button>
  </div>

  <div class="filter-bar">
    <input id="search" type="text" placeholder="Search tags, code, files…" aria-label="Search highlights" />
    <select id="filter-tag" aria-label="Filter by tag">
      <option value="">All tags</option>
    </select>
  </div>

  <div class="list" id="list"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let allHighlights = [];
    let searchQuery = '';
    let filterTag = '';
    let defaultOpacity = 0.28;
    // Where each highlight was found, by id: { status, line, offset }
    let locations = {};
    let shownOrder = '';
    const openOpacity = new Set();

    const svg = (body) => '<svg viewBox="0 0 16 16" aria-hidden="true">' + body + '</svg>';
    const ICONS = {
      eye: svg('<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/>'),
      eyeOff: svg('<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/><path d="M2.5 13.5l11-11"/>'),
      settings: svg('<path d="M2 4.5h7M13 4.5h1M2 11.5h1M7 11.5h7"/><circle cx="11" cy="4.5" r="2"/><circle cx="5" cy="11.5" r="2"/>'),
      tag: svg('<path d="M2 2.5h5.5l6.5 6.5-5 5L2.5 7.5Z"/><circle cx="5" cy="5.3" r="0.7"/>'),
      color: svg('<path d="M8 2C6 5 4 7 4 9.8a4 4 0 0 0 8 0C12 7 10 5 8 2Z"/>'),
      opacity: svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor"/>'),
      trash: svg('<path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9M7 7v4M9 7v4"/>'),
    };

    const listEl = document.getElementById('list');
    const countEl = document.getElementById('count');
    const filterTagEl = document.getElementById('filter-tag');
    const searchEl = document.getElementById('search');
    const backgroundToggleEl = document.getElementById('background-toggle');
    const settingsButtonEl = document.getElementById('settings-button');
    settingsButtonEl.innerHTML = ICONS.settings;

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'update') {
        allHighlights = msg.highlights || [];
        defaultOpacity = msg.defaultOpacity ?? defaultOpacity;
        updateBackgroundToggle(msg.backgroundsState);
        rebuildTagFilter();
        render();
      } else if (msg.type === 'locations') {
        locations = msg.locations || {};
        if (sortedHighlights().map(h => h.id).join() !== shownOrder) {
          render();
        } else {
          showLocations();
        }
      }
    });
    vscode.postMessage({ command: 'ready' });

    backgroundToggleEl.addEventListener('click', () => vscode.postMessage({ command: 'toggleBackground' }));
    settingsButtonEl.addEventListener('click', () => vscode.postMessage({ command: 'openSettings' }));

    function updateBackgroundToggle(state) {
      const title = state === 'on'
        ? 'Hide all highlight backgrounds'
        : state === 'mixed'
          ? 'Some highlight backgrounds are hidden. Show all'
          : 'Show all highlight backgrounds';
      backgroundToggleEl.innerHTML = state === 'on' ? ICONS.eye : ICONS.eyeOff;
      backgroundToggleEl.classList.toggle('mixed', state === 'mixed');
      backgroundToggleEl.classList.toggle('off', state === 'off');
      backgroundToggleEl.title = title;
      backgroundToggleEl.setAttribute('aria-label', title);
    }

    searchEl.addEventListener('input', () => {
      searchQuery = searchEl.value.trim().toLowerCase();
      render();
    });
    searchEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !searchEl.value) return;
      searchEl.value = searchQuery = '';
      render();
    });
    filterTagEl.addEventListener('change', () => {
      filterTag = filterTagEl.value;
      render();
    });

    function rebuildTagFilter() {
      const tags = [...new Set(allHighlights.map(h => h.tag).filter(Boolean))].sort();
      const current = filterTagEl.value;
      filterTagEl.innerHTML = '<option value="">All tags</option>' +
        tags.map(t => \`<option value="\${esc(t)}" \${t === current ? 'selected' : ''}>\${esc(t)}</option>\`).join('');
      // The selected tag may no longer exist.
      filterTag = filterTagEl.value;
    }

    /** Matching highlights by file, then in the order of the code; missing ones last. */
    function sortedHighlights() {
      const position = h => locations[h.id]?.offset ?? Infinity;
      return allHighlights
        .filter(h => (!filterTag || h.tag === filterTag) &&
          ((h.tag || '') + ' ' + h.codeSnippet + ' ' + h.filePath).toLowerCase().includes(searchQuery))
        .sort((a, b) => {
          const pa = position(a), pb = position(b);
          return a.filePath.localeCompare(b.filePath) || (pa === pb ? 0 : pa - pb);
        });
    }

    function render() {
      const items = sortedHighlights();
      shownOrder = items.map(h => h.id).join();
      countEl.textContent = items.length === allHighlights.length
        ? String(items.length)
        : items.length + ' of ' + allHighlights.length;

      if (items.length === 0) {
        listEl.innerHTML = allHighlights.length === 0
          ? \`<div class="empty">
              <div class="empty-title">No highlights yet</div>
              <div class="empty-sub">Select some code, right-click it and choose <strong>Code Mark: Highlight Code</strong></div>
            </div>\`
          : \`<div class="empty">
              <div class="empty-title">No results</div>
              <div class="empty-sub">Try a different search or tag.</div>
            </div>\`;
        return;
      }

      const focused = document.activeElement;
      const focusedId = focused?.closest('.card')?.dataset.id;
      const focusedAction = focused?.dataset.action;
      const scrollTop = listEl.scrollTop;

      const files = new Map();
      items.forEach(h => files.set(h.filePath, [...(files.get(h.filePath) || []), h]));
      listEl.innerHTML = [...files].map(([file, group]) => renderGroup(file, group)).join('');
      listEl.querySelectorAll('.card').forEach(card =>
        setUpCard(card, items.find(h => h.id === card.dataset.id)));
      showLocations();

      // Redrawing must not interrupt someone using the list.
      listEl.scrollTop = scrollTop;
      if (focusedId && focusedAction) {
        [...listEl.querySelectorAll('.card')].find(card => card.dataset.id === focusedId)
          ?.querySelector('[data-action="' + focusedAction + '"]')?.focus({ preventScroll: true });
      }
    }

    function renderGroup(file, group) {
      const parts = file.split(/[/\\\\]/);
      const name = parts.pop();
      return \`<div class="group" title="\${esc(file)}">
        <span class="group-file">\${esc(name)}</span>
        <span class="group-folder">\${esc(parts.join('/'))}</span>
        <span class="group-count">\${group.length}</span>
      </div>\` + group.map(renderCard).join('');
    }

    function renderCard(h) {
      const opacity = Math.round((h.opacity ?? defaultOpacity) * 100);
      const visible = h.backgroundVisible !== false;
      const button = (action, title, icon, extra = '') =>
        \`<button class="icon-btn btn-\${action} \${extra}" type="button" data-action="\${action}" title="\${title}" aria-label="\${title}">\${icon}</button>\`;

      return \`<div class="card" data-id="\${esc(h.id)}">
        <button class="card-main" type="button" data-action="jump" title="Go to code">
          <span class="card-top">
            <span class="card-tag" title="\${esc(h.tag || '')}" \${h.tag ? '' : 'hidden'}>\${esc(h.tag || '')}</span>
            <span class="card-line"></span>
          </span>
          <span class="card-status" hidden></span>
          <span class="card-snippet">\${previewLines(h.codeSnippet).map(l => '<span>' + esc(l) + '</span>').join('')}</span>
        </button>
        <div class="card-actions">
          \${button('tag', 'Edit tag', ICONS.tag)}
          \${button('color', 'Change color', ICONS.color)}
          \${button('opacity', 'Adjust opacity', ICONS.opacity)}
          \${button('background', visible ? 'Hide background' : 'Show background', visible ? ICONS.eye : ICONS.eyeOff, visible ? '' : 'off')}
          \${button('delete', 'Remove highlight', ICONS.trash)}
        </div>
        <label class="opacity-control" \${openOpacity.has(h.id) ? '' : 'hidden'}>
          <span>Opacity</span>
          <input class="opacity-slider" data-action="slider" type="range" min="0" max="100" step="1" value="\${opacity}">
          <span class="opacity-value">\${opacity}%</span>
        </label>
      </div>\`;
    }

    function setUpCard(card, h) {
      // Set from script: the content security policy blocks style attributes.
      card.style.borderLeftColor = h.color;
      card.querySelector('.card-tag').style.background = hexToRgba(h.color, 0.35);

      const on = (action, run) =>
        card.querySelector('[data-action="' + action + '"]').addEventListener('click', run);
      on('jump', () => vscode.postMessage({ command: 'jumpTo', id: h.id }));
      on('tag', () => vscode.postMessage({ command: 'editTag', id: h.id }));
      on('color', () => vscode.postMessage({ command: 'changeColor', id: h.id }));
      on('delete', () => vscode.postMessage({ command: 'delete', id: h.id }));
      on('background', () => vscode.postMessage({
        command: 'setBackgroundVisible',
        id: h.id,
        backgroundVisible: String(h.backgroundVisible === false),
      }));

      const control = card.querySelector('.opacity-control');
      const slider = card.querySelector('.opacity-slider');
      on('opacity', () => {
        control.hidden = !control.hidden;
        if (control.hidden) {
          openOpacity.delete(h.id);
        } else {
          openOpacity.add(h.id);
          slider.focus();
        }
      });
      slider.addEventListener('input', () => {
        card.querySelector('.opacity-value').textContent = slider.value + '%';
      });
      slider.addEventListener('change', () => vscode.postMessage({
        command: 'setOpacity',
        id: h.id,
        opacity: String(Number(slider.value) / 100),
      }));
    }

    function showLocations() {
      listEl.querySelectorAll('.card').forEach(card => {
        const { status, line } = locations[card.dataset.id] || {};
        card.querySelector('.card-line').textContent = line ? 'Line ' + line : '';
        const el = card.querySelector('.card-status');
        el.hidden = status !== 'missing' && status !== 'noFile';
        el.textContent = status === 'noFile' ? '⚠ File not found' : '⚠ Missing: code not found in file';
      });
    }

    /** The first two lines with content, without the indentation they share. */
    function previewLines(code) {
      const lines = code.split(/\\r?\\n/).filter(l => l.trim()).slice(0, 2)
        .map(l => l.replace(/\\t/g, '  ').trimEnd().slice(0, 200));
      const indent = l => l.length - l.trimStart().length;
      // A selection often starts mid-line, so the first line may lack its indentation.
      if (lines.length === 2 && indent(lines[0]) === 0 && indent(lines[1]) > 2) {
        return [lines[0], '  ' + lines[1].trimStart()];
      }
      const shared = Math.min(...lines.map(indent));
      return lines.map(l => l.slice(shared));
    }

    function esc(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    function hexToRgba(hex, alpha) {
      const clean = hex.replace('#', '');
      const [r, g, b] = [0, 2, 4].map(i => parseInt(clean.substring(i, i + 2), 16));
      return \`rgba(\${r},\${g},\${b},\${alpha})\`;
    }
  </script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = "";
  const possible =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

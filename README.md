# Code Mark: Highlight, Annotate & Bookmark Code

**Mark the code that matters, say why, and get back to it in one click.** You can do it yourself, or let Claude and Copilot highlight the bugs they find, right in your editor.

Big codebases are hard to keep in your head. Bookmarks don't say why you left them, and `TODO` comments change the code itself. Code Mark puts a color and a note on any piece of code **without editing your source files**, and the highlight stays with that code as it moves and changes.

**Use it to:**

- **Review code:** mark bugs, risks and questions as you read
- **Learn a new codebase:** highlight the key parts and note what they do
- **Pick up where you left off:** see everything you marked in one list
- **Work with your team:** share highlights through Git
- **Work with AI:** see exactly which lines your assistant means

## Let AI show you, not just tell you

AI assistants usually describe a problem in chat and leave you to find the code. With Code Mark, they can highlight the exact lines in your editor and add the reason. Try asking:

- *"Highlight the bugs you find in this file."*
- *"Mark the parts I should read first to understand this project."*
- *"Highlight what you changed and what I should double-check."*

![Asking Claude to find bugs, the highlights it adds with a reason for each, and clicking through them](resources/demo/ai.gif)

| Assistant | Setup |
|---|---|
| GitHub Copilot in VS Code | None, in recent VS Code versions |
| Claude Code, ChatGPT (Codex) | Run **Code Mark: Let AI Assistants Highlight Code** once per project |

This works best with [Node.js](https://nodejs.org) installed.

## Highlight code yourself

Select code, right-click, and choose **Code Mark: Highlight Code**. Pick a color, then a tag or your own note.

![Selecting a function, choosing a color and typing a note](resources/demo/highlight.gif)

## Keep editing

Highlights follow your code when you edit it, re-indent it, or rename the file in VS Code. If the code is deleted, its card says so. Undo brings it back.

![Adding lines around and inside highlighted code, deleting it and undoing](resources/demo/edits.gif)

## Find and manage highlights

Open **Code Mark** in the Activity Bar. Click a card to jump to its code, or point at it to change its tag, color or opacity, hide it, or remove it.

![Jumping to code, searching, changing a color, removing and undoing](resources/demo/sidebar.gif)

## Shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| Highlight selection | `Ctrl+Alt+H` | `Cmd+Alt+H` |
| Remove highlight at cursor | `Ctrl+Alt+R` | `Cmd+Alt+R` |
| Next / previous highlight | `Ctrl+Alt+N` / `Ctrl+Alt+P` | `Cmd+Alt+N` / `Cmd+Alt+P` |
| Show or hide all backgrounds | `Ctrl+Alt+B` | `Cmd+Alt+B` |

For everything else, open the Command Palette and type `Code Mark`.

## Share with your team

Highlights are saved in `.vscode/codemark.json`. Commit that file to share them, or add it to `.gitignore` to keep them to yourself. It contains the highlighted code, so don't highlight passwords or keys.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `codemark.highlightOpacity` | `0.28` | How strong the background color is (0–1) |
| `codemark.fuzzyMatchThreshold` | `0.75` | How similar changed code must be to keep its highlight (0.5–1) |
| `codemark.duplicateHighlightWarning` | `true` | Tell you when code is already highlighted |
| `codemark.storageFile` | `.vscode/codemark.json` | Where highlights are saved |

## More

- [How it works, file format and development](docs/how-it-works.md)
- [Report a problem or suggest an idea](https://github.com/Rumit95/Code-Mark-Highlighter/issues)

MIT License

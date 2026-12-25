# How Code Mark works

## Finding your code again

Highlights are stored by their code, not by line number. While a file is open, highlights move along with your edits, and saving the file also saves the current version of the highlighted code.

When a file is opened, the code is searched for in three steps:

1. **Exact match**
2. **Same code, different whitespace**, such as new indentation or CRLF/LF line endings
3. **Most similar lines**, allowing for added, removed and changed lines. `codemark.fuzzyMatchThreshold` sets how similar they must be.

If several places match, the surrounding text decides. If the code had identical copies when you highlighted it, a copy in unfamiliar surroundings is not accepted, so a highlight never jumps to another copy when its own code is deleted.

Highlights that can't be found are marked as missing, but never deleted. Renames are followed when they are made inside VS Code.

## The highlights file

`.vscode/codemark.json` in the first workspace folder:

```json
{
  "version": 1,
  "highlights": [
    {
      "id": "unique-id",
      "filePath": "src/app.ts",
      "codeSnippet": "function calculateTotal(...)",
      "codeHash": "sha256-hex",
      "contextBefore": "text just before the code",
      "contextAfter": "text just after the code",
      "duplicated": false,
      "tag": "Important",
      "color": "#FFD700",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

`opacity` (0–1) and `backgroundVisible` are optional. Colors are `#RRGGBB` or `#RRGGBBAA`.

Changes from outside, such as a `git pull`, are picked up automatically. If the file is damaged, for example by a merge conflict, Code Mark tells you and doesn't save anything until it is fixed.

## AI assistants

Assistants use the [agent skill](../skills/code-mark/SKILL.md) that comes with the extension. The setup command copies it to `.claude/skills` (Claude Code), `.agents/skills` (Codex) or `.github/skills` (Copilot outside VS Code). Run it again after updating the extension to get the latest version.

## Development

```sh
npm install
npm test
npm run lint
```

Press `F5` in VS Code to try the extension.

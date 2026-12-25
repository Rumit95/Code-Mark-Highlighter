---
name: code-mark
description: Highlight code in the user's VS Code editor with a color and a short note, using the Code Mark Highlighter extension. Use it whenever pointing at code would help the user - explaining how something works, reviewing code, reporting bugs or risks, marking what you changed or what still needs a decision - and when asked to highlight, mark, bookmark, list or remove highlights.
---

# Code Mark: highlight code for the user

Highlights appear in the user's editor and in the Code Mark sidebar within moments. They follow the code when it is edited.

You may highlight on your own initiative when it helps the user find or understand something. You don't need a request for it.

## Commands

Run the script in this skill's folder with Node.js, from the user's project folder:

```sh
node <this-skill-folder>/scripts/codemark.mjs add --file src/cart.js --lines 12-18 --tag "Bug: total is wrong for an empty cart" --color red
node <this-skill-folder>/scripts/codemark.mjs list
node <this-skill-folder>/scripts/codemark.mjs remove --id <id>
```

- `--lines` takes `12` or `12-18`. For part of a line, use `--text "exact code"` instead.
- `--tag` is the note the user sees. Start with the kind, then the reason, in under about 60 characters.
- `--color` is optional: `red` bugs, `orange` risks, `yellow` important, `blue` explanations, `green` good or done, `purple` questions, also `pink`, `cyan` or `#RRGGBB`. Without it, the color follows the first word of the tag.
- Add `--root <folder>` if the script picks the wrong project folder.

## Guidelines

- Read the lines first, so that you highlight exactly the relevant code. Prefer a few lines over a whole file.
- Be selective: usually one to five highlights. If everything is marked, nothing stands out.
- Finish editing a file before highlighting in it, so the line numbers are right.
- Never highlight passwords, keys or other secrets. The highlighted code and some text around it are copied to `.vscode/codemark.json`, which may be shared through Git.
- Only remove highlights that you added, unless the user asks for more.
- Afterwards, tell the user what you highlighted and why, in a sentence or two.
- If the script reports that the highlights file is damaged, tell the user. Don't repair or replace it yourself unless asked.

## Without Node.js

Add an entry to the `highlights` list in `.vscode/codemark.json` in the project folder, keeping everything else. Create the file as `{"version": 1, "highlights": []}` if it doesn't exist.

```json
{
  "id": "any-unique-text",
  "filePath": "src/cart.js",
  "codeSnippet": "the exact code, copied from the file",
  "tag": "Bug: total is wrong for an empty cart",
  "color": "#FF6B6B",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

`filePath` is relative to the project folder and uses `/`. `color` must be `#RRGGBB`.

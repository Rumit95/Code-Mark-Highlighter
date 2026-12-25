// src/aiSkill.ts
// Copies the bundled agent skill into a project, so that AI assistants can highlight code.
// GitHub Copilot gets the skill from the extension itself (see "chatSkills" in package.json).

import * as vscode from "vscode";

const SKILL_NAME = "code-mark";

const ASSISTANTS = [
  { label: "Claude Code", folder: ".claude/skills", picked: true },
  { label: "ChatGPT (Codex)", folder: ".agents/skills", picked: true },
  { label: "GitHub Copilot outside VS Code", folder: ".github/skills", picked: false },
];

export async function setUpAiAssistants(context: vscode.ExtensionContext): Promise<void> {
  const project = vscode.workspace.workspaceFolders?.[0];
  if (!project) {
    vscode.window.showWarningMessage("Code Mark: Open a project folder first.");
    return;
  }
  const chosen = await vscode.window.showQuickPick(
    ASSISTANTS.map((a) => ({ ...a, description: `${a.folder}/${SKILL_NAME}` })),
    {
      canPickMany: true,
      title: "Code Mark — Let AI Assistants Highlight Code",
      placeHolder: "Choose assistants. Copilot in VS Code needs no setup.",
    }
  );
  if (!chosen || chosen.length === 0) { return; }

  const source = vscode.Uri.joinPath(context.extensionUri, "skills", SKILL_NAME);
  try {
    for (const { folder } of chosen) {
      const target = vscode.Uri.joinPath(project.uri, folder, SKILL_NAME);
      await vscode.workspace.fs.copy(source, target, { overwrite: true });
    }
  } catch (err) {
    vscode.window.showErrorMessage(`Code Mark: Could not add the skill — ${err}`);
    return;
  }
  vscode.window.showInformationMessage(
    `Code Mark: ${chosen.map((c) => c.label).join(" and ")} can now highlight code in this project. ` +
    `Start a new chat and ask, for example, "Highlight the risky parts of this file".`
  );
}

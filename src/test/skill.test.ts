import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { createAnchor, findMatch } from "../highlightMatcher";

const skill = path.join(__dirname, "../../skills/code-mark");
const code = "// cart\r\nfunction total(items) {\r\n  return items.reduce(sum, 0);\r\n}\r\n\r\nsave();\r\nlog();\r\nsave();\r\n";

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codemark-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/cart.js"), code);
  const store = path.join(root, ".vscode/codemark.json");
  return {
    store,
    run: (...args: string[]) =>
      spawnSync(process.execPath, [path.join(skill, "scripts/codemark.mjs"), ...args], { cwd: path.join(root, "src"), encoding: "utf8" }),
    highlights: () => JSON.parse(fs.readFileSync(store, "utf8")).highlights,
    done: () => fs.rmSync(root, { recursive: true }),
  };
}

test("skill metadata is valid", () => {
  const text = fs.readFileSync(path.join(skill, "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text) ?? [];
  assert.equal(name, path.basename(skill));
  assert.ok(description.length <= 1024 && !description.includes(": "));
});

test("stores highlights the way the extension does", () => {
  const p = project();
  assert.equal(p.run("add", "--file", "cart.js", "--lines", "2-4", "--tag", "Bug: empty cart").status, 0);
  assert.equal(p.run("add", "--file", "cart.js", "--lines", "8", "--tag", "Second save", "--color", "cyan").status, 0);
  const [total, save] = p.highlights();
  assert.equal(total.filePath, "src/cart.js");
  assert.equal(total.color, "#FF6B6B");
  for (const h of [total, save]) {
    const range = findMatch(code, h);
    assert.ok(range);
    const { codeSnippet, contextBefore, contextAfter, duplicated } = h;
    assert.deepEqual({ codeSnippet, contextBefore, contextAfter, duplicated }, createAnchor(code, range));
  }
  assert.equal(findMatch(code, save)?.start, code.lastIndexOf("save"));
  p.done();
});

test("lists, ignores repeats and removes", () => {
  const p = project();
  const args = ["add", "--file", "cart.js", "--text", "log();", "--tag", "Note"];
  p.run(...args);
  assert.match(p.run(...args).stdout, /Already highlighted/);
  assert.equal(p.highlights().length, 1);
  assert.match(p.run("list").stdout, /src\/cart\.js:7 {2}\[Note\]/);
  p.run("remove", "--id", p.highlights()[0].id);
  assert.equal(p.highlights().length, 0);
  p.done();
});

test("refuses bad input and leaves a damaged file alone", () => {
  const p = project();
  for (const args of [
    ["--lines", "90"], ["--lines", "5"], ["--text", "nope"], ["--text", "save();"], ["--lines", "2", "--color", "x"], [],
  ]) {
    assert.equal(p.run("add", "--file", "cart.js", "--tag", "t", ...args).status, 1, args.join(" "));
  }
  assert.equal(p.run("add", "--file", "../../other.js", "--lines", "1", "--tag", "t").status, 1);
  assert.equal(fs.existsSync(p.store), false);
  fs.mkdirSync(path.dirname(p.store));
  fs.writeFileSync(p.store, "<<<<<<< HEAD\n{}");
  assert.match(p.run("add", "--file", "cart.js", "--lines", "2", "--tag", "t").stderr, /damaged/);
  assert.equal(fs.readFileSync(p.store, "utf8"), "<<<<<<< HEAD\n{}");
  p.done();
});

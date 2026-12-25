import * as assert from "node:assert/strict";
import { test } from "node:test";
import { Anchor, createAnchor, findMatch } from "../highlightMatcher";

const block = "if (a) {\n  foo(a);\n  bar(a);\n}";

function found(text: string, anchor: Anchor | string, threshold?: number): string | null {
  const range = findMatch(text, typeof anchor === "string" ? { codeSnippet: anchor } : anchor, threshold);
  return range && text.slice(range.start, range.end);
}

/** Anchor for the nth occurrence of `code` in `text`. */
function anchorAt(text: string, code: string, nth = 0): Required<Anchor> {
  let start = text.indexOf(code);
  for (let i = 0; i < nth; i++) { start = text.indexOf(code, start + 1); }
  return createAnchor(text, { start, end: start + code.length });
}

test("covers exactly the code after whitespace changes", () => {
  for (const changed of [
    block.replace(/\n {2}/g, "\n        "),
    block.replace(/\n {2}/g, "\n "),
    block.replace(/\n {2}/g, "\n"),
    block.replace(/\n {2}/g, "\n\t"),
    block.replace(/\n/g, "\r\n"),
    block.replace(" {", "\n{"),
  ]) {
    assert.equal(found(`before();\n${changed}\nTAIL();`, block), changed);
  }
});

test("finds a short function after a line was inserted", () => {
  const changed = "function total(items) {\n  const tax = getTaxRate(region);\n  return items.reduce(sum, 0);\n}";
  assert.equal(
    found(`start();\n${changed}\nend();\n`, "function total(items) {\n  return items.reduce(sum, 0);\n}"),
    changed
  );
});

test("prefers its own closing brace over the one above", () => {
  const old = "function total(items) {\n  return items.reduce(sum, 0);\n}";
  const changed = "function total(items) {\n  const tax = getTaxRate(region);\n  return items.reduce(sum, 0);\n}";
  const top = "if (items.length === 0) {\n  log();\n  return 0;\n}\n\n";
  const removed = "function legacyDiscount(code) {\n  return oldCodes[code] || 0;\n}\n\n";
  const next = "function addItem(cart, item) {\n  cart.items.push(item);\n}\n";
  const anchor = anchorAt(`${top}${old}\n\n${removed}${next}`, old);
  const wrapped = "if (ready) {\n        if (items.length === 0) {\n                log();\n                return 0;\n        }\n}\n\n";
  assert.equal(found(`${wrapped}${changed}\n\n${next}`, anchor), changed);
});

test("finds a function after its first line changed", () => {
  const body = "\n  const a = loadRates();\n  const b = applyRates(a);\n  return persist(b);\n}";
  const changed = `function computeInvoice(rows) {${body}`;
  assert.equal(found(`start();\n${changed}\nend();\n`, `function total(items) {${body}`), changed);
});

test("does not adopt a neighbouring line when the first line was deleted", () => {
  const body = "const a = loadRates();\n  const b = applyRates(a);\n  return persist(b);\n}";
  const code = `function total(items) {\n  ${body}`;
  const anchor = anchorAt(`start();\n${code}\nend();\n`, code);
  assert.equal(found(`start();\n  ${body}\nend();\n`, anchor), body);
});

test("handles snippets that start with a blank line", () => {
  assert.equal(
    found("x\nfunction calc(a,b) {\n return a+b+1;\n}\ny", "\nfunction calc(a,b) {\n return a+b;\n}"),
    "function calc(a,b) {\n return a+b+1;\n}"
  );
});

test("does not match unrelated code", () => {
  assert.equal(found("const x = 1;\nclass Foo {\n  bar() {}\n}\n", "function total(items) {\n  return items.reduce(sum, 0);\n}"), null);
});

test("respects the threshold", () => {
  const text = "function total(rows) {\n  return rows.reduce(sum, 0);\n}";
  const old = "function total(items) {\n  return items.reduce(sum, 0);\n}";
  assert.equal(found(text, old, 0.6), text);
  assert.equal(found(text, old, 1), null);
});

const copies =
  "function first() {\n  prepareTheFirstThing();\n  shared.run(options);\n  finishFirst();\n}\n" +
  "class Unrelated { readonly name = 'x'; }\n".repeat(4) +
  "export const second = async () => {\n  await somethingElse(42);\n  shared.run(options);\n  return null;\n};\n";

test("uses the surrounding code to tell copies apart", () => {
  const anchor = anchorAt(copies, "shared.run(options);", 1);
  assert.equal(anchor.duplicated, true);
  const moved = `// new line\n${copies}`;
  assert.equal(findMatch(moved, anchor)?.start, moved.lastIndexOf("shared.run"));
});

test("does not jump to another copy when the highlighted one is deleted", () => {
  const anchor = anchorAt(copies, "shared.run(options);", 1);
  const at = copies.lastIndexOf("export const second");
  assert.equal(findMatch(copies.slice(0, at), anchor), null);
});

test("follows unique code that moved elsewhere", () => {
  const code = "function unique() {\n  return onlyHere();\n}";
  const anchor = anchorAt(`aaa();\nbbb();\n${code}\nccc();\nddd();`, code);
  assert.equal(anchor.duplicated, false);
  assert.equal(found(`something(else);\n${code}\nentirely.different();`, anchor), code);
});

test("stays fast when code can't be found in a large file", () => {
  const text = Array.from({ length: 10000 }, (_, i) => `  const value${i} = computeSomething(${i}, options);`).join("\n");
  findMatch(text, { codeSnippet: "warm up the index" });
  const start = performance.now();
  assert.equal(found(text, "  const value = computeSomething(foo, otherThing);\n  zzz(qqq);"), null);
  assert.ok(performance.now() - start < 150);
});

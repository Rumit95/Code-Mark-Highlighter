import * as assert from "node:assert/strict";
import { test } from "node:test";
import { shiftRange, TextChange, TrackedRange } from "../rangeTracking";

const text = "aaa [code here] bbb";
const range = { start: 4, end: 15 };

/** Apply edits the way an editor does and return what the range covers afterwards. */
function covered(...changes: TextChange[]): string | null {
  let result = text;
  for (const c of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
    result = result.slice(0, c.rangeOffset) + c.text + result.slice(c.rangeOffset + c.rangeLength);
  }
  const shifted = shiftRange(range, changes);
  return shifted && result.slice(shifted.start, shifted.end);
}

const edit = (rangeOffset: number, rangeLength: number, newText: string): TextChange =>
  ({ rangeOffset, rangeLength, text: newText });

test("follows edits before, inside and after the range", () => {
  assert.equal(covered(edit(0, 0, "long prefix ")), "[code here]");
  assert.equal(covered(edit(0, 3, "")), "[code here]");
  assert.equal(covered(edit(16, 3, "x")), "[code here]");
  assert.equal(covered(edit(9, 0, " is")), "[code is here]");
  assert.equal(covered(edit(5, 5, "")), "[here]");
});

test("does not absorb text typed at its edges", () => {
  assert.equal(covered(edit(4, 0, "x")), "[code here]");
  assert.equal(covered(edit(15, 0, "x")), "[code here]");
});

test("handles several edits at once, in any order", () => {
  assert.equal(covered(edit(0, 0, "xx"), edit(9, 0, "!"), edit(16, 0, "yy")), "[code! here]");
  assert.equal(covered(edit(16, 0, "yy"), edit(9, 0, "!"), edit(0, 0, "xx")), "[code! here]");
});

test("gives up when the whole range is replaced", () => {
  assert.equal(covered(edit(4, 11, "")), null);
  assert.equal(covered(edit(0, 19, "all new")), null);
});

test("keeps the rest when a deletion crosses an edge", () => {
  assert.equal(covered(edit(2, 5, "")), "de here]");
  assert.equal(covered(edit(12, 6, "")), "[code he");
});

/** Apply edits one after another and return what is covered at the end. */
function coveredAfter(source: string, code: string, ...steps: TextChange[]): string | null {
  let result = source;
  const start = source.indexOf(code);
  let tracked: TrackedRange | null = { start, end: start + code.length };
  for (const c of steps) {
    result = result.slice(0, c.rangeOffset) + c.text + result.slice(c.rangeOffset + c.rangeLength);
    tracked = tracked && shiftRange(tracked, [c]);
  }
  return tracked && result.slice(tracked.start, tracked.end);
}

test("includes retyped text at an edge", () => {
  assert.equal(coveredAfter("x = a + b;", "a + b", edit(8, 1, ""), edit(8, 0, "c"), edit(9, 0, "d")), "a + cd");
  assert.equal(coveredAfter("x = a + b;", "a + b", edit(8, 1, "c"), edit(9, 0, "d")), "a + cd");
  assert.equal(coveredAfter("x = a + b;", "a + b", edit(4, 1, ""), edit(4, 0, "c"), edit(5, 0, "d")), "cd + b");
});

test("undoing a deletion at an edge restores the range", () => {
  const lines = "zero\none\ntwo\nthree\nfour\n";
  const code = "one\ntwo\nthree";
  // last line, first line, across the end, across the start
  assert.equal(coveredAfter(lines, code, edit(12, 6, ""), edit(12, 0, "\nthree")), code);
  assert.equal(coveredAfter(lines, code, edit(5, 4, ""), edit(5, 0, "one\n")), code);
  assert.equal(coveredAfter(lines, code, edit(13, 8, ""), edit(13, 0, "three\nfo")), code);
  assert.equal(coveredAfter(lines, code, edit(2, 5, ""), edit(2, 0, "ro\non")), code);
  // two deletions, undone one by one and at once
  assert.equal(coveredAfter(lines, code, edit(17, 1, ""), edit(16, 1, ""), edit(16, 0, "e"), edit(17, 0, "e")), code);
  assert.equal(coveredAfter(lines, code, edit(12, 6, ""), edit(8, 4, ""), edit(8, 0, "\ntwo\nthree")), code);
});

test("does not absorb new lines typed below a shortened range", () => {
  assert.equal(
    coveredAfter("a + b", "a + b", edit(4, 1, ""), edit(4, 0, "\n"), edit(5, 0, "next")),
    "a + "
  );
});

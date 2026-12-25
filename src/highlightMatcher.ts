// src/highlightMatcher.ts
// Content-based matching: finds where a stored highlight lives in a text.
// Deliberately free of any VS Code dependency so it can be unit tested.

import * as crypto from "crypto";

/** The part of a highlight that is needed to find it again. */
export interface Anchor {
  codeSnippet: string;
  contextBefore?: string;
  contextAfter?: string;
  /** True when identical code existed elsewhere in the file when this was saved. */
  duplicated?: boolean;
}

/** Character offsets into the searched text; `end` is exclusive. */
export interface TextRange {
  start: number;
  end: number;
}

/** How much surrounding text is stored on each side of a highlight. */
export const CONTEXT_LENGTH = 120;

/** A copy of duplicated code only counts as ours if a neighbour is at least this similar. */
const MIN_CONTEXT_SCORE = 0.5;
const MIN_NORMALIZED_LENGTH = 4;
const MIN_FUZZY_LENGTH = 10;
const MAX_FUZZY_LENGTH = 20000;
/** Above this many copies, contexts are compared by common prefix/suffix only. */
const MAX_SCORED_COPIES = 200;

export function hashText(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Find the region of `text` where `anchor` lives, or null.
 *  1. Exact text
 *  2. Same text, different whitespace (reindented, CRLF/LF, rewrapped)
 *  3. Fuzzy: the most similar group of lines
 * When several places match, the surrounding text decides.
 */
export function findMatch(
  text: string,
  anchor: Anchor,
  fuzzyThreshold: number = 0.75
): TextRange | null {
  const snippet = anchor.codeSnippet;
  if (!snippet.trim()) { return null; }

  const exact = pickByContext(text, anchor, occurrences(text, snippet).map(
    (start) => ({ start, end: start + snippet.length })
  ));
  if (exact) { return exact; }

  const needle = collapse(snippet);
  if (needle.length >= MIN_NORMALIZED_LENGTH) {
    const doc = indexText(text);
    const normalized = pickByContext(text, anchor, occurrences(doc.collapsed, needle).map(
      (at) => ({
        start: doc.offsets[at],
        end: doc.offsets[at + needle.length - 1] + 1,
      })
    ));
    if (normalized) { return normalized; }
  }

  if (needle.length < MIN_FUZZY_LENGTH || snippet.length > MAX_FUZZY_LENGTH) {
    return null;
  }
  return findFuzzy(text, anchor, fuzzyThreshold);
}

/** Build the stored form of the code at `range`. */
export function createAnchor(text: string, range: TextRange): Required<Anchor> {
  const codeSnippet = text.slice(range.start, range.end);
  const needle = collapse(codeSnippet);
  return {
    codeSnippet,
    contextBefore: text.slice(Math.max(0, range.start - CONTEXT_LENGTH), range.start),
    contextAfter: text.slice(range.end, range.end + CONTEXT_LENGTH),
    duplicated: needle.length > 0 &&
      occurrences(indexText(text).collapsed, needle, 2).length > 1,
  };
}

// ─── Context ─────────────────────────────────────────────────────────────────

function pickByContext(
  text: string,
  anchor: Anchor,
  candidates: TextRange[]
): TextRange | null {
  if (candidates.length === 0) { return null; }

  const cheap = candidates.length > MAX_SCORED_COPIES;
  let pool = candidates;
  if (cheap) {
    pool = [candidates.reduce((best, c) =>
      commonContextLength(text, anchor, c) > commonContextLength(text, anchor, best) ? c : best
    )];
  }

  let best: TextRange | null = null;
  let bestScore = -1;
  for (const candidate of pool) {
    const context = scoreContext(text, anchor, candidate);
    if (!context.acceptable) { continue; }
    if (context.average > bestScore) {
      best = candidate;
      bestScore = context.average;
    }
  }
  return best;
}

function scoreContext(
  text: string,
  anchor: Anchor,
  range: TextRange
): { average: number; acceptable: boolean } {
  const before = anchor.contextBefore ?? "";
  const after = anchor.contextAfter ?? "";
  const scores: number[] = [];
  if (collapse(before).length >= 3) {
    scores.push(similarity(text.slice(Math.max(0, range.start - before.length), range.start), before));
  }
  if (collapse(after).length >= 3) {
    scores.push(similarity(text.slice(range.end, range.end + after.length), after));
  }
  if (scores.length === 0) { return { average: 0, acceptable: true }; }
  return {
    average: scores.reduce((sum, s) => sum + s, 0) / scores.length,
    // Code that was unique may have been moved, so any context is fine. Code that
    // had copies must still have a familiar neighbour, or we'd adopt a copy.
    acceptable: !anchor.duplicated || Math.max(...scores) >= MIN_CONTEXT_SCORE,
  };
}

function commonContextLength(text: string, anchor: Anchor, range: TextRange): number {
  const before = anchor.contextBefore ?? "";
  const after = anchor.contextAfter ?? "";
  let b = 0;
  while (b < before.length && b < range.start &&
    before[before.length - 1 - b] === text[range.start - 1 - b]) { b++; }
  let a = 0;
  while (a < after.length && after[a] === text[range.end + a]) { a++; }
  return a + b;
}

// ─── Fuzzy search ────────────────────────────────────────────────────────────

function findFuzzy(text: string, anchor: Anchor, threshold: number): TextRange | null {
  const doc = indexText(text);
  const lines = doc.lines;
  const snippetLines = indexLines(anchor.codeSnippet);

  // Number each distinct trigram of the snippet and count how often it occurs.
  const ids = new Map<number, number>();
  const wanted: number[] = [];
  let total = 0;
  for (const line of snippetLines) {
    for (const gram of line.grams) {
      let id = ids.get(gram);
      if (id === undefined) {
        id = wanted.length;
        ids.set(gram, id);
        wanted.push(0);
      }
      wanted[id]++;
      total++;
    }
  }

  const hits: number[][] = [];
  const hitSums = new Float64Array(lines.length + 1);
  const gramSums = new Float64Array(lines.length + 1);
  lines.forEach((line, i) => {
    const lineHits: number[] = [];
    for (const gram of line.grams) {
      const id = ids.get(gram);
      if (id !== undefined) { lineHits.push(id); }
    }
    hits.push(lineHits);
    hitSums[i + 1] = hitSums[i] + lineHits.length;
    gramSums[i + 1] = gramSums[i] + line.grams.length;
  });

  const dice = (shared: number, size: number) => (2 * shared) / (size + total);
  // Dice punishes inserted lines heavily in short snippets, so also accept a
  // window that still contains nearly all of the original code.
  const accepts = (shared: number, size: number) =>
    dice(shared, size) >= threshold ||
    (total >= 20 && (0.9 * shared) / total >= threshold);

  const seen = new Int32Array(wanted.length);
  const sharedGrams = (from: number, to: number): number => {
    seen.fill(0);
    let shared = 0;
    for (let i = from; i < to; i++) {
      for (const id of hits[i]) {
        if (seen[id] < wanted[id]) { seen[id]++; shared++; }
      }
    }
    return shared;
  };

  const sameLine = (line: number, snippetLine: number): boolean => {
    const a = lines[line].grams;
    const b = snippetLines[snippetLine].grams;
    return a.length === b.length && a.every((gram, i) => gram === b[i]);
  };

  let best: { from: number; to: number; rank: number } | null = null;
  const consider = (from: number, to: number): void => {
    if (from < 0 || to > lines.length || to <= from) { return; }
    const size = gramSums[to] - gramSums[from];
    const shared = sharedGrams(from, to);
    if (!accepts(shared, size)) { return; }
    const score = dice(shared, size);
    if (best && score + 0.25 <= best.rank) { return; }
    const context = scoreContext(text, anchor, { start: lines[from].start, end: lines[to - 1].end });
    if (!context.acceptable) { return; }
    // Unchanged first and last lines show that these are the right edges.
    const edges = Number(sameLine(from, 0)) + Number(sameLine(to - 1, snippetLines.length - 1));
    const rank = score + 0.15 * context.average + 0.05 * edges;
    if (!best || rank > best.rank) { best = { from, to, rank }; }
  };

  const minLines = Math.max(1, Math.floor(snippetLines.length * 0.6));
  const maxLines = Math.ceil(snippetLines.length * 1.6) + 2;
  for (let from = 0; from < lines.length; from++) {
    if (hits[from].length === 0) { continue; }
    // Cheap upper bound from prefix sums picks the one window size worth scoring.
    let bestTo = -1;
    let bestBound = 0;
    for (let count = minLines; count <= maxLines && from + count <= lines.length; count++) {
      const size = gramSums[from + count] - gramSums[from];
      if (size > total * 2.5) { break; }
      const shared = Math.min(hitSums[from + count] - hitSums[from], total);
      if (!accepts(shared, size)) { continue; }
      const bound = dice(shared, size);
      if (bound > bestBound) { bestBound = bound; bestTo = from + count; }
    }
    if (bestTo !== -1) { consider(from, bestTo); }
  }
  if (!best) { return null; }

  // The bound may be off by a line or two; polish the edges.
  const { from, to } = best as { from: number; to: number };
  for (let df = -2; df <= 2; df++) {
    for (let dt = -3; dt <= 3; dt++) { consider(from + df, to + dt); }
  }

  const chosen = includeRewrittenEdges(
    text, anchor, lines, snippetLines, best as { from: number; to: number }
  );
  return narrowToSelection(text, anchor, {
    start: lines[chosen.from].start,
    end: lines[chosen.to - 1].end,
  });
}

/**
 * A completely rewritten first or last line scores better when left out. If the
 * window starts at the snippet's second line, the line above is the rewritten
 * first one, unless it is a line that already preceded the snippet. Same below.
 */
function includeRewrittenEdges(
  text: string,
  anchor: Anchor,
  lines: IndexedLine[],
  snippetLines: IndexedLine[],
  window: { from: number; to: number }
): { from: number; to: number } {
  let { from, to } = window;
  const lineText = (i: number) => collapse(text.slice(lines[i].start, lines[i].end));
  const snippetText = (i: number) =>
    collapse(anchor.codeSnippet.slice(snippetLines[i].start, snippetLines[i].end));
  const neighbour = (context: string | undefined, at: 0 | -1) =>
    collapse((context ?? "").trim().split("\n").at(at) ?? "");

  const count = snippetLines.length;
  if (count >= 3 && to - from < count) {
    if (from > 0 && lineText(from) === snippetText(1) &&
      lineText(from - 1) !== neighbour(anchor.contextBefore, -1)) { from--; }
    if (to < lines.length && to - from < count && lineText(to - 1) === snippetText(count - 2) &&
      lineText(to) !== neighbour(anchor.contextAfter, 0)) { to++; }
  }
  return { from, to };
}

/** Fuzzy search works on whole lines; restore edges that were mid-line. */
function narrowToSelection(text: string, anchor: Anchor, range: TextRange): TextRange {
  const snippet = anchor.codeSnippet.trim();
  let { start, end } = range;

  if (/\S[^\n]*$/.test(anchor.contextBefore ?? "")) {
    const at = text.slice(start, end).split("\n")[0].indexOf(snippet.slice(0, 8));
    if (at > 0) { start += at; }
  }
  if (/^[^\r\n]*\S/.test(anchor.contextAfter ?? "")) {
    const tail = snippet.slice(-8);
    const lastLineStart = Math.max(start, text.lastIndexOf("\n", end - 1) + 1);
    const at = text.slice(lastLineStart, end).lastIndexOf(tail);
    if (at !== -1) { end = lastLineStart + at + tail.length; }
  }
  return end > start ? { start, end } : range;
}

// ─── Text helpers ────────────────────────────────────────────────────────────

interface IndexedLine { start: number; end: number; grams: Int32Array; }

interface IndexedText {
  text: string;
  /** Text with every whitespace run collapsed to one space. */
  collapsed: string;
  /** offsets[i] is the position in `text` of collapsed[i]. */
  offsets: Int32Array;
  /** Non-blank lines, without surrounding whitespace. */
  readonly lines: IndexedLine[];
}

let lastIndexed: IndexedText | undefined;

/** Index a text, reusing the previous result: highlights are looked up file by file. */
function indexText(text: string): IndexedText {
  if (lastIndexed?.text === text) { return lastIndexed; }
  const offsets = new Int32Array(text.length);
  let collapsed = "";
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    const space = /\s/.test(text[i]);
    if (space && inSpace) { continue; }
    offsets[collapsed.length] = i;
    collapsed += space ? " " : text[i];
    inSpace = space;
  }
  let lines: IndexedLine[] | undefined;
  lastIndexed = {
    text,
    collapsed,
    offsets,
    get lines() { return (lines ??= indexLines(text)); },
  };
  return lastIndexed;
}

function indexLines(text: string): IndexedLine[] {
  const result: IndexedLine[] = [];
  let lineStart = 0;
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed) {
      const start = lineStart + raw.indexOf(trimmed);
      // Line breaks take part, so that short lines such as "}" count too.
      result.push({
        start,
        end: start + trimmed.length,
        grams: trigrams(`\n${collapse(trimmed).toLowerCase()}\n`),
      });
    }
    lineStart += raw.length + 1;
  }
  return result;
}

function trigrams(s: string): Int32Array {
  const grams = new Int32Array(Math.max(0, s.length - 2));
  for (let i = 0; i < grams.length; i++) {
    grams[i] = Math.imul(s.charCodeAt(i), 0x2c1b3c6d) ^
      Math.imul(s.charCodeAt(i + 1), 0x297a2d39) ^
      Math.imul(s.charCodeAt(i + 2), 0x1b56c4e9);
  }
  return grams;
}

/** Dice similarity over distinct trigrams, ignoring case and whitespace differences. */
export function similarity(a: string, b: string): number {
  const x = collapse(a).toLowerCase();
  const y = collapse(b).toLowerCase();
  if (x === y) { return 1; }
  const gramsX = new Set(trigrams(x));
  const gramsY = new Set(trigrams(y));
  if (gramsX.size === 0 || gramsY.size === 0) { return 0; }
  let shared = 0;
  for (const gram of gramsX) {
    if (gramsY.has(gram)) { shared++; }
  }
  return (2 * shared) / (gramsX.size + gramsY.size);
}

function collapse(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function occurrences(text: string, needle: string, limit = Infinity): number[] {
  const found: number[] = [];
  let at = text.indexOf(needle);
  while (at !== -1 && found.length < limit) {
    found.push(at);
    at = text.indexOf(needle, at + 1);
  }
  return found;
}

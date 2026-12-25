// src/rangeTracking.ts
// Moves a text range along with edits. No VS Code dependency.

import { TextRange } from "./highlightMatcher";

export interface TextChange {
  rangeOffset: number;
  rangeLength: number;
  text: string;
}

/** Text that was removed at an edge of the range. */
interface Removal {
  length: number;
  /** How much of it belonged to the range. */
  inside: number;
}

/**
 * Text inserted exactly at an edge normally stays outside. After a removal at that
 * edge it is most likely an undo or a retyped word, so the edge is then "open".
 */
export interface TrackedRange extends TextRange {
  openStart?: Removal[];
  openEnd?: Removal[];
}

/**
 * Apply one batch of edits (offsets refer to the text before the batch).
 * Returns null when nothing of the range is left, in which case the caller has to
 * search for the code again.
 */
export function shiftRange(
  range: TrackedRange,
  changes: readonly TextChange[]
): TrackedRange | null {
  let { start, end, openStart, openEnd } = range;

  // Bottom-up, so that earlier offsets stay valid.
  for (const change of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
    const from = change.rangeOffset;
    const to = from + change.rangeLength;
    const added = change.text.length;
    const delta = added - change.rangeLength;

    if (from >= end) {
      if (from === end && openEnd) {
        const result = reopen(openEnd, change);
        end += result.absorbed;
        openEnd = result.removals;
      }
    } else if (to <= start) {
      let absorbed = 0;
      if (to === start && openStart) {
        const result = reopen(openStart, change);
        absorbed = result.absorbed;
        openStart = result.removals;
      }
      start += delta - absorbed;
      end += delta;
    } else if (from <= start && to >= end) {
      return null;
    } else if (from < start) {
      openStart = [...(openStart ?? []), { length: change.rangeLength, inside: to - start }];
      start = from + added;
      end += delta;
    } else if (to > end) {
      openEnd = [...(openEnd ?? []), { length: change.rangeLength, inside: end - from }];
      end = from;
    } else {
      const removal = { length: change.rangeLength, inside: change.rangeLength };
      if (change.rangeLength > 0 && from === start) { openStart = [...(openStart ?? []), removal]; }
      if (change.rangeLength > 0 && to === end) { openEnd = [...(openEnd ?? []), removal]; }
      end += delta;
    }
  }
  return end > start ? { start, end, openStart, openEnd } : null;
}

/** Decide how much of the text inserted at an open edge belongs to the range. */
function reopen(
  removals: Removal[],
  change: TextChange
): { absorbed: number; removals: Removal[] | undefined } {
  // Undo brings back exactly what the last removal(s) took away.
  let length = 0;
  let inside = 0;
  for (let i = removals.length - 1; i >= 0 && change.text.trim(); i--) {
    length += removals[i].length;
    inside += removals[i].inside;
    if (length === change.text.length) {
      // A single line may also be the start of retyping, so the edge stays open.
      const close = i === 0 && /[\r\n]/.test(change.text);
      return { absorbed: inside, removals: close ? undefined : removals.slice(0, i) };
    }
  }
  // Otherwise it's new text: part of the range while it stays on the same line.
  if (/[\r\n]/.test(change.text)) { return { absorbed: 0, removals: undefined }; }
  return { absorbed: change.rangeLength === 0 ? change.text.length : 0, removals };
}

import { diffLines } from 'diff';

export const DIFF_CONTEXT_LINES = 3;

export type DiffRow = {
  type: 'added' | 'removed' | 'unchanged';
  oldLine: number | null;
  newLine: number | null;
  text: string;
};

export type DiffDisplaySegment =
  | {
      kind: 'row';
      rowIndex: number;
      row: DiffRow;
    }
  | {
      kind: 'collapsed';
      hunkId: string;
      startIndex: number;
      rows: DiffRow[];
    };

export function buildDiffRows(
  oldContent: string,
  newContent: string
): DiffRow[] {
  const parts = diffLines(oldContent, newContent);
  const out: DiffRow[] = [];
  let oldLineNum = 1;
  let newLineNum = 1;

  for (const part of parts) {
    const lines = part.value.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    for (const line of lines) {
      if (part.added) {
        out.push({
          type: 'added',
          oldLine: null,
          newLine: newLineNum++,
          text: line,
        });
      } else if (part.removed) {
        out.push({
          type: 'removed',
          oldLine: oldLineNum++,
          newLine: null,
          text: line,
        });
      } else {
        out.push({
          type: 'unchanged',
          oldLine: oldLineNum++,
          newLine: newLineNum++,
          text: line,
        });
      }
    }
  }
  return out;
}

export function buildCollapsedDiffSegments(
  rows: DiffRow[],
  contextLines: number = DIFF_CONTEXT_LINES
): DiffDisplaySegment[] {
  const segments: DiffDisplaySegment[] = [];
  let i = 0;

  while (i < rows.length) {
    if (rows[i]!.type !== 'unchanged') {
      segments.push({ kind: 'row', rowIndex: i, row: rows[i]! });
      i += 1;
      continue;
    }

    const runStart = i;
    while (i < rows.length && rows[i]!.type === 'unchanged') {
      i += 1;
    }
    const runEnd = i;
    const runLength = runEnd - runStart;
    const isLeading = runStart === 0;
    const isTrailing = runEnd === rows.length;

    if (isLeading && isTrailing) {
      for (let idx = runStart; idx < runEnd; idx++) {
        segments.push({ kind: 'row', rowIndex: idx, row: rows[idx]! });
      }
      continue;
    }

    const keepLeading = isLeading ? 0 : contextLines;
    const keepTrailing = isTrailing ? 0 : contextLines;

    if (runLength <= keepLeading + keepTrailing) {
      for (let idx = runStart; idx < runEnd; idx++) {
        segments.push({ kind: 'row', rowIndex: idx, row: rows[idx]! });
      }
      continue;
    }

    for (let idx = runStart; idx < runStart + keepLeading; idx++) {
      segments.push({ kind: 'row', rowIndex: idx, row: rows[idx]! });
    }

    const collapseStart = runStart + keepLeading;
    const collapseEnd = runEnd - keepTrailing;
    segments.push({
      kind: 'collapsed',
      hunkId: `${collapseStart}-${collapseEnd}`,
      startIndex: collapseStart,
      rows: rows.slice(collapseStart, collapseEnd),
    });

    for (let idx = collapseEnd; idx < runEnd; idx++) {
      segments.push({ kind: 'row', rowIndex: idx, row: rows[idx]! });
    }
  }

  return segments;
}

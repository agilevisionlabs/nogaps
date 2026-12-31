export interface OutlineHeading {
  level: number;
  text: string;
  headingPath: string[];
  startLine: number;
  endLine: number;
}

export interface LineStructureInfo {
  headingPath: string[];
  tableRow?: Record<string, string>;
  codeLanguage?: string;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const TABLE_SEPARATOR_CELL_RE = /^:?-{3,}:?$/;

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;

  let body = trimmed;
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorRow(line: string, expectedCols: number): boolean {
  const cells = splitTableRow(line);
  if (!cells || cells.length !== expectedCols || cells.length === 0) {
    return false;
  }
  return cells.every((cell) => TABLE_SEPARATOR_CELL_RE.test(cell));
}

function dedupeHeaders(rawHeaders: string[]): string[] {
  const counts = new Map<string, number>();
  return rawHeaders.map((raw, idx) => {
    const base = raw || `col_${idx + 1}`;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}_${seen + 1}`;
  });
}

export function extractOutline(content: string): OutlineHeading[] {
  const lines = content.split('\n');
  const rawHeadings: Array<{
    level: number;
    text: string;
    headingPath: string[];
    startLine: number;
  }> = [];

  const stack: Array<{ level: number; text: string }> = [];
  let activeFenceChar: string | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const rest = fenceMatch[2]!.trim();
      if (!activeFenceChar) {
        activeFenceChar = marker[0]!;
        activeFenceLen = marker.length;
        continue;
      }
      if (
        marker[0] === activeFenceChar &&
        marker.length >= activeFenceLen &&
        rest === ''
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
        continue;
      }
    }

    if (activeFenceChar) continue;

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim();
      while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
        stack.pop();
      }
      stack.push({ level, text });
      rawHeadings.push({
        level,
        text,
        headingPath: stack.map((item) => item.text),
        startLine: i + 1,
      });
    }
  }

  return rawHeadings.map((heading, idx) => {
    let endLine = lines.length;
    for (let j = idx + 1; j < rawHeadings.length; j++) {
      if (rawHeadings[j]!.level <= heading.level) {
        endLine = rawHeadings[j]!.startLine - 1;
        break;
      }
    }
    return {
      ...heading,
      endLine: Math.max(heading.startLine, endLine),
    };
  });
}

export function buildLineStructure(lines: string[]): LineStructureInfo[] {
  const result: LineStructureInfo[] = new Array(lines.length);
  const headingStack: Array<{ level: number; text: string }> = [];

  let activeFenceChar: string | null = null;
  let activeFenceLen = 0;
  let activeCodeLang: string | undefined;

  let activeTableHeaders: string[] | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // Track fenced code blocks so `#` and `|` inside code are not misparsed
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const rest = fenceMatch[2]!.trim();
      if (!activeFenceChar) {
        activeFenceChar = marker[0]!;
        activeFenceLen = marker.length;
        activeCodeLang = rest.split(/\s+/)[0] || undefined;
        activeTableHeaders = null;
        result[i] = {
          headingPath: headingStack.map((h) => h.text),
          ...(activeCodeLang ? { codeLanguage: activeCodeLang } : {}),
        };
        continue;
      }
      if (
        marker[0] === activeFenceChar &&
        marker.length >= activeFenceLen &&
        rest === ''
      ) {
        const closingLang = activeCodeLang;
        activeFenceChar = null;
        activeFenceLen = 0;
        activeCodeLang = undefined;
        result[i] = {
          headingPath: headingStack.map((h) => h.text),
          ...(closingLang ? { codeLanguage: closingLang } : {}),
        };
        continue;
      }
    }

    if (activeFenceChar) {
      result[i] = {
        headingPath: headingStack.map((h) => h.text),
        ...(activeCodeLang ? { codeLanguage: activeCodeLang } : {}),
      };
      continue;
    }

    // Track headings
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      activeTableHeaders = null;
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim();
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1]!.level >= level
      ) {
        headingStack.pop();
      }
      headingStack.push({ level, text });
      result[i] = { headingPath: headingStack.map((h) => h.text) };
      continue;
    }

    const headingPath = headingStack.map((h) => h.text);

    // Track GFM tables: header row followed immediately by separator row
    if (!activeTableHeaders) {
      const headerCells = splitTableRow(line);
      if (
        headerCells &&
        i + 1 < lines.length &&
        isTableSeparatorRow(lines[i + 1]!, headerCells.length)
      ) {
        activeTableHeaders = dedupeHeaders(headerCells);
        result[i] = { headingPath };
        result[i + 1] = { headingPath };
        i += 1;
        continue;
      }
      result[i] = { headingPath };
      continue;
    }

    // Inside an active GFM table: parse data rows until a non-table line
    const rowCells = splitTableRow(line);
    if (!rowCells || line.trim() === '') {
      activeTableHeaders = null;
      result[i] = { headingPath };
      continue;
    }

    const tableRow: Record<string, string> = {};
    for (let col = 0; col < activeTableHeaders.length; col++) {
      tableRow[activeTableHeaders[col]!] = rowCells[col] ?? '';
    }
    result[i] = { headingPath, tableRow };
  }

  return result;
}

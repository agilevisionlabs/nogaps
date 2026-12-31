export interface PagePatchEdit {
  oldText: string;
  newText: string;
  replaceAll?: boolean;
}

export interface PagePatchSuccess {
  ok: true;
  content: string;
  replacements: number;
}

export interface PagePatchFailure {
  ok: false;
  error: string;
}

export type PagePatchResult = PagePatchSuccess | PagePatchFailure;

const MAX_CONTENT_BYTES = 2_000_000;

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count++;
    pos = idx + needle.length;
  }
}

export function applyPagePatches(
  initialContent: string,
  edits: readonly PagePatchEdit[]
): PagePatchResult {
  let content = initialContent;
  let totalReplacements = 0;

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i]!;
    const label = `Edit #${i + 1}`;

    if (!edit.oldText) {
      return { ok: false, error: `${label}: oldText must be non-empty` };
    }

    const count = countOccurrences(content, edit.oldText);
    if (count === 0) {
      return {
        ok: false,
        error: `${label}: oldText not found in page content. Re-read the target section with page_grep or page_section to get the exact text.`,
      };
    }

    if (count > 1 && !edit.replaceAll) {
      return {
        ok: false,
        error: `${label}: oldText matched ${count} occurrences. Include more surrounding context to make it unique, or set replaceAll: true.`,
      };
    }

    if (edit.replaceAll) {
      content = content.split(edit.oldText).join(edit.newText);
      totalReplacements += count;
    } else {
      const idx = content.indexOf(edit.oldText);
      content =
        content.slice(0, idx) +
        edit.newText +
        content.slice(idx + edit.oldText.length);
      totalReplacements += 1;
    }

    if (content.length > MAX_CONTENT_BYTES) {
      return {
        ok: false,
        error: `${label}: resulting page content exceeds maximum size (${MAX_CONTENT_BYTES} characters)`,
      };
    }
  }

  return {
    ok: true,
    content,
    replacements: totalReplacements,
  };
}

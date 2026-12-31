/** Deterministic palette for space dots (when no icon/emoji is set). */
const SPACE_COLORS = [
  '#7f77dd',
  '#e06c75',
  '#e5c07b',
  '#61afef',
  '#56b6c2',
  '#c678dd',
  '#98c379',
  '#d19a66',
];

export function spaceColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return SPACE_COLORS[Math.abs(hash) % SPACE_COLORS.length];
}

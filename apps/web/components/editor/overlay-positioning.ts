export interface OverlayRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface OverlaySize {
  width: number;
  height: number;
}

export interface OverlayViewport {
  width: number;
  height: number;
}

export type OverlayPlacement = 'top' | 'bottom';
export type OverlayAlign = 'start' | 'center' | 'end';

export interface AnchoredOverlayOptions {
  preferredPlacement?: OverlayPlacement;
  align?: OverlayAlign;
  offset?: number;
  margin?: number;
  viewport?: OverlayViewport;
  bounds?: OverlayRect;
}

export interface AnchoredOverlayPosition {
  left: number;
  top: number;
  placement: OverlayPlacement;
}

export const DEFAULT_OVERLAY_MARGIN = 12;
export const DEFAULT_OVERLAY_OFFSET = 8;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function getDefaultViewport(): OverlayViewport {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

/**
 * Computes fixed viewport coordinates for an overlay anchored to a target rect.
 * Clamps horizontally inside the viewport (or custom bounds) with `margin`,
 * and flips vertically between `'top'` and `'bottom'` when the preferred side
 * does not have enough room.
 */
export function computeAnchoredOverlayPosition(
  anchorRect: OverlayRect,
  overlaySize: OverlaySize,
  options: AnchoredOverlayOptions = {}
): AnchoredOverlayPosition {
  const {
    preferredPlacement = 'bottom',
    align = 'start',
    offset = DEFAULT_OVERLAY_OFFSET,
    margin = DEFAULT_OVERLAY_MARGIN,
    viewport = getDefaultViewport(),
    bounds,
  } = options;

  const container: OverlayRect = bounds ?? {
    top: 0,
    left: 0,
    right: viewport.width,
    bottom: viewport.height,
  };

  const minLeft = container.left + margin;
  const maxLeft = Math.max(
    minLeft,
    container.right - overlaySize.width - margin
  );

  let rawLeft: number;
  if (align === 'center') {
    rawLeft =
      anchorRect.left +
      (anchorRect.right - anchorRect.left) / 2 -
      overlaySize.width / 2;
  } else if (align === 'end') {
    rawLeft = anchorRect.right - overlaySize.width;
  } else {
    rawLeft = anchorRect.left;
  }

  const left = clamp(rawLeft, minLeft, maxLeft);

  const minTop = container.top + margin;
  const maxTop = Math.max(
    minTop,
    container.bottom - overlaySize.height - margin
  );

  const topAbove = anchorRect.top - offset - overlaySize.height;
  const topBelow = anchorRect.bottom + offset;

  const fitsAbove = topAbove >= minTop;
  const fitsBelow = topBelow + overlaySize.height <= container.bottom - margin;

  const spaceAbove = anchorRect.top - container.top;
  const spaceBelow = container.bottom - anchorRect.bottom;

  let placement: OverlayPlacement;
  let rawTop: number;

  if (preferredPlacement === 'top') {
    if (fitsAbove) {
      placement = 'top';
      rawTop = topAbove;
    } else if (fitsBelow || spaceBelow >= spaceAbove) {
      placement = 'bottom';
      rawTop = topBelow;
    } else {
      placement = 'top';
      rawTop = topAbove;
    }
  } else {
    if (fitsBelow) {
      placement = 'bottom';
      rawTop = topBelow;
    } else if (fitsAbove || spaceAbove > spaceBelow) {
      placement = 'top';
      rawTop = topAbove;
    } else {
      placement = 'bottom';
      rawTop = topBelow;
    }
  }

  const top = clamp(rawTop, minTop, maxTop);

  return { left, top, placement };
}

/**
 * Clamps a fixed viewport point `{ left, top }` so an overlay of `overlaySize`
 * stays inside the viewport with `margin`.
 */
export function clampPointOverlayPosition(
  point: { left: number; top: number },
  overlaySize: OverlaySize,
  options: { margin?: number; viewport?: OverlayViewport } = {}
): { left: number; top: number } {
  const { margin = DEFAULT_OVERLAY_MARGIN, viewport = getDefaultViewport() } =
    options;

  const maxLeft = Math.max(margin, viewport.width - overlaySize.width - margin);
  const maxTop = Math.max(
    margin,
    viewport.height - overlaySize.height - margin
  );

  return {
    left: clamp(point.left, margin, maxLeft),
    top: clamp(point.top, margin, maxTop),
  };
}

export function clampSlashIndex(
  selectedIndex: number,
  commandCount: number
): number {
  if (commandCount <= 0 || selectedIndex < 0 || selectedIndex >= commandCount) {
    return 0;
  }
  return selectedIndex;
}

export function stepSlashIndex(
  currentIndex: number,
  commandCount: number,
  direction: 'next' | 'prev'
): number {
  if (commandCount <= 0) return 0;
  const clamped = clampSlashIndex(currentIndex, commandCount);
  return direction === 'next'
    ? (clamped + 1) % commandCount
    : (clamped - 1 + commandCount) % commandCount;
}

'use client';

import { useEffect, useRef, type RefObject } from 'react';

export interface UseOverlayDismissOptions {
  /** Whether the overlay is currently open and listening for dismissal. */
  enabled: boolean;
  /** Elements considered "inside" the overlay (pointerdowns inside are ignored). */
  containerRefs: ReadonlyArray<RefObject<HTMLElement | null>>;
  /** Called when the user clicks/taps outside or presses Escape. */
  onDismiss: () => void;
}

/**
 * Shared dismissal hook for editor overlays.
 * Dismisses active popovers on outside `pointerdown` and `Escape` key events.
 */
export function useOverlayDismiss({
  enabled,
  containerRefs,
  onDismiss,
}: UseOverlayDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  const containerRefsRef = useRef(containerRefs);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    containerRefsRef.current = containerRefs;
  }, [containerRefs]);

  useEffect(() => {
    if (!enabled) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const isInside = containerRefsRef.current.some((ref) =>
        Boolean(ref.current && ref.current.contains(target))
      );
      if (isInside) return;
      onDismissRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onDismissRef.current();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}

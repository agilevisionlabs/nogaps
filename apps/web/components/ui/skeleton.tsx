import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Surface token tone:
   * - `default`: `--bg-tertiary` (distinct on both `--bg-primary` and `--bg-secondary`)
   * - `subtle`: `--bg-secondary` (softer tint on `--bg-primary` surfaces)
   */
  tone?: 'default' | 'subtle';
}

export function Skeleton({
  className,
  tone = 'default',
  ...props
}: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-md motion-safe:animate-pulse',
        tone === 'subtle'
          ? 'bg-[var(--bg-secondary)]'
          : 'bg-[var(--bg-tertiary)]',
        className
      )}
      {...props}
    />
  );
}

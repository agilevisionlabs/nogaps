'use client';

import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ComponentRef,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/cn';

export interface MenuItemProps extends ComponentPropsWithoutRef<
  typeof DropdownMenu.Item
> {
  variant?: 'default' | 'danger';
}

export const MenuItem = forwardRef<
  ComponentRef<typeof DropdownMenu.Item>,
  MenuItemProps
>(function MenuItem({ className, variant = 'default', ...props }, ref) {
  return (
    <DropdownMenu.Item
      ref={ref}
      className={cn(
        'focus-ring-menu-item cursor-pointer select-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
        variant === 'danger'
          ? 'text-[var(--danger-text)] data-[highlighted]:bg-[var(--danger-bg-subtle)]'
          : 'text-[var(--text-secondary)] data-[highlighted]:bg-[var(--bg-secondary)]',
        className
      )}
      {...props}
    />
  );
});

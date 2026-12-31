'use client';

import { useEffect } from 'react';

export function RememberWorkspace({ slug }: { slug: string }) {
  useEffect(() => {
    localStorage.setItem('nogaps:last-workspace', slug);
  }, [slug]);
  return null;
}

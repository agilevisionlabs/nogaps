'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import { trpc } from '@/lib/trpc';

export function EmptyWorkspace({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId: string;
  workspaceSlug: string;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const utils = trpc.useUtils();

  const createSpace = trpc.space.create.useMutation({
    onSuccess: (space) => {
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      router.push(`/${workspaceSlug}/${space.slug}`);
    },
  });

  function slugify(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    createSpace.mutate({
      workspaceId,
      name: name.trim(),
      slug: slugify(name.trim()),
    });
  }

  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-full max-w-sm text-center">
        <h2
          className="text-lg font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Create your first space
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Spaces organize your pages by topic or team.
        </p>

        <form onSubmit={handleSubmit} className="mt-6">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Engineering, Product, Design"
            autoFocus
            className="block w-full rounded-md px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1"
            style={{
              border: '1px solid var(--border-mid)',
              color: 'var(--text-primary)',
              backgroundColor: 'var(--bg-primary)',
            }}
          />
          <button
            type="submit"
            disabled={createSpace.isPending || !name.trim()}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {createSpace.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Create space
          </button>
          {createSpace.error && (
            <p className="mt-2 text-xs text-red-600">
              {createSpace.error.message}
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Loader2, Save } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import { useSettingsWorkspace } from './_components/settings-context';

export default function WorkspaceSettingsPage() {
  const { workspace, workspaceSlug, isAdmin } = useSettingsWorkspace();

  useDocumentTitle(['Settings', workspace.name]);

  return (
    <div>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          General
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Manage your workspace identity and export workspace content.
        </p>
      </header>

      {/* General workspace settings (admins only) */}
      {isAdmin && (
        <WorkspaceNameForm
          workspaceId={workspace.id}
          workspaceSlug={workspaceSlug}
          initialName={workspace.name}
        />
      )}

      {/* Export (members & admins) */}
      <section className="mt-6 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <Download className="h-4 w-4 text-[var(--text-secondary)]" />
          Export
        </h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Download a ZIP archive of all content across all spaces you have
          access to.
        </p>
        <button
          type="button"
          onClick={() =>
            window.open(`/api/export/workspace/${workspace.id}`, '_blank')
          }
          className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
        >
          <Download className="h-3.5 w-3.5" />
          Export workspace
        </button>
      </section>
    </div>
  );
}

function WorkspaceNameForm({
  workspaceId,
  workspaceSlug,
  initialName,
}: {
  workspaceId: string;
  workspaceSlug: string;
  initialName: string;
}) {
  const [prevInitialName, setPrevInitialName] = useState(initialName);
  const [name, setName] = useState(initialName);
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  if (prevInitialName !== initialName) {
    setPrevInitialName(initialName);
    setName(initialName);
  }

  const updateWorkspace = useMutation(
    trpc.workspace.update.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(trpc.workspace.list.pathFilter());
        router.refresh();
      },
    })
  );

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) return;
    updateWorkspace.mutate({ workspaceId, name: name.trim() });
  }

  const isDisabled =
    updateWorkspace.isPending || !name.trim() || name.trim() === initialName;
  const disabledTitle = !name.trim()
    ? 'Workspace name cannot be blank'
    : name.trim() === initialName
      ? 'Make changes to the workspace name before saving'
      : undefined;

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5"
    >
      <h2 className="text-sm font-medium text-[var(--text-primary)]">
        Workspace details
      </h2>
      <div className="mt-3">
        <label
          htmlFor="ws-name"
          className="block text-sm font-medium text-[var(--text-secondary)]"
        >
          Workspace name
        </label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            id="ws-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="block min-w-0 flex-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent-text)]"
          />
          <button
            type="submit"
            disabled={isDisabled}
            title={disabledTitle}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {updateWorkspace.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save
          </button>
        </div>
        <p className="mt-1.5 text-xs text-[var(--text-tertiary)]">
          Renaming updates the display name only. Your workspace URL slug (
          <code className="rounded bg-[var(--bg-secondary)] px-1 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
            /{workspaceSlug}
          </code>
          ) remains unchanged.
        </p>
      </div>
      {updateWorkspace.isSuccess && (
        <p className="mt-2 text-xs text-[var(--success-text)]">
          Saved successfully.
        </p>
      )}
      {updateWorkspace.error && (
        <p className="mt-2 text-xs text-[var(--error-text)]">
          {formatTrpcError(updateWorkspace.error)}
        </p>
      )}
    </form>
  );
}

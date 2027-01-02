'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  Loader2,
  Lock,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/cn';
import { formatTrpcError } from '@/lib/format-error';
import { spaceColor } from '@/lib/space-color';
import { useDocumentTitle } from '@/lib/use-document-title';
import { QueryErrorState } from '@/components/ui/query-error-state';
import {
  AdminOnlyNotice,
  useSettingsWorkspace,
} from '../_components/settings-context';

const PRESET_SPACE_ICONS = [
  '📚',
  '🚀',
  '⚙️',
  '📝',
  '💡',
  '🔒',
  '📦',
  '🧪',
  '🎨',
  '🛠️',
  '📊',
  '🌍',
];

interface SpaceItem {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  description: string | null;
  visibility: string;
}

interface WorkspaceMemberItem {
  id: string;
  name: string | null;
  email: string;
  role: string;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export default function SpacesSettingsPage() {
  const { workspace, workspaceSlug, isAdmin } = useSettingsWorkspace();

  useDocumentTitle(['Spaces', 'Settings', workspace.name]);

  if (!isAdmin) {
    return (
      <AdminOnlyNotice
        workspaceSlug={workspaceSlug}
        description="Only workspace owners and admins can manage spaces."
      />
    );
  }

  return (
    <Suspense
      fallback={
        <div className="flex py-12 justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--text-tertiary)]" />
        </div>
      }
    >
      <SpacesSettingsContent workspaceId={workspace.id} />
    </Suspense>
  );
}

function SpacesSettingsContent({ workspaceId }: { workspaceId: string }) {
  const searchParams = useSearchParams();
  const initialSpaceId = searchParams.get('space');

  const {
    data: spaces,
    isLoading,
    error: spacesError,
    refetch: refetchSpaces,
    isFetching: spacesFetching,
  } = trpc.space.list.useQuery(
    { workspaceId },
    { meta: { resource: 'spaces' } }
  );
  const {
    data: members,
    error: membersError,
    refetch: refetchMembers,
    isFetching: membersFetching,
  } = trpc.workspace.members.useQuery(
    { workspaceId },
    { meta: { resource: 'members' } }
  );

  const [prevInitialSpaceId, setPrevInitialSpaceId] = useState(initialSpaceId);
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(
    initialSpaceId
  );
  const [accessSpaceId, setAccessSpaceId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  if (prevInitialSpaceId !== initialSpaceId) {
    setPrevInitialSpaceId(initialSpaceId);
    if (initialSpaceId) {
      setEditingSpaceId(initialSpaceId);
    }
  }

  return (
    <div>
      <header className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Spaces
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Organize team knowledge into spaces and manage visibility and member
            access.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          aria-expanded={showCreateForm}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" />
          New Space
        </button>
      </header>

      {showCreateForm && (
        <CreateSpaceCard
          workspaceId={workspaceId}
          onCreated={(createdId) => {
            setShowCreateForm(false);
            setEditingSpaceId(createdId);
          }}
          onCancel={() => setShowCreateForm(false)}
        />
      )}

      {membersError && members === undefined && !spacesError && (
        <QueryErrorState
          variant="inline"
          error={membersError}
          resource="members"
          onRetry={() => refetchMembers()}
          isRetrying={membersFetching}
          className="mt-4"
        />
      )}

      {isLoading ? (
        <div className="mt-8 flex justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : spacesError && spaces === undefined ? (
        <QueryErrorState
          error={spacesError}
          resource="spaces"
          onRetry={() => {
            void refetchSpaces();
            if (membersError) {
              void refetchMembers();
            }
          }}
          isRetrying={spacesFetching}
          className="mt-6 min-h-[260px]"
        />
      ) : !spaces || spaces.length === 0 ? (
        <div className="mt-6 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6 text-center">
          <p className="text-sm text-[var(--text-secondary)]">
            No spaces in this workspace yet.
          </p>
        </div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {spaces.map((space) => {
            const isEditing = editingSpaceId === space.id;
            const isAccessOpen = accessSpaceId === space.id;

            if (isEditing) {
              return (
                <li key={space.id}>
                  <SpaceEditCard
                    workspaceId={workspaceId}
                    space={space}
                    workspaceMembers={members ?? []}
                    accessOpen={isAccessOpen}
                    onToggleAccess={() =>
                      setAccessSpaceId(isAccessOpen ? null : space.id)
                    }
                    onClose={() => {
                      setEditingSpaceId(null);
                      if (isAccessOpen) setAccessSpaceId(null);
                    }}
                    onDeleted={() => {
                      setEditingSpaceId(null);
                      if (isAccessOpen) setAccessSpaceId(null);
                    }}
                  />
                </li>
              );
            }

            const isPrivate = space.visibility === 'private';

            return (
              <li
                key={space.id}
                className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] px-4 py-3.5 sm:px-5 sm:py-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                      <SpaceIconBadge space={space} />
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {space.name}
                      </span>
                      <VisibilityBadge isPrivate={isPrivate} />
                    </div>
                    {space.description && (
                      <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                        {space.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSpaceId(space.id)}
                      className="rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAccessSpaceId(isAccessOpen ? null : space.id)
                      }
                      aria-expanded={isAccessOpen}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                        isAccessOpen
                          ? 'border-[var(--accent)] bg-[var(--accent-light)] text-[var(--accent)]'
                          : 'border-[var(--border-mid)] bg-[var(--bg-primary)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
                      )}
                    >
                      <Users className="h-3.5 w-3.5" />
                      Access
                    </button>
                  </div>
                </div>

                {isAccessOpen && (
                  <SpaceMembersPanel
                    workspaceId={workspaceId}
                    spaceId={space.id}
                    workspaceMembers={members ?? []}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SpaceIconBadge({ space }: { space: Pick<SpaceItem, 'id' | 'icon'> }) {
  if (space.icon) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-sm leading-none"
      >
        {space.icon}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block h-3 w-3 shrink-0 rounded-[3px]"
      style={{ background: spaceColor(space.id) }}
    />
  );
}

function VisibilityBadge({ isPrivate }: { isPrivate: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        isPrivate
          ? 'bg-[var(--amber-bg)] text-[var(--amber-text)]'
          : 'border border-[var(--border-weak)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
      )}
    >
      {isPrivate && <Lock className="h-2.5 w-2.5" />}
      {isPrivate ? 'Private' : 'Open'}
    </span>
  );
}

function CreateSpaceCard({
  workspaceId,
  onCreated,
  onCancel,
}: {
  workspaceId: string;
  onCreated: (spaceId: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'open' | 'private'>('open');
  const utils = trpc.useUtils();

  const createSpace = trpc.space.create.useMutation({
    onSuccess: (created) => {
      utils.space.list.invalidate();
      onCreated(created.id);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    createSpace.mutate({
      workspaceId,
      name: trimmed,
      slug: slugify(trimmed) || `space-${Date.now()}`,
      description: description.trim() || undefined,
      visibility,
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-secondary)] p-4 sm:p-5"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          Create a new space
        </h2>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel creating space"
          className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        <div>
          <label
            htmlFor="new-space-name"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Space name
          </label>
          <input
            id="new-space-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Engineering"
            className="mt-1 block w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label
            htmlFor="new-space-desc"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Description
          </label>
          <input
            id="new-space-desc"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
            placeholder="Architecture docs and RFCs"
            className="mt-1 block w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <span className="block text-xs font-medium text-[var(--text-secondary)]">
            Visibility
          </span>
          <div
            role="group"
            aria-label="New space visibility"
            className="mt-1 inline-flex rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-0.5"
          >
            <button
              type="button"
              aria-pressed={visibility === 'open'}
              onClick={() => setVisibility('open')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                visibility === 'open'
                  ? 'bg-[var(--accent-light)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              Open
            </button>
            <button
              type="button"
              aria-pressed={visibility === 'private'}
              onClick={() => setVisibility('private')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                visibility === 'private'
                  ? 'bg-[var(--accent-light)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              Private
            </button>
          </div>
        </div>
      </div>

      {createSpace.error && (
        <p role="alert" className="mt-3 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(createSpace.error)}
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          type="submit"
          disabled={createSpace.isPending || !name.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {createSpace.isPending && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          Create space
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function SpaceEditCard({
  workspaceId,
  space,
  workspaceMembers,
  accessOpen,
  onToggleAccess,
  onClose,
  onDeleted,
}: {
  workspaceId: string;
  space: SpaceItem;
  workspaceMembers: WorkspaceMemberItem[];
  accessOpen: boolean;
  onToggleAccess: () => void;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(space.name);
  const [icon, setIcon] = useState(space.icon ?? '');
  const [description, setDescription] = useState(space.description ?? '');
  const [visibility, setVisibility] = useState<'open' | 'private'>(
    space.visibility === 'private' ? 'private' : 'open'
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const utils = trpc.useUtils();

  const { data: spaceMembers } = trpc.space.listMembers.useQuery({
    workspaceId,
    spaceId: space.id,
  });

  const updateSpace = trpc.space.update.useMutation({
    onSuccess: () => {
      utils.space.list.invalidate();
      utils.space.getBySlug.invalidate({ workspaceId, slug: space.slug });
      setSavedNotice(true);
    },
  });

  const deleteSpace = trpc.space.delete.useMutation({
    onSuccess: () => {
      utils.space.list.invalidate();
      onDeleted();
    },
  });

  const trimmedName = name.trim();
  const trimmedIcon = icon.trim();
  const trimmedDescription = description.trim();
  const hasChanges =
    trimmedName !== space.name ||
    trimmedIcon !== (space.icon ?? '') ||
    trimmedDescription !== (space.description ?? '') ||
    visibility !== (space.visibility === 'private' ? 'private' : 'open');

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmedName) return;
    setSavedNotice(false);
    updateSpace.mutate({
      workspaceId,
      spaceId: space.id,
      name: trimmedName,
      icon: trimmedIcon || null,
      description: trimmedDescription || null,
      visibility,
    });
  }

  const memberCount = spaceMembers?.length;
  const accessLabel =
    memberCount === undefined
      ? 'Access'
      : memberCount === 1
        ? '1 member'
        : `${memberCount} members`;

  return (
    <div className="rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] p-5 sm:p-6">
      <div className="mb-5 flex items-center justify-between gap-3 border-b border-[var(--border-weak)] pb-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <SpaceIconBadge space={{ id: space.id, icon: trimmedIcon || null }} />
          <span className="truncate text-base font-semibold text-[var(--text-primary)]">
            {space.name}
          </span>
          <VisibilityBadge isPrivate={visibility === 'private'} />
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="text-xs text-[var(--text-tertiary)]">Editing</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close editing ${space.name}`}
            className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {/* Space name + Icon picker */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label
              htmlFor={`space-name-${space.id}`}
              className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
            >
              Space name
            </label>
            <input
              id={`space-name-${space.id}`}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setSavedNotice(false);
              }}
              maxLength={100}
              className="block w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
            />
          </div>

          <div className="shrink-0">
            <span className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              Icon
            </span>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Choose icon for ${space.name}`}
                  className="inline-flex h-[38px] items-center gap-2 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
                >
                  <SpaceIconBadge
                    space={{ id: space.id, icon: trimmedIcon || null }}
                  />
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                </button>
              </DropdownMenu.Trigger>

              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={4}
                  className="z-50 w-56 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] p-2.5 shadow-lg"
                >
                  <div className="grid grid-cols-6 gap-1">
                    {PRESET_SPACE_ICONS.map((emoji) => (
                      <DropdownMenu.Item
                        key={emoji}
                        onSelect={() => {
                          setIcon(emoji);
                          setSavedNotice(false);
                        }}
                        className={cn(
                          'flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-base outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]',
                          trimmedIcon === emoji && 'bg-[var(--accent-light)]'
                        )}
                      >
                        {emoji}
                      </DropdownMenu.Item>
                    ))}
                  </div>

                  <div className="mt-2 border-t border-[var(--border-weak)] pt-2">
                    <label
                      htmlFor={`space-icon-input-${space.id}`}
                      className="sr-only"
                    >
                      Custom space icon
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id={`space-icon-input-${space.id}`}
                        type="text"
                        value={icon}
                        onChange={(e) => {
                          setIcon(e.target.value);
                          setSavedNotice(false);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        maxLength={32}
                        placeholder="Custom emoji..."
                        className="min-w-0 flex-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1 text-xs text-[var(--text-primary)]"
                      />
                      {trimmedIcon && (
                        <button
                          type="button"
                          onClick={() => {
                            setIcon('');
                            setSavedNotice(false);
                          }}
                          className="shrink-0 rounded-md border border-[var(--border-weak)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>

        {/* Description */}
        <div>
          <label
            htmlFor={`space-desc-${space.id}`}
            className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
          >
            Description
          </label>
          <input
            id={`space-desc-${space.id}`}
            type="text"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setSavedNotice(false);
            }}
            maxLength={500}
            placeholder="Architecture docs and RFCs"
            className="block w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
          />
        </div>

        {/* Visibility & Access row */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div>
            <span className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              Visibility
            </span>
            <div
              role="group"
              aria-label="Space visibility"
              className="inline-flex rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={visibility === 'open'}
                onClick={() => {
                  setVisibility('open');
                  setSavedNotice(false);
                }}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                  visibility === 'open'
                    ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                Open
              </button>
              <button
                type="button"
                aria-pressed={visibility === 'private'}
                onClick={() => {
                  setVisibility('private');
                  setSavedNotice(false);
                }}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                  visibility === 'private'
                    ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                Private
              </button>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              Access
            </span>
            <button
              type="button"
              onClick={onToggleAccess}
              aria-expanded={accessOpen}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
                accessOpen
                  ? 'border-[var(--accent)] bg-[var(--accent-light)] text-[var(--accent)]'
                  : 'border-[var(--border-mid)] bg-[var(--bg-primary)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
              )}
            >
              <Users className="h-4 w-4 text-[var(--text-tertiary)]" />
              <span>{accessLabel}</span>
            </button>
          </div>
        </div>

        {accessOpen && (
          <SpaceMembersPanel
            workspaceId={workspaceId}
            spaceId={space.id}
            workspaceMembers={workspaceMembers}
          />
        )}

        {savedNotice && (
          <p className="text-xs text-green-600 dark:text-green-400">
            Space updated.
          </p>
        )}
        {updateSpace.error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {formatTrpcError(updateSpace.error)}
          </p>
        )}
        {deleteSpace.error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {formatTrpcError(deleteSpace.error)}
          </p>
        )}

        {/* Footer actions */}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-weak)] pt-4">
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={updateSpace.isPending || !trimmedName || !hasChanges}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {updateSpace.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Save changes
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
          </div>

          {confirmingDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-red-600 dark:text-red-400">
                Permanently delete this space?
              </span>
              <button
                type="button"
                onClick={() =>
                  deleteSpace.mutate({ workspaceId, spaceId: space.id })
                }
                disabled={deleteSpace.isPending}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleteSpace.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Trash2 className="h-3 w-3" />
                )}
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              Delete space
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function SpaceMembersPanel({
  workspaceId,
  spaceId,
  workspaceMembers,
}: {
  workspaceId: string;
  spaceId: string;
  workspaceMembers: WorkspaceMemberItem[];
}) {
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<'viewer' | 'editor'>(
    'viewer'
  );
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const {
    data: spaceMembers,
    isLoading,
    error: spaceMembersError,
    refetch: refetchSpaceMembers,
    isFetching: spaceMembersFetching,
  } = trpc.space.listMembers.useQuery(
    {
      workspaceId,
      spaceId,
    },
    { meta: { resource: 'members' } }
  );

  const addMember = trpc.space.addMember.useMutation({
    onSuccess: () => {
      utils.space.listMembers.invalidate({ workspaceId, spaceId });
      setSelectedUserId('');
    },
  });

  const removeMember = trpc.space.removeMember.useMutation({
    onSuccess: () => {
      setConfirmRevokeId(null);
      utils.space.listMembers.invalidate({ workspaceId, spaceId });
    },
  });

  const existingIds = new Set(spaceMembers?.map((m) => m.userId) ?? []);
  const eligibleMembers = workspaceMembers.filter(
    (m) => m.role !== 'owner' && m.role !== 'admin' && !existingIds.has(m.id)
  );

  return (
    <div className="mt-3 rounded-md border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-3">
      {!spaceMembersError && eligibleMembers.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            aria-label="Select workspace member or guest"
            className="min-w-0 flex-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">Select workspace member or guest...</option>
            {eligibleMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name ? `${m.name} (${m.email})` : m.email} — {m.role}
              </option>
            ))}
          </select>
          <select
            value={selectedRole}
            onChange={(e) =>
              setSelectedRole(e.target.value as 'viewer' | 'editor')
            }
            aria-label="Space access role"
            className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="viewer">Viewer (read &amp; comment)</option>
            <option value="editor">Editor</option>
          </select>
          <button
            type="button"
            onClick={() => {
              if (!selectedUserId) return;
              addMember.mutate({
                workspaceId,
                spaceId,
                userId: selectedUserId,
                role: selectedRole,
              });
            }}
            disabled={!selectedUserId || addMember.isPending}
            title={
              !selectedUserId
                ? 'Select a member or guest to grant access'
                : undefined
            }
            className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            Grant
          </button>
        </div>
      )}

      {addMember.error && (
        <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(addMember.error)}
        </p>
      )}
      {removeMember.error && (
        <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(removeMember.error)}
        </p>
      )}

      {isLoading ? (
        <div className="mt-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : spaceMembersError && spaceMembers === undefined ? (
        <QueryErrorState
          variant="inline"
          error={spaceMembersError}
          resource="members"
          onRetry={() => refetchSpaceMembers()}
          isRetrying={spaceMembersFetching}
          className="mt-2"
        />
      ) : !spaceMembers || spaceMembers.length === 0 ? (
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          No explicit space members yet. Workspace owners and admins always have
          access.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--border-weak)]">
          {spaceMembers.map((member) => {
            const label = member.name ?? member.email;
            const isConfirming = confirmRevokeId === member.userId;
            return (
              <li
                key={member.userId}
                className="flex flex-col gap-2 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <span className="font-medium text-[var(--text-primary)]">
                    {label}
                  </span>
                  {member.name && (
                    <span className="ml-1.5 break-all text-[var(--text-secondary)]">
                      {member.email}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={member.role}
                    onChange={(e) =>
                      addMember.mutate({
                        workspaceId,
                        spaceId,
                        userId: member.userId,
                        role: e.target.value as 'viewer' | 'editor',
                      })
                    }
                    disabled={addMember.isPending}
                    aria-label={`Change space role for ${label}`}
                    className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1 text-xs text-[var(--text-primary)] disabled:opacity-50"
                  >
                    <option value="viewer">Viewer (read &amp; comment)</option>
                    <option value="editor">Editor</option>
                  </select>
                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          removeMember.mutate({
                            workspaceId,
                            spaceId,
                            userId: member.userId,
                          })
                        }
                        disabled={removeMember.isPending}
                        className="rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Confirm revoke?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(null)}
                        className="rounded px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeId(member.userId)}
                      className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-tertiary)] hover:text-red-600"
                      title="Revoke space access"
                      aria-label={`Revoke space access for ${label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

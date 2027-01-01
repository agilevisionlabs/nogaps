'use client';

import { useId, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/cn';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';
import { useDocumentTitle } from '@/lib/use-document-title';
import { FormField } from '@/components/ui/form-field';
import {
  Loader2,
  ChevronRight,
  UserPlus,
  Trash2,
  Save,
  Download,
  AlertTriangle,
  Key,
  Webhook,
  Github,
  Lock,
  Globe,
  Users,
  Copy,
  Check,
  Mail,
  RefreshCw,
} from 'lucide-react';

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      const ok = document.execCommand('copy');
      return ok;
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

export default function WorkspaceSettingsPage() {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();

  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery({ slug: workspaceSlug });

  useDocumentTitle(['Settings', workspace?.name]);

  if (wsLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (wsError || !workspace) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-10 sm:px-8">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace not found
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {formatTrpcError(
              wsError,
              'You do not have access to this workspace or it does not exist.'
            )}
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] underline"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isAdmin = workspace.role === 'owner' || workspace.role === 'admin';
  const isGuest = workspace.role === 'guest';

  if (isGuest) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
        <nav className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-secondary)]">
          <Link
            href={`/${workspaceSlug}`}
            className="hover:text-[var(--text-primary)]"
          >
            {workspace.name}
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          <span className="text-[var(--text-primary)]">Settings</span>
        </nav>

        <div className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace Settings
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Settings are restricted to members and admins.
          </p>
          <Link
            href={`/${workspaceSlug}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--text-primary)] underline"
          >
            Back to workspace
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
      {/* Breadcrumb */}
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-secondary)]">
        <Link
          href={`/${workspaceSlug}`}
          className="truncate hover:text-[var(--text-primary)]"
        >
          {workspace.name}
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <span className="text-[var(--text-primary)]">Settings</span>
      </nav>

      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        Workspace Settings
      </h1>

      {/* General settings */}
      {isAdmin && (
        <WorkspaceNameForm
          workspaceId={workspace.id}
          workspaceSlug={workspaceSlug}
          initialName={workspace.name}
        />
      )}

      {/* Export (members & admins only) */}
      <section className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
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

      {/* Developer */}
      {isAdmin && (
        <section className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
          <h2 className="text-sm font-medium text-[var(--text-primary)]">
            Developer
          </h2>
          <div className="mt-3 space-y-1">
            <Link
              href={`/${workspaceSlug}/settings/api-keys`}
              className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
              <span className="flex items-center gap-2">
                <Key className="h-4 w-4 text-[var(--text-tertiary)]" />
                API Keys
              </span>
              <ChevronRight className="h-4 w-4 text-[var(--text-tertiary)]" />
            </Link>
            <Link
              href={`/${workspaceSlug}/settings/webhooks`}
              className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
              <span className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-[var(--text-tertiary)]" />
                Webhooks
              </span>
              <ChevronRight className="h-4 w-4 text-[var(--text-tertiary)]" />
            </Link>
            <Link
              href={`/${workspaceSlug}/settings/github`}
              className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
              <span className="flex items-center gap-2">
                <Github className="h-4 w-4 text-[var(--text-tertiary)]" />
                GitHub Sync
              </span>
              <ChevronRight className="h-4 w-4 text-[var(--text-tertiary)]" />
            </Link>
          </div>
        </section>
      )}

      {/* Spaces & Access */}
      {isAdmin && <SpacesAccessSection workspaceId={workspace.id} />}

      {/* Members */}
      {isAdmin && (
        <MembersSection
          workspaceId={workspace.id}
          currentUserId={workspace.currentUserId}
          currentUserRole={workspace.role}
        />
      )}

      {/* Danger zone */}
      {isAdmin && <DangerZoneSection workspaceId={workspace.id} />}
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
  const utils = trpc.useUtils();

  if (prevInitialName !== initialName) {
    setPrevInitialName(initialName);
    setName(initialName);
  }

  const updateWorkspace = trpc.workspace.update.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      utils.workspace.getBySlug.invalidate();
      utils.workspace.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
    },
  });

  function handleSubmit(e: React.FormEvent) {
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
      className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5"
    >
      <h2 className="text-sm font-medium text-[var(--text-primary)]">
        General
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
            className="block min-w-0 flex-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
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
        <p className="mt-2 text-xs text-green-600 dark:text-green-400">
          Saved successfully.
        </p>
      )}
      {updateWorkspace.error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(updateWorkspace.error)}
        </p>
      )}
    </form>
  );
}

function SpacesAccessSection({ workspaceId }: { workspaceId: string }) {
  const { data: spaces, isLoading } = trpc.space.list.useQuery({ workspaceId });
  const { data: members } = trpc.workspace.members.useQuery({ workspaceId });
  const [expandedSpaceId, setExpandedSpaceId] = useState<string | null>(null);
  const [pendingSpaceIds, setPendingSpaceIds] = useState<Set<string>>(
    () => new Set()
  );
  const utils = trpc.useUtils();

  const updateSpace = trpc.space.update.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onMutate: (variables) => {
      setPendingSpaceIds((prev) => {
        const next = new Set(prev);
        next.add(variables.spaceId);
        return next;
      });
    },
    onSuccess: () => {
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Could not update space visibility',
        description: formatTrpcError(
          error,
          'Space visibility could not be updated. Check your connection and try again.'
        ),
        action: {
          label: 'Retry',
          onClick: () => updateSpace.mutate(variables),
        },
      });
    },
    onSettled: (_data, _error, variables) => {
      setPendingSpaceIds((prev) => {
        if (!prev.has(variables.spaceId)) return prev;
        const next = new Set(prev);
        next.delete(variables.spaceId);
        return next;
      });
    },
  });

  return (
    <section className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
            <Lock className="h-4 w-4 text-[var(--text-secondary)]" />
            Spaces &amp; Access
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Private spaces are hidden from workspace members unless explicitly
            added. Guests only see spaces or pages shared with them.
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="mt-4">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : !spaces || spaces.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--text-secondary)]">
          No spaces in this workspace.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border-weak)]">
          {spaces.map((space) => {
            const isPrivate = space.visibility === 'private';
            const isExpanded = expandedSpaceId === space.id;
            const isUpdatingSpace = pendingSpaceIds.has(space.id);
            return (
              <li key={space.id} className="py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {space.icon && (
                      <span className="text-sm">{space.icon}</span>
                    )}
                    <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {space.name}
                    </span>
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
                        isPrivate
                          ? 'bg-[var(--amber-bg)] text-[var(--amber-text)]'
                          : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                      )}
                    >
                      {isPrivate ? (
                        <Lock className="h-3 w-3" />
                      ) : (
                        <Globe className="h-3 w-3" />
                      )}
                      {isPrivate ? 'Private' : 'Open'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateSpace.mutate({
                          workspaceId,
                          spaceId: space.id,
                          visibility: isPrivate ? 'open' : 'private',
                        })
                      }
                      disabled={isUpdatingSpace}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
                    >
                      {isUpdatingSpace && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      {isPrivate ? 'Make open' : 'Make private'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSpaceId(isExpanded ? null : space.id)
                      }
                      aria-expanded={isExpanded}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                    >
                      <Users className="h-3 w-3" />
                      Access
                    </button>
                  </div>
                </div>

                {isExpanded && (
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
    </section>
  );
}

function SpaceMembersPanel({
  workspaceId,
  spaceId,
  workspaceMembers,
}: {
  workspaceId: string;
  spaceId: string;
  workspaceMembers: Array<{
    id: string;
    name: string | null;
    email: string;
    role: string;
  }>;
}) {
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<'viewer' | 'editor'>(
    'viewer'
  );
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const { data: spaceMembers, isLoading } = trpc.space.listMembers.useQuery({
    workspaceId,
    spaceId,
  });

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
      {eligibleMembers.length > 0 && (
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
                      className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--danger-bg-subtle)] hover:text-[var(--danger-text)]"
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

function MembersSection({
  workspaceId,
  currentUserId,
  currentUserRole,
}: {
  workspaceId: string;
  currentUserId: string;
  currentUserRole: string;
}) {
  const { data: members, isLoading } = trpc.workspace.members.useQuery({
    workspaceId,
  });
  const { data: invitations } = trpc.workspace.listInvitations.useQuery({
    workspaceId,
  });
  const utils = trpc.useUtils();
  const [showInvite, setShowInvite] = useState(false);
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<
    string | null
  >(null);
  const [confirmRevokeInviteId, setConfirmRevokeInviteId] = useState<
    string | null
  >(null);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [regeneratedLinks, setRegeneratedLinks] = useState<
    Record<string, string>
  >({});

  const updateMemberRole = trpc.workspace.updateMemberRole.useMutation({
    onSuccess: () => {
      utils.workspace.members.invalidate({ workspaceId });
    },
  });

  const removeMember = trpc.workspace.removeMember.useMutation({
    onSuccess: () => {
      setConfirmRemoveMemberId(null);
      utils.workspace.members.invalidate({ workspaceId });
    },
  });

  const revokeInvitation = trpc.workspace.revokeInvitation.useMutation({
    onSuccess: () => {
      setConfirmRevokeInviteId(null);
      utils.workspace.listInvitations.invalidate({ workspaceId });
    },
  });

  const regenerateInvitation = trpc.workspace.regenerateInvitation.useMutation({
    onSuccess: async (data) => {
      const origin =
        typeof window !== 'undefined' ? window.location.origin : '';
      const link = `${origin}/invite/${data.token}`;
      setRegeneratedLinks((prev) => ({ ...prev, [data.id]: link }));
      utils.workspace.listInvitations.invalidate({ workspaceId });
      const copied = await copyTextToClipboard(link);
      if (copied) {
        setCopiedInviteId(data.id);
        setTimeout(() => setCopiedInviteId(null), 2000);
      }
    },
  });

  const isOwner = currentUserRole === 'owner';

  async function handleCopyInviteLink(invitationId: string, token: string) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = `${origin}/invite/${token}`;
    const ok = await copyTextToClipboard(link);
    if (ok) {
      setCopiedInviteId(invitationId);
      setTimeout(() => setCopiedInviteId(null), 2000);
    }
  }

  return (
    <section className="mt-8 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-[var(--text-primary)]">
          Members
        </h2>
        <button
          type="button"
          onClick={() => setShowInvite(!showInvite)}
          aria-expanded={showInvite}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
        >
          <UserPlus className="h-3.5 w-3.5" />
          Invite
        </button>
      </div>

      {showInvite && (
        <InviteMemberForm
          workspaceId={workspaceId}
          canAssignAdmin={isOwner}
          onDone={() => setShowInvite(false)}
        />
      )}

      {updateMemberRole.error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(updateMemberRole.error)}
        </p>
      )}
      {removeMember.error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(removeMember.error)}
        </p>
      )}

      {isLoading ? (
        <div className="mt-4">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border-weak)]">
          {members?.map((member) => {
            const isSelf = member.id === currentUserId;
            const canEditRole =
              member.role !== 'owner' &&
              !isSelf &&
              (isOwner || member.role !== 'admin');
            const canRemove =
              member.role !== 'owner' &&
              !isSelf &&
              (isOwner || member.role !== 'admin');
            const displayName = member.name ?? member.email;
            const isConfirmingRemove = confirmRemoveMemberId === member.id;

            return (
              <li
                key={member.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-secondary)] text-xs font-medium text-[var(--text-secondary)]">
                    {displayName?.[0]?.toUpperCase() ?? '?'}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {displayName}
                      {isSelf && (
                        <span className="ml-1.5 text-xs font-normal text-[var(--text-tertiary)]">
                          (you)
                        </span>
                      )}
                    </p>
                    <p className="truncate text-xs text-[var(--text-secondary)]">
                      {member.email}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  {canEditRole ? (
                    <select
                      value={member.role}
                      onChange={(e) =>
                        updateMemberRole.mutate({
                          workspaceId,
                          userId: member.id,
                          role: e.target.value as 'admin' | 'member' | 'guest',
                        })
                      }
                      disabled={updateMemberRole.isPending}
                      aria-label={`Role for ${displayName}`}
                      className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
                    >
                      {isOwner && <option value="admin">admin</option>}
                      <option value="member">member</option>
                      <option value="guest">guest</option>
                    </select>
                  ) : (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium',
                        member.role === 'owner'
                          ? 'bg-[var(--amber-bg)] text-[var(--amber-text)]'
                          : member.role === 'admin'
                            ? 'bg-[var(--bg-info)] text-[var(--text-info)]'
                            : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                      )}
                    >
                      {member.role}
                    </span>
                  )}

                  {canRemove &&
                    (isConfirmingRemove ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            removeMember.mutate({
                              workspaceId,
                              userId: member.id,
                            })
                          }
                          disabled={removeMember.isPending}
                          className="rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          Confirm remove?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveMemberId(null)}
                          className="rounded px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveMemberId(member.id)}
                        className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--danger-bg-subtle)] hover:text-[var(--danger-text)]"
                        title="Remove member"
                        aria-label={`Remove ${displayName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {invitations && invitations.length > 0 && (
        <div className="mt-6 border-t border-[var(--border-weak)] pt-4">
          <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
            <Mail className="h-3.5 w-3.5" />
            Pending invitations
          </h3>
          {revokeInvitation.error && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">
              {formatTrpcError(revokeInvitation.error)}
            </p>
          )}
          {regenerateInvitation.error && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">
              {formatTrpcError(regenerateInvitation.error)}
            </p>
          )}
          <ul className="mt-2 divide-y divide-[var(--border-weak)]">
            {invitations.map((inv) => {
              const isConfirmingRevoke = confirmRevokeInviteId === inv.id;
              const isCopied = copiedInviteId === inv.id;
              const regenLink = regeneratedLinks[inv.id];

              return (
                <li key={inv.id} className="py-2.5 text-sm">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--text-primary)]">
                        {inv.email}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Expires {new Date(inv.expiresAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[var(--bg-secondary)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                        {inv.role}
                      </span>

                      {inv.token ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyInviteLink(inv.id, inv.token!)
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                        >
                          {isCopied ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {isCopied ? 'Copied' : 'Copy link'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            regenerateInvitation.mutate({
                              workspaceId,
                              invitationId: inv.id,
                            })
                          }
                          disabled={regenerateInvitation.isPending}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Regenerate link
                        </button>
                      )}

                      {isConfirmingRevoke ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              revokeInvitation.mutate({
                                workspaceId,
                                invitationId: inv.id,
                              })
                            }
                            disabled={revokeInvitation.isPending}
                            className="rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            Confirm revoke?
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeInviteId(null)}
                            className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeInviteId(inv.id)}
                          disabled={revokeInvitation.isPending}
                          className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                  {regenLink && (
                    <div className="mt-2 w-full min-w-0 overflow-x-auto">
                      <code className="block rounded bg-[var(--bg-secondary)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]">
                        {regenLink}
                      </code>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

function InviteMemberForm({
  workspaceId,
  canAssignAdmin,
  onDone,
}: {
  workspaceId: string;
  canAssignAdmin: boolean;
  onDone: () => void;
}) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'member' | 'guest'>('member');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{
    email: string;
    role: 'admin' | 'member' | 'guest';
    message: string;
  } | null>(null);
  const utils = trpc.useUtils();

  const invite = trpc.workspace.invite.useMutation({
    onSuccess: (data) => {
      utils.workspace.members.invalidate({ workspaceId });
      utils.workspace.listInvitations.invalidate({ workspaceId });
      setEmail('');
      setPendingConflict(null);
      const origin =
        typeof window !== 'undefined' ? window.location.origin : '';
      setInviteLink(`${origin}/invite/${data.token}`);
    },
    onError: (err, variables) => {
      if (
        err.data?.code === 'CONFLICT' &&
        !variables.replaceExisting &&
        /pending invitation/i.test(err.message)
      ) {
        setPendingConflict({
          email: variables.email,
          role: variables.role ?? 'member',
          message: err.message,
        });
      } else {
        setPendingConflict(null);
      }
    },
  });

  const inviteErrorId = useId();
  const hasInviteError = Boolean(invite.error && !pendingConflict);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setPendingConflict(null);
    invite.mutate({
      workspaceId,
      email: email.trim(),
      role,
      replaceExisting: false,
    });
  }

  async function copyLink() {
    if (!inviteLink) return;
    const ok = await copyTextToClipboard(inviteLink);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      {inviteLink && (
        <div className="rounded-md border border-green-300 bg-green-50 p-3 dark:border-green-900/60 dark:bg-green-950/30">
          <p className="text-xs font-medium text-green-800 dark:text-green-300">
            Invitation created. Share this link with the invitee:
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-primary)] px-2.5 py-1.5">
              <code className="whitespace-nowrap font-mono text-xs text-green-900 dark:text-green-200">
                {inviteLink}
              </code>
            </div>
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-md border border-green-300 px-2.5 py-1 text-xs font-medium text-green-800 hover:bg-green-100 dark:border-green-800 dark:text-green-300 dark:hover:bg-green-900/40"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setInviteLink(null);
              onDone();
            }}
            className="mt-2 text-xs text-green-700 hover:text-green-900 dark:text-green-300"
          >
            Done
          </button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-md border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-3"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <FormField
            label="Invitee email address"
            layout="inline"
            required
            className="flex-1"
            invalid={hasInviteError}
            describedBy={hasInviteError ? inviteErrorId : undefined}
          >
            {(controlProps) => (
              <input
                {...controlProps}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setPendingConflict(null);
                }}
                placeholder="email@example.com"
                className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
              />
            )}
          </FormField>
          <FormField label="Role" layout="inline">
            {(controlProps) => (
              <select
                {...controlProps}
                value={role}
                onChange={(e) =>
                  setRole(e.target.value as 'admin' | 'member' | 'guest')
                }
                className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1.5 text-sm text-[var(--text-primary)]"
              >
                <option value="member">Member</option>
                {canAssignAdmin && <option value="admin">Admin</option>}
                <option value="guest">Guest</option>
              </select>
            )}
          </FormField>
          <button
            type="submit"
            disabled={invite.isPending || !email.trim()}
            title={
              !email.trim() ? 'Enter an email address to invite' : undefined
            }
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {invite.isPending && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            Invite
          </button>
        </div>

        {pendingConflict && (
          <div
            role="alert"
            className="mt-3 rounded-md border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-xs text-[var(--warning-text)]"
          >
            <p className="font-medium">
              {pendingConflict.message} ({pendingConflict.email}).
            </p>
            <p className="mt-1 opacity-90">
              Replacing the existing invitation will generate a new link and
              invalidate the previous one.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  invite.mutate({
                    workspaceId,
                    email: pendingConflict.email,
                    role: pendingConflict.role,
                    replaceExisting: true,
                  })
                }
                disabled={invite.isPending}
                className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Replace existing invite
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingConflict(null);
                  invite.reset();
                }}
                className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {invite.error && !pendingConflict && (
          <p
            id={inviteErrorId}
            role="alert"
            className="mt-2 text-xs text-red-600 dark:text-red-400"
          >
            {formatTrpcError(invite.error)}
          </p>
        )}
      </form>
    </div>
  );
}

function DangerZoneSection({ workspaceId }: { workspaceId: string }) {
  const { data: spaces, isLoading } = trpc.space.list.useQuery({ workspaceId });
  const utils = trpc.useUtils();
  const [spaceToDelete, setSpaceToDelete] = useState<{
    id: string;
    name: string;
    pageCount: number;
  } | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const confirmInputId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const deleteSpace = trpc.space.delete.useMutation({
    onSuccess: () => {
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      setSpaceToDelete(null);
      setConfirmName('');
    },
  });

  const handleDialogOpenChange = (open: boolean) => {
    if (!open && !deleteSpace.isPending) {
      setSpaceToDelete(null);
      setConfirmName('');
      deleteSpace.reset();
    }
  };

  const isNameConfirmed =
    spaceToDelete !== null && confirmName === spaceToDelete.name;

  const handleConfirmDelete = (e: React.FormEvent) => {
    e.preventDefault();
    if (!spaceToDelete || !isNameConfirmed || deleteSpace.isPending) return;
    deleteSpace.mutate({ workspaceId, spaceId: spaceToDelete.id });
  };

  return (
    <section className="mt-8 rounded-lg border border-red-300 bg-[var(--bg-primary)] p-4 sm:p-5 dark:border-red-900/60">
      <h2 className="flex items-center gap-2 text-sm font-medium text-red-600 dark:text-red-400">
        <AlertTriangle className="h-4 w-4" />
        Danger zone
      </h2>

      <div className="mt-4">
        <h3 className="text-sm font-medium text-[var(--text-primary)]">
          Delete a space
        </h3>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Permanently delete a space and all its pages. This cannot be undone.
        </p>

        {isLoading && (
          <div className="mt-3">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" />
          </div>
        )}

        {spaces && spaces.length === 0 && (
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            No spaces in this workspace.
          </p>
        )}

        {spaces && spaces.length > 0 && (
          <ul className="mt-3 divide-y divide-[var(--border-weak)]">
            {spaces.map((space) => (
              <li
                key={space.id}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {space.icon && <span className="text-sm">{space.icon}</span>}
                  <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {space.name}
                  </span>
                  <span className="text-xs text-[var(--text-tertiary)]">
                    /{space.slug}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    deleteSpace.reset();
                    setConfirmName('');
                    setSpaceToDelete({
                      id: space.id,
                      name: space.name,
                      pageCount: space.pageCount,
                    });
                  }}
                  className="inline-flex shrink-0 items-center gap-1 self-start rounded-md border border-red-300 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 sm:self-auto dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog.Root
        open={spaceToDelete !== null}
        onOpenChange={handleDialogOpenChange}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
          <Dialog.Content
            aria-modal="true"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              cancelButtonRef.current?.focus();
            }}
            className="fixed left-1/2 top-1/2 z-50 w-full max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] p-6 shadow-xl focus:outline-none sm:max-w-md"
          >
            {spaceToDelete && (
              <form onSubmit={handleConfirmDelete}>
                <Dialog.Title className="text-base font-semibold text-[var(--text-primary)]">
                  Delete space {spaceToDelete.name}?
                </Dialog.Title>

                <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50/40 p-3 dark:border-red-900/60 dark:bg-red-950/20">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                  <Dialog.Description className="text-xs leading-5 text-[var(--text-primary)]">
                    {spaceToDelete.pageCount === 0
                      ? `This permanently deletes ${spaceToDelete.name} (0 pages). This action cannot be undone.`
                      : spaceToDelete.pageCount === 1
                        ? `This permanently deletes ${spaceToDelete.name} and its 1 page. This action cannot be undone.`
                        : `This permanently deletes ${spaceToDelete.name} and all ${spaceToDelete.pageCount} pages inside it. This action cannot be undone.`}
                  </Dialog.Description>
                </div>

                <div className="mt-4">
                  <label
                    htmlFor={confirmInputId}
                    className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                  >
                    Type {spaceToDelete.name} to confirm
                  </label>
                  <input
                    id={confirmInputId}
                    type="text"
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                    placeholder={spaceToDelete.name}
                    autoComplete="off"
                    className="w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20"
                  />
                </div>

                {deleteSpace.error && (
                  <p
                    role="alert"
                    className="mt-3 text-xs text-red-600 dark:text-red-400"
                  >
                    {formatTrpcError(deleteSpace.error)}
                  </p>
                )}

                <div className="mt-6 flex items-center justify-end gap-3">
                  <Dialog.Close asChild>
                    <button
                      ref={cancelButtonRef}
                      type="button"
                      disabled={deleteSpace.isPending}
                      className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </Dialog.Close>
                  <button
                    type="submit"
                    disabled={!isNameConfirmed || deleteSpace.isPending}
                    className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {deleteSpace.isPending && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Delete space
                  </button>
                </div>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

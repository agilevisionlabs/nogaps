'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import type { WorkspaceRole } from '@nogaps/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { FormField } from '@/components/ui/form-field';
import { QueryErrorState } from '@/components/ui/query-error-state';
import {
  Share2,
  X,
  Copy,
  Trash2,
  Globe,
  Link2,
  Check,
  Loader2,
  UserPlus,
  ChevronDown,
  Lock,
  Clock,
  Mail,
} from 'lucide-react';

interface ShareDialogProps {
  workspaceId: string;
  pageId: string;
  pagePath: string;
  spaceSlug: string;
  workspaceSlug: string;
  canPublish?: boolean;
  currentUserRole: WorkspaceRole;
}

type Tab = 'share' | 'public';
type ExpirationPreset = '' | '24h' | '7d' | '30d';

function getBaseUrl(): string {
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

function formatShortDate(value: Date | string): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function computeExpiresAtIso(preset: ExpirationPreset): string | undefined {
  const now = Date.now();
  switch (preset) {
    case '24h':
      return new Date(now + 24 * 60 * 60 * 1000).toISOString();
    case '7d':
      return new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
    case '30d':
      return new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    default:
      return undefined;
  }
}

export function ShareDialog({
  workspaceId,
  pageId,
  pagePath,
  spaceSlug,
  workspaceSlug,
  canPublish = false,
  currentUserRole,
}: ShareDialogProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('share');
  const currentTab: Tab =
    activeTab === 'public' && canPublish ? 'public' : 'share';

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
          style={{
            color: 'var(--text-secondary)',
            background: 'transparent',
            border: '0.5px solid var(--border-mid)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
          }}
        >
          <Share2 className="h-3.5 w-3.5" />
          Share
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content
          aria-modal="true"
          className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto shadow-xl focus:outline-none sm:max-w-lg"
          style={{
            backgroundColor: 'var(--bg-primary)',
            borderRadius: 'var(--radius-lg)',
          }}
        >
          <Dialog.Description className="sr-only">
            Manage page access permissions, external share links with optional
            password or expiration, and public web publishing.
          </Dialog.Description>

          {/* Header */}
          <div
            className="flex items-center justify-between border-b px-5 py-4"
            style={{ borderColor: 'var(--border-weak)' }}
          >
            <Dialog.Title
              className="text-base font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              Share page
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close share dialog"
                className="rounded-md p-1 transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-secondary)]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {/* Tabs */}
          <div
            className="flex border-b px-5"
            style={{ borderColor: 'var(--border-weak)' }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('share')}
              className="border-b-2 px-3 pb-2.5 pt-3 text-sm font-medium transition-colors"
              style={{
                borderColor:
                  currentTab === 'share'
                    ? 'var(--text-primary)'
                    : 'transparent',
                color:
                  currentTab === 'share'
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
              }}
            >
              <span className="flex items-center gap-1.5">
                <Share2 className="h-3.5 w-3.5" />
                Share
              </span>
            </button>
            {canPublish && (
              <button
                type="button"
                onClick={() => setActiveTab('public')}
                className="border-b-2 px-3 pb-2.5 pt-3 text-sm font-medium transition-colors"
                style={{
                  borderColor:
                    currentTab === 'public'
                      ? 'var(--text-primary)'
                      : 'transparent',
                  color:
                    currentTab === 'public'
                      ? 'var(--text-primary)'
                      : 'var(--text-secondary)',
                }}
              >
                <span className="flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5" />
                  Make public
                </span>
              </button>
            )}
          </div>

          {/* Content */}
          <div className="px-5 py-4">
            {currentTab === 'share' ? (
              <div className="space-y-5">
                <InvitePeopleSection
                  workspaceId={workspaceId}
                  workspaceSlug={workspaceSlug}
                  pageId={pageId}
                  currentUserRole={currentUserRole}
                />

                <div
                  className="border-t"
                  style={{ borderColor: 'var(--border-weak)' }}
                />

                <CopyLinkSection workspaceId={workspaceId} pageId={pageId} />
              </div>
            ) : (
              <MakePublicSection
                workspaceId={workspaceId}
                pageId={pageId}
                pagePath={pagePath}
                spaceSlug={spaceSlug}
                workspaceSlug={workspaceSlug}
              />
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ── Invite people section ─────────────────────────────────────────────────

function InvitePeopleSection({
  workspaceId,
  workspaceSlug,
  pageId,
  currentUserRole,
}: {
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
  currentUserRole: WorkspaceRole;
}) {
  const isAdmin = currentUserRole === 'owner' || currentUserRole === 'admin';

  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<'editor' | 'viewer'>(
    'viewer'
  );
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<string | null>(
    null
  );

  // Inline email invite state (admins/owners only)
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteLevel, setInviteLevel] = useState<'editor' | 'viewer'>('viewer');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [confirmingRevokeId, setConfirmingRevokeId] = useState<string | null>(
    null
  );
  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(
    null
  );
  const [copiedCreatedLink, setCopiedCreatedLink] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{
    email: string;
    level: 'editor' | 'viewer';
    message: string;
  } | null>(null);

  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const {
    data: members,
    isLoading: membersLoading,
    error: membersError,
    refetch: refetchMembers,
    isFetching: membersFetching,
  } = useQuery(
    trpc.workspace.members.queryOptions(
      { workspaceId },
      { meta: { resource: 'members' } }
    )
  );
  const {
    data: permissions,
    isLoading: permissionsLoading,
    error: permissionsError,
    refetch: refetchPermissions,
    isFetching: permissionsFetching,
  } = useQuery(
    trpc.sharing.listPagePermissions.queryOptions(
      { workspaceId, pageId },
      { meta: { resource: 'page_permissions' } }
    )
  );
  const {
    data: pendingInvitations,
    error: invitationsError,
    refetch: refetchInvitations,
    isFetching: invitationsFetching,
  } = useQuery(
    trpc.sharing.listPageInvitations.queryOptions(
      { workspaceId, pageId },
      { enabled: isAdmin, meta: { resource: 'invitations' } }
    )
  );

  const addPermission = useMutation(
    trpc.sharing.addPagePermission.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(
          trpc.sharing.listPagePermissions.pathFilter()
        );
        setSelectedUserId('');
      },
    })
  );

  const removePermission = useMutation(
    trpc.sharing.removePagePermission.mutationOptions({
      onSuccess: () => {
        setConfirmingRemoveId(null);
        queryClient.invalidateQueries(
          trpc.sharing.listPagePermissions.pathFilter()
        );
      },
    })
  );

  const inviteToPage = useMutation(
    trpc.sharing.inviteToPage.mutationOptions({
      onSuccess: async (data) => {
        queryClient.invalidateQueries(
          trpc.sharing.listPageInvitations.queryFilter({ workspaceId, pageId })
        );
        queryClient.invalidateQueries(
          trpc.workspace.listInvitations.queryFilter({ workspaceId })
        );
        setInviteEmail('');
        setPendingConflict(null);
        const link = `${getBaseUrl()}/invite/${data.token}`;
        setCreatedInviteLink(link);
        if (await copyTextToClipboard(link)) {
          setCopiedCreatedLink(true);
          setTimeout(() => setCopiedCreatedLink(false), 2000);
        }
      },
      onError: (err, variables) => {
        if (
          err.data?.code === 'CONFLICT' &&
          !variables.replaceExisting &&
          /pending invitation/i.test(err.message)
        ) {
          setPendingConflict({
            email: variables.email,
            level: variables.level,
            message: err.message,
          });
        } else {
          setPendingConflict(null);
        }
      },
    })
  );

  const revokeInvitation = useMutation(
    trpc.workspace.revokeInvitation.mutationOptions({
      onSuccess: () => {
        setConfirmingRevokeId(null);
        queryClient.invalidateQueries(
          trpc.sharing.listPageInvitations.queryFilter({ workspaceId, pageId })
        );
        queryClient.invalidateQueries(
          trpc.workspace.listInvitations.queryFilter({ workspaceId })
        );
      },
    })
  );

  // Filter out members who already have page-level access
  const existingUserIds = useMemo(
    () => new Set(permissions?.map((p) => p.userId) ?? []),
    [permissions]
  );

  const availableMembers = useMemo(
    () => (members ?? []).filter((m) => !existingUserIds.has(m.id)),
    [members, existingUserIds]
  );

  const hasMembersError = Boolean(membersError && members === undefined);
  const hasPermissionsError = Boolean(
    permissionsError && permissions === undefined
  );
  const hasInvitationsError = Boolean(
    isAdmin && invitationsError && pendingInvitations === undefined
  );
  const hasCollaboratorQueryError = hasMembersError || hasPermissionsError;

  const isSoloWorkspace = !hasMembersError && (members?.length ?? 0) <= 1;
  const hasNoAvailableMembers =
    !membersLoading &&
    !permissionsLoading &&
    !hasCollaboratorQueryError &&
    availableMembers.length === 0;
  const shouldShowEmailForm =
    isAdmin &&
    !hasCollaboratorQueryError &&
    (hasNoAvailableMembers || showEmailForm);
  const visiblePendingInvitations = isAdmin ? (pendingInvitations ?? []) : [];
  const hasCollaboratorRows =
    (permissions && permissions.length > 0) ||
    visiblePendingInvitations.length > 0;

  function handleAdd() {
    if (!selectedUserId) return;
    addPermission.mutate({
      workspaceId,
      pageId,
      userId: selectedUserId,
      level: selectedRole,
    });
  }

  function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = inviteEmail.trim();
    if (!trimmed) return;
    setPendingConflict(null);
    setCreatedInviteLink(null);
    inviteToPage.mutate({
      workspaceId,
      pageId,
      email: trimmed,
      level: inviteLevel,
      replaceExisting: false,
    });
  }

  async function handleCopyInviteLink(invitationId: string, token: string) {
    const url = `${getBaseUrl()}/invite/${token}`;
    if (await copyTextToClipboard(url)) {
      setCopiedInviteId(invitationId);
      setTimeout(() => {
        setCopiedInviteId((current) =>
          current === invitationId ? null : current
        );
      }, 2000);
    }
  }

  async function handleCopyCreatedLink() {
    if (!createdInviteLink) return;
    if (await copyTextToClipboard(createdInviteLink)) {
      setCopiedCreatedLink(true);
      setTimeout(() => setCopiedCreatedLink(false), 2000);
    }
  }

  return (
    <div>
      <h4
        className="flex items-center gap-1.5 text-sm font-medium"
        style={{ color: 'var(--text-primary)' }}
      >
        <UserPlus className="h-4 w-4" />
        Invite people
      </h4>

      {hasCollaboratorQueryError && (
        <QueryErrorState
          variant="inline"
          error={hasMembersError ? membersError : permissionsError}
          resource={hasMembersError ? 'members' : 'page_permissions'}
          onRetry={() => {
            if (hasMembersError) void refetchMembers();
            if (hasPermissionsError) void refetchPermissions();
            if (hasInvitationsError) void refetchInvitations();
          }}
          isRetrying={
            membersFetching || permissionsFetching || invitationsFetching
          }
          className="mt-2.5"
        />
      )}

      {/* Empty-state explanation when no unadded workspace members remain */}
      {hasNoAvailableMembers && (
        <p
          className="mt-1.5 text-xs leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          {isAdmin
            ? isSoloWorkspace
              ? "You're the only member in this workspace. Invite a new collaborator by email."
              : 'All current workspace members already have access. Invite a new collaborator by email.'
            : isSoloWorkspace
              ? "You're the only member in this workspace. Workspace admins manage new member invitations — use Share link below for external read-only sharing."
              : 'All workspace members already have access. Workspace admins manage new member invitations — use Share link below for external read-only sharing.'}
        </p>
      )}

      {/* Existing workspace member picker */}
      {!hasCollaboratorQueryError && availableMembers.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[140px] flex-1">
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              aria-label="Select person to share with"
              className="w-full appearance-none px-3 py-1.5 pr-8 text-sm focus:outline-none focus:ring-1"
              style={{
                border: '1px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-primary)',
                color: selectedUserId
                  ? 'var(--text-primary)'
                  : 'var(--text-tertiary)',
              }}
            >
              <option value="">Select a person...</option>
              {availableMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name || m.email}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-tertiary)' }}
            />
          </div>

          <div className="relative">
            <select
              value={selectedRole}
              onChange={(e) =>
                setSelectedRole(e.target.value as 'editor' | 'viewer')
              }
              aria-label="Permission level"
              className="appearance-none px-3 py-1.5 pr-7 text-sm focus:outline-none focus:ring-1"
              style={{
                border: '1px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-primary)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="viewer">Viewer (read &amp; comment)</option>
              <option value="editor">Editor</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2"
              style={{ color: 'var(--text-tertiary)' }}
            />
          </div>

          <button
            type="button"
            onClick={handleAdd}
            disabled={!selectedUserId || addPermission.isPending}
            className="shrink-0 px-3 py-1.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
            style={{
              backgroundColor: 'var(--accent)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            {addPermission.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              'Add'
            )}
          </button>
        </div>
      )}

      {addPermission.error && (
        <p className="mt-1 text-xs text-[var(--error-text)]">
          {formatTrpcError(addPermission.error)}
        </p>
      )}

      {/* Toggle to invite someone outside the workspace when members are still available */}
      {isAdmin && availableMembers.length > 0 && !showEmailForm && (
        <button
          type="button"
          onClick={() => setShowEmailForm(true)}
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium transition-colors hover:underline"
          style={{ color: 'var(--accent-text)' }}
        >
          <Mail className="h-3.5 w-3.5" />
          Invite someone new by email
        </button>
      )}

      {/* Inline email invitation form (admins/owners only) */}
      {shouldShowEmailForm && (
        <form onSubmit={handleInviteSubmit} className="mt-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <input
              type="email"
              autoComplete="email"
              value={inviteEmail}
              onChange={(e) => {
                setInviteEmail(e.target.value);
                setPendingConflict(null);
              }}
              placeholder="name@company.com"
              aria-label="Collaborator email"
              className="min-w-[140px] flex-1 px-3 py-1.5 text-sm focus:outline-none focus:ring-1 sm:min-w-0"
              style={{
                border: '1px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-primary)',
                color: 'var(--text-primary)',
              }}
            />

            <div className="relative shrink-0">
              <select
                value={inviteLevel}
                onChange={(e) =>
                  setInviteLevel(e.target.value as 'editor' | 'viewer')
                }
                aria-label="Invited collaborator role"
                className="max-w-[165px] appearance-none truncate px-2.5 py-1.5 pr-7 text-sm focus:outline-none focus:ring-1"
                style={{
                  border: '1px solid var(--border-mid)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="viewer">Viewer (read &amp; comment)</option>
                <option value="editor">Editor</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2"
                style={{ color: 'var(--text-tertiary)' }}
              />
            </div>

            <button
              type="submit"
              disabled={!inviteEmail.trim() || inviteToPage.isPending}
              className="inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              {inviteToPage.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                'Send invite'
              )}
            </button>
          </div>

          {inviteToPage.error && !pendingConflict && (
            <p className="text-xs text-[var(--text-danger)]" role="alert">
              {formatTrpcError(inviteToPage.error)}
            </p>
          )}

          {pendingConflict && (
            <div
              role="alert"
              className="rounded-md border border-amber-300 bg-[var(--amber-bg)] p-2.5 text-xs text-[var(--amber-text)]"
            >
              <p className="font-medium">
                {pendingConflict.message} ({pendingConflict.email}).
              </p>
              <p className="mt-1 opacity-90">
                Replacing it will generate a new invite link and attach this
                page&apos;s access level, or manage invitations in{' '}
                <Link
                  href={`/${workspaceSlug}/settings/members`}
                  className="underline hover:opacity-80"
                >
                  members settings
                </Link>
                .
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    inviteToPage.mutate({
                      workspaceId,
                      pageId,
                      email: pendingConflict.email,
                      level: pendingConflict.level,
                      replaceExisting: true,
                    })
                  }
                  disabled={inviteToPage.isPending}
                  className="rounded-md px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  Replace existing invite
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingConflict(null);
                    inviteToPage.reset();
                  }}
                  className="rounded-md border px-2.5 py-1 text-xs font-medium"
                  style={{
                    borderColor: 'var(--border-mid)',
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {createdInviteLink && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-xs text-green-800 dark:border-green-900/60 dark:bg-green-950/30 dark:text-green-300">
              <span className="truncate">
                Invite created. Share the link with your collaborator.
              </span>
              <button
                type="button"
                onClick={handleCopyCreatedLink}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-green-300 px-2 py-0.5 font-medium hover:bg-green-100 dark:border-green-800 dark:hover:bg-green-900/40"
              >
                {copiedCreatedLink ? (
                  <>
                    <Check className="h-3 w-3" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy link
                  </>
                )}
              </button>
            </div>
          )}
        </form>
      )}

      {/* Existing permissions & pending invitations */}
      {permissionsLoading && (
        <div className="flex justify-center py-3">
          <Loader2
            className="h-4 w-4 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
      )}

      {hasCollaboratorRows && (
        <div
          className="mt-3 divide-y rounded-lg border"
          style={{ borderColor: 'var(--border-weak)' }}
        >
          {permissions?.map((perm) => {
            const label = perm.name || perm.email;
            const isConfirming = confirmingRemoveId === perm.id;
            return (
              <div
                key={perm.id}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2"
                style={{ borderColor: 'var(--border-weak)' }}
              >
                {perm.avatarUrl ? (
                  <img
                    src={perm.avatarUrl}
                    alt=""
                    className="h-6 w-6 shrink-0 rounded-full"
                  />
                ) : (
                  <div
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--bg-tertiary)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {label?.[0]?.toUpperCase() ?? '?'}
                  </div>
                )}
                <span
                  className="min-w-0 flex-1 truncate text-sm font-medium"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {label}
                </span>

                <div className="relative">
                  <select
                    value={perm.level}
                    onChange={(e) =>
                      addPermission.mutate({
                        workspaceId,
                        pageId,
                        userId: perm.userId,
                        level: e.target.value as 'editor' | 'viewer',
                      })
                    }
                    disabled={addPermission.isPending}
                    aria-label={`Role for ${label}`}
                    className="appearance-none rounded-md border px-2 py-1 pr-6 text-xs focus:outline-none focus:ring-1"
                    style={{
                      borderColor: 'var(--border-mid)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <option value="viewer">Viewer (read &amp; comment)</option>
                    <option value="editor">Editor</option>
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2"
                    style={{ color: 'var(--text-tertiary)' }}
                  />
                </div>

                {isConfirming ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        removePermission.mutate({
                          workspaceId,
                          permissionId: perm.id,
                        })
                      }
                      disabled={removePermission.isPending}
                      className="rounded px-2 py-1 text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--danger-bg-subtle)] disabled:opacity-50"
                    >
                      {removePermission.isPending ? 'Removing...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingRemoveId(null)}
                      disabled={removePermission.isPending}
                      className="rounded px-2 py-1 text-xs"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingRemoveId(perm.id)}
                    disabled={removePermission.isPending}
                    className="rounded-md p-1 transition-colors hover:bg-[var(--danger-bg-subtle)] hover:text-[var(--danger-text)] disabled:opacity-50"
                    style={{ color: 'var(--text-tertiary)' }}
                    title="Remove access"
                    aria-label={`Remove access for ${label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}

          {visiblePendingInvitations.map((inv) => {
            const isConfirmingRevoke = confirmingRevokeId === inv.id;
            const isCopied = copiedInviteId === inv.id;
            return (
              <div
                key={inv.id}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2"
                style={{ borderColor: 'var(--border-weak)' }}
              >
                <div
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border"
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    borderColor: 'var(--border-weak)',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  <Mail className="h-3.5 w-3.5" />
                </div>

                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="truncate text-sm"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {inv.email}
                  </span>
                  <span
                    className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-secondary)',
                      borderColor: 'var(--border-weak)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    Pending
                  </span>
                </div>

                <span
                  className="shrink-0 px-1 text-xs"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {inv.level === 'editor' ? 'Editor' : 'Viewer'}
                </span>

                {inv.token && (
                  <button
                    type="button"
                    onClick={() => handleCopyInviteLink(inv.id, inv.token!)}
                    className="rounded-md p-1 transition-colors hover:bg-[var(--bg-secondary)]"
                    style={{
                      color: isCopied
                        ? 'var(--teal-text)'
                        : 'var(--text-tertiary)',
                    }}
                    title={isCopied ? 'Copied!' : 'Copy invite link'}
                    aria-label={`Copy invite link for ${inv.email}`}
                  >
                    {isCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}

                {isConfirmingRevoke ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        revokeInvitation.mutate({
                          workspaceId,
                          invitationId: inv.id,
                        })
                      }
                      disabled={revokeInvitation.isPending}
                      className="rounded px-2 py-1 text-xs font-medium text-[var(--text-danger)] hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/30"
                    >
                      {revokeInvitation.isPending ? 'Revoking...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingRevokeId(null)}
                      disabled={revokeInvitation.isPending}
                      className="rounded px-2 py-1 text-xs"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingRevokeId(inv.id)}
                    disabled={revokeInvitation.isPending}
                    className="rounded-md p-1 transition-colors hover:bg-red-50 hover:text-[var(--text-danger)] disabled:opacity-50 dark:hover:bg-red-950/30"
                    style={{ color: 'var(--text-tertiary)' }}
                    title="Revoke invite"
                    aria-label={`Revoke invite for ${inv.email}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasInvitationsError && !hasCollaboratorQueryError && (
        <QueryErrorState
          variant="inline"
          error={invitationsError}
          resource="invitations"
          onRetry={() => refetchInvitations()}
          isRetrying={invitationsFetching}
          className="mt-2.5"
        />
      )}

      {revokeInvitation.error && (
        <p className="mt-1.5 text-xs text-[var(--text-danger)]" role="alert">
          {formatTrpcError(revokeInvitation.error)}
        </p>
      )}
    </div>
  );
}

// ── Copy share link section ───────────────────────────────────────────────

function CopyLinkSection({
  workspaceId,
  pageId,
}: {
  workspaceId: string;
  pageId: string;
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [expirationPreset, setExpirationPreset] =
    useState<ExpirationPreset>('');
  const [confirmDeleteLinkId, setConfirmDeleteLinkId] = useState<string | null>(
    null
  );

  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const {
    data: links,
    error: linksError,
    refetch: refetchLinks,
    isFetching: linksFetching,
  } = useQuery(
    trpc.sharing.listLinks.queryOptions(
      {
        workspaceId,
        pageId,
      },
      { meta: { resource: 'share_links' } }
    )
  );

  const hasLinksError = Boolean(linksError && links === undefined);

  const shareLinksList = useMemo(
    () => (links ?? []).filter((l) => l.mode === 'link'),
    [links]
  );

  const passwordTooShort = password.length > 0 && password.length < 10;

  const markCopied = (key: string) => {
    setCopiedId(key);
    setTimeout(() => {
      setCopiedId((current) => (current === key ? null : current));
    }, 2000);
  };

  const createLink = useMutation(
    trpc.sharing.createLink.mutationOptions({
      onSuccess: async (link) => {
        queryClient.invalidateQueries(trpc.sharing.listLinks.pathFilter());
        setPassword('');
        setExpirationPreset('');
        const url = `${getBaseUrl()}/pub/link/${link.token}`;
        if (await copyTextToClipboard(url)) {
          markCopied('primary');
        }
      },
    })
  );

  const deleteLink = useMutation(
    trpc.sharing.deleteLink.mutationOptions({
      onSuccess: () => {
        setConfirmDeleteLinkId(null);
        queryClient.invalidateQueries(trpc.sharing.listLinks.pathFilter());
      },
    })
  );

  const latestShareLink = shareLinksList[shareLinksList.length - 1];

  async function handlePrimaryCopyOrCreate() {
    if (passwordTooShort) return;
    const hasCustomOptions = password.length >= 10 || expirationPreset !== '';

    if (latestShareLink && !hasCustomOptions) {
      const url = `${getBaseUrl()}/pub/link/${latestShareLink.token}`;
      if (await copyTextToClipboard(url)) {
        markCopied('primary');
      }
      return;
    }

    createLink.mutate({
      workspaceId,
      pageId,
      mode: 'link',
      scope: 'page',
      ...(password.length >= 10 ? { password } : {}),
      ...(expirationPreset
        ? { expiresAt: computeExpiresAtIso(expirationPreset) }
        : {}),
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4
          className="flex items-center gap-1.5 text-sm font-medium"
          style={{ color: 'var(--text-primary)' }}
        >
          <Link2 className="h-4 w-4" />
          Share link
        </h4>
        {!hasLinksError && (
          <button
            type="button"
            onClick={() => void handlePrimaryCopyOrCreate()}
            disabled={createLink.isPending || passwordTooShort}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
            style={{
              backgroundColor:
                copiedId === 'primary'
                  ? 'var(--teal-text, #0d9488)'
                  : 'var(--accent)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            {createLink.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : copiedId === 'primary' ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy share link
              </>
            )}
          </button>
        )}
      </div>
      {hasLinksError ? (
        <QueryErrorState
          variant="inline"
          error={linksError}
          resource="share_links"
          onRetry={() => refetchLinks()}
          isRetrying={linksFetching}
          className="mt-2.5"
        />
      ) : (
        <>
          <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            Anyone with a share link can view this page
          </p>

          {/* Optional password & expiration controls */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <FormField
              layout="compact"
              label={
                <>
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Optional password
                </>
              }
              labelClassName="flex items-center gap-1 font-normal"
              error={
                passwordTooShort
                  ? 'Password must be at least 10 characters'
                  : undefined
              }
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 10 characters"
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1"
                  style={{
                    borderColor: 'var(--border-mid)',
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                  }}
                />
              )}
            </FormField>

            <FormField
              layout="compact"
              label={
                <>
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Expiration
                </>
              }
              labelClassName="flex items-center gap-1 font-normal"
            >
              {(controlProps) => (
                <div className="relative">
                  <select
                    {...controlProps}
                    value={expirationPreset}
                    onChange={(e) =>
                      setExpirationPreset(e.target.value as ExpirationPreset)
                    }
                    className="w-full appearance-none rounded-md border px-2.5 py-1.5 pr-7 text-xs focus:outline-none focus:ring-1"
                    style={{
                      borderColor: 'var(--border-mid)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">No expiration</option>
                    <option value="24h">24 hours</option>
                    <option value="7d">7 days</option>
                    <option value="30d">30 days</option>
                  </select>
                  <ChevronDown
                    aria-hidden="true"
                    className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2"
                    style={{ color: 'var(--text-tertiary)' }}
                  />
                </div>
              )}
            </FormField>
          </div>

          {(password.length >= 10 || expirationPreset !== '') && (
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => void handlePrimaryCopyOrCreate()}
                disabled={createLink.isPending || passwordTooShort}
                className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-secondary)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-mid)',
                  color: 'var(--text-primary)',
                }}
              >
                Create protected link
              </button>
            </div>
          )}

          {createLink.error && (
            <p className="mt-1.5 text-xs text-[var(--error-text)]">
              {formatTrpcError(createLink.error)}
            </p>
          )}

          {/* Active share links list */}
          {shareLinksList.length > 0 && (
            <div className="mt-3 space-y-1.5">
              <p
                className="text-xs font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Active share links ({shareLinksList.length})
              </p>
              {shareLinksList.map((link) => {
                const url = `${getBaseUrl()}/pub/link/${link.token}`;
                const isCopied = copiedId === link.id;
                const isConfirming = confirmDeleteLinkId === link.id;
                const expired =
                  link.expiresAt && new Date(link.expiresAt) < new Date();
                return (
                  <div
                    key={link.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                    style={{
                      borderColor: 'var(--border-weak)',
                      backgroundColor: 'var(--bg-secondary)',
                    }}
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span
                        className="truncate text-xs font-medium"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {link.createdAt
                          ? `Share link · Created ${formatShortDate(link.createdAt)}`
                          : 'Share link'}
                      </span>
                      {link.hasPassword && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--purple-bg)',
                            color: 'var(--purple-text)',
                          }}
                        >
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          Password
                        </span>
                      )}
                      {link.expiresAt && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--bg-primary)',
                            color: expired
                              ? 'var(--danger-text)'
                              : 'var(--text-tertiary)',
                          }}
                        >
                          <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                          {expired
                            ? 'Expired'
                            : `Expires ${formatShortDate(link.expiresAt)}`}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          if (await copyTextToClipboard(url)) {
                            markCopied(link.id);
                          }
                        }}
                        aria-label="Copy share link"
                        title="Copy share link"
                        className="rounded p-1 hover:bg-[var(--bg-primary)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {isCopied ? (
                          <Check
                            className="h-3.5 w-3.5"
                            style={{ color: 'var(--teal-text)' }}
                          />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              deleteLink.mutate({
                                workspaceId,
                                linkId: link.id,
                              })
                            }
                            disabled={deleteLink.isPending}
                            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--danger-text)] hover:bg-[var(--danger-bg-subtle)] disabled:opacity-50"
                          >
                            {deleteLink.isPending ? 'Removing...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteLinkId(null)}
                            className="px-1 py-0.5 text-[11px]"
                            style={{ color: 'var(--text-tertiary)' }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteLinkId(link.id)}
                          aria-label="Delete share link"
                          title="Delete share link"
                          className="rounded p-1 hover:bg-[var(--danger-bg-subtle)] hover:text-[var(--danger-text)]"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Make public tab ───────────────────────────────────────────────────────

function MakePublicSection({
  workspaceId,
  pageId,
  pagePath,
  spaceSlug,
  workspaceSlug,
}: {
  workspaceId: string;
  pageId: string;
  pagePath: string;
  spaceSlug: string;
  workspaceSlug: string;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);

  const {
    data: links,
    isLoading: linksLoading,
    error: linksError,
    refetch: refetchLinks,
    isFetching: linksFetching,
  } = useQuery(
    trpc.sharing.listLinks.queryOptions(
      { workspaceId, pageId },
      { meta: { resource: 'share_links' } }
    )
  );

  const hasLinksError = Boolean(linksError && links === undefined);

  const createLink = useMutation(
    trpc.sharing.createLink.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.sharing.listLinks.pathFilter());
      },
    })
  );

  const deleteLink = useMutation(
    trpc.sharing.deleteLink.mutationOptions({
      onSuccess: () => {
        setConfirmUnpublish(false);
        queryClient.invalidateQueries(trpc.sharing.listLinks.pathFilter());
      },
    })
  );

  const publishedLink = links?.find((l) => l.mode === 'published');
  const isPublished = Boolean(publishedLink);
  const publicUrl = `${getBaseUrl()}/pub/${workspaceSlug}/${spaceSlug}/${pagePath}`;

  function handlePublish() {
    createLink.mutate({
      workspaceId,
      pageId,
      mode: 'published',
      scope: 'page',
      allowIndexing: true,
    });
  }

  function handleUnpublish() {
    if (publishedLink) {
      deleteLink.mutate({ workspaceId, linkId: publishedLink.id });
    }
  }

  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (await copyTextToClipboard(publicUrl)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div>
      {linksLoading ? (
        <div className="flex justify-center py-4">
          <Loader2
            className="h-4 w-4 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
      ) : hasLinksError ? (
        <QueryErrorState
          variant="inline"
          error={linksError}
          resource="share_links"
          onRetry={() => refetchLinks()}
          isRetrying={linksFetching}
        />
      ) : isPublished ? (
        <div>
          <div
            className="flex items-center gap-2 px-3 py-2"
            style={{
              backgroundColor: 'var(--teal-bg)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            <Globe className="h-4 w-4" style={{ color: 'var(--teal-text)' }} />
            <span
              className="text-sm font-medium"
              style={{ color: 'var(--teal-text)' }}
            >
              This page is published
            </span>
          </div>

          <div
            className="mt-3 flex items-center gap-2 px-3 py-2"
            style={{
              border: '1px solid var(--border-weak)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-secondary)',
            }}
          >
            <p
              className="min-w-0 flex-1 truncate font-mono text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              {publicUrl}
            </p>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="rounded-md p-1 transition-colors hover:text-[var(--text-secondary)]"
              style={{ color: 'var(--text-tertiary)' }}
              title="Copy URL"
              aria-label="Copy public URL"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[var(--success-text)]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {confirmUnpublish ? (
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={handleUnpublish}
                disabled={deleteLink.isPending}
                className="flex-1 rounded-md bg-[var(--danger)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--danger-hover)] disabled:opacity-50"
              >
                {deleteLink.isPending ? 'Unpublishing...' : 'Confirm unpublish'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmUnpublish(false)}
                disabled={deleteLink.isPending}
                className="rounded-md border px-4 py-2 text-sm"
                style={{
                  borderColor: 'var(--border-mid)',
                  color: 'var(--text-secondary)',
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmUnpublish(true)}
              disabled={deleteLink.isPending}
              className="mt-4 w-full px-4 py-2 text-sm font-medium text-[var(--danger-text)] transition-colors hover:bg-[var(--danger-bg-subtle)] disabled:opacity-50"
              style={{
                border: '1px solid var(--danger-border)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              Unpublish
            </button>
          )}
        </div>
      ) : (
        <div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Publish this page to make it accessible at a public URL. Anyone on
            the internet will be able to view it.
          </p>

          <div
            className="mt-3 px-3 py-2"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-weak)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            <p
              className="break-all font-mono text-xs"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {publicUrl}
            </p>
          </div>

          <button
            type="button"
            onClick={handlePublish}
            disabled={createLink.isPending}
            className="mt-4 w-full px-4 py-2 text-sm font-medium text-white transition-colors disabled:opacity-50"
            style={{
              backgroundColor: 'var(--accent)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            {createLink.isPending ? (
              <span className="flex items-center justify-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Publishing...
              </span>
            ) : (
              'Publish'
            )}
          </button>

          {createLink.error && (
            <p className="mt-1 text-xs text-[var(--error-text)]">
              {formatTrpcError(createLink.error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

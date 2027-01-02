'use client';

import { useId, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Mail,
  RefreshCw,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/cn';
import { formatTrpcError } from '@/lib/format-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import { FormField } from '@/components/ui/form-field';
import { QueryErrorState } from '@/components/ui/query-error-state';
import {
  AdminOnlyNotice,
  useSettingsWorkspace,
} from '../_components/settings-context';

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
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

export default function MembersSettingsPage() {
  const { workspace, workspaceSlug, isAdmin } = useSettingsWorkspace();

  useDocumentTitle(['Members', 'Settings', workspace.name]);

  if (!isAdmin) {
    return (
      <AdminOnlyNotice
        workspaceSlug={workspaceSlug}
        description="Only workspace owners and admins can manage workspace members."
      />
    );
  }

  return (
    <div>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          Members
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Invite teammates, adjust workspace roles, and manage pending
          invitations.
        </p>
      </header>

      <MembersSection
        workspaceId={workspace.id}
        currentUserId={workspace.currentUserId}
        currentUserRole={workspace.role}
      />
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
  const {
    data: members,
    isLoading,
    error: membersError,
    refetch: refetchMembers,
    isFetching: membersFetching,
  } = trpc.workspace.members.useQuery(
    {
      workspaceId,
    },
    { meta: { resource: 'members' } }
  );
  const {
    data: invitations,
    error: invitationsError,
    refetch: refetchInvitations,
    isFetching: invitationsFetching,
  } = trpc.workspace.listInvitations.useQuery(
    {
      workspaceId,
    },
    { meta: { resource: 'invitations' } }
  );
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
    <section className="mt-6 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-[var(--text-primary)]">
          Workspace members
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
      ) : membersError && members === undefined ? (
        <QueryErrorState
          variant="inline"
          error={membersError}
          resource="members"
          onRetry={() => refetchMembers()}
          isRetrying={membersFetching}
          className="mt-4"
        />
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
                        className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-secondary)] hover:text-red-600"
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

      {invitationsError && invitations === undefined ? (
        <div className="mt-6 border-t border-[var(--border-weak)] pt-4">
          <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
            <Mail className="h-3.5 w-3.5" />
            Pending invitations
          </h3>
          <QueryErrorState
            variant="inline"
            error={invitationsError}
            resource="invitations"
            onRetry={() => refetchInvitations()}
            isRetrying={invitationsFetching}
            className="mt-3"
          />
        </div>
      ) : (
        invitations &&
        invitations.length > 0 && (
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
        )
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
            className="mt-3 rounded-md border border-amber-300 bg-[var(--amber-bg)] p-3 text-xs text-[var(--amber-text)]"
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

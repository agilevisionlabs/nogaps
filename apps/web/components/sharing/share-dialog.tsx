'use client';

import { useState, useMemo } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { FormField } from '@/components/ui/form-field';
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
} from 'lucide-react';

interface ShareDialogProps {
  workspaceId: string;
  pageId: string;
  pagePath: string;
  spaceSlug: string;
  workspaceSlug: string;
  canPublish?: boolean;
}

type Tab = 'share' | 'public';
type ExpirationPreset = '' | '24h' | '7d' | '30d';

function getBaseUrl(): string {
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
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
          className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
          style={{
            color: 'var(--text-secondary)',
          }}
        >
          <Share2 className="h-4 w-4" />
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
                  pageId={pageId}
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
  pageId,
}: {
  workspaceId: string;
  pageId: string;
}) {
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<'editor' | 'viewer'>(
    'viewer'
  );
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<string | null>(
    null
  );

  const utils = trpc.useUtils();

  const { data: members } = trpc.workspace.members.useQuery({ workspaceId });
  const { data: permissions, isLoading: permissionsLoading } =
    trpc.sharing.listPagePermissions.useQuery({ workspaceId, pageId });

  const addPermission = trpc.sharing.addPagePermission.useMutation({
    onSuccess: () => {
      utils.sharing.listPagePermissions.invalidate();
      setSelectedUserId('');
    },
  });

  const removePermission = trpc.sharing.removePagePermission.useMutation({
    onSuccess: () => {
      setConfirmingRemoveId(null);
      utils.sharing.listPagePermissions.invalidate();
    },
  });

  // Filter out members who already have page-level access
  const existingUserIds = useMemo(
    () => new Set(permissions?.map((p) => p.userId) ?? []),
    [permissions]
  );

  const availableMembers = useMemo(
    () => (members ?? []).filter((m) => !existingUserIds.has(m.id)),
    [members, existingUserIds]
  );

  function handleAdd() {
    if (!selectedUserId) return;
    addPermission.mutate({
      workspaceId,
      pageId,
      userId: selectedUserId,
      level: selectedRole,
    });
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

      {/* Add member form */}
      {availableMembers.length > 0 && (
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
        <p className="mt-1 text-xs text-[var(--text-danger)]">
          {formatTrpcError(addPermission.error)}
        </p>
      )}

      {/* Existing permissions */}
      {permissionsLoading && (
        <div className="flex justify-center py-3">
          <Loader2
            className="h-4 w-4 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
      )}

      {permissions && permissions.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {permissions.map((perm) => {
            const label = perm.name || perm.email;
            const isConfirming = confirmingRemoveId === perm.id;
            return (
              <div
                key={perm.id}
                className="flex flex-wrap items-center gap-2 px-3 py-1.5"
                style={{
                  border: '1px solid var(--border-weak)',
                  borderRadius: 'var(--radius-md)',
                }}
              >
                {perm.avatarUrl ? (
                  <img
                    src={perm.avatarUrl}
                    alt=""
                    className="h-5 w-5 rounded-full"
                  />
                ) : (
                  <div
                    className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-tertiary)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {label?.[0]?.toUpperCase() ?? '?'}
                  </div>
                )}
                <span
                  className="min-w-0 flex-1 truncate text-sm"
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
                      className="rounded px-2 py-1 text-xs font-medium text-[var(--text-danger)] hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/30"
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
                    className="rounded-md p-1 transition-colors hover:bg-red-50 hover:text-[var(--text-danger)] disabled:opacity-50 dark:hover:bg-red-950/30"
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
        </div>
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

  const utils = trpc.useUtils();

  const { data: links } = trpc.sharing.listLinks.useQuery({
    workspaceId,
    pageId,
  });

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

  const createLink = trpc.sharing.createLink.useMutation({
    onSuccess: async (link) => {
      utils.sharing.listLinks.invalidate();
      setPassword('');
      setExpirationPreset('');
      const url = `${getBaseUrl()}/pub/link/${link.token}`;
      if (await copyTextToClipboard(url)) {
        markCopied('primary');
      }
    },
  });

  const deleteLink = trpc.sharing.deleteLink.useMutation({
    onSuccess: () => {
      setConfirmDeleteLinkId(null);
      utils.sharing.listLinks.invalidate();
    },
  });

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
      </div>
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
        <p className="mt-1.5 text-xs text-[var(--text-danger)]">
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
                    className="truncate font-mono text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    /pub/link/{link.token.slice(0, 10)}…
                  </span>
                  {link.hasPassword && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: 'var(--purple-bg)',
                        color: 'var(--purple-text)',
                      }}
                    >
                      <Lock className="h-2.5 w-2.5" />
                      Password
                    </span>
                  )}
                  {link.expiresAt && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        color: expired
                          ? 'var(--text-danger)'
                          : 'var(--text-tertiary)',
                      }}
                    >
                      <Clock className="h-2.5 w-2.5" />
                      {expired
                        ? 'Expired'
                        : `Exp ${new Date(link.expiresAt).toLocaleDateString()}`}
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
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-danger)] hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/30"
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
                      className="rounded p-1 hover:bg-red-50 hover:text-[var(--text-danger)] dark:hover:bg-red-950/30"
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
  const utils = trpc.useUtils();
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);

  const { data: links, isLoading: linksLoading } =
    trpc.sharing.listLinks.useQuery({ workspaceId, pageId });

  const createLink = trpc.sharing.createLink.useMutation({
    onSuccess: () => {
      utils.sharing.listLinks.invalidate();
    },
  });

  const deleteLink = trpc.sharing.deleteLink.useMutation({
    onSuccess: () => {
      setConfirmUnpublish(false);
      utils.sharing.listLinks.invalidate();
    },
  });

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
                <Check className="h-3.5 w-3.5 text-green-600" />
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
                className="flex-1 rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: '#dc2626' }}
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
              className="mt-4 w-full px-4 py-2 text-sm font-medium text-[var(--text-danger)] hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/30"
              style={{
                border: '1px solid var(--border-mid)',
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
            <p className="mt-1 text-xs text-[var(--text-danger)]">
              {formatTrpcError(createLink.error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

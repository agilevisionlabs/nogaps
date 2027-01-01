'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';
import { useDocumentTitle } from '@/lib/use-document-title';
import { FormField } from '@/components/ui/form-field';
import {
  Loader2,
  ChevronRight,
  Webhook,
  Plus,
  Copy,
  Check,
  Trash2,
  Send,
  ToggleLeft,
  ToggleRight,
  KeyRound,
  History,
} from 'lucide-react';

const EVENT_LABELS: Record<string, string> = {
  'page.created': 'Page created',
  'page.updated': 'Page updated',
  'page.deleted': 'Page deleted',
  'page.restored': 'Page restored',
  'page.published': 'Page published',
  'page.unpublished': 'Page unpublished',
  'comment.created': 'Comment created',
  'comment.resolved': 'Comment resolved',
  'comment.deleted': 'Comment deleted',
  'space.created': 'Space created',
  'space.updated': 'Space updated',
  'space.deleted': 'Space deleted',
  'member.invited': 'Member invited',
  'member.joined': 'Member joined',
  'share_link.created': 'Share link created',
};

const ALL_EVENTS = Object.keys(EVENT_LABELS);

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

function validateHttpsWebhookUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Enter a webhook URL.';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid https:// webhook URL.';
  }
  if (parsed.protocol !== 'https:') {
    return 'Webhook URL must use https://.';
  }
  if (!parsed.hostname) {
    return 'Webhook URL must include a hostname.';
  }
  return null;
}

export default function WebhooksSettingsPage() {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery({ slug: workspaceSlug });

  useDocumentTitle(['Webhooks', 'Settings', workspace?.name]);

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
  if (!isAdmin) {
    const isGuest = workspace.role === 'guest';
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Access denied
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Only workspace owners and admins can manage webhooks.
          </p>
          <Link
            href={isGuest ? `/${workspaceSlug}` : `/${workspaceSlug}/settings`}
            className="mt-4 inline-block text-sm font-medium text-[var(--text-primary)] underline"
          >
            {isGuest ? 'Back to workspace' : 'Back to settings'}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-secondary)]">
        <Link
          href={`/${workspaceSlug}`}
          className="truncate hover:text-[var(--text-primary)]"
        >
          {workspace.name}
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <Link
          href={`/${workspaceSlug}/settings`}
          className="hover:text-[var(--text-primary)]"
        >
          Settings
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <span className="text-[var(--text-primary)]">Webhooks</span>
      </nav>

      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        Webhooks
      </h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Receive real-time notifications when events happen in your workspace.
      </p>

      <CreateEndpointForm workspaceId={workspace.id} />
      <EndpointsList workspaceId={workspace.id} />
    </div>
  );
}

function CreateEndpointForm({ workspaceId }: { workspaceId: string }) {
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    ...ALL_EVENTS,
  ]);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const utils = trpc.useUtils();

  const create = trpc.webhooks.create.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: (data) => {
      setCreatedSecret(data.signingSecret);
      setUrl('');
      setDescription('');
      setUrlError(null);
      setSelectedEvents([...ALL_EVENTS]);
      utils.webhooks.list.invalidate();
    },
  });

  function toggleEvent(event: string) {
    setSelectedEvents((prev) =>
      prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event]
    );
  }

  const allSelected = selectedEvents.length === ALL_EVENTS.length;

  function toggleAllEvents() {
    if (allSelected) {
      setSelectedEvents([]);
    } else {
      setSelectedEvents([...ALL_EVENTS]);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validationErr = validateHttpsWebhookUrl(url);
    if (validationErr) {
      setUrlError(validationErr);
      return;
    }
    if (selectedEvents.length === 0) return;
    setUrlError(null);
    create.mutate({
      workspaceId,
      url: url.trim(),
      events: selectedEvents,
      description: description.trim() || undefined,
    });
  }

  async function copySecret() {
    if (!createdSecret) return;
    const ok = await copyTextToClipboard(createdSecret);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const isDisabled =
    create.isPending || !url.trim() || selectedEvents.length === 0;
  const disabledTitle = !url.trim()
    ? 'Enter an https:// webhook URL'
    : selectedEvents.length === 0
      ? 'Select at least one event'
      : undefined;

  return (
    <div className="mt-6">
      {createdSecret && (
        <div className="mb-4 rounded-lg border border-green-300 bg-green-50 p-4 dark:border-green-900/60 dark:bg-green-950/30">
          <p className="text-sm font-medium text-green-800 dark:text-green-300">
            Webhook created. Copy the signing secret — it won&apos;t be shown
            again.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-primary)] px-3 py-2">
              <code className="whitespace-nowrap font-mono text-xs text-green-900 dark:text-green-200">
                {createdSecret}
              </code>
            </div>
            <button
              type="button"
              onClick={copySecret}
              aria-label="Copy webhook signing secret"
              className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-md border border-green-300 px-2.5 py-1.5 text-xs font-medium text-green-800 hover:bg-green-100 sm:self-auto dark:border-green-800 dark:text-green-300 dark:hover:bg-green-900/40"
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
            onClick={() => setCreatedSecret(null)}
            className="mt-2 text-xs text-green-700 hover:text-green-900 dark:text-green-300"
          >
            Dismiss
          </button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5"
      >
        <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <Plus className="h-4 w-4 text-[var(--text-secondary)]" />
          Create Webhook Endpoint
        </h2>

        <div className="mt-3 space-y-3">
          <FormField
            label="Webhook URL"
            required
            hint={
              <>
                Must use <code className="font-mono">https://</code>.
              </>
            }
            error={
              urlError ?? (create.error ? formatTrpcError(create.error) : null)
            }
          >
            {(controlProps) => (
              <input
                {...controlProps}
                type="url"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="https://example.com/webhooks/nogaps"
                className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
              />
            )}
          </FormField>

          <FormField label="Description (optional)">
            {(controlProps) => (
              <input
                {...controlProps}
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Production Slack notifications"
                maxLength={200}
                className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
              />
            )}
          </FormField>

          <fieldset className="min-w-0 border-0 p-0">
            <legend className="float-left text-xs font-medium text-[var(--text-secondary)]">
              Events ({selectedEvents.length}/{ALL_EVENTS.length})
            </legend>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={toggleAllEvents}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {allSelected ? 'Deselect all' : 'Select all'}
              </button>
            </div>
            <div className="clear-both mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {ALL_EVENTS.map((event) => (
                <label
                  key={event}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                >
                  <input
                    type="checkbox"
                    checked={selectedEvents.includes(event)}
                    onChange={() => toggleEvent(event)}
                    className="rounded border-[var(--border-mid)]"
                  />
                  {EVENT_LABELS[event] ?? event}
                </label>
              ))}
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={isDisabled}
            title={disabledTitle}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {create.isPending && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            Create Webhook
          </button>
        </div>
      </form>
    </div>
  );
}

function EndpointsList({ workspaceId }: { workspaceId: string }) {
  const { data: endpoints, isLoading } = trpc.webhooks.list.useQuery({
    workspaceId,
  });
  const utils = trpc.useUtils();
  const [confirmAction, setConfirmAction] = useState<{
    endpointId: string;
    action: 'delete' | 'rotate';
  } | null>(null);
  const [openDeliveries, setOpenDeliveries] = useState<Record<string, boolean>>(
    {}
  );
  const [rotatedSecrets, setRotatedSecrets] = useState<Record<string, string>>(
    {}
  );
  const [copiedEndpointId, setCopiedEndpointId] = useState<string | null>(null);
  const [pendingTestEndpointIds, setPendingTestEndpointIds] = useState<
    Set<string>
  >(() => new Set());

  const toggle = trpc.webhooks.update.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => utils.webhooks.list.invalidate(),
  });
  const deleteEndpoint = trpc.webhooks.delete.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      setConfirmAction(null);
      utils.webhooks.list.invalidate();
    },
  });
  const rotateSecret = trpc.webhooks.rotateSecret.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: (data, variables) => {
      setConfirmAction(null);
      setRotatedSecrets((prev) => ({
        ...prev,
        [variables.endpointId]: data.signing_secret,
      }));
    },
  });
  const test = trpc.webhooks.test.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onMutate: (variables) => {
      setPendingTestEndpointIds((prev) => {
        const next = new Set(prev);
        next.add(variables.endpointId);
        return next;
      });
    },
    onSuccess: (_data, variables) => {
      utils.webhooks.listDeliveries.invalidate({
        workspaceId,
        endpointId: variables.endpointId,
      });
      toast.success({
        title: 'Test webhook sent',
        description: 'Check Deliveries to inspect the response.',
      });
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Webhook test failed',
        description: formatTrpcError(
          error,
          'Could not send test webhook. Check the endpoint URL and try again.'
        ),
        action: {
          label: 'Retry',
          onClick: () => test.mutate(variables),
        },
      });
    },
    onSettled: (_data, _error, variables) => {
      setPendingTestEndpointIds((prev) => {
        if (!prev.has(variables.endpointId)) return prev;
        const next = new Set(prev);
        next.delete(variables.endpointId);
        return next;
      });
    },
  });

  if (isLoading) {
    return (
      <div className="mt-6 flex justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (!endpoints || endpoints.length === 0) {
    return (
      <div className="mt-6 rounded-lg border border-dashed border-[var(--border-mid)] p-8 text-center">
        <Webhook className="mx-auto h-8 w-8 text-[var(--text-tertiary)]" />
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          No webhook endpoints yet.
        </p>
      </div>
    );
  }

  async function handleCopyRotatedSecret(endpointId: string, secret: string) {
    const ok = await copyTextToClipboard(secret);
    if (ok) {
      setCopiedEndpointId(endpointId);
      setTimeout(() => setCopiedEndpointId(null), 2000);
    }
  }

  return (
    <section className="mt-6 space-y-3">
      {(toggle.error ||
        deleteEndpoint.error ||
        rotateSecret.error ||
        test.error) && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(
            toggle.error ??
              deleteEndpoint.error ??
              rotateSecret.error ??
              test.error
          )}
        </p>
      )}

      {endpoints.map((ep) => {
        const isConfirmingDelete =
          confirmAction?.endpointId === ep.id &&
          confirmAction.action === 'delete';
        const isConfirmingRotate =
          confirmAction?.endpointId === ep.id &&
          confirmAction.action === 'rotate';
        const showDeliveries = Boolean(openDeliveries[ep.id]);
        const newSecret = rotatedSecrets[ep.id];
        const isTestingEndpoint = pendingTestEndpointIds.has(ep.id);

        return (
          <div
            key={ep.id}
            className="min-w-0 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <code className="block break-all text-sm font-medium text-[var(--text-primary)]">
                  {ep.url}
                </code>
                {ep.description && (
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {ep.description}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-1">
                  {(ep.events as string[]).map((event) => (
                    <span
                      key={event}
                      className="rounded bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                    >
                      {event}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    ep.enabled
                      ? 'bg-[var(--teal-bg)] text-[var(--teal-text)]'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                  }`}
                >
                  {ep.enabled ? 'Active' : 'Disabled'}
                </span>
              </div>
            </div>

            {newSecret && (
              <div className="mt-3 rounded-md border border-green-300 bg-green-50 p-3 dark:border-green-900/60 dark:bg-green-950/30">
                <p className="text-xs font-medium text-green-800 dark:text-green-300">
                  Signing secret rotated. Copy it now — it won&apos;t be shown
                  again.
                </p>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-primary)] px-2.5 py-1.5">
                    <code className="whitespace-nowrap font-mono text-xs text-green-900 dark:text-green-200">
                      {newSecret}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyRotatedSecret(ep.id, newSecret)}
                    aria-label="Copy rotated signing secret"
                    className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-md border border-green-300 px-2 py-1 text-xs font-medium text-green-800 hover:bg-green-100 sm:self-auto dark:border-green-800 dark:text-green-300"
                  >
                    {copiedEndpointId === ep.id ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedEndpointId === ep.id ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setRotatedSecrets((prev) => {
                      const next = { ...prev };
                      delete next[ep.id];
                      return next;
                    })
                  }
                  className="mt-2 text-xs text-green-700 hover:text-green-900 dark:text-green-300"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-weak)] pt-3">
              <button
                type="button"
                onClick={() =>
                  toggle.mutate({
                    workspaceId,
                    endpointId: ep.id,
                    enabled: !ep.enabled,
                  })
                }
                disabled={toggle.isPending}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
              >
                {ep.enabled ? (
                  <ToggleRight className="h-3.5 w-3.5" />
                ) : (
                  <ToggleLeft className="h-3.5 w-3.5" />
                )}
                {ep.enabled ? 'Disable' : 'Enable'}
              </button>

              <button
                type="button"
                onClick={() => test.mutate({ workspaceId, endpointId: ep.id })}
                disabled={isTestingEndpoint}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
              >
                {isTestingEndpoint ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                Test
              </button>

              <button
                type="button"
                onClick={() =>
                  setOpenDeliveries((prev) => ({
                    ...prev,
                    [ep.id]: !prev[ep.id],
                  }))
                }
                aria-expanded={showDeliveries}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
              >
                <History className="h-3 w-3" />
                Deliveries
              </button>

              {isConfirmingRotate ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      rotateSecret.mutate({ workspaceId, endpointId: ep.id })
                    }
                    disabled={rotateSecret.isPending}
                    className="rounded-md bg-[var(--accent)] px-2 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Confirm rotate?
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({ endpointId: ep.id, action: 'rotate' })
                  }
                  disabled={rotateSecret.isPending}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
                >
                  <KeyRound className="h-3 w-3" />
                  Rotate secret
                </button>
              )}

              {isConfirmingDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      deleteEndpoint.mutate({ workspaceId, endpointId: ep.id })
                    }
                    disabled={deleteEndpoint.isPending}
                    className="rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Confirm delete?
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({ endpointId: ep.id, action: 'delete' })
                  }
                  disabled={deleteEndpoint.isPending}
                  className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              )}
            </div>

            {test.isSuccess && test.variables?.endpointId === ep.id && (
              <div
                className={`mt-2 rounded px-3 py-2 text-xs ${
                  test.data.success
                    ? 'bg-[var(--teal-bg)] text-[var(--teal-text)]'
                    : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {test.data.success
                  ? `Test delivered (HTTP ${test.data.status})`
                  : `Test failed: ${test.data.error ?? `HTTP ${test.data.status}`}`}
              </div>
            )}

            {showDeliveries && (
              <DeliveriesPanel workspaceId={workspaceId} endpointId={ep.id} />
            )}
          </div>
        );
      })}
    </section>
  );
}

function DeliveriesPanel({
  workspaceId,
  endpointId,
}: {
  workspaceId: string;
  endpointId: string;
}) {
  const {
    data: deliveries,
    isLoading,
    error,
  } = trpc.webhooks.listDeliveries.useQuery({
    workspaceId,
    endpointId,
    limit: 20,
  });

  return (
    <div className="mt-3 rounded-md border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-3">
      <h3 className="text-xs font-medium text-[var(--text-primary)]">
        Recent deliveries
      </h3>
      {isLoading ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading deliveries…
        </div>
      ) : error ? (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(error)}
        </p>
      ) : !deliveries || deliveries.length === 0 ? (
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          No deliveries recorded yet.
        </p>
      ) : (
        <div className="mt-2 w-full min-w-0 overflow-x-auto">
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-weak)] text-[var(--text-secondary)]">
                <th className="py-1.5 pr-3 font-medium">Event</th>
                <th className="py-1.5 pr-3 font-medium">Status</th>
                <th className="py-1.5 pr-3 font-medium">Attempt</th>
                <th className="py-1.5 font-medium">Delivered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-weak)]">
              {deliveries.map((d) => {
                const ok =
                  d.responseStatus !== null &&
                  d.responseStatus >= 200 &&
                  d.responseStatus < 300;
                return (
                  <tr key={d.id}>
                    <td className="py-1.5 pr-3 font-mono text-[var(--text-primary)]">
                      {d.eventType}
                    </td>
                    <td className="py-1.5 pr-3">
                      {ok ? (
                        <span className="rounded bg-[var(--teal-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--teal-text)]">
                          HTTP {d.responseStatus}
                        </span>
                      ) : (
                        <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
                          {d.responseStatus
                            ? `HTTP ${d.responseStatus}`
                            : d.errorMessage || 'Failed'}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-[var(--text-secondary)]">
                      #{d.attempt}
                    </td>
                    <td className="py-1.5 text-[var(--text-secondary)]">
                      {new Date(d.deliveredAt).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

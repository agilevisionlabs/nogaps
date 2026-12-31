'use client';

import { useId, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import { getSiteUrl } from '@/lib/site-url';
import { FormField } from '@/components/ui/form-field';
import {
  Loader2,
  ChevronRight,
  Key,
  Plus,
  Copy,
  Check,
  Ban,
  Trash2,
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
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

export default function ApiKeysSettingsPage() {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery({ slug: workspaceSlug });

  useDocumentTitle(['API Keys', 'Settings', workspace?.name]);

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
            Only workspace owners and admins can manage API keys.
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
        <span className="text-[var(--text-primary)]">API Keys</span>
      </nav>

      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        API Keys
      </h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Create API keys to access the nogaps REST API. Keys are shown once at
        creation.
      </p>

      <CreateKeyForm workspaceId={workspace.id} />
      <KeysList workspaceId={workspace.id} />
      <McpDocsSection />
    </div>
  );
}

function McpDocsSection() {
  const [copied, setCopied] = useState<string | null>(null);
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.protocol}//${window.location.host}`
      : getSiteUrl();
  const mcpUrl = `${baseUrl}/api/mcp`;

  const claudeCodeCmd = `claude mcp add --transport http nogaps "${mcpUrl}" --header "Authorization: Bearer YOUR_API_KEY"`;
  const cursorJson = JSON.stringify(
    {
      mcpServers: {
        nogaps: {
          url: mcpUrl,
          headers: { Authorization: 'Bearer YOUR_API_KEY' },
        },
      },
    },
    null,
    2
  );

  async function copy(value: string, key: string) {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    }
  }

  return (
    <section className="mt-10 min-w-0">
      <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
        MCP server
      </h2>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Connect AI agents (Claude Code, Cursor, Claude Desktop, etc.) to this
        workspace via the Model Context Protocol. Authentication uses the same
        API keys as the REST API.
      </p>

      <dl className="mt-5 space-y-4 text-sm">
        <div className="min-w-0">
          <dt className="font-medium text-[var(--text-primary)]">Endpoint</dt>
          <dd className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-secondary)] px-3 py-2">
              <code className="whitespace-nowrap font-mono text-xs text-[var(--text-primary)]">
                {mcpUrl}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copy(mcpUrl, 'url')}
              aria-label="Copy MCP endpoint URL"
              className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] sm:self-auto"
            >
              {copied === 'url' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === 'url' ? 'Copied' : 'Copy'}
            </button>
          </dd>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Streamable HTTP transport. Send{' '}
            <code className="rounded bg-[var(--bg-secondary)] px-1 font-mono text-[11px]">
              POST
            </code>{' '}
            requests with JSON-RPC payloads.
          </p>
        </div>

        <div className="min-w-0">
          <dt className="font-medium text-[var(--text-primary)]">
            Authentication
          </dt>
          <dd className="mt-1 break-words text-[var(--text-secondary)]">
            Add the header{' '}
            <code className="inline-block max-w-full overflow-x-auto rounded bg-[var(--bg-secondary)] px-1.5 py-0.5 align-bottom font-mono text-xs text-[var(--text-primary)]">
              Authorization: Bearer &lt;API_KEY&gt;
            </code>
            . Create a key above. The key inherits the role of the user that
            created it.
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="font-medium text-[var(--text-primary)]">
            Available tools
          </dt>
          <dd className="mt-2 grid gap-2 text-xs">
            <ToolRow
              name="get_workspace_info"
              desc="Confirm which workspace the connection is bound to."
            />
            <ToolRow name="list_spaces" desc="List spaces in the workspace." />
            <ToolRow
              name="list_pages"
              desc="List pages, optionally filtered by space or parent."
            />
            <ToolRow
              name="get_page"
              desc="Fetch one page with full markdown content."
            />
            <ToolRow
              name="create_page / update_page / delete_page"
              desc="CRUD operations. Writes go through the workspace storage backend (Git or S3) and emit page.* webhooks."
            />
            <ToolRow
              name="search_pages"
              desc="Full-text search across the workspace, ranked by relevance."
            />
            <ToolRow
              name="page_head / page_tail / page_section"
              desc="Read a slice of a page by line range without loading the whole document."
            />
            <ToolRow
              name="page_grep"
              desc="Regex or literal line search inside a page, with surrounding context."
            />
            <ToolRow
              name="page_search"
              desc="Substring search returning character offsets and line numbers."
            />
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="font-medium text-[var(--text-primary)]">
            Connect from Claude Code
          </dt>
          <dd className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-secondary)] px-3 py-2">
              <code className="whitespace-nowrap font-mono text-xs text-[var(--text-primary)]">
                {claudeCodeCmd}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copy(claudeCodeCmd, 'cli')}
              aria-label="Copy Claude Code CLI command"
              className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] sm:self-auto"
            >
              {copied === 'cli' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === 'cli' ? 'Copied' : 'Copy'}
            </button>
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="font-medium text-[var(--text-primary)]">
            Connect from Cursor / Claude Desktop
          </dt>
          <dd className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-secondary)] p-3">
              <pre className="font-mono text-xs text-[var(--text-primary)]">
                {cursorJson}
              </pre>
            </div>
            <button
              type="button"
              onClick={() => copy(cursorJson, 'json')}
              aria-label="Copy Cursor JSON configuration"
              className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
              {copied === 'json' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === 'json' ? 'Copied' : 'Copy'}
            </button>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function ToolRow({ name, desc }: { name: string; desc: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-[var(--border-weak)] bg-[var(--bg-secondary)] px-3 py-2 sm:flex-row sm:items-start sm:gap-3">
      <code className="shrink-0 break-all font-mono text-xs text-[var(--text-primary)]">
        {name}
      </code>
      <span className="min-w-0 text-[var(--text-secondary)]">{desc}</span>
    </div>
  );
}

function CreateKeyForm({ workspaceId }: { workspaceId: string }) {
  const [name, setName] = useState('');
  const [expiresAt, setExpiresAt] = useState<string>('never');
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const utils = trpc.useUtils();

  const create = trpc.apiKeys.create.useMutation({
    onSuccess: (data) => {
      setCreatedKey(data.raw);
      setName('');
      utils.apiKeys.list.invalidate();
    },
  });

  function getExpiresAtDate(): string | null {
    if (expiresAt === 'never') return null;
    const days = parseInt(expiresAt, 10);
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    create.mutate({
      workspaceId,
      name: name.trim(),
      expiresAt: getExpiresAtDate(),
    });
  }

  async function copyKey() {
    if (!createdKey) return;
    const ok = await copyTextToClipboard(createdKey);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const createErrorId = useId();
  const isDisabled = create.isPending || !name.trim();

  return (
    <div className="mt-6">
      {createdKey && (
        <div className="mb-4 rounded-lg border border-green-300 bg-green-50 p-4 dark:border-green-900/60 dark:bg-green-950/30">
          <p className="text-sm font-medium text-green-800 dark:text-green-300">
            API key created. Copy it now — it won&apos;t be shown again.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full min-w-0 flex-1 overflow-x-auto rounded bg-[var(--bg-primary)] px-3 py-2">
              <code className="whitespace-nowrap font-mono text-xs text-green-900 dark:text-green-200">
                {createdKey}
              </code>
            </div>
            <button
              type="button"
              onClick={copyKey}
              aria-label="Copy new API key"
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
            onClick={() => setCreatedKey(null)}
            className="mt-2 text-xs text-green-700 hover:text-green-900 dark:text-green-300"
          >
            Dismiss
          </button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5"
      >
        <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <Plus className="h-4 w-4 text-[var(--text-secondary)]" />
          Create API Key
        </h2>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
          <FormField
            label="API key name"
            layout="inline"
            required
            className="flex-1"
            invalid={Boolean(create.error)}
            describedBy={create.error ? createErrorId : undefined}
          >
            {(controlProps) => (
              <input
                {...controlProps}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. CI/CD pipeline"
                maxLength={100}
                className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
              />
            )}
          </FormField>
          <FormField label="Expiration" layout="inline">
            {(controlProps) => (
              <select
                {...controlProps}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-2 py-1.5 text-sm text-[var(--text-primary)]"
              >
                <option value="never">Never expires</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
              </select>
            )}
          </FormField>
          <button
            type="submit"
            disabled={isDisabled}
            title={!name.trim() ? 'Enter a name for the API key' : undefined}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {create.isPending && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            Create
          </button>
        </div>
        {create.error && (
          <p
            id={createErrorId}
            role="alert"
            className="mt-2 text-xs text-red-600 dark:text-red-400"
          >
            {formatTrpcError(create.error)}
          </p>
        )}
      </form>
    </div>
  );
}

function KeysList({ workspaceId }: { workspaceId: string }) {
  const { data: keys, isLoading } = trpc.apiKeys.list.useQuery({ workspaceId });
  const utils = trpc.useUtils();
  const [hideRevoked, setHideRevoked] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    keyId: string;
    action: 'revoke' | 'delete';
  } | null>(null);

  const revoke = trpc.apiKeys.revoke.useMutation({
    onSuccess: () => {
      setConfirmAction(null);
      utils.apiKeys.list.invalidate();
    },
  });

  const deleteKey = trpc.apiKeys.delete.useMutation({
    onSuccess: () => {
      setConfirmAction(null);
      utils.apiKeys.list.invalidate();
    },
  });

  if (isLoading) {
    return (
      <div className="mt-6 flex justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (!keys || keys.length === 0) {
    return (
      <div className="mt-6 rounded-lg border border-dashed border-[var(--border-mid)] p-8 text-center">
        <Key className="mx-auto h-8 w-8 text-[var(--text-tertiary)]" />
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          No API keys yet.
        </p>
      </div>
    );
  }

  const revokedCount = keys.filter((k) => Boolean(k.revokedAt)).length;
  const visibleKeys = hideRevoked ? keys.filter((k) => !k.revokedAt) : keys;

  function getStatus(key: NonNullable<typeof keys>[0]) {
    if (key.revokedAt)
      return {
        label: 'Revoked',
        color: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
      };
    if (key.expiresAt && new Date(key.expiresAt) < new Date())
      return {
        label: 'Expired',
        color: 'bg-[var(--amber-bg)] text-[var(--amber-text)]',
      };
    return {
      label: 'Active',
      color: 'bg-[var(--teal-bg)] text-[var(--teal-text)]',
    };
  }

  return (
    <section className="mt-6 space-y-3">
      {revokedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={hideRevoked}
              onChange={(e) => setHideRevoked(e.target.checked)}
              className="rounded border-[var(--border-mid)]"
            />
            Hide revoked ({revokedCount})
          </label>
        </div>
      )}

      {(revoke.error || deleteKey.error) && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(revoke.error ?? deleteKey.error)}
        </p>
      )}

      {visibleKeys.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--border-mid)] p-6 text-center">
          <p className="text-sm text-[var(--text-secondary)]">
            All API keys are currently revoked.
          </p>
        </div>
      ) : (
        <div className="w-full min-w-0 overflow-x-auto rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)]">
          <table className="w-full min-w-[540px] text-sm">
            <thead className="border-b border-[var(--border-weak)] bg-[var(--bg-secondary)]">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-[var(--text-secondary)]">
                  Name
                </th>
                <th className="px-4 py-2 text-left font-medium text-[var(--text-secondary)]">
                  Prefix
                </th>
                <th className="px-4 py-2 text-left font-medium text-[var(--text-secondary)]">
                  Status
                </th>
                <th className="px-4 py-2 text-left font-medium text-[var(--text-secondary)]">
                  Last used
                </th>
                <th className="px-4 py-2 text-right font-medium text-[var(--text-secondary)]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-weak)]">
              {visibleKeys.map((key) => {
                const status = getStatus(key);
                const isConfirmingRevoke =
                  confirmAction?.keyId === key.id &&
                  confirmAction.action === 'revoke';
                const isConfirmingDelete =
                  confirmAction?.keyId === key.id &&
                  confirmAction.action === 'delete';

                return (
                  <tr key={key.id}>
                    <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                      {key.name}
                    </td>
                    <td className="px-4 py-3">
                      <code className="rounded bg-[var(--bg-secondary)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-secondary)]">
                        {key.keyPrefix}...
                      </code>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.color}`}
                      >
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      {key.lastUsedAt
                        ? new Date(key.lastUsedAt).toLocaleDateString()
                        : 'Never'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!key.revokedAt ? (
                        isConfirmingRevoke ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                revoke.mutate({ workspaceId, keyId: key.id })
                              }
                              disabled={revoke.isPending}
                              className="rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              Confirm revoke?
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
                              setConfirmAction({
                                keyId: key.id,
                                action: 'revoke',
                              })
                            }
                            disabled={revoke.isPending}
                            className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                          >
                            <Ban className="h-3 w-3" />
                            Revoke
                          </button>
                        )
                      ) : isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              deleteKey.mutate({ workspaceId, keyId: key.id })
                            }
                            disabled={deleteKey.isPending}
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
                            setConfirmAction({
                              keyId: key.id,
                              action: 'delete',
                            })
                          }
                          disabled={deleteKey.isPending}
                          className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

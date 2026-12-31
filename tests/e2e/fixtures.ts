import { createRequire } from 'node:module';
import path from 'node:path';
import {
  test as base,
  expect,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

const storageRequire = createRequire(
  path.resolve(process.cwd(), 'packages/storage/package.json')
);
const webRequire = createRequire(
  path.resolve(process.cwd(), 'apps/web/package.json')
);

const { S3Client, HeadBucketCommand, ListObjectsV2Command, GetObjectCommand } =
  storageRequire('@aws-sdk/client-s3') as typeof import('@aws-sdk/client-s3');
const { unzipSync } = webRequire('fflate') as typeof import('fflate');

export const TEST_EMAIL = process.env.E2E_USER_EMAIL ?? 'owner@demo.local';
export const TEST_WORKSPACE_SLUG =
  process.env.E2E_WORKSPACE_SLUG ?? 'demo-workspace';
export const TEST_SPACE_SLUG = process.env.E2E_SPACE_SLUG ?? 'examples';

export interface SeedWorkspaceInput {
  name?: string;
  slug?: string;
  storageBackend?: 'git' | 's3';
  ownerEmail?: string;
  members?: Array<{
    email: string;
    name?: string;
    role: 'owner' | 'admin' | 'member' | 'guest';
  }>;
  spaces?: Array<{
    name: string;
    slug: string;
    visibility?: 'open' | 'private';
    members?: Array<{ email: string; role: 'editor' | 'viewer' }>;
  }>;
  pages?: Array<{
    spaceSlug: string;
    title: string;
    content?: string;
    deleted?: boolean;
    permissions?: Array<{ email: string; level: 'editor' | 'viewer' }>;
  }>;
  pagePermissions?: Array<{
    pageId: string;
    email: string;
    level: 'editor' | 'viewer';
  }>;
}

export interface SeededWorkspaceResponse {
  workspace: {
    id: string;
    name: string;
    slug: string;
    storageBackend: string;
    s3Prefix: string | null;
    gitRepoPath: string | null;
  };
  users: Record<string, { id: string; email: string; name: string | null }>;
  spaces: Record<
    string,
    {
      id: string;
      name: string;
      slug: string;
      visibility: string;
      gitPath: string;
    }
  >;
  pages: Array<{
    id: string;
    spaceId: string;
    filePath: string;
    title: string;
    deletedAt: string | null;
  }>;
}

export async function seedTestWorkspace(
  request: APIRequestContext,
  input: SeedWorkspaceInput
): Promise<SeededWorkspaceResponse> {
  const res = await request.post('/api/dev/test-workspace', {
    data: input,
  });
  if (!res.ok()) {
    throw new Error(
      `seedTestWorkspace failed (${res.status()}): ${await res.text()}`
    );
  }
  return (await res.json()) as SeededWorkspaceResponse;
}

export async function loginAs(
  request: APIRequestContext,
  email: string
): Promise<{ userId: string }> {
  const res = await request.post('/api/dev/login', {
    data: { email },
  });
  if (!res.ok()) {
    throw new Error(
      `dev login failed (${res.status()}) for ${email}. Make sure ALLOW_E2E_LOGIN=true and NODE_ENV!=production. body=${await res.text()}`
    );
  }
  return (await res.json()) as { userId: string };
}

async function devLogin(page: Page) {
  let response = await page.request.post('/api/dev/login', {
    data: { email: TEST_EMAIL },
  });
  if (response.status() === 404) {
    // Auto-seed the default demo-workspace on fresh local DBs so existing
    // markdown-roundtrip and markdown-shortcuts specs work out of the box.
    await seedTestWorkspace(page.request, {
      name: 'Demo Workspace',
      slug: TEST_WORKSPACE_SLUG,
      storageBackend: 'git',
      ownerEmail: TEST_EMAIL,
      spaces: [
        {
          name: 'Examples',
          slug: TEST_SPACE_SLUG,
          visibility: 'open',
        },
      ],
    });
    response = await page.request.post('/api/dev/login', {
      data: { email: TEST_EMAIL },
    });
  } else {
    // Ensure default workspace & space also exist if user already existed
    const check = await page.request.get(
      `/api/dev/test-workspace?slug=${encodeURIComponent(TEST_WORKSPACE_SLUG)}`
    );
    if (check.status() === 404) {
      await seedTestWorkspace(page.request, {
        name: 'Demo Workspace',
        slug: TEST_WORKSPACE_SLUG,
        storageBackend: 'git',
        ownerEmail: TEST_EMAIL,
        spaces: [
          {
            name: 'Examples',
            slug: TEST_SPACE_SLUG,
            visibility: 'open',
          },
        ],
      });
    }
  }
  if (!response.ok()) {
    throw new Error(
      `dev login failed (${response.status()}). Make sure ALLOW_E2E_LOGIN=true and NODE_ENV!=production. body=${await response.text()}`
    );
  }
}

export async function trpcQuery<T = unknown>(
  request: APIRequestContext,
  procedure: string,
  input?: unknown
): Promise<{
  status: number;
  data?: T;
  error?: { code?: string; message?: string; httpStatus?: number };
}> {
  const qs =
    input !== undefined
      ? `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`
      : '';
  const res = await request.get(`/api/trpc/${procedure}${qs}`);
  const body = (await res.json().catch(() => null)) as {
    result?: { data?: { json?: T } };
    error?: {
      message?: string;
      data?: { code?: string; httpStatus?: number };
      json?: {
        message?: string;
        data?: { code?: string; httpStatus?: number };
      };
    };
  } | null;
  if (!res.ok()) {
    const errObj = body?.error?.json ?? body?.error;
    return {
      status: res.status(),
      error: {
        code: errObj?.data?.code,
        httpStatus: errObj?.data?.httpStatus,
        message: errObj?.message,
      },
    };
  }
  return { status: res.status(), data: body?.result?.data?.json };
}

export async function trpcMutation<T = unknown>(
  request: APIRequestContext,
  procedure: string,
  input?: unknown,
  headers?: Record<string, string>
): Promise<{
  status: number;
  data?: T;
  error?: { code?: string; message?: string; httpStatus?: number };
}> {
  const res = await request.post(`/api/trpc/${procedure}`, {
    data: { json: input ?? {} },
    headers,
  });
  const body = (await res.json().catch(() => null)) as {
    result?: { data?: { json?: T } };
    error?: {
      message?: string;
      data?: { code?: string; httpStatus?: number };
      json?: {
        message?: string;
        data?: { code?: string; httpStatus?: number };
      };
    };
  } | null;
  if (!res.ok()) {
    const errObj = body?.error?.json ?? body?.error;
    return {
      status: res.status(),
      error: {
        code: errObj?.data?.code,
        httpStatus: errObj?.data?.httpStatus,
        message: errObj?.message,
      },
    };
  }
  return { status: res.status(), data: body?.result?.data?.json };
}

export async function createApiKeyForWorkspace(
  request: APIRequestContext,
  workspaceId: string,
  name: string
): Promise<{ id: string; raw: string; prefix: string }> {
  const res = await trpcMutation<{ id: string; raw: string; prefix: string }>(
    request,
    'apiKeys.create',
    { workspaceId, name }
  );
  if (!res.data) {
    throw new Error(
      `Failed to create API key (${res.status}): ${res.error?.message}`
    );
  }
  return res.data;
}

export async function mcpCallTool(
  request: APIRequestContext,
  bearerToken: string,
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<{
  status: number;
  isError?: boolean;
  text?: string;
  json?: unknown;
}> {
  const res = await request.post('/api/mcp', {
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    },
    data: {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args,
      },
    },
  });

  const rawText = await res.text();
  if (!res.ok()) {
    return { status: res.status(), text: rawText };
  }

  // Handle either application/json or text/event-stream ("data: {...}")
  let payload: {
    result?: {
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
    };
    error?: { message?: string };
  } | null = null;

  try {
    payload = JSON.parse(rawText);
  } catch {
    const dataLine = rawText.split('\n').find((l) => l.startsWith('data: '));
    if (dataLine) {
      payload = JSON.parse(dataLine.slice('data: '.length));
    }
  }

  const text = payload?.result?.content?.[0]?.text ?? payload?.error?.message;
  let parsedJson: unknown;
  if (text) {
    try {
      parsedJson = JSON.parse(text);
    } catch {
      parsedJson = undefined;
    }
  }
  return {
    status: res.status(),
    isError: Boolean(payload?.result?.isError || payload?.error),
    text,
    json: parsedJson,
  };
}

export function createE2ES3Client() {
  const endpoint = process.env.S3_ENDPOINT ?? 'https://127.0.0.1:9297';
  const region = process.env.S3_REGION ?? 'us-east-1';
  const accessKeyId = process.env.S3_ACCESS_KEY ?? 'EMULATORC2161C4EB9FC';
  const secretAccessKey =
    process.env.S3_SECRET_KEY ?? 'DC7E23139AE1E47641EFCD6C4041CB1622BEEE99';
  const bucket = process.env.S3_BUCKET ?? 'nogaps-e2e';

  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });

  return {
    client,
    bucket,
    async headBucket() {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    },
    async listKeys(prefix: string): Promise<string[]> {
      const res = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix })
      );
      return (res.Contents ?? [])
        .map((c) => c.Key)
        .filter((k): k is string => Boolean(k));
    },
    async getObjectText(key: string): Promise<string> {
      const res = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      );
      return (await res.Body?.transformToString('utf-8')) ?? '';
    },
  };
}

export async function parseZipEntries(buffer: Buffer): Promise<string[]> {
  const files = unzipSync(new Uint8Array(buffer));
  return Object.keys(files).filter((name) => !name.endsWith('/'));
}

export interface TestPage {
  id: string;
  url: string;
}

async function createTestPage(
  page: Page,
  title: string,
  content = ''
): Promise<TestPage> {
  const res = await page.request.post('/api/dev/test-page', {
    data: {
      workspaceSlug: TEST_WORKSPACE_SLUG,
      spaceSlug: TEST_SPACE_SLUG,
      title,
      content,
    },
  });
  if (!res.ok()) {
    throw new Error(
      `create test page failed (${res.status()}): ${await res.text()}`
    );
  }
  return (await res.json()) as TestPage;
}

async function fetchTestPageRaw(page: Page, id: string): Promise<string> {
  const res = await page.request.get(`/api/dev/test-page?id=${id}`);
  if (!res.ok()) {
    throw new Error(
      `fetch test page raw failed (${res.status()}): ${await res.text()}`
    );
  }
  const data = (await res.json()) as { raw: string };
  return data.raw;
}

export const test = base.extend<{
  authedPage: Page;
  createPage: (title: string, content?: string) => Promise<TestPage>;
  getPageRaw: (id: string) => Promise<string>;
}>({
  authedPage: async ({ page }, use) => {
    await devLogin(page);
    await use(page);
  },
  createPage: async ({ page }, use) => {
    await use((title: string, content = '') =>
      createTestPage(page, title, content)
    );
  },
  getPageRaw: async ({ page }, use) => {
    await use((id: string) => fetchTestPageRaw(page, id));
  },
});

/**
 * Returns the Milkdown editable element (ProseMirror contenteditable).
 * Waits until the editor mounts.
 */
export async function getEditor(page: Page) {
  const editor = page.locator('.milkdown .ProseMirror').first();
  await editor.waitFor({ state: 'visible' });
  return editor;
}

/**
 * Click into the editor and type fresh content. Clears any pre-existing content.
 */
export async function typeIntoEditor(page: Page, text: string) {
  const editor = await getEditor(page);
  await editor.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(text, { delay: 10 });
  return editor;
}

export { expect };

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';

import {
  HocuspocusWsProvider,
  type CollabConnectionStatus,
} from '@/components/editor/collab-provider';

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];

  public readonly url: string;
  public binaryType = 'arraybuffer';
  public readyState = FakeWebSocket.CONNECTING;
  public sentPayloads: Uint8Array[] = [];

  public onopen: (() => void) | null = null;
  public onmessage: ((event: MessageEvent) => void) | null = null;
  public onerror: (() => void) | null = null;
  public onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  public send(data: Uint8Array): void {
    this.sentPayloads.push(data);
  }

  public close(code = 1000, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }

  public simulateOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  public simulateBinaryMessage(payload: Uint8Array): void {
    const buffer = payload.buffer.slice(
      payload.byteOffset,
      payload.byteOffset + payload.byteLength
    );
    this.onmessage?.({ data: buffer } as MessageEvent);
  }

  public simulateUnexpectedClose(code = 1006, reason = 'Network drop'): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function encodeAuthenticatedMessage(docName: string): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, docName);
  encoding.writeVarUint(enc, 2); // MessageType.Auth
  encoding.writeVarUint(enc, 2); // AuthMessageType.Authenticated
  encoding.writeVarString(enc, 'read-write');
  return encoding.toUint8Array(enc);
}

function encodePermissionDeniedMessage(
  docName: string,
  reason: string
): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, docName);
  encoding.writeVarUint(enc, 2); // MessageType.Auth
  encoding.writeVarUint(enc, 1); // AuthMessageType.PermissionDenied
  encoding.writeVarString(enc, reason);
  return encoding.toUint8Array(enc);
}

function encodeSyncStep2Message(docName: string): Uint8Array {
  const serverDoc = new Y.Doc();
  const enc = encoding.createEncoder();
  encoding.writeVarString(enc, docName);
  encoding.writeVarUint(enc, 0); // MessageType.Sync
  syncProtocol.writeSyncStep2(enc, serverDoc);
  serverDoc.destroy();
  return encoding.toUint8Array(enc);
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
  FakeWebSocket.instances = [];
});

describe('HocuspocusWsProvider status transitions and manual reconnect', () => {
  it('emits auth_error and invokes onAuthError when /api/collab/auth returns 401 or 403', async () => {
    for (const statusCode of [401, 403]) {
      const statuses: CollabConnectionStatus[] = [];
      const authErrors: string[] = [];

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: statusCode === 401 ? 'Unauthorized' : 'Forbidden',
          }),
          {
            status: statusCode,
            headers: { 'Content-Type': 'application/json' },
          }
        )) as typeof fetch;
      globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

      const provider = new HocuspocusWsProvider({
        url: 'ws://localhost:1234',
        workspaceId: 'ws-1',
        pagePath: 'docs/spec.md',
        onStatusChange: (status) => statuses.push(status),
        onAuthError: (msg) => authErrors.push(msg),
      });

      provider.connect();
      await flushMicrotasks();

      assert.equal(provider.getStatus(), 'auth_error');
      assert.deepEqual(statuses, ['auth_error']);
      assert.equal(authErrors.length, 1);
      assert.equal(
        authErrors[0],
        statusCode === 401 ? 'Unauthorized' : 'Forbidden'
      );
      assert.equal(FakeWebSocket.instances.length, 0);

      provider.destroy();
    }
  });

  it('recovers from auth_error when reconnect() is invoked after session renewal', async () => {
    const statuses: CollabConnectionStatus[] = [];
    const authErrors: string[] = [];
    let shouldFailAuth = true;

    globalThis.fetch = (async () => {
      if (shouldFailAuth) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          token: 'fresh-jwt',
          user: { id: 'user-1', name: 'Alex Rivera' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const provider = new HocuspocusWsProvider({
      url: 'ws://localhost:1234',
      workspaceId: 'ws-1',
      pagePath: 'docs/spec.md',
      onStatusChange: (status) => statuses.push(status),
      onAuthError: (msg) => authErrors.push(msg),
    });

    provider.connect();
    await flushMicrotasks();
    assert.equal(provider.getStatus(), 'auth_error');
    assert.equal(authErrors.length, 1);

    // Calling connect() while permissionDenied stays halted
    provider.connect();
    await flushMicrotasks();
    assert.equal(FakeWebSocket.instances.length, 0);

    // Session renewed; manual reconnect() clears permissionDenied and opens a fresh socket
    shouldFailAuth = false;
    provider.reconnect();
    await flushMicrotasks();

    assert.equal(FakeWebSocket.instances.length, 1);
    const socket = FakeWebSocket.instances[0]!;
    socket.simulateOpen();
    socket.simulateBinaryMessage(
      encodeAuthenticatedMessage(provider.documentName)
    );
    socket.simulateBinaryMessage(encodeSyncStep2Message(provider.documentName));

    assert.equal(provider.getStatus(), 'live');
    assert.deepEqual(statuses, ['auth_error', 'connecting', 'live']);

    provider.destroy();
  });

  it('emits auth_error when server sends PermissionDenied over the WebSocket', async () => {
    const statuses: CollabConnectionStatus[] = [];
    const authErrors: string[] = [];

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          token: 'jwt-1',
          user: { id: 'user-1', name: 'Alex Rivera' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const provider = new HocuspocusWsProvider({
      url: 'ws://localhost:1234',
      workspaceId: 'ws-1',
      pagePath: 'docs/spec.md',
      onStatusChange: (status) => statuses.push(status),
      onAuthError: (msg) => authErrors.push(msg),
    });

    provider.connect();
    await flushMicrotasks();

    const socket = FakeWebSocket.instances[0]!;
    socket.simulateOpen();
    socket.simulateBinaryMessage(
      encodePermissionDeniedMessage(provider.documentName, 'Access revoked')
    );

    assert.equal(provider.getStatus(), 'auth_error');
    assert.deepEqual(authErrors, ['Access revoked']);
    assert.ok(statuses.includes('auth_error'));

    provider.destroy();
  });

  it('emits reconnecting (not offline) during WebSocket disconnect backoff and non-auth failures', async () => {
    const statuses: CollabConnectionStatus[] = [];

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          token: 'jwt-1',
          user: { id: 'user-1', name: 'Alex Rivera' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const provider = new HocuspocusWsProvider({
      url: 'ws://localhost:1234',
      workspaceId: 'ws-1',
      pagePath: 'docs/spec.md',
      onStatusChange: (status) => statuses.push(status),
    });

    provider.connect();
    await flushMicrotasks();

    const socket = FakeWebSocket.instances[0]!;
    socket.simulateOpen();
    socket.simulateBinaryMessage(
      encodeAuthenticatedMessage(provider.documentName)
    );
    socket.simulateBinaryMessage(encodeSyncStep2Message(provider.documentName));
    assert.equal(provider.getStatus(), 'live');

    socket.simulateUnexpectedClose(1006, 'Wi-Fi dropped');
    assert.equal(provider.getStatus(), 'reconnecting');
    assert.ok(!statuses.includes('offline'));

    provider.destroy();
  });
});

describe('PageEditor unload guard and collab wiring contracts', () => {
  const repoRoot = path.resolve(process.cwd());

  it('removes synchronous XMLHttpRequest and guards beforeunload + unmount cleanup in page.tsx', async () => {
    const pageSource = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf8'
    );

    assert.equal(
      pageSource.includes('XMLHttpRequest'),
      false,
      'page.tsx must not use deprecated synchronous XMLHttpRequest'
    );
    assert.ok(
      pageSource.includes('keepalive: true'),
      'beforeunload must use fetch with keepalive: true'
    );
    assert.ok(
      pageSource.includes('event.preventDefault()') &&
        pageSource.includes("event.returnValue = ''"),
      'beforeunload must call event.preventDefault() and set event.returnValue'
    );
    assert.ok(
      pageSource.includes('pendingSaveRef.current !== null') &&
        pageSource.includes('inFlightPromiseRef.current !== null') &&
        pageSource.includes('saveErrorRef.current') &&
        pageSource.includes('!isOnlineRef.current'),
      'beforeunload must check pending, in-flight, failed, and offline save states'
    );
    assert.ok(
      pageSource.includes('onCollabAuthError={handleCollabAuthError}') &&
        pageSource.includes(
          'onCollabReconnectReady={handleCollabReconnectReady}'
        ),
      'PageEditor must wire onCollabAuthError and onCollabReconnectReady to MilkdownEditor'
    );
  });

  it('wires onAuthError and provider.reconnect() through MilkdownEditor', async () => {
    const editorSource = await fs.readFile(
      path.join(repoRoot, 'apps/web/components/editor/milkdown-editor.tsx'),
      'utf8'
    );

    assert.ok(editorSource.includes('onCollabAuthError?:'));
    assert.ok(editorSource.includes('onCollabReconnectReady?:'));
    assert.ok(editorSource.includes('onAuthError: (message) =>'));
    assert.ok(editorSource.includes('provider.reconnect()'));
  });
});

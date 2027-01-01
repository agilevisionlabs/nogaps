import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

export const REMOTE_ORIGIN = 'nogaps-hocuspocus-remote';

const MessageType = {
  Sync: 0,
  Awareness: 1,
  Auth: 2,
  QueryAwareness: 3,
  SyncReply: 4,
  SyncStatus: 8,
} as const;

const AuthMessageType = {
  Token: 0,
  PermissionDenied: 1,
  Authenticated: 2,
} as const;

const WS_RESET_CONNECTION_CODE = 4205;
const TOKEN_REFRESH_INTERVAL_MS = 12 * 60 * 1000;
const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 15000;

const COLLAB_COLORS = [
  '#7F77DD',
  '#0D9488',
  '#D97706',
  '#DC2626',
  '#2563EB',
  '#9333EA',
  '#059669',
  '#DB2777',
] as const;

export type CollabConnectionStatus =
  'connecting' | 'live' | 'reconnecting' | 'auth_error' | 'offline';

export interface CollabPeer {
  clientId: number;
  userId?: string;
  name: string;
  color: string;
  isSelf: boolean;
}

export interface HocuspocusWsProviderOptions {
  url: string;
  workspaceId: string;
  pagePath: string;
  onStatusChange?: (status: CollabConnectionStatus) => void;
  onPeersChange?: (peers: CollabPeer[]) => void;
  onSynced?: () => void;
  onDocReset?: () => void;
  onAuthError?: (message: string) => void;
}

function pickUserColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % COLLAB_COLORS.length;
  return COLLAB_COLORS[index] ?? COLLAB_COLORS[0];
}

class NonRetriableAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetriableAuthError';
  }
}

export class HocuspocusWsProvider {
  public readonly doc: Y.Doc;
  public readonly awareness: Awareness;
  public readonly documentName: string;

  private readonly options: HocuspocusWsProviderOptions;
  private ws: WebSocket | null = null;
  private status: CollabConnectionStatus = 'connecting';
  private authenticated = false;
  private hasSynced = false;
  private destroyed = false;
  private permissionDenied = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private tokenRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private connectInFlight = false;
  private connectGeneration = 0;
  private localUser: { id: string; name: string; color: string } | null = null;

  constructor(options: HocuspocusWsProviderOptions) {
    this.options = options;
    this.documentName = `${options.workspaceId}/${options.pagePath}`;
    this.doc = new Y.Doc();
    this.awareness = new Awareness(this.doc);

    this.doc.on('update', this.handleDocUpdate);
    this.awareness.on('update', this.handleAwarenessUpdate);
  }

  public getStatus(): CollabConnectionStatus {
    return this.status;
  }

  public getPeers(): CollabPeer[] {
    const peers: CollabPeer[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      const user = state?.user as
        { id?: unknown; name?: unknown; color?: unknown } | undefined;
      if (!user || typeof user.name !== 'string') return;
      peers.push({
        clientId,
        userId: typeof user.id === 'string' ? user.id : undefined,
        name: user.name,
        color:
          typeof user.color === 'string'
            ? user.color
            : pickUserColor(user.name),
        isSelf: clientId === this.doc.clientID,
      });
    });
    return peers;
  }

  public connect(): void {
    if (this.destroyed || this.permissionDenied || this.connectInFlight) {
      return;
    }
    this.clearReconnectTimer();
    void this.openConnection();
  }

  public reconnect(): void {
    if (this.destroyed) {
      return;
    }
    this.permissionDenied = false;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.clearTokenRefreshTimer();
    this.detachSocket(1000, 'Manual reconnect');
    this.connectGeneration += 1;
    this.connectInFlight = false;
    void this.openConnection();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cleanupTimers();

    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        removeAwarenessStates(this.awareness, [this.doc.clientID], 'local');
      }
    } catch {
      // Ignore cleanup errors during teardown
    }

    this.detachSocket(1000, 'Client disconnected');
    this.doc.off('update', this.handleDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    this.awareness.destroy();
    this.doc.destroy();
  }

  private setStatus(next: CollabConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.options.onStatusChange?.(next);
  }

  private emitPeers(): void {
    this.options.onPeersChange?.(this.getPeers());
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearTokenRefreshTimer(): void {
    if (this.tokenRefreshTimer !== null) {
      clearInterval(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
  }

  private cleanupTimers(): void {
    this.clearReconnectTimer();
    this.clearTokenRefreshTimer();
  }

  private detachSocket(closeCode?: number, closeReason?: string): void {
    const socket = this.ws;
    this.ws = null;
    this.authenticated = false;
    if (!socket) return;

    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;

    if (
      socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING
    ) {
      try {
        socket.close(closeCode, closeReason);
      } catch {
        // Ignore close errors
      }
    }
  }

  private async fetchAuthToken(): Promise<{
    token: string;
    user: { id: string; name: string };
  }> {
    const response = await fetch('/api/collab/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        workspaceId: this.options.workspaceId,
        pagePath: this.options.pagePath,
      }),
    });

    if (!response.ok) {
      let message = `Collaboration authentication failed (${response.status})`;
      try {
        const body = (await response.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        // Use fallback message
      }
      if (response.status === 401 || response.status === 403) {
        throw new NonRetriableAuthError(message);
      }
      throw new Error(message);
    }

    const data = (await response.json()) as {
      token: string;
      user: { id: string; name: string };
    };
    if (!data?.token || !data?.user?.id) {
      throw new Error('Invalid collaboration auth payload');
    }
    return data;
  }

  private async openConnection(): Promise<void> {
    if (this.destroyed || this.permissionDenied || this.connectInFlight) {
      return;
    }

    const generation = ++this.connectGeneration;
    this.connectInFlight = true;
    this.hasSynced = false;
    this.setStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      const { token, user } = await this.fetchAuthToken();
      if (
        this.destroyed ||
        this.permissionDenied ||
        generation !== this.connectGeneration
      ) {
        return;
      }

      this.localUser = {
        id: user.id,
        name: user.name || 'Collaborator',
        color: pickUserColor(user.id || user.name || 'Collaborator'),
      };

      this.detachSocket(1000, 'Reconnecting');

      const ws = new WebSocket(this.options.url);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        if (this.destroyed || this.ws !== ws) return;
        this.sendAuthToken(token);
        this.startTokenRefreshTimer();
      };

      ws.onmessage = (event: MessageEvent) => {
        if (this.destroyed || this.ws !== ws) return;
        if (event.data instanceof ArrayBuffer) {
          this.handleMessage(event.data);
        } else if (event.data instanceof Blob) {
          void event.data.arrayBuffer().then((buffer) => {
            if (!this.destroyed && this.ws === ws) {
              this.handleMessage(buffer);
            }
          });
        }
      };

      ws.onerror = () => {
        // Close handler handles status transition and reconnect scheduling
      };

      ws.onclose = (event: CloseEvent) => {
        if (this.ws === ws) {
          this.ws = null;
        }
        this.authenticated = false;
        this.clearTokenRefreshTimer();

        if (this.destroyed) return;

        if (event.code === WS_RESET_CONNECTION_CODE) {
          this.handleServerDocReset();
          return;
        }

        if (this.permissionDenied) {
          this.setStatus('auth_error');
          return;
        }

        this.setStatus('reconnecting');
        this.scheduleReconnect();
      };
    } catch (error) {
      if (this.destroyed || generation !== this.connectGeneration) return;
      if (error instanceof NonRetriableAuthError) {
        this.permissionDenied = true;
        this.setStatus('auth_error');
        this.options.onAuthError?.(error.message);
        return;
      }
      this.setStatus('reconnecting');
      this.scheduleReconnect();
    } finally {
      if (generation === this.connectGeneration) {
        this.connectInFlight = false;
      }
    }
  }

  private handleServerDocReset(): void {
    this.destroyed = true;
    this.cleanupTimers();
    this.detachSocket();
    this.doc.off('update', this.handleDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    this.awareness.destroy();
    this.doc.destroy();
    this.options.onDocReset?.();
  }

  private startTokenRefreshTimer(): void {
    this.clearTokenRefreshTimer();
    this.tokenRefreshTimer = setInterval(() => {
      if (this.destroyed || this.permissionDenied) {
        this.clearTokenRefreshTimer();
        return;
      }
      void this.refreshTokenOnActiveSocket();
    }, TOKEN_REFRESH_INTERVAL_MS);
  }

  private async refreshTokenOnActiveSocket(): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const { token } = await this.fetchAuthToken();
      if (!this.destroyed && this.ws?.readyState === WebSocket.OPEN) {
        this.sendAuthToken(token);
      }
    } catch (error) {
      if (error instanceof NonRetriableAuthError) {
        this.permissionDenied = true;
        this.setStatus('auth_error');
        this.options.onAuthError?.(error.message);
        this.detachSocket(1000, 'Unauthorized');
      }
    }
  }

  private scheduleReconnect(): void {
    if (
      this.destroyed ||
      this.permissionDenied ||
      this.reconnectTimer !== null
    ) {
      return;
    }
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempts),
      MAX_RECONNECT_DELAY_MS
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed && !this.permissionDenied) {
        void this.openConnection();
      }
    }, delay);
  }

  private sendRaw(payload: Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const data =
      payload.buffer instanceof ArrayBuffer
        ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
        : new Uint8Array(payload);
    this.ws.send(data);
  }

  private sendAuthToken(token: string): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarString(encoder, this.documentName);
    encoding.writeVarUint(encoder, MessageType.Auth);
    encoding.writeVarUint(encoder, AuthMessageType.Token);
    encoding.writeVarString(encoder, token);
    this.sendRaw(encoding.toUint8Array(encoder));
  }

  private sendLocalAwareness(clients: number[]): void {
    if (!this.authenticated || clients.length === 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarString(encoder, this.documentName);
    encoding.writeVarUint(encoder, MessageType.Awareness);
    encoding.writeVarUint8Array(
      encoder,
      encodeAwarenessUpdate(this.awareness, clients)
    );
    this.sendRaw(encoding.toUint8Array(encoder));
  }

  private sendQueryAwareness(): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarString(encoder, this.documentName);
    encoding.writeVarUint(encoder, MessageType.QueryAwareness);
    this.sendRaw(encoding.toUint8Array(encoder));
  }

  private handleMessage(buffer: ArrayBuffer): void {
    const decoder = decoding.createDecoder(new Uint8Array(buffer));
    const docName = decoding.readVarString(decoder);
    if (docName !== this.documentName) return;

    const messageType = decoding.readVarUint(decoder);

    switch (messageType) {
      case MessageType.Auth: {
        const authType = decoding.readVarUint(decoder);
        if (authType === AuthMessageType.Authenticated) {
          if (decoding.hasContent(decoder)) {
            decoding.readVarString(decoder); // scope (read-write / read-only)
          }
          this.authenticated = true;
          this.reconnectAttempts = 0;

          // Initiate Yjs sync step 1
          const syncEnc = encoding.createEncoder();
          encoding.writeVarString(syncEnc, this.documentName);
          encoding.writeVarUint(syncEnc, MessageType.Sync);
          syncProtocol.writeSyncStep1(syncEnc, this.doc);
          this.sendRaw(encoding.toUint8Array(syncEnc));

          // Publish local awareness & query remote awareness
          if (this.localUser) {
            this.awareness.setLocalStateField('user', this.localUser);
          }
          this.sendLocalAwareness([this.doc.clientID]);
          this.sendQueryAwareness();
          this.emitPeers();
        } else if (authType === AuthMessageType.PermissionDenied) {
          const reason = decoding.hasContent(decoder)
            ? decoding.readVarString(decoder)
            : 'Permission denied';
          this.authenticated = false;
          this.permissionDenied = true;
          this.setStatus('auth_error');
          this.options.onAuthError?.(reason);
          this.detachSocket(1000, 'Permission denied');
        }
        break;
      }

      case MessageType.Sync:
      case MessageType.SyncReply: {
        const replySyncEncoder = encoding.createEncoder();
        const syncMessageType = syncProtocol.readSyncMessage(
          decoder,
          replySyncEncoder,
          this.doc,
          REMOTE_ORIGIN
        );

        if (encoding.length(replySyncEncoder) > 0) {
          const outer = encoding.createEncoder();
          encoding.writeVarString(outer, this.documentName);
          encoding.writeVarUint(outer, MessageType.Sync);
          encoding.writeUint8Array(
            outer,
            encoding.toUint8Array(replySyncEncoder)
          );
          this.sendRaw(encoding.toUint8Array(outer));
        }

        if (
          syncMessageType === syncProtocol.messageYjsSyncStep2 &&
          !this.hasSynced
        ) {
          this.hasSynced = true;
          this.setStatus('live');
          this.options.onSynced?.();
        }
        break;
      }

      case MessageType.Awareness: {
        const update = decoding.readVarUint8Array(decoder);
        applyAwarenessUpdate(this.awareness, update, REMOTE_ORIGIN);
        this.emitPeers();
        break;
      }

      case MessageType.QueryAwareness: {
        if (this.awareness.getLocalState() !== null) {
          this.sendLocalAwareness([this.doc.clientID]);
        }
        break;
      }

      case MessageType.SyncStatus: {
        // Optional server sync status acknowledgment
        break;
      }

      default:
        break;
    }
  }

  private readonly handleDocUpdate = (
    update: Uint8Array,
    origin: unknown
  ): void => {
    if (
      origin === REMOTE_ORIGIN ||
      !this.authenticated ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    const encoder = encoding.createEncoder();
    encoding.writeVarString(encoder, this.documentName);
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeUpdate(encoder, update);
    this.sendRaw(encoding.toUint8Array(encoder));
  };

  private readonly handleAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ): void => {
    this.emitPeers();

    if (
      origin === REMOTE_ORIGIN ||
      !this.authenticated ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    const changedClients = [
      ...changes.added,
      ...changes.updated,
      ...changes.removed,
    ];
    this.sendLocalAwareness(changedClients);
  };
}

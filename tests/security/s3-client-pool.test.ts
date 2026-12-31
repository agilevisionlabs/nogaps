import './_env';

import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { S3Client } from '@aws-sdk/client-s3';

import {
  S3Backend,
  createStorageBackend,
  destroySharedS3Clients,
} from '../../packages/storage/src/index';

const BASE_OPTS = {
  prefix: 'ws-a',
  bucket: 'nogaps-test-bucket',
  endpoint: 'http://127.0.0.1:19000',
  accessKey: 'TESTACCESSKEY',
  secretKey: 'super-secret-key-do-not-leak',
  region: 'us-east-1',
};

function getClient(backend: unknown): S3Client {
  return (backend as { client: S3Client }).client;
}

interface LocalS3Emulator {
  endpoint: string;
  objects: Map<string, Buffer>;
  getConnectionCount(): number;
  resetConnectionCount(): void;
  close(): Promise<void>;
}

async function startLocalS3Emulator(): Promise<LocalS3Emulator> {
  const objects = new Map<string, Buffer>();
  let connectionCount = 0;

  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(
      (req.url ?? '/').split('?')[0] ?? '/'
    ).replace(/^\/+/, '');

    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        objects.set(urlPath, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"local-etag"' });
        res.end();
      });
      return;
    }

    if (req.method === 'GET') {
      const data = objects.get(urlPath);
      if (!data) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        res.end(
          '<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>'
        );
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(data.length),
        ETag: '"local-etag"',
      });
      res.end(data);
      return;
    }

    if (req.method === 'HEAD') {
      const exists = objects.has(urlPath);
      res.writeHead(exists ? 200 : 404);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  server.on('connection', () => {
    connectionCount++;
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local S3 emulator');
  }

  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    objects,
    getConnectionCount: () => connectionCount,
    resetConnectionCount: () => {
      connectionCount = 0;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('S3Backend shared S3Client pool', () => {
  afterEach(() => {
    destroySharedS3Clients();
  });

  it('reuses one S3Client for identical endpoint, region, and credentials across buckets and prefixes', () => {
    const a = new S3Backend(BASE_OPTS);
    const b = new S3Backend({
      ...BASE_OPTS,
      prefix: 'ws-b',
      bucket: 'other-bucket',
    });
    const c = createStorageBackend({
      type: 's3',
      ...BASE_OPTS,
      prefix: 'ws-c',
      region: '',
    });

    assert.strictEqual(getClient(a), getClient(b));
    assert.strictEqual(getClient(a), getClient(c));
  });

  it('allocates distinct S3Client instances when endpoint, region, or credentials differ', () => {
    const base = new S3Backend(BASE_OPTS);
    const diffEndpoint = new S3Backend({
      ...BASE_OPTS,
      endpoint: 'http://127.0.0.1:19001',
    });
    const diffRegion = new S3Backend({
      ...BASE_OPTS,
      region: 'eu-west-1',
    });
    const diffAccessKey = new S3Backend({
      ...BASE_OPTS,
      accessKey: 'OTHERACCESSKEY',
    });
    const diffSecretKey = new S3Backend({
      ...BASE_OPTS,
      secretKey: 'different-secret-key',
    });

    const clients = new Set([
      getClient(base),
      getClient(diffEndpoint),
      getClient(diffRegion),
      getClient(diffAccessKey),
      getClient(diffSecretKey),
    ]);
    assert.equal(clients.size, 5);
  });

  it('does not store raw secretKey in pool map keys', () => {
    new S3Backend(BASE_OPTS);
    const pool = (
      globalThis as unknown as {
        __nogapsSharedS3Clients__?: Map<string, S3Client>;
      }
    ).__nogapsSharedS3Clients__;
    assert.ok(pool instanceof Map);
    assert.equal(pool.size, 1);
    for (const key of pool.keys()) {
      assert.equal(key.includes(BASE_OPTS.secretKey), false);
    }
  });

  it('supports optional injected S3Client without pooling or destroying it on destroySharedS3Clients()', () => {
    const customClient = new S3Client({ region: 'us-east-1' });
    let destroyCalled = false;
    const origDestroy = customClient.destroy.bind(customClient);
    customClient.destroy = () => {
      destroyCalled = true;
      origDestroy();
    };

    try {
      const injected = new S3Backend({
        ...BASE_OPTS,
        client: customClient,
      });
      const pooled = new S3Backend(BASE_OPTS);

      assert.strictEqual(getClient(injected), customClient);
      assert.notStrictEqual(getClient(pooled), customClient);

      destroySharedS3Clients();
      assert.equal(destroyCalled, false);
    } finally {
      origDestroy();
    }
  });

  it('destroySharedS3Clients() destroys every pooled client and clears the pool', () => {
    const first = new S3Backend(BASE_OPTS);
    const firstClient = getClient(first);

    let destroyed = false;
    const origDestroy = firstClient.destroy.bind(firstClient);
    firstClient.destroy = () => {
      destroyed = true;
      origDestroy();
    };

    destroySharedS3Clients();
    assert.equal(destroyed, true);

    const second = new S3Backend(BASE_OPTS);
    assert.notStrictEqual(getClient(second), firstClient);
  });

  it('caps the shared pool at 16 entries and evicts + destroys the oldest entry', () => {
    const created: S3Client[] = [];
    const destroyedIndices: number[] = [];

    for (let i = 0; i < 16; i++) {
      const backend = new S3Backend({
        ...BASE_OPTS,
        endpoint: `http://127.0.0.1:${20000 + i}`,
      });
      const client = getClient(backend);
      const origDestroy = client.destroy.bind(client);
      const idx = i;
      client.destroy = () => {
        destroyedIndices.push(idx);
        origDestroy();
      };
      created.push(client);
    }

    assert.deepEqual(destroyedIndices, []);

    // Adding a 17th unique config evicts entry 0
    const seventeenth = new S3Backend({
      ...BASE_OPTS,
      endpoint: 'http://127.0.0.1:20016',
    });
    assert.deepEqual(destroyedIndices, [0]);
    assert.notStrictEqual(getClient(seventeenth), created[0]);

    // Entry 1 is still cached and reused
    const reusedSecond = new S3Backend({
      ...BASE_OPTS,
      endpoint: 'http://127.0.0.1:20001',
    });
    assert.strictEqual(getClient(reusedSecond), created[1]);
  });

  it('preserves workspace basePrefix isolation when multiple S3Backends share one S3Client', async () => {
    const emulator = await startLocalS3Emulator();
    try {
      const opts = {
        bucket: 'nogaps-iso',
        endpoint: emulator.endpoint,
        accessKey: 'ISOACCESS',
        secretKey: 'ISOSECRET',
        region: 'us-east-1',
      };
      const wsA = new S3Backend({ ...opts, prefix: 'workspace-a' });
      const wsB = new S3Backend({ ...opts, prefix: 'workspace-b' });

      assert.strictEqual(getClient(wsA), getClient(wsB));

      const meta = {
        authorId: 'u1',
        authorName: 'Tester',
        authorEmail: 'test@example.com',
        message: 'write',
      };
      await wsA.writeFile('notes/secret.md', Buffer.from('from-A'), meta);
      await wsB.writeFile('notes/secret.md', Buffer.from('from-B'), meta);

      assert.equal(
        (await wsA.readFile('notes/secret.md')).toString('utf-8'),
        'from-A'
      );
      assert.equal(
        (await wsB.readFile('notes/secret.md')).toString('utf-8'),
        'from-B'
      );
    } finally {
      destroySharedS3Clients();
      await emulator.close();
    }
  });

  it('reuses a single S3Client and keep-alive TCP connection across 100 consecutive createStorageBackend + readFile calls', async () => {
    const emulator = await startLocalS3Emulator();
    try {
      const payload = Buffer.from('# Benchmark Page\n\nPooled S3Client!\n');
      emulator.objects.set('nogaps-bench/bench-ws/docs/page.md', payload);

      const cfg = {
        type: 's3' as const,
        prefix: 'bench-ws',
        bucket: 'nogaps-bench',
        endpoint: emulator.endpoint,
        accessKey: 'BENCHACCESS',
        secretKey: 'BENCHSECRET',
        region: 'us-east-1',
      };

      const pooledClients = new Set<S3Client>();
      emulator.resetConnectionCount();
      const start = performance.now();
      for (let i = 0; i < 100; i++) {
        const backend = createStorageBackend(cfg);
        pooledClients.add(getClient(backend));
        const content = await backend.readFile('docs/page.md');
        assert.equal(content.toString('utf-8'), payload.toString('utf-8'));
      }
      const pooledMs = performance.now() - start;
      const pooledConnections = emulator.getConnectionCount();

      assert.equal(pooledClients.size, 1);
      assert.ok(
        pooledConnections <= 2,
        `Expected keep-alive reuse (<=2 TCP connections), got ${pooledConnections}`
      );
      assert.ok(
        pooledMs < 5000,
        `Expected 100 pooled readFile calls to finish quickly, took ${pooledMs.toFixed(2)}ms`
      );
    } finally {
      destroySharedS3Clients();
      await emulator.close();
    }
  });
});

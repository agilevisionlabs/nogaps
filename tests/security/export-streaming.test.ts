import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  DEFAULT_EXPORT_CONCURRENCY,
  ExportByteLimitError,
  MAX_EXPORT_BYTES,
  MAX_EXPORT_FILES,
  buildHierarchicalExportPlan,
  createExportZipResponse,
  createStreamingExportZip,
  sumAttachmentBytes,
  type ExportPlanEntry,
} from '../../apps/web/server/export-utils';

const webRequire = createRequire(
  path.resolve(process.cwd(), 'apps/web/package.json')
);
const { unzipSync } = webRequire('fflate') as typeof import('fflate');

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function drainStream(
  stream: ReadableStream<Uint8Array>
): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

describe('Streaming ZIP export helper', () => {
  it('streams a valid ZIP with identical hierarchical entry paths, contents, and HTTP headers', async () => {
    const plan = buildHierarchicalExportPlan({
      spaces: [{ id: 's1', gitPath: 'docs' }],
      pages: [
        {
          id: 'p1',
          spaceId: 's1',
          parentPageId: null,
          filePath: 'docs/guide.md',
        },
        {
          id: 'p2',
          spaceId: 's1',
          parentPageId: 'p1',
          filePath: 'docs/install.md',
        },
        {
          id: 'p3',
          spaceId: 's1',
          parentPageId: null,
          filePath: 'docs/empty.md',
        },
      ],
      attachments: [
        {
          pageId: 'p2',
          filePath: 'docs/.attachments/p2/diagram.png',
        },
      ],
      includeSpacePrefix: true,
    });

    const binaryPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const store = new Map<string, Buffer>([
      ['docs/guide.md', Buffer.from('# Guide\n\nWelcome to NoGaps.\n')],
      ['docs/install.md', Buffer.from('# Install\n\nRun pnpm install.\n')],
      ['docs/empty.md', Buffer.alloc(0)],
      ['docs/.attachments/p2/diagram.png', binaryPng],
    ]);

    const response = createExportZipResponse({
      entries: plan,
      backend: {
        async readFile(filePath: string) {
          const data = store.get(filePath);
          if (!data) throw new Error(`ENOENT: ${filePath}`);
          return data;
        },
      },
      filename: 'acme_2026-12-31.zip',
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'application/zip');
    assert.equal(
      response.headers.get('Content-Disposition'),
      'attachment; filename="acme_2026-12-31.zip"'
    );
    assert.ok(response.body, 'Response body should be a ReadableStream');

    const zipBytes = await drainStream(response.body);
    const unpacked = unzipSync(new Uint8Array(zipBytes));

    assert.deepEqual(
      Object.keys(unpacked).sort(),
      [
        'docs/empty.md',
        'docs/guide.md',
        'docs/guide/.attachments/p2/diagram.png',
        'docs/guide/install.md',
      ].sort()
    );
    assert.equal(
      Buffer.from(unpacked['docs/guide.md']!).toString('utf-8'),
      '# Guide\n\nWelcome to NoGaps.\n'
    );
    assert.equal(
      Buffer.from(unpacked['docs/guide/install.md']!).toString('utf-8'),
      '# Install\n\nRun pnpm install.\n'
    );
    assert.equal(unpacked['docs/empty.md']!.byteLength, 0);
    assert.deepEqual(
      Buffer.from(unpacked['docs/guide/.attachments/p2/diagram.png']!),
      binaryPng
    );
  });

  it('produces a valid empty ZIP archive when there are no entries', async () => {
    const stream = createStreamingExportZip({
      entries: [],
      backend: {
        async readFile() {
          throw new Error('Should not be called');
        },
      },
    });

    const zipBytes = await drainStream(stream);
    const unpacked = unzipSync(new Uint8Array(zipBytes));
    assert.deepEqual(Object.keys(unpacked), []);
  });

  it('skips missing or failing files with a warning and exports remaining files', async () => {
    const entries: ExportPlanEntry[] = [
      { storagePath: 'a.md', zipPath: 'a.md' },
      { storagePath: 'missing.md', zipPath: 'missing.md' },
      { storagePath: 'b.md', zipPath: 'b.md' },
    ];
    const warnings: string[] = [];

    const stream = createStreamingExportZip({
      entries,
      backend: {
        async readFile(filePath: string) {
          if (filePath === 'missing.md') {
            throw new Error('File not found');
          }
          return Buffer.from(`content:${filePath}`);
        },
      },
      onFileReadError(storagePath) {
        warnings.push(storagePath);
      },
    });

    const zipBytes = await drainStream(stream);
    const unpacked = unzipSync(new Uint8Array(zipBytes));

    assert.deepEqual(warnings, ['missing.md']);
    assert.deepEqual(Object.keys(unpacked).sort(), ['a.md', 'b.md']);
    assert.equal(
      Buffer.from(unpacked['a.md']!).toString('utf-8'),
      'content:a.md'
    );
    assert.equal(
      Buffer.from(unpacked['b.md']!).toString('utf-8'),
      'content:b.md'
    );
  });

  it('caps concurrent storage reads at the configured concurrency limit and streams before completion', async () => {
    const fileCount = 32;
    const concurrencyCap = 6;
    const entries: ExportPlanEntry[] = Array.from(
      { length: fileCount },
      (_, i) => ({
        storagePath: `docs/page-${i}.md`,
        zipPath: `docs/page-${i}.md`,
      })
    );

    let inFlight = 0;
    let maxInFlight = 0;

    const start = performance.now();
    let ttfb = -1;

    const stream = createStreamingExportZip({
      entries,
      concurrency: concurrencyCap,
      backend: {
        async readFile(filePath: string) {
          inFlight++;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          await delay(15);
          inFlight--;
          return Buffer.from(`# ${filePath}\n`);
        },
      },
    });

    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (ttfb < 0) ttfb = performance.now() - start;
      chunks.push(value);
    }
    const totalMs = performance.now() - start;

    assert.equal(maxInFlight, concurrencyCap);
    assert.ok(
      ttfb < totalMs * 0.6,
      `Expected TTFB (${ttfb.toFixed(1)}ms) to arrive well before total (${totalMs.toFixed(1)}ms)`
    );

    const unpacked = unzipSync(new Uint8Array(Buffer.concat(chunks)));
    assert.equal(Object.keys(unpacked).length, fileCount);
  });

  it('aborts the stream with ExportByteLimitError and stops remaining reads when maxBytes is exceeded', async () => {
    const entries: ExportPlanEntry[] = Array.from({ length: 20 }, (_, i) => ({
      storagePath: `file-${i}.bin`,
      zipPath: `file-${i}.bin`,
    }));

    let startedReads = 0;
    const stream = createStreamingExportZip({
      entries,
      maxBytes: 2500,
      concurrency: 2,
      backend: {
        async readFile() {
          startedReads++;
          await delay(10);
          return Buffer.alloc(1000, 0x61);
        },
      },
    });

    await assert.rejects(
      () => drainStream(stream),
      (err: unknown) => {
        assert.ok(err instanceof ExportByteLimitError);
        assert.equal(err.maxBytes, 2500);
        return true;
      }
    );

    await delay(40);
    assert.ok(
      startedReads < entries.length,
      `Expected remaining reads to be skipped after byte limit breach, got ${startedReads}/${entries.length}`
    );
  });

  it('stops pending reads when the client AbortSignal fires', async () => {
    const entries: ExportPlanEntry[] = Array.from({ length: 30 }, (_, i) => ({
      storagePath: `file-${i}.md`,
      zipPath: `file-${i}.md`,
    }));

    const controller = new AbortController();
    let startedReads = 0;

    const stream = createStreamingExportZip({
      entries,
      concurrency: 3,
      signal: controller.signal,
      backend: {
        async readFile(filePath: string) {
          startedReads++;
          await delay(15);
          if (startedReads >= 4 && !controller.signal.aborted) {
            controller.abort(new Error('client disconnected'));
          }
          return Buffer.from(`data:${filePath}`);
        },
      },
    });

    await assert.rejects(() => drainStream(stream), /client disconnected/);

    const readsAfterAbort = startedReads;
    await delay(50);
    assert.equal(
      startedReads,
      readsAfterAbort,
      'No new reads should start after AbortSignal fires'
    );
    assert.ok(
      startedReads < entries.length,
      `Expected abort to stop before reading all files (${startedReads}/${entries.length})`
    );
  });

  it('errors immediately without reading storage when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('already aborted'));

    let reads = 0;
    const stream = createStreamingExportZip({
      entries: [{ storagePath: 'a.md', zipPath: 'a.md' }],
      signal: controller.signal,
      backend: {
        async readFile() {
          reads++;
          return Buffer.from('a');
        },
      },
    });

    await assert.rejects(() => drainStream(stream), /already aborted/);
    assert.equal(reads, 0);
  });

  it('stops pending reads when the consumer cancels the ReadableStream', async () => {
    const entries: ExportPlanEntry[] = Array.from({ length: 30 }, (_, i) => ({
      storagePath: `file-${i}.md`,
      zipPath: `file-${i}.md`,
    }));

    let startedReads = 0;
    const stream = createStreamingExportZip({
      entries,
      concurrency: 2,
      backend: {
        async readFile(filePath: string) {
          startedReads++;
          await delay(15);
          return Buffer.from(`content:${filePath}`);
        },
      },
    });

    const reader = stream.getReader();
    const firstChunk = await reader.read();
    assert.equal(firstChunk.done, false);
    await reader.cancel('consumer stopped');

    const readsAtCancel = startedReads;
    await delay(50);
    assert.equal(startedReads, readsAtCancel);
    assert.ok(startedReads < entries.length);
  });

  it('sums attachment sizes accurately with deduplication and exclusion filtering', () => {
    const total = sumAttachmentBytes(
      [
        { filePath: 'docs/.attachments/p1/a.png', sizeBytes: 1024n },
        { filePath: 'docs/.attachments/p1/a.png', sizeBytes: 1024n }, // duplicate
        { filePath: '.nogaps/internal.bin', sizeBytes: 999999n }, // excluded
        { filePath: 'docs/.attachments/p1/b.pdf', sizeBytes: 2048n },
        {
          filePath: 'docs/.attachments/p2/excluded-by-plan.bin',
          sizeBytes: 4096n,
        },
      ],
      new Set(['docs/.attachments/p1/a.png', 'docs/.attachments/p1/b.pdf'])
    );

    assert.equal(total, 3072n);
    assert.equal(MAX_EXPORT_FILES, 2000);
    assert.equal(MAX_EXPORT_BYTES, 100 * 1024 * 1024);
    assert.ok(
      DEFAULT_EXPORT_CONCURRENCY >= 8 && DEFAULT_EXPORT_CONCURRENCY <= 16
    );
  });
});

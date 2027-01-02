import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
  S3Backend,
  FileNotFoundError,
  destroySharedS3Clients,
} from '../../packages/storage/src/index';

describe('S3Backend Live Integration against aws/aws-emulator', () => {
  after(() => {
    destroySharedS3Clients();
  });
  const prefix = `sec-s3-${randomUUID().slice(0, 8)}`;
  const endpoint = process.env.S3_ENDPOINT ?? 'https://127.0.0.1:9297';
  const backend = new S3Backend({
    prefix,
    bucket: process.env.S3_BUCKET ?? 'nogaps-e2e',
    endpoint,
    accessKey: process.env.S3_ACCESS_KEY ?? 'EMULATORC2161C4EB9FC',
    secretKey:
      process.env.S3_SECRET_KEY ?? 'DC7E23139AE1E47641EFCD6C4041CB1622BEEE99',
    region: process.env.S3_REGION ?? 'us-east-1',
  });

  const meta = {
    authorId: 'user-1',
    authorName: 'S3 Security Tester',
    authorEmail: 's3@example.com',
    message: 'Initial S3 write',
  };

  it('supports initialize, writeFile, readFile, fileExists, listRevisions, readFileAtRevision, diff, listTree, getFileUrl (live fetch), moveFile, deleteFile', async () => {
    await backend.initialize();

    const p1 = 'docs/hello.md';
    const rev1 = await backend.writeFile(
      p1,
      Buffer.from('# Hello\n\nv1\n', 'utf-8'),
      { ...meta, message: 'Rev 1' }
    );
    assert.match(rev1.id, /^[a-f0-9]+$/);
    assert.equal(await backend.fileExists(p1), true);

    const content1 = await backend.readFile(p1);
    assert.equal(content1.toString('utf-8'), '# Hello\n\nv1\n');

    // Second revision
    await new Promise((r) => setTimeout(r, 10));
    const rev2 = await backend.writeFile(
      p1,
      Buffer.from('# Hello\n\nv2\n', 'utf-8'),
      { ...meta, message: 'Rev 2' }
    );
    assert.notEqual(rev2.id, rev1.id);

    const revs = await backend.listRevisions(p1);
    assert.ok(revs.length >= 2);
    assert.equal(revs[0].id, rev2.id);

    const atRev1 = await backend.readFileAtRevision(p1, rev1.id);
    assert.equal(atRev1.toString('utf-8'), '# Hello\n\nv1\n');

    const diffRes = await backend.diff(p1, rev1.id, rev2.id);
    assert.equal(diffRes.oldContent, '# Hello\n\nv1\n');
    assert.equal(diffRes.newContent, '# Hello\n\nv2\n');
    assert.ok(diffRes.hunks.length > 0);

    // listTree skips .nogaps internals and lists docs/hello.md
    const tree = await backend.listTree();
    const dirNames = tree.map((n) => n.name);
    assert.ok(dirNames.includes('docs'));
    assert.equal(dirNames.includes('.nogaps'), false);

    // Signed URL fetches real bytes from the configured S3 endpoint
    const signedUrl = await backend.getFileUrl(p1);
    assert.equal(new URL(signedUrl).host, new URL(endpoint).host);
    const fetched = await fetch(signedUrl);
    assert.equal(fetched.status, 200);
    assert.equal(await fetched.text(), '# Hello\n\nv2\n');

    // moveFile moves object to new key and removes old key
    const p2 = 'docs/moved.md';
    await backend.moveFile(p1, p2, { ...meta, message: 'Move file' });
    assert.equal(await backend.fileExists(p1), false);
    assert.equal(await backend.fileExists(p2), true);
    assert.equal(
      (await backend.readFile(p2)).toString('utf-8'),
      '# Hello\n\nv2\n'
    );

    // deleteFile removes object and subsequent readFile throws FileNotFoundError
    await backend.deleteFile(p2, { ...meta, message: 'Delete file' });
    assert.equal(await backend.fileExists(p2), false);
    await assert.rejects(
      backend.readFile(p2),
      (err: unknown) => err instanceof FileNotFoundError
    );
  });

  it('rejects path traversal, leading slash, null bytes, .git, and .nogaps segments', async () => {
    const badPaths = [
      '',
      '/abs/path.md',
      '../escape.md',
      'docs/../../escape.md',
      '.git/HEAD',
      '.nogaps/workspace.yaml',
      'docs/bad\x00.md',
    ];
    for (const bad of badPaths) {
      await assert.rejects(backend.readFile(bad));
      await assert.rejects(backend.writeFile(bad, Buffer.from('x'), meta));
      await assert.rejects(backend.fileExists(bad));
    }
  });
});

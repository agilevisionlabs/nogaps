import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

// Resolve Next.js virtual `server-only` marker to its server no-op empty module
// when running server modules directly under Node/tsx outside Next.js bundler.
const serverOnlyEmptyPath = path.resolve(
  process.cwd(),
  'apps/web/node_modules/next/dist/compiled/server-only/empty.js'
);
const milkdownStubPath = path.resolve(
  process.cwd(),
  'tests/security/_milkdown-stub.cjs'
);
const origResolveFilename = (
  Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: unknown,
      isMain: boolean,
      options: unknown
    ) => string;
  }
)._resolveFilename;

(
  Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: unknown,
      isMain: boolean,
      options: unknown
    ) => string;
  }
)._resolveFilename = function (
  request: string,
  parent: unknown,
  isMain: boolean,
  options: unknown
) {
  if (request === 'server-only') {
    return serverOnlyEmptyPath;
  }
  if (request.startsWith('@milkdown/')) {
    return milkdownStubPath;
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    'postgresql://nogaps_app:nogaps@127.0.0.1:5433/nogaps';
}
if (!process.env.DATABASE_ADMIN_URL) {
  process.env.DATABASE_ADMIN_URL =
    'postgresql://nogaps_admin:nogaps@127.0.0.1:5433/nogaps';
}
if (!process.env.REDIS_URL) {
  process.env.REDIS_URL = 'redis://127.0.0.1:6379';
}
if (!process.env.AUTH_SECRET) {
  process.env.AUTH_SECRET =
    'test-auth-secret-at-least-32-chars-long-0123456789';
}
if (!process.env.AUTH_URL) {
  process.env.AUTH_URL = 'http://localhost:4000';
}
if (!process.env.INTEGRATION_ENCRYPTION_KEY) {
  process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
}
if (!process.env.GIT_REPOS_PATH) {
  process.env.GIT_REPOS_PATH = path.resolve(process.cwd(), 'data/repos');
}
if (!process.env.S3_ENDPOINT) {
  process.env.S3_ENDPOINT = 'https://127.0.0.1:9297';
}
if (!process.env.S3_BUCKET) {
  process.env.S3_BUCKET = 'nogaps-e2e';
}
if (!process.env.S3_REGION) {
  process.env.S3_REGION = 'us-east-1';
}
if (!process.env.S3_ACCESS_KEY) {
  process.env.S3_ACCESS_KEY = 'EMULATORC2161C4EB9FC';
}
if (!process.env.S3_SECRET_KEY) {
  process.env.S3_SECRET_KEY = 'DC7E23139AE1E47641EFCD6C4041CB1622BEEE99';
}
// Note: Node.js reads NODE_EXTRA_CA_CERTS only at process startup, so callers
// targeting an HTTPS aws-emulator must export NODE_EXTRA_CA_CERTS in the shell
// before invoking `pnpm test:security`.
if (!process.env.NODE_EXTRA_CA_CERTS) {
  const defaultEmulatorCa = path.join(
    os.homedir(),
    '.aws/emulator/9297/ca.pem'
  );
  if (fs.existsSync(defaultEmulatorCa)) {
    process.env.NODE_EXTRA_CA_CERTS = defaultEmulatorCa;
  }
}

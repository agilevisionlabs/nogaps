import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DOCKERFILES = ['Dockerfile.web', 'Dockerfile.collab'] as const;

const TYPES_NODE_PACKAGES = [
  'apps/web/package.json',
  'apps/collab/package.json',
  'packages/auth/package.json',
  'packages/storage/package.json',
] as const;

function parseNvmrcMajor(raw: string): number {
  const trimmed = raw.trim();
  const match = /^v?(\d+)(?:\.\d+\.\d+)?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid .nvmrc version: "${trimmed}"`);
  }
  return Number(match[1]);
}

function parseDockerfileNodeMajors(
  content: string,
  fileLabel: string
): number[] {
  const majors: number[] = [];
  for (const line of content.split(/\r?\n/)) {
    const withoutComment = line.replace(/#.*$/, '').trim();
    if (!withoutComment) continue;
    const fromMatch = /^FROM\s+(?:--platform=\S+\s+)?([^\s]+)/i.exec(
      withoutComment
    );
    if (!fromMatch) continue;
    const image = fromMatch[1]!;
    if (!/^node:/i.test(image)) continue;

    const tagMatch = /^node:(\d+)(?:[.\w-]*)?$/i.exec(image);
    if (!tagMatch) {
      throw new Error(
        `${fileLabel} uses an unpinned Node image tag "${image}" (expected a numeric major version)`
      );
    }
    majors.push(Number(tagMatch[1]));
  }

  if (majors.length === 0) {
    throw new Error(`${fileLabel} does not declare any FROM node:<tag> stage`);
  }

  return majors;
}

function parseSemverMajor(spec: string, label: string): number {
  const match = /^[~^>=<\s]*(\d+)(?:\.\d+(?:\.\d+)?)?/.exec(spec.trim());
  if (!match) {
    throw new Error(`Unable to parse major version from ${label}: "${spec}"`);
  }
  return Number(match[1]);
}

async function assertNodeRuntimeParity(rootDir: string): Promise<number> {
  const nvmrcRaw = await fs.readFile(path.join(rootDir, '.nvmrc'), 'utf8');
  const expectedMajor = parseNvmrcMajor(nvmrcRaw);

  const rootPkgRaw = await fs.readFile(
    path.join(rootDir, 'package.json'),
    'utf8'
  );
  const rootPkg = JSON.parse(rootPkgRaw) as {
    engines?: { node?: string };
  };
  if (!rootPkg.engines?.node) {
    throw new Error('Root package.json is missing engines.node');
  }
  const enginesMajor = parseSemverMajor(
    rootPkg.engines.node,
    'package.json engines.node'
  );
  if (enginesMajor !== expectedMajor) {
    throw new Error(
      `Node major mismatch in package.json engines.node ("${rootPkg.engines.node}" -> ${enginesMajor}) vs .nvmrc (${expectedMajor})`
    );
  }

  for (const dockerfile of DOCKERFILES) {
    const content = await fs.readFile(path.join(rootDir, dockerfile), 'utf8');
    const majors = parseDockerfileNodeMajors(content, dockerfile);
    for (const major of majors) {
      if (major !== expectedMajor) {
        throw new Error(
          `Node major mismatch in ${dockerfile} (node:${major}) vs .nvmrc (${expectedMajor})`
        );
      }
    }
  }

  for (const relPkgPath of TYPES_NODE_PACKAGES) {
    const pkgRaw = await fs.readFile(path.join(rootDir, relPkgPath), 'utf8');
    const pkg = JSON.parse(pkgRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const typesNodeSpec =
      pkg.devDependencies?.['@types/node'] ?? pkg.dependencies?.['@types/node'];
    if (!typesNodeSpec) {
      throw new Error(`${relPkgPath} is missing @types/node`);
    }
    const typesMajor = parseSemverMajor(
      typesNodeSpec,
      `${relPkgPath} @types/node`
    );
    if (typesMajor !== expectedMajor) {
      throw new Error(
        `Node major mismatch in ${relPkgPath} @types/node ("${typesNodeSpec}" -> ${typesMajor}) vs .nvmrc (${expectedMajor})`
      );
    }
  }

  return expectedMajor;
}

async function withFixture(
  overrides: {
    nvmrc?: string;
    enginesNode?: string;
    dockerfileWeb?: string;
    dockerfileCollab?: string;
    typesNode?: Partial<Record<(typeof TYPES_NODE_PACKAGES)[number], string>>;
  },
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const tmpDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'nogaps-node-parity-')
  );
  try {
    await fs.writeFile(
      path.join(tmpDir, '.nvmrc'),
      overrides.nvmrc ?? '26\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify(
        {
          name: 'fixture',
          engines: { node: overrides.enginesNode ?? '>=26.0.0' },
        },
        null,
        2
      ),
      'utf8'
    );
    await fs.writeFile(
      path.join(tmpDir, 'Dockerfile.web'),
      overrides.dockerfileWeb ??
        'FROM node:26-slim AS base\nFROM node:26-slim AS runner\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tmpDir, 'Dockerfile.collab'),
      overrides.dockerfileCollab ??
        'FROM node:26-slim AS base\nFROM node:26-slim AS runner\n',
      'utf8'
    );

    for (const relPkgPath of TYPES_NODE_PACKAGES) {
      const fullPath = path.join(tmpDir, relPkgPath);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      const version = overrides.typesNode?.[relPkgPath] ?? '^26.6.12';
      await fs.writeFile(
        fullPath,
        JSON.stringify(
          { devDependencies: { '@types/node': version } },
          null,
          2
        ),
        'utf8'
      );
    }

    await fn(tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

describe('Node.js runtime version parity', () => {
  it('keeps .nvmrc, engines.node, Dockerfiles, and @types/node aligned on HEAD', async () => {
    const major = await assertNodeRuntimeParity(process.cwd());
    assert.equal(major, 26);
  });

  it('configures all six Quality workflow jobs to read node-version-file: .nvmrc', async () => {
    const workflow = await fs.readFile(
      path.join(process.cwd(), '.github/workflows/quality.yml'),
      'utf8'
    );
    const nvmrcRefs = workflow.match(/node-version-file:\s*\.nvmrc/g) ?? [];
    assert.equal(
      nvmrcRefs.length,
      6,
      'Expected all 6 jobs in quality.yml to use node-version-file: .nvmrc'
    );
    assert.equal(
      /^\s*node-version:/m.test(workflow),
      false,
      'quality.yml should not hardcode node-version'
    );
  });

  it('passes on a consistent fixture', async () => {
    await withFixture({}, async (dir) => {
      const major = await assertNodeRuntimeParity(dir);
      assert.equal(major, 26);
    });
  });

  it('fails when .nvmrc diverges from Dockerfiles and @types/node', async () => {
    await withFixture({ nvmrc: '22\n' }, async (dir) => {
      await assert.rejects(
        () => assertNodeRuntimeParity(dir),
        /Node major mismatch/
      );
    });
  });

  it('fails when Dockerfile.web diverges from .nvmrc', async () => {
    await withFixture(
      {
        dockerfileWeb:
          'FROM node:22-slim AS base\nFROM node:26-slim AS runner\n',
      },
      async (dir) => {
        await assert.rejects(
          () => assertNodeRuntimeParity(dir),
          /Dockerfile\.web/
        );
      }
    );
  });

  it('fails when Dockerfile.collab diverges from .nvmrc', async () => {
    await withFixture(
      {
        dockerfileCollab:
          'FROM node:26-slim AS base\nFROM node:24-slim AS runner\n',
      },
      async (dir) => {
        await assert.rejects(
          () => assertNodeRuntimeParity(dir),
          /Dockerfile\.collab/
        );
      }
    );
  });

  it('fails when a workspace @types/node diverges from .nvmrc', async () => {
    await withFixture(
      {
        typesNode: {
          'packages/auth/package.json': '^22.19.17',
        },
      },
      async (dir) => {
        await assert.rejects(
          () => assertNodeRuntimeParity(dir),
          /packages\/auth\/package\.json/
        );
      }
    );
  });

  it('fails when root package.json engines.node diverges from .nvmrc', async () => {
    await withFixture({ enginesNode: '>=20.16.0' }, async (dir) => {
      await assert.rejects(() => assertNodeRuntimeParity(dir), /engines\.node/);
    });
  });
});

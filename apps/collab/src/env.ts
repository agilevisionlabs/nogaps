import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

function loadEnvFiles() {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const collabDir = path.resolve(currentDir, '..');
  const repoRoot = path.resolve(collabDir, '..', '..');
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  // Prefer the web app's env files because they define the auth settings
  // that the collab server must share. Fall back to repo-level env files.
  const candidates = [
    path.join(repoRoot, 'apps', 'web', `.env.${nodeEnv}.local`),
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, 'apps', 'web', `.env.${nodeEnv}`),
    path.join(repoRoot, 'apps', 'web', '.env'),
    path.join(repoRoot, `.env.${nodeEnv}.local`),
    path.join(repoRoot, '.env.local'),
    path.join(repoRoot, `.env.${nodeEnv}`),
    path.join(repoRoot, '.env'),
  ];

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      loadDotenv({ path: filePath, override: false, quiet: true });
    }
  }
}

loadEnvFiles();

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    AUTH_SECRET: z.string().min(1),
    NEXT_PUBLIC_COLLAB_URL: z.string().optional(),
    COLLAB_INTERNAL_URL: z.string().optional(),
    COLLAB_PORT: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (process.env.NODE_ENV === 'production' && data.AUTH_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_small,
        minimum: 32,
        type: 'string',
        inclusive: true,
        path: ['AUTH_SECRET'],
        message: 'AUTH_SECRET must be at least 32 characters in production',
      });
    }
  });

export const env = envSchema.parse(process.env);

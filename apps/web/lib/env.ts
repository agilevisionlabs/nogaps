import { z } from 'zod';

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    DATABASE_ADMIN_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    VALKEY_URL: z.string().optional(),
    AUTH_SECRET: z.string().min(1),
    AUTH_URL: z.string().min(1),
    NEXT_PUBLIC_SITE_URL: z.string().optional(),
    AUTH_GOOGLE_ID: z.string().optional(),
    AUTH_GOOGLE_SECRET: z.string().optional(),
    AUTH_EMAIL_FROM: z.string().default('NoGaps <login@nogaps.app>'),
    EMAIL_PROVIDER: z.enum(['ses', 'smtp', 'console']).optional(),
    SMTP_URL: z.string().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.string().optional(),
    SMTP_SECURE: z.string().optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_BUCKET: z.string().default('nogaps'),
    S3_REGION: z.string().default('us-east-1'),
    GIT_REPOS_PATH: z.string().default('./data/repos'),
    NEXT_PUBLIC_COLLAB_URL: z.string().default('ws://localhost:3001'),
    COLLAB_PUBLIC_URL: z.string().optional(),
    COLLAB_INTERNAL_URL: z.string().optional(),
    ALLOW_INSECURE_WEBHOOKS: z.string().optional(),
    INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
    GITHUB_SYNC_WORKER_ENABLED: z.string().optional(),
    TRUSTED_PROXY_HOPS: z.string().optional(),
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

// Defer validation to runtime so `next build` can collect page data
// without requiring secrets in the Docker build environment.
let _env: z.infer<typeof envSchema> | undefined;
let _envFingerprint: string | undefined;

export function getEnv(): z.infer<typeof envSchema> {
  const fingerprint = `${process.env.NODE_ENV ?? ''}\0${process.env.AUTH_SECRET ?? ''}\0${process.env.AUTH_URL ?? ''}\0${process.env.DATABASE_URL ?? ''}`;
  if (!_env || _envFingerprint !== fingerprint) {
    _env = envSchema.parse(process.env);
    _envFingerprint = fingerprint;
  }
  return _env;
}

/**
 * @deprecated Use `getEnv()` instead — kept temporarily so existing
 * call-sites keep working. The getter is lazy, so the Zod parse only
 * runs on first access at runtime, not at module-load / build time.
 */
export const env = new Proxy({} as z.infer<typeof envSchema>, {
  get(_, prop: string) {
    return getEnv()[prop as keyof z.infer<typeof envSchema>];
  },
});

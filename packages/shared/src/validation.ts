import { z } from 'zod';

export const createWorkspaceSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens'),
  storageBackend: z.enum(['git', 's3']).default('git'),
});

export const createSpaceSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/),
  icon: z.string().optional(),
  description: z.string().max(500).optional(),
  visibility: z.enum(['open', 'private']).default('open'),
});

export const createPageSchema = z.object({
  title: z.string().min(1).max(200),
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().optional(),
  content: z.string().max(2_000_000).default(''),
});

export const updatePageSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().max(2_000_000),
});

export const renamePageSchema = z.object({
  title: z.string().trim().min(1).max(200),
});

export const createCommentSchema = z.object({
  pageId: z.string().uuid(),
  body: z.string().min(1).max(10000),
  blockId: z.string().optional(),
  parentId: z.string().uuid().optional(),
});

export const createShareLinkBaseSchema = z.object({
  pageId: z.string().uuid().optional(),
  spaceId: z.string().uuid().optional(),
  mode: z.enum(['link', 'published']),
  scope: z.enum(['page', 'page_and_children', 'space']).default('page'),
  password: z.string().min(10).max(128).optional(),
  allowIndexing: z.boolean().default(false),
  expiresAt: z.string().datetime().optional(),
});

export const createShareLinkSchema = createShareLinkBaseSchema.refine(
  (data) => !(data.password && data.allowIndexing),
  {
    message: 'Password-protected links cannot allow search indexing',
    path: ['allowIndexing'],
  }
);

export const inviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['admin', 'member', 'guest']).default('member'),
});

export const searchSchema = z.object({
  query: z.string().min(1).max(200),
  spaceId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(10_000).optional(),
});

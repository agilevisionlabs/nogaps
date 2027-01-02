import { router } from '../trpc';
import { workspaceRouter } from './workspace';
import { spaceRouter } from './space';
import { pageRouter } from './page';
import { commentRouter } from './comment';
import { searchRouter } from './search';
import { sharingRouter } from './sharing';
import { apiKeysRouter } from './api-keys';
import { webhooksRouter } from './webhooks';
import { githubIntegrationsRouter } from './github-integrations';
import { starRouter } from './star';

export const appRouter = router({
  workspace: workspaceRouter,
  space: spaceRouter,
  page: pageRouter,
  comment: commentRouter,
  search: searchRouter,
  sharing: sharingRouter,
  apiKeys: apiKeysRouter,
  webhooks: webhooksRouter,
  githubIntegrations: githubIntegrationsRouter,
  star: starRouter,
});

export type AppRouter = typeof appRouter;

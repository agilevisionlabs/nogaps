export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.WEBHOOK_WORKER_ENABLED !== 'false') {
      const { startWebhookWorker } = await import('@/server/webhooks/worker');
      startWebhookWorker();
    }

    if (process.env.GITHUB_SYNC_WORKER_ENABLED !== 'false') {
      const { startGithubSyncWorker } =
        await import('@/server/github-sync/worker');
      startGithubSyncWorker();

      const { reconcileSchedules } =
        await import('@/server/github-sync/schedule');
      reconcileSchedules().catch((err) => {
        console.error('[github-sync] schedule reconcile failed:', err);
      });
    }
  }
}

import { flushWebhookEvents } from './emit';
import type { WebhookEvent } from './events';

export function createEventEmitter(workspaceId: string) {
  const pending: WebhookEvent[] = [];

  return {
    emit(event: WebhookEvent) {
      pending.push(event);
    },
    flush() {
      if (pending.length > 0) {
        flushWebhookEvents(workspaceId, [...pending]).catch((err) => {
          console.error('[webhooks] flush failed:', err);
        });
        pending.length = 0;
      }
    },
  };
}

import type { WebhookEventType } from '@nogaps/shared';

export { type WebhookEventType };

export const ALL_WEBHOOK_EVENT_TYPES: WebhookEventType[] = [
  'page.created',
  'page.updated',
  'page.deleted',
  'page.restored',
  'page.published',
  'page.unpublished',
  'comment.created',
  'comment.resolved',
  'comment.deleted',
  'space.created',
  'space.updated',
  'space.deleted',
  'member.invited',
  'member.joined',
  'share_link.created',
  'github.sync.succeeded',
  'github.sync.failed',
];

export interface WebhookEvent {
  type: WebhookEventType;
  data: Record<string, unknown>;
}

export interface WebhookPayload {
  id: string;
  type: WebhookEventType;
  created_at: string;
  workspace_id: string;
  data: Record<string, unknown>;
}

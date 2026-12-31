export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'guest';
export type WorkspaceInvitationRole = 'admin' | 'member' | 'guest';
export type SpaceVisibility = 'open' | 'private';
export type StorageBackendType = 'git' | 's3';
export type ShareLinkMode = 'link' | 'published';
export type ShareLinkScope = 'page' | 'page_and_children' | 'space';
export type SpaceRole = 'editor' | 'viewer';
export type PermissionLevel = 'editor' | 'viewer';
export type EffectiveLevel = 'admin' | 'editor' | 'viewer';
export type NotificationType = 'mention' | 'comment' | 'reply' | 'invite';

export type WebhookEventType =
  | 'page.created'
  | 'page.updated'
  | 'page.deleted'
  | 'page.restored'
  | 'page.published'
  | 'page.unpublished'
  | 'comment.created'
  | 'comment.resolved'
  | 'comment.deleted'
  | 'space.created'
  | 'space.updated'
  | 'space.deleted'
  | 'member.invited'
  | 'member.joined'
  | 'share_link.created'
  | 'github.sync.succeeded'
  | 'github.sync.failed';

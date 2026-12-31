import { Queue, type ConnectionOptions } from 'bullmq';

export const QUEUE_NAME = 'nogaps-webhook-delivery';

let _connection: ConnectionOptions | undefined;

export function getValKeyConnection(): ConnectionOptions {
  if (!_connection) {
    // Accept VALKEY_URL or REDIS_URL — local dev uses VALKEY_URL via docker
    // compose, prod (ElastiCache) injects REDIS_URL from CDK. Same wire
    // protocol either way.
    const url =
      process.env.VALKEY_URL ??
      process.env.REDIS_URL ??
      'redis://localhost:6379';
    const parsed = new URL(url);
    _connection = {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      username: parsed.username
        ? decodeURIComponent(parsed.username)
        : undefined,
      password: parsed.password
        ? decodeURIComponent(parsed.password)
        : undefined,
      tls: parsed.protocol === 'rediss:' ? {} : undefined,
    };
  }
  return _connection;
}

let _queue: Queue | undefined;

export function getWebhookQueue(): Queue {
  if (!_queue) {
    _queue = new Queue(QUEUE_NAME, {
      connection: getValKeyConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
  }
  return _queue;
}

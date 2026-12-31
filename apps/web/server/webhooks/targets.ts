import net from 'node:net';
import type {
  LookupOneOptions,
  LookupAllOptions,
  LookupAddress,
} from 'node:dns';
import { resolve4, resolve6, lookup as dnsLookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {
  Agent,
  buildConnector,
  type Dispatcher,
  type Response as UndiciResponse,
} from 'undici';

const BLOCKED_IPV4_CIDRS: Array<[ipaddr.IPv4, number]> = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/4',
  '240.0.0.0/4',
].map((cidr) => ipaddr.parseCIDR(cidr) as [ipaddr.IPv4, number]);

const BLOCKED_IPV6_CIDRS: Array<[ipaddr.IPv6, number]> = [
  '::/128',
  '::1/128',
  '::/96',
  'fc00::/7',
  'fe80::/10',
  '64:ff9b::/96',
  'ff00::/8',
].map((cidr) => ipaddr.parseCIDR(cidr) as [ipaddr.IPv6, number]);

export function isAllowInsecureWebhooks(): boolean {
  return process.env.ALLOW_INSECURE_WEBHOOKS === 'true';
}

export function isAllowLocalWebhooks(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_LOCAL_WEBHOOKS === 'true'
  );
}

function stripIpv6Brackets(host: string): string {
  if (host.startsWith('[') && host.endsWith(']')) {
    return host.slice(1, -1);
  }
  return host;
}

export function isSafePublicIp(rawIp: string): boolean {
  const cleanIp = stripIpv6Brackets(rawIp.trim());
  if (!cleanIp || net.isIP(cleanIp) === 0) {
    return false;
  }

  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(cleanIp);
  } catch {
    return false;
  }

  if (parsed.kind() === 'ipv6') {
    const ipv6 = parsed as ipaddr.IPv6;
    if (ipv6.isIPv4MappedAddress()) {
      const mapped = ipv6.toIPv4Address();
      return isSafeIpv4(mapped);
    }
    if (ipv6.range() !== 'unicast') {
      return false;
    }
    return !BLOCKED_IPV6_CIDRS.some((cidr) => ipv6.match(cidr));
  }

  return isSafeIpv4(parsed as ipaddr.IPv4);
}

function isSafeIpv4(ipv4: ipaddr.IPv4): boolean {
  if (ipv4.range() !== 'unicast') {
    return false;
  }
  return !BLOCKED_IPV4_CIDRS.some((cidr) => ipv4.match(cidr));
}

async function resolveAndValidateHost(
  hostname: string,
  allowLocal: boolean
): Promise<LookupAddress[]> {
  const cleanHost = stripIpv6Brackets(hostname.toLowerCase());
  const literalFamily = net.isIP(cleanHost);
  if (literalFamily !== 0) {
    if (!allowLocal && !isSafePublicIp(cleanHost)) {
      throw new Error('URL resolves to a private or reserved IP address');
    }
    return [{ address: cleanHost, family: literalFamily as 4 | 6 }];
  }

  if (cleanHost === 'localhost' || cleanHost.endsWith('.localhost')) {
    if (!allowLocal) {
      throw new Error('Localhost URLs are not allowed');
    }
    const lookedUp = await dnsLookup(cleanHost, { all: true });
    if (lookedUp.length === 0) {
      throw new Error('Failed to resolve webhook hostname');
    }
    return lookedUp;
  }

  const [v4Result, v6Result] = await Promise.allSettled([
    resolve4(cleanHost),
    resolve6(cleanHost),
  ]);

  const addresses: LookupAddress[] = [];
  if (v4Result.status === 'fulfilled') {
    for (const ip of v4Result.value) {
      addresses.push({ address: ip, family: 4 });
    }
  }
  if (v6Result.status === 'fulfilled') {
    for (const ip of v6Result.value) {
      addresses.push({ address: ip, family: 6 });
    }
  }

  if (addresses.length === 0) {
    if (allowLocal) {
      const fallback = await dnsLookup(cleanHost, { all: true }).catch(
        () => [] as LookupAddress[]
      );
      if (fallback.length > 0) {
        return fallback;
      }
    }
    throw new Error('Failed to resolve webhook hostname');
  }

  if (!allowLocal) {
    for (const entry of addresses) {
      if (!isSafePublicIp(entry.address)) {
        throw new Error('URL resolves to a private or reserved IP address');
      }
    }
  }

  return addresses;
}

export async function validateWebhookTargetUrl(
  rawUrl: string
): Promise<string> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('URL must use http or https');
  }

  if (url.username || url.password) {
    throw new Error('URL must not contain credentials');
  }

  if (!url.hostname) {
    throw new Error('URL must contain a valid hostname');
  }

  await resolveAndValidateHost(url.hostname, isAllowLocalWebhooks());

  if (url.protocol === 'http:' && !isAllowInsecureWebhooks()) {
    throw new Error('Webhook URL must use https in production');
  }

  return url.toString();
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

function pinnedLookup(
  hostname: string,
  options: LookupOneOptions | LookupAllOptions,
  callback: LookupCallback
): void {
  const allowLocal = isAllowLocalWebhooks();
  resolveAndValidateHost(hostname, allowLocal)
    .then((resolved) => {
      const requestedFamily =
        options.family === 4 || options.family === 6 ? options.family : 0;
      const filtered =
        requestedFamily === 0
          ? resolved
          : resolved.filter((entry) => entry.family === requestedFamily);

      if (filtered.length === 0) {
        const err = new Error(
          `No matching DNS records for ${hostname}`
        ) as NodeJS.ErrnoException;
        err.code = 'ENOTFOUND';
        callback(err, '');
        return;
      }

      if (options.all) {
        callback(null, filtered);
      } else {
        callback(null, filtered[0].address, filtered[0].family);
      }
    })
    .catch((err) => {
      callback(
        err instanceof Error
          ? (err as NodeJS.ErrnoException)
          : new Error(String(err)),
        ''
      );
    });
}

let _pinnedDispatcher: Dispatcher | undefined;

export function getPinnedWebhookDispatcher(): Dispatcher {
  if (!_pinnedDispatcher) {
    const baseConnector = buildConnector({
      lookup: pinnedLookup as never,
    });

    const safeConnector: buildConnector.connector = (opts, callback) => {
      const allowLocal = isAllowLocalWebhooks();
      const cleanHost = stripIpv6Brackets(opts.hostname.toLowerCase());

      if (net.isIP(cleanHost) !== 0) {
        if (!allowLocal && !isSafePublicIp(cleanHost)) {
          callback(
            new Error('URL resolves to a private or reserved IP address'),
            null
          );
          return;
        }
      } else if (
        !allowLocal &&
        (cleanHost === 'localhost' || cleanHost.endsWith('.localhost'))
      ) {
        callback(new Error('Localhost URLs are not allowed'), null);
        return;
      }

      baseConnector(opts, callback);
    };

    _pinnedDispatcher = new Agent({
      connect: safeConnector,
    });
  }
  return _pinnedDispatcher;
}

export async function readResponseBodyCapped(
  response: Response | UndiciResponse,
  maxBytes = 10_240
): Promise<string> {
  if (!response.body) {
    return '';
  }

  if (maxBytes <= 0) {
    await response.body.cancel().catch(() => {});
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let finished = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      const remaining = maxBytes - totalBytes;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    if (!finished) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return '';
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import nodemailer, { type Transporter } from 'nodemailer';

export type EmailProvider = 'ses' | 'smtp' | 'console';

type EnvLike = Record<string, string | undefined>;

export function resolveEmailProvider(
  env: EnvLike = process.env
): EmailProvider {
  const explicit = env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (explicit) {
    if (explicit === 'ses' || explicit === 'smtp' || explicit === 'console') {
      return explicit;
    }
    throw new Error(
      `Invalid EMAIL_PROVIDER "${explicit}". Expected "ses", "smtp", or "console".`
    );
  }

  if (env.SMTP_URL?.trim() || env.SMTP_HOST?.trim()) {
    return 'smtp';
  }

  return env.NODE_ENV === 'production' ? 'ses' : 'console';
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

let cachedSesClient: SESClient | null = null;
let cachedSmtpKey: string | null = null;
let cachedSmtpTransport: Transporter | null = null;

function getSesClient(): SESClient {
  if (!cachedSesClient) {
    cachedSesClient = new SESClient({});
  }
  return cachedSesClient;
}

function getSmtpTransport(env: EnvLike): Transporter {
  const smtpUrl = env.SMTP_URL?.trim();
  const smtpHost = env.SMTP_HOST?.trim();
  const smtpPort = env.SMTP_PORT?.trim();
  const smtpSecure = env.SMTP_SECURE?.trim().toLowerCase();
  const smtpUser = env.SMTP_USER?.trim();
  const smtpPass = env.SMTP_PASS;

  const cacheKey = JSON.stringify([
    smtpUrl ?? '',
    smtpHost ?? '',
    smtpPort ?? '',
    smtpSecure ?? '',
    smtpUser ?? '',
    smtpPass ? 'set' : '',
  ]);

  if (cachedSmtpTransport && cachedSmtpKey === cacheKey) {
    return cachedSmtpTransport;
  }

  if (smtpUrl) {
    cachedSmtpTransport = nodemailer.createTransport(smtpUrl);
    cachedSmtpKey = cacheKey;
    return cachedSmtpTransport;
  }

  if (!smtpHost) {
    throw new Error(
      'EMAIL_PROVIDER is "smtp", but neither SMTP_URL nor SMTP_HOST is set.'
    );
  }

  const parsedPort = smtpPort ? Number.parseInt(smtpPort, 10) : 587;
  if (!Number.isFinite(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
    throw new Error(`Invalid SMTP_PORT "${smtpPort}".`);
  }

  const secure =
    smtpSecure === 'true'
      ? true
      : smtpSecure === 'false'
        ? false
        : parsedPort === 465;

  cachedSmtpTransport = nodemailer.createTransport({
    host: smtpHost,
    port: parsedPort,
    secure,
    ...(smtpUser
      ? {
          auth: {
            user: smtpUser,
            pass: smtpPass ?? '',
          },
        }
      : {}),
  });
  cachedSmtpKey = cacheKey;
  return cachedSmtpTransport;
}

export async function sendMagicLinkEmail(opts: {
  to: string;
  url: string;
  from: string;
  env?: EnvLike;
}): Promise<void> {
  const env = opts.env ?? process.env;
  const provider = resolveEmailProvider(env);
  const subject = 'Sign in to NoGaps';
  const safeHref = escapeHtmlAttribute(opts.url);
  const html = `<p>Click the link below to sign in to NoGaps:</p><p><a href="${safeHref}">Sign in</a></p><p>If you did not request this email, you can ignore it.</p>`;
  const text = `Sign in to NoGaps:\n\n${opts.url}\n\nIf you did not request this email, you can ignore it.`;

  if (provider === 'console') {
    console.log('\n──────────────────────────────────────────────');
    console.log('  MAGIC LINK (console email provider)');
    console.log(`  Email: ${opts.to}`);
    console.log(`  Link:  ${opts.url}`);
    console.log('──────────────────────────────────────────────\n');
    return;
  }

  if (provider === 'smtp') {
    const transport = getSmtpTransport(env);
    await transport.sendMail({
      from: opts.from,
      to: opts.to,
      subject,
      html,
      text,
    });
    return;
  }

  await getSesClient().send(
    new SendEmailCommand({
      Source: opts.from,
      Destination: { ToAddresses: [opts.to] },
      Message: {
        Subject: { Data: subject },
        Body: {
          Html: { Data: html },
          Text: { Data: text },
        },
      },
    })
  );
}

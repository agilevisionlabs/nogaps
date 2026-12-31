import { LoginForm } from './login-form';

function sanitizeCallbackUrl(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return '/';
  const cleaned = value.replace(/[\r\n\0]/g, '');
  if (!cleaned.startsWith('/') || cleaned.startsWith('//')) {
    return '/';
  }
  return cleaned;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    callbackUrl?: string | string[];
    error?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const googleEnabled = Boolean(
    process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
  );
  const callbackUrl = sanitizeCallbackUrl(params.callbackUrl);
  const errorCode = Array.isArray(params.error)
    ? (params.error[0] ?? null)
    : (params.error ?? null);

  return (
    <LoginForm
      googleEnabled={googleEnabled}
      callbackUrl={callbackUrl}
      errorCode={errorCode}
    />
  );
}

export type QueryErrorKind =
  'not_found' | 'forbidden' | 'unauthorized' | 'transient';

export type QueryErrorResource =
  | 'workspace'
  | 'workspaces'
  | 'space'
  | 'spaces'
  | 'page'
  | 'history'
  | 'comments'
  | 'content';

export interface ClassifiedQueryError {
  kind: QueryErrorKind;
  title: string;
  message: string;
  canRetry: boolean;
}

interface TrpcErrorLike {
  message?: string | null;
  data?: {
    code?: string | null;
    httpStatus?: number | null;
  } | null;
  shape?: {
    data?: {
      code?: string | null;
      httpStatus?: number | null;
    } | null;
  } | null;
}

export function getTrpcErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const err = error as TrpcErrorLike;
  const directCode = err.data?.code ?? err.shape?.data?.code;
  if (typeof directCode === 'string' && directCode.trim()) {
    return directCode.trim().toUpperCase();
  }

  const httpStatus = err.data?.httpStatus ?? err.shape?.data?.httpStatus;
  if (httpStatus === 404) return 'NOT_FOUND';
  if (httpStatus === 403) return 'FORBIDDEN';
  if (httpStatus === 401) return 'UNAUTHORIZED';

  return null;
}

const NOT_FOUND_COPY: Record<
  QueryErrorResource,
  { title: string; message: string }
> = {
  workspace: {
    title: 'Workspace not found',
    message: 'This workspace does not exist or may have been deleted.',
  },
  workspaces: {
    title: 'Workspaces not found',
    message: 'We could not find your workspaces.',
  },
  space: {
    title: 'Space not found',
    message: 'This space does not exist or may have been deleted.',
  },
  spaces: {
    title: 'Spaces not found',
    message: 'We could not find spaces for this workspace.',
  },
  page: {
    title: 'Page not found',
    message: 'This page does not exist, or it may have been moved or deleted.',
  },
  history: {
    title: 'Version not found',
    message: 'This revision could not be found or is no longer available.',
  },
  comments: {
    title: 'Comments not found',
    message: 'Comments for this page could not be found.',
  },
  content: {
    title: 'Content not found',
    message: 'The requested content could not be found.',
  },
};

const FORBIDDEN_COPY: Record<
  QueryErrorResource,
  { title: string; message: string }
> = {
  workspace: {
    title: 'Access denied',
    message: 'You do not have permission to access this workspace.',
  },
  workspaces: {
    title: 'Access denied',
    message: 'You do not have permission to view these workspaces.',
  },
  space: {
    title: 'Access denied',
    message: 'You do not have permission to view this space.',
  },
  spaces: {
    title: 'Access denied',
    message: 'You do not have permission to view spaces in this workspace.',
  },
  page: {
    title: 'Access denied',
    message: 'You do not have permission to view this page.',
  },
  history: {
    title: 'Access denied',
    message: 'You do not have permission to view version history.',
  },
  comments: {
    title: 'Access denied',
    message: 'You do not have permission to view comments on this page.',
  },
  content: {
    title: 'Access denied',
    message: 'You do not have permission to view this content.',
  },
};

const TRANSIENT_COPY: Record<
  QueryErrorResource,
  { title: string; message: string }
> = {
  workspace: {
    title: 'Unable to load this workspace',
    message:
      'A temporary connection issue prevented this workspace from loading. Please try again.',
  },
  workspaces: {
    title: 'Unable to load workspaces',
    message:
      'A temporary connection issue prevented your workspaces from loading. Please try again.',
  },
  space: {
    title: 'Unable to load this space',
    message:
      'A temporary connection issue prevented this space from loading. Your sidebar and other pages are still available.',
  },
  spaces: {
    title: 'Unable to load spaces',
    message:
      'A temporary connection issue prevented spaces from loading. Please try again.',
  },
  page: {
    title: 'Unable to load this page',
    message:
      'A temporary connection issue prevented this page from loading. Your sidebar and other pages are still available.',
  },
  history: {
    title: 'Unable to load version history',
    message:
      'A temporary connection issue prevented this revision from loading. Please try again.',
  },
  comments: {
    title: 'Unable to load comments',
    message:
      'A temporary connection issue prevented comments from loading. Please try again.',
  },
  content: {
    title: 'Unable to load content',
    message:
      'A temporary connection issue prevented this content from loading. Please try again.',
  },
};

/**
 * Classifies a tRPC or network query error into safe, plain-language copy and
 * retry eligibility. Never exposes raw stack traces, SQL errors, or tRPC codes.
 */
export function classifyQueryError(
  error: unknown,
  options?: { resource?: QueryErrorResource }
): ClassifiedQueryError {
  const resource = options?.resource ?? 'content';
  const code = getTrpcErrorCode(error);

  if (code === 'NOT_FOUND') {
    const copy = NOT_FOUND_COPY[resource];
    return {
      kind: 'not_found',
      title: copy.title,
      message: copy.message,
      canRetry: false,
    };
  }

  if (code === 'FORBIDDEN') {
    const copy = FORBIDDEN_COPY[resource];
    return {
      kind: 'forbidden',
      title: copy.title,
      message: copy.message,
      canRetry: false,
    };
  }

  if (code === 'UNAUTHORIZED') {
    return {
      kind: 'unauthorized',
      title: 'Sign in required',
      message: 'Your session has expired. Sign in again to continue.',
      canRetry: false,
    };
  }

  const copy = TRANSIENT_COPY[resource];
  return {
    kind: 'transient',
    title: copy.title,
    message: copy.message,
    canRetry: true,
  };
}

const INTERNAL_ERROR_PATTERNS = [
  /\n\s+at\s+/,
  /\b(?:PostgresError|QueryFailedError|DrizzleError|SQLSTATE)\b/i,
  /\b(?:relation|column|constraint)\s+"[^"]+"\s+(?:does not exist|violates)/i,
  /\b(?:duplicate key value violates|violates foreign key constraint|syntax error at or near)\b/i,
  /\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)\b/,
  /^(?:INTERNAL_SERVER_ERROR|BAD_GATEWAY|SERVICE_UNAVAILABLE|TIMEOUT|PRECONDITION_FAILED|UNPROCESSABLE_CONTENT|PARSE_ERROR)$/,
];

function isInternalErrorMessage(message: string): boolean {
  return INTERNAL_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

export function formatTrpcError(
  error: { message?: string | null } | null | undefined,
  fallback = 'Something went wrong'
): string {
  const raw = error?.message?.trim();
  if (!raw) return fallback;

  if (raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const messages: string[] = [];
        const seen = new Set<string>();
        for (const item of parsed) {
          if (
            item &&
            typeof item === 'object' &&
            'message' in item &&
            typeof (item as { message?: unknown }).message === 'string'
          ) {
            const msg = (item as { message: string }).message.trim();
            if (msg && !seen.has(msg) && !isInternalErrorMessage(msg)) {
              seen.add(msg);
              messages.push(msg);
            }
          }
        }
        if (messages.length > 0) {
          return messages.join('; ');
        }
      }
    } catch {
      // Fall through to raw message
    }
  }

  if (isInternalErrorMessage(raw)) {
    return fallback;
  }

  return raw;
}

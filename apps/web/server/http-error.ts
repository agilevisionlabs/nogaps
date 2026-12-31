import { NextResponse } from 'next/server';
import { TRPCError } from '@trpc/server';

const STATUS_BY_CODE: Partial<Record<TRPCError['code'], number>> = {
  PARSE_ERROR: 400,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_SUPPORTED: 405,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNPROCESSABLE_CONTENT: 422,
  TOO_MANY_REQUESTS: 429,
  CLIENT_CLOSED_REQUEST: 499,
  INTERNAL_SERVER_ERROR: 500,
};

export function toNextErrorResponse(
  error: unknown,
  fallbackMessage: string = 'Internal Server Error'
) {
  if (error instanceof TRPCError) {
    return NextResponse.json(
      { error: error.message },
      { status: STATUS_BY_CODE[error.code] ?? 500 }
    );
  }

  console.error(error);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

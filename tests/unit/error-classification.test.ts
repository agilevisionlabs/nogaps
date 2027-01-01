import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyQueryError,
  getTrpcErrorCode,
} from '../../apps/web/lib/format-error';

describe('getTrpcErrorCode', () => {
  it('extracts code from tRPC client error data.code', () => {
    assert.equal(
      getTrpcErrorCode({ data: { code: 'NOT_FOUND' } }),
      'NOT_FOUND'
    );
    assert.equal(
      getTrpcErrorCode({ data: { code: 'forbidden' } }),
      'FORBIDDEN'
    );
  });

  it('extracts code from shape.data.code fallback', () => {
    assert.equal(
      getTrpcErrorCode({ shape: { data: { code: 'UNAUTHORIZED' } } }),
      'UNAUTHORIZED'
    );
  });

  it('infers code from httpStatus when code is absent', () => {
    assert.equal(getTrpcErrorCode({ data: { httpStatus: 404 } }), 'NOT_FOUND');
    assert.equal(getTrpcErrorCode({ data: { httpStatus: 403 } }), 'FORBIDDEN');
    assert.equal(
      getTrpcErrorCode({ data: { httpStatus: 401 } }),
      'UNAUTHORIZED'
    );
  });

  it('returns null for plain network errors or primitives', () => {
    assert.equal(getTrpcErrorCode(new TypeError('Failed to fetch')), null);
    assert.equal(getTrpcErrorCode(null), null);
    assert.equal(getTrpcErrorCode('error'), null);
  });
});

describe('classifyQueryError', () => {
  it('maps NOT_FOUND to non-retryable plain-language copy per resource', () => {
    const pageErr = classifyQueryError(
      { data: { code: 'NOT_FOUND' }, message: 'NOT_FOUND: row missing' },
      { resource: 'page' }
    );
    assert.equal(pageErr.kind, 'not_found');
    assert.equal(pageErr.title, 'Page not found');
    assert.equal(pageErr.canRetry, false);
    assert.ok(!pageErr.message.includes('NOT_FOUND'));

    const spaceErr = classifyQueryError(
      { data: { code: 'NOT_FOUND' } },
      { resource: 'space' }
    );
    assert.equal(spaceErr.kind, 'not_found');
    assert.equal(spaceErr.title, 'Space not found');
    assert.equal(spaceErr.canRetry, false);
  });

  it('maps FORBIDDEN to non-retryable access denied copy', () => {
    const err = classifyQueryError(
      { data: { code: 'FORBIDDEN' }, message: 'FORBIDDEN: RLS policy denied' },
      { resource: 'page' }
    );
    assert.equal(err.kind, 'forbidden');
    assert.equal(err.title, 'Access denied');
    assert.equal(err.canRetry, false);
    assert.ok(!err.message.includes('RLS'));
    assert.ok(!err.message.includes('FORBIDDEN'));
  });

  it('maps UNAUTHORIZED to non-retryable sign-in prompt', () => {
    const err = classifyQueryError({ data: { code: 'UNAUTHORIZED' } });
    assert.equal(err.kind, 'unauthorized');
    assert.equal(err.title, 'Sign in required');
    assert.equal(err.canRetry, false);
  });

  it('maps 500, timeouts, and network errors to retryable transient copy without leaking SQL or stack traces', () => {
    const sqlErr = classifyQueryError(
      {
        data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
        message:
          'SELECT * FROM pages WHERE workspace_id = $1; Error: connection refused\n    at Pool.query (/app/node_modules/pg/lib/pool.js:10:5)',
      },
      { resource: 'page' }
    );
    assert.equal(sqlErr.kind, 'transient');
    assert.equal(sqlErr.title, 'Unable to load this page');
    assert.equal(sqlErr.canRetry, true);
    assert.ok(!sqlErr.message.includes('SELECT'));
    assert.ok(!sqlErr.message.includes('INTERNAL_SERVER_ERROR'));
    assert.ok(!sqlErr.message.includes('Pool.query'));

    const netErr = classifyQueryError(new TypeError('Failed to fetch'), {
      resource: 'workspaces',
    });
    assert.equal(netErr.kind, 'transient');
    assert.equal(netErr.title, 'Unable to load workspaces');
    assert.equal(netErr.canRetry, true);
  });
});

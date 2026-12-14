import { PublishError } from '@eli5/core';
import { describe, expect, it } from 'vitest';
import { classifyPublishError, googleStatusReason } from '../src/adapters/publish/youtube.js';
import { ReauthRequiredError } from '../src/security/errors.js';

/** A gaxios-shaped error with an HTTP status and (optionally) a structured reason. */
const http = (status: number, reason?: string) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: reason ? { error: { code: status, message: reason, errors: [{ reason }] } } : { error: { code: status } } },
  });

describe('classifyPublishError (D-03, research Pattern 1)', () => {
  const table: Array<[string, unknown, 'rejected' | 'unknown']> = [
    ['ReauthRequiredError', new ReauthRequiredError('youtube', 'expired'), 'rejected'],
    [
      'raw invalid_grant (sanitizes to ReauthRequiredError)',
      Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: 'invalid_grant' } } }),
      'rejected',
    ],
    ['400 invalidTags', { response: { status: 400, data: { error: { errors: [{ reason: 'invalidTags' }] } } } }, 'rejected'],
    ['400 invalidTitle', http(400, 'invalidTitle'), 'rejected'],
    ['403 quotaExceeded', http(403, 'quotaExceeded'), 'rejected'],
    ['403 uploadLimitExceeded', http(403, 'uploadLimitExceeded'), 'rejected'],
    ['401 with reason', http(401, 'authError'), 'rejected'],
    ['404 with reason', http(404, 'notFound'), 'rejected'],
    ['400 with no reason', http(400), 'unknown'],
    ['408 with reason', http(408, 'requestTimeout'), 'unknown'],
    ['429 with reason', http(429, 'rateLimitExceeded'), 'unknown'],
    ['500 backendError', http(500, 'backendError'), 'unknown'],
    ['503 with no reason', http(503), 'unknown'],
    ['ECONNRESET', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), 'unknown'],
    ['ETIMEDOUT', Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }), 'unknown'],
    ['AbortError (timeout, no status)', Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }), 'unknown'],
    ['plain Error', new Error('boom'), 'unknown'],
    ['non-error value', 'boom', 'unknown'],
    ['PublishError rejected keeps its kind', new PublishError('rejected', 'refusing to upload'), 'rejected'],
    ['PublishError unknown keeps its kind', new PublishError('unknown', 'no id'), 'unknown'],
  ];

  it.each(table)('%s -> %s', (_name, err, kind) => {
    expect(classifyPublishError(err)).toBe(kind);
  });

  it('googleStatusReason reads a numeric status, a numeric-string status and the first reason', () => {
    expect(googleStatusReason(http(403, 'forbidden'))).toEqual({ status: 403, reason: 'forbidden' });
    expect(googleStatusReason({ code: '503' })).toEqual({ status: 503, reason: null });
    expect(googleStatusReason({ code: 'ECONNRESET' })).toEqual({ status: null, reason: null });
    expect(googleStatusReason(null)).toEqual({ status: null, reason: null });
  });
});

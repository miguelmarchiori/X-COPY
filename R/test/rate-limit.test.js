'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ratePolicy, createRateLimiter } = require('../rate-limit');

test('sensitive endpoints have explicit, bounded policies', () => {
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/auth/login' }), ['login', 10, 900]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/auth/register' }), ['register', 5, 3600]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/auth/forgot-password' }), ['recovery', 3, 900]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/auth/reset-password' }), ['reset', 8, 900]);
  assert.deepEqual(ratePolicy({ method: 'PATCH', path: '/api/auth/password' }), ['password-change', 5, 900]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/admin/password-reset' }), ['admin-reset', 5, 900]);
  assert.deepEqual(ratePolicy({ method: 'GET', path: '/api/features/export' }), ['export', 3, 900]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/auth/2fa/enable' }), ['two-factor', 10, 900]);
  assert.deepEqual(ratePolicy({ method: 'POST', path: '/api/account/delete' }), ['account-delete', 5, 900]);
});

test('all mutating API routes have a shared fallback policy', () => {
  assert.deepEqual(ratePolicy({ method: 'PATCH', path: '/api/profile' }), ['mutations', 180, 60]);
  assert.equal(ratePolicy({ method: 'GET', path: '/api/profile' }), null);
  assert.equal(ratePolicy({ method: 'POST', path: '/health' }), null);
});

test('middleware stores only a digest of the client IP and continues under the limit', async () => {
  let queryArgs;
  let nextCalled = false;
  const query = async (_sql, args) => {
    queryArgs = args;
    return { rows: [{ hit_count: 1, retry_after: 60 }] };
  };
  const headers = {};
  const res = { setHeader: (key, value) => { headers[key] = value; } };
  const middleware = createRateLimiter(query, () => assert.fail('unexpected rejection'));
  await middleware({ method: 'POST', path: '/api/auth/login', ip: '203.0.113.10' }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(queryArgs[0].startsWith('login:'), true);
  assert.equal(queryArgs[0].includes('203.0.113.10'), false);
  assert.equal(queryArgs[1], 900);
  assert.equal(headers['RateLimit-Limit'], '10');
});

test('middleware rejects requests over the configured limit', async () => {
  let failure;
  const query = async () => ({ rows: [{ hit_count: 11, retry_after: 42 }] });
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; }
  };
  const fail = (response, status, message) => {
    failure = { response, status, message };
    return failure;
  };
  const middleware = createRateLimiter(query, fail);
  await middleware({ method: 'POST', path: '/api/auth/login', ip: '203.0.113.11' }, res, () => assert.fail('next must not run'));
  assert.equal(failure.status, 429);
  assert.equal(res.headers['Retry-After'], '42');
});

test('middleware fails closed when PostgreSQL is unavailable', async () => {
  let failure;
  const fail = (_response, status) => { failure = status; };
  const logger = { error() {} };
  const middleware = createRateLimiter(async () => { throw new Error('database down'); }, fail, logger);
  await middleware({ method: 'POST', path: '/api/auth/login', ip: '203.0.113.12' }, { setHeader() {} }, () => assert.fail('next must not run'));
  assert.equal(failure, 503);
});

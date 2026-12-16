'use strict';

const crypto = require('crypto');

function ratePolicy(req) {
  const path = req.path;
  if (req.method === 'POST' && path === '/api/auth/login') return ['login', 10, 15 * 60];
  if (req.method === 'POST' && path === '/api/auth/register') return ['register', 5, 60 * 60];
  if (req.method === 'POST' && path === '/api/auth/forgot-password') return ['recovery', 3, 15 * 60];
  if (req.method === 'POST' && path === '/api/auth/reset-password') return ['reset', 8, 15 * 60];
  if (req.method === 'PATCH' && path === '/api/auth/password') return ['password-change', 5, 15 * 60];
  if (req.method === 'POST' && path === '/api/admin/password-reset') return ['admin-reset', 5, 15 * 60];
  if (req.method === 'GET' && path === '/api/features/export') return ['export', 3, 15 * 60];
  if (path.startsWith('/api/auth/2fa/')) return ['two-factor', 10, 15 * 60];
  if (req.method === 'POST' && path === '/api/account/delete') return ['account-delete', 5, 15 * 60];
  if (path.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return ['mutations', 180, 60];
  }
  return null;
}

function createRateLimiter(query, fail, logger = console) {
  return async function rateLimitMiddleware(req, res, next) {
    const policy = ratePolicy(req);
    if (!policy) return next();
    try {
      const [scope, limit, windowSeconds] = policy;
      const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
      const ipDigest = crypto.createHash('sha256').update(clientIp).digest('hex');
      const bucketKey = scope + ':' + ipDigest;
      const result = await query(
        "INSERT INTO rate_limit_buckets(bucket_key,hit_count,reset_at) VALUES($1,1,NOW()+($2 * INTERVAL '1 second')) " +
        'ON CONFLICT(bucket_key) DO UPDATE SET ' +
        'hit_count=CASE WHEN rate_limit_buckets.reset_at<=NOW() THEN 1 ELSE rate_limit_buckets.hit_count+1 END, ' +
        "reset_at=CASE WHEN rate_limit_buckets.reset_at<=NOW() THEN NOW()+($2 * INTERVAL '1 second') ELSE rate_limit_buckets.reset_at END " +
        'RETURNING hit_count, GREATEST(1,CEIL(EXTRACT(EPOCH FROM (reset_at-NOW()))))::int AS retry_after',
        [bucketKey, windowSeconds]
      );
      const bucket = result.rows[0];
      res.setHeader('RateLimit-Limit', String(limit));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - bucket.hit_count)));
      res.setHeader('RateLimit-Reset', String(Math.ceil(Date.now() / 1000) + bucket.retry_after));
      if (bucket.hit_count > limit) {
        res.setHeader('Retry-After', String(bucket.retry_after));
        return fail(res, 429, 'Muitas tentativas. Aguarde antes de tentar novamente.');
      }
      if (Math.random() < 0.01) {
        query("DELETE FROM rate_limit_buckets WHERE reset_at<NOW()-INTERVAL '1 day'").catch(() => {});
      }
      return next();
    } catch (error) {
      logger.error('Falha no rate limit:', error);
      return fail(res, 503, 'Proteção temporariamente indisponível. Tente novamente.');
    }
  };
}

module.exports = { ratePolicy, createRateLimiter };

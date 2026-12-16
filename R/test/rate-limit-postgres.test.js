'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { createRateLimiter } = require('../rate-limit');

const connectionString = process.env.TEST_DATABASE_URL;

test('PostgreSQL atomically enforces a shared rate limit across concurrent requests', {
  skip: !connectionString
}, async () => {
  const pool = new Pool({ connectionString, max: 8 });
  try {
    await pool.query('DROP TABLE IF EXISTS rate_limit_buckets');
    await pool.query('CREATE TABLE rate_limit_buckets(bucket_key TEXT PRIMARY KEY,hit_count INTEGER NOT NULL,reset_at TIMESTAMPTZ NOT NULL)');

    const query = (sql, params) => pool.query(sql, params);
    let accepted = 0;
    let rejected = 0;
    const fail = (_res, status) => {
      assert.equal(status, 429);
      rejected += 1;
    };
    const middleware = createRateLimiter(query, fail, { error() {} });

    await Promise.all(Array.from({ length: 20 }, async () => {
      const response = { setHeader() {} };
      await middleware(
        { method: 'POST', path: '/api/auth/login', ip: '198.51.100.20' },
        response,
        () => { accepted += 1; }
      );
    }));

    assert.equal(accepted, 10);
    assert.equal(rejected, 10);
    const stored = await pool.query('SELECT hit_count FROM rate_limit_buckets WHERE bucket_key LIKE $1', ['login:%']);
    assert.equal(stored.rows[0].hit_count, 20);

    await pool.query("UPDATE rate_limit_buckets SET reset_at=NOW()-INTERVAL '1 second' WHERE bucket_key LIKE $1", ['login:%']);
    await middleware(
      { method: 'POST', path: '/api/auth/login', ip: '198.51.100.20' },
      { setHeader() {} },
      () => { accepted += 1; }
    );
    assert.equal(accepted, 11);
    const reset = await pool.query('SELECT hit_count FROM rate_limit_buckets WHERE bucket_key LIKE $1', ['login:%']);
    assert.equal(reset.rows[0].hit_count, 1);
  } finally {
    await pool.query('DROP TABLE IF EXISTS rate_limit_buckets').catch(() => {});
    await pool.end();
  }
});

import { createRequire } from 'node:module';
import { handleSchedule } from '@vercel/schedules';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL ausente');

const databaseUrl = new URL(process.env.DATABASE_URL);
if (['require', 'prefer', 'verify-ca'].includes(databaseUrl.searchParams.get('sslmode'))) {
  databaseUrl.searchParams.set('sslmode', 'verify-full');
}

const pool = new Pool({
  connectionString: databaseUrl.toString(),
  max: 1,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
});

export const POST = handleSchedule(async (metadata) => {
  const result = await pool.query(`
    WITH due AS (
      SELECT id
      FROM scheduled_posts
      WHERE publish_at <= NOW()
      ORDER BY publish_at, id
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    ),
    removed AS (
      DELETE FROM scheduled_posts AS scheduled
      USING due
      WHERE scheduled.id = due.id
      RETURNING scheduled.account_id, scheduled.body, scheduled.image_url, scheduled.publish_at
    ),
    published AS (
      INSERT INTO posts(account_id, body, image_url, created_at)
      SELECT account_id, body, image_url, publish_at
      FROM removed
      RETURNING id
    )
    SELECT COUNT(*)::int AS published FROM published
  `);

  console.log('[R scheduled publisher]', {
    name: metadata.name,
    executionId: metadata.executionId,
    scheduledAt: metadata.scheduledAt,
    published: result.rows[0].published,
  });
});

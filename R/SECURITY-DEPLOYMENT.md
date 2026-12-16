# Security deployment notes

These changes are prepared on the legal-security-hardening branch. Back up PostgreSQL before deploying.

## Required environment variable

Set R_TOTP_ENCRYPTION_KEY in the production environment before users configure or continue using encrypted 2FA secrets. Generate a high-entropy value with:

```sh
openssl rand -hex 32
```

Keep the value in the deployment platform's secret manager. Do not commit it, expose it to the browser, or rotate it without a planned re-encryption migration. Losing the key prevents validation of encrypted TOTP secrets.

At application startup, when this variable is present, legacy plaintext TOTP secrets are encrypted in the database. New 2FA setup is blocked until the variable exists. If the variable is absent, legacy plaintext secrets remain readable for compatibility; deploy the key to complete the migration.

## Session tokens

Session cookie values remain random bearer tokens in the browser. The database stores SHA-256 digests prefixed with sha256:. Existing plaintext session rows are migrated at application startup; new sessions are stored hashed. Expired sessions continue to be rejected after 30 days.

## Cross-site request protection

Mutating API requests with an Origin header are restricted to the request host (or forwarded host). Cross-site Fetch Metadata requests are rejected. Verify that the production reverse proxy supplies the correct Host / X-Forwarded-Host headers.

## Operational controls still required

- API rate limiting is now persisted in PostgreSQL (`rate_limit_buckets`), so counters are shared across serverless instances. Login: 10/15 min; registration: 5/hour; password recovery: 3/15 min; password reset: 8/15 min; password change: 5/15 min; administrative password reset: 5/15 min; data export: 3/15 min; 2FA: 10/15 min; account deletion: 5/15 min; other mutating API routes: 180/min per client IP. The application stores only a SHA-256 digest of the client IP in the bucket key. Expired buckets are pruned opportunistically. Monitor table growth and tune thresholds from real traffic before launch. CI includes a PostgreSQL-backed concurrency test for shared counters and fixed-window reset behavior.
- Restrict database and deployment access; rotate any credentials that may have been exposed.
- Configure backups, retention, monitoring and an incident response process.
- Current avatar/banner, post-image and DM/group-image upload paths store data URLs in PostgreSQL, so their rows are removed with the account-owned records and cascading foreign keys. Video and other external URLs are references only; deleting a row does not delete the source file from a third-party host. Recheck this if uploads move to object storage, and apply the configured backup-retention/deletion policy.
- The legal drafts identify Miguel Marchiori da Silva Correia as the responsible person informed for the service and marchioritimoteo@gmail.com as the privacy/contact channel. Before launch, confirm that this is the correct operator/controller identity, that the mailbox is monitored, and that the legal documents have been reviewed.
- Run the production build and end-to-end tests against a staging database before deployment.

Account deletion removes the user row in a transaction. The current schema uses cascading foreign keys for account-owned records; independently stored files or external backups require their own retention/deletion procedures.


## Rate limiting deployment notes

The limiter uses the same PostgreSQL database as the application and fails closed with HTTP 503 if the rate-limit write cannot be completed. The Express proxy trust setting is configured for one trusted reverse-proxy hop; verify that the hosting platform uses exactly that topology so client IP attribution cannot be spoofed. Rate limiting is per IP and does not replace account-level abuse detection, bot mitigation, CAPTCHA or provider-level DDoS protection. Include `rate_limit_buckets` in database backup/restore and monitoring, and verify the schema migration on a staging copy.

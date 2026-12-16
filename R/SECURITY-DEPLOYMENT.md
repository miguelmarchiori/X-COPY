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

Session cookie values remain random bearer tokens in the browser. The database stores SHA-256 digests prefixed with sha256:. Existing plaintext session rows are migrated when their session is next used; new sessions are stored hashed. Expired sessions continue to be rejected after 30 days.

## Cross-site request protection

Mutating API requests with an Origin header are restricted to the request host (or forwarded host). Cross-site Fetch Metadata requests are rejected. Verify that the production reverse proxy supplies the correct Host / X-Forwarded-Host headers.

## Operational controls still required

- Configure durable rate limiting at the edge / hosting layer for login, registration, password recovery, 2FA and account deletion. Process-local counters are not sufficient in serverless or multi-instance deployments.
- Restrict database and deployment access; rotate any credentials that may have been exposed.
- Configure backups, retention, monitoring and an incident response process.
- Confirm object-storage cleanup for media if uploads are moved outside PostgreSQL.
- Review the legal documents and fill in the real operator identity and contact channel before public launch.
- Run the production build and end-to-end tests against a staging database before deployment.

Account deletion removes the user row in a transaction. The current schema uses cascading foreign keys for account-owned records; independently stored files or external backups require their own retention/deletion procedures.

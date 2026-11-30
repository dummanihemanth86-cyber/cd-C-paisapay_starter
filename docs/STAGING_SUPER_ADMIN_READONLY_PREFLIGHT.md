# Staging SUPER_ADMIN read-only preflight

This command reports whether the prerequisites for the separately approved first Staging SUPER_ADMIN bootstrap are present. It never performs bootstrap, changes users or OTP rows, touches sessions, changes financial flags, or runs migrations.

## Staging-only configuration

Configure these values only on the Render service `paisapay-api-staging`, using its protected environment-variable UI or an approved secret manager:

- `PAISAPAY_STAGING_READONLY_DATABASE_URL`: URL for the dedicated role `paisapay_staging_readonly`, pinned to `dpg-dbnnr3jl550s73fnn4f0-a.oregon-postgres.render.com/paisapay_staging`, with `sslmode=require` as its only query parameter and no fragment. The verifier independently builds the connection from that validated host/database/role, requires PostgreSQL port 5432, and explicitly enables certificate and hostname verification. This approval applies only to the SELECT-only verifier. Do not use `PAISAPAY_STAGING_ADMIN_DATABASE_URL`, `DATABASE_URL`, or any Production URL as a fallback.
- `PAISAPAY_STAGING_APPROVED_ACCOUNT_PHONE_E164`: the owner-approved account selector in normalized E.164 form. Store it as protected configuration. The verifier uses it only as a bound query parameter and never prints it.
- Set each of the following financial gates explicitly to the literal string `false`. The verifier checks raw process environment values, not application defaults or parsed booleans. Missing and unrecognized values fail closed:

  - `FINANCIAL_OPERATIONS_ENABLED`
  - `MANUAL_UPI_OPERATIONS_ENABLED`
  - `MANUAL_UPI_PRODUCTION_APPROVED`
  - `UPI_DEPOSIT_REWARD_ENABLED`
  - `P2P_ORDER_REWARD_ENABLED`
  - `P2P_ORDER_REWARD_PRODUCTION_APPROVED`
  - `P2P_ORDER_REWARD_EXTERNAL_RECONCILIATION_VERIFIED`
  - `REWARD_FUND_FUNDING_ENABLED`
  - `WALLET_ADJUSTMENTS_ENABLED`
  - `ADMIN_WALLET_FUNDING_ENABLED`
  - `ADMIN_WALLET_CREDITS_ENABLED`
  - `ADMIN_PHONEPE_CREDITS_ENABLED`
  - `ADMIN_PHONEPE_CREDITS_PRODUCTION_APPROVED`
  - `ADMIN_STAGING_DIRECT_CREDITS_ENABLED`
  - `ADMIN_WALLET_PRODUCTION_APPROVED`
  - `ADMIN_WALLET_EXTERNAL_RECONCILIATION_VERIFIED`
  - `WELCOME_BONUS_ENABLED`

- Keep `PAYMENT_PROVIDER=disabled` and the Render identity values `NODE_ENV=production`, `PAISAPAY_DEPLOYMENT_ENV=staging`, `RENDER=true`, and `RENDER_SERVICE_NAME=paisapay-api-staging`.

Never paste a database URL or account selector into a command line, source file, build log, or chat. Do not add these values to Production or a shared group that applies to Production. The Bootstrap database variable and validator remain separate and unchanged; Bootstrap continues to require `sslmode=verify-full`.

## Minimum database permissions

The reported read-only grants on `users(phone_e164, status)` and `otp_challenges(phone_e164, purpose, expires_at, consumed_at, created_at, delivery_status, attempts)` cover the account and OTP checks. The role also needs database `CONNECT` and schema `USAGE`.

The zero-Admin check additionally requires exactly `SELECT (id)` on `public.admin_users`; the reported current grants do not include that column. The verifier checks this permission first and reports a safe FAIL without querying the Admin table if it is absent. It does not alter grants. Obtain separate owner approval before an authorized database owner grants this minimum column-level permission to `paisapay_staging_readonly`. Do not grant write, schema-creation, ownership, or administrative permissions.

## Render execution

Run the verifier only after it has been reviewed and included in the Staging service build. It validates the exact Render Staging identity, pinned database hostname/name and role, the sole `sslmode=require` query parameter, verified encrypted transport, and all 17 raw financial flag values. It does not pass the URL to node-postgres, preventing parser query overrides from changing the target or TLS settings. It opens a PostgreSQL `READ ONLY` transaction, applies a bounded statement timeout through the client configuration, issues only parameterized `SELECT` statements inside the transaction, then rolls it back. Output contains PASS/FAIL statuses and safe reasons only.

The Render CLI supports running one command directly over SSH. For an isolated ephemeral Staging instance, the command form is:

```powershell
render ssh paisapay-api-staging --ephemeral --output text -- -o StrictHostKeyChecking=yes 'npm run admin:staging:verify-super-admin-preconditions'
```

Do not execute it until the verifier has been reviewed, protected Staging settings are confirmed, and the missing `admin_users.id` SELECT permission has received separate owner approval and been applied by an authorized database owner. Do not run `admin:bootstrap:staging:single` as part of this check. A passing preflight does not approve Bootstrap.

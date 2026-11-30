import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientConfig } from 'pg';
import {
  formatStagingPreflightReport,
  STAGING_APPROVED_ACCOUNT_PHONE_ENV,
  STAGING_READONLY_DATABASE_URL_ENV,
  STAGING_READONLY_STATEMENT_TIMEOUT_MS,
  STAGING_READONLY_DATABASE_USER,
  STAGING_PASSWORD_RESET_OTP_PROOF_SQL,
  validateStagingReadonlyEnvironment,
  verifyStagingSuperAdminPreconditions,
  type ReadonlyPgClient,
} from '../../scripts/verifyStagingSuperAdminPreconditions.js';
import { STAGING_FINANCIAL_FLAG_NAMES } from '../config/stagingFinancialFlags.js';
import { OTP_MAX_ATTEMPTS } from '../modules/auth/otpPolicy.js';
import { STAGING_DATABASE_HOST, STAGING_DATABASE_NAME, validateStagingDatabaseTarget } from '../../scripts/stagingSuperAdminProvision.js';

const approvedPhone = '+15551234567';
const readOnlyUrl = `postgresql://${STAGING_READONLY_DATABASE_USER}:synthetic-secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require`;

function validEnvironment(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'production',
    PAISAPAY_DEPLOYMENT_ENV: 'staging',
    RENDER: 'true',
    RENDER_SERVICE_NAME: 'paisapay-api-staging',
    PAYMENT_PROVIDER: 'disabled',
    [STAGING_READONLY_DATABASE_URL_ENV]: readOnlyUrl,
    [STAGING_APPROVED_ACCOUNT_PHONE_ENV]: approvedPhone,
    ...Object.fromEntries(STAGING_FINANCIAL_FLAG_NAMES.map((name) => [name, 'false'])),
    ...overrides,
  };
}

function fullGrants() {
  return {
    user_phone_select: true, user_status_select: true,
    otp_phone_select: true, otp_purpose_select: true, otp_expires_select: true,
    otp_consumed_select: true, otp_created_select: true, otp_delivery_select: true, otp_attempts_select: true,
    admin_id_select: true,
  };
}

function fakeClient(rowsBySql: (sql: string, values?: unknown[]) => Record<string, unknown> = (sql) => {
  if (sql.includes('current_database()')) return { database_name: STAGING_DATABASE_NAME, database_role: STAGING_READONLY_DATABASE_USER };
  if (sql.includes('has_column_privilege')) return fullGrants();
  if (sql.includes('COUNT(*)')) return { account_count: 1, all_active: true };
  if (sql.includes('FROM public.otp_challenges')) return { eligible: true };
  if (sql.includes('FROM public.admin_users')) return { no_admin_records: true };
  return {};
}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const fake = {
    connection: { stream: { encrypted: true, authorized: true, authorizationError: null } },
    connect: vi.fn(async () => undefined),
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      const row = rowsBySql(sql, values);
      return { rows: Object.keys(row).length ? [row] : [] };
    }),
    end: vi.fn(async () => undefined),
  } satisfies ReadonlyPgClient;
  return { fake, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('Staging read-only SUPER_ADMIN preflight', () => {
  it('accepts only the pinned Staging host/database and dedicated read-only role with sslmode=require', () => {
    expect(validateStagingReadonlyEnvironment(validEnvironment())).toEqual({
      host: STAGING_DATABASE_HOST,
      port: 5432,
      database: STAGING_DATABASE_NAME,
      username: STAGING_READONLY_DATABASE_USER,
      password: 'synthetic-secret',
      approvedPhoneE164: approvedPhone,
    });
    expect(() => validateStagingReadonlyEnvironment(validEnvironment({
      [STAGING_READONLY_DATABASE_URL_ENV]: `postgresql://paisapay_staging_readonly:secret@elsewhere.example/${STAGING_DATABASE_NAME}?sslmode=require`,
    }))).toThrow(/Staging database/);
    expect(() => validateStagingReadonlyEnvironment(validEnvironment({
      [STAGING_READONLY_DATABASE_URL_ENV]: `postgresql://paisapay_staging_readonly:secret@${STAGING_DATABASE_HOST}/other?sslmode=require`,
    }))).toThrow(/paisapay_staging/);
    expect(() => validateStagingReadonlyEnvironment(validEnvironment({
      [STAGING_READONLY_DATABASE_URL_ENV]: `postgresql://other_user:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require`,
    }))).toThrow(/read-only role/);
  });

  it('requires the dedicated URL and never falls back to Bootstrap or application URLs', () => {
    const env = validEnvironment({
      [STAGING_READONLY_DATABASE_URL_ENV]: undefined,
      PAISAPAY_STAGING_ADMIN_DATABASE_URL: `postgresql://admin:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=verify-full`,
      DATABASE_URL: `postgresql://app:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require`,
    });
    expect(() => validateStagingReadonlyEnvironment(env)).toThrow(/no database URL fallback/);
  });

  it.each([
    ['missing sslmode', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}`],
    ['sslmode=disable', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=disable`],
    ['sslmode=verify-full', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=verify-full`],
    ['duplicate sslmode', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&sslmode=require`],
    ['ssl override', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&ssl=false`],
    ['host override', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&host=other.example`],
    ['libpq compatibility override', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&uselibpqcompat=true`],
    ['root certificate override', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&sslrootcert=/tmp/custom-root.crt`],
    ['unexpected parameter', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require&application_name=unexpected`],
    ['nonstandard port', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}:5433/${STAGING_DATABASE_NAME}?sslmode=require`],
    ['fragment', `postgresql://${STAGING_READONLY_DATABASE_USER}:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require#unexpected`],
  ])('rejects %s', (_label, url) => {
    expect(() => validateStagingReadonlyEnvironment(validEnvironment({ [STAGING_READONLY_DATABASE_URL_ENV]: url })))
      .toThrow();
  });

  it('passes only the validated connection target and strict TLS config to node-postgres', async () => {
    let clientConfig: ClientConfig | undefined;
    const { fake } = fakeClient();
    await verifyStagingSuperAdminPreconditions(validEnvironment(), (config) => {
      clientConfig = config;
      return fake;
    });

    expect(clientConfig?.host).toBe(STAGING_DATABASE_HOST);
    expect(clientConfig?.port).toBe(5432);
    expect(clientConfig?.database).toBe(STAGING_DATABASE_NAME);
    expect(clientConfig?.user).toBe(STAGING_READONLY_DATABASE_USER);
    expect(clientConfig?.password).toBe('synthetic-secret');
    expect(clientConfig?.connectionString).toBeUndefined();
    expect(clientConfig?.ssl).toMatchObject({
      rejectUnauthorized: true,
      servername: STAGING_DATABASE_HOST,
      checkServerIdentity: expect.any(Function),
    });
    expect(clientConfig?.statement_timeout).toBe(STAGING_READONLY_STATEMENT_TIMEOUT_MS);
  });

  it('leaves the Bootstrap connection validator on sslmode=verify-full', () => {
    expect(validateStagingDatabaseTarget(`postgresql://admin:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=verify-full`))
      .toEqual({ hostname: STAGING_DATABASE_HOST, database: STAGING_DATABASE_NAME });
    expect(() => validateStagingDatabaseTarget(`postgresql://admin:secret@${STAGING_DATABASE_HOST}/${STAGING_DATABASE_NAME}?sslmode=require`))
      .toThrow(/sslmode=verify-full/);
  });

  it.each([
    ['missing challenge', 'SELECT EXISTS'],
    ['future consumption', 'consumed_at <= transaction_timestamp()'],
    ['older than fifteen minutes', "consumed_at >= transaction_timestamp() - INTERVAL '15 minutes'"],
    ['wrong purpose including ADMIN_PASSWORD_RESET', "purpose = 'PASSWORD_RESET'"],
    ['expired before successful consumption', 'expires_at > consumed_at'],
    ['future-created challenge', 'created_at <= consumed_at'],
    ['unaccepted delivery status', 'delivery_status = ANY($2::text[])'],
    ['attempts at the configured maximum', 'attempts < $3'],
  ])('SQL excludes %s proof', (_label, predicate) => {
    expect(STAGING_PASSWORD_RESET_OTP_PROOF_SQL).toContain(predicate);
    expect(STAGING_PASSWORD_RESET_OTP_PROOF_SQL).not.toContain('ADMIN_PASSWORD_RESET');
  });

  it('requires exact Render Staging identity and disabled payment provider', () => {
    for (const [name, value] of [
      ['PAISAPAY_DEPLOYMENT_ENV', 'production'],
      ['NODE_ENV', 'development'],
      ['RENDER', 'false'],
      ['RENDER_SERVICE_NAME', 'paisapay-api'],
      ['PAYMENT_PROVIDER', 'sandbox'],
    ]) {
      expect(() => validateStagingReadonlyEnvironment(validEnvironment({ [name]: value }))).toThrow();
    }
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES.flatMap((flag) => [
    { flag, label: 'missing', value: undefined },
    { flag, label: 'true', value: 'true' },
    { flag, label: 'unrecognized', value: 'off' },
  ]))('fails closed when $flag is $label and skips DB access', async ({ flag, value }) => {
    const env = validEnvironment({ [flag]: value });
    const factory = vi.fn();
    const report = await verifyStagingSuperAdminPreconditions(env, factory);
    expect(report.financialFlags[flag].status).toBe('FAIL');
    expect(report.database.reason).toMatch(/skipped/);
    expect(factory).not.toHaveBeenCalled();
  });

  it('verifies identity, owner account, password-reset proof, zero Admins, TLS, and read-only transaction', async () => {
    let clientConfig: ClientConfig | undefined;
    const { fake, calls } = fakeClient();
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), (config) => {
      clientConfig = config;
      return fake;
    });

    expect(report.service.status).toBe('PASS');
    expect(Object.values(report.financialFlags).every((entry) => entry.status === 'PASS')).toBe(true);
    expect(report.database.status).toBe('PASS');
    expect(report.tls.status).toBe('PASS');
    expect(report.account.status).toBe('PASS');
    expect(report.otpProof.status).toBe('PASS');
    expect(report.adminRecords.status).toBe('PASS');
    expect(clientConfig?.connectionTimeoutMillis).toBe(10_000);
    expect(clientConfig?.statement_timeout).toBe(STAGING_READONLY_STATEMENT_TIMEOUT_MS);
    expect(calls[0].sql).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(calls.at(-1)?.sql).toBe('ROLLBACK');
    expect(calls.find((call) => call.sql.includes('FROM public.otp_challenges'))?.values)
      .toEqual([approvedPhone, ['ACCEPTED', 'SENT', 'DELIVERED'], OTP_MAX_ATTEMPTS]);
    const otpSql = calls.find((call) => call.sql.includes('FROM public.otp_challenges'))?.sql ?? '';
    expect(otpSql).toContain("purpose = 'PASSWORD_RESET'");
    expect(otpSql).toContain("consumed_at >= transaction_timestamp() - INTERVAL '15 minutes'");
    expect(otpSql).toContain('consumed_at <= transaction_timestamp()');
    expect(otpSql).toContain('created_at <= consumed_at');
    expect(otpSql).toContain('expires_at > consumed_at');
    expect(otpSql).toContain('delivery_status = ANY($2::text[])');
    expect(otpSql).toContain('attempts < $3');
    expect(calls.find((call) => call.sql.includes('FROM public.admin_users'))?.sql)
      .toContain('COUNT(id) = 0');
    expect(calls.some(({ sql }) => /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE)\b/i.test(sql))).toBe(false);
    expect(fake.end).toHaveBeenCalledOnce();
  });

  it('fails on mismatched database identity before reading account data', async () => {
    const { fake, calls } = fakeClient((sql) => sql.includes('current_database()')
      ? { database_name: 'another_database', database_role: STAGING_READONLY_DATABASE_USER }
      : {});
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), () => fake);
    expect(report.database.status).toBe('FAIL');
    expect(report.account.status).toBe('FAIL');
    expect(calls.some(({ sql }) => sql.includes('FROM public.users'))).toBe(false);
    expect(calls.at(-1)?.sql).toBe('ROLLBACK');
  });

  it('fails if the transport is not encrypted and does not query the database', async () => {
    const { fake, calls } = fakeClient();
    fake.connection!.stream!.encrypted = false;
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), () => fake);
    expect(report.tls.status).toBe('FAIL');
    expect(calls).toHaveLength(0);
  });

  it('fails if TLS is encrypted but the peer certificate or hostname was not verified', async () => {
    const { fake, calls } = fakeClient();
    fake.connection!.stream!.authorized = false;
    fake.connection!.stream!.authorizationError = 'CERT_UNTRUSTED';
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), () => fake);
    expect(report.tls.status).toBe('FAIL');
    expect(calls).toHaveLength(0);
  });

  it('rejects missing or inactive owner-approved account without reading OTP rows', async () => {
    const { fake: missing, calls: missingCalls } = fakeClient((sql) => {
      if (sql.includes('current_database()')) return { database_name: STAGING_DATABASE_NAME, database_role: STAGING_READONLY_DATABASE_USER };
      if (sql.includes('has_column_privilege')) return fullGrants();
      if (sql.includes('COUNT(*)')) return { account_count: 0, all_active: false };
      return { no_admin_records: true };
    });
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), () => missing);
    expect(report.account.status).toBe('FAIL');
    expect(report.otpProof.reason).toMatch(/not queried/);
    expect(missingCalls.some(({ sql }) => sql.includes('FROM public.otp_challenges'))).toBe(false);

    const { fake: inactive } = fakeClient((sql) => {
      if (sql.includes('current_database()')) return { database_name: STAGING_DATABASE_NAME, database_role: STAGING_READONLY_DATABASE_USER };
      if (sql.includes('has_column_privilege')) return fullGrants();
      if (sql.includes('COUNT(*)')) return { account_count: 1, all_active: false };
      return { no_admin_records: true };
    });
    expect((await verifyStagingSuperAdminPreconditions(validEnvironment(), () => inactive)).account.status).toBe('FAIL');
  });

  it('enforces the exact Admin SELECT permission and does not count without it', async () => {
    const { fake, calls } = fakeClient((sql) => {
      if (sql.includes('current_database()')) return { database_name: STAGING_DATABASE_NAME, database_role: STAGING_READONLY_DATABASE_USER };
      if (sql.includes('has_column_privilege')) return { ...fullGrants(), admin_id_select: false };
      if (sql.includes('COUNT(*)')) return { account_count: 1, all_active: true };
      if (sql.includes('FROM public.otp_challenges')) return { eligible: true };
      return {};
    });
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment(), () => fake);
    expect(report.adminRecords.status).toBe('FAIL');
    expect(report.adminRecords.reason).toMatch(/public\.admin_users\.id/);
    expect(calls.some(({ sql }) => sql.includes('COUNT(id)'))).toBe(false);
  });

  it('rejects existing Admin records and nonqualifying OTP proof without printing private values', async () => {
    const secretPhone = '+15559876543';
    const { fake } = fakeClient((sql) => {
      if (sql.includes('current_database()')) return { database_name: STAGING_DATABASE_NAME, database_role: STAGING_READONLY_DATABASE_USER };
      if (sql.includes('has_column_privilege')) return fullGrants();
      if (sql.includes('COUNT(*)')) return { account_count: 1, all_active: true };
      if (sql.includes('FROM public.otp_challenges')) return { eligible: false };
      if (sql.includes('FROM public.admin_users')) return { no_admin_records: false };
      return {};
    });
    const report = await verifyStagingSuperAdminPreconditions(validEnvironment({
      [STAGING_APPROVED_ACCOUNT_PHONE_ENV]: secretPhone,
    }), () => fake);
    const output = formatStagingPreflightReport(report).join('\n');
    expect(report.otpProof.status).toBe('FAIL');
    expect(report.adminRecords.status).toBe('FAIL');
    expect(output).not.toContain(secretPhone);
    expect(output).not.toContain('synthetic-secret');
    expect(output).not.toContain(readOnlyUrl);
  });

  it('keeps the account selector parameterized and uses only SELECT plus read-only transaction control', async () => {
    const { fake, calls } = fakeClient();
    await verifyStagingSuperAdminPreconditions(validEnvironment(), () => fake);
    for (const call of calls) {
      expect(call.sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
      if (call.values) expect(call.sql).toContain('$');
    }
    expect(calls.some((call) => call.values?.includes(approvedPhone))).toBe(true);
  });
});

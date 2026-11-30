import { pathToFileURL } from 'node:url';
import { checkServerIdentity } from 'node:tls';
import { Client, type ClientConfig } from 'pg';
import { STAGING_FINANCIAL_FLAG_NAMES } from '../src/config/stagingFinancialFlags.js';
import { OTP_MAX_ATTEMPTS } from '../src/modules/auth/otpPolicy.js';
import { STAGING_DATABASE_HOST, STAGING_DATABASE_NAME } from './stagingSuperAdminProvision.js';

export const STAGING_READONLY_DATABASE_USER = 'paisapay_staging_readonly';
export const STAGING_READONLY_DATABASE_URL_ENV = 'PAISAPAY_STAGING_READONLY_DATABASE_URL';
export const STAGING_APPROVED_ACCOUNT_PHONE_ENV = 'PAISAPAY_STAGING_APPROVED_ACCOUNT_PHONE_E164';
export const STAGING_READONLY_STATEMENT_TIMEOUT_MS = 5_000;

export type PreflightCheck = { status: 'PASS' | 'FAIL'; reason: string };
export type StagingSuperAdminPreflightReport = {
  service: PreflightCheck;
  financialFlags: Record<(typeof STAGING_FINANCIAL_FLAG_NAMES)[number], PreflightCheck>;
  database: PreflightCheck;
  tls: PreflightCheck;
  account: PreflightCheck;
  otpProof: PreflightCheck;
  adminRecords: PreflightCheck;
};
export type StagingReadonlyConfig = {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  approvedPhoneE164: string;
};

export interface ReadonlyPgClient {
  connect(): Promise<void>;
  query(sql: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
  connection?: { stream?: { encrypted?: boolean; authorized?: boolean; authorizationError?: Error | string | null } };
}
export type ReadonlyPgClientFactory = (config: ClientConfig) => ReadonlyPgClient;

const acceptedDeliveryStatuses = ['ACCEPTED', 'SENT', 'DELIVERED'];
const e164Pattern = /^\+[1-9]\d{7,14}$/;

export const STAGING_PASSWORD_RESET_OTP_PROOF_SQL = `
  SELECT EXISTS (
    SELECT 1
      FROM public.otp_challenges
     WHERE phone_e164 = $1
       AND purpose = 'PASSWORD_RESET'
       AND consumed_at >= transaction_timestamp() - INTERVAL '15 minutes'
       AND consumed_at <= transaction_timestamp()
       AND created_at <= consumed_at
       AND expires_at > consumed_at
       AND delivery_status = ANY($2::text[])
       AND attempts < $3
  ) AS eligible
`;

export function validateStagingReadonlyEnvironment(
  values: Readonly<Record<string, string | undefined>>,
): StagingReadonlyConfig {
  if (values.PAISAPAY_DEPLOYMENT_ENV !== 'staging'
    || values.NODE_ENV !== 'production'
    || values.RENDER !== 'true'
    || values.RENDER_SERVICE_NAME !== 'paisapay-api-staging') {
    throw new Error('The verifier can run only in the identified Render Staging service.');
  }
  if (values.PAYMENT_PROVIDER !== 'disabled') {
    throw new Error('PAYMENT_PROVIDER must be explicitly disabled for this preflight.');
  }

  const connectionString = values[STAGING_READONLY_DATABASE_URL_ENV];
  if (!connectionString) {
    throw new Error(`${STAGING_READONLY_DATABASE_URL_ENV} is required; no database URL fallback is allowed.`);
  }
  if (connectionString === values.PAISAPAY_STAGING_ADMIN_DATABASE_URL
    || connectionString === values.DATABASE_URL) {
    throw new Error('The read-only connection must be separate from all application and bootstrap database URLs.');
  }

  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('The dedicated read-only database URL is invalid.');
  }

  let username = '';
  let databaseName = '';
  let password = '';
  try {
    username = decodeURIComponent(url.username);
    databaseName = decodeURIComponent(url.pathname.slice(1));
    password = decodeURIComponent(url.password);
  } catch {
    throw new Error('The dedicated read-only database URL is invalid.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname.toLowerCase() !== STAGING_DATABASE_HOST) {
    throw new Error('The dedicated connection must target the allowlisted Staging database using its read-only role.');
  }
  if (databaseName !== STAGING_DATABASE_NAME) throw new Error('The dedicated read-only connection must target paisapay_staging.');
  if (username !== STAGING_READONLY_DATABASE_USER || !password) {
    throw new Error('The database username must use the dedicated read-only role.');
  }
  if (url.port && url.port !== '5432') {
    throw new Error('The dedicated read-only connection must use the PostgreSQL port 5432.');
  }

  const queryParameters = Array.from(url.searchParams.entries());
  if (url.hash || queryParameters.length !== 1
    || queryParameters[0][0] !== 'sslmode' || queryParameters[0][1] !== 'require') {
    throw new Error('The dedicated read-only database URL must contain only sslmode=require; all other query parameters and fragments are rejected.');
  }

  const approvedPhoneE164 = values[STAGING_APPROVED_ACCOUNT_PHONE_ENV];
  if (!approvedPhoneE164 || !e164Pattern.test(approvedPhoneE164)) {
    throw new Error(`${STAGING_APPROVED_ACCOUNT_PHONE_ENV} must contain the privately configured owner-approved E.164 selector.`);
  }

  return {
    host: STAGING_DATABASE_HOST,
    port: 5432,
    database: STAGING_DATABASE_NAME,
    username,
    password,
    approvedPhoneE164,
  };
}

function check(status: 'PASS' | 'FAIL', reason: string): PreflightCheck {
  return { status, reason };
}

function initialReport(values: Readonly<Record<string, string | undefined>>): StagingSuperAdminPreflightReport {
  const flags = Object.fromEntries(STAGING_FINANCIAL_FLAG_NAMES.map((name) => [
    name,
    values[name] === 'false'
      ? check('PASS', 'explicitly false')
      : check('FAIL', 'must be explicitly set to the string false'),
  ])) as StagingSuperAdminPreflightReport['financialFlags'];
  const serviceMatches = values.PAISAPAY_DEPLOYMENT_ENV === 'staging'
    && values.NODE_ENV === 'production'
    && values.RENDER === 'true'
    && values.RENDER_SERVICE_NAME === 'paisapay-api-staging';
  return {
    service: serviceMatches ? check('PASS', 'identified Staging service') : check('FAIL', 'Render Staging service identity did not match'),
    financialFlags: flags,
    database: check('FAIL', 'not queried because preflight configuration did not pass'),
    tls: check('FAIL', 'not connected'),
    account: check('FAIL', 'not queried'),
    otpProof: check('FAIL', 'not queried'),
    adminRecords: check('FAIL', 'not queried'),
  };
}

function hasVerifiedEncryptedTransport(client: ReadonlyPgClient): boolean {
  const stream = client.connection?.stream;
  return stream?.encrypted === true
    && stream.authorized === true
    && (stream.authorizationError === undefined || stream.authorizationError === null);
}

function rowBoolean(row: Record<string, unknown> | undefined, key: string): boolean {
  return row?.[key] === true;
}

export async function verifyStagingSuperAdminPreconditions(
  values: Readonly<Record<string, string | undefined>>,
  createClient: ReadonlyPgClientFactory = (config) => new Client(config) as unknown as ReadonlyPgClient,
): Promise<StagingSuperAdminPreflightReport> {
  const report = initialReport(values);
  const allFlagsOff = Object.values(report.financialFlags).every((entry) => entry.status === 'PASS');

  let config: StagingReadonlyConfig;
  try {
    config = validateStagingReadonlyEnvironment(values);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Preflight configuration is invalid.';
    report.database = check('FAIL', reason);
    if (report.service.status !== 'PASS') report.database = check('FAIL', 'Render Staging service identity did not match');
    return report;
  }

  if (!allFlagsOff) {
    report.database = check('FAIL', 'database checks skipped because one or more financial flags are not explicitly false');
    return report;
  }
  if (values.PAYMENT_PROVIDER !== 'disabled') {
    report.database = check('FAIL', 'database checks skipped because PAYMENT_PROVIDER is not explicitly disabled');
    return report;
  }

  const client = createClient({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.username,
    password: config.password,
    ssl: {
      rejectUnauthorized: true,
      servername: STAGING_DATABASE_HOST,
      checkServerIdentity: (_servername, certificate) => checkServerIdentity(STAGING_DATABASE_HOST, certificate),
    },
    connectionTimeoutMillis: 10_000,
    statement_timeout: STAGING_READONLY_STATEMENT_TIMEOUT_MS,
    application_name: 'paisapay-staging-readonly-preflight',
  });
  let transactionOpen = false;
  try {
    await client.connect();
    if (!hasVerifiedEncryptedTransport(client)) {
      report.database = check('FAIL', 'database connection did not negotiate verified TLS');
      report.tls = check('FAIL', 'TLS encryption and certificate/hostname verification are required');
      return report;
    }
    report.tls = check('PASS', 'TLS encryption and certificate/hostname verification are active');

    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    const identityResult = await client.query(
      'SELECT current_database() AS database_name, current_user AS database_role',
    );
    const identity = identityResult.rows[0];
    const identityMatches = identity?.database_name === STAGING_DATABASE_NAME
      && identity?.database_role === STAGING_READONLY_DATABASE_USER;
    if (!identityMatches) {
      report.database = check('FAIL', 'connected database or role did not match the approved Staging identity');
      return report;
    }
    report.database = check('PASS', 'database name and dedicated read-only role matched Staging allowlist');

    const grantResult = await client.query(`
      SELECT
        has_column_privilege(current_user, 'public.users', 'phone_e164', 'SELECT') AS user_phone_select,
        has_column_privilege(current_user, 'public.users', 'status', 'SELECT') AS user_status_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'phone_e164', 'SELECT') AS otp_phone_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'purpose', 'SELECT') AS otp_purpose_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'expires_at', 'SELECT') AS otp_expires_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'consumed_at', 'SELECT') AS otp_consumed_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'created_at', 'SELECT') AS otp_created_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'delivery_status', 'SELECT') AS otp_delivery_select,
        has_column_privilege(current_user, 'public.otp_challenges', 'attempts', 'SELECT') AS otp_attempts_select,
        has_column_privilege(current_user, 'public.admin_users', 'id', 'SELECT') AS admin_id_select
    `);
    const grants = grantResult.rows[0] ?? {};
    const accountGrantReady = rowBoolean(grants, 'user_phone_select') && rowBoolean(grants, 'user_status_select');
    const otpGrantReady = rowBoolean(grants, 'otp_phone_select')
      && rowBoolean(grants, 'otp_purpose_select')
      && rowBoolean(grants, 'otp_expires_select')
      && rowBoolean(grants, 'otp_consumed_select')
      && rowBoolean(grants, 'otp_created_select')
      && rowBoolean(grants, 'otp_delivery_select')
      && rowBoolean(grants, 'otp_attempts_select');

    let uniqueActive = false;
    if (!accountGrantReady) {
      report.account = check('FAIL', 'read-only role lacks a required SELECT column on public.users');
      report.otpProof = check('FAIL', 'account verification permissions are incomplete');
    } else {
      const accountResult = await client.query(
        `SELECT COUNT(*)::int AS account_count,
                COALESCE(bool_and(status = 'ACTIVE'), false) AS all_active
           FROM public.users
          WHERE phone_e164 = $1`,
        [config.approvedPhoneE164],
      );
      const account = accountResult.rows[0];
      uniqueActive = account?.account_count === 1 && account?.all_active === true;
      report.account = uniqueActive
        ? check('PASS', 'one matching owner-approved account is ACTIVE')
        : check('FAIL', 'no unique ACTIVE account matched the protected selector');

      if (!otpGrantReady) {
        report.otpProof = check('FAIL', 'read-only role lacks a required SELECT column on public.otp_challenges');
      } else if (!uniqueActive) {
        report.otpProof = check('FAIL', 'OTP proof was not queried because the account was not uniquely ACTIVE');
      } else {
        const otpResult = await client.query(
          STAGING_PASSWORD_RESET_OTP_PROOF_SQL,
          [config.approvedPhoneE164, acceptedDeliveryStatuses, OTP_MAX_ATTEMPTS],
        );
        report.otpProof = rowBoolean(otpResult.rows[0], 'eligible')
          ? check('PASS', 'recent consumed user PASSWORD_RESET proof meets expiry, delivery, and attempt rules')
          : check('FAIL', 'no qualifying recent consumed user PASSWORD_RESET proof was found');
      }
    }

    if (!rowBoolean(grants, 'admin_id_select')) {
      report.adminRecords = check('FAIL', 'read-only role lacks SELECT on public.admin_users.id; owner approval is required before changing grants');
    } else {
      const adminResult = await client.query(
        'SELECT COUNT(id) = 0 AS no_admin_records FROM public.admin_users',
      );
      report.adminRecords = rowBoolean(adminResult.rows[0], 'no_admin_records')
        ? check('PASS', 'no Admin records exist')
        : check('FAIL', 'one or more Admin records already exist');
    }
    return report;
  } catch {
    report.database = check('FAIL', 'read-only database verification failed; sensitive driver details were suppressed');
    if (report.tls.status !== 'PASS') report.tls = check('FAIL', 'TLS/database connection could not be verified');
    return report;
  } finally {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); } catch { /* Keep sanitized verification results. */ }
    }
    try { await client.end(); } catch { /* Discard the one-shot connection. */ }
  }
}

export function formatStagingPreflightReport(report: StagingSuperAdminPreflightReport): string[] {
  const lines = [
    `Service: ${report.service.status} — ${report.service.reason}`,
    ...STAGING_FINANCIAL_FLAG_NAMES.map((name) => `Financial flag ${name}: ${report.financialFlags[name].status} — ${report.financialFlags[name].reason}`),
    `Database identity: ${report.database.status} — ${report.database.reason}`,
    `TLS: ${report.tls.status} — ${report.tls.reason}`,
    `Owner-approved account: ${report.account.status} — ${report.account.reason}`,
    `PASSWORD_RESET proof: ${report.otpProof.status} — ${report.otpProof.reason}`,
    `Admin records: ${report.adminRecords.status} — ${report.adminRecords.reason}`,
  ];
  const allPass = [report.service, report.database, report.tls, report.account, report.otpProof, report.adminRecords]
    .every((entry) => entry.status === 'PASS')
    && Object.values(report.financialFlags).every((entry) => entry.status === 'PASS');
  return [`Overall: ${allPass ? 'PASS' : 'FAIL'}`, ...lines];
}

async function main() {
  const report = await verifyStagingSuperAdminPreconditions(process.env);
  for (const line of formatStagingPreflightReport(report)) console.log(line);
  if (formatStagingPreflightReport(report)[0] !== 'Overall: PASS') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Overall: FAIL — the read-only Staging preflight stopped without exposing sensitive details.');
    process.exitCode = 1;
  });
}

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { STAGING_FINANCIAL_FLAG_NAMES } from '../config/stagingFinancialFlags.js';
import { openapi } from '../openapi.js';
import { assertOpenApiResponse } from './support/openapiRuntimeValidator.js';

const fixture = vi.hoisted(() => {
  const state: { role: string | null } = { role: 'SUPER_ADMIN' };
  const session = {
    id: '00000000-0000-4000-8000-000000000901',
    userId: '00000000-0000-4000-8000-000000000902',
    revokedAt: null,
    accessExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
    user: { status: 'ACTIVE' },
  };
  const database = {
    session: { findUnique: async () => session },
    adminUser: { findUnique: async () => state.role ? { role: state.role } : null },
  };
  return { state, database };
});

vi.mock('../lib/db.js', () => ({
  prisma: fixture.database,
  databaseRequired: () => fixture.database,
  closeDatabase: async () => undefined,
}));

import { app } from '../app.js';

const path = '/api/v1/admin/staging/financial-flags';
const auth = { Authorization: 'Bearer synthetic-staging-flags-test-token' };

describe('Staging financial flag readiness endpoint', () => {
  const originalStagingIdentity = env.isExplicitRenderStaging;

  beforeEach(() => {
    fixture.state.role = 'SUPER_ADMIN';
    for (const flag of STAGING_FINANCIAL_FLAG_NAMES) vi.stubEnv(flag, 'false');
    env.isExplicitRenderStaging = true;
  });

  afterEach(() => {
    env.isExplicitRenderStaging = originalStagingIdentity;
    vi.unstubAllEnvs();
  });

  it('requires authentication and sends no-store headers on the 401 response', async () => {
    const response = await request(app).get(path).expect(401);

    expect(response.body.error.code).toBe('AUTH_REQUIRED');
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers.pragma).toBe('no-cache');
  });

  it('requires SUPER_ADMIN and sends no-store headers on the 403 response', async () => {
    fixture.state.role = 'FINANCE';
    const response = await request(app).get(path).set(auth).expect(403);

    expect(response.body.error.code).toBe('ADMIN_PERMISSION_DENIED');
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers.pragma).toBe('no-cache');
  });

  it('rejects requests outside the explicit Staging identity with no-store headers', async () => {
    env.isExplicitRenderStaging = false;
    const response = await request(app).get(path).set(auth).expect(404);

    expect(response.body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers.pragma).toBe('no-cache');
  });

  it('returns status labels only for raw runtime values and never leaks a raw value', async () => {
    const rawSentinel = 'synthetic-private-env-sentinel';
    vi.stubEnv(STAGING_FINANCIAL_FLAG_NAMES[1], 'true');
    vi.stubEnv(STAGING_FINANCIAL_FLAG_NAMES[2], '');
    vi.stubEnv(STAGING_FINANCIAL_FLAG_NAMES[3], 'False');
    vi.stubEnv(STAGING_FINANCIAL_FLAG_NAMES[4], undefined);
    vi.stubEnv(STAGING_FINANCIAL_FLAG_NAMES[5], rawSentinel);

    const response = await request(app).get(path).set(auth).expect(200);

    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers.pragma).toBe('no-cache');
    expect(Object.keys(response.body.flags)).toEqual(STAGING_FINANCIAL_FLAG_NAMES);
    expect(Object.values(response.body.flags)).toEqual([
      'EXACT_FALSE', 'NOT_FALSE', 'NOT_FALSE', 'NOT_FALSE', 'NOT_VERIFIED', 'NOT_FALSE',
      ...Array(STAGING_FINANCIAL_FLAG_NAMES.length - 6).fill('EXACT_FALSE'),
    ]);
    expect(JSON.stringify(response.body)).not.toContain(rawSentinel);
    expect(JSON.stringify(response.body)).not.toContain('true');
    assertOpenApiResponse(openapi, 'GET', '/admin/staging/financial-flags', response);
  });
});

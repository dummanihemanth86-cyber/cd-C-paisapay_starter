import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  admin: null as { role: string } | null,
  adminLookups: 0,
}));

vi.mock('../lib/db.js', () => ({
  databaseRequired: () => ({
    adminUser: {
      findUnique: async () => {
        fixture.adminLookups += 1;
        return fixture.admin;
      },
    },
  }),
}));

import { requireAdmin } from '../middleware/auth.js';

function responseMock() {
  const response = {
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);
  response.json.mockReturnValue(response);
  return response;
}

describe('requireAdmin middleware', () => {
  afterEach(() => {
    fixture.admin = null;
    fixture.adminLookups = 0;
  });

  it('returns 401 and skips the database lookup when req.auth is missing', async () => {
    const req = {} as Request;
    const res = responseMock();
    const next = vi.fn() as unknown as NextFunction;

    await requireAdmin(req, res as unknown as Response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: { code: 'AUTH_REQUIRED', message: 'Sign in to continue.' } });
    expect(fixture.adminLookups).toBe(0);
    expect(next).not.toHaveBeenCalled();
  });

  it('preserves existing Admin role loading for an authenticated request', async () => {
    fixture.admin = { role: 'SUPER_ADMIN' };
    const req = { auth: { userId: 'authenticated-user' } } as unknown as Request;
    const res = responseMock();
    const next = vi.fn() as unknown as NextFunction;

    await requireAdmin(req, res as unknown as Response, next);

    expect(req.auth?.role).toBe('SUPER_ADMIN');
    expect(fixture.adminLookups).toBe(1);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('preserves the existing 403 response when the authenticated user has no Admin record', async () => {
    const req = { auth: { userId: 'authenticated-user' } } as unknown as Request;
    const res = responseMock();
    const next = vi.fn() as unknown as NextFunction;

    await requireAdmin(req, res as unknown as Response, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: { code: 'ADMIN_REQUIRED', message: 'Administrator access is required.' } });
    expect(fixture.adminLookups).toBe(1);
    expect(next).not.toHaveBeenCalled();
  });
});

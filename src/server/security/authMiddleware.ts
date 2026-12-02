import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/database';
import { hashSha256, redactSensitiveText, verifySessionToken } from './crypto';
import type { ApiScope, PlatformRole, TenantRole } from '../../shared/types';

export interface AuthContext {
  authType: 'session' | 'api_key';
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  platformRole: PlatformRole | null;
  tenantId: string;
  workspaceId: string;
  tenantRole: TenantRole;
  scopes: ApiScope[];
  apiKeyId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      requestId?: string;
    }
  }
}

const ROLE_SCOPES: Record<TenantRole, ApiScope[]> = {
  tenant_owner: [
    'agent:read',
    'conversation:create',
    'conversation:read',
    'message:create',
    'execution:approve',
    'knowledge:read',
    'knowledge:write',
    'usage:read',
    'admin:manage',
  ],
  tenant_admin: [
    'agent:read',
    'conversation:create',
    'conversation:read',
    'message:create',
    'execution:approve',
    'knowledge:read',
    'knowledge:write',
    'usage:read',
    'admin:manage',
  ],
  agent_builder: [
    'agent:read',
    'conversation:create',
    'conversation:read',
    'message:create',
    'knowledge:read',
  ],
  knowledge_manager: [
    'agent:read',
    'conversation:read',
    'knowledge:read',
    'knowledge:write',
  ],
  integration_manager: ['agent:read', 'admin:manage'],
  supervisor: [
    'agent:read',
    'conversation:create',
    'conversation:read',
    'message:create',
    'execution:approve',
    'knowledge:read',
    'usage:read',
  ],
  human_support_agent: [
    'agent:read',
    'conversation:create',
    'conversation:read',
    'message:create',
    'knowledge:read',
  ],
  analyst: ['agent:read', 'conversation:read', 'knowledge:read', 'usage:read'],
  end_user: ['agent:read', 'conversation:create', 'conversation:read', 'message:create', 'knowledge:read'],
  api_service_account: ['agent:read', 'conversation:create', 'conversation:read', 'message:create'],
};

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  retryable = false,
  details?: unknown
): void {
  res.status(status).json({
    error: {
      code,
      message,
      requestId: res.req?.requestId ?? crypto.randomUUID(),
      retryable,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id = incoming && incoming.length <= 64 ? incoming : crypto.randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.header('authorization') || '';
  const apiKeyHeader = req.header('x-api-key') || '';

  let rawToken = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    rawToken = authHeader.slice(7).trim();
  } else if (apiKeyHeader) {
    rawToken = apiKeyHeader.trim();
  }

  if (!rawToken) {
    sendApiError(res, 401, 'UNAUTHORIZED', 'Authentication credentials are required.');
    return;
  }

  const db = getDb();

  if (rawToken.startsWith('jrv_')) {
    const keyHash = hashSha256(rawToken);
    const keyRow = db
      .prepare(`SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL LIMIT 1`)
      .get(keyHash) as Record<string, unknown> | undefined;

    if (!keyRow) {
      sendApiError(res, 401, 'INVALID_API_KEY', 'API key is invalid or has been revoked.');
      return;
    }
    if (keyRow.expires_at && String(keyRow.expires_at) < new Date().toISOString()) {
      sendApiError(res, 401, 'EXPIRED_API_KEY', 'API key has expired.');
      return;
    }

    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      String(keyRow.id)
    );

    const scopes = JSON.parse(String(keyRow.scopes_json || '[]')) as ApiScope[];
    req.auth = {
      authType: 'api_key',
      userId: keyRow.created_by ? String(keyRow.created_by) : null,
      userEmail: null,
      userName: String(keyRow.name),
      platformRole: null,
      tenantId: String(keyRow.tenant_id),
      workspaceId: String(keyRow.workspace_id),
      tenantRole: 'api_service_account',
      scopes,
      apiKeyId: String(keyRow.id),
    };
    next();
    return;
  }

  const payload = verifySessionToken(rawToken);
  if (!payload) {
    sendApiError(res, 401, 'INVALID_TOKEN', 'Session token is invalid or expired.');
    return;
  }

  const user = db
    .prepare(`SELECT * FROM users WHERE id = ? AND status = 'active' LIMIT 1`)
    .get(payload.sub) as Record<string, unknown> | undefined;
  if (!user) {
    sendApiError(res, 401, 'USER_NOT_FOUND', 'Authenticated user account is inactive or missing.');
    return;
  }

  const membership = db
    .prepare(
      `SELECT * FROM memberships WHERE user_id = ? AND tenant_id = ? AND workspace_id = ? LIMIT 1`
    )
    .get(payload.sub, payload.tenantId, payload.workspaceId) as Record<string, unknown> | undefined;

  const platformRole = (user.platform_role ? String(user.platform_role) : null) as PlatformRole | null;

  if (!membership && platformRole !== 'platform_owner' && platformRole !== 'platform_admin') {
    sendApiError(res, 403, 'TENANT_ACCESS_DENIED', 'User is not authorized for this workspace.');
    return;
  }

  const tenantRole = (membership ? String(membership.role) : 'tenant_admin') as TenantRole;
  const scopes = ROLE_SCOPES[tenantRole] ?? [];

  req.auth = {
    authType: 'session',
    userId: String(user.id),
    userEmail: String(user.email),
    userName: String(user.name),
    platformRole,
    tenantId: payload.tenantId,
    workspaceId: payload.workspaceId,
    tenantRole,
    scopes,
    apiKeyId: null,
  };
  next();
}

export function requireScope(scope: ApiScope) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      sendApiError(res, 401, 'UNAUTHORIZED', 'Authentication required.');
      return;
    }
    if (req.auth.scopes.includes('admin:manage') || req.auth.scopes.includes(scope)) {
      next();
      return;
    }
    sendApiError(res, 403, 'FORBIDDEN', `Missing required permission scope: ${scope}`);
  };
}

export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    sendApiError(res, 401, 'UNAUTHORIZED', 'Authentication required.');
    return;
  }
  if (req.auth.platformRole === 'platform_owner' || req.auth.platformRole === 'platform_admin') {
    next();
    return;
  }
  sendApiError(res, 403, 'PLATFORM_ADMIN_REQUIRED', 'Platform administrator role is required.');
}

export function recordAuditLog(params: {
  tenantId: string;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): void {
  try {
    const db = getDb();
    const safeJson = redactSensitiveText(JSON.stringify(params.details ?? {}));
    db.prepare(
      `INSERT INTO audit_logs (id, tenant_id, user_id, action, resource_type, resource_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.tenantId,
      params.userId ?? null,
      params.action,
      params.resourceType,
      params.resourceId ?? null,
      safeJson,
      params.ipAddress ?? null,
      new Date().toISOString()
    );
  } catch {
    // Non-blocking audit log fallback
  }
}

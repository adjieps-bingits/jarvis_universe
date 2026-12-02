import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withImmediateTransaction } from '../db/database';
import { DEMO_TENANT_ID, DEMO_USER_ID, DEMO_WORKSPACE_ID } from '../db/seed';
import { hashPassword, signSessionToken, verifyPassword } from '../security/crypto';
import {
  recordAuditLog,
  requireAuth,
  requirePlatformAdmin,
  requireScope,
  sendApiError,
} from '../security/authMiddleware';
import type { AuthSessionUser, PlatformRole, TenantRole } from '../../shared/types';

export const authRoutes = Router();

function buildUserContext(userId: string, tenantId: string, workspaceId: string): AuthSessionUser | null {
  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`).get(userId) as
    | Record<string, unknown>
    | undefined;
  const tenant = db.prepare(`SELECT * FROM tenants WHERE id = ? LIMIT 1`).get(tenantId) as
    | Record<string, unknown>
    | undefined;
  const workspace = db.prepare(`SELECT * FROM workspaces WHERE id = ? LIMIT 1`).get(workspaceId) as
    | Record<string, unknown>
    | undefined;
  if (!user || !tenant || !workspace) return null;

  const mem = db
    .prepare(`SELECT role FROM memberships WHERE user_id = ? AND tenant_id = ? AND workspace_id = ? LIMIT 1`)
    .get(userId, tenantId, workspaceId) as { role: string } | undefined;

  return {
    id: String(user.id),
    email: String(user.email),
    name: String(user.name),
    platformRole: (user.platform_role ? String(user.platform_role) : null) as PlatformRole | null,
    tenantId: String(tenant.id),
    tenantName: String(tenant.name),
    workspaceId: String(workspace.id),
    workspaceName: String(workspace.name),
    tenantRole: (mem?.role || 'tenant_admin') as TenantRole,
    isDemo: Number(tenant.is_demo) === 1,
  };
}

const registerSchema = z.object({
  companyName: z.string().min(2).max(100),
  industry: z.string().min(2).max(60).optional(),
  workspaceName: z.string().min(2).max(80).optional(),
  name: z.string().min(2).max(80),
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

authRoutes.post('/auth/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Invalid registration fields.', false, parsed.error.flatten());
    return;
  }
  const { companyName, industry, workspaceName, name, email, password } = parsed.data;
  const db = getDb();
  const normalizedEmail = email.trim().toLowerCase();

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(normalizedEmail);
  if (existing) {
    sendApiError(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    return;
  }

  const now = new Date().toISOString();
  const tenantId = `ten-${crypto.randomUUID().slice(0, 12)}`;
  const workspaceId = `ws-${crypto.randomUUID().slice(0, 12)}`;
  const userId = `usr-${crypto.randomUUID().slice(0, 12)}`;
  const slug = `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 4)}`;

  withImmediateTransaction((tx) => {
    tx.prepare(
      `INSERT INTO tenants (id, name, slug, industry, status, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', 0, ?, ?)`
    ).run(tenantId, companyName.trim(), slug, industry?.trim() || 'Enterprise', now, now);

    tx.prepare(
      `INSERT INTO workspaces (id, tenant_id, name, environment, description, created_at, updated_at)
       VALUES (?, ?, ?, 'production', 'Primary workspace', ?, ?)`
    ).run(workspaceId, tenantId, workspaceName?.trim() || 'Production Workspace', now, now);

    tx.prepare(
      `INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    ).run(userId, normalizedEmail, name.trim(), hashPassword(password), now, now);

    tx.prepare(
      `INSERT INTO memberships (id, user_id, tenant_id, workspace_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'tenant_owner', ?, ?)`
    ).run(crypto.randomUUID(), userId, tenantId, workspaceId, now, now);

    const periodEnd = new Date(Date.now() + 30 * 86400_000).toISOString();
    tx.prepare(
      `INSERT INTO subscriptions (id, tenant_id, plan_id, status, billing_mode, ai_credential_mode, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, 'plan-starter', 'active', 'subscription', 'byo_azure', ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), tenantId, now, periodEnd, now, now);

    tx.prepare(
      `INSERT INTO budgets (id, tenant_id, scope_type, scope_id, monthly_limit_usd, daily_limit_usd, max_concurrent_requests, max_execution_cost_usd, hard_limit_enabled, created_at, updated_at)
       VALUES (?, ?, 'tenant', ?, 50.0, 10.0, 10, 2.0, 1, ?, ?)`
    ).run(crypto.randomUUID(), tenantId, tenantId, now, now);
  });

  const token = signSessionToken({ sub: userId, email: normalizedEmail, tenantId, workspaceId });
  const userCtx = buildUserContext(userId, tenantId, workspaceId);
  recordAuditLog({
    tenantId,
    userId,
    action: 'tenant.registered',
    resourceType: 'tenant',
    resourceId: tenantId,
    details: { companyName },
    ipAddress: req.ip,
  });

  res.status(201).json({ token, user: userCtx });
});

authRoutes.post('/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Email and password are required.');
    return;
  }

  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE email = ? AND status = 'active' LIMIT 1`).get(email) as
    | Record<string, unknown>
    | undefined;
  if (!user || !verifyPassword(password, String(user.password_hash))) {
    sendApiError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    return;
  }

  const mem = db
    .prepare(`SELECT tenant_id, workspace_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`)
    .get(String(user.id)) as { tenant_id: string; workspace_id: string } | undefined;

  if (!mem) {
    sendApiError(res, 403, 'NO_WORKSPACE', 'No active workspace membership found for this account.');
    return;
  }

  const token = signSessionToken({
    sub: String(user.id),
    email: String(user.email),
    tenantId: mem.tenant_id,
    workspaceId: mem.workspace_id,
  });
  const userCtx = buildUserContext(String(user.id), mem.tenant_id, mem.workspace_id);
  recordAuditLog({
    tenantId: mem.tenant_id,
    userId: String(user.id),
    action: 'user.login',
    resourceType: 'session',
    ipAddress: req.ip,
  });
  res.json({ token, user: userCtx });
});

authRoutes.post('/auth/demo', (req, res) => {
  const token = signSessionToken({
    sub: DEMO_USER_ID,
    email: 'demo@jarvis-platform.local',
    tenantId: DEMO_TENANT_ID,
    workspaceId: DEMO_WORKSPACE_ID,
  });
  const userCtx = buildUserContext(DEMO_USER_ID, DEMO_TENANT_ID, DEMO_WORKSPACE_ID);
  recordAuditLog({
    tenantId: DEMO_TENANT_ID,
    userId: DEMO_USER_ID,
    action: 'user.demo_login',
    resourceType: 'session',
    ipAddress: req.ip,
  });
  res.json({ token, user: userCtx });
});

authRoutes.get('/auth/me', requireAuth, (req, res) => {
  const auth = req.auth!;
  const db = getDb();
  const userCtx = auth.userId ? buildUserContext(auth.userId, auth.tenantId, auth.workspaceId) : null;

  let workspaces: Array<Record<string, unknown>> = [];
  if (auth.platformRole === 'platform_owner' || auth.platformRole === 'platform_admin') {
    workspaces = db
      .prepare(
        `SELECT w.id AS workspaceId, w.name AS workspaceName, w.environment, t.id AS tenantId, t.name AS tenantName, t.is_demo AS isDemo
         FROM workspaces w JOIN tenants t ON t.id = w.tenant_id
         ORDER BY t.is_demo DESC, t.name ASC`
      )
      .all();
  } else if (auth.userId) {
    workspaces = db
      .prepare(
        `SELECT w.id AS workspaceId, w.name AS workspaceName, w.environment, t.id AS tenantId, t.name AS tenantName, t.is_demo AS isDemo, m.role
         FROM memberships m
         JOIN workspaces w ON w.id = m.workspace_id
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.user_id = ?
         ORDER BY t.name ASC`
      )
      .all(auth.userId);
  }

  res.json({ user: userCtx, workspaces });
});

authRoutes.post('/auth/switch-workspace', requireAuth, (req, res) => {
  const auth = req.auth!;
  if (!auth.userId) {
    sendApiError(res, 403, 'SESSION_REQUIRED', 'Interactive user session required to switch workspace.');
    return;
  }
  const targetWorkspaceId = String(req.body?.workspaceId || '');
  const db = getDb();
  const ws = db.prepare(`SELECT * FROM workspaces WHERE id = ? LIMIT 1`).get(targetWorkspaceId) as
    | Record<string, unknown>
    | undefined;
  if (!ws) {
    sendApiError(res, 404, 'WORKSPACE_NOT_FOUND', 'Target workspace does not exist.');
    return;
  }

  const targetTenantId = String(ws.tenant_id);
  const mem = db
    .prepare(`SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ? LIMIT 1`)
    .get(auth.userId, targetWorkspaceId);

  if (!mem && auth.platformRole !== 'platform_owner' && auth.platformRole !== 'platform_admin') {
    sendApiError(res, 403, 'FORBIDDEN', 'You do not have membership in the target workspace.');
    return;
  }

  const token = signSessionToken({
    sub: auth.userId,
    email: auth.userEmail || '',
    tenantId: targetTenantId,
    workspaceId: targetWorkspaceId,
  });
  const userCtx = buildUserContext(auth.userId, targetTenantId, targetWorkspaceId);
  recordAuditLog({
    tenantId: targetTenantId,
    userId: auth.userId,
    action: 'workspace.switched',
    resourceType: 'workspace',
    resourceId: targetWorkspaceId,
  });
  res.json({ token, user: userCtx });
});

// Workspaces within current tenant
authRoutes.get('/workspaces', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM workspaces WHERE tenant_id = ? ORDER BY created_at ASC`)
    .all(req.auth!.tenantId);
  res.json({ workspaces: rows });
});

authRoutes.post('/workspaces', requireAuth, requireScope('admin:manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const environment = String(req.body?.environment || 'development');
  const description = String(req.body?.description || '');
  if (!name) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Workspace name is required.');
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  const id = `ws-${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO workspaces (id, tenant_id, name, environment, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.auth!.tenantId, name, environment, description, now, now);

  if (req.auth!.userId) {
    db.prepare(
      `INSERT INTO memberships (id, user_id, tenant_id, workspace_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'tenant_owner', ?, ?)`
    ).run(crypto.randomUUID(), req.auth!.userId, req.auth!.tenantId, id, now, now);
  }

  res.status(201).json({ id, name, environment, description });
});

// Tenant Users & RBAC
authRoutes.get('/users', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.platform_role, u.support_available, u.status, m.role AS tenant_role, m.workspace_id, m.created_at
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(req.auth!.tenantId);
  res.json({ users: rows });
});

authRoutes.post('/users', requireAuth, requireScope('admin:manage'), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const role = String(req.body?.role || 'end_user');
  const password = String(req.body?.password || '');
  if (!email || !name || password.length < 8) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Name, valid email, and password (8+ chars) are required.');
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  let user = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: string } | undefined;
  if (!user) {
    const newId = `usr-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, support_available, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 'active', ?, ?)`
    ).run(newId, email, name, hashPassword(password), now, now);
    user = { id: newId };
  }

  db.prepare(
    `INSERT INTO memberships (id, user_id, tenant_id, workspace_id, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, workspace_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`
  ).run(crypto.randomUUID(), user.id, req.auth!.tenantId, req.auth!.workspaceId, role, now, now);

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'user.role_assigned',
    resourceType: 'user',
    resourceId: user.id,
    details: { email, role },
  });
  res.status(201).json({ id: user.id, email, name, role });
});

authRoutes.post('/users/support-availability', requireAuth, (req, res) => {
  if (!req.auth!.userId) {
    sendApiError(res, 400, 'USER_REQUIRED', 'User session required.');
    return;
  }
  const available = Boolean(req.body?.available);
  getDb()
    .prepare(`UPDATE users SET support_available = ?, updated_at = ? WHERE id = ?`)
    .run(available ? 1 : 0, new Date().toISOString(), req.auth!.userId);
  res.json({ supportAvailable: available });
});

// User Personal Memory Controls
authRoutes.get('/memories', requireAuth, (req, res) => {
  if (!req.auth!.userId) {
    res.json({ memories: [] });
    return;
  }
  const rows = getDb()
    .prepare(`SELECT * FROM user_memories WHERE tenant_id = ? AND user_id = ? ORDER BY updated_at DESC`)
    .all(req.auth!.tenantId, req.auth!.userId);
  res.json({ memories: rows });
});

authRoutes.post('/memories', requireAuth, (req, res) => {
  if (!req.auth!.userId) {
    sendApiError(res, 400, 'USER_REQUIRED', 'User session required.');
    return;
  }
  const key = String(req.body?.memoryKey || '').trim();
  const value = String(req.body?.memoryValue || '').trim();
  const enabled = req.body?.enabled !== false ? 1 : 0;
  if (!key || !value) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'memoryKey and memoryValue are required.');
    return;
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  getDb()
    .prepare(
      `INSERT INTO user_memories (id, tenant_id, user_id, memory_key, memory_value, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, user_id, memory_key) DO UPDATE SET
         memory_value = excluded.memory_value,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    )
    .run(id, req.auth!.tenantId, req.auth!.userId, key, value, enabled, now, now);
  res.json({ ok: true });
});

authRoutes.delete('/memories/:id', requireAuth, (req, res) => {
  getDb()
    .prepare(`DELETE FROM user_memories WHERE id = ? AND tenant_id = ? AND user_id = ?`)
    .run(req.params.id, req.auth!.tenantId, req.auth!.userId ?? '');
  res.json({ ok: true });
});

// Platform Owner: Tenants & Subscription Plans
authRoutes.get('/tenants', requireAuth, requirePlatformAdmin, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, s.plan_id, p.name AS plan_name, s.status AS subscription_status,
         (SELECT COUNT(*) FROM agents a WHERE a.tenant_id = t.id) AS agent_count,
         (SELECT COUNT(*) FROM conversations c WHERE c.tenant_id = t.id) AS conversation_count,
         (SELECT COALESCE(SUM(COALESCE(u.estimated_cost_usd, 0)), 0) FROM usage_ledger u WHERE u.tenant_id = t.id) AS total_spend_usd
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       LEFT JOIN subscription_plans p ON p.id = s.plan_id
       ORDER BY t.is_demo DESC, t.created_at DESC`
    )
    .all();
  res.json({ tenants: rows });
});

authRoutes.post('/tenants', requireAuth, requirePlatformAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const industry = String(req.body?.industry || 'Enterprise').trim();
  const planId = String(req.body?.planId || 'plan-starter');
  if (!name) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Tenant name is required.');
    return;
  }
  const now = new Date().toISOString();
  const tenantId = `ten-${crypto.randomUUID().slice(0, 12)}`;
  const workspaceId = `ws-${crypto.randomUUID().slice(0, 12)}`;
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 4)}`;

  withImmediateTransaction((tx) => {
    tx.prepare(
      `INSERT INTO tenants (id, name, slug, industry, status, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', 0, ?, ?)`
    ).run(tenantId, name, slug, industry, now, now);

    tx.prepare(
      `INSERT INTO workspaces (id, tenant_id, name, environment, description, created_at, updated_at)
       VALUES (?, ?, 'Default Workspace', 'production', '', ?, ?)`
    ).run(workspaceId, tenantId, now, now);

    if (req.auth!.userId) {
      tx.prepare(
        `INSERT INTO memberships (id, user_id, tenant_id, workspace_id, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'tenant_owner', ?, ?)`
      ).run(crypto.randomUUID(), req.auth!.userId, tenantId, workspaceId, now, now);
    }

    const periodEnd = new Date(Date.now() + 30 * 86400_000).toISOString();
    tx.prepare(
      `INSERT INTO subscriptions (id, tenant_id, plan_id, status, billing_mode, ai_credential_mode, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, 'active', 'subscription', 'byo_azure', ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), tenantId, planId, now, periodEnd, now, now);
  });

  res.status(201).json({ id: tenantId, name, industry, workspaceId });
});

authRoutes.get('/plans', requireAuth, (req, res) => {
  const db = getDb();
  const plans = db.prepare(`SELECT * FROM subscription_plans ORDER BY monthly_price_usd ASC`).all();
  const currentSub = db
    .prepare(
      `SELECT s.*, p.name AS plan_name FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.tenant_id = ? LIMIT 1`
    )
    .get(req.auth!.tenantId);
  res.json({ plans, currentSubscription: currentSub ?? null });
});

authRoutes.put('/plans/:id', requireAuth, requirePlatformAdmin, (req, res) => {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM subscription_plans WHERE id = ?`).get(req.params.id);
  if (!existing) {
    sendApiError(res, 404, 'PLAN_NOT_FOUND', 'Subscription plan not found.');
    return;
  }
  const b = req.body || {};
  db.prepare(
    `UPDATE subscription_plans SET
       name = COALESCE(?, name),
       monthly_price_usd = COALESCE(?, monthly_price_usd),
       max_users = COALESCE(?, max_users),
       max_agents = COALESCE(?, max_agents),
       monthly_messages = COALESCE(?, monthly_messages),
       monthly_tokens = COALESCE(?, monthly_tokens),
       updated_at = ?
     WHERE id = ?`
  ).run(
    b.name ?? null,
    b.monthlyPriceUsd ?? null,
    b.maxUsers ?? null,
    b.maxAgents ?? null,
    b.monthlyMessages ?? null,
    b.monthlyTokens ?? null,
    new Date().toISOString(),
    req.params.id
  );
  res.json({ ok: true });
});

authRoutes.get('/audit-logs', requireAuth, requireScope('admin:manage'), (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 150`
    )
    .all(req.auth!.tenantId);
  res.json({ logs: rows });
});

import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/database';
import { runAgentTurn } from '../runtime/agentRuntime';
import { signSessionToken, verifySessionToken } from '../security/crypto';
import { sendApiError } from '../security/authMiddleware';

export const widgetRoutes = Router();

function checkAllowedOrigin(allowedOriginsJson: string, originHeader: string): boolean {
  const allowed = JSON.parse(allowedOriginsJson || '["*"]') as string[];
  if (allowed.includes('*')) return true;
  if (!originHeader) return false;
  return allowed.some((o) => originHeader.startsWith(o));
}

// Public Widget Session Exchange (never exposes server API keys)
widgetRoutes.post('/api/widget/session', (req, res) => {
  const widgetKey = String(req.body?.widgetKey || '');
  const agentId = String(req.body?.agentId || '');
  const origin = req.header('origin') || req.header('referer') || 'direct';

  const db = getDb();
  const widget = db
    .prepare(
      `SELECT w.*, a.name AS agent_name
       FROM widget_configurations w
       JOIN agents a ON a.id = w.agent_id
       WHERE w.public_widget_key = ? AND w.agent_id = ? AND w.enabled = 1 LIMIT 1`
    )
    .get(widgetKey, agentId) as Record<string, unknown> | undefined;

  if (!widget) {
    sendApiError(res, 404, 'WIDGET_NOT_FOUND', 'Widget configuration is invalid or disabled.');
    return;
  }

  if (!checkAllowedOrigin(String(widget.allowed_origins_json), origin)) {
    sendApiError(res, 403, 'ORIGIN_NOT_ALLOWED', 'Embedding origin is not in widget allowlist.');
    return;
  }

  const sessionId = `wsess-${crypto.randomUUID().slice(0, 12)}`;
  const convId = `conv-w-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 3600_000 * 4).toISOString();

  db.prepare(
    `INSERT INTO widget_sessions (id, widget_id, tenant_id, origin, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(sessionId, String(widget.id), String(widget.tenant_id), origin.slice(0, 200), expiresAt, now);

  db.prepare(
    `INSERT INTO conversations (id, tenant_id, workspace_id, agent_id, channel, external_user_id, title, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'widget', ?, ?, 'active', ?, ?)`
  ).run(
    convId,
    String(widget.tenant_id),
    String(widget.workspace_id),
    String(widget.agent_id),
    sessionId,
    `Widget Chat (${sessionId.slice(-6)})`,
    now,
    now
  );

  const sessionToken = signSessionToken(
    {
      sub: sessionId,
      email: 'widget@public.local',
      tenantId: String(widget.tenant_id),
      workspaceId: String(widget.workspace_id),
    },
    3600 * 4
  );

  res.json({
    sessionToken,
    conversationId: convId,
    config: {
      agentName: String(widget.agent_name),
      welcomeMessage: String(widget.welcome_message),
      suggestedQuestions: JSON.parse(String(widget.suggested_questions_json || '[]')),
      theme: JSON.parse(String(widget.theme_json || '{}')),
      position: String(widget.position || 'bottom-right'),
      mode: String(widget.mode || 'floating'),
    },
  });
});

// Public Widget Chat Endpoint (uses short-lived widget sessionToken only)
widgetRoutes.post('/api/widget/messages', async (req, res) => {
  const authHeader = req.header('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const payload = verifySessionToken(token);
  if (!payload || !payload.sub.startsWith('wsess-')) {
    sendApiError(res, 401, 'INVALID_WIDGET_SESSION', 'Widget session token is invalid or expired.');
    return;
  }

  const conversationId = String(req.body?.conversationId || '');
  const message = String(req.body?.message || '').trim();
  if (!conversationId || !message) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'conversationId and message are required.');
    return;
  }

  const db = getDb();
  const conv = db
    .prepare(`SELECT * FROM conversations WHERE id = ? AND tenant_id = ? AND external_user_id = ? LIMIT 1`)
    .get(conversationId, payload.tenantId, payload.sub);

  if (!conv) {
    sendApiError(res, 403, 'SESSION_MISMATCH', 'Conversation does not belong to this widget session.');
    return;
  }

  const result = await runAgentTurn({
    tenantId: payload.tenantId,
    workspaceId: payload.workspaceId,
    conversationId,
    userId: null,
    userRole: 'end_user',
    userMessage: message,
  });

  res.json({
    content: result.content,
    citations: result.citations,
    status: result.status,
    approval: result.approval,
  });
});

// Self-contained Embeddable JavaScript Widget (/widget.js)
widgetRoutes.get('/widget.js', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(`(function () {
  var script = document.currentScript || document.querySelector('script[data-widget-key]');
  if (!script) return;
  var agentId = script.getAttribute('data-agent-id');
  var widgetKey = script.getAttribute('data-widget-key');
  var hostBase = script.getAttribute('data-base-url') || '${baseUrl}';
  if (!agentId || !widgetKey) return;

  var state = { sessionToken: null, conversationId: null, open: false, config: null };

  function initSession() {
    return fetch(hostBase + '/api/widget/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: agentId, widgetKey: widgetKey })
    })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data.error) throw new Error(data.error.message);
      state.sessionToken = data.sessionToken;
      state.conversationId = data.conversationId;
      state.config = data.config;
      renderWidget();
    });
  }

  function renderWidget() {
    var primary = (state.config && state.config.theme && state.config.theme.primaryColor) || '#2563eb';
    var root = document.createElement('div');
    root.id = 'jarvis-widget-root';
    root.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:999999;font-family:system-ui,-apple-system,sans-serif;';

    var btn = document.createElement('button');
    btn.textContent = (state.config && state.config.agentName) || 'JARVIS Chat';
    btn.style.cssText = 'background:' + primary + ';color:#fff;border:none;border-radius:9999px;padding:12px 20px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(15,23,42,0.25);';

    var panel = document.createElement('div');
    panel.style.cssText = 'display:none;width:360px;max-width:92vw;height:520px;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 16px 40px rgba(15,23,42,0.22);flex-direction:column;overflow:hidden;margin-bottom:12px;';

    var header = document.createElement('div');
    header.style.cssText = 'background:#0f172a;color:#fff;padding:14px 16px;display:flex;justify-content:space-between;align-items:center;font-weight:600;font-size:14px;';
    header.innerHTML = '<span>' + ((state.config && state.config.agentName) || 'JARVIS Assistant') + '</span><button id="jrv-close" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:18px;">&times;</button>';

    var msgs = document.createElement('div');
    msgs.style.cssText = 'flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;font-size:13px;background:#f8fafc;';

    var welcome = document.createElement('div');
    welcome.style.cssText = 'background:#fff;border:1px solid #e2e8f0;padding:10px 12px;border-radius:10px;align-self:flex-start;max-width:85%;';
    welcome.textContent = (state.config && state.config.welcomeMessage) || 'Hello! How can I assist you?';
    msgs.appendChild(welcome);

    var form = document.createElement('form');
    form.style.cssText = 'display:flex;border-top:1px solid #e2e8f0;padding:10px;gap:8px;background:#fff;';
    var input = document.createElement('input');
    input.placeholder = 'Ask a question...';
    input.style.cssText = 'flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;font-size:13px;outline:none;';
    var sendBtn = document.createElement('button');
    sendBtn.type = 'submit';
    sendBtn.textContent = 'Send';
    sendBtn.style.cssText = 'background:' + primary + ';color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer;font-size:13px;';
    form.appendChild(input);
    form.appendChild(sendBtn);

    panel.appendChild(header);
    panel.appendChild(msgs);
    panel.appendChild(form);
    root.appendChild(panel);
    root.appendChild(btn);
    document.body.appendChild(root);

    btn.onclick = function () {
      state.open = !state.open;
      panel.style.display = state.open ? 'flex' : 'none';
    };
    header.querySelector('#jrv-close').onclick = function () {
      state.open = false;
      panel.style.display = 'none';
    };

    form.onsubmit = function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      var uBubble = document.createElement('div');
      uBubble.style.cssText = 'background:' + primary + ';color:#fff;padding:8px 12px;border-radius:10px;align-self:flex-end;max-width:85%;';
      uBubble.textContent = text;
      msgs.appendChild(uBubble);

      var aBubble = document.createElement('div');
      aBubble.style.cssText = 'background:#fff;border:1px solid #e2e8f0;padding:10px 12px;border-radius:10px;align-self:flex-start;max-width:85%;white-space:pre-wrap;';
      aBubble.textContent = 'Thinking...';
      msgs.appendChild(aBubble);
      msgs.scrollTop = msgs.scrollHeight;

      fetch(hostBase + '/api/widget/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + state.sessionToken },
        body: JSON.stringify({ conversationId: state.conversationId, message: text })
      })
      .then(function (r) { return r.json(); })
      .then(function (resData) {
        aBubble.textContent = resData.content || (resData.error && resData.error.message) || 'No response';
        msgs.scrollTop = msgs.scrollHeight;
      })
      .catch(function (err) {
        aBubble.textContent = 'Connection error: ' + err.message;
      });
    };
  }

  initSession().catch(function (e) { console.warn('[JARVIS Widget]', e.message); });
})();`);
});

import crypto from 'node:crypto';
import { getDb } from '../db/database';
import { decryptSecret, signWebhookPayload } from '../security/crypto';
import { validateExternalUrl } from '../security/ssrf';

export async function dispatchWebhookEvent(
  tenantId: string,
  eventType: string,
  payload: Record<string, unknown>
): Promise<void> {
  const db = getDb();
  const hooks = db
    .prepare(`SELECT * FROM webhook_configurations WHERE tenant_id = ? AND enabled = 1`)
    .all(tenantId) as Array<Record<string, unknown>>;

  if (hooks.length === 0) return;

  const eventId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const bodyObj = {
    eventId,
    eventType,
    timestamp,
    tenantId,
    data: payload,
  };
  const bodyJson = JSON.stringify(bodyObj);

  for (const hook of hooks) {
    const events = JSON.parse(String(hook.events_json || '[]')) as string[];
    if (events.length > 0 && !events.includes('*') && !events.includes(eventType)) {
      continue;
    }

    const url = String(hook.url);
    const check = await validateExternalUrl(url);
    if (!check.valid) {
      db.prepare(
        `INSERT INTO webhook_deliveries (id, webhook_id, tenant_id, event_id, event_type, status, attempts, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, 'failed', 1, ?, ?)`
      ).run(crypto.randomUUID(), String(hook.id), tenantId, eventId, eventType, check.error || 'SSRF blocked', timestamp);
      continue;
    }

    let secret = '';
    if (hook.encrypted_secret_id) {
      const cred = db
        .prepare(`SELECT * FROM encrypted_credentials WHERE id = ? AND tenant_id = ? LIMIT 1`)
        .get(String(hook.encrypted_secret_id), tenantId) as Record<string, unknown> | undefined;
      if (cred) {
        secret = decryptSecret({
          ciphertext: String(cred.ciphertext),
          iv: String(cred.iv),
          authTag: String(cred.auth_tag),
          keyVersion: Number(cred.key_version || 1),
        });
      }
    }

    const signature = secret ? signWebhookPayload(secret, timestamp, bodyJson) : '';

    // Fire asynchronously with 1 retry on 5xx
    void (async () => {
      let statusCode: number | null = null;
      let errMsg: string | null = null;
      let attempts = 0;
      for (let i = 0; i < 2; i++) {
        attempts = i + 1;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Jarvis-Event-Id': eventId,
              'X-Jarvis-Event-Type': eventType,
              'X-Jarvis-Timestamp': timestamp,
              ...(signature ? { 'X-Jarvis-Signature': `sha256=${signature}` } : {}),
            },
            body: bodyJson,
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          statusCode = res.status;
          if (res.ok) {
            errMsg = null;
            break;
          }
          errMsg = `HTTP ${res.status}`;
        } catch (err) {
          errMsg = err instanceof Error ? err.message : String(err);
        }
      }

      try {
        db.prepare(
          `INSERT INTO webhook_deliveries (id, webhook_id, tenant_id, event_id, event_type, status, http_status, attempts, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          String(hook.id),
          tenantId,
          eventId,
          eventType,
          errMsg ? 'failed' : 'delivered',
          statusCode,
          attempts,
          errMsg,
          new Date().toISOString()
        );
      } catch {
        // ignore
      }
    })();
  }
}

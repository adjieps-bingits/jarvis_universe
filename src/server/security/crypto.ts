import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MASTER_KEY_FILE = path.join(DATA_DIR, '.jarvis-master.key');
const JWT_KEY_FILE = path.join(DATA_DIR, '.jarvis-jwt.key');

const CURRENT_KEY_VERSION = 1;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadOrCreateServerKey(envVarName: string, filePath: string): Buffer {
  const envVal = process.env[envVarName]?.trim();
  if (envVal && envVal.length >= 16) {
    return crypto.scryptSync(envVal, 'jarvis-v2-salt', 32);
  }
  ensureDataDir();
  if (fs.existsSync(filePath)) {
    const hex = fs.readFileSync(filePath, 'utf8').trim();
    if (hex.length === 64) {
      return Buffer.from(hex, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(filePath, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

let cachedMasterKey: Buffer | null = null;
let cachedJwtKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (!cachedMasterKey) {
    cachedMasterKey = loadOrCreateServerKey('JARVIS_MASTER_ENCRYPTION_KEY', MASTER_KEY_FILE);
  }
  return cachedMasterKey;
}

function getJwtKey(): Buffer {
  if (!cachedJwtKey) {
    cachedJwtKey = loadOrCreateServerKey('JARVIS_JWT_SECRET', JWT_KEY_FILE);
  }
  return cachedJwtKey;
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export function encryptSecret(plaintext: string): EncryptedPayload {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: CURRENT_KEY_VERSION,
  };
}

export function decryptSecret(payload: EncryptedPayload): string {
  const key = getMasterKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const encrypted = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `${'•'.repeat(8)}${secret.slice(-4)}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface TokenPayload {
  sub: string;
  email: string;
  tenantId: string;
  workspaceId: string;
  iat: number;
  exp: number;
}

export function signSessionToken(payload: Omit<TokenPayload, 'iat' | 'exp'>, ttlSeconds = 86400 * 7): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: TokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getJwtKey())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getJwtKey())
      .update(`${header}.${body}`)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function generateApiKey(prefix = 'jrv_live_'): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `${prefix}${randomPart}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashSha256(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function hashSha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function stableHashObject(obj: unknown): string {
  const canonical = canonicalJson(obj);
  return hashSha256(canonical);
}

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function signWebhookPayload(secret: string, timestamp: string, payloadJson: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${payloadJson}`).digest('hex');
}

export function redactSensitiveText(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(/(api[-_]?key["':\s=]+)([A-Za-z0-9\-._~+/]{8,})/gi, '$1[REDACTED]')
    .replace(/(sk-[A-Za-z0-9]{12,})/g, '[REDACTED_KEY]')
    .replace(/(jrv_(?:live|widget)_[A-Za-z0-9_-]{8,})/g, '[REDACTED_KEY]');
}

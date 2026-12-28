import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  nodeEnv: 'development' | 'production' | 'test';
  host: string;
  port: number;
  trustProxy: boolean;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  databaseUrl: string;
  pgPoolMax: number;
  pgIdleTimeoutMs: number;
  pgConnectionTimeoutMs: number;
  pgSsl: boolean;
  sessionSecret: string;
  sessionSecretEphemeral: boolean;
  sessionIssuer: string;
  sessionAudience: string;
  sessionTtlSec: number;
  corsAllowedOrigins: string[];
  uploadDir: string;
  maxUploadBytes: number;
  cleanupIntervalMs: number;
  fcm: {
    projectId: string;
    clientEmail: string;
    privateKey: string;
  } | null;
}

const DEFAULT_SESSION_ISSUER = 'calc-vault-push';
const DEFAULT_SESSION_AUDIENCE = 'calc-vault-push-api';

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (!raw) return fallback;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return fallback;
}

function parseIntBounded(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawEnv = (env.NODE_ENV ?? 'development').trim().toLowerCase();
  const nodeEnv: ServerConfig['nodeEnv'] =
    rawEnv === 'production' ? 'production' : rawEnv === 'test' ? 'test' : 'development';

  const rawSecret = (env.PUSH_SESSION_SECRET ?? env.API_SESSION_SECRET ?? '').trim();
  let sessionSecret = rawSecret;
  let sessionSecretEphemeral = false;
  if (sessionSecret.length < 32) {
    if (nodeEnv === 'production') {
      // Fail closed on production startup; never run prod with a weak/ephemeral JWT secret.
      sessionSecret = '';
    } else {
      sessionSecret = crypto.randomBytes(32).toString('base64url');
      sessionSecretEphemeral = true;
    }
  }

  const rawUploadDir = (env.UPLOAD_DIR ?? '').trim();
  const uploadDir = rawUploadDir
    ? path.resolve(rawUploadDir)
    : path.resolve(process.cwd(), 'data', 'uploads');

  const fcmProjectId = (env.FCM_PROJECT_ID ?? '').trim();
  const fcmClientEmail = (env.FCM_CLIENT_EMAIL ?? '').trim();
  const fcmPrivateKey = (env.FCM_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  const fcm =
    /^[a-z0-9-]{4,64}$/.test(fcmProjectId) &&
    fcmClientEmail.includes('@') &&
    fcmPrivateKey.includes('PRIVATE KEY')
      ? { projectId: fcmProjectId, clientEmail: fcmClientEmail, privateKey: fcmPrivateKey }
      : null;

  const allowedLevels = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);
  const rawLevel = (env.LOG_LEVEL ?? 'info').trim().toLowerCase();
  const logLevel = (allowedLevels.has(rawLevel) ? rawLevel : 'info') as ServerConfig['logLevel'];

  return {
    nodeEnv,
    host: (env.HOST ?? '127.0.0.1').trim() || '127.0.0.1',
    port: parseIntBounded(env.PORT, 8080, 1, 65535),
    trustProxy: parseBool(env.TRUST_PROXY, false),
    logLevel,
    databaseUrl: (env.DATABASE_URL ?? '').trim(),
    pgPoolMax: parseIntBounded(env.PG_POOL_MAX, 8, 1, 30),
    pgIdleTimeoutMs: parseIntBounded(env.PG_IDLE_TIMEOUT_MS, 30_000, 1000, 300_000),
    pgConnectionTimeoutMs: parseIntBounded(env.PG_CONNECTION_TIMEOUT_MS, 10_000, 1000, 60_000),
    pgSsl: parseBool(env.PG_SSL, false),
    sessionSecret,
    sessionSecretEphemeral,
    sessionIssuer:
      (env.PUSH_SESSION_ISSUER ?? DEFAULT_SESSION_ISSUER).trim() || DEFAULT_SESSION_ISSUER,
    sessionAudience:
      (env.PUSH_SESSION_AUDIENCE ?? DEFAULT_SESSION_AUDIENCE).trim() || DEFAULT_SESSION_AUDIENCE,
    sessionTtlSec: parseIntBounded(env.SESSION_TTL_SEC, 900, 60, 3600),
    corsAllowedOrigins: parseOrigins(env.CORS_ALLOWED_ORIGINS ?? env.PUSH_ALLOWED_ORIGINS),
    uploadDir,
    maxUploadBytes: parseIntBounded(env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024, 1024, 100 * 1024 * 1024),
    cleanupIntervalMs: parseIntBounded(env.CLEANUP_INTERVAL_MS, 300_000, 10_000, 3_600_000),
    fcm,
  };
}

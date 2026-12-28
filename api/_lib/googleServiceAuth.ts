import crypto from 'node:crypto';

export interface ServiceAccountCreds {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  databaseId: string;
}

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_FIRESTORE_DATABASE_ID = 'ai-studio-dce54c74-e621-4cc9-9276-b67213e437ee';

export function base64UrlEncode(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Loads Google Service Account credentials strictly from server-side environment variables.
 * Never reads keys from frontend bundles or client config files.
 */
export function loadServiceAccountFromEnv(): ServiceAccountCreds | null {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  const explicitProjectId = (
    process.env.FCM_PROJECT_ID ??
    process.env.FIREBASE_PROJECT_ID ??
    ''
  ).trim();
  const databaseId =
    (process.env.FIRESTORE_DATABASE_ID ?? DEFAULT_FIRESTORE_DATABASE_ID).trim() ||
    DEFAULT_FIRESTORE_DATABASE_ID;

  if (!/^[a-zA-Z0-9_()\-]{1,100}$/.test(databaseId)) {
    return null;
  }

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as {
        project_id?: unknown;
        client_email?: unknown;
        private_key?: unknown;
      };
      const projectId =
        explicitProjectId || (typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '');
      const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
      const privateKey =
        typeof parsed.private_key === 'string'
          ? parsed.private_key.replace(/\\n/g, '\n').trim()
          : '';
      if (
        /^[a-z0-9-]{4,64}$/.test(projectId) &&
        clientEmail.includes('@') &&
        privateKey.includes('PRIVATE KEY')
      ) {
        return { projectId, clientEmail, privateKey, databaseId };
      }
    } catch {
      return null;
    }
  }

  const envEmail = (process.env.FCM_CLIENT_EMAIL ?? '').trim();
  const envKey = (process.env.FCM_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  if (
    /^[a-z0-9-]{4,64}$/.test(explicitProjectId) &&
    envEmail.includes('@') &&
    envKey.includes('PRIVATE KEY')
  ) {
    return {
      projectId: explicitProjectId,
      clientEmail: envEmail,
      privateKey: envKey,
      databaseId,
    };
  }

  return null;
}

/**
 * Creates a cached OAuth2 access token provider signed with the Service Account's RS256 key.
 */
export function createServiceAccountTokenProvider(
  creds: ServiceAccountCreds,
  scopes: string[],
  fetchFn: typeof fetch = fetch,
): () => Promise<string> {
  const scopeStr = scopes.join(' ');
  let cached: { token: string; expiresAtMs: number } | null = null;

  return async function getAccessToken(): Promise<string> {
    const now = Date.now();
    if (cached && cached.expiresAtMs > now + 60_000) {
      return cached.token;
    }

    const nowSec = Math.floor(now / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: scopeStr,
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const signingInput = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = base64UrlEncode(signer.sign(creds.privateKey));
    const assertion = `${signingInput}.${signature}`;

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const res = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`google_oauth_http_${res.status}`);
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new Error('google_oauth_missing_token');
    }
    const expiresInSec = Math.max(120, Math.min(Number(json.expires_in) || 3600, 3600));
    cached = {
      token: json.access_token,
      expiresAtMs: now + expiresInSec * 1000,
    };
    return json.access_token;
  };
}

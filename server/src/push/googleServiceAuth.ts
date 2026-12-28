import crypto from 'node:crypto';
import { toBase64Url } from '../auth/crypto.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface FcmServiceAccountCreds {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/**
 * Pure Node RS256 OAuth2 access token provider strictly for FCM HTTP v1 wake-up push.
 * Does NOT access Firestore or any Firebase database service.
 */
export function createFcmAccessTokenProvider(
  creds: FcmServiceAccountCreds,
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
    const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = toBase64Url(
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
    const signature = toBase64Url(signer.sign(creds.privateKey));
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

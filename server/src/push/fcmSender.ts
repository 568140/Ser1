import type { PushPlatform } from '../auth/validation.js';
import {
  createFcmAccessTokenProvider,
  type FcmServiceAccountCreds,
} from './googleServiceAuth.js';

export interface FcmSendResult {
  ok: boolean;
  invalidToken?: boolean;
  errorCode?: string;
}

export interface FcmSender {
  sendDataOnly(params: {
    token: string;
    platform: PushPlatform;
    data: Record<string, string>;
    highPriority: boolean;
  }): Promise<FcmSendResult>;
}

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

function isInvalidTokenError(status: number, body: Record<string, unknown>): boolean {
  if (status === 404) return true;
  const errObj = body.error as
    | { status?: string; details?: Array<{ errorCode?: string }>; message?: string }
    | undefined;
  if (!errObj) return false;
  if (Array.isArray(errObj.details)) {
    for (const d of errObj.details) {
      if (d?.errorCode === 'UNREGISTERED' || d?.errorCode === 'SENDER_ID_MISMATCH') {
        return true;
      }
    }
  }
  if (errObj.status === 'UNREGISTERED' || errObj.status === 'NOT_FOUND') return true;
  if (
    errObj.status === 'INVALID_ARGUMENT' &&
    typeof errObj.message === 'string' &&
    /registration token/i.test(errObj.message)
  ) {
    return true;
  }
  return false;
}

/**
 * Pure Node FCM HTTP v1 sender (data-only masked wake-up payloads, zero message content).
 * Zero firebase-admin dependency; used ONLY for optional Android/Web background wake-up.
 */
export function createFcmHttpV1Sender(
  creds: FcmServiceAccountCreds,
  fetchFn: typeof fetch = fetch,
): FcmSender {
  if (!/^[a-z0-9-]{4,64}$/.test(creds.projectId)) {
    throw new Error('Invalid FCM project ID');
  }

  const getAccessToken = createFcmAccessTokenProvider(creds, [FCM_SCOPE], fetchFn);

  return {
    async sendDataOnly({ token, platform, data, highPriority }) {
      let accessToken: string;
      try {
        accessToken = await getAccessToken();
      } catch {
        return { ok: false, errorCode: 'fcm_auth_failed' };
      }

      const message: Record<string, unknown> = {
        token,
        data,
        android: {
          priority: highPriority ? 'high' : 'normal',
          ttl: highPriority ? '60s' : '86400s',
        },
        webpush: {
          headers: {
            Urgency: highPriority ? 'high' : 'normal',
            TTL: highPriority ? '60' : '86400',
          },
        },
      };

      if (platform === 'ios-apns') {
        message.apns = {
          headers: { 'apns-priority': highPriority ? '10' : '5' },
          payload: { aps: { 'content-available': 1 } },
        };
      }

      try {
        const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
          creds.projectId,
        )}/messages:send`;
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message }),
        });

        if (res.ok) return { ok: true };

        let errJson: Record<string, unknown> = {};
        try {
          errJson = (await res.json()) as Record<string, unknown>;
        } catch {
          errJson = {};
        }

        if (isInvalidTokenError(res.status, errJson)) {
          return { ok: false, invalidToken: true, errorCode: 'unregistered_token' };
        }
        return { ok: false, errorCode: `fcm_http_${res.status}` };
      } catch {
        return { ok: false, errorCode: 'fcm_network_error' };
      }
    },
  };
}
